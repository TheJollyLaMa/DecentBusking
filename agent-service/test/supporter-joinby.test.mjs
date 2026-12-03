import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { referralSupporterRule } from '../../js/promotions.mjs';
import { pinnerJoinLine } from '../../js/dbusk-calendar-core.mjs';

test('referral terms say exactly who earns a Supporter', () => {
  assert.equal(referralSupporterRule([], 3),
    'Supporters are earned by every converting referrer when all 3 slots fill and are paid.');
  assert.match(referralSupporterRule([{ trigger: 'participation', supporter: true }], 3), /every referrer with an approved newcomer, and by every converting referrer when all 3 slots/);
  assert.match(referralSupporterRule([{ trigger: 'top', supporter: true }, { trigger: 'completion', supporter: true }], 3), /the top referrer, and by/);
});

test('a curated referrer without a Supporter gift rule sees the all-slots condition on their For You card', async t => {
  const { window } = new JSDOM('<body></body>');
  const previous = { document: globalThis.document, CustomEvent: globalThis.CustomEvent };
  t.after(() => Object.assign(globalThis, previous));
  Object.assign(globalThis, { document: window.document, CustomEvent: window.CustomEvent });
  const { renderReferralInviteCard } = await import('../../js/profile-inbox.mjs');
  const stats = { campaignId: 'pilot', title: 'Pilot', template: 'musician-referral', status: 'published', asset: 'eth', curated: true,
    maxConversions: 3, remainingConversions: 2, legAmounts: {}, endsAt: '2026-12-03T18:00:00Z', claimDeadline: '2026-12-06T04:59:00Z', referred: [] };
  const chips = s => [...renderReferralInviteCard(s, { wallet: '0x' + '1'.repeat(40), doc: window.document, now: Date.parse('2026-12-02T08:00:00Z'),
    site: 'https://site.example/' }).querySelectorAll('.inbox-facts span')].map(chip => chip.textContent);
  assert.ok(chips(stats).includes('🎖 if all 3 fill'));
  assert.ok(!chips({ ...stats, gifts: [{ trigger: 'participation', amountUnits: '0', supporter: true }] }).includes('🎖 if all 3 fill'));
  assert.ok(!chips({ ...stats, curated: false }).includes('🎖 if all 3 fill'));
  const mixed = { ...stats, settlementVersion: 'mixed-asset-v2', asset: 'mixed',
    legAssets: { referrer: 'eth', musician: 'usdc', 'dbusk-top10': 'usdc', 'dbusk-playback': 'usdc' },
    legAmounts: { referrer: '2500000000000000', musician: '5000000', 'dbusk-top10': '5000000', 'dbusk-playback': '5000000' },
    assetUnits: { eth: { pendingUnits: '0', approvedUnits: '2500000000000000', paidUnits: '0', maxEarningsUnits: '5000000000000000' } },
    supporterRewards: [] };
  assert.ok(!chips(mixed).some(chip => chip.includes('🎖')), 'disabled completion basket must not imply a gift');
  assert.ok(chips(mixed).includes('🤝 Ξ0.0025 each'));
  assert.ok(chips(mixed).includes('🎤 $5 them'));
  assert.ok(chips({ ...mixed, supporterRewards: [{ tokenId: '75' }] }).includes('🎖 if all 3 fill'));
});

test('the node panel lists open pinning campaigns with their join-by line', async t => {
  const { openPinnerCampaigns } = await import('../../js/pinner-rewards-ui.mjs');
  const now = Date.parse('2026-12-02T12:00:00Z');
  const open = { id: 'p', template: 'pinner', status: 'published', title: 'Pin', startsAt: '2026-12-03T05:00:00Z', endsAt: '2026-12-17T05:00:00Z', qualifyingDays: 10 };
  const listed = openPinnerCampaigns({ campaigns: [open, { ...open, id: 'x', status: 'draft' }, { ...open, id: 'y', application: 'decentcanopy' },
    { ...open, id: 'z', endsAt: '2026-12-01T00:00:00Z' }, { ...open, id: 'r', template: 'musician-referral' }] }, now);
  assert.deepEqual(listed.map(c => c.id), ['p']);
  assert.match(pinnerJoinLine(open, now), /^⏱ Be an approved, pinning node by .* to be able to count all 10 days\.$/);
  assert.match(pinnerJoinLine(open, Date.parse('2026-12-10T12:00:00Z')), /has passed: a node joining now can count at most \d+ of 10 days/);
});
