// Read-only Base inventory. Do not use the playback readers here: their windows
// skip old refunds, and several of the runtime wrappers also reconcile/write.
import { Interface, ZeroAddress, ZeroHash, getAddress, id } from 'ethers';
import { devertQueueAbi } from '../js/devert-queue.mjs';
import { DEVERT_ABI } from './devert.js';
import { DJUKE_ABI } from './djuke.js';
import { DMTV_ESCROW_ABI } from '../js/dmtv-escrow.mjs';
import { isDmtvRadioCheckpoint, verifyDmtvRadioReceipts } from './dmtv-queue.js';
import { createPinataStateStore } from './ipfs-state.js';
import { LIVE_ESCROW_ABI, LIVE_ASSET_ESCROW_ABI, LIVE_ASSET_VERSION, LIVE_FUND, LIVE_ROUTER,
  LIVE_USDC, LIVE_PILOT_POLICY, matchesAssetBooking, workReference } from '../js/live-bookings.mjs';
import { liveGiftWorkLabel, pilotGiftToken } from '../js/live-gift-escrow.mjs';
import { NFT_ESCROW, NFT_ESCROW_ABI } from '../js/nft-escrow.mjs';
import { SONG_SPLIT_WALLET_ABI } from '../js/song-split-wallet.mjs';

// DecentMarket a617442: deployments/{devert*,djuke*,live-performance*,song-split*}-base.json,
// DEPLOYMENTS.md, plus DecentBusking scripts/verify-basescan.mjs and README's two DMTv escrows.
// Addresses are additive, not selected by checkout flags. An unknown configured replacement
// is an error until its ABI, settlement semantics and deployment boundary are audited.
const campaigns = ['0x135Cbc573F87637158eb3186C87c584fb0B34CD9', '0xc73c9623C6E8E9c43872b1883ae4A290F2BAdD6F'];
const queues = ['0x9ebf98367319E6c8b15b5517d808CCfEb3dddA61', '0xe54609f022A8D760417E7cc0Eea6360b6E1D11Bb',
  '0x3A771295af7F15B68c53251683916b65440eD8d3'];
const dmtv = [
  ['0x493148973Ba862CFa1709310c103BDa81dba71fC', '0x2e612f7c3cacbb12c81d82c5d4284c610b6ac2ff3a289aceca67d3f633c994d7'],
  ['0x82a21D2039C239d141a26Fa82999bFC2b295aba6', '0x4f6e4adf9178383398d822e108450527c928e3d02cd6cb933f5df837c5f084f4'],
];
const djuke = ['0x153ef59a57C9A88cbB7822252B5d9D0B11E48F0E', '0x333Aa353d6fc70aE79Cf91CE090645CD740FEf59',
  '0x5d07489163feBCdB39C9F579CCC36dff5A067FF9', '0xBBCb7F7369978cbdc32C6719B1d24B07f3d55619', '0xf51D2F7892cF9D49e14DF4afDf227a59ee170A51'];
const live = '0x20C08F2e877389D68cFbcF49664211E8CE9554Ec';
const assets = '0x64A5CE57c5dA4C35688b72366Ec505E020ec9Ce8';
const factory = '0x05D1151d75b4369343f983F5F0233bdcEc5ba84A';
const envDeployments = {
  DEVERT_CONTRACT_ADDRESS: campaigns, DEVERT_QUEUE_CONTRACT_ADDRESS: queues, DJUKE_CONTRACT_ADDRESS: djuke,
  DJUKE_PLAYLIST_BATCH_ADDRESS: djuke, DMTV_ESCROW_ADDRESS: dmtv.map(([a]) => a),
  LIVE_PERFORMANCE_ESCROW_ADDRESS: [live], LIVE_PERFORMANCE_ASSET_ESCROW_ADDRESS: [assets], SONG_SPLIT_WALLET_FACTORY: [factory],
};
const readonly = entries => new Interface(entries.filter(entry => entry.startsWith('event ') || entry.includes(' view ') || entry.includes(' pure ')));
const campaignAbi = readonly([...DEVERT_ABI, 'function nextCampaignId() view returns(uint256)']);
const queueAbis = [1, 2].map(n => readonly(devertQueueAbi(n)));
const videoAbi = readonly([...DMTV_ESCROW_ABI, 'event VideoConfigured(bytes32 indexed videoId,bytes32 indexed mediaHash,address creator,uint8 lanes)']);
const liveAbi = readonly(LIVE_ESCROW_ABI), assetAbi = readonly(LIVE_ASSET_ESCROW_ABI);
const jukebox = readonly(DJUKE_ABI);
const sidecar = readonly(NFT_ESCROW_ABI), splitAbi = readonly(SONG_SPLIT_WALLET_ABI);
const common = readonly(['function artistCredits(address) view returns(uint256)', 'function hasRole(bytes32,address) view returns(bool)',
  'function isWallet(address) view returns(bool)', 'function balanceOf(address) view returns(uint256)']);
