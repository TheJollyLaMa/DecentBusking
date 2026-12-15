const test = require('node:test');
const assert = require('node:assert/strict');
const { Interface, ZeroAddress, ZeroHash, id } = require('../discord-bot/node_modules/ethers');

const wallet = '0x1111111111111111111111111111111111111111', other = '0x2222222222222222222222222222222222222222';
const retiredQueue = '0x9ebf98367319E6c8b15b5517d808CCfEb3dddA61', campaign = '0xc73c9623C6E8E9c43872b1883ae4A290F2BAdD6F';
const retiredTv = '0x493148973Ba862CFa1709310c103BDa81dba71fC', tv = '0x82a21D2039C239d141a26Fa82999bFC2b295aba6';
const legacyLive = '0x20C08F2e877389D68cFbcF49664211E8CE9554Ec', assetLive = '0x64A5CE57c5dA4C35688b72366Ec505E020ec9Ce8';
const dj02 = '0x333Aa353d6fc70aE79Cf91CE090645CD740FEf59', pin = 62_000_000;
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const aggregate = new Interface(['function aggregate3((address target,bool allowFailure,bytes callData)[]) view returns((bool success,bytes returnData)[])']);
const bh = n => id('block:' + n);

// ABI-level fake ethers Provider. No signer, latest view, or network fallback.
async function fixture() {
  const { createWalletMigrationObligationsReader } = await import('../discord-bot/wallet-migration-obligations.js');
  const { devertQueueAbi } = await import('../js/devert-queue.mjs');
  const { DEVERT_ABI } = await import('../discord-bot/devert.js');
  const { DJUKE_ABI } = await import('../discord-bot/djuke.js');
  const { DMTV_ESCROW_ABI } = await import('../js/dmtv-escrow.mjs');
  const { LIVE_ESCROW_ABI, LIVE_ASSET_ESCROW_ABI } = await import('../js/live-bookings.mjs');
  const common = new Interface(['function hasRole(bytes32,address) view returns(bool)', 'function artistCredits(address) view returns(uint256)',
    'function isWallet(address) view returns(bool)', 'function nextCampaignId() view returns(uint256)']);
  const ifaces = [common, new Interface(DEVERT_ABI), new Interface(DMTV_ESCROW_ABI), new Interface(devertQueueAbi(1)),
    new Interface(devertQueueAbi(2)), new Interface(LIVE_ESCROW_ABI), new Interface(LIVE_ASSET_ESCROW_ABI)];
  const catalog = new Interface(['event VideoConfigured(bytes32 indexed videoId,bytes32 indexed mediaHash,address creator,uint8 lanes)']);
  const liveAbi = ifaces.at(-2), assetAbi = ifaces.at(-1), djAbi = new Interface(DJUKE_ABI), now = 1_800_000_000;
  const s = { pages: [], logs: [], receipts: new Map(), network: 8453n, epoch: 0, env: {},
    live: { schemaVersion: 1, revision: 1, bookings: [] }, radio: { version: 1, requests: [] }, height: pin };
  function emit(address, abi, name, args, blockNumber) {
    const data = abi.encodeEventLog(abi.getEvent(name), args);
    s.logs.push({ ...data, blockNumber, blockHash: bh(blockNumber), address });
  }
  const provider = {
    getNetwork: async () => ({ chainId: s.network }),
    getBlock: async number => ({ number, hash: s.epoch ? id('fork:' + number) : bh(number), timestamp: now }),
    getTransactionReceipt: async tx => s.receipts.get(tx) || null,
    async getLogs(filter) {
      s.pages.push(filter);
      assert.ok(filter.toBlock <= s.height);
      if (s.failLogs) throw Error('private rpc URL');
      return s.logs.filter(l => same(l.address, filter.address) && l.blockNumber >= filter.fromBlock && l.blockNumber <= filter.toBlock &&
        filter.topics.every((t, i) => t === l.topics[i]));
    },
    async call({ to, data, blockTag }) {
      assert.equal(blockTag, s.height);
      assert.ok(same(to, '0xcA11bde05977b3631167028862bE2a173976CA11'));
      const [batch] = aggregate.decodeFunctionData('aggregate3', data);
      const rows = batch.map(({ target, allowFailure, callData }) => {
        assert.equal(allowFailure, false);
        const iface = same(target, dj02) && djAbi.getFunction(callData.slice(0, 10)) ? djAbi :
          same(target, assetLive) && assetAbi.getFunction(callData.slice(0, 10)) ? assetAbi :
          ifaces.find(i => i.getFunction(callData.slice(0, 10)));
        const { name, args } = iface.parseTransaction({ data: callData });
        const custom = s.query?.(target, name, args);
        const values = custom ?? ({ headRequestId: [0], nextRequestId: [0], nextCampaignId: [1], tail: [0], artistCredits: [0], hasRole: [false], isWallet: [false] })[name];
        if (!values) throw Error(`unexpected ${name}`);
        return [true, iface.encodeFunctionResult(name, values)];
      });
      return aggregate.encodeFunctionResult('aggregate3', [s.shortBatch ? rows.slice(1) : rows]);
    },
  };
  for (const [hash, contractAddress] of [
    ['0x2e612f7c3cacbb12c81d82c5d4284c610b6ac2ff3a289aceca67d3f633c994d7', retiredTv],
    ['0x4f6e4adf9178383398d822e108450527c928e3d02cd6cb933f5df837c5f084f4', tv],
  ]) s.receipts.set(hash, { status: 1, hash, contractAddress, blockNumber: 59500000, blockHash: bh(59500000) });
  const read = createWalletMigrationObligationsReader({ provider, logSpan: 1_000_000, env: s.env,
    readLiveBookings: async () => s.live, readLegacyDmtv: async () => s.radio });
  return { s, read: () => read(wallet, s.height), emit, liveAbi, assetAbi, catalog, now };
}
const status = (r, suffix) => {
  assert.ifError(r.error && new Error(r.error));
  const item = r.items.find(i => i.key.endsWith(suffix));
  assert.ok(item, suffix);
  return item.status;
};

