import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWalletMigrations } from '../discord-bot/wallet-migrations.js';
import { createWalletMigrationStore, initializeWalletMigrationStore } from '../discord-bot/wallet-migration-store.js';
import { buildMigrationAdminQueueMessage, buildWalletMigrationMessage, nftKey, walletSwitchError } from '../js/wallet-migration-data.mjs';
const { Wallet } = createRequire(new URL('../discord-bot/package.json', import.meta.url))('ethers');

const old = Wallet.createRandom();
const fresh = Wallet.createRandom();
const other = Wallet.createRandom();
const oldWallet = old.address.toLowerCase(), newWallet = fresh.address.toLowerCase();
const origin = 'https://thejollylama.github.io';
const token = { contract: other.address.toLowerCase(), tokenId: '42', balance: '2', name: 'A song' };
const discord = { id: '123456789012345678', displayName: 'Musician', verifiedAt: '2026-10-12T00:00:00.000Z' };

async function fixture({ ownerWallet } = {}) {
  let checkpoint = { schemaVersion: 2, revision: 0, migrations: {}, nonces: {} }, time = Date.now(), splitsAvailable = true;
  const holdings = { [oldWallet]: [token], [newWallet]: [{ ...token, balance: '1' }] };
  let finalizedHoldings = null;
  const links = { [oldWallet]: discord };
  const splits = [];
  const royalty = { receiver: other.address.toLowerCase(), bps: 500 };
  const checks = { payroll: { items: [] }, referrals: { items: [] }, obligations: { items: [] } };
  let transferProof = true;
  const options = {
    ownerWallet,
    store: {
      read: () => structuredClone(checkpoint),
      commit: (next, expected) => {
        assert.equal(checkpoint.revision, expected);
        checkpoint = structuredClone(next);
      },
    },
    now: () => time,
    readers: {
      holdings: async (wallet, block) => ({ tokens: ((block === 1 && finalizedHoldings) || holdings)[wallet] || [] }),
      royalty: async () => royalty,
      transfers: async ({ tokens }) => transferProof ? Object.fromEntries(tokens.map(item => [nftKey(item), item.startingOldBalance])) : {},
      discord: async wallet => ({ discord: links[wallet] || null }),
      blockTag: async ({ finalized }) => finalized ? 1 : 2,
      profile: async () => ({ displayName: 'Musician' }),
      contributors: async () => ({ contributors: [], invitedParticipants: [] }),
      splits: async () => { if (!splitsAvailable) throw new Error('RPC unavailable'); return { items: splits }; },
      ...Object.fromEntries(Object.keys(checks).map(name => [name, () => checks[name]])),
    },
  };
  const restore = async () => {
    const worker = createWalletMigrations(options);
    await worker.initialize();
    return worker;
  };
  async function sign(action, signer, { migrationId = '', from = oldWallet, to = newWallet, detail = '', ...extra } = {}) {
    const fields = { action, oldWallet: from, newWallet: to, migrationId, origin, nonce: randomUUID(),
      issuedAt: new Date(time).toISOString() };
    return { ...fields, ...extra, signature: await signer.signMessage(buildWalletMigrationMessage({ ...fields, detail })) };
  }
  return { worker: await restore(), holdings, links, splits, royalty, checks, restore, sign, tick: () => { time += 25_000; },
    freezeFinalizedHoldings: () => { finalizedHoldings = structuredClone(holdings); },
    releaseFinalizedHoldings: () => { finalizedHoldings = null; },
    setSplitsAvailable: available => { splitsAvailable = available; },
    setTransferProof: value => { transferProof = value; },
    stored: () => checkpoint };
}