const router = new Interface([
  'event PayrollPaid(bytes32 indexed fundId,address indexed asset,address indexed recipient,uint256 amount,bytes32 workReference,bytes32 repositoryIdHash,bytes32 contributorIdHash,string metadataUri,bytes32 metadataHash)',
  'event FundRecovered(bytes32 indexed fundId,address indexed asset,address indexed recipient,uint256 amount)',
]);
const multicall = '0xcA11bde05977b3631167028862bE2a173976CA11';
const aggregate = readonly(['function aggregate3((address target,bool allowFailure,bytes callData)[]) view returns((bool success,bytes returnData)[])']);
const equal = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
const hash = h => /^0x[\da-f]{64}$/i.test(h);
function check(ok, message) { if (!ok) throw new EvidenceError(message); }
class EvidenceError extends Error {}
const party = a => getAddress(a) !== ZeroAddress;
const count = n => { check(typeof n === 'bigint' && n >= 0n && n <= BigInt(Number.MAX_SAFE_INTEGER), 'Invalid contract counter'); return Number(n); };

// No wallet/signer, send(), or mutable ABI exposed. All eth_call traffic, including
// Multicall3, uses the caller's exact numeric blockTag. No missing/failed row is skipped.
function calls(provider, blockTag) {
  return async (address, abi, method, args) => {
    const result = [];
    for (let i = 0; i < args.length; i += 48) {
      const batch = args.slice(i, i + 48).map(a => [address, false, abi.encodeFunctionData(method, a)]);
      const raw = await provider.call({ to: multicall, data: aggregate.encodeFunctionData('aggregate3', [batch]), blockTag });
      const [rows] = aggregate.decodeFunctionResult('aggregate3', raw);
      check(rows.length === batch.length, `Incomplete ${method} batch at ${address}`);
      for (const row of rows) {
        check(row.success, `Unreadable ${method} at ${address}`);
        const values = abi.decodeFunctionResult(method, row.returnData);
        result.push(values.length === 1 ? values[0] : values);
      }
    }
    return result;
  };
}
async function sequence(from, until, visit) {
  check(until >= from, 'Invalid enumeration bounds');
  for (let n = from; n < until; n += 48) await visit(Array.from({ length: Math.min(48, until - n) }, (_, i) => n + i));
}

// Only cache discovered IDs, never status/balances. Publish complete ranges only.
// The Base router already subdivides provider-limited eth_getLogs ranges; an
// archive provider must either return complete ranges or reject the request.
function eventIndex(provider, logSpan) {
  const cache = new Map();
  return async (address, abi, name, start, topic, block) => {
    const topics = [abi.getEvent(name).topicHash, ...(topic ? [topic] : [])];
    const key = `${address}:${topics}`;
    const prev = cache.get(key);
    const reuse = prev && prev.height <= block.number && equal((await provider.getBlock(prev.height))?.hash, prev.hash);
    const ids = new Set(reuse ? prev.ids : []);
    check(Number.isSafeInteger(start) && start >= 0 && start <= block.number, 'Invalid log deployment boundary');
    let from = reuse ? prev.height + 1 : start;
    for (; from <= block.number; from += logSpan) {
      const to = Math.min(from + logSpan - 1, block.number);
      const logs = await provider.getLogs({ address, topics, fromBlock: from, toBlock: to });
      check(Array.isArray(logs), 'Missing event page');
      for (const log of logs) {
        check(equal(log.address, address) && !log.removed && hash(log.blockHash) && Number.isSafeInteger(log.blockNumber) &&
          log.blockNumber >= from && log.blockNumber <= to && topics.every((v, i) => equal(log.topics[i], v)), 'Invalid history log');
        const args = abi.parseLog(log)?.args;
        check(args && hash(args[0]) && args[0] !== ZeroHash, 'Invalid escrow/catalog identifier');
        ids.add(args[0]);
      }
    }
    check(equal((await provider.getBlock(block.number))?.hash, block.hash), 'Base block changed while indexing');
    cache.set(key, { height: block.number, hash: block.hash, ids });
    return ids;
  };
}