test('full pinned ranges: old removed advert, expired/cancelled reservations, active boost, retired artist credit and catalog permissions', async () => {
  const { s, read, emit, now, catalog } = await fixture();
  const vid = id('archived video');
  emit(retiredTv, catalog, 'VideoConfigured', [vid, vid, wallet, 2], 59500000);
  let closed = false;
  s.query = (a, m, args) => {
    if (same(a, retiredQueue)) {
      if (m === 'nextRequestId') return [145];
      if (m === 'getRequest') return [[1, args[0] === 0n ? wallet : other, 1000000, args[0] || closed ? 2 : 0, 'ad', 'ipfs://ad', other]];
      if (m === 'removedCampaigns') return [true];
    }
    if (same(a, retiredTv)) {
      if (m === 'videos') return [wallet, vid, closed ? 0 : 2];
      if (m === 'tail') return [args[0] === 1n ? 134 : 0];
      if (m === 'requests') return [vid, vid, args[1] < 2n ? wallet : other, other, now - 99, closed ? 4 : args[1] === 0n ? 1 : args[1] === 1n ? 3 : 2];
      if (m === 'hasRole') return [!closed && args[0] === id('CATALOG_ROLE')];
    }
    if (same(a, campaign)) {
      if (m === 'nextCampaignId') return [3];
      if (m === 'getCampaign') return [[wallet, 'campaign', 'ipfs://x', now - 20, args[0] === 1n || closed ? now - 1 : now + 80, 1, 5, 5, 0, 0, 0]];
    }
    if (same(a, dj02)) {
      if (m === 'artistCredits') return [closed ? 0 : 9007199254740993n];
      if (m === 'headRequestId') return [closed ? 211 : 210];
      if (m === 'nextRequestId') return [211];
      if (m === 'getRequest') return [[vid, other, 1000000, false, 1, [wallet], [10000]]];
    }
  };
  const r = await read();
  for (const key of [':ad:0', ':reserve:1:0', ':reserve:1:1', ':campaign:2', ':role:CATALOG_ROLE', `:video:${vid}`, ':legacy-request:210'])
    assert.equal(status(r, key), 'blocked');
  assert.equal(status(r, `${dj02.toLowerCase()}:artist-credit`), 'done', 'credit stays withdrawable by the old wallet');
  assert.equal(status(r, ':campaign:1'), 'done');
  assert.ok(r.items.some(i => i.evidence.includes('9007199254740993 USDC base units')));
  const n = s.pages.length;
  closed = true; s.height++;
  const settled = await read();
  assert.ok(settled.items.every(i => i.status === 'done'));
  assert.ok(s.pages.slice(n).every(page => page.fromBlock === pin + 1));
});

test('discover unjournaled live bookings, expiry is not a refund, fee and gift settle independently', async () => {
  const { s, read, emit, liveAbi, assetAbi, now } = await fixture();
  const key = id('outside-journal');
  const terms = [other, ZeroAddress, 7, now - 200, now - 100, 15, key, other, 75, 1, wallet];
  emit(legacyLive, liveAbi, 'BookingFunded', [key, wallet, other, 7, key, 'ipfs://terms'], 52942855);
  emit(assetLive, assetAbi, 'Funded', [key, other, other, terms, 'ipfs://terms'], 59704864);
  let settled = false;
  s.query = (a, m) => {
    if (m !== 'bookings') return;
    return same(a, legacyLive) ? [[wallet, other, 7, 7, now - 200, now - 100, now - 10, 15, 15, 0, key, settled ? 4 : 2]]
      : [[terms, other, 3, settled ? 5 : 3]];
  };
  const result = await read();
  assert.equal(status(result, `:${key}`), 'blocked');
  assert.equal(status(result, `:${key}:gift`), 'blocked'); // old wallet is only the unindexed gift treasury
  assert.match(result.items.find(i => i.key.endsWith(`:${key}`)).evidence, /expire/);
  settled = true; s.height++;
  const next = await read();
  assert.equal(status(next, `:${key}`), 'done');
  assert.equal(status(next, `:${key}:gift`), 'done');
});