test('wallet migration journal keeps one authoritative revision across workers and restarts', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'wallet-migration-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const options = { file: join(dir, 'journal.sqlite'), deployment: 'test-deployment' };
  assert.throws(() => createWalletMigrationStore(options), /ENOENT/);
  initializeWalletMigrationStore(options);
  assert.throws(() => createWalletMigrationStore({ ...options, deployment: 'other-deployment' }), /different deployment/);
  const a = createWalletMigrationStore(options), b = createWalletMigrationStore(options);
  try {
    const snapshot = a.read();
    b.commit({ ...snapshot, revision: 1, nonces: { seen: Date.now() + 300_000 } }, snapshot.revision);
    assert.throws(() => a.commit({ ...snapshot, revision: 1 }, snapshot.revision), /changed concurrently/);
    assert.equal(a.read().revision, 1);
    assert.ok(a.read().nonces.seen);
  } finally { a.close(); b.close(); }
  const reopened = createWalletMigrationStore(options);
  try { assert.equal(reopened.read().revision, 1); } finally { reopened.close(); }
});

test('migration persists after restart and only completes after the NFT and original Discord account are verified', async () => {
  const f = await fixture();
  const started = await f.worker.execute(await f.sign('intent', old), origin);
  const args = { migrationId: started.migration.id };
  const checkLink = worker => worker.execute({ action: 'check-identity', ...args }, origin);
  assert.equal((await checkLink(f.worker)).migration.identity.forwardedAt, undefined, 'an intent alone does not link the profile');
  await assert.rejects(f.worker.execute(await f.sign('accept', other, args), origin), /required wallet/);
  f.setSplitsAvailable(false);
  await assert.rejects(f.worker.execute(await f.sign('accept', fresh, args), origin), /baseline: splits unavailable/);
  f.setSplitsAvailable(true);
  await f.worker.execute(await f.sign('accept', fresh, args), origin);

  const worker = await f.restore();
  assert.equal((await checkLink(worker)).migration.identity.forwardedAt, undefined);
  f.freezeFinalizedHoldings();
  f.holdings[oldWallet] = [];
  f.tick();
  assert.equal((await checkLink(worker)).migration.identity.forwardedAt, undefined,
    'a pre-existing copy on the new wallet does not verify a transfer');

  f.holdings[newWallet] = [{ ...token, balance: '3' }];
  delete f.links[oldWallet];
  f.links[newWallet] = { ...discord, id: '000000000000000001' };
  f.tick();
  const preview = await worker.get({ id: args.migrationId });
  assert.equal(preview.status.steps.find(step => step.id === 'nfts').status, 'done');
  assert.equal((await checkLink(worker)).migration.identity.forwardedAt, undefined, 'latest balances are not final');
  f.releaseFinalizedHoldings();
  f.tick();
  const forwarded = await checkLink(worker);
  assert.equal(forwarded.status.steps.find(step => step.id === 'nfts').status, 'done');
  assert.equal(forwarded.status.steps.find(step => step.id === 'discord').status, 'active');
  assert.equal(worker.resolveWallet(oldWallet), oldWallet);
  assert.deepEqual(worker.linkedWallets(newWallet), [oldWallet]);
  assert.equal(worker.linkedProfile(newWallet).displayName, 'Musician');
  assert.equal((await checkLink(worker)).migration.identity.forwardedAt, forwarded.migration.identity.forwardedAt);
  assert.equal(f.stored().migrations[args.migrationId].events.filter(event => event.action === 'link-profile').length, 1);
  await assert.rejects(worker.execute({ action: 'complete', ...args }, origin), /Invalid or expired/);
  await assert.rejects(worker.execute(await f.sign('complete', fresh, args), origin), /Relink Discord/);

  f.links[newWallet] = discord;
  f.tick();
  assert.equal((await worker.get({ id: args.migrationId })).status.complete, true);
  f.setSplitsAvailable(false);
  await assert.rejects(worker.execute(await f.sign('complete', fresh, args), origin), /Profile & access/);
  assert.equal(worker.resolveWallet(oldWallet), oldWallet);
  f.setSplitsAvailable(true);
  const completed = await worker.execute(await f.sign('complete', fresh, args), origin);
  assert.equal(completed.status.complete, true);
  assert.equal(completed.migration.summary.nftsMoved, 1);
  assert.doesNotMatch(JSON.stringify(f.stored()), /"signature"/);
  const restarted = await f.restore();
  assert.equal(restarted.resolveWallet(oldWallet), newWallet);
  assert.equal((await restarted.get({ address: newWallet })).migration.completedAt, completed.migration.completedAt);
});