async function devert(c) {
  for (const a of campaigns) {
    const end = count(await c.one(a, campaignAbi, 'nextCampaignId'));
    await sequence(1, end, async ids => {
      const rows = await c.read(a, campaignAbi, 'getCampaign', ids.map(i => [i]));
      rows.forEach((r, i) => {
        check(party(r.advertiser) && r.startedAt > 0n && r.expiresAt > r.startedAt, 'Invalid campaign');
        if (!equal(r.advertiser, c.wallet)) return;
        const active = r.expiresAt > c.time;
        c.item(a, `campaign:${ids[i]}`, `DVert campaign #${ids[i]}`, active,
          active ? `Advertiser removal authority and DJuke boost eligibility bound to old wallet until ${r.expiresAt}` : 'Expired campaign; advertiser is history');
      });
    });
  }
  for (const [index, a] of queues.entries()) {
    const abi = queueAbis[index ? 1 : 0];
    const end = count(await c.one(a, abi, 'nextRequestId'));
    await sequence(0, end, async ids => {
      const rows = await c.read(a, abi, 'getRequest', ids.map(i => [i]));
      for (const [i, r] of rows.entries()) {
        check(party(r.payer) && r.campaignId > 0n && r.amount > 0n && r.status <= 2n, 'Invalid paid advert request');
        if (!equal(r.payer, c.wallet)) continue;
        const pending = r.status === 0n;
        c.item(a, `ad:${ids[i]}`, `DVert paid request #${ids[i]}`, pending, pending
          ? await c.one(a, abi, 'removedCampaigns', [r.campaignId]) ? `Removed; only old payer can claimRefund (${r.amount} USDC units)` : 'Unfulfilled; any removal refund belongs to old payer'
          : r.status === 1n ? 'Fulfilled; payer is history' : 'Refunded on chain');
      }
    });
  }
}

async function canonicalReceipt(c, tx) {
  check(hash(tx), 'Invalid receipt identifier');
  const r = await c.provider.getTransactionReceipt(tx);
  check(r && equal(r.hash, tx) && r.status === 1 && hash(r.blockHash) && Number.isSafeInteger(r.blockNumber) &&
    r.blockNumber >= 0 && r.blockNumber <= c.block.number && equal((await c.provider.getBlock(r.blockNumber))?.hash, r.blockHash),
  'Confirmed canonical receipt unavailable at migration block');
  return r;
}

