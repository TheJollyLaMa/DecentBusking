import { id } from 'ethers';
import { currentPayrollPeriod, PAYROLL_TIME_ZONE } from '../js/payroll-week.mjs';
import { finalizeRadioAllocation, previewPlaybackPayroll, validateRadioReceipt } from '../js/radio-payroll.mjs';
import { BASE_USDC_ADDRESS } from '../js/settlement-funds.mjs';
import { previewTopTenSongPayroll, songPayoutSplits } from '../js/top-ten-prizes.mjs';

// A migration identifies which songs need checking. Only the active Base split can
// supply a new weekly recipient, with the original audio and all shares intact.
async function verifyMigratedReports(reports, payees, readSong, frozen, log, overrides) {
  if (!Object.keys(payees).length) return reports;
  const songs = new Map();
  const current = wallet => payees[wallet?.toLowerCase()] || wallet;
  const checked = [];
  for (const report of reports) {
    if (frozen(report.week)) { checked.push(report); continue; }
    const tracks = [];
    for (const track of report.tracks) {
      const splits = songPayoutSplits(track);
      const original = splits || [{ wallet: track.wallet, shareBps: 10000 }];
      if (!original.some(entry => current(entry.wallet) !== entry.wallet) && current(track.wallet) === track.wallet) {
        tracks.push(track);
        continue;
      }
      if (!songs.has(track.trackId)) {
        try {
          songs.set(track.trackId, await readSong(id(track.trackId)));
        } catch (error) {
          log.warn(`[weekly-payflow] DJuke read unavailable for ${track.trackId}: ${error.code || error.name}`);
          songs.set(track.trackId, null);
        }
      }
      const song = songs.get(track.trackId);
      const expected = new Map();
      for (const entry of original) {
        const wallet = current(entry.wallet).toLowerCase();
        expected.set(wallet, (expected.get(wallet) || 0) + entry.shareBps);
      }
      const verified = song?.enabled && track.ipfsCid && song.audioURI === `ipfs://${track.ipfsCid}` &&
        song.recipients?.length === expected.size && song.sharesBps?.length === expected.size &&
        [...expected].every(([wallet, bps], i) => song.recipients[i].toLowerCase() === wallet && Number(song.sharesBps[i]) === bps);
      if (!verified) {
        log.warn(`[weekly-payflow] Unverified migrated split for ${track.trackId}; retaining the retired-payee hold`);
        tracks.push(track);
        continue;
      }
      const live = song.recipients.map((wallet, i) => ({ wallet, shareBps: Number(song.sharesBps[i]) }));
      const replacement = { wallet: live.length === 1 ? live[0].wallet : current(track.wallet), splits: live };
      if (report.current) overrides.set(track.trackId, { original: track, replacement });
      tracks.push({ ...track, ...replacement });
    }
    checked.push({ ...report, tracks });
  }
  return checked;
}

export async function findBlockAtOrBefore(provider, timestamp, { requestDelayMs = 100,
  wait = delay => new Promise(resolve => setTimeout(resolve, delay)) } = {}) {
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) throw new Error('Invalid payroll close timestamp');
  if (!Number.isFinite(requestDelayMs) || requestDelayMs < 0) throw new Error('Invalid block lookup delay');
  let low = 0;
  let high = await provider.getBlockNumber();
  let requestedBlock = false;
  const readBlock = async blockNumber => {
    if (requestedBlock && requestDelayMs) await wait(requestDelayMs);
    requestedBlock = true;
    return provider.getBlock(blockNumber);
  };
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    let block;
    try {
      block = await readBlock(middle);
    } catch (error) {
      const earliest = Number(String(error.message).match(/earliest available (\d+)/i)?.[1]);
      if (!Number.isSafeInteger(earliest) || earliest <= low || earliest > high) throw error;
      const firstAvailable = await readBlock(earliest);
      if (!firstAvailable || Number(firstAvailable.timestamp) >= timestamp) {
        throw new Error('Archive endpoint does not retain the payroll closing block');
      }
      low = earliest;
      continue;
    }
    if (!block) throw new Error('Payroll closing block could not be verified');
    if (Number(block.timestamp) < timestamp) low = middle;
    else high = middle - 1;
  }
  return low;
}

