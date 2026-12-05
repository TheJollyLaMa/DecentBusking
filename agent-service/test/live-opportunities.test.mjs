import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchLiveOpportunities, opportunityIntent } from '../live-opportunities.mjs';
import { currentPayrollPeriod } from '../../js/payroll-week.mjs';
import { rewardAsset } from '../../js/promotions.mjs';
import { fitContext } from '../routing.mjs';
import { readHandoff, questionInstructions } from '../handoff.mjs';

const now = Date.parse('2026-12-05T18:00:00Z');
const wallet = '0x1111111111111111111111111111111111111111';
const oldWallet = '0x2222222222222222222222222222222222222222';
const referral = {
  id: 'referral', title: 'Referral', fund: 'dbusk-referrals', status: 'published',
  template: 'musician-referral', asset: 'mixed', settlementVersion: 'mixed-asset-v2',
  startsAt: '2026-12-03T17:00:00Z', endsAt: '2026-12-21T17:00:00Z', claimDeadline: '2026-12-24T17:00:00Z',
  budgetUnits: '2', rewardUnits: '1', maxAwards: 2, remainingAwards: 1, requiredVotes: 10,
  legAmounts: { referrer: '1000000000000000', musician: '2000000000000000', 'dbusk-top10': '1000000', 'dbusk-playback': '1000000' },
  legAssets: { referrer: 'eth', musician: 'eth', 'dbusk-top10': 'usdc', 'dbusk-playback': 'usdc' },
  assetTotals: { eth: { paidUnits: '1000000000000000' }, usdc: { paidUnits: '0' } },
  curatedReferrers: [oldWallet], gifts: [], supporterRewards: [],
};
function fixture() {
  return {
    '/api/funds': { ready: true, chainId: 8453, asset: rewardAsset('usdc'), funds: {
      'dbusk-pinners': { label: 'Weekly pinning', balanceAvailable: true, balanceCheckedAt: new Date(now).toISOString(),
        balanceUnits: '20000000', availableUnits: '16740000', balanceError: '' },
    } },
    '/api/promotions': { revision: 1, campaigns: [structuredClone(referral)], profileLinks: { [wallet]: { recordWallet: oldWallet } },
      members: [{ campaignId: 'referral', wallet: oldWallet }], claims: [{ campaignId: 'referral', wallet: oldWallet, status: 'approved' }] },
    '/api/radio/schedule': { ready: true, timeZone: 'America/New_York',
      schedule: [{ id: 'finale', type: 'weekly_top10', label: 'Final Listen', window: 'final-payroll-hour' }],
      events: [
        { id: 'today', title: 'Live today', type: 'live_performance', startUtc: '2026-12-05T19:00:00Z', endUtc: '2026-12-05T20:00:00Z' },
        { id: 'cancelled', title: 'Canceled', type: 'live_performance', status: 'cancelled',
          startUtc: '2026-12-05T19:00:00Z', endUtc: '2026-12-05T20:00:00Z' },
        { id: 'next-week', title: 'Next week', type: 'live_performance', startUtc: '2026-12-07T17:00:00Z', endUtc: '2026-12-07T18:00:00Z' },
      ] },
    '/api/pinners': { ready: true, app: 'decentbusking', chainId: 8453, rewardStatus: 'active',
      lastCheckedAt: new Date(now).toISOString(), currentPeriod: currentPayrollPeriod(now), nextCloseAt: currentPayrollPeriod(now).endAt,
      participants: [{ wallet, status: 'active', qualified: true, successfulChecks: 22, failedChecks: 1, estimatedUnits: '16740000', peerId: 'never-send-peer-ids' }] },
  };
}
async function read(data, options = {}) {
  return fetchLiveOpportunities({ now, wallet, verified: true,
    fetchImpl: async url => {
      const body = data[new URL(url).pathname];
      return body ? Response.json(body) : new Response('Offline', { status: 503 });
    },
    readBalances: async rows => ({ block: 123, paused: false,
      balances: rows.map(row => ({ fund: row.fund, asset: row.asset.id, balanceUnits: String(row.units) })) }),
    ...options });
}

test('live recommendations preserve mixed assets, unpaid commitments, identity and this-week schedule', async () => {
  const data = fixture();
  data['/api/promotions'].campaigns.push({ ...referral, id: 'canopy', application: 'decentcanopy' });
  const source = await read(data), evidence = JSON.parse(source.text);
  assert.equal(evidence.funds.funds[0].available, '16.74 USDC');
  assert.equal(evidence.campaigns.offers.length, 1);
  assert.deepEqual(evidence.campaigns.offers[0].budget, ['0.006 ETH', '4.0 USDC']);
  assert.deepEqual(evidence.campaigns.offers[0].rewards.map(r => r.reward), ['0.001 ETH', '0.002 ETH', '1.0 USDC', '1.0 USDC']);
  assert.deepEqual(evidence.campaigns.funding.funds.map(f => f.earmarkedUnpaid), ['0.005 ETH', '4.0 USDC']);
  assert.equal(evidence.campaigns.offers[0].connectedWalletIsInvitedReferrer, true);
  assert.equal(evidence.campaigns.offers[0].enrolled, true);
  assert.equal(evidence.campaigns.offers[0].claims[0].status, 'approved');
  assert.equal(evidence.pinning.connectedWallet.estimateNotPaid, '16.74 USDC');
  assert.deepEqual(evidence.schedule.events.map(e => e.title), ['Live today', 'Final Listen']);
  assert.equal(evidence.schedule.events[0].today, true);
  assert.match(evidence.schedule.events[0].meaning, /NOT an open booking/);
  assert.doesNotMatch(source.text, /never-send-peer-ids|0x1111|0x2222/);
  const pack = readHandoff();
  const context = fitContext({ instructions: questionInstructions(pack, 'Where can I earn this week?', [], { opportunities: true }),
    sources: [source, ...pack.sources.slice(0, 8)], messages: [{ role: 'user', content: 'Where can I earn this week?' }] });
  assert.equal(context.sources[0].id, source.id, 'Live evidence survives context fitting');
});