async function video(c) {
  const members = new Map(), splitBalances = new Set();
  const includesWallet = async creator => {
    if (equal(creator, c.wallet)) return true;
    if (!members.has(creator)) {
      let member = false;
      if (await c.one(factory, common, 'isWallet', [creator])) {
        const [recipients, shares] = await c.one(creator, splitAbi, 'split');
        check(recipients.length > 0 && recipients.length === shares.length && shares.reduce((v, s) => v + s, 0n) === 10000n, 'Invalid split wallet');
        member = recipients.some((a, i) => equal(a, c.wallet) && shares[i] > 0n);
        if (member && !splitBalances.has(creator)) {
          splitBalances.add(creator);
          const balance = await c.one(LIVE_USDC, common, 'balanceOf', [creator]);
          if (balance) c.item(creator, 'distribution', 'DMTv split-wallet distribution', true, `${balance} undistributed USDC units; immutable split names old wallet`);
        }
      }
      members.set(creator, member);
    }
    return members.get(creator);
  };
  for (const [a, creation] of dmtv) {
    const receipt = await canonicalReceipt(c, creation);
    check(equal(receipt.contractAddress, a), 'DMTv deployment receipt mismatch');
    const videos = [...await c.index(a, videoAbi, 'VideoConfigured', receipt.blockNumber, null, c.block)];
    const configs = await c.read(a, videoAbi, 'videos', videos.map(v => [v]));
    for (const [i, cfg] of configs.entries()) {
      check(party(cfg.creator) && cfg.mediaHash !== ZeroHash && cfg.lanes <= 3n, 'Invalid registered video');
      if (await includesWallet(cfg.creator)) c.item(a, `video:${videos[i]}`, 'DMTv registered payee', cfg.lanes !== 0n,
        cfg.lanes ? `Enabled lanes mask ${cfg.lanes}; configured creator/payee ${cfg.creator} still pays old wallet` : 'Disabled in both lanes');
    }
    for (const lane of [0, 1]) {
      const end = count(await c.one(a, videoAbi, 'tail', [lane]));
      await sequence(0, end, async ids => {
        const rows = await c.read(a, videoAbi, 'requests', ids.map(i => [lane, i]));
        for (const [i, r] of rows.entries()) {
          check(party(r.payer) && party(r.creator) && r.videoId !== ZeroHash && r.refundAt > 0n &&
            r.status >= 1n && r.status <= 4n, 'Invalid DMTv reservation');
          const payer = equal(r.payer, c.wallet), payee = await includesWallet(r.creator);
          if (!payer && !payee) continue;
          const refundable = r.status === 3n || r.status === 1n && r.refundAt <= c.time;
          const open = refundable ? payer : r.status === 1n;
          const detail = refundable ? payer ? 'Refund available to old payer via claimRefund' : 'No creator payout possible; refund belongs to payer'
            : r.status === 1n ? payer ? 'Pending; old payer owns fallback refund' : 'Pending; creator payout still bound to old wallet'
            : r.status === 2n ? 'Settled on chain' : 'Refunded on chain';
          c.item(a, `reserve:${lane}:${ids[i]}`, `DMTv lane ${lane} reservation #${ids[i]}`, open, detail);
        }
      });
    }
  }
}

async function liveContracts(c, bookings) {
  for (const [a, abi, event, start] of [[live, liveAbi, 'BookingFunded', 52942855], [assets, assetAbi, 'Funded', 59704864]]) {
    // giftTreasury is not indexed. Scan all Funded IDs, not just performer and funder topics.
    const ids = [...await c.index(a, abi, event, start, null, c.block)];
    const rows = await c.read(a, abi, 'bookings', ids.map(k => [k]));
    for (const [i, r] of rows.entries()) {
      const key = ids[i], t = a === live ? r : r.terms;
      check(party(t.performer) && party(r.funder) && t.amount > 0n, 'Invalid funded booking');
      bookings.set(`${a}:${key}`, r);
      const p = equal(t.performer, c.wallet), f = equal(r.funder, c.wallet);
      if (a === live) {
        check(r.status >= 1n && r.status <= 4n, 'Unknown legacy booking status');
        if (!p && !f) continue;
        const open = r.status < 3n;
        c.item(a, key, 'Live USDC escrow', open, open ? r.claimDeadline < c.time
          ? 'Deadline passed; expire must still return remaining fee to funder' : 'Funded or approved; performer claim or funder refund outstanding'
          : r.status === 3n ? 'Paid on chain' : 'Refunded on chain');
      } else {
        const treasury = equal(t.giftTreasury, c.wallet);
        const fee = Number(r.feeStatus), gift = Number(r.giftStatus);
        check(fee >= 1 && fee <= 6 && gift >= 0 && gift <= 6 && (gift === 0) === equal(t.collection, ZeroAddress), 'Unknown asset booking state');
        if (p || f) {
          const bound = fee === 1 || fee === 2 && p || fee === 4 && f || fee === 6 && p;
          c.item(a, `${key}:fee`, 'Live asset escrow fee', bound, ['','Funded; performer claim or funder refund remains',
            'Approved; payable only to performer','Paid to performer','Refund pending to funder','Refunded to funder',
            'Administrator recovered fee, not a performer payment; shortfall unverified'][fee]);
        }
        if (gift && (p || treasury || f)) {
          const bound = gift === 1 && (p || treasury) || gift === 2 && p || gift === 3 && treasury || gift === 6 && (p || treasury);
          c.item(a, `${key}:gift`, 'Live asset escrow gift', bound, ['', 'Reserved; performer delivery or treasury return pending',
            'Approved; not yet released to performer','Return pending to specified treasury','Received by performer','Returned to treasury',
            'Administrator recovered gift; receipt by beneficiary unverified'][gift]);
        }
      }
    }
  }
}

