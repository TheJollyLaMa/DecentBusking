const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const ethers = require('../discord-bot/node_modules/ethers');

const url = pathToFileURL(path.join(__dirname, '../js/fund-header.mjs')).href;
const top10 = 'dbusk-top10';

test('watch party fund rows show verified payer → intermediary → recipient and unavailable attribution honestly', async () => {
  const { loadFundBreakdown } = await import(url);
  const { renderFundSourcesTable } = await import('../js/fund-display.mjs');
  const funder = '0x0B8D553157cCe9cCc596f9433d72Eb09C23F092A';
  const originalPayer = '0x405bB3CDf23833bB27bAd6629b7Cd4f01688235f';
  const source = { funder, originalPayer, attributionStatus: 'verified', kind: 'watch-party',
    label: 'Top 10 fund', slug: top10, amountUnits: '500000', txHash: `0x${'a'.repeat(64)}`, logIndex: 6 };
  const result = await loadFundBreakdown({ fundSlug: top10, fundState: { balanceUnits: '500000', sources: [source], payouts: [] },
    resolveNames: false });
  assert.match(result.rows[0].sourceHtml, /data-fund-role="payer"[\s\S]*→[\s\S]*data-fund-role="intermediary"[\s\S]*→ Top 10 fund/);
  assert.match(result.rows[0].sourceHtml, /→ DMTv Watchparty/);
  assert.match(renderFundSourcesTable({ sources: [source] }), /0x405b[\s\S]*→[\s\S]*→ Top 10 fund/i);
  const unavailable = { ...source, attributionStatus: 'unavailable' };
  assert.match(renderFundSourcesTable({ sources: [unavailable] }), /Original payer unavailable →/);
  assert.doesNotMatch(renderFundSourcesTable({ sources: [unavailable] }), /0x405b/i);
});

test('visible activity retains two weekly payout runs, including batched logs, and archives earlier additions', async () => {
  const { visibleFundActivity } = await import(url);
  const row = (id, direction, time) => ({ id, direction, timestamp: Date.parse(time) / 1000 });
  const rows = [
    row('new-deposit', 'in', '2026-11-24T05:00:00Z'),
    row('latest-payee-1', 'out', '2026-11-23T14:44:08Z'),
    row('latest-payee-2', 'out', '2026-11-23T14:43:48Z'),
    row('between-deposit', 'in', '2026-11-20T12:00:00Z'),
    row('prior-payee', 'out', '2026-11-16T14:33:24Z'),
    row('prior-batched-log', 'out', '2026-11-16T14:33:13Z'),
    row('jose', 'out', '2026-11-16T14:33:13Z'),
    row('earlier-deposit', 'in', '2026-11-16T14:33:12Z'),
    row('older-run', 'out', '2026-11-09T14:08:46Z'),
  ];
  assert.deepEqual(visibleFundActivity(rows).map(entry => entry.id), rows.slice(0, 7).map(entry => entry.id));
  assert.equal(visibleFundActivity(rows).at(-1).id, 'jose');
  assert.equal(rows.length, 9, 'archive input remains unchanged');
  assert.deepEqual(visibleFundActivity(rows.slice(0, 3)), rows.slice(0, 3));
  const deposits = rows.filter(entry => entry.direction === 'in');
  assert.deepEqual(visibleFundActivity(deposits), deposits);
});

