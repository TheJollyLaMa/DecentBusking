import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { campaignPayoutClaims, claimProofs, createCampaignPayouts } from '../../js/campaign-payouts.mjs';
import { promotionPayrollSections } from '../../js/payroll-notice.mjs';

const jolly = '0x807061df657a7697c04045da7d16d941861caabc';
const vacuum = '0x405bb3cdf23833bb27bad6629b7cd4f01688235f';
const campaign = { id: 'pilot', title: 'Test Pilot Referral Campaign', template: 'musician-referral', status: 'published', asset: 'eth',
  version: 1, requiredVotes: 1, startsAt: '2026-11-28T09:20:00Z', endsAt: '2026-12-03T18:00:00Z', claimDeadline: '2099-12-06T04:59:00Z' };
const claim = (status, legStatus) => ({ id: 'c1', campaignId: 'pilot', wallet: jolly, subjectWallet: vacuum, status, termsVersion: 1,
  amountUnits: '200000000000000', createdAt: '2026-12-02T00:10:10Z', history: [],
  evidence: 'Automatic: the invited musician has a minted track and cast the required signed votes',
  qualification: { voteCount: 1, track: { tokenId: '193', mintStatus: 'minted', mintRecipient: vacuum, title: 'Fall In Love' } },
  legs: [{ id: 'referrer', kind: 'wallet', recipientRole: 'referrer', recipient: jolly, amountUnits: '100000000000000', status: legStatus },
    { id: 'musician', kind: 'wallet', recipientRole: 'musician', recipient: vacuum, amountUnits: '100000000000000', status: legStatus }] });
const pilot = (...claims) => ({ revision: 7, campaigns: [campaign], claims,
  inviters: [{ wallet: vacuum, referrer: jolly, at: '2026-12-02T00:07:20Z', source: 'discord' }] });