test('community-fund cancellation and even a checkpoint "paid" are not settlement without a matching pinned receipt', async () => {
  const { s, read, now } = await fixture();
  const b = { id: 'friday:1', mode: 'phase0', chainId: 8453, wallet, eventId: 'friday', transactions: {}, cancelled: true,
    amountUnits: '25', approvedUnits: '25', status: 'funded', startUtc: new Date((now - 200) * 1000), endUtc: new Date((now - 100) * 1000) };
  s.live.bookings.push(b);
  const suffix = `schedule:${id(b.id)}`;
  assert.equal(status(await read(), suffix), 'blocked');
  b.status = 'paid';
  assert.match((await read()).error, /no confirmed receipt/);
  const hash = id('payout');
  b.transactions.payout = { status: 'confirmed', hash };
  const { LIVE_FUND, LIVE_ROUTER, LIVE_USDC, workReference } = await import('../js/live-bookings.mjs');
  const abi = new Interface(['event PayrollPaid(bytes32 indexed fundId,address indexed asset,address indexed recipient,uint256 amount,bytes32 workReference,bytes32 repositoryIdHash,bytes32 contributorIdHash,string metadataUri,bytes32 metadataHash)']);
  const receipt = { hash, status: 1, blockNumber: pin + 1, blockHash: bh(pin + 1), to: LIVE_ROUTER, logs: [] };
  s.receipts.set(hash, receipt);
  const log = payee => ({ address: LIVE_ROUTER, ...abi.encodeEventLog(abi.getEvent('PayrollPaid'),
    [id(LIVE_FUND), LIVE_USDC, payee, 25, id(workReference(b)), ZeroHash, ZeroHash, '', ZeroHash]) });
  receipt.logs.push(log(other));
  assert.match((await read()).error, /canonical receipt unavailable/);
  s.height++;
  assert.match((await read()).error, /does not prove settlement/);
  receipt.logs = [log(wallet)];
  assert.equal(status(await read(), suffix), 'done');
});

test('unknowns fail closed, never use an empty inventory, incomplete log page or a wrong deployment', async () => {
  const { s, read } = await fixture();
  s.env.DMTV_ESCROW_ADDRESS = other;
  assert.match((await read()).error, /Unreviewed deployment/);
  delete s.env.DMTV_ESCROW_ADDRESS;
  s.network = 1n;
  assert.match((await read()).error, /Base chain/);
  s.network = 8453n; s.shortBatch = true;
  assert.match((await read()).error, /Incomplete/);
  s.shortBatch = false; s.failLogs = true;
  assert.deepEqual(await read(), { error: 'DMTv escrow and catalog: unavailable or invalid evidence' });
  s.failLogs = false; s.live = null;
  assert.match((await read()).error, /live-bookings checkpoint required/);
  s.live = { schemaVersion: 1, revision: 0, bookings: [] }; s.radio = null;
  assert.match((await read()).error, /radio checkpoint unavailable/);
});

test('checkpoint readers use GET only and do not resurrect an older empty journal', async () => {
  const { createObligationCheckpointReaders } = await import('../discord-bot/wallet-migration-obligations.js');
  const visits = [];
  const { readLegacyDmtv } = createObligationCheckpointReaders({ pinataJwt: 'fixture', filesApiUrl: 'https://files.invalid/v3/files',
    gateway: 'https://gateway.invalid', gatewayAccessToken: '', fetchImpl: async (url, opts) => {
      assert.equal(opts.method ?? 'GET', 'GET');
      url = new URL(url);
      if (url.hostname === 'files.invalid') {
        assert.equal(url.searchParams.get('name'), 'decentbusking-dmtv-radio.json');
        return Response.json({ data: { files: ['new','old'].map((cid, i) => ({ cid, name: 'decentbusking-dmtv-radio.json',
          created_at: `2026-12-0${2-i}T00:00:00Z`, keyvalues: { app: 'decentbusking', kind: 'dmtv-radio', schema: '1' } })) } });
      }
      if (url.pathname === '/v3/gateways') return Response.json({ data: { rows: [] } });
      visits.push(url.pathname);
      return url.pathname === '/ipfs/old' ? Response.json({ version: 1, requests: [] }) : new Response(null, { status: 404 });
    } });
  await assert.rejects(readLegacyDmtv(), /restore failed/i);
  assert.ok(visits.length && visits.every(path => path === '/ipfs/new'));
});