test('explicitly unavailable balances stay unknown instead of falling back to cached or weekly money', async () => {
  const { fundStateFor, loadFundBreakdown, fundButtonHtml } = await import(url);
  const state = { ready: true, funds: { [top10]: { balanceUnits: null, balanceAvailable: false, sources: [], payouts: [] } },
    weekly: { funds: { top10: { balanceUnits: '42', budgetUnits: '40', reservedUnits: '2' } } } };
  const fund = fundStateFor(state, top10, '99');
  assert.equal(fund.balanceUnits, null);
  assert.equal(fund.budgetUnits, null);
  assert.equal(fund.pendingRows, null);
  const details = await loadFundBreakdown({ fundSlug: top10, fundState: fund, fundBalanceUnits: 99n });
  assert.equal(details.balanceUnits, null);
  assert.equal(details.reconciles, false, 'empty history cannot verify an unknown balance as zero');
  assert.match(fundButtonHtml({ emoji: '🏆', label: 'Top10' }, null), /Unavailable/);
  assert.doesNotMatch(fundButtonHtml({ emoji: '🏆', label: 'Top10' }, null), /\$0\.00/);
  const unavailableHistory = await loadFundBreakdown({ fundSlug: top10,
    fundState: { balanceUnits: '0', sources: [], payouts: [], sourcesAvailable: false, payoutsAvailable: false } });
  assert.equal(unavailableHistory.historyAvailable, false);
  assert.equal(unavailableHistory.reconciles, false);
});

function fakeEnsProvider() {
  return {
    lookupAddress: async address => ({
      '0x807061df657a7697c04045da7d16d941861caabc': 'thejollylama.eth',
      '0x4444444444444444444444444444444444444444': 'djuke-wallet.eth',
    }[address.toLowerCase()] || null),
    resolveName: async name => ({
      'thejollylama.eth': '0x807061DF657A7697c04045dA7d16D941861cAABc',
      'decentcanopy.eth': '0x807061DF657A7697c04045dA7d16D941861cAABc',
      'djuke-wallet.eth': '0x4444444444444444444444444444444444444444',
    }[name] || null),
    getResolver: async () => null,
  };
}

