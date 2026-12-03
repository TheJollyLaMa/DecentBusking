import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { forYouStage, campaignHistory, renderCampaignHistory, CELEBRATE_MS } from '../../js/campaign-history.mjs';
import { campaignFunnel, campaignHistoryRows, campaignHistoryTotals, conversion, createCampaignHistory } from '../../js/payroll-campaign-history.mjs';

const jolly = '0x807061df657a7697c04045da7d16d941861caabc';
const vacuum = '0x405bb3cdf23833bb27bad6629b7cd4f01688235f';
const third = '0x' + '33'.repeat(20);
const hash = n => '0x' + String(n).repeat(64).slice(0, 64);
const campaign = { id: 'pilot', title: 'Pilot <img src=x onerror=alert(1)>', template: 'musician-referral', status: 'published', asset: 'eth',
  requiredVotes: 1, startsAt: '2026-11-28T09:20:00Z', endsAt: '2026-12-03T18:00:00Z', claimDeadline: '2026-12-06T04:59:00Z',
  budgetUnits: '600000000000000', committedUnits: '200000000000000', paidUnits: '200000000000000', giftPaidUnits: '0' };
const leg = (id, recipient, status, paidAt) => ({ id, kind: 'wallet', recipientRole: id, recipient, amountUnits: '100000000000000', status,
  ...(status === 'paid' ? { txHash: hash(id === 'referrer' ? 1 : 2), paidAt } : {}) });
const claim = (status, legStatus, paidAt = '2026-12-02T11:07:28Z') => ({ id: 'c1', campaignId: 'pilot', wallet: jolly, subjectWallet: vacuum, status,
  amountUnits: '200000000000000', legs: [leg('referrer', jolly, legStatus, paidAt), leg('musician', vacuum, legStatus, paidAt)] });
const profile = (wallet, extra = {}) => ({ wallet, campaignId: 'pilot', title: campaign.title, status: 'published', asset: 'eth', registered: true,
  startsAt: campaign.startsAt, endsAt: campaign.endsAt, claimDeadline: campaign.claimDeadline, requiredVotes: 1,
  pendingUnits: '0', approvedUnits: '0', paidUnits: '0', giftAwards: [], referred: [], ...extra });
const state = (claims, extra = {}) => ({ campaigns: [campaign], claims,
  members: [{ wallet: jolly, campaignId: 'pilot' }, { wallet: vacuum, campaignId: 'pilot', referrer: jolly }, { wallet: third, campaignId: 'pilot', referrer: jolly }],
  participantProfiles: [
    profile(jolly, { curated: true, attributedMusicians: [vacuum, third], paidUnits: claims[0]?.status === 'paid' ? '100000000000000' : '0',
      approvedUnits: claims[0]?.status === 'approved' ? '100000000000000' : '0',
      referred: [{ wallet: vacuum, referrer: jolly, voteProgress: 1, trackState: 'minted' }, { wallet: third, referrer: jolly, voteProgress: 0, trackState: 'missing-minted-track' }] }),
    profile(vacuum, { referred: [{ wallet: vacuum, self: true, referrer: jolly, voteProgress: 1, trackState: 'minted' }] }),
  ], ...extra });
const after = Date.parse('2026-12-04T00:00:00Z');

test('Busking admin history and totals omit Canopy campaigns from the shared service', () => {
  const shared = state([claim('paid', 'paid')]);
  shared.campaigns.push({ ...campaign, id: 'canopy', application: 'decentcanopy', paidUnits: '999999999999999999' });
  const rows = campaignHistoryRows(shared, after);
  assert.deepEqual(rows.map(row => row.campaign.id), ['pilot']);
  assert.equal(campaignHistoryTotals(rows).paidByAsset.get('eth'), 200000000000000n);
});

test('mixed referral history preserves participant receipts and separates admin fund bars by currency', async () => {
  const snapshot = state([claim('paid', 'paid')]);
  const mixed = { ...campaign, settlementVersion: 'mixed-asset-v2', asset: 'mixed',
    rewardUnits: '1', budgetUnits: '8', committedUnits: '1', paidUnits: '0',
    legAssets: { referrer: 'eth', musician: 'eth', 'dbusk-top10': 'usdc', 'dbusk-playback': 'usdc' },
    assetTotals: {
      eth: { budgetUnits: '30000000000000000', committedUnits: '3750000000000000', paidUnits: '2500000000000000' },
      usdc: { budgetUnits: '80000000', committedUnits: '10000000', paidUnits: '5000000' },
    } };
  snapshot.campaigns = [mixed];
  snapshot.claims[0].legs = snapshot.claims[0].legs.map(leg => ({ ...leg, asset: 'eth', amountUnits: '2500000000000000' }));
  snapshot.participantProfiles[0] = { ...snapshot.participantProfiles[0], asset: 'mixed', settlementVersion: 'mixed-asset-v2',
    paidUnits: '0', assetUnits: { eth: { pendingUnits: '0', approvedUnits: '0', paidUnits: '2500000000000000' } } };
  const { window } = new JSDOM('<section></section>');
  const doc = window.document;
  const history = renderCampaignHistory(campaignHistory(snapshot, jolly, after), { doc, own: true });
  doc.body.append(history);
  history.querySelector('.campaign-medal').click();
  assert.match(history.querySelector('.inbox-facts').textContent, /Ξ0\.0025 paid/);
  assert.match(history.querySelector('.campaign-history-receipts a').textContent, /Ξ0\.0025/);
  const root = doc.createElement('section'); doc.body.append(root);
  await createCampaignHistory({ root, isAdmin: () => true, fetchState: async () => snapshot, now: () => after }).load();
  assert.deepEqual([...campaignHistoryTotals(campaignHistoryRows(snapshot, after)).paidByAsset],
    [['eth', 2500000000000000n], ['usdc', 5000000n]]);
  const bars = [...root.querySelectorAll('.ph-fund-assets .ph-bar')].map(bar => bar.getAttribute('aria-label'));
  assert.deepEqual(bars, ['Ξ0.0025 paid · Ξ0.00125 reserved · Ξ0.03 budget', '$5 paid · $5 reserved · $80 budget']);
});