test('a signed keep applies only to held NFTs and an accepted wallet cannot join a conflicting migration', async () => {
  const f = await fixture();
  const { migration } = await f.worker.execute(await f.sign('intent', old), origin);
  const args = { migrationId: migration.id };
  await f.worker.execute(await f.sign('accept', fresh, args), origin);
  await assert.rejects(f.worker.execute(await f.sign('intent', other, { from: other.address, to: newWallet }), origin), /active migration/);
  const wrong = { ...token, tokenId: '43' };
  const keep = token => f.sign('keep-nft', old, { ...args, tokens: [token], detail: nftKey(token) });
  await assert.rejects(f.worker.execute(await keep(wrong), origin), /currently held/);
  const kept = await f.worker.execute(await keep(token), origin);
  assert.equal(kept.status.steps.find(step => step.id === 'nfts').items[0].status, 'kept');
  assert.equal(f.holdings[oldWallet][0].balance, '2');
});

test('profile collisions block cutover, unrelated NFT balances are not proof, and an escrow hold cannot be waived', async () => {
  const f = await fixture(), { worker } = f;
  const { migration } = await worker.execute(await f.sign('intent', old), origin);
  const args = { migrationId: migration.id }, check = () => worker.execute({ ...args, action: 'check-identity' }, origin);
  const conflict = { key: 'conflict', label: 'Payroll identity conflict', status: 'blocked', evidence: 'Two different contributors', blocksLink: true };
  await worker.execute(await f.sign('accept', fresh, args), origin);
  f.holdings[oldWallet] = []; f.holdings[newWallet] = [{ ...token, balance: '3' }];
  delete f.links[oldWallet]; f.links[newWallet] = discord;
  f.setTransferProof(false);
  assert.ok(!(await check()).migration.identity.forwardedAt);
  f.setTransferProof(true); f.tick(); f.checks.payroll.items.push(conflict);
  assert.ok(!(await check()).migration.identity.forwardedAt);
  f.checks.payroll.items = []; f.tick();
  f.checks.obligations.items = [{ key: 'escrow', label: 'Live escrow', status: 'blocked', evidence: 'Booked wallet still has an unpaid fee' }];
  const linked = await check();
  assert.ok(linked.migration.identity.forwardedAt);
  assert.deepEqual(worker.profileIdentity(newWallet), { originWallet: oldWallet, currentWallet: newWallet, wallets: [oldWallet, newWallet] });
  assert.equal(linked.status.awaitingAdmin, false);
  await assert.rejects(worker.execute(await f.sign('complete', fresh, args), origin), /Not complete/);
  assert.equal(worker.resolveWallet(oldWallet), oldWallet);
  assert.deepEqual(worker.payees(), {}, 'forwarded identity alone does not move song payments');
  f.checks.obligations = { error: 'History not available' }; f.tick();
  await assert.rejects(worker.execute(await f.sign('complete', fresh, args), origin), /Not complete/);
  f.checks.obligations = { items: [] }; f.tick();
  assert.ok((await worker.execute(await f.sign('complete', fresh, args), origin)).migration.completedAt);
  assert.deepEqual(worker.payees(), { [oldWallet]: newWallet });
});

test('Base transfer reader counts only requested ERC-1155s sent directly between the proved wallets after acceptance', async () => {
  const { readMigrationTransfers } = await import('../discord-bot/wallet-migration-transfers.js');
  const { Interface } = createRequire(new URL('../discord-bot/package.json', import.meta.url))('ethers');
  const iface = new Interface(['event TransferBatch(address indexed operator,address indexed from,address indexed to,uint256[] ids,uint256[] values)']);
  const log = (from, to, amounts) => ({ address: token.contract,
    ...iface.encodeEventLog('TransferBatch', [other.address, from, to, [42, 43], amounts]) });
  const provider = { getLogs: async ({ fromBlock, toBlock, topics }) => {
    assert.deepEqual([fromBlock, toBlock], [101, 105]); assert.match(topics[2], new RegExp(oldWallet.slice(2) + '$'));
    return [log(other.address, newWallet, [40, 1]), log(oldWallet, newWallet, [2, 1])];
  } };
  assert.deepEqual(await readMigrationTransfers({ provider, oldWallet, newWallet, fromBlock: 101, blockTag: 105,
    tokens: [{ ...token, startingOldBalance: '2' }] }), { [nftKey(token)]: '2' });
});

