import { Contract, Interface, id } from 'ethers';
import { DEVERT_QUEUE_ABI, devertQueueAbi } from '../js/devert-queue.mjs';
import { BASE_USDC_ADDRESS, configuredSettlementFunds } from '../js/settlement-funds.mjs';
import { normalizeKnownAddress } from '../js/known-addresses.mjs';
import { WATCH_PARTY_ESCROW_ABI, WATCH_PARTY_LEGACY_ESCROW, watchPartyEscrowAbi } from '../js/watch-party-booking.mjs';

const FUND_EVENT_ABI = [
  'event FundFunded(bytes32 indexed fundId, address indexed asset, address indexed funder, uint256 amount)',
  'event PayrollPaid(bytes32 indexed fundId, address indexed asset, address indexed recipient, uint256 amount, bytes32 workReference, bytes32 repositoryIdHash, bytes32 contributorIdHash, string metadataUri, bytes32 metadataHash)',
];
const eventInterface = new Interface(FUND_EVENT_ABI);
const FUNDED_TOPIC = eventInterface.getEvent('FundFunded').topicHash;
const PAID_TOPIC = eventInterface.getEvent('PayrollPaid').topicHash;
const campaignInterface = new Interface([
  'event CampaignCreated(uint256 indexed campaignId, address indexed advertiser, uint64 indexed weekId, string title, string audioURI, uint128 offerUnits, uint64 startedAt, uint64 expiresAt)',
]);
const CAMPAIGN_TOPIC = campaignInterface.getEvent('CampaignCreated').topicHash;
const paidAdvertInterface = new Interface(DEVERT_QUEUE_ABI);
const PAID_AD_TOPIC = paidAdvertInterface.getEvent('AdFulfilled').topicHash;
const watchPartyInterface = new Interface(WATCH_PARTY_ESCROW_ABI);
const WATCH_PARTY_SETTLED_TOPIC = watchPartyInterface.getEvent('WatchPartySettled').topicHash;

function normalizeAddress(value) {
  return String(value || '').toLowerCase();
}

function toBigIntString(value) {
  return typeof value === 'bigint' ? value.toString() : String(value || '0');
}