export function createWeeklyPayflow({ router, config, getReports, upload, restore = async () => null, save, getClosingBalance,
  completedPayees = () => ({}), readSong,
  profileIdentity = address => ({ originWallet: address, currentWallet: address, wallets: [address] }), log = console, now = () => Date.now() }) {
  const minimumUnits = BigInt(config.radioPayflow?.minimumPayoutUnits || '10000');
  const significantUnits = BigInt(config.radioPayflow?.significantShareUnits || '1000000');
  const shareBps = config.radioPayflow?.fundShareBps ?? 10000;
  const ignoredWeeks = new Set((config.radioPayflow?.ignoredWeeks || []).filter(week => /^NY-\d{4}-\d{2}-\d{2}$/.test(week)));
  if (config.radioPayflow?.timeZone && config.radioPayflow.timeZone !== PAYROLL_TIME_ZONE) throw new Error('Weekly payflow timezone must be America/New_York');
  if (!Number.isInteger(shareBps) || shareBps < 1 || shareBps > 10000 || minimumUnits < 1n || significantUnits < minimumUnits) throw new Error('Invalid weekly payflow policy');
  const asset = config.assets.USDC.address;
  if (asset.toLowerCase() !== BASE_USDC_ADDRESS.toLowerCase()) throw new Error('Weekly payflow requires native Base USDC');
  let allocations = [];
  let migrationHolds = [];
  let funds = {};
  let ready = false;
  let backupPending = false;
  let historyNeedsRecovery = false;
  let lastCheckedAt = null;
  let lastError = '';
  let pending = null;
  let latestReports = [];
  let currentOverrides = new Map();
  const receiptConfig = { routerAddress: config.routerAddress, assetAddress: asset, funds: config.radioFunds };
  const currentWallet = address => {
    const identity = profileIdentity(address);
    if (!/^0x[0-9a-f]{40}$/i.test(identity?.currentWallet || '') || !Array.isArray(identity.wallets) ||
        !identity.wallets.some(w => w.toLowerCase() === address.toLowerCase()) ||
        !identity.wallets.some(w => w.toLowerCase() === identity.currentWallet.toLowerCase())) throw new Error('Unverified weekly payee identity');
    return identity.currentWallet.toLowerCase();
  };
  const retired = entries => [...new Set(entries.map(row => row.wallet.toLowerCase()))].filter(w => currentWallet(w) !== w);
  const shareFingerprint = entries => {
    const shares = new Map();
    for (const row of entries) {
      const key = JSON.stringify([row.trackId || '', currentWallet(row.wallet)]);
      shares.set(key, (shares.get(key) || 0n) + BigInt(row.amountUnits));
    }
    return id(JSON.stringify([...shares].map(([key, amount]) => [key, String(amount)]).sort()));
  };
  async function initialize() {
    let saved;
    try {
      saved = await restore();
    } catch (error) {
      if (!ignoredWeeks.size || config.radioPayflow?.resetUnavailableCheckpoint !== true) throw error;
      log.warn(`[weekly-payflow] Starting a clean receipt schedule because the saved checkpoint is unavailable and weeks are explicitly excluded: ${[...ignoredWeeks].join(', ')}. No funds were moved.`);
      saved = { schemaVersion: 1, routerAddress: config.routerAddress, allocations: [], historyNeedsRecovery: true };
      backupPending = true;
    }
    if (saved) {
      if (saved.schemaVersion !== 1 || saved.routerAddress?.toLowerCase() !== config.routerAddress.toLowerCase() || !Array.isArray(saved.allocations)) throw new Error('Invalid weekly payflow checkpoint');
      historyNeedsRecovery = saved.historyNeedsRecovery === true;
      migrationHolds = saved.migrationHolds ?? [];
      if (!Array.isArray(migrationHolds) || migrationHolds.some(h => !/^NY-\d{4}-\d{2}-\d{2}$/.test(h?.week || '') ||
          !['top10', 'playback'].includes(h.category) || !Array.isArray(h.wallets) || !h.wallets.length ||
          !/^0x[0-9a-f]{64}$/.test(h.shareFingerprint) || h.wallets.some(w => !/^0x[0-9a-f]{40}$/.test(w)))) throw new Error('Invalid weekly migration hold');
      const retainedAllocations = saved.allocations.filter(record => !ignoredWeeks.has(record.allocation?.week));
      if (retainedAllocations.length !== saved.allocations.length) backupPending = true;
      const reports = retainedAllocations.some(record => record.allocation?.schemaVersion >= 5) ? await getReports() : [];
      const keys = new Set();
      for (const record of retainedAllocations) {
        validateRadioReceipt(record.allocation, { ...receiptConfig,
          report: reports.find(report => report.week === record.allocation.week) });
        if (![3, 4, 5, 6].includes(record.allocation.schemaVersion) || id(JSON.stringify(record.allocation)) !== record.metadataHash || !/^ipfs:\/\/[^/\s]+$/.test(record.metadataUri)) throw new Error('Scheduled allocation proof is invalid');
        const key = `${record.allocation.week}:${record.allocation.category}`;
        if (keys.has(key)) throw new Error('Duplicate scheduled allocation');
        keys.add(key);
      }
      allocations = retainedAllocations.map(record => ({ ...record, published: true }));
    }
    ready = true;
    return tick();
  }
  async function persist() {
    if (!backupPending) return;
    // A previous save may have succeeded despite a lost response. Never replace
    // an ambiguously published receipt or retry publishing it to a retired payee.
    if (allocations.some(record => !record.published && retired(record.allocation.entries).length)) {
      throw new Error('Unconfirmed weekly receipt names a migrated wallet. Reconcile the original checkpoint before continuing.');
    }
    const checkpoint = { schemaVersion: 1, routerAddress: config.routerAddress,
      ...(migrationHolds.length && { migrationHolds }),
      ...(historyNeedsRecovery && { historyNeedsRecovery }), allocations: allocations.map(record => ({ ...record, published: true })) };
    const uri = await save(checkpoint);
    if (!/^ipfs:\/\//.test(uri)) throw new Error('Weekly checkpoint did not return an IPFS URI');
    for (const record of allocations) record.published = true;
    backupPending = false;
  }
  async function update() {
    if (!ready) throw new Error('Weekly payflow is restoring');
    if (Number((await router.runner.getNetwork()).chainId) !== 8453) throw new Error('Weekly payflow is Base-only');
    await persist();
    const overrides = new Map();
    latestReports = await verifyMigratedReports(await getReports(), completedPayees(), readSong,
      week => ignoredWeeks.has(week) || ['playback', 'top10'].every(category =>
        allocations.some(row => row.allocation.week === week && row.allocation.category === category)), log, overrides);
    currentOverrides = overrides;
    const approved = await router.approvedAssets(asset);
    const paid = new Map();
    const isPaid = async entry => {
      if (!paid.has(entry.workReferenceText)) paid.set(entry.workReferenceText, await router.completedWorkReferences(id(entry.workReferenceText)));
      return paid.get(entry.workReferenceText);
    };
    const reservedFor = async category => {
      let reserved = 0n;
      for (const record of allocations.filter(value => value.allocation.category === category)) {
        for (const entry of record.allocation.entries) if (!await isPaid(entry)) reserved += BigInt(entry.amountUnits);
      }
      return reserved;
    };
    for (const [category, slug] of [['playback', config.radioFunds.playback], ['top10', config.radioFunds.topTen]]) {
      const fund = await router.funds(id(slug));
      const balance = (fund.exists ?? fund[2]) ? await router.fundBalances(id(slug), asset) : 0n;
      let reserved = await reservedFor(category);
      let available = balance > reserved ? balance - reserved : 0n;
      let held = migrationHolds.find(h => h.category === category);
      const hold = async (week, wallets, entries) => {
        const all = [...new Set([...(held?.wallets || []), ...wallets])].sort();
        if (held?.week === week && JSON.stringify(held.wallets) === JSON.stringify(all)) return;
        held = { week, category, wallets: all, shareFingerprint: held?.shareFingerprint || shareFingerprint(entries) };
        migrationHolds = [...migrationHolds.filter(h => h.category !== category), held];
        backupPending = true;
        await persist();
      };
      for (const report of latestReports.filter(value => !value.current && value.week.startsWith('NY-') && value.tracks.length)
        .sort((first, second) => first.startAt.localeCompare(second.startAt))) {
        if ((held && held.week !== report.week) || ignoredWeeks.has(report.week) || !approved || !(fund.active ?? fund[1]) || allocations.some(record => record.allocation.category === category && record.allocation.week === report.week)) continue;
        const closing = getClosingBalance ? await getClosingBalance({ report, fundSlug: slug, allocations: allocations.filter(record => record.allocation.category === category) }) : available;
        const cap = closing < available ? closing : available;
        const budget = cap * BigInt(shareBps) / 10000n;
        const plan = category === 'playback' ? previewPlaybackPayroll({ tracks: report.tracks, budgetUnits: budget, minimumUnits, splitSongs: true })
          : previewTopTenSongPayroll({ tracks: report.tracks, budgetUnits: budget, minimumUnits, splitSongs: true });
        if (!plan.entries.some(entry => entry.payable)) continue;
        const allocation = finalizeRadioAllocation({ report, category, budgetUnits: budget, minimumUnits,
          topTenScheduleVersion: 3, splitSongs: true,
          fundSlug: slug, routerAddress: config.routerAddress, assetAddress: asset, now: now() });
        const obsolete = retired(allocation.entries);
        if (obsolete.length) { await hold(report.week, obsolete, allocation.entries); break; }
        // Only the source report/splits may supply a payee. Losing a row is
        // not evidence that the retired payee's share has been reassigned.
        if (held && held.shareFingerprint !== shareFingerprint(allocation.entries)) break;
        const json = JSON.stringify(allocation);
        const metadataUri = await upload(Buffer.from(json), `${allocation.week}-${category}-allocation.json`, 'application/json');
        if (!/^ipfs:\/\/[^/\s]+$/.test(metadataUri)) throw new Error('Scheduled allocation did not receive a valid IPFS URI');
        const changed = retired(allocation.entries);
        if (changed.length) { await hold(report.week, changed, allocation.entries); break; }
        if (held) { migrationHolds = migrationHolds.filter(h => h !== held); held = null; }
        allocations.push({ allocation, metadataUri, metadataHash: id(json), published: false });
        backupPending = true;
        await persist();
        reserved += BigInt(allocation.allocatedUnits);
        available = balance > reserved ? balance - reserved : 0n;
      }
      const current = latestReports.find(report => report.current);
      const budget = held ? 0n : available * BigInt(shareBps) / 10000n;
      const preview = category === 'playback' ? previewPlaybackPayroll({ tracks: current?.tracks || [], budgetUnits: budget, minimumUnits, splitSongs: true })
        : previewTopTenSongPayroll({ tracks: current?.tracks || [], budgetUnits: budget, minimumUnits, splitSongs: true });
      const payableCount = preview.entries.filter(entry => entry.payable).length;
      const average = payableCount ? budget / BigInt(payableCount) : 0n;
      const warning = held ? `Preparation held at ${held.week}: review the source payee/split for the migrated wallet before using this fund’s budget.`
        : !(fund.exists ?? fund[2]) ? 'Fund has not been created' : !approved ? 'USDC not approved' : balance < reserved
        ? 'Balance is below unpaid scheduled allocations; add funds before paying' : available === 0n ? 'No unreserved USDC for this week'
        : payableCount && average < significantUnits ? 'Average estimated share is below the significant-share warning threshold' : '';
      funds[category] = { slug, exists: Boolean(fund.exists ?? fund[2]), active: Boolean(fund.active ?? fund[1]),
        balanceUnits: balance.toString(), reservedUnits: reserved.toString(), availableUnits: available.toString(), budgetUnits: budget.toString(),
        recipientCount: payableCount,
        allocatedUnits: preview.allocatedUnits.toString(), remainderUnits: preview.remainderUnits.toString(),
        forfeitedUnits: preview.forfeitedUnits.toString(), warning,
        estimatedShares: preview.entries.map(entry => ({ ...entry, amountUnits: entry.amountUnits.toString(),
          ...(entry.songAmountUnits !== undefined ? { songAmountUnits: entry.songAmountUnits.toString() } : {}) })) };
    }
    lastCheckedAt = new Date(now()).toISOString();
    return getState();
  }
  function tick() {
    if (!pending) pending = update().then(result => { lastError = ''; return result; })
      .catch(error => { lastError = error.message; throw error; }).finally(() => { pending = null; });
    return pending;
  }
  function getState({ wallet } = {}) {
    const period = currentPayrollPeriod(now());
    const result = { schemaVersion: 1, chainId: 8453, routerAddress: config.routerAddress, ready: ready && Boolean(lastCheckedAt), timeZone: PAYROLL_TIME_ZONE, currentPeriod: period, nextCloseAt: period.endAt,
      minimumPayoutUnits: minimumUnits.toString(), significantShareUnits: significantUnits.toString(), fundShareBps: shareBps,
      ignoredWeeks: [...ignoredWeeks],
      lastCheckedAt, lastError, backupPending, funds,
      accountingStartedAt: latestReports.find(report => report.current)?.accountingStartedAt || null,
      partial: Boolean(latestReports.find(report => report.current)?.partial),
      historyNeedsRecovery, migrationHolds: structuredClone(migrationHolds), allocationsReady: ready, allocations: allocations.filter(record => record.published) };
    if (!wallet) return result;
    const identity = profileIdentity(wallet);
    const historyWallets = identity.wallets.map(address => address.toLowerCase());
    if (!historyWallets.includes(wallet.toLowerCase())) throw new Error('Invalid payroll profile identity');
    const inProfile = address => historyWallets.includes(address?.toLowerCase());
    const totalPlays = (latestReports.find(report => report.current)?.tracks || []).reduce((sum, track) =>
      sum + (Number.isSafeInteger(track.plays) && track.plays > 0 ? BigInt(track.plays) : 0n), 0n);
    const songs = (latestReports.find(report => report.current)?.tracks || []).filter(track => inProfile(track.wallet))
      .map(track => ({ title: track.title, wallet: track.wallet, plays: track.plays, votes: track.votes,
        estimatedPlaybackUnits: (totalPlays ? BigInt(funds.playback.budgetUnits) * BigInt(track.plays) / totalPlays : 0n).toString() }));
    return { ...result, historyWallets, funds: Object.fromEntries(Object.entries(funds).map(([category, fund]) => [category,
      { ...fund, estimatedShares: fund.estimatedShares.filter(entry => inProfile(entry.wallet)) }])), currentSongs: songs };
  }
  // Keep live play/vote counts, but use the same verified recipients as the pending fund estimates.
  function withCurrentPayees(report) {
    if (!report.current || !currentOverrides.size || !latestReports.some(value => value.current && value.week === report.week)) return report;
    return { ...report, tracks: report.tracks.map(track => {
      const source = currentOverrides.get(track.trackId);
      return source && source.original.ipfsCid === track.ipfsCid && source.original.wallet === track.wallet &&
        JSON.stringify(source.original.splits) === JSON.stringify(track.splits) ? { ...track, ...source.replacement } : track;
    }) };
  }
  return { initialize, tick, getState, withCurrentPayees };
}

export async function readClosingFundBalance({ router, fundSlug, assetAddress, blockTag, allocations = [] }) {
  if (await router.runner.getCode(router.target, blockTag) === '0x') return 0n;
  const fundId = id(fundSlug);
  const balance = await router.fundBalances(fundId, assetAddress, { blockTag });
  let reserved = 0n;
  for (const record of allocations) {
    for (const entry of record.allocation.entries) {
      if (!await router.completedWorkReferences(id(entry.workReferenceText), { blockTag })) reserved += BigInt(entry.amountUnits);
    }
  }
  return balance > reserved ? balance - reserved : 0n;
}