async function permissionsAndCredits(c) {
  const roleSets = [
    [campaigns, ['SCHEDULER_ROLE']], [queues, ['FULFILLER_ROLE']], [dmtv.map(([a]) => a), ['CATALOG_ROLE', 'FULFILLER_ROLE']],
    [[live, assets], ['ADMIN_ROLE']], [[NFT_ESCROW.address], ['DEPOSITOR_ROLE', 'RELEASER_ROLE']], [djuke, ['REGISTRAR_ROLE', 'FULFILLER_ROLE']],
  ];
  for (const [addresses, roles] of roleSets) for (const a of addresses) {
    const names = ['DEFAULT_ADMIN_ROLE', ...roles];
    const results = await c.read(a, common, 'hasRole', names.map((role, i) => [i ? id(role) : ZeroHash, c.wallet]));
    results.forEach((held, i) => {
      if (held) c.item(a, `role:${names[i]}`, names[i], true, 'Permission still held by old wallet; requires independent authorized role change');
    });
  }
  for (const [i, a] of djuke.entries()) {
    const n = await c.one(a, common, 'artistCredits', [c.wallet]);
    // Unclaimed credit is not stranded: the old wallet can withdraw it at any time, before or after migrating.
    c.item(a, 'artist-credit', `DJuke v0.${i + 1} artist credit`, false,
      n ? `${n} USDC base units stay withdrawable by the old wallet; withdrawArtistCredit pays only msg.sender` : 'artistCredits(old wallet) = 0');
    // On the pull-payment deployments a pending request can create a *new*
    // credit after migration. Its split snapshot need not match today's song.
    if (i <= 1) {
      const [head, next] = await Promise.all(['headRequestId', 'nextRequestId'].map(m => c.one(a, jukebox, m)));
      await sequence(count(head), count(next), async ids => {
        const rows = await c.read(a, jukebox, 'getRequest', ids.map(k => [k]));
        rows.forEach((r, j) => {
          check(!r.fulfilled && party(r.payer) && r.recipients.length === r.sharesBps.length &&
            r.sharesBps.reduce((total, bps) => total + bps, 0n) === 10000n, 'Invalid pending legacy DJuke request');
          const payee = r.recipients.some((who, k) => equal(who, c.wallet) && r.sharesBps[k] > 0n);
          if (payee || equal(r.payer, c.wallet)) c.item(a, `legacy-request:${ids[j]}`, 'Pending legacy DJuke request', true,
            payee ? 'Booked split will credit old wallet on fulfillment' : 'Only recorded payer may replace this pending purchase');
        });
      });
    }
  }
}

async function legacyRadio(c, snapshot) {
  check(!snapshot?.error && isDmtvRadioCheckpoint(snapshot), 'Legacy DMTv radio checkpoint unavailable or incomplete');
  const requests = new Set(), payments = new Set();
  for (const r of snapshot.requests) {
    check(!requests.has(r.requestId) && ![r.creatorTx, r.fundTx].some(tx => payments.has(tx.toLowerCase())), 'Duplicate legacy radio purchase');
    requests.add(r.requestId);
    for (const tx of [r.creatorTx, r.fundTx]) payments.add(tx.toLowerCase());
    // The disabled pre-escrow radio journal records receipt hashes but not the
    // payer. A complete delivery has no claim: both legs paid directly at checkout.
    if (r.state === 'played') {
      check(typeof r.playId === 'string' && r.playId.length > 0, 'Legacy radio delivery has no recorded play');
      continue;
    }
    const [creator, fund] = await Promise.all([canonicalReceipt(c, r.creatorTx), canonicalReceipt(c, r.fundTx)]);
    verifyDmtvRadioReceipts({ payer: creator.from, track: r.track, block: 0 }, creator, fund);
    if (equal(creator.from, c.wallet)) c.item(LIVE_ROUTER, r.requestId, 'Legacy DMTv radio purchase', true,
      'Original payer’s verified purchase still awaits delivery; not an escrow refund');
  }
}

