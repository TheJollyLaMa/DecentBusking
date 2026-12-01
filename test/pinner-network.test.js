const test = require('node:test');
const assert = require('node:assert/strict');
const { execFile, spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { mkdtemp, readFile, writeFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { pathToFileURL } = require('node:url');
const { Wallet, id } = require('../discord-bot/node_modules/ethers');
const kubo = require('../discord-bot/node_modules/kubo');
const bot = path.join(__dirname, '../discord-bot');
const load = file => import(pathToFileURL(path.join(__dirname, '..', file)).href);
const origin = 'https://busking.example';
const cid = 'bafybeidxx4rufx7xrn5lmt3npyaej6doupxajyh53ibb4fp43whdvgfm2u';
const execute = promisify(execFile);

async function peerFor(value) {
  const { CID } = await load('discord-bot/node_modules/multiformats/dist/src/cid.js');
  const { sha256 } = await load('discord-bot/node_modules/multiformats/dist/src/hashes/sha2.js');
  return CID.createV1(0x72, await sha256.digest(new TextEncoder().encode(value))).toString();
}

async function harness(overrides = {}) {
  const { createPinnerNetwork } = await load('discord-bot/pinner-network.js');
  const { buildPinnerCommandMessage } = await load('js/pinner-rewards.mjs');
  const owner = Wallet.createRandom(), member = Wallet.createRandom();
  let clock = Date.parse('2026-11-23T12:00:00Z'), latest = null, balance = 10000000n;
  let failSave = false, proofOk = true, memberOk = true, sharedMember = false;
  const paid = new Set(), uploads = [], closingCalls = [];
  const router = { target: '0x' + '3'.repeat(40), runner: { getNetwork: async () => ({ chainId: 8453 }) },
    funds: async () => ({ exists: true, active: true }), approvedAssets: async () => true,
    fundBalances: async () => balance, completedWorkReferences: async reference => paid.has(reference) };
  const options = { router, ownerWallet: owner.address, now: () => clock,
    choose: (first, second) => second === undefined ? 0 : first,
    restore: async () => structuredClone(latest),
    save: async snapshot => {
      if (failSave) throw new Error('Checkpoint unavailable');
      latest = structuredClone(snapshot); return `ipfs://${cid}`;
    },
    upload: async bytes => { uploads.push(JSON.parse(bytes)); return `ipfs://${cid}`; },
    getManifest: async () => ({ entries: [{ cid }] }),
    verifyMember: async wallet => {
      if (!memberOk) throw new Error('Discord membership unavailable');
      return id(`discord-member:${sharedMember ? member.address.toLowerCase() : wallet.toLowerCase()}`);
    },
    probe: { initialize: async () => {}, check: async () => ({ ok: proofOk, blockCid: proofOk ? cid : '',
      latencyMs: 5, reason: proofOk ? '' : 'Node cannot serve its ownership marker' }) },
    getClosingBalance: async input => { closingCalls.push(input); return 10000000n; }, ...overrides };
  const network = createPinnerNetwork(options);
  await network.initialize();
  const command = async (action, signer = member, peerId, wallet = member.address, extra = {}) => {
    const body = { action, address: signer.address, wallet, peerId: peerId || await peerFor('one'),
      revision: network.getState().revision, nonce: randomBytes(16).toString('hex'),
      issuedAt: new Date(clock).toISOString(), ...extra };
    body.signature = await signer.signMessage(buildPinnerCommandMessage({ ...body, origin }, extra.signedApp || overrides.app));
    delete body.signedApp;
    return network.command(body, origin);
  };
  return { network, owner, member, command, uploads, closingCalls, router, paid,
    setClock: value => { clock = value; }, setBalance: value => { balance = value; },
    setFailSave: value => { failSave = value; }, setProof: value => { proofOk = value; },
    setMember: value => { memberOk = value; }, setSharedMember: value => { sharedMember = value; },
    snapshot: () => structuredClone(latest), options };
}

test('enrollment needs member identity, owner approval and actual node ownership before any checks count', async () => {
  const h = await harness();
  h.setMember(false);
  await assert.rejects(h.command('enroll'), /Discord membership/);
  assert.equal(h.network.getState().participants.length, 0);
  h.setMember(true);
  const enrolled = await h.command('enroll');
  assert.equal(enrolled.participants[0].status, 'pending');
  assert.equal(enrolled.participants[0].successfulChecks, 0);
  assert.ok(enrolled.ownership.contentBase64);
  assert.ok(!JSON.stringify(h.snapshot()).includes('contentBase64'));
  await assert.rejects(h.command('approve'), /only the owner/);
  h.setProof(false);
  await assert.rejects(h.command('approve', h.owner), /Node ownership could not be verified/);
  assert.equal(h.network.getState().participants[0].status, 'pending');
  h.setProof(true);
  await h.command('approve', h.owner);
  assert.equal(h.network.getState().participants[0].successfulChecks, 0);
  assert.equal(h.network.getState().participants[0].status, 'active');
  const other = Wallet.createRandom();
  await assert.rejects(h.command('enroll', other, await peerFor('one'), other.address), /already registered to another wallet/);
  h.setSharedMember(true);
  await assert.rejects(h.command('enroll', other, await peerFor('two'), other.address), /Discord member already has/);
  h.setSharedMember(false);
  const marker = h.snapshot().pinners[0].ownershipCid;
  const reset = await h.command('enroll');
  assert.equal(reset.participants[0].status, 'pending');
  assert.notEqual(reset.ownership.cid, marker);
  assert.equal(reset.participants[0].qualified, false);
  await h.command('approve', h.owner);
  assert.equal(h.network.getState().participants[0].status, 'active');
  await h.command('suspend', h.owner);
  h.setSharedMember(true);
  await h.command('enroll', other, await peerFor('one'), other.address);
  assert.equal(h.network.getState().participants.find(pinner => pinner.wallet === other.address.toLowerCase()).status, 'pending');
});

test('an approved offline node resumes scheduled checks after restore without enrollment or backfill', async () => {
  const h = await harness();
  await h.command('enroll'); await h.command('approve', h.owner);
  const registered = h.snapshot().pinners[0];
  await h.network.tick();
  h.setClock(Date.parse(h.network.getState().participants[0].nextCheckAt));
  h.setProof(false); await h.network.tick();
  const failed = h.network.getState().participants[0];
  assert.equal(failed.status, 'active');
  assert.equal(failed.lastCheck.ok, false);
  h.setClock(Date.parse(failed.nextCheckAt) + 3600000);
  h.setProof(true);
  const { createPinnerNetwork } = await load('discord-bot/pinner-network.js');
  const restored = createPinnerNetwork(h.options);
  await restored.initialize(); await restored.tick();
  const back = restored.getState().participants[0];
  assert.deepEqual([back.status, back.lastCheck.ok, back.successfulChecks, back.failedChecks, back.qualified],
    ['active', true, 2, 1, false]);
  assert.equal(h.snapshot().pinners[0].ownershipCid, registered.ownershipCid);
  assert.deepEqual(h.snapshot().pinners[0].statusEvents, registered.statusEvents);
});

test('qualifying peer checks freeze once per NY week, archive evidence and reserve every unpaid award', async () => {
  const h = await harness();
  await h.command('enroll'); await h.command('approve', h.owner);
  const close = Date.parse(h.network.getState().nextCloseAt);
  for (let hours = 21; hours > 0; hours--) {
    h.setClock(close - hours * 3600000); await h.network.tick();
  }
  assert.equal(h.network.getState().participants[0].qualified, true);
  h.setClock(close); await h.network.tick(); await h.network.tick();
  let state = h.network.getState();
  assert.equal(state.receipts.length, 1);
  assert.equal(state.receipts[0].allocation.allocatedUnits, '10000000');
  assert.equal(state.fund.reservedUnits, '10000000');
  assert.equal(state.fund.availableUnits, '0');
  assert.equal(h.uploads.find(value => value.schema === 'pinner-checks/v1').checks.length, 21);
  assert.equal(h.closingCalls[0].report.endAt, new Date(close).toISOString());
  assert.ok(h.snapshot().checks.every(check => Date.parse(check.at) >= close));
  const nextClose = Date.parse(state.nextCloseAt);
  for (let hours = 21; hours > 0; hours--) {
    h.setClock(nextClose - hours * 3600000); await h.network.tick();
  }
  h.setClock(nextClose); await h.network.tick();
  state = h.network.getState();
  assert.equal(state.receipts.length, 2);
  assert.equal(state.receipts[1].allocation.allocatedUnits, '0');
  assert.equal(h.closingCalls[1].allocations.length, 1);
  const reference = state.receipts[0].allocation.entries[0].workReferenceText;
  h.paid.add(id(reference)); h.setBalance(0n); await h.network.tick();
  assert.equal(h.network.getState().fund.reservedUnits, '0');
  assert.deepEqual(h.network.getState().receipts[0].paidWorkReferences, [reference]);
});

test('signed setup diagnostics inspect only the signing pinner and do not approve or count reward checks', async () => {
  const h = await harness();
  await h.command('enroll');
  const before = h.snapshot();
  h.setProof(false);
  const failed = await h.command('diagnose');
  assert.equal(failed.diagnostics.ownershipCheck.ok, false);
  assert.equal(failed.diagnostics.contentCheck, null);
  assert.equal(failed.diagnostics.ownershipCid, before.pinners[0].ownershipCid);
  assert.equal(failed.participants[0].status, 'pending');
  assert.deepEqual(h.snapshot().pinners, before.pinners);
  assert.deepEqual(h.snapshot().checks, before.checks);
  assert.equal(h.snapshot().nonces.length, before.nonces.length + 1);
  await assert.rejects(h.command('diagnose', h.owner), /only the pinner/i);
  h.setProof(true);
  const passed = await h.command('diagnose');
  assert.equal(passed.diagnostics.ownershipCheck.ok, true);
  assert.equal(passed.diagnostics.contentCheck.ok, true);
  assert.equal(passed.participants[0].status, 'pending');
  assert.equal(passed.participants[0].successfulChecks, 0);
  assert.equal('diagnostics' in h.network.getState(), false, 'private inspection metadata is not in the public response');
  const addresses = ['/ip4/127.0.0.1/tcp/4001', '/ip4/8.8.8.8/tcp/12345'];
  await h.command('diagnose', h.member, undefined, h.member.address, { peerAddresses: addresses });
  assert.deepEqual(h.snapshot().pinners[0].peerAddresses, [`/ip4/8.8.8.8/tcp/12345/p2p/${before.pinners[0].peerId}`]);
  assert.deepEqual(h.snapshot().pinners[0].statusEvents, before.pinners[0].statusEvents);
  assert.deepEqual(h.snapshot().checks, before.checks);
});

test('a failed evidence checkpoint cannot manufacture availability or lose the saved registry', async () => {
  const h = await harness();
  await h.command('enroll'); await h.command('approve', h.owner);
  const before = h.snapshot();
  h.setFailSave(true);
  await assert.rejects(h.network.tick(), /Checkpoint unavailable/);
  assert.equal(h.network.getState().rewardStatus, 'unavailable');
  assert.equal(h.network.getState().participants[0].successfulChecks, 0);
  assert.deepEqual(h.snapshot(), before);
  h.setFailSave(false);
  await h.network.tick();
  assert.equal(h.network.getState().participants[0].successfulChecks, 1);
  assert.equal(h.network.getState().rewardStatus, 'active');
  const { createPinnerNetwork } = await load('discord-bot/pinner-network.js');
  const corrupt = { ...h.snapshot(), receipts: [{ allocation: { schema: 'wrong' } }] };
  await assert.rejects(createPinnerNetwork({ ...h.options, restore: async () => corrupt }).initialize(), /Invalid pinner/);
});

test('campaign qualification preserves real daily probes across weekly payroll, restoration and an unavailable checkpoint', async () => {
  const h = await harness();
  const { newYorkDayPeriod } = await load('js/payroll-week.mjs');
  const { createPinnerNetwork } = await load('discord-bot/pinner-network.js');
  await h.command('enroll'); await h.command('approve', h.owner);
  const request = { wallet: h.member.address.toLowerCase(), campaignId: 'pinning-test',
    startsAt: '2026-11-23T12:00:00Z', joinedAt: '2026-11-23T12:00:00Z',
    endsAt: '2026-12-04T05:00:00Z', qualifyingDays: 2 };
  const { createPromotions } = await load('discord-bot/promotions.js');
  const { PINNER_CAMPAIGN_VERSION, pinnerEthAmounts, promotionAuthorization } = await load('js/promotions.mjs');
  let campaignCheckpoint;
  const promotional = createPromotions({ ownerWallet: h.owner.address, routerAddress: h.router.target, provider: {},
    restore: async () => campaignCheckpoint, save: async value => { campaignCheckpoint = structuredClone(value); return `ipfs://${cid}`; },
    readFunding: async () => 100000000000000000n, readPinnerProgress: h.network.campaignProgress, now: h.options.now });
  const execute = async (command, signer = h.owner) => {
    const body = { command: { revision: campaignCheckpoint?.revision || 0, ...command }, address: signer.address,
      origin, issuedAt: new Date(h.options.now()).toISOString() };
    body.signature = await signer.signMessage(promotionAuthorization(body));
    return promotional.execute(body, origin);
  };
  const draft = (await execute({ action: 'save', campaign: { template: 'pinner',
    qualificationVersion: PINNER_CAMPAIGN_VERSION, asset: 'eth', title: 'Node bonus', criteria: 'Pin community music',
    terms: 'Generated fixed terms', maxAwards: 5, qualifyingDays: 2,
    supporterRewards: [], ...pinnerEthAmounts('1250000000000000', 5),
    startsAt: request.startsAt, endsAt: request.endsAt, claimDeadline: '2026-12-11T05:00:00Z' } })).campaigns[0];
  await execute({ action: 'status', campaignId: draft.id, status: 'published' });
  await execute({ action: 'join', campaignId: draft.id, acceptTerms: true, termsVersion: 1 }, h.member);
  const checkDay = async (date, count, failures = 0) => {
    const day = newYorkDayPeriod(date);
    for (let hour = 0; hour < count; hour++) {
      h.setClock(Date.parse(day.startAt) + hour * 3600000);
      h.setProof(!(hour >= 1 && hour <= failures));
      await h.network.tick();
    }
    h.setProof(true);
    h.setClock(Date.parse(day.endAt));
    await h.network.tick();
  };
  await checkDay('2026-11-24', 20, 2);
  assert.equal(h.network.campaignProgress(request).completedDays, 1, '18/20 is exactly 90%');
  await checkDay('2026-11-25', 20, 3);
  assert.equal(h.network.campaignProgress(request).completedDays, 1, '17/20 is below the required availability');
  await checkDay('2026-11-29', 20);
  const progress = h.network.campaignProgress(request);
  assert.equal(progress.completedDays, 2);
  assert.equal(progress.completedAt, '2026-11-30T05:00:00.000Z');
  assert.equal(h.network.getState().receipts.length, 1, 'ordinary weekly payroll still closes');
  const publicCampaign = await promotional.publicState();
  const profile = publicCampaign.participantProfiles.find(row => row.wallet === request.wallet);
  assert.equal(profile.completedDays, 2);
  assert.equal(profile.eligible, true);
  assert.equal(profile.nodeStatus, 'active');
  const { publicCalendarData } = await load('js/dbusk-calendar-core.mjs');
  assert.equal(publicCalendarData({}, publicCampaign).campaigns[0].portal.id, draft.id);
  const claim = (await execute({ action: 'claim', campaignId: draft.id }, h.member)).claims[0];
  await execute({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Independent probes verified' });
  assert.equal((await promotional.publicState()).participantProfiles[0].approvedUnits, draft.rewardUnits);
  assert.equal(h.network.getState().receipts[0].allocation.fundSlug, 'dbusk-pinners');
  assert.equal(campaignCheckpoint.claims[0].fund, 'dbusk-pinner-campaigns');
  assert.ok(h.snapshot().checks.every(check => Date.parse(check.at) >= Date.parse(progress.completedAt)));
  const restored = createPinnerNetwork(h.options);
  await restored.initialize();
  assert.deepEqual(restored.campaignProgress(request), progress, 'progress is not erased by weekly pruning or a restart');
  assert.equal(restored.campaignProgress({ ...request, joinedAt: '2026-11-24T06:00:00Z' }).completedDays, 1,
    'a day that started before joining is not counted');
  h.setFailSave(true);
  h.setClock(Date.parse('2026-11-30T07:00:00Z'));
  await assert.rejects(restored.tick(), /Checkpoint unavailable/);
  assert.throws(() => restored.campaignProgress(request), /evidence is unavailable/);
  assert.equal(newYorkDayPeriod('2026-03-08').endAt, '2026-03-09T04:00:00.000Z');
  assert.equal(Date.parse(newYorkDayPeriod('2026-11-01').endAt) - Date.parse(newYorkDayPeriod('2026-11-01').startAt), 25 * 3600000);
});

test('peer lookup filters private addresses and never treats routing outages as successful proofs', async () => {
  const { resolvePinnerAddresses, normalizePinnerPeerId, normalizePinnerAddresses, normalizePinnerRelayAddresses, verifyPinnerBlock } = await load('discord-bot/pinner-probe.js');
  const peer = normalizePinnerPeerId(await peerFor('one'));
  const addresses = await resolvePinnerAddresses(peer, { fetchImpl: async () => new Response(JSON.stringify({
    Peers: [{ ID: peer, Addrs: ['/ip4/127.0.0.1/tcp/4001', '/ip4/10.0.0.1/tcp/4001',
      '/ip6/::1/tcp/4001', '/dns4/internal.example/tcp/4001', '/ip4/8.8.8.8/tcp/4001'] }],
  })) });
  assert.deepEqual(addresses, [`/ip4/8.8.8.8/tcp/4001/p2p/${peer}`]);
  assert.deepEqual(normalizePinnerAddresses(['/ip4/192.168.1.1/tcp/4001', '/ip4/8.8.8.8/tcp/10599', '/dns4/localhost/tcp/4001'], peer),
    [`/ip4/8.8.8.8/tcp/10599/p2p/${peer}`]);
  assert.deepEqual(normalizePinnerAddresses([`/ip4/8.8.8.8/tcp/10599/p2p/${normalizePinnerPeerId(await peerFor('two'))}`], peer), []);
  assert.throws(() => normalizePinnerAddresses(['x'.repeat(1025)], peer), /Invalid IPFS peer addresses/);
  const relay = normalizePinnerPeerId(await peerFor('relay')), other = normalizePinnerPeerId(await peerFor('two'));
  const circuit = `/ip4/8.8.4.4/tcp/4001/p2p/${relay}/p2p-circuit/p2p/${peer}`;
  assert.deepEqual(normalizePinnerRelayAddresses([circuit, `/ip4/8.8.4.4/udp/4001/quic-v1/p2p/${relay}/p2p-circuit`,
    `/ip4/192.168.1.1/tcp/4001/p2p/${relay}/p2p-circuit/p2p/${peer}`, `/ip4/8.8.4.4/tcp/4001/p2p/${peer}/p2p-circuit/p2p/${peer}`,
    `/ip4/8.8.4.4/tcp/4001/p2p/${relay}/p2p-circuit/p2p/${other}`, `/ip4/8.8.4.4/tcp/4001/p2p/not-a-peer/p2p-circuit/p2p/${peer}`,
    '/ip4/8.8.8.8/tcp/4001'], peer), [circuit, `/ip4/8.8.4.4/udp/4001/quic-v1/p2p/${relay}/p2p-circuit/p2p/${peer}`]);
  assert.deepEqual(normalizePinnerAddresses([circuit], peer), [], 'relay circuits are never stored as direct routes');
  await assert.rejects(resolvePinnerAddresses(peer, { fetchImpl: async () => new Response('', { status: 503 }) }), /routing service unavailable/);
  assert.throws(() => verifyPinnerBlock(cid, Buffer.from('wrong')), /does not match/);
});

test('isolated Kubo probes require the marker and selected content from that peer, without cache fallback', { timeout: 90000 }, async t => {
  const { probeKuboPeer } = await load('discord-bot/pinner-probe.js');
  const { checkpointContentCid } = await load('discord-bot/checkpoint-mirror.js');
  const executable = kubo.path({ autoDownload: false });
  const directory = await mkdtemp(path.join(tmpdir(), 'dbusk-pinner-test-source-'));
  const env = { PATH: process.env.PATH, HOME: directory, IPFS_PATH: directory };
  const command = args => execute(executable, args, { env, timeout: 15000, maxBuffer: 2097152 });
  let daemon, closed;
  t.after(async () => {
    if (daemon?.exitCode === null) { daemon.kill('SIGTERM'); await closed; }
    await rm(directory, { recursive: true, force: true });
  });
  await command(['init', '--profile=test']);
  const configPath = path.join(directory, 'config');
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  config.Bootstrap = []; config.Discovery.MDNS.Enabled = false; config.Routing.Type = 'none';
  if (config.AutoConf) config.AutoConf.Enabled = false;
  config.Addresses.Swarm = ['/ip4/127.0.0.1/tcp/0']; config.Addresses.Gateway = '';
  config.Addresses.API = `/unix${path.join(directory, 'api.sock')}`;
  await writeFile(configPath, JSON.stringify(config));
  daemon = spawn(executable, ['daemon', '--routing=none'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  closed = new Promise(resolve => daemon.once('close', resolve));
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Test IPFS node startup timed out')), 15000);
    daemon.once('error', reject); daemon.once('exit', code => reject(new Error(`Test IPFS node exited (${code})`)));
    daemon.stdout.on('data', bytes => { if (bytes.toString().includes('Daemon is ready')) { clearTimeout(timer); resolve(); } });
    daemon.stderr.resume();
  });
  const marker = path.join(directory, 'marker'), media = path.join(directory, 'media');
  await writeFile(marker, randomBytes(64)); await writeFile(media, randomBytes(1048576));
  const ownershipCid = (await command(['add', '-q', '--cid-version=1', '--raw-leaves=true', marker])).stdout.trim();
  const rootCid = (await command(['add', '-q', '--cid-version=1', '--raw-leaves=true', media])).stdout.trim();
  const identity = JSON.parse((await command(['id'])).stdout);
  const peerAddress = identity.Addresses.find(address => address.startsWith('/ip4/127.0.0.1/tcp/'));
  assert.ok(peerAddress);
  // Loopback peers normally get wants even when public strangers would not.
  // Make Kubo apply the public-peer policy to this test's local connection.
  const wrapper = path.join(directory, 'kubo-with-public-peer-policy');
  const binary = "'" + executable.replaceAll("'", "'\\''") + "'";
  await writeFile(wrapper, `#!/bin/sh\nif [ "$1" = init ]; then\n  ${binary} "$@" || exit $?\n  exec ${binary} config --json Internal.Bitswap.BroadcastControl.LocalPeers true\nfi\nexec ${binary} "$@"\n`, { mode: 0o700 });
  const args = { peerAddress, rootCid, ownershipCid, executable: wrapper, choose: (first, second) => second === undefined ? 0 : first };
  const success = await probeKuboPeer({ ...args, rediscover: async () => assert.fail('known address already worked') });
  assert.equal(success.ok, true);
  assert.notEqual(success.blockCid, rootCid);
  const missing = await checkpointContentCid(randomBytes(64));
  assert.equal((await probeKuboPeer({ ...args, ownershipCid: missing, timeoutMs: 8000 })).ok, false);
  const oldAddress = peerAddress.replace(/\/tcp\/\d+/, '/tcp/1');
  let lookups = 0;
  const recovered = await probeKuboPeer({ ...args, peerAddress: oldAddress,
    rediscover: async () => { lookups++; return [oldAddress, peerAddress]; } });
  assert.equal(lookups, 1);
  assert.equal(recovered.ok, true, 'a stale endpoint must not hide a new endpoint for the same peer');
  assert.equal(recovered.blockCid, success.blockCid, 'the recovered peer served the same verified music sample');
  await assert.rejects(probeKuboPeer({ ...args, peerAddress: oldAddress, rediscover: async () => { throw Error('lookup down'); } }),
    /rediscovery unavailable; no availability result/);
  daemon.kill('SIGTERM'); await closed;
  assert.equal((await probeKuboPeer({ ...args, timeoutMs: 8000 })).ok, false);
});

async function startKubo(t, name, configure) {
  const executable = kubo.path({ autoDownload: false });
  const directory = await mkdtemp(path.join(tmpdir(), `dbusk-pinner-test-${name}-`));
  const env = { PATH: process.env.PATH, HOME: directory, IPFS_PATH: directory };
  const command = args => execute(executable, args, { env, timeout: 15000, maxBuffer: 2097152 });
  await command(['init', '--profile=test']);
  const configPath = path.join(directory, 'config');
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  config.Bootstrap = []; config.Discovery.MDNS.Enabled = false; config.Routing.Type = 'none';
  if (config.AutoConf) config.AutoConf.Enabled = false;
  config.Addresses.Gateway = ''; config.Addresses.API = `/unix${path.join(directory, 'api.sock')}`;
  configure(config);
  await writeFile(configPath, JSON.stringify(config));
  const daemon = spawn(executable, ['daemon', '--routing=none'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = new Promise(resolve => daemon.once('close', resolve));
  t.after(async () => {
    if (daemon.exitCode === null) { daemon.kill('SIGTERM'); await closed; }
    await rm(directory, { recursive: true, force: true });
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Test IPFS ${name} startup timed out`)), 15000);
    daemon.once('exit', code => reject(new Error(`Test IPFS ${name} exited (${code})`)));
    daemon.stdout.on('data', bytes => { if (bytes.toString().includes('Daemon is ready')) { clearTimeout(timer); resolve(); } });
    daemon.stderr.resume();
  });
  const identity = JSON.parse((await command(['id'])).stdout);
  const add = async bytes => {
    const file = path.join(directory, `content-${randomBytes(4).toString('hex')}`);
    await writeFile(file, bytes);
    return (await command(['add', '-q', '--cid-version=1', '--raw-leaves=true', file])).stdout.trim();
  };
  return { command, add, id: identity.ID, address: identity.Addresses
    .find(address => address.startsWith('/ip4/127.0.0.1/tcp/') && !address.includes('/p2p-circuit'))?.replace(/\/p2p\/[^/]+$/, '') };
}

test('relay-assisted setup probes never fetch over a relay and still prove direct peers', { timeout: 120000 }, async t => {
  const { probeKuboPeer } = await load('discord-bot/pinner-probe.js');
  const relay = await startKubo(t, 'relay', config => {
    config.Addresses.Swarm = ['/ip4/127.0.0.1/tcp/0'];
    config.Swarm.RelayService = { Enabled: true };
    config.Internal = { ...config.Internal, Libp2pForceReachability: 'public' };
  });
  assert.ok(relay.address);
  const target = await startKubo(t, 'target', config => {
    config.Addresses.Swarm = ['/ip4/127.0.0.1/tcp/0'];
    config.Swarm.RelayClient = { Enabled: true, StaticRelays: [`${relay.address}/p2p/${relay.id}`] };
    config.Internal = { ...config.Internal, Libp2pForceReachability: 'private' };
  });
  // Autorelay hides loopback circuit addresses from `ipfs id`; the relay connection precedes the reservation.
  let reserved = false;
  for (let attempt = 0; attempt < 60 && !reserved; attempt++) {
    reserved = (JSON.parse((await relay.command(['swarm', 'peers', '--enc=json'])).stdout).Peers || []).some(peer => peer.Peer === target.id);
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  assert.ok(reserved, 'target connected to its static relay');
  await new Promise(resolve => setTimeout(resolve, 1000));
  const circuit = `${relay.address}/p2p/${relay.id}/p2p-circuit/p2p/${target.id}`;
  const relayOnlyContent = await relay.add(randomBytes(300000));
  const args = { peerId: target.id, relayAddress: [circuit], addressFilters: [], choose: (first, second) => second === undefined ? 0 : first };
  const relayed = await probeKuboPeer({ ...args, peerAddress: [], rootCid: relayOnlyContent, timeoutMs: 60000 });
  assert.equal(relayed.ok, false, 'a relay holding the content cannot satisfy the registered peer proof');
  assert.equal(relayed.path, 'relay');
  assert.match(relayed.reason, /hole punching did not open a direct connection/);
  const ownershipCid = await target.add(randomBytes(64)), rootCid = await target.add(randomBytes(300000));
  const direct = await probeKuboPeer({ ...args, peerAddress: [`${target.address}/p2p/${target.id}`], rootCid, ownershipCid });
  assert.equal(direct.ok, true);
  assert.equal(direct.path, 'direct');
});

test('hole-punched setup probes isolate the registered peer and reject unattributed blocks', { timeout: 60000 }, async t => {
  const { probeKuboPeer, normalizePinnerPeerId } = await load('discord-bot/pinner-probe.js');
  const { checkpointContentCid } = await load('discord-bot/checkpoint-mirror.js');
  const directory = await mkdtemp(path.join(tmpdir(), 'dbusk-pinner-test-fake-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const peerId = normalizePinnerPeerId(await peerFor('target')), relayId = normalizePinnerPeerId(await peerFor('relay'));
  const marker = randomBytes(64), media = randomBytes(1024);
  const blocks = { [await checkpointContentCid(marker)]: marker.toString('base64'), [await checkpointContentCid(media)]: media.toString('base64') };
  const [ownershipCid, rootCid] = Object.keys(blocks);
  const relayAddress = `/ip4/203.0.113.1/tcp/4001/p2p/${relayId}`;
  // Scripted Kubo: the direct connection appears only after the given relay introduction.
  const fakeKubo = async (name, directOnDial, foreignBytes) => {
    const file = path.join(directory, name), log = `${file}.log`;
    await writeFile(file, `#!/usr/bin/env node
const fs = require('fs'), state = require('path').join(process.env.IPFS_PATH, 'fake.json');
const s = fs.existsSync(state) ? JSON.parse(fs.readFileSync(state)) : { dials: 0, peers: [], received: 0 };
const save = () => fs.writeFileSync(state, JSON.stringify(s)), note = line => fs.appendFileSync(${JSON.stringify(log)}, line + '\\n');
const blocks = ${JSON.stringify(blocks)}, [command, sub, arg] = process.argv.slice(2);
if (command === 'init') fs.writeFileSync(process.env.IPFS_PATH + '/config', JSON.stringify({ Bootstrap: [], Discovery: { MDNS: {} }, Routing: {}, Addresses: {}, Swarm: {} }));
else if (command === 'daemon') { note('config ' + fs.readFileSync(process.env.IPFS_PATH + '/config')); console.log('Daemon is ready'); setInterval(() => {}, 1000); }
else if (command === 'swarm' && sub === 'connect') {
  if (!arg.includes('/p2p-circuit')) { console.error('failed to dial: all dials failed'); process.exit(1); }
  s.dials++; note('introduce ' + s.dials);
  s.peers = [{ Peer: ${JSON.stringify(relayId)}, Addr: ${JSON.stringify(relayAddress.replace(/\/p2p\/.*/, ''))} },
    { Peer: ${JSON.stringify(peerId)}, Addr: ${JSON.stringify(`${relayAddress}/p2p-circuit`)} }];
  if (s.dials >= ${directOnDial}) s.peers.push({ Peer: ${JSON.stringify(peerId)}, Addr: '/ip4/198.51.100.7/udp/4001/quic-v1' });
  save();
} else if (command === 'swarm' && sub === 'peers') console.log(JSON.stringify({ Peers: s.peers }));
else if (command === 'swarm' && sub === 'disconnect') { s.peers = s.peers.filter(peer => '/p2p/' + peer.Peer !== arg); note('disconnect ' + arg); save(); }
else if (command === 'block') {
  note('fetch with ' + [...new Set(s.peers.map(peer => peer.Peer))].join(','));
  const bytes = Buffer.from(blocks[arg], 'base64'); s.received += bytes.length; save(); process.stdout.write(bytes);
} else if (command === 'refs') process.stdout.write('');
else if (command === 'bitswap' && sub === 'stat') console.log(JSON.stringify({ DataReceived: s.received + ${foreignBytes} }));
else if (command === 'bitswap' && sub === 'ledger') console.log(JSON.stringify({ Peer: arg, Recv: s.received }));
else { console.error('unexpected ' + process.argv.slice(2).join(' ')); process.exit(2); }
`, { mode: 0o700 });
    return { executable: file, log: async () => (await readFile(log, 'utf8')).trim().split('\n') };
  };
  const args = { peerId, peerAddress: ['/ip4/198.51.100.7/tcp/4001'], relayAddress: [`${relayAddress}/p2p-circuit/p2p/${peerId}`],
    rootCid, ownershipCid, choose: (first, second) => second === undefined ? 0 : first };
  const punched = await fakeKubo('punched', 2, 0);
  const result = await probeKuboPeer({ ...args, executable: punched.executable });
  assert.equal(result.ok, true);
  assert.equal(result.path, 'hole-punch');
  const [config, ...steps] = await punched.log();
  const swarm = JSON.parse(config.slice('config '.length));
  assert.equal(swarm.Swarm.EnableHolePunching, true);
  assert.ok(swarm.Addresses.Swarm.length > 0, 'the setup probe listens so DCUtR can complete');
  assert.deepEqual(steps, ['introduce 1', `disconnect /p2p/${peerId}`, 'introduce 2', `disconnect /p2p/${relayId}`,
    `fetch with ${peerId}`, `fetch with ${peerId}`]);
  const foreign = await fakeKubo('foreign', 1, 10);
  const rejected = await probeKuboPeer({ ...args, executable: foreign.executable });
  assert.equal(rejected.ok, false);
  assert.match(rejected.reason, /did not all come from the registered peer/);
});

test('pinner payroll validates frozen amounts and skips completed references on every retry', async () => {
  const { buildPinnerReceipt } = await load('js/pinner-rewards.mjs');
  const { settlePinnerReceipt } = await load('js/pinner-rewards-ui.mjs');
  const owner = Wallet.createRandom(), recipient = Wallet.createRandom().address.toLowerCase();
  const routerAddress = '0x' + '3'.repeat(40);
  const allocation = buildPinnerReceipt({ week: 'NY-2026-11-23', budgetUnits: 123456n, routerAddress,
    checksUri: `ipfs://${cid}`, checksHash: id('checks'), generatedAt: '2026-11-30T05:00:00.000Z',
    pinners: [{ wallet: recipient, successfulChecks: 20, failedChecks: 0, lastVerifiedAt: '2026-11-30T04:00:00.000Z' }] });
  const record = { allocation, metadataUri: `ipfs://${cid}`, metadataHash: id(JSON.stringify(allocation)) };
  const paid = new Set(), payouts = [];
  const payout = Object.assign(async (...args) => {
    payouts.push(args); paid.add(args[4]); return { hash: id('transaction'), wait: async () => ({ status: 1 }) };
  }, { staticCall: async () => {} });
  const router = { target: routerAddress, paused: async () => false, PAYROLL_ROLE: async () => id('role'),
    hasRole: async () => true, approvedAssets: async () => true, funds: async () => ({ exists: true, active: true }),
    contributors: async () => ({ approved: true }), fundBalances: async () => 123456n,
    completedWorkReferences: async reference => paid.has(reference), payout };
  const signer = { getAddress: async () => owner.address, provider: { getNetwork: async () => ({ chainId: 8453 }) } };
  const options = { record, router, signer, owner: owner.address, hashReference: id,
    now: Date.parse('2026-11-30T05:00:00Z'), onTransaction: async () => {} };
  assert.equal((await settlePinnerReceipt(options)).confirmed.length, 1);
  assert.equal((await settlePinnerReceipt(options)).skipped, 1);
  assert.equal(payouts.length, 1);
  assert.equal(payouts[0][3], 123456n);
  const tampered = structuredClone(record); tampered.allocation.entries[0].amountUnits = '123457';
  await assert.rejects(settlePinnerReceipt({ ...options, record: tampered }), /Invalid pinner receipt/);
  await assert.rejects(settlePinnerReceipt({ ...options, now: Date.parse('2026-11-30T04:59:59Z') }), /Only a closed/);
});

test('active pinner nodes join open pinning campaigns automatically and qualified claims are filed for review', async () => {
  const h = await harness();
  const { newYorkDayPeriod } = await load('js/payroll-week.mjs');
  await h.command('enroll'); await h.command('approve', h.owner);
  const { createPromotions } = await load('discord-bot/promotions.js');
  const { PINNER_CAMPAIGN_VERSION, pinnerEthAmounts, promotionAuthorization } = await load('js/promotions.mjs');
  let campaignCheckpoint;
  const promotional = createPromotions({ ownerWallet: h.owner.address, routerAddress: h.router.target, provider: {},
    restore: async () => campaignCheckpoint, save: async value => { campaignCheckpoint = structuredClone(value); return `ipfs://${cid}`; },
    readFunding: async () => 100000000000000000n, readPinnerProgress: h.network.campaignProgress,
    listPinners: h.network.listPinners, now: h.options.now });
  const execute = async (command, signer = h.owner) => {
    const body = { command: { revision: campaignCheckpoint?.revision || 0, ...command }, address: signer.address,
      origin, issuedAt: new Date(h.options.now()).toISOString() };
    body.signature = await signer.signMessage(promotionAuthorization(body));
    return promotional.execute(body, origin);
  };
  const draft = (await execute({ action: 'save', campaign: { template: 'pinner',
    qualificationVersion: PINNER_CAMPAIGN_VERSION, asset: 'eth', title: 'Node bonus', criteria: 'Pin community music',
    terms: 'Generated fixed terms', maxAwards: 5, qualifyingDays: 1,
    supporterRewards: [], ...pinnerEthAmounts('1250000000000000', 5),
    startsAt: '2026-11-23T12:00:00Z', endsAt: '2026-12-04T05:00:00Z', claimDeadline: '2026-12-11T05:00:00Z' } })).campaigns[0];
  assert.deepEqual(await promotional.syncCampaigns(), { joined: 0, claimed: 0 }, 'drafts never enroll anyone');
  await execute({ action: 'status', campaignId: draft.id, status: 'published' });
  assert.deepEqual(await promotional.syncCampaigns(), { joined: 1, claimed: 0 });
  const member = campaignCheckpoint.members.find(m => m.campaignId === draft.id);
  assert.equal(member.wallet, h.member.address.toLowerCase());
  assert.equal(member.enrollment, 'pinner-node');
  assert.deepEqual(await promotional.syncCampaigns(), { joined: 0, claimed: 0 }, 'enrollment is idempotent');
  const day = newYorkDayPeriod('2026-11-24');
  for (let hour = 0; hour < 20; hour++) { h.setClock(Date.parse(day.startAt) + hour * 3600000); await h.network.tick(); }
  h.setClock(Date.parse(day.endAt)); await h.network.tick();
  assert.deepEqual(await promotional.syncCampaigns(), { joined: 0, claimed: 1 });
  assert.equal(campaignCheckpoint.claims[0].status, 'submitted', 'the owner still reviews and pays');
  assert.equal(campaignCheckpoint.claims[0].qualification.days.length, 1);
});

test('Canopy pinner registries sign their own domain, name creator identity and keep no weekly pool', async () => {
  const { buildPinnerCommandMessage } = await load('js/pinner-rewards.mjs');
  const { CANOPY_PINNER_LABELS } = await load('discord-bot/canopy-campaigns.js');
  const h = await harness({ app: 'decentcanopy', weeklyRewards: false, getClosingBalance: undefined, labels: CANOPY_PINNER_LABELS,
    verifyMember: async () => id('decentcanopy-creator:shared') });
  assert.match(buildPinnerCommandMessage({ action: 'enroll' }, 'decentcanopy'), /^DecentCanopy pinner command v1/);
  assert.match(buildPinnerCommandMessage({ action: 'enroll' }), /^DecentBusking pinner command v1/);
  assert.throws(() => buildPinnerCommandMessage({ action: 'enroll' }, 'elsewhere'), /Unknown pinner app/);
  await assert.rejects(h.command('enroll', h.member, undefined, h.member.address, { signedApp: 'decentbusking' }), /signature does not match/);
  await h.command('enroll');
  await h.command('approve', h.owner);
  const other = Wallet.createRandom();
  await assert.rejects(h.command('enroll', other, await peerFor('two'), other.address), /This Canopy creator already has a registered pinner wallet/);
  const state = h.network.getState();
  assert.equal(state.app, 'decentcanopy');
  assert.equal(state.features.weeklyRewards, false);
  assert.equal(state.fundSlug, null);
  h.setClock(Date.parse('2026-11-23T14:00:00Z'));
  await h.network.tick();
  assert.equal(h.snapshot().checks.length, 1);
  h.setClock(Date.parse('2026-12-08T12:00:00Z'));
  await h.network.tick();
  assert.deepEqual(h.closingCalls, [], 'Canopy pinning never closes a weekly USDC pool');
  assert.equal(h.snapshot().campaignDays.find(day => day.day === '2026-11-23').successfulChecks, 1,
    'closed-week checks survive as campaign days before they are pruned');
  assert.equal(h.snapshot().receipts?.length || 0, 0);
  const { currentPayrollPeriod } = await load('js/payroll-week.mjs');
  const period = currentPayrollPeriod(Date.parse('2026-12-08T12:00:00Z'));
  assert.ok(h.snapshot().checks.every(check => Date.parse(check.at) >= Date.parse(period.startAt)));
});