test('For You keeps a campaign while active or owed, celebrates a week after the last payout, then lets it go', () => {
  const [mine] = state([]).participantProfiles;
  assert.equal(forYouStage(state([]), mine, jolly, Date.parse('2026-12-01T00:00:00Z')), 'active');
  assert.equal(forYouStage(state([]), mine, jolly, after), 'unsettled', 'a qualified musician without a claim yet is about to be filed');
  assert.equal(forYouStage(state([]), mine, jolly, Date.parse('2026-12-06T05:00:00Z')), '', 'after the claim deadline nothing is owed');
  const approved = state([claim('approved', 'approved')]);
  assert.equal(forYouStage(approved, approved.participantProfiles[0], jolly, after), 'unsettled');
  const paid = state([claim('paid', 'paid')]);
  const paidAt = Date.parse('2026-12-02T11:07:28Z');
  assert.equal(forYouStage(paid, paid.participantProfiles[0], jolly, after), 'celebrate');
  assert.equal(forYouStage(paid, paid.participantProfiles[1], vacuum, after), 'celebrate', 'the musician celebrates their own leg');
  assert.equal(forYouStage(paid, paid.participantProfiles[0], jolly, paidAt + CELEBRATE_MS + 1), '');
  assert.equal(forYouStage(paid, paid.participantProfiles[0], third, after), '', 'another wallet never sees it');
  const halfPaid = state([{ ...claim('approved', 'paid'), legs: [leg('referrer', jolly, 'paid', '2026-12-02T11:05:00Z'), leg('musician', vacuum, 'approved')] }]);
  Object.assign(halfPaid.participantProfiles[0], { approvedUnits: '0', paidUnits: '100000000000000' });
  assert.equal(forYouStage(halfPaid, halfPaid.participantProfiles[0], jolly, after), 'celebrate', 'the inviter is settled once their own leg is paid');
  assert.equal(forYouStage(halfPaid, halfPaid.participantProfiles[1], vacuum, after), 'unsettled');
  const pinner = { wallet: jolly, campaignId: 'pin', template: 'pinner', status: 'published', registered: true, startsAt: campaign.startsAt,
    endsAt: campaign.endsAt, claimDeadline: campaign.claimDeadline, claimStatus: 'not-submitted', eligible: false, nftGifts: [{ status: 'owed' }] };
  assert.equal(forYouStage({}, pinner, jolly, after), 'unsettled', 'an owed NFT gift keeps the pinner card');
  assert.equal(forYouStage({}, { ...pinner, nftGifts: [] }, jolly, after), '');
});