async function handOff({ rows, artistRoyalty = false }) {
  const steward = Wallet.createRandom();
  const f = await fixture({ ownerWallet: steward.address });
  if (artistRoyalty) f.royalty.receiver = oldWallet;
  const { migration } = await f.worker.execute(await f.sign('intent', old), origin);
  const args = { migrationId: migration.id };
  f.splits.push(...rows.map(([key, id]) => ({ key, kind: 'song', title: id, id, recipients: [{ wallet: oldWallet, shareBps: 2500 }] })));
  await f.worker.execute(await f.sign('accept', fresh, args), origin);
  f.holdings[oldWallet] = [];
  f.holdings[newWallet] = [{ ...token, balance: '3' }];
  delete f.links[oldWallet];
  f.links[newWallet] = discord;
  f.tick();
  assert.ok((await f.worker.execute({ action: 'check-identity', ...args }, origin)).migration.identity.forwardedAt);
  const handed = await f.worker.execute(await f.sign('complete', fresh, args), origin);
  assert.equal(handed.status.awaitingAdmin, true);
  assert.ok(handed.migration.handedOffAt);
  assert.equal(handed.migration.completedAt, undefined, 'admin items still hold payout routing on the old wallet');
  assert.equal(f.worker.resolveWallet(oldWallet), oldWallet);
  assert.equal(f.worker.awaitingAdmin(), 1);
  return { f, args, steward };
}

test('an NFT transfer alone cannot complete a resale royalty migration or change its rate', async () => {
  const { f, args } = await handOff({ rows: [], artistRoyalty: true });
  const worker = await f.restore();
  const check = () => { f.tick(); return worker.execute({ action: 'check-identity', ...args }, origin); };
  assert.equal((await check()).status.adminItems.find(item => item.kind === 'royalty').bps, 500);
  f.royalty.receiver = other.address.toLowerCase();
  assert.equal((await check()).status.adminItems.find(item => item.kind === 'royalty').status, 'blocked');
  f.royalty.receiver = '';
  assert.equal((await check()).status.steps.find(step => step.id === 'identity').status, 'unavailable');
  Object.assign(f.royalty, { receiver: newWallet, bps: 250 });
  assert.equal((await check()).migration.completedAt, undefined);
  f.royalty.bps = 500;
  assert.equal((await check()).migration.summary.royaltiesUpdated, 1);
});

test('a migrator hands off admin-only items and the worker finishes once the split is updated', async () => {
  const { f, args, steward } = await handOff({ rows: [['identity:split:song:a', 'a']] });
  const issuedAt = new Date().toISOString();
  const queue = signer => signer.signMessage(buildMigrationAdminQueueMessage({ admin: steward.address, origin, issuedAt }));
  await assert.rejects(f.worker.adminQueue({ issuedAt, signature: await queue(other) }, origin), /configured admin/);
  const listed = await f.worker.adminQueue({ issuedAt, signature: await queue(steward) }, origin);
  assert.deepEqual(listed.migrations.map(entry => entry.migration.id), [args.migrationId]);
  f.splits[0].recipients = [{ wallet: newWallet, shareBps: 2500 }];
  f.tick();
  const finished = await f.worker.execute({ action: 'check-identity', ...args }, origin);
  assert.ok(finished.migration.completedAt);
  assert.equal(f.worker.resolveWallet(oldWallet), newWallet);
  assert.equal(f.worker.awaitingAdmin(), 0);
  assert.equal(f.stored().migrations[args.migrationId].events.at(-1).by, 'worker');
});