async function phaseZero(c, b) {
  const paid = b.status === 'paid', refunded = b.status === 'refunded';
  if (!paid && !refunded) return false;
  const action = paid ? 'payout' : 'recovery';
  const tx = b.transactions[action];
  check(tx?.status === 'confirmed', 'Phase 0 terminal status has no confirmed receipt');
  const r = await canonicalReceipt(c, tx.hash);
  const approved = BigInt(b.approvedUnits), total = BigInt(b.amountUnits);
  check(approved >= 0n && approved <= total && total > 0n, 'Invalid Phase 0 decision');
  check(equal(r.to, LIVE_ROUTER) && r.logs.some(log => {
    if (!equal(log.address, LIVE_ROUTER)) return false;
    const e = router.parseLog(log);
    if (!e || e.args.fundId !== id(LIVE_FUND) || !equal(e.args.asset, LIVE_USDC)) return false;
    return paid ? e.name === 'PayrollPaid' && equal(e.args.recipient, b.wallet) && e.args.workReference === id(workReference(b)) &&
      e.args.amount === approved && approved > 0n
      : e.name === 'FundRecovered' && equal(e.args.recipient, b.acknowledgements?.owner) && approved === 0n && e.args.amount === total;
  }), 'Phase 0 receipt does not prove settlement');
  return true;
}

async function pilotGift(c, b, token) {
  const a = NFT_ESCROW.address, lot = id(`decentbusking:live:${b.id}`);
  const [info, held, used] = await Promise.all([c.one(a, sidecar, 'escrows', [lot]),
    c.one(a, sidecar, 'held', [lot, token.contract, token.tokenId]), c.one(a, sidecar, 'usedWorkRefs', [id(liveGiftWorkLabel(b, token))])]);
  const performer = equal(c.wallet, b.wallet), depositor = equal(c.wallet, info.depositor);
  if (!performer && !depositor) return;
  let detail = held ? `Lot holds ${held}; release to performer or depositor reclaim is outstanding` : 'Conditional success gift; delivery not verified';
  let open = held > 0n || performer;
  if (used && performer) {
    // A workRef alone is not delivery proof: the releaser supplies both the
    // ref and the recipient. Filter the actual Released event for this lot.
    // ArtFi deployments/base-reward-nft-escrow.json; no user-supplied boundary.
    const topics = [sidecar.getEvent('Released').topicHash, lot];
    let delivered = false;
    for (let lo = 63624621; lo <= c.block.number; lo += c.logSpan) {
      const hi = Math.min(lo + c.logSpan - 1, c.block.number);
      for (const log of await c.provider.getLogs({ address: a, topics, fromBlock: lo, toBlock: hi })) {
        check(equal(log.address, a) && !log.removed && hash(log.blockHash) && log.blockNumber >= lo && log.blockNumber <= hi, 'Invalid pilot gift log');
        const e = sidecar.parseLog(log);
        if (e?.name === 'Released' && e.args.escrowId === lot && equal(e.args.token, token.contract) &&
          e.args.tokenId === BigInt(token.tokenId) && equal(e.args.recipient, b.wallet) && e.args.amount >= token.quantity &&
          e.args.workRef === id(liveGiftWorkLabel(b, token))) delivered = true;
      }
    }
    check(delivered, 'Pilot gift work reference used without matching delivery');
    open = held > 0n;
    detail = held ? `Performer delivery verified but ${held} still held` : 'Matching performer, lot, token, amount and work reference released';
  }
  c.item(a, `gift:${lot}`, 'Pilot booking success gift', open, detail);
}