test('Campaign history keeps every participation with final stats, receipts and DOM-safe titles', () => {
  const paid = state([claim('paid', 'paid')]);
  const delivered = { id: 'g1', trigger: 'completion', amountUnits: '0', status: 'supporter-only',
    ensName: { status: 'delivered', name: 'vacuum.eth', deliveredAt: '2026-12-03T00:00:00Z', expiresAt: '2027-12-03T00:00:00Z', registerTxHash: hash(5) } };
  paid.participantProfiles[1].giftAwards = [delivered];
  const later = Date.parse('2027-02-01T00:00:00Z');
  const [entry] = campaignHistory(paid, jolly, later);
  assert.deepEqual(entry.roles.map(role => role.icon), ['🛸']);
  assert.equal(entry.referred, 2);
  assert.equal(entry.qualified, 1);
  assert.equal(entry.paidUnits, '100000000000000');
  assert.deepEqual(entry.receipts.map(receipt => receipt.txHash), [hash(1)]);
  assert.deepEqual(campaignHistory(paid, jolly, Date.parse('2026-11-01T00:00:00Z')), [], 'not before the campaign starts');
  assert.deepEqual(campaignHistory({ ...paid, participantProfiles: paid.participantProfiles.map(p => ({ ...p, status: 'draft' })) }, jolly, later), []);
  const { window } = new JSDOM('<main></main>');
  const doc = window.document;
  const section = renderCampaignHistory(campaignHistory(paid, vacuum, later), { doc, own: true });
  doc.body.append(section);
  const medal = section.querySelector('.campaign-medal');
  assert.equal(medal.textContent, '🎵✅');
  assert.equal(section.querySelector('img'), null, 'titles render as text');
  medal.click();
  const card = section.querySelector('.campaign-history-card');
  assert.match(card.querySelector('.campaign-history-name').textContent, /<img src=x/);
  assert.ok([...card.querySelectorAll('a')].some(a => a.href === `https://basescan.org/tx/${hash(2)}`));
  assert.match(card.querySelector('.campaign-history-ens summary').textContent, /vacuum\.eth · renew by 2027-12-03/);
  assert.ok([...card.querySelectorAll('a')].some(a => a.href === 'https://app.ens.domains/vacuum.eth'));
  medal.click();
  assert.equal(section.querySelector('.campaign-history-panel').hidden, true, 'a second tap folds it away');
  assert.equal(renderCampaignHistory([], { doc }).hidden, true);
});

test('Admin campaign history counts the funnel per subject and totals conversions across campaigns', () => {
  const paid = state([claim('paid', 'paid')]);
  assert.deepEqual(campaignFunnel(campaign, paid), { joined: 2, qualified: 1, claimed: 1, paid: 1,
    rates: { qualified: 50, claimed: 100, paid: 100 }, overall: 50 });
  assert.equal(conversion(1, 3), 33);
  assert.equal(conversion(0, 0), null);
  const pin = { id: 'pin', title: 'Pin', template: 'pinner', status: 'published', asset: 'usdc', startsAt: '2026-12-02T00:00:00Z',
    endsAt: '2026-12-09T00:00:00Z', budgetUnits: '9000000', committedUnits: '3000000', paidUnits: '3000000',
    bonusAwards: [{ status: 'paid', asset: 'eth', amountUnits: '1000' }] };
  const both = { ...paid, campaigns: [campaign, pin, { id: 'draft', status: 'draft' }],
    members: [...paid.members, { wallet: third, campaignId: 'pin' }, { wallet: '0x' + '44'.repeat(20), campaignId: 'pin' }],
    claims: [...paid.claims, { id: 'p1', campaignId: 'pin', wallet: third, status: 'paid', amountUnits: '3000000' }] };
  const rows = campaignHistoryRows(both, after);
  assert.deepEqual(rows.map(row => row.campaign.id), ['pin', 'pilot']);
  assert.equal(rows[0].phase, 'live');
  assert.equal(rows[1].phase, 'ended');
  assert.equal(rows[1].referred, 2);
  const totals = campaignHistoryTotals(rows);
  assert.deepEqual([...totals.paidByAsset].map(([id, value]) => [id, value.toString()]),
    [['usdc', '3000000'], ['eth', '200000000001000']]);
  assert.equal(totals.participants, 4);
  assert.deepEqual([totals.joined, totals.paid, totals.overall], [4, 2, 50]);
});

test('Admin campaign history renders owner-only visual cards with explanations tucked behind ⓘ', async () => {
  const { window } = new JSDOM('<section id="payroll-campaign-history"></section>');
  const root = window.document.getElementById('payroll-campaign-history');
  const identify = async wallet => ({ wallet, label: wallet === jolly ? 'jollylama.eth' : wallet, avatar: wallet === jolly ? 'https://img.test/a.png' : '' });
  const hidden = createCampaignHistory({ root, isAdmin: () => false, fetchState: async () => { throw new Error('should not load'); } });
  await hidden.load();
  assert.equal(root.hidden, true);
  const view = createCampaignHistory({ root, isAdmin: () => true, identify, now: () => after, fetchState: async () => state([claim('paid', 'paid')]) });
  await view.load();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(root.hidden, false);
  assert.match(root.querySelector('h4').textContent, /Campaign history/);
  assert.equal(root.querySelectorAll('.ph-tile').length, 4);
  const card = root.querySelector('.ph-card');
  assert.match(card.querySelector('.cp-head a').textContent, /<img src=x/, 'campaign titles stay text');
  assert.equal(card.querySelector('.cp-head img'), null);
  assert.ok([...card.querySelectorAll('.ph-name')].some(node => node.textContent === 'jollylama.eth'));
  assert.equal(card.querySelector('.cp-avatar img').src, 'https://img.test/a.png');
  assert.deepEqual([...card.querySelectorAll('.ph-step em')].map(node => node.textContent), ['', '50%', '100%', '100%']);
  assert.equal(card.querySelector('.ph-bar-paid').style.width, '33.33%');
  assert.ok(root.querySelectorAll('.ph-info').length >= 3);
  for (const box of root.querySelectorAll('.ph-info')) assert.equal(box.open, false, 'explanations start folded');
});