test('an admin keep on the last waiting item puts the hand-off through', async () => {
  const { f, args, steward } = await handOff({ rows: [['identity:split:song:a', 'a'], ['identity:split:song:b', 'b']] });
  const keep = itemKey => f.sign('admin-keep', steward, { ...args, itemKey, detail: itemKey });
  const key = 'identity:split:song:a';
  await assert.rejects(f.worker.execute(await f.sign('admin-keep', other, { ...args, itemKey: key, detail: key }), origin), /required wallet|signature/i);
  f.tick();
  assert.equal((await f.worker.execute(await keep('identity:split:song:a'), origin)).migration.completedAt, undefined);
  f.tick();
  const done = await f.worker.execute(await keep('identity:split:song:b'), origin);
  assert.ok(done.migration.completedAt);
  assert.equal(f.worker.resolveWallet(oldWallet), newWallet);
  assert.deepEqual(f.stored().migrations[args.migrationId].events.slice(-2).map(event => event.action), ['admin-keep', 'complete']);
});

test('removing an old DJuke recipient does not count as verifying the replacement', async () => {
  const f = await fixture();
  const { migration } = await f.worker.execute(await f.sign('intent', old), origin);
  const args = { migrationId: migration.id };
  const key = 'identity:split:song:track';
  const row = { key, kind: 'song', title: 'A song', id: 'track', recipients: [{ wallet: oldWallet, shareBps: 2500 }] };
  f.splits.push(row);
  await f.worker.execute(await f.sign('accept', fresh, args), origin);
  const evidence = async () => {
    f.tick();
    const { status } = await f.worker.get({ id: migration.id });
    return status.steps.find(step => step.id === 'identity').items.find(item => item.key === key);
  };
  f.splits.length = 0;
  assert.equal((await evidence()).status, 'needs-admin');
  f.splits.push({ ...row, recipients: [{ wallet: newWallet, shareBps: 1000 }] });
  assert.equal((await evidence()).status, 'needs-admin');
  f.splits[0].recipients[0].shareBps = 2500;
  assert.equal((await evidence()).status, 'done');
});