export function createFundLedger({
  provider,
  router,
  config,
  getWeeklyPayflow,
  readDevertState,
  readDjukeState,
  restore = async () => null,
  save = null,
  schedule,
  startBlock = 0,
  chunkSize = 2000,
  now = () => Date.now(),
  log = console,
}) {
  if ((config.chainId != null && config.chainId !== 8453) ||
      normalizeAddress(config.assets?.USDC?.address) !== normalizeAddress(BASE_USDC_ADDRESS) ||
      (config.assets.USDC.decimals != null && config.assets.USDC.decimals !== 6)) {
    throw new Error('Public fund evidence supports native Base USDC (6 decimals) only');
  }
  const routerAddress = normalizeAddress(router?.target || router?.address || config.routerAddress);
  const asset = { address: BASE_USDC_ADDRESS, symbol: 'USDC', decimals: 6 };
  const evidence = { evidenceVersion: 1, network: { chainId: 8453, name: 'Base' }, asset, source: 'worker-rpc' };
  const funds = configuredSettlementFunds(config);
  const fundIds = new Map(funds.map(fund => [normalizeAddress(id(fund.slug)), fund]));
  let scannedFrom = null;
  let scannedThrough = null;
  let lastCheckedAt = null;
  let historyThrough = null;
  let lastError = '';
  let backupPending = false;
  let sources = [];
  // Payouts are indexed alongside deposits (same getLogs call) so browsers never need a log indexer.
  let payouts = [];
  let task = Promise.resolve();
  const blockCache = new Map();
  const txCache = new Map();
  const receiptCache = new Map();
  const paidAdAddress = normalizeAddress(config.devertQueueContractAddress);
  const watchPartyAddresses = new Set([WATCH_PARTY_LEGACY_ESCROW,
    normalizeAddress(config.watchPartyEscrowAddress)].filter(Boolean));
  const watchPartyReaders = new Map([...watchPartyAddresses].map(address =>
    [address, new Contract(address, watchPartyEscrowAbi(address === WATCH_PARTY_LEGACY_ESCROW ? 1 : config.watchPartyPricingVersion), provider)]));
  const paidAdQueues = new Map();
  const legacyAdAddress = '0x9ebf98367319e6c8b15b5517d808ccfeb3ddda61';
  paidAdQueues.set(legacyAdAddress, new Contract(legacyAdAddress, devertQueueAbi(1), provider));
  const previousAdQueue = '0xe54609f022a8d760417e7cc0eea6360b6e1d11bb';
  paidAdQueues.set(previousAdQueue, new Contract(previousAdQueue, devertQueueAbi(2), provider));
  if (paidAdAddress) paidAdQueues.set(paidAdAddress,
    new Contract(paidAdAddress, devertQueueAbi(config.devertQueueVersion ?? 1), provider));

  const run = operation => {
    const result = task.then(operation);
    task = result.catch(() => {});
    return result;
  };

  function snapshot() {
    return {
      schemaVersion: 1,
      chainId: 8453,
      routerAddress,
      scannedFrom,
      scannedThrough,
      lastCheckedAt,
      sources,
      payouts,
    };
  }

  async function getBlockTimestamp(blockNumber) {
    if (!blockCache.has(blockNumber)) {
      blockCache.set(blockNumber, provider.getBlock(blockNumber).then(block => block?.timestamp ? Number(block.timestamp) : 0));
    }
    return blockCache.get(blockNumber);
  }

  async function getTransaction(txHash) {
    if (!txCache.has(txHash)) txCache.set(txHash, provider.getTransaction(txHash).catch(() => null));
    return txCache.get(txHash);
  }

  async function classifySource(entry, snapshots = {}) {
    const fundId = normalizeAddress(entry.fundId);
    const fund = fundIds.get(fundId);
    if (!fund) return null;
    const funder = normalizeAddress(entry.funder);
    const txHash = normalizeAddress(entry.txHash);
    const amount = toBigIntString(entry.amountUnits);
    if (watchPartyAddresses.has(funder)) {
      const base = { ...entry, slug: fund.slug, label: fund.label, description: fund.description,
        kind: 'watch-party', attributionStatus: 'unavailable' };
      delete base.originalPayer;
      delete base.route;
      delete base.bookingId;
      try {
        let receipt = receiptCache.get(txHash);
        if (!receipt) {
          receipt = await provider.getTransactionReceipt(txHash);
          if (receipt?.status !== 1) return base;
          receiptCache.set(txHash, receipt);
        }
        const position = item => Number(item.index ?? item.logIndex);
        const settlements = receipt.logs.filter(item => normalizeAddress(item.address) === funder &&
          item.topics[0] === WATCH_PARTY_SETTLED_TOPIC).sort((a, b) => position(a) - position(b));
        const settlement = settlements.find(item => position(item) > entry.logIndex);
        if (!settlement) return base;
        const previous = settlements.filter(item => position(item) < position(settlement)).at(-1);
        const deposits = receipt.logs.filter(item => normalizeAddress(item.address) === routerAddress &&
          item.topics[0] === FUNDED_TOPIC && position(item) > (previous ? position(previous) : -1) &&
          position(item) < position(settlement)).map(item => ({ index: position(item), args: eventInterface.parseLog(item).args }))
          .filter(item => normalizeAddress(item.args.funder) === funder);
        const { args } = watchPartyInterface.parseLog(settlement);
        const expected = new Map([[normalizeAddress(id('dbusk-playback')), args.playback],
          [normalizeAddress(id('dbusk-top10')), args.topTen]]);
        if (deposits.length !== [...expected.values()].filter(value => value > 0n).length ||
            !deposits.some(item => item.index === entry.logIndex && normalizeAddress(item.args.fundId) === fundId &&
              item.args.amount.toString() === amount) ||
            [...expected].some(([key, units]) => {
              const matches = deposits.filter(item => normalizeAddress(item.args.fundId) === key &&
                normalizeAddress(item.args.asset) === normalizeAddress(asset.address) && item.args.amount === units);
              return matches.length !== (units > 0n ? 1 : 0);
            })) return base;
        const booking = await watchPartyReaders.get(funder).bookings(args.bookingId, { blockTag: entry.blockNumber });
        if (BigInt(booking.status) !== 2n || booking.amount !== args.playback + args.topTen + args.refunded ||
            !/^0x[0-9a-f]{40}$/i.test(booking.payer) || /^0x0{40}$/i.test(booking.payer)) return base;
        return { ...base, attributionStatus: 'verified', originalPayer: booking.payer,
          bookingId: args.bookingId, route: { payer: booking.payer, contract: entry.funder, fundId: entry.fundId, slug: fund.slug } };
      } catch (error) {
        log.warn?.(`[fund-ledger] Watch party attribution unavailable: ${txHash}:${entry.logIndex}`);
        return base;
      }
    }
    const paidAdQueue = paidAdQueues.get(funder);
    if (paidAdQueue) {
      let receipt = receiptCache.get(txHash);
      if (!receipt) {
        receipt = await provider.getTransactionReceipt(txHash);
        if (receipt?.status !== 1) throw new Error(`Paid advert settlement receipt unavailable: ${txHash}`);
        receiptCache.set(txHash, receipt);
      }
      const fulfilled = receipt.logs.find(logEntry => normalizeAddress(logEntry.address) === funder &&
        logEntry.topics[0] === PAID_AD_TOPIC && Number(logEntry.index ?? logEntry.logIndex) > entry.logIndex);
      if (!fulfilled) throw new Error(`Paid advert settlement event unavailable: ${txHash}:${entry.logIndex}`);
      const { args } = paidAdvertInterface.parseLog(fulfilled);
      const request = await paidAdQueue.getRequest(args.requestId, { blockTag: entry.blockNumber });
      return { ...entry, slug: fund.slug, label: fund.label, description: fund.description,
        kind: 'advert', paidAdvert: true, requestId: args.requestId.toString(),
        campaignId: request.campaignId.toString(), title: request.title,
        payer: request.payer, advertiser: request.advertiser,
        ...(request.tier !== undefined ? { priorityTier: Number(request.tier) } : {}) };
    }
    const devertContracts = new Set([
      normalizeKnownAddress('0x135Cbc573F87637158eb3186C87c584fb0B34CD9'),
      normalizeKnownAddress(config.devertContractAddress || '0x135Cbc573F87637158eb3186C87c584fb0B34CD9'),
    ]);
    const djukeContract = normalizeKnownAddress(config.djukeContractAddress || '0x5d07489163feBCdB39C9F579CCC36dff5A067FF9');
    const devert = snapshots.devert ?? await (readDevertState ? readDevertState().catch(() => null) : Promise.resolve(null));
    const djuke = snapshots.djuke ?? await (readDjukeState ? readDjukeState().catch(() => null) : Promise.resolve(null));
    let campaign = devert?.campaigns?.find(item =>
      (txHash && normalizeAddress(item.txHash || item.purchaseTxHash || item.transactionHash || item.eventTxHash) === txHash) ||
      (normalizeAddress(item.advertiser) === funder && toBigIntString(item.paidUnits) === amount));
    if (!campaign && devertContracts.has(funder) && typeof provider.getTransactionReceipt === 'function') {
      let receipt = receiptCache.get(txHash);
      if (!receipt) {
        receipt = await provider.getTransactionReceipt(txHash);
        if (!receipt || receipt.status !== 1) throw new Error(`DeVert purchase receipt unavailable: ${txHash}`);
        receiptCache.set(txHash, receipt);
      }
      // CampaignCreated follows its routed deposits, including when a smart wallet buys several campaigns.
      const created = receipt.logs.find(logEntry => normalizeAddress(logEntry.address) === funder &&
        logEntry.topics[0] === CAMPAIGN_TOPIC && Number(logEntry.index ?? logEntry.logIndex) > entry.logIndex);
      if (created) {
        const { args } = campaignInterface.parseLog(created);
        campaign = { campaignId: args.campaignId.toString(), advertiser: args.advertiser, title: args.title };
      } else {
        log.warn(`[fund-ledger] No campaign purchase event found for ${txHash}:${entry.logIndex}`);
      }
    }
    if (devertContracts.has(funder) || campaign) {
      return {
        ...entry,
        slug: fund.slug,
        label: fund.label,
        description: fund.description,
        kind: 'advert',
        campaignId: campaign?.campaignId ?? entry.campaignId,
        title: campaign?.title ?? entry.title,
        advertiser: campaign?.advertiser ?? entry.advertiser,
      };
    }
    const request = djuke?.requests?.find(item =>
      (txHash && normalizeAddress(item.txHash || item.purchaseTxHash || item.transactionHash || item.eventTxHash) === txHash) ||
      (normalizeAddress(item.payer) === funder && toBigIntString(item.amountUnits) === amount));
    if (funder === djukeContract || request) {
      return {
        ...entry,
        slug: fund.slug,
        label: fund.label,
        description: fund.description,
        kind: 'djuke',
        payer: request?.payer,
        requestId: request?.chainRequestId,
      };
    }
    return {
      ...entry,
      slug: fund.slug,
      label: fund.label,
      description: fund.description,
      kind: 'sponsor',
    };
  }

  async function fetchLogs(fromBlock, toBlock) {
    if (typeof provider.getLogs === 'function') {
      return provider.getLogs({ address: routerAddress, topics: [[FUNDED_TOPIC, PAID_TOPIC]], fromBlock, toBlock });
    }
    const filter = router.filters?.FundFunded?.();
    return router.queryFilter(filter, fromBlock, toBlock);
  }

  async function scanRange(fromBlock, toBlock, snapshots = {}) {
    if (fromBlock > toBlock) return false;
    const logs = await fetchLogs(fromBlock, toBlock);
    if (!logs.length) return false;
    const existing = new Map(sources.map(source => [`${source.txHash}:${source.logIndex}`, source]));
    const existingPayouts = new Map(payouts.map(payout => [`${payout.txHash}:${payout.logIndex}`, payout]));
    let changed = false;
    let payoutsChanged = false;
    for (const logEntry of logs) {
      const parsed = eventInterface.parseLog(logEntry);
      if (!parsed) continue;
      if (normalizeAddress(parsed.args.asset) !== normalizeAddress(asset.address)) continue;
      const logIndex = Number(logEntry.index ?? logEntry.logIndex ?? 0);
      const key = `${logEntry.transactionHash}:${logIndex}`;
      if (parsed.name === 'PayrollPaid') {
        const fund = fundIds.get(normalizeAddress(parsed.args.fundId));
        if (!fund || existingPayouts.has(key)) continue;
        existingPayouts.set(key, {
          fundId: parsed.args.fundId,
          slug: fund.slug,
          asset: parsed.args.asset,
          recipient: parsed.args.recipient,
          amountUnits: parsed.args.amount.toString(),
          workReference: parsed.args.workReference,
          metadataUri: parsed.args.metadataUri,
          txHash: logEntry.transactionHash,
          blockNumber: logEntry.blockNumber,
          timestamp: await getBlockTimestamp(logEntry.blockNumber),
          logIndex,
        });
        payoutsChanged = true;
        continue;
      }
      const tx = await getTransaction(logEntry.transactionHash);
      const next = await classifySource({
        fundId: parsed.args.fundId,
        asset: parsed.args.asset,
        funder: parsed.args.funder || tx?.from || '',
        amountUnits: parsed.args.amount.toString(),
        txHash: logEntry.transactionHash,
        blockNumber: logEntry.blockNumber,
        timestamp: await getBlockTimestamp(logEntry.blockNumber),
        logIndex,
      }, snapshots);
      if (!next) continue;
      if (JSON.stringify(existing.get(key)) !== JSON.stringify(next)) {
        existing.set(key, next);
        changed = true;
      }
    }
    const newestFirst = (first, second) => second.blockNumber - first.blockNumber || second.logIndex - first.logIndex;
    if (changed) sources = [...existing.values()].sort(newestFirst);
    if (payoutsChanged) payouts = [...existingPayouts.values()].sort(newestFirst);
    return changed || payoutsChanged;
  }

  async function persistIfNeeded() {
    if (!backupPending) return;
    if (typeof save !== 'function') { backupPending = false; return; }
    const next = await save(snapshot());
    if (!/^ipfs:\/\//.test(next)) throw new Error('Fund source checkpoint did not return an IPFS URI');
    backupPending = false;
  }

  async function refresh() {
    return run(async () => {
      try {
        lastError = '';
        const head = await provider.getBlockNumber();
        const previousCursor = scannedThrough;
        const snapshots = {
          devert: readDevertState ? await readDevertState().catch(() => null) : null,
          djuke: readDjukeState ? await readDjukeState().catch(() => null) : null,
        };
        for (let index = 0; index < sources.length; index++) {
          if ((sources[index].kind === 'advert' && !sources[index].advertiser) ||
              (watchPartyAddresses.has(normalizeAddress(sources[index].funder)) && sources[index].attributionStatus !== 'verified')) {
            const updated = await classifySource(sources[index], snapshots);
            if (JSON.stringify(updated) !== JSON.stringify(sources[index])) {
              sources[index] = updated;
              backupPending = true;
            }
          }
        }
        if (scannedFrom == null) scannedFrom = Number.isSafeInteger(startBlock) && startBlock >= 0 ? startBlock : 0;
        if (scannedThrough == null) scannedThrough = scannedFrom - 1;
        const end = head;
        let changed = false;
        for (let from = Math.max(scannedFrom, scannedThrough + 1); from <= end; from += chunkSize) {
          const to = Math.min(end, from + chunkSize - 1);
          if (await scanRange(from, to, snapshots)) changed = true;
          scannedThrough = to;
        }
        lastCheckedAt = new Date(now()).toISOString();
        historyThrough = scannedThrough;
        if (changed || previousCursor === null) backupPending = true;
        else if (scannedThrough !== previousCursor) {
          if (schedule && !backupPending) schedule(snapshot());
          else backupPending = true;
        }
        await persistIfNeeded();
      } catch (error) {
        lastError = error.message;
        throw error;
      }
      return buildFundState();
    });
  }

  async function initialize() {
    const saved = typeof restore === 'function' ? await restore() : null;
    if (saved) {
      if (saved.schemaVersion !== 1 || saved.chainId !== 8453 || normalizeAddress(saved.routerAddress) !== routerAddress || !Array.isArray(saved.sources)) {
        throw new Error('Invalid fund source checkpoint');
      }
      scannedFrom = saved.scannedFrom;
      scannedThrough = saved.scannedThrough;
      lastCheckedAt = saved.lastCheckedAt || null;
      sources = saved.sources;
      if (Array.isArray(saved.payouts)) payouts = saved.payouts;
      // Checkpoints from before payouts were indexed rescan once from the start to backfill them.
      else if (typeof provider.getLogs === 'function') scannedThrough = null;
      // Older deposits omitted asset identity; rescan instead of treating them as USDC.
      if (sources.some(source => !source.asset)) scannedThrough = null;
      sources = sources.filter(source => normalizeAddress(source.asset) === normalizeAddress(asset.address));
      payouts = payouts.filter(payout => normalizeAddress(payout.asset) === normalizeAddress(asset.address));
      if (scannedFrom != null && (!Number.isSafeInteger(scannedFrom) || scannedFrom < 0)) throw new Error('Invalid fund scan checkpoint');
      if (scannedThrough != null && (!Number.isSafeInteger(scannedThrough) || scannedThrough < scannedFrom - 1)) throw new Error('Invalid fund scan checkpoint');
      historyThrough = Array.isArray(saved.payouts) ? scannedThrough : null;
    }
    return refresh();
  }

  async function buildFundState() {
    let weeklyError = '';
    const weekly = getWeeklyPayflow ? await Promise.resolve().then(() => getWeeklyPayflow()).catch(error => {
      weeklyError = error.message || 'Weekly source unavailable';
      return null;
    }) : null;
    const weeklyAvailable = Boolean(weekly && weekly.ready !== false && !weekly.lastError);
    if (!weeklyAvailable && !weeklyError) weeklyError = weekly?.lastError || 'Weekly source unavailable or not configured';
    const weeklyFunds = weeklyAvailable ? weekly.funds || {} : {};
    const bySlug = new Map();
    await Promise.all(funds.map(async fund => {
      let balanceUnits = null;
      let balanceError = '';
      try {
        const value = await router.fundBalances(id(fund.slug), asset.address);
        if (value == null || !/^\d+$/.test(String(value))) throw new Error('Invalid fund balance response');
        balanceUnits = String(value);
      } catch (error) { balanceError = error.message || 'Fund balance unavailable'; }
      const balanceCheckedAt = new Date(now()).toISOString();
      const reservedUnits = fund.slug === 'dbusk-playback'
        ? weeklyFunds.playback?.reservedUnits
        : fund.slug === 'dbusk-top10'
          ? weeklyFunds.top10?.reservedUnits
          : null;
      const availableUnits = fund.slug === 'dbusk-playback'
        ? weeklyFunds.playback?.availableUnits
        : fund.slug === 'dbusk-top10'
          ? weeklyFunds.top10?.availableUnits
          : balanceUnits;
      bySlug.set(fund.slug, {
        slug: fund.slug,
        label: fund.label,
        description: fund.description,
        balanceUnits,
        balanceAvailable: balanceUnits != null,
        balanceCheckedAt,
        balanceError,
        asset,
        weeklyAvailable,
        weeklyCheckedAt: weekly?.lastCheckedAt || null,
        weeklyError,
        ...(reservedUnits != null ? { reservedUnits } : {}),
        availableUnits: balanceUnits == null ? null : availableUnits ?? null,
      });
    }));
    const grouped = new Map(funds.map(fund => [fund.slug, []]));
    for (const source of sources) {
      const list = grouped.get(source.slug);
      if (list) list.push(source);
    }
    const paidBySlug = new Map(funds.map(fund => [fund.slug, []]));
    for (const payout of payouts) paidBySlug.get(payout.slug)?.push(payout);
    const payoutsIndexed = typeof provider.getLogs === 'function';
    return {
      schemaVersion: 1,
      ...evidence,
      chainId: 8453,
      routerAddress,
      lastCheckedAt,
      lastError,
      ready: Boolean(lastCheckedAt),
      sponsorAliases: config.sponsorAliases || {},
      funds: Object.fromEntries([...bySlug.values()].map(fund => {
        const sourceList = (grouped.get(fund.slug) || []).sort((first, second) => second.blockNumber - first.blockNumber || second.logIndex - first.logIndex);
        const totals = sourceList.reduce((acc, source) => {
          acc[source.kind] = (acc[source.kind] || 0n) + BigInt(source.amountUnits || '0');
          return acc;
        }, { advert: 0n, sponsor: 0n, djuke: 0n });
        return [fund.slug, {
          ...fund,
          ...bySlug.get(fund.slug),
          sources: sourceList,
          sourcesAvailable: Boolean(lastCheckedAt) && !lastError,
          payoutsAvailable: payoutsIndexed && Boolean(lastCheckedAt) && !lastError,
          historyCheckedAt: lastCheckedAt,
          historyError: lastError,
          ...(payoutsIndexed ? {
            payouts: paidBySlug.get(fund.slug) || [],
            payoutUnits: lastCheckedAt && !lastError
              ? (paidBySlug.get(fund.slug) || []).reduce((sum, payout) => sum + BigInt(payout.amountUnits || '0'), 0n).toString() : null,
          } : {}),
          advertUnits: lastCheckedAt && !lastError ? totals.advert.toString() : null,
          sponsorUnits: lastCheckedAt && !lastError ? totals.sponsor.toString() : null,
          djukeUnits: lastCheckedAt && !lastError ? totals.djuke.toString() : null,
        }];
      })),
    };
  }

  function getState() {
    return {
      ...snapshot(),
      ...evidence,
      lastCheckedAt,
      lastError,
      backupPending,
      ready: Boolean(lastCheckedAt),
      sponsorAliases: config.sponsorAliases || {},
      funds: Object.fromEntries(funds.map(fund => [fund.slug, {
        slug: fund.slug,
        label: fund.label,
        description: fund.description,
        asset,
        balanceUnits: null,
        availableUnits: null,
        balanceAvailable: false,
        balanceCheckedAt: null,
        balanceError: 'Balance not read',
        weeklyAvailable: false,
        weeklyCheckedAt: null,
        weeklyError: 'Weekly source not read',
        sourcesAvailable: false,
        payoutsAvailable: false,
        historyCheckedAt: lastCheckedAt,
        historyError: lastError || 'History not read',
        sources: [],
        advertUnits: null,
        sponsorUnits: null,
        djukeUnits: null,
      }])),
    };
  }

  function getHistoryState() {
    const checked = Number.isFinite(Date.parse(lastCheckedAt)) && Number.isSafeInteger(historyThrough);
    return {
      schemaVersion: 1, ...evidence, chainId: 8453, routerAddress, ready: checked, lastCheckedAt, lastError, scannedThrough: historyThrough,
      funds: Object.fromEntries(funds.map(fund => [fund.slug, {
        ...fund,
        sources: sources.filter(source => checked && source.slug === fund.slug && source.blockNumber <= historyThrough),
        payouts: payouts.filter(payout => checked && payout.slug === fund.slug && payout.blockNumber <= historyThrough),
        payoutsAvailable: checked && typeof provider.getLogs === 'function',
        historyCheckedAt: lastCheckedAt,
      }])),
    };
  }

  return { initialize, refresh, getState, getHistoryState, getCurrentState: buildFundState };
}