async function scheduled(c, snapshot, funded) {
  check(snapshot?.schemaVersion === 1 && Number.isSafeInteger(snapshot.revision) && snapshot.revision >= 0 &&
    Array.isArray(snapshot.bookings) && !snapshot.error, 'Complete live-bookings checkpoint required');
  const seen = new Set();
  for (const b of snapshot.bookings) {
    check(typeof b?.id === 'string' && b.id && !seen.has(b.id) && party(b.wallet) && b.chainId === 8453 &&
      ['phase0', 'phase1'].includes(b.mode) && (b.escrowVersion === undefined || b.escrowVersion === LIVE_ASSET_VERSION &&
      equal(b.escrowAddress, assets) && b.mode === 'phase1') &&
      ['draft','failed','funding pending','funded','approved','refunding','paid','refunded','recovered'].includes(b.status) &&
      b.transactions && typeof b.transactions === 'object' && !Array.isArray(b.transactions), 'Invalid durable booking');
    seen.add(b.id);
    const token = pilotGiftToken(b);
    if (token) await pilotGift(c, b, token);
    if (!equal(c.wallet, b.wallet)) continue;
    const key = id(b.id), a = b.mode === 'phase0' ? LIVE_ROUTER : b.escrowVersion ? assets : live;
    const start = Date.parse(b.startUtc), end = Date.parse(b.endUtc);
    check(Number.isFinite(start) && Number.isFinite(end) && end > start && typeof b.eventId === 'string' && b.eventId, 'Invalid booking schedule');
    const pending = Object.values(b.transactions).some(tx => tx?.status === 'pending');
    let open = true, detail;
    const r = funded.get(`${a}:${key}`);
    if (r) {
      const t = r.terms || r;
      check(equal(t.performer, b.wallet) && equal(t.termsHash, b.termsHash) && t.amount === BigInt(b.amountUnits) &&
        t.showStart === BigInt(Math.floor(start / 1000)) && t.showEnd === BigInt(Math.floor(end / 1000)), 'Schedule and escrow terms disagree');
      if (b.escrowVersion) check(matchesAssetBooking(b, r, b.acknowledgements?.owner), 'Asset booking terms or funder mismatch');
      // The on-chain rows above decide outstanding escrow liabilities, not
      // UI status, schedule cancellation, or even an already-paid fee.
      open = end > c.block.timestamp * 1000 && !b.cancelled;
      detail = open ? 'Upcoming/live performance still scheduled for old wallet' : 'Scheduled slot ended or cancelled; escrow checked separately';
      if (b.payoutPolicy === LIVE_PILOT_POLICY && r.status >= 3n && (r.status !== 3n || r.payoutAmount !== r.amount)) {
        open = true;
        detail = 'Escrow closed without verified full guaranteed pilot fee; shortfall not reconciled';
      }
    } else if (['draft','failed'].includes(b.status)) {
      if (b.mode === 'phase1') {
        const row = await c.one(a, b.escrowVersion ? assetAbi : liveAbi, 'bookings', [key]);
        check((row.status ?? row.feeStatus) === 0n, 'Missing funding event in escrow history');
      }
      open = !b.cancelled && (start > c.block.timestamp * 1000 || !!b.acknowledgements);
      detail = open ? 'Unfunded invitation/agreement still names old performer' : 'Closed unfunded invitation';
      if (b.acknowledgements && (b.payoutPolicy === LIVE_PILOT_POLICY || b.cancellationFeeUnits && BigInt(b.cancellationFeeUnits) > 0n)) {
        open = true;
        detail = 'Acknowledged guarantee or cancellation fee has no settlement evidence';
      }
    } else if (b.mode === 'phase0') {
      open = !await phaseZero(c, b);
      detail = open ? 'Community-fund booking or payout still outstanding' : 'Community-fund settlement verified by matching Base receipt';
    } else {
      detail = 'Funding or settlement absent from confirmed escrow history at this block';
    }
    c.item(a, `schedule:${key}`, `Live booking ${b.id}`, open || pending, pending ? 'Pending booking transaction; re-check after confirmation' : detail);
  }
}