test('upcoming, full, paused and ended campaigns are distinct; closed/paused budgets still compete for funding', async () => {
  const data = fixture();
  const campaigns = data['/api/promotions'].campaigns;
  campaigns.push({ ...referral, id: 'paused', status: 'paused' },
    { ...referral, id: 'closed', status: 'closed' },
    { ...referral, id: 'full', remainingAwards: 0 },
    { ...referral, id: 'ended', endsAt: '2026-12-04T17:00:00Z' },
    { ...referral, id: 'archived', status: 'archived' },
    { ...referral, id: 'draft', status: 'draft' });
  campaigns.push({ id: 'pinner', title: 'Pins', template: 'pinner', fund: 'dbusk-pinner-campaigns',
    status: 'published', asset: 'eth', budgetUnits: '36000000000000000', rewardUnits: '12000000000000000',
    maxAwards: 3, remainingAwards: 3, paidUnits: '0', qualifyingDays: 10,
    startsAt: '2026-12-06T17:00:00Z', endsAt: '2026-12-21T17:00:00Z', claimDeadline: '2026-12-28T17:00:00Z' });
  let obligations;
  const e = JSON.parse((await read(data, { readBalances: async rows => {
    obligations = rows;
    return { block: 123, paused: false, balances: rows.map(r => ({
      fund: r.fund, asset: r.asset.id, balanceUnits: String(r.units - 1n),
    })) };
  } })).text);
  assert.equal(obligations.find(o => o.fund === 'dbusk-referrals' && o.asset.id === 'eth').units, 25000000000000000n);
  assert.ok(e.campaigns.funding.funds.every(f => f.status === 'underfunded'));
  for (const [id, phase] of [['paused', 'paused'], ['closed', 'closed'], ['full', 'full'], ['ended', 'ended-claims-only'], ['pinner', 'upcoming']]) {
    assert.equal(e.campaigns.offers.find(c => c.id === id).phase, phase);
  }
  assert.equal(e.campaigns.offers.find(c => c.id === 'pinner').joinBy, '2026-12-11T05:00:00.000Z');
  assert.equal(e.campaigns.offers.some(c => ['archived', 'draft'].includes(c.id)), false);
});

test('unverified access cannot assert personal eligibility; unavailable evidence is not zero', async () => {
  const data = fixture();
  data['/api/funds'].funds['dbusk-pinners'].balanceCheckedAt = '2026-12-05T17:49:59Z';
  data['/api/pinners'].lastError = 'Checks unavailable';
  data['/api/radio/schedule'].ready = false;
  const e = JSON.parse((await read(data, { verified: false, readBalances: async () => { throw new Error('Offline'); } })).text);
  assert.equal(e.funds.funds[0].status, 'unavailable');
  assert.equal(e.funds.funds[0].available, undefined);
  assert.equal(e.pinning.status, 'unavailable');
  assert.equal(e.schedule.status, 'unavailable');
  assert.equal(e.campaigns.funding.status, 'unavailable');
  assert.equal(e.campaigns.offers[0].connectedWalletIsInvitedReferrer, undefined);
  assert.equal(e.campaigns.offers[0].enrolled, undefined);
  assert.match(e.identity, /unverified/);
  await assert.rejects(read({}), /temporarily unavailable/);
});

test('Sunday night UTC Monday still belongs to the New York week; relevant follow-ups refresh', async () => {
  const e = JSON.parse((await read(fixture(), { now: Date.parse('2026-12-07T04:30:00Z') })).text);
  assert.equal(e.today, '2026-12-06');
  assert.equal(e.week.week, 'NY-2026-11-30');
  assert.deepEqual(e.schedule.events.map(event => event.title), ['Final Listen']);
  assert.equal(e.schedule.events[0].today, true);
  assert.equal(opportunityIntent('Where can I earn a buck today?'), true);
  assert.equal(opportunityIntent('How can I get a Supporter dNFT on DecentBusking?'), true);
  assert.equal(opportunityIntent('Can I get a supporter token without buying one?'), true);
  assert.equal(opportunityIntent('Which one should I join?', true), true);
  assert.equal(opportunityIntent('How do I change my avatar?', true), false);
  assert.equal(opportunityIntent('What was my last payment?'), false);
});

test('a healthy fund index taking more than eight seconds is still read within the bounded chat deadline', async () => {
  const data = fixture();
  const source = await read(data, { fetchImpl: async (url, { signal }) => {
    if (new URL(url).pathname === '/api/funds') {
      await new Promise((resolve, reject) => {
        const finish = () => { signal.removeEventListener('abort', abort); resolve(); };
        const timer = setTimeout(finish, 8250);
        const abort = () => { clearTimeout(timer); reject(signal.reason); };
        signal.addEventListener('abort', abort, { once: true });
      });
    }
    return Response.json(data[new URL(url).pathname]);
  } });
  assert.equal(JSON.parse(source.text).funds.funds[0].available, '16.74 USDC');
});