function mount(states, overrides = {}) {
  const { window } = new JSDOM('<section id="payroll-campaign-payouts"></section>');
  globalThis.window = { _wallet: { address: jolly } };
  const calls = [];
  let current = states.shift();
  const view = createCampaignPayouts({ root: window.document.getElementById('payroll-campaign-payouts'),
    fetchState: async () => current,
    sign: async input => { calls.push(['sign', input]); current = states.shift() || current; return current; },
    identify: async wallet => ({ label: wallet === vacuum ? 'withinthevacuum' : 'thejollylama.eth', avatar: '' }),
    storage: { getItem: () => null, setItem() {}, removeItem() {} }, ...overrides(calls) });
  return { view, doc: window.document, calls };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

test('Busking payroll excludes Canopy and unknown applications but retains legacy and explicitly tagged Busking claims', async () => {
  const campaigns = [campaign, { ...campaign, id: 'busking', application: 'decentbusking' },
    { ...campaign, id: 'canopy', application: 'decentcanopy', title: 'Hold the Canopy' },
    { ...campaign, id: 'other', application: 'another-app' }];
  const state = { campaigns, claims: campaigns.map((c, i) => ({ ...claim('approved', 'approved'), id: `c${i}`, campaignId: c.id })) };
  assert.deepEqual(campaignPayoutClaims(state).map(({ campaign }) => campaign.id), ['pilot', 'busking']);
  const { view, doc } = mount([state], () => ({}));
  await view.load();
  assert.equal(doc.querySelectorAll('[data-claim]').length, 2);
  assert.doesNotMatch(doc.body.textContent, /Hold the Canopy/);
});

test('mixed referral cards show each wallet currency and never format conversion slots as money', async () => {
  const mixed = { ...campaign, settlementVersion: 'mixed-asset-v2', asset: 'mixed', rewardUnits: '1', budgetUnits: '8',
    baseBudgetUnits: '8', maxAwards: 8, legAssets: { referrer: 'eth', musician: 'usdc', 'dbusk-top10': 'usdc', 'dbusk-playback': 'usdc' },
    legAmounts: { referrer: '2500000000000000', musician: '5000000', 'dbusk-top10': '5000000', 'dbusk-playback': '5000000' } };
  const conversion = { ...claim('approved', 'approved'), amountUnits: '1' };
  conversion.legs = conversion.legs.map(leg => ({ ...leg, amountUnits: mixed.legAmounts[leg.id], asset: mixed.legAssets[leg.id] }));
  const { view, doc } = mount([{ ...pilot(conversion), campaigns: [mixed] }], () => ({}));
  await view.load();
  assert.equal(doc.querySelector('.cp-total').textContent, 'Ξ0.0025 + $15');
  assert.equal(doc.querySelector('[data-leg="referrer"] .payroll-btn-primary').firstChild.textContent, 'Pay Ξ0.0025');
  assert.equal(doc.querySelector('[data-leg="musician"] .payroll-btn-primary').firstChild.textContent, 'Pay $5');
  assert.equal(doc.querySelector('[data-leg="musician"] .payroll-action-badge').hidden, false);
});

test('Canopy Supporter deliveries and escrow management never enter Busking payroll', async () => {
  const { createSupporterPayroll } = await import('../../js/supporter-payroll.mjs');
  const { NFT_ESCROW } = await import('../../js/nft-escrow.mjs');
  const token = { chainId: 8453, contract: '0x' + 'ab'.repeat(20), tokenId: '75', quantity: 1 };
  const state = { features: { nftEscrow: NFT_ESCROW.version }, campaigns: [
    { ...campaign, application: 'decentcanopy', template: 'pinner', supporterRewards: [token],
      supporterToken: { eligibleWallets: [jolly] } },
  ] };
  const { window } = new JSDOM('<section></section>');
  const root = window.document.querySelector('section');
  let reads = 0;
  const view = createSupporterPayroll({ root, fetchState: async () => state,
    readLot: async () => { reads++; return { held: 1n }; } });
  await view.load();
  assert.equal(reads, 0);
  assert.equal(root.querySelectorAll('.supporter-payroll-row').length, 0);
});

test('the pilot claim reads at a glance: who, which campaign, every proof checked, and where it is in review', async () => {
  const proofs = claimProofs(claim('submitted', 'pending'), campaign, pilot());
  assert.deepEqual(proofs.map(p => [p.id, p.ok]), [['inviter', true], ['song', true], ['votes', true], ['terms', true], ['deadline', true]]);
  assert.equal(proofs[1].text, 'Minted “Fall In Love” #193');
  const { view, doc } = mount([pilot(claim('submitted', 'pending'))], () => ({}));
  await view.load();
  await settle();
  const card = doc.querySelector('[data-claim="c1"]');
  assert.match(card.querySelector('h5').textContent, /Test Pilot Referral Campaign/);
  assert.deepEqual([...card.querySelectorAll('.cp-person strong')].map(n => n.textContent), ['thejollylama.eth', 'withinthevacuum']);
  assert.deepEqual([...card.querySelectorAll('.cp-person small')].map(n => n.textContent), ['…aabc', '…235f']);
  assert.equal(card.querySelectorAll('.cp-proofs li.is-ok').length, 5);
  assert.equal(card.querySelector('.cp-steps .is-now').textContent, '🔍 Review');
  assert.equal(card.querySelectorAll('.cp-leg .payroll-btn').length, 0, 'nothing is payable before approval');
  assert.match(card.querySelector('.cp-note').value, /^Checked: Inviter recorded .*Fall In Love.*Radio votes 1\/1/);
});

test('approve, then pay each leg on Base (recipient enabled first), and the card leaves the queue once paid', async () => {
  const paid = claim('paid', 'paid');
  const { view, doc, calls } = mount([pilot(claim('submitted', 'pending')), pilot(claim('approved', 'approved')), pilot(paid)], calls => ({
    confirmAction: () => true,
    enable: async ({ claim: subject }) => calls.push(['enable', subject.wallet, subject.status]),
    pay: async ({ leg, command }) => { calls.push(['pay', leg.id]); await command({ action: 'reconcile', claimId: 'c1', legId: leg.id, txHash: '0xabc' }); },
  }));
  await view.load();
  const approve = [...doc.querySelectorAll('.cp-review button')].find(b => b.firstChild.textContent === '✓ Approve');
  approve.click();
  await settle(); await settle();
  const { reason, ...review } = calls[0][1];
  assert.deepEqual(review, { revision: 7, action: 'review', claimId: 'c1', decision: 'approved',
    confirmNewAdvertiser: false, confirmRefundAndDisputeReview: false });
  assert.match(reason, /Fall In Love/);
  const payMusician = doc.querySelector('[data-leg="musician"] .payroll-btn-primary');
  assert.equal(payMusician.firstChild.textContent, 'Pay Ξ0.0001');
  payMusician.click();
  await settle(); await settle();
  assert.deepEqual(calls.slice(1, 3), [['enable', vacuum, 'approved'], ['pay', 'musician']]);
  assert.equal(doc.querySelectorAll('[data-claim]').length, 0);
  assert.equal(campaignPayoutClaims(pilot(paid)).length, 0);
  assert.equal(doc.querySelector('h4 .payroll-action-badge').hidden, true);
});

test('promotion reminders match their action sections and exclude other apps, paid work and claimant-waiting states', async () => {
  const routerAddress = '0x' + '1'.repeat(40);
  const token = { chainId: 8453, contract: '0x' + 'ab'.repeat(20), tokenId: '75', quantity: 1 };
  const c = { ...campaign, supporterRewards: [token], supporterToken: { eligibleWallets: [jolly], deliveries: [] },
    settlementVersion: 'eth-usdc-match-v1', maxAwards: 1 };
  const conversion = claim('approved', 'approved');
  conversion.legs.push({ id: 'dbusk-top10', kind: 'funding-needed', fund: 'dbusk-top10', status: 'approved',
    amountUnits: '10000', match: { usdcUnits: '10000', source: { status: 'paid' }, deposit: { status: 'owed' } } });
  const state = { routerAddress, campaigns: [c, { ...c, id: 'canopy', application: 'decentcanopy' }],
    claims: [conversion, { ...conversion, id: 'other', campaignId: 'canopy' }] };
  assert.deepEqual(promotionPayrollSections(state, { routerAddress }).map(s => s.count), [1, 1, 1]);
  const { createSupporterPayroll } = await import('../../js/supporter-payroll.mjs');
  const { createReferralMatchPayroll } = await import('../../js/referral-match-payroll.mjs');
  const dom = new JSDOM('<section id="supporter"></section><section id="match"></section>');
  globalThis.window = { _wallet: { address: jolly } };
  const options = { fetchState: async () => state, storage: { getItem: () => null } };
  const supporter = createSupporterPayroll({ ...options, root: dom.window.document.getElementById('supporter') });
  const match = createReferralMatchPayroll({ ...options, root: dom.window.document.getElementById('match') });
  await supporter.load(); await match.load();
  for (const id of ['supporter', 'match']) {
    assert.equal(dom.window.document.querySelector(`#${id} h4 .payroll-action-badge`).hidden, false);
    assert.equal(dom.window.document.querySelector(`#${id} .supporter-payroll-row .payroll-action-badge`).hidden, false);
  }
  c.supporterToken.eligibleWallets = [];
  conversion.status = 'paid'; conversion.legs.at(-1).status = 'paid';
  assert.deepEqual(promotionPayrollSections(state, { routerAddress }).map(s => s.count), [0, 0, 0]);
  await supporter.load(); await match.load();
  for (const id of ['supporter', 'match']) assert.equal(dom.window.document.querySelector(`#${id} h4 .payroll-action-badge`).hidden, true);
  dom.window.close();
  const waiting = { ...pilot(claim('needs-evidence', 'pending')), routerAddress };
  assert.equal(promotionPayrollSections(waiting, { routerAddress }).at(-1).count, 0);
  const { view, doc } = mount([waiting], () => ({}));
  await view.load();
  assert.ok([...doc.querySelectorAll('.payroll-action-badge')].every(badge => badge.hidden));
});