// Dedicated restore-only handles: the runtime's live store may fall back to
// an older CID, and getState() on the running booking service can write. No
// retention timer, uploads, mirror, prune, reconciliation or playback hooks.
export function createObligationCheckpointReaders({ pinataJwt, filesApiUrl, gateway, gatewayAccessToken, fetchImpl }) {
  const restore = kind => createPinataStateStore({
    pinataJwt, filesApiUrl, gateway, gatewayAccessToken, fetchImpl,
    name: `decentbusking-${kind}.json`, tags: { app: 'decentbusking', kind, schema: '1' },
    retentionDays: 0, restoreLatestOnly: true, rejectAmbiguousLatest: true, deserialize: value => value,
  }).restore;
  return { readLiveBookings: restore('live-bookings'), readLegacyDmtv: restore('dmtv-radio') };
}

/**
 * Create once per worker. readLiveBookings() returns the latest complete
 * raw schemaVersion:1/revision/bookings checkpoint (not liveBookings.getState(),
 * which indexes, writes and redacts). readLegacyDmtv() returns the full
 * version:1/requests direct-payment journal. Never coerce restore errors/null
 * to an empty authoritative snapshot. See discord-bot/{live-bookings,dmtv-queue}.js.
 * read(oldWallet, blockTag) or wallet-migrations' read(oldWallet, newWallet, blockTag).
 * No right follows newWallet implicitly. The caller supplies the same numeric finalized
 * block used by migration finalization.
 */
export function createWalletMigrationObligationsReader({ provider, readLiveBookings, readLegacyDmtv,
  env = process.env, logSpan = 100_000 } = {}) {
  const index = eventIndex(provider, logSpan);
  return async (oldWallet, walletOrBlock, migrationBlock) => {
    let stage = 'configuration';
    try {
      const blockTag = migrationBlock ?? walletOrBlock;
      if (migrationBlock !== undefined) check(party(walletOrBlock) && !equal(walletOrBlock, oldWallet), 'Expected distinct destination wallet');
      check(party(oldWallet) && Number.isSafeInteger(blockTag) && blockTag > 0 && Number.isSafeInteger(logSpan) && logSpan > 0,
        'Expected old wallet and pinned Base block');
      for (const [key, supported] of Object.entries(envDeployments)) {
        check(!env[key] || supported.some(a => equal(a, env[key])), `Unreviewed deployment: ${key}`);
      }
      check(typeof readLiveBookings === 'function' && typeof readLegacyDmtv === 'function', 'Complete booking and legacy radio readers required');
      check(Number((await provider.getNetwork()).chainId) === 8453, 'Expected Base chain 8453');
      const block = await provider.getBlock(blockTag);
      check(block?.number === blockTag && hash(block.hash) && Number.isSafeInteger(block.timestamp) && block.timestamp > 0, 'Invalid pinned Base header');
      const read = calls(provider, blockTag), items = [];
      const c = { wallet: getAddress(oldWallet), provider, block, time: BigInt(block.timestamp), read, index, logSpan,
        one: async (a, abi, method, args = []) => (await read(a, abi, method, [args]))[0],
        item: (a, key, label, blocked, evidence) => items.push({ key: `obligation:${a.toLowerCase()}:${key}`,
          label, status: blocked ? 'blocked' : 'done', evidence: `${evidence} · ${a} · Base #${blockTag} (${block.hash})` }),
      };
      stage = 'DVert campaigns and paid queues'; await devert(c);
      stage = 'DMTv escrow and catalog'; await video(c);
      stage = 'DJuke balances and deployed permissions'; await permissionsAndCredits(c);
      stage = 'live escrow history';
      const funded = new Map();
      await liveContracts(c, funded);
      stage = 'legacy DMTv radio journal'; await legacyRadio(c, await readLegacyDmtv());
      stage = 'durable live bookings'; await scheduled(c, await readLiveBookings(), funded);
      check(equal((await provider.getBlock(blockTag))?.hash, block.hash), 'Base block changed; retry inventory');
      return { items };
    } catch (e) {
      // RPC exceptions can include credentialed URLs; only expose our own messages.
      if (!(e instanceof EvidenceError)) console.warn(`[wallet-migration-obligations] ${stage}:`, e?.code || e?.name || 'error',
        String(e?.shortMessage || e?.message || '').replace(/https?:\/\/\S+/g, '<url>').slice(0, 240));
      return { error: `${stage}: ${e instanceof EvidenceError ? e.message : 'unavailable or invalid evidence'}` };
    }
  };
}