test('migration uses the picked extension, resumes a rejected batch after reload, and waits for the original Discord link', async t => {
  const chrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome');
  let chromium;
  try { ({ chromium } = createRequire(new URL('../discord-bot/package.json', import.meta.url))('playwright-core')); }
  catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
  if (!chromium || !await access(chrome).then(() => true, () => false)) return t.skip('Playwright and Chromium are required');

  const f = await fixture();
  const second = { ...token, tokenId: '62', balance: '1', name: 'Another song' };
  const third = { contract: oldWallet, tokenId: '77', balance: '1', name: 'Supporter' };
  f.holdings[oldWallet] = [token, second, third];
  const split = { key: 'identity:split:song:track', kind: 'song', title: 'A song', id: 'track',
    recipients: [{ wallet: oldWallet, shareBps: 10000 }] };
  f.splits.push(split);
  const attempts = [];
  let reject = true;
  const index = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const dialogHtml = index.match(/<dialog id="wallet-migration"[\s\S]+?<\/dialog>/)[0];
  const pickerHtml = index.match(/<dialog id="wallet-picker"[\s\S]+?<\/dialog>/)[0];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        return res.end(`<!doctype html><link rel="stylesheet" href="/css/wallet-migration.css">${dialogHtml}${pickerHtml}`);
      }
      if (!/^(?:\/js\/(?:[\w.-]+\.mjs|wallet\.js)|\/css\/wallet-migration\.css)$/.test(url.pathname)) { res.writeHead(404); return res.end(); }
      const source = await readFile(new URL(`..${url.pathname}`, import.meta.url));
      res.writeHead(200, { 'Content-Type': url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript' });
      res.end(source);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: chrome, headless: true, timeout: 15_000 });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.clock.install();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(/\/api\/(?:wallet-migration|creator\/.+)/, async route => {
    const request = route.request(), url = new URL(request.url());
    try {
      let result;
      if (url.pathname.endsWith('/creator/profile')) result = { discord: f.links[url.searchParams.get('address')] };
      else if (request.method() === 'GET') result = await f.worker.get(Object.fromEntries(url.searchParams));
      else if (url.pathname.endsWith('/unlink-discord')) {
        delete f.links[oldWallet]; f.tick(); result = {};
      } else if (url.pathname.endsWith('/link-discord')) {
        result = { code: 'MOCK-CODE', expiresAt: new Date(Date.now() + 300_000).toISOString() };
      } else result = await f.worker.execute(request.postDataJSON(), base);
      await route.fulfill({ json: result });
    } catch (error) { await route.fulfill({ status: 400, json: { error: error.message } }); }
  });
  await page.exposeFunction('signFixtureMessage', (address, message) => (address === oldWallet ? old : fresh).signMessage(message));
  await page.exposeFunction('confirmFixtureBatch', (from, to, contract, ids, amounts) => {
    assert.equal(from, oldWallet);
    assert.equal(to, newWallet);
    attempts.push({ contract, ids, amounts });
    if (contract === third.contract && reject) { reject = false; throw new Error('Second batch declined'); }
    for (const id of ids) {
      const moved = f.holdings[from].find(item => item.contract === contract && item.tokenId === id);
      assert.equal(moved.balance, amounts[ids.indexOf(id)]);
      f.holdings[from] = f.holdings[from].filter(item => item !== moved);
      const before = f.holdings[to].find(item => item.contract === contract && item.tokenId === id);
      f.holdings[to] = f.holdings[to].filter(item => item !== before);
      f.holdings[to].push({ ...moved, balance: String(BigInt(moved.balance) + BigInt(before?.balance || '0')) });
    }
    f.tick();
    return { status: 1 };
  });
  await page.addInitScript(({ oldWallet, newWallet }) => {
    window.DecentConfig = { ipfsUploadServiceUrl: location.origin };
    const makeProvider = address => {
      const handlers = new Map();
      return {
        address,
        on: (name, handler) => handlers.set(name, handler),
        removeListener: name => handlers.delete(name),
        emit: (name, ...args) => handlers.get(name)?.(...args),
        async request({ method }) {
          if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [address];
          throw new Error('Method not supported');
        },
      };
    };
    const rainbow = makeProvider(oldWallet), metamask = makeProvider(newWallet);
    window.ethereum = rainbow;
    window.addEventListener('eip6963:requestProvider', () => {
      for (const [provider, name, rdns] of [[rainbow, 'Rainbow', 'me.rainbow'], [metamask, 'MetaMask', 'io.metamask']]) {
        window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { provider, info: { uuid: rdns, name, rdns } } }));
      }
    });
    window.ethers = { Contract: class {
      constructor(contract, abi, signer) { this.contract = contract; this.signer = signer; }
      async safeBatchTransferFrom(from, to, ids, amounts) {
        if (from !== this.signer.address) throw new Error('Wrong extension signed the transfer');
        const receipt = await window.confirmFixtureBatch(from, to, this.contract, ids.map(String), amounts.map(String));
        return { wait: async () => receipt };
      }
    }, BrowserProvider: class {
      constructor(raw) { this.raw = raw; }
      async getSigner(address) {
        if (address !== this.raw.address) throw new Error('Wrong extension requested');
        return { address, provider: this, signMessage: message => window.signFixtureMessage(address, message) };
      }
      async getNetwork() { return { chainId: 8453 }; }
    } };
  }, { oldWallet, newWallet });
  const open = (chooseOld = false) => page.evaluate(async chooseOld => {
    const wallet = await import('/js/wallet.js');
    wallet.initWallet();
    await import('/js/wallet-migration.mjs');
    if (chooseOld) return void wallet.openWalletPicker();
    document.dispatchEvent(new CustomEvent('open-wallet-migration'));
  }, chooseOld);
  await page.goto(base);
  await open(true);
  const picker = page.getByRole('dialog', { name: 'Choose a wallet' });
  const choose = name => picker.getByRole('button', { name, exact: true }).click({ timeout: 5000 });
  await choose('Rainbow');
  await picker.waitFor({ state: 'hidden', timeout: 5000 });
  await open();
  const modal = page.getByRole('dialog', { name: 'Migrate wallets' });
  const press = name => modal.getByRole('button', { name, exact: true }).click({ timeout: 5000 });
  await modal.getByRole('textbox', { name: 'New wallet' }).fill(newWallet);
  await press(`Sign with ${oldWallet.slice(0, 6)}…${oldWallet.slice(-4)}`);
  await press('Switch account');
  await choose('MetaMask');
  await page.evaluate(() => window.ethereum.emit('accountsChanged', [window.ethereum.address]));
  await press('Sign acceptance');
  await modal.getByRole('checkbox', { name: 'Send A song', exact: true }).waitFor({ timeout: 5000 });
  assert.equal(await modal.locator('.wm-nft-list input:checked').count(), 3);
  await press('Switch account');
  await choose('Rainbow');
  await press('Send 3 NFTs (4 copies) · 2 transactions');
  await modal.getByText('Second batch declined', { exact: false }).waitFor({ timeout: 5000 });
  await modal.getByRole('button', { name: 'Send 1 NFT · 1 transaction', exact: true }).waitFor({ timeout: 5000 });
  await page.reload();
  await open();
  await press('Send 1 NFT · 1 transaction');
  const identity = modal.locator('[data-migration-stage]');
  await modal.locator('.wm-step.is-awaiting-admin[data-step="identity"]').waitFor({ timeout: 5000 });
  await modal.getByRole('button', { name: 'Unlink old', exact: true }).waitFor({ timeout: 5000 });
  await modal.locator('.wm-step[data-step="identity"] button').click();
  await identity.locator('[data-item="identity:forwarding"].is-done').waitFor({ timeout: 5000 });
  await identity.locator('li .wm-chip.is-needs-admin', { hasText: '✓ Pending admin approval' }).waitFor({ timeout: 5000 });
  assert.equal(await identity.getByRole('button').count(), 0);
  assert.equal(await identity.getByRole('link').count(), 0);
  assert.deepEqual(f.worker.linkedWallets(newWallet), [oldWallet]);
  await modal.locator('.wm-step[data-step="discord"] button').click();
  await press('Unlink old');
  await press('Switch account');
  await choose('MetaMask');
  await press('Get link code');
  await modal.getByText('/creator-link code:MOCK-CODE').waitFor({ timeout: 5000 });
  assert.equal(await modal.locator('[data-migration-complete]').count(), 0);
  f.links[newWallet] = discord; f.tick();
  await press('Re-read wallets, chain and Discord');
  assert.equal(await modal.locator('[data-migration-complete]').count(), 0);
  await modal.getByRole('button', { name: 'Sign and finish migration', exact: true }).waitFor({ timeout: 5000 });
  assert.doesNotMatch(await modal.locator('[data-migration-stage]').innerText(), /\bnull\b/);
  await press('Sign and finish migration');
  await modal.getByText('You’re all set', { exact: false }).waitFor({ timeout: 5000 });
  await modal.locator('.wm-chip.is-needs-admin', { hasText: '✓ Pending admin approval' }).first().waitFor({ timeout: 5000 });
  assert.equal(f.worker.awaitingAdmin(), 1);
  const handoff = page.evaluate(() => new Promise(resolve => document.addEventListener('wallet-migration-handoff',
    event => resolve(event.detail), { once: true })));
  await page.clock.fastForward(4_000);
  assert.equal((await handoff).wallet, newWallet);
  await modal.waitFor({ state: 'hidden', timeout: 5000 });
  split.recipients[0].wallet = newWallet;
  f.tick();
  await open();
  await modal.getByText('Wallet checklist complete').waitFor({ timeout: 5000 });
  await modal.locator('.wm-step.is-done').last().waitFor({ timeout: 5000 });
  assert.equal(await modal.locator('.wm-step.is-done').count(), 4);
  assert.deepEqual(attempts.map(({ ids, amounts }) => [ids, amounts]), [
    [['42', '62'], ['2', '1']], [['77'], ['1']], [['77'], ['1']],
  ]);
  assert.deepEqual(errors, []);
});

test('wallets without in-page account switching get manual switch guidance', () => {
  const target = '0xe4fa000000000000000000000000000000004533';
  for (const failure of [{ code: 4200, message: 'Method not supported' }, { code: -32601, message: 'x' },
    new Error('Method not supported')]) {
    assert.match(walletSwitchError(failure, target).message, /Open your wallet, switch to 0xe4fa…4533/);
  }
  const rejected = { code: 4001, message: 'User rejected the request.' };
  assert.equal(walletSwitchError(rejected, target), rejected);
});