test('loadFundBreakdown groups inflows, payouts, and reconciles the balance', async () => {
  const { loadFundBreakdown } = await import(url);
  const state = {
    balanceUnits: '12250000',
    sources: [
      { txHash: '0x' + '1'.repeat(64), logIndex: 0, blockNumber: 10, timestamp: 1_700_000_010, amountUnits: '2250000', funder: '0x135Cbc573F87637158eb3186C87c584fb0B34CD9', kind: 'advert', campaignId: '7', title: 'Weekend shoutout', advertiser: '0x807061DF657A7697c04045dA7d16D941861cAABc' },
      { txHash: '0x' + '2'.repeat(64), logIndex: 0, blockNumber: 11, timestamp: 1_700_000_011, amountUnits: '1020000', funder: '0x5d07489163feBCdB39C9F579CCC36dff5A067FF9', kind: 'djuke', requestId: '42', payer: '0x4444444444444444444444444444444444444444' },
      { txHash: '0x' + '3'.repeat(64), logIndex: 0, blockNumber: 12, timestamp: 1_700_000_012, amountUnits: '11980000', funder: '0x807061DF657A7697c04045dA7d16D941861cAABc', kind: 'sponsor' },
      { txHash: '0x' + '5'.repeat(64), logIndex: 0, blockNumber: 12, timestamp: 1_700_000_012, amountUnits: '0', funder: '0x82a21D2039C239d141a26Fa82999bFC2b295aba6', kind: 'sponsor' },
    ],
    payouts: [
      { txHash: '0x' + '4'.repeat(64), logIndex: 0, blockNumber: 13, timestamp: 1_700_000_013, amountUnits: '3000000', recipient: '0x4444444444444444444444444444444444444444', slug: top10 },
    ],
  };
  const result = await loadFundBreakdown({
    fundSlug: top10,
    fundState: state,
    fundBalanceUnits: 12_250_000n,
    ensProvider: fakeEnsProvider(),
    sponsorAliases: {
      '0x807061df657a7697c04045da7d16d941861caabc': ['thejollylama.eth', 'decentcanopy.eth'],
      '0x807061DF657A7697c04045dA7d16D941861cAABc': ['thejollylama.eth', 'decentcanopy.eth'],
      '0x4444444444444444444444444444444444444444': ['djuke-wallet.eth'],
    },
  });

  assert.equal(result.historyAvailable, true);
  assert.equal(result.balanceUnits, 12_250_000n);
  assert.equal(result.inflowUnits, 15_250_000n);
  assert.equal(result.outflowUnits, 3_000_000n);
  assert.equal(result.netUnits, 12_250_000n);
  assert.equal(result.reconciles, true);

  const advert = result.rows.find(row => row.kind === 'advert');
  assert.ok(advert);
  assert.equal(advert.direction, 'in');
  assert.match(advert.sourceHtml, /☿📜 DeVert v0\.1🔊/);
  assert.match(advert.sourceHtml, /Purchased by[\s\S]*thejollylama\.eth/);
  assert.match(advert.sourceHtml, /data-fund-role="advertiser"/);
  assert.match(advert.extra, /Campaign #7/);
  assert.match(advert.extra, /Weekend shoutout/);

  const djuke = result.rows.find(row => row.kind === 'djuke');
  assert.ok(djuke);
  assert.match(djuke.sourceHtml, /🜡🎰 DJuke v0\.3🎶/);
  assert.match(djuke.extra, /DJuke request #42/);

  const sponsor = result.rows.find(row => row.kind === 'sponsor');
  assert.ok(sponsor);
  assert.match(sponsor.sourceHtml, /thejollylama\.eth/);
  assert.match(sponsor.sourceHtml, /decentcanopy\.eth/);
  assert.match(sponsor.typeLabel, /Sponsor deposit/);

  const dmtv = result.rows.find(row => row.kind === 'dmtv');
  assert.ok(dmtv, 'DMTv escrow inflows are not sponsor deposits');
  assert.equal(dmtv.typeLabel, 'DMTv purchase');
  assert.match(dmtv.sourceHtml, /⚸ 📺DMTv 0\.1✨/);

  const payout = result.rows.find(row => row.direction === 'out');
  assert.ok(payout);
  assert.match(payout.txUrl, /basescan\.org\/tx\/0x4+/);
  assert.equal(result.rows[0].direction, 'out', 'rows are newest first');
});

test('loadFundBreakdown reports indexing instead of scanning logs when the worker has no payout history yet', async () => {
  const { loadFundBreakdown } = await import(url);
  const result = await loadFundBreakdown({ fundSlug: 'dbusk-playback', fundState: { balanceUnits: '5', sources: [] }, ensProvider: fakeEnsProvider() });
  assert.equal(result.historyAvailable, false);
  assert.match(result.error.message, /indexing/);
  assert.equal(result.balanceUnits, 5n);
});

test('visible transaction proofs never wait for ENS or fetch an archive', async () => {
  const { loadFundBreakdown, renderFundActivity } = await import(url);
  const funder = `0x${'9'.repeat(40)}`;
  const txHash = `0x${'8'.repeat(64)}`;
  const result = await loadFundBreakdown({ fundSlug: top10, resolveNames: false,
    ensProvider: { lookupAddress() { throw new Error('Opening must not look up ENS'); } },
    fundState: { balanceUnits: '500', inflowUnits: '1500', outflowUnits: '1000', historyScope: 'recent',
      sources: [{ funder, amountUnits: '100', txHash }], payouts: [] } });
  assert.equal(result.rows.length, 1);
  assert.equal(result.reconciles, true, 'all-time totals reconcile even when visible rows are recent only');
  assert.match(renderFundActivity(result.rows), new RegExp(`basescan.org/tx/${txHash}`));
  assert.match(result.rows[0].sourceHtml, /fund-wallet-address/);
  assert.equal(result.weeklyArchive, undefined);
});

test('page summaries do not request pending radio history, and archive reads select only the requested week', async () => {
  const { loadFundState, loadFundArchive } = await import(url);
  const calls = [];
  const fetchImpl = async address => {
    calls.push(address);
    return { ok: true, json: async () => ({ ready: false }) };
  };
  await loadFundState({ serviceUrl: 'https://worker.example', fetchImpl, includePending: false, view: 'summary' });
  assert.deepEqual(calls.map(address => new URL(address).pathname + new URL(address).search),
    ['/api/funds?view=summary', '/api/payroll/weekly?view=summary']);
  calls.length = 0;
  await loadFundArchive({ fundSlug: top10, serviceUrl: 'https://worker.example', fetchImpl, week: 'NY-2026-11-09' });
  assert.equal(new URL(calls[0]).search, '?week=NY-2026-11-09');
});

test('fund reports name current and historical DJuke inflows without requiring ENS', async () => {
  const { loadFundBreakdown } = await import(url);
  const addresses = [
    '0xf51d2f7892cf9d49e14df4afdf227a59ee170a51',
    '0xbbcb7f7369978cbdc32c6719b1d24b07f3d55619',
  ];
  const result = await loadFundBreakdown({
    fundSlug: top10,
    fundState: { balanceUnits: '500000', sourcesAvailable: true, payoutsAvailable: true, payouts: [],
      sources: addresses.map((funder, index) => ({ funder, kind: 'djuke', amountUnits: '250000',
        txHash: `0x${String(index + 1).repeat(64)}`, blockNumber: index + 1, logIndex: 0 })) },
  });
  assert.equal(result.reconciles, true);
  for (const version of ['0.5', '0.4']) {
    const row = result.rows.find(row => row.sourceLabel === `🜡🎰 DJuke v${version}🎶`);
    assert.ok(row, `DJuke v${version} must be named in the fund report`);
    assert.equal(row.typeLabel, 'DJuke purchase');
    assert.match(row.sourceHtml, /fund-contract-link/);
    assert.match(row.sourceHtml, /basescan\.org\/address\/0x.*#code/);
    assert.doesNotMatch(row.sourceHtml, /data-creator|fund-wallet-address/);
  }
});

test('long-form surcharges name their add-on, and unnamed contracts link to BaseScan instead of profiles', async () => {
  const { loadFundBreakdown, setContractCodeReader } = await import(url);
  const unknownContract = `0x${'c'.repeat(40)}`;
  const person = `0x${'e'.repeat(40)}`;
  const reads = [];
  setContractCodeReader(async address => {
    reads.push(address);
    return address === unknownContract ? '0x6080' : '0x';
  });
  try {
    const sources = ['0x3465Fd98C2572febdc0c4EAF9Ad0f9878349A2D1', '0xA4C397A308C52F8746e4EE8Ad4626DeA8C4fB48e', unknownContract, person]
      .map((funder, index) => ({ funder, kind: 'sponsor', amountUnits: '1500000', txHash: `0x${String(index + 1).repeat(64)}`, blockNumber: index + 1, logIndex: 0 }));
    const result = await loadFundBreakdown({ fundSlug: top10, ensProvider: null,
      fundState: { balanceUnits: '6000000', sourcesAvailable: true, payoutsAvailable: true, payouts: [], sources } });
    const row = funder => result.rows.find(entry => entry.sourceHtml.includes(funder));
    for (const [funder, label] of [[sources[0].funder, 'DJuke long-form escrow'], [sources[1].funder, 'DJuke long-form v1 (retired)']]) {
      assert.equal(row(funder).typeLabel, 'DJuke long-form fee');
      assert.match(row(funder).sourceLabel, new RegExp(label.replace(/[()]/g, '\\$&')));
      assert.match(row(funder).sourceHtml, new RegExp(`href="https://basescan\\.org/address/${funder}#code"`));
    }
    assert.match(row(unknownContract).sourceHtml, new RegExp(`<a [^>]*href="https://basescan\\.org/address/${unknownContract}#code"`));
    assert.doesNotMatch(row(unknownContract).sourceHtml, /data-creator/);
    assert.match(row(person).sourceHtml, new RegExp(`data-creator="${person}"`));
    assert.deepEqual(reads.sort(), [unknownContract, person].sort());
  } finally {
    setContractCodeReader(async () => '0x');
  }
});

test('advert purchasers render as wallet buttons without ENS and campaign text is escaped only at rendering', async () => {
  const { loadFundBreakdown } = await import(url);
  const buyer = `0x${'1'.repeat(40)}`;
  const result = await loadFundBreakdown({
    fundSlug: top10,
    fundState: {
      balanceUnits: '4500000', payouts: [],
      sources: [{ funder: '0x135Cbc573F87637158eb3186C87c584fb0B34CD9', kind: 'advert', amountUnits: '4500000', advertiser: buyer, title: '<Ad & music>', campaignId: '2' }],
    },
    ensProvider: null,
  });
  assert.match(result.rows[0].sourceHtml, /DeVert v0\.1/);
  assert.match(result.rows[0].sourceHtml, new RegExp(`data-creator="${buyer}"`));
  assert.match(result.rows[0].sourceHtml, /Purchased by/);
  assert.equal(result.rows[0].extra, 'Campaign #2 · <Ad & music>');
  const missing = await loadFundBreakdown({
    fundSlug: top10,
    fundState: { balanceUnits: '0', payouts: [], sources: [{ kind: 'advert', amountUnits: '1' }] },
    ensProvider: null,
  });
  assert.match(missing.rows[0].sourceHtml, /Purchaser unavailable/);
});

test('fund header labels use the week number and a USDC icon', async () => {
  const { fundWeekNumber, fundButtonHtml } = await import(url);
  assert.equal(fundWeekNumber(Date.parse('2026-10-14T20:00:00-04:00')), 0);
  assert.equal(fundWeekNumber(Date.parse('2026-10-19T00:30:00-04:00')), 1);
  assert.equal(fundWeekNumber(Date.parse('2026-10-18T23:30:00-04:00')), 0);
  const html = fundButtonHtml({ emoji: '🏆', label: 'Top10 fund' }, '12250000', Date.parse('2026-10-14T20:00:00-04:00'));
  assert.match(html, /Week 0 Top10 fund:/);
  assert.match(html, /\$12\.25/);
  assert.match(html, /class="usdc-icon"/);
  assert.match(html, /🏆<span class="fund-header-label"> Week 0 Top10 fund:<\/span>/);
});

test('fund snapshots refresh budgets and reservations and reject the previous week at turnover', async () => {
  const { loadFundState, fundStateFor } = await import(url);
  let balance = '17250000';
  let reserved = '12250000';
  let budget = '5000000';
  let week = 'NY-2026-10-19';
  let lastCheckedAt = '2026-10-19T04:00:30.000Z';
  const now = Date.parse('2026-10-19T00:01:00-04:00');
  const fetchImpl = async address => ({ ok: true, json: async () => new URL(address).pathname === '/api/funds'
    ? { ready: true, funds: { [top10]: { balanceUnits: balance, sources: [], payouts: [] } } }
    : { ready: true, chainId: 8453, currentPeriod: { week }, lastCheckedAt, funds: { top10: { budgetUnits: budget, reservedUnits: reserved } } } });
  const snapshot = await loadFundState({ serviceUrl: 'https://worker.example', fetchImpl, now });
  const first = fundStateFor(snapshot, top10);
  assert.equal(first.balanceUnits, '17250000');
  assert.equal(first.budgetUnits, '5000000');
  assert.equal(first.reservedUnits, '12250000');
  balance = '22250000'; budget = '10000000';
  const updated = fundStateFor(await loadFundState({ serviceUrl: 'https://worker.example', fetchImpl, now }), top10);
  assert.equal(updated.budgetUnits, '10000000');
  assert.equal(updated.reservedUnits, '12250000');
  balance = '10000000'; reserved = '0';
  const paid = fundStateFor(await loadFundState({ serviceUrl: 'https://worker.example', fetchImpl, now }), top10);
  assert.equal(paid.budgetUnits, '10000000');
  assert.equal(paid.reservedUnits, '0');
  week = 'NY-2026-10-12';
  const stale = fundStateFor(await loadFundState({ serviceUrl: 'https://worker.example', fetchImpl, now }), top10);
  assert.equal(stale.budgetUnits, null);
  week = 'NY-2026-10-19'; lastCheckedAt = '2026-10-19T03:59:59.000Z';
  const oldBudget = fundStateFor(await loadFundState({ serviceUrl: 'https://worker.example', fetchImpl, now }), top10);
  assert.equal(oldBudget.budgetUnits, null);
});

test('fund pending songs move with ranks and funding and keep Playback separate from Top10', async () => {
  const { fundPendingRows } = await import(url);
  const wallet = `0x${'1'.repeat(40)}`;
  const report = { current: true, tracks: [
    { trackId: 'first', title: 'First', wallet, votes: 17, plays: 3 },
    { trackId: 'second', title: 'Second', wallet, votes: 8, plays: 1 },
    { trackId: 'third', title: 'Third', wallet: `0x${'2'.repeat(40)}`, votes: 4, plays: 4 },
  ] };
  const rows = fundPendingRows({ fundSlug: top10, report, budgetUnits: '12250000' });
  assert.deepEqual(rows.map(row => row.amountUnits), ['6125000', '3062500', '3062500']);
  report.tracks[1].votes = 99;
  const changed = fundPendingRows({ fundSlug: top10, report, budgetUnits: '24500000' });
  assert.equal(changed[0].trackId, 'second');
  assert.equal(changed[0].amountUnits, '12250000');
  const playback = fundPendingRows({ fundSlug: 'dbusk-playback', report, budgetUnits: '8000001', minimumUnits: '1' });
  assert.deepEqual(playback.map(row => [row.trackId, row.amountUnits]), [['third', '4000000'], ['first', '3000000'], ['second', '1000000']]);
  assert.equal(playback.reduce((sum, row) => sum + BigInt(row.amountUnits), 0n), 8000000n);
  report.tracks.push({ trackId: 'unlinked', title: 'Unlinked', artist: 'No wallet', wallet: null, votes: 0, plays: 4 });
  const withUnlinked = fundPendingRows({ fundSlug: 'dbusk-playback', report, budgetUnits: '12000000', minimumUnits: '1' });
  assert.equal(withUnlinked.find(row => row.trackId === 'unlinked').amountUnits, '4000000');
  assert.equal(fundPendingRows({ fundSlug: top10, report, budgetUnits: null }), null);
  assert.equal(fundPendingRows({ fundSlug: top10, report: { ...report, current: false }, budgetUnits: '12250000' }), null);
});

test('fresh fund balances and estimates are not overwritten by a stale weekly balance', async () => {
  const { fundStateFor } = await import(url);
  const state = {
    ready: true,
    funds: { [top10]: { balanceUnits: '16750000' } },
    weekly: { fundShareBps: 10000, funds: { top10: {
      balanceUnits: '12250000', reservedUnits: '0', budgetUnits: '12250000',
    } } },
    currentReport: { current: true, tracks: [{ trackId: 'song', wallet: `0x${'1'.repeat(40)}`, votes: 1, plays: 1 }] },
  };
  const current = fundStateFor(state, top10);
  assert.equal(current.balanceUnits, '16750000');
  assert.equal(current.budgetUnits, '16750000');
  assert.equal(current.pendingRows[0].amountUnits, '16750000');
  state.weekly.funds.top10.reservedUnits = '5000000';
  state.weekly.fundShareBps = 5000;
  assert.equal(fundStateFor(state, top10).budgetUnits, '5875000');
  state.funds[top10].balanceUnits = '1000000';
  assert.equal(fundStateFor(state, top10).budgetUnits, '0');
  delete state.funds[top10];
  assert.equal(fundStateFor(state, top10).balanceUnits, '12250000');
  state.weekly = null;
  assert.equal(fundStateFor(state, top10, '9000000').balanceUnits, '9000000');
  assert.equal(fundStateFor(state, top10).budgetUnits, null);
});
