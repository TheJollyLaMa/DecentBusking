import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { referralJourney, renderReferralJourney } from '../../js/referral-journey.mjs';
import { campaignClaimActions, renderCampaignClaimTrail } from '../../js/campaign-claim-notifications.mjs';

const jolly = '0x807061df657a7697c04045da7d16d941861caabc';
const vacuum = '0x405bb3cdf23833bb27bad6629b7cd4f01688235f';
const fresh = '0x' + '12'.repeat(20);
const now = Date.parse('2026-12-02T08:00:00Z');
const campaign = { id: 'pilot', title: 'Pilot Referral', template: 'musician-referral', status: 'published', asset: 'eth',
  requiredVotes: 1, startsAt: '2026-11-28T09:20:00Z', endsAt: '2026-12-03T18:00:00Z', claimDeadline: '2026-12-06T04:59:00Z' };
const claim = (status, legStatus = 'pending', txHash = '') => ({ id: 'c1', campaignId: 'pilot', wallet: jolly, subjectWallet: vacuum, status,
  legs: [{ id: 'referrer', kind: 'wallet', recipient: jolly, amountUnits: '100000000000000', status: legStatus },
    { id: 'musician', kind: 'wallet', recipient: vacuum, amountUnits: '100000000000000', status: legStatus, txHash }] });
const pilot = extra => ({ campaigns: [campaign], inviters: [{ wallet: vacuum, referrer: jolly }],
  members: [{ wallet: vacuum, campaignId: 'pilot', referrer: jolly }],
  participantProfiles: [{ wallet: vacuum, campaignId: 'pilot', requiredVotes: 1,
    referred: [{ wallet: vacuum, self: true, referrer: jolly, voteProgress: 1, trackState: 'minted' }] }],
  claims: [], ...extra });
const statuses = journey => Object.fromEntries(journey.steps.map(step => [step.id, step.status]));

test('a newly invited musician sees their next move before joining, and nothing without an inviter', () => {
  const state = { campaigns: [campaign], inviters: [{ wallet: fresh, referrer: jolly }], members: [], participantProfiles: [], claims: [] };
  const journey = referralJourney(state, fresh.toUpperCase().replace('0X', '0x'), { now });
  assert.equal(journey.inviter, jolly);
  assert.deepEqual(statuses(journey), { inviter: 'done', song: 'current', votes: 'current', claim: 'waiting', review: 'waiting', paid: 'waiting' });
  assert.equal(journey.steps.find(step => step.next).id, 'song');
  assert.match(journey.steps[2].detail, /first signed/);
  assert.equal(journey.steps[2].label, 'Radio votes 0/1');
  assert.equal(referralJourney({ ...state, inviters: [] }, fresh, { now }), null);
  assert.equal(referralJourney({ ...state, inviters: [] }, fresh, { now, referrer: jolly }).inviter, jolly, 'just-signed inviter counts before the state refreshes');
  assert.deepEqual(referralJourney({ ...state, campaigns: [] }, fresh, { now }).steps, []);
});

test('the pilot musician sees a filed claim waiting on admin review, then payment with a Base receipt', () => {
  const filed = referralJourney(pilot({ claims: [claim('submitted')] }), vacuum, { now });
  assert.deepEqual(statuses(filed), { inviter: 'done', song: 'done', votes: 'done', claim: 'done', review: 'waiting', paid: 'waiting' });
  assert.equal(filed.steps.find(step => step.next).id, 'review');
  assert.match(filed.steps[4].detail, /Nothing more to do/);
  assert.match(filed.steps[5].label, /Paid on Base · Ξ0\.0001/);
  assert.equal(filed.steps[0].label, 'Inviter saved');
  assert.equal(filed.steps[4].label, 'Admin review');
  const approved = referralJourney(pilot({ claims: [claim('approved', 'approved')] }), vacuum, { now });
  assert.equal(statuses(approved).review, 'done');
  assert.equal(approved.steps[4].label, 'Claim approved');
  assert.equal(approved.steps.find(step => step.next).id, 'paid');
  assert.equal(statuses(referralJourney(pilot({ claims: [claim('needs-evidence')] }), vacuum, { now })).review, 'current');
  const rejected = referralJourney(pilot({ claims: [claim('rejected')] }), vacuum, { now });
  assert.equal(statuses(rejected).review, 'blocked');
  assert.equal(statuses(rejected).paid, 'blocked');
  const paid = referralJourney(pilot({ claims: [claim('paid', 'paid', '0xabc')] }), vacuum, { now });
  assert.ok(paid.steps.every(step => step.status === 'done'));
  assert.equal(paid.steps.find(step => step.next), undefined);
  const { window } = new JSDOM('');
  const list = renderReferralJourney(paid, { doc: window.document });
  assert.equal(list.querySelectorAll('li.is-done').length, 6);
  assert.equal(list.querySelector('[data-step="paid"] a').href, 'https://basescan.org/tx/0xabc');
});

test('after the offer closes the checklist stays until the claim deadline or an unpaid reward settles', () => {
  const later = Date.parse('2026-12-10T00:00:00Z');
  assert.equal(referralJourney(pilot({ claims: [claim('approved', 'approved')] }), vacuum, { now: later }).campaign.id, 'pilot');
  assert.equal(referralJourney(pilot({ claims: [claim('paid', 'paid')] }), vacuum, { now: later }).campaign, null);
  assert.equal(referralJourney(pilot({ claims: [claim('rejected')] }), vacuum, { now: later }).campaign, null);
  assert.equal(referralJourney(pilot({ claims: [claim('paid', 'paid')] }), vacuum, { now: Date.parse('2026-12-04T00:00:00Z') }).campaign.id, 'pilot');
});

test('For you shows the live checklist on the musician’s campaign card and as a standalone card', async t => {
  const { window } = new JSDOM('<body></body>');
  const previous = { document: globalThis.document, CustomEvent: globalThis.CustomEvent };
  t.after(() => Object.assign(globalThis, previous));
  Object.assign(globalThis, { document: window.document, CustomEvent: window.CustomEvent });
  const { renderReferralInviteCard, renderReferralJourneyCard } = await import('../../js/profile-inbox.mjs');
  const state = pilot({ claims: [claim('submitted')] });
  const stats = { ...state.participantProfiles[0], ...campaign, campaignId: 'pilot', legAmounts: {}, status: 'published' };
  const card = renderReferralInviteCard(stats, { wallet: vacuum, doc: window.document, now, site: 'https://site.example/',
    journey: referralJourney(state, vacuum, { now, campaignId: 'pilot' }) });
  assert.equal(card.querySelector('.inbox-journey'), null);
  assert.equal(card.querySelector('.referral-journey li.is-next').dataset.step, 'review');
  const standalone = renderReferralJourneyCard(referralJourney(state, vacuum, { now }), { doc: window.document });
  assert.equal(standalone.querySelector('.inbox-referral-title').textContent, 'Pilot Referral');
  assert.equal(standalone.querySelectorAll('.referral-journey li').length, 6);
  const tours = [];
  window.document.addEventListener('dbusk:tutorial:start', event => tours.push(event.detail.card));
  standalone.querySelector('.inbox-guide').click();
  assert.deepEqual(tours, ['referrals']);
});

test('after “That’s them” the musician gets a what-happens-next dialog with the tour one tap away', async t => {
  const { window } = new JSDOM('<body></body>', { url: 'https://site.example/?inviter=1&ref=thejollylama.eth' });
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  window.HTMLDialogElement.prototype.close = function () { this.open = false; };
  const previous = { window: globalThis.window, document: globalThis.document, CustomEvent: globalThis.CustomEvent, fetch: globalThis.fetch, location: globalThis.location };
  t.after(() => Object.assign(globalThis, previous));
  window._wallet = { address: vacuum };
  window.DecentConfig = { ipfsUploadServiceUrl: 'https://worker.example' };
  Object.assign(globalThis, { window, CustomEvent: window.CustomEvent, location: window.location,
    fetch: async url => {
      const path = String(url);
      if (path.endsWith('contributor-accounts.json')) return { ok: true, json: async () => ({}) };
      if (path.endsWith('/api/promotions')) return { ok: true, json: async () => pilot({ claims: [claim('submitted')], campaigns: [{ ...campaign, endsAt: '2099-01-01' }] }) };
      if (path.includes('/api/ens/')) return { ok: true, json: async () => ({ results: { [jolly]: 'thejollylama.eth' }, texts: {} }) };
      return { ok: false, json: async () => ({}) };
    } });
  const { openReferralNextSteps } = await import('../../js/inviter-prompt.mjs');
  const tours = [];
  window.document.addEventListener('dbusk:tutorial:start', event => tours.push(event.detail.card));
  const opening = openReferralNextSteps({ doc: window.document, referrer: jolly, welcomed: true });
  const dialog = window.document.querySelector('dialog.referral-next-steps');
  assert.equal(dialog.open, true);
  assert.match(dialog.querySelector('h2').textContent, /what happens next/);
  await opening;
  assert.equal(dialog.querySelector('.referral-next-steps-campaign').textContent, 'Pilot Referral');
  assert.equal(dialog.querySelector('li.is-next').dataset.step, 'review');
  dialog.querySelector('.referral-next-steps-tour').click();
  assert.equal(window.document.querySelector('dialog.referral-next-steps'), null);
  assert.deepEqual(tours, ['referrals']);
});

test('Canopy claims never light the Busking left-ankh Payroll trail', () => {
  assert.deepEqual(campaignClaimActions({ campaigns: [{ id: 'canopy', application: 'decentcanopy' }],
    claims: [{ id: 'c1', campaignId: 'canopy', status: 'submitted' }, { id: 'c2', campaignId: 'canopy', status: 'approved' }] }), []);
  assert.equal(campaignClaimActions({ campaigns: [{ id: 'busking', application: 'decentbusking' }],
    claims: [{ id: 'c1', campaignId: 'busking', status: 'approved' }] }).length, 1);
});

test('claims needing the owner light a purple trail from the left ankh through Payroll to each claim card, and clear when handled', () => {
  const { window } = new JSDOM(`<body><app-title></app-title>
    <button data-manage-claims="pilot">💸 Payouts</button>
    <section id="payroll-campaign-payouts"><div><h4>🎟 Campaign payouts</h4></div>
      <article data-claim="c1"><h5>Pilot</h5></article><article data-claim="c2"><h5>Pilot</h5></article>
      <article data-claim="c3"><h5>Pilot</h5></article></section></body>`);
  const doc = window.document;
  const header = doc.querySelector('app-title').attachShadow({ mode: 'open' });
  header.innerHTML = '<div class="ankh-left"><ul><li data-admin-item>Admin</li><li data-radio-programming-item>Admin DCal</li><li data-payroll-item>Payroll</li></ul></div>';
  const state = { campaigns: [{ id: 'pilot' }, { id: 'pins' }], claims: [
    { id: 'c1', campaignId: 'pilot', status: 'submitted' }, { id: 'c2', campaignId: 'pilot', status: 'approved' },
    { id: 'c3', campaignId: 'pilot', status: 'paid' }, { id: 'c4', campaignId: 'pins', status: 'payment-pending' },
    { id: 'c5', campaignId: 'pins', status: 'needs-evidence' }, { id: 'c6', campaignId: 'gone', status: 'submitted' }] };
  const actions = campaignClaimActions(state);
  assert.deepEqual(actions.map(action => action.label), ['Review this claim', 'Pay this claim', 'Reconcile this payment']);
  renderCampaignClaimTrail(doc, actions);
  const badge = target => target.querySelector(':scope > .campaign-claim-badge');
  assert.equal(badge(header.querySelector('.ankh-left')).textContent, '3');
  assert.match(badge(header.querySelector('.ankh-left')).title, /Payroll → Campaign payouts/);
  assert.equal(badge(header.querySelector('[data-payroll-item]')).textContent, '3');
  assert.equal(badge(header.querySelector('[data-radio-programming-item]')), null, 'claims are no longer handled in the calendar');
  assert.equal(badge(header.querySelector('[data-admin-item]')), null, 'Admin Nft Mint keeps its own trails');
  assert.ok(header.querySelector('[data-campaign-claim-style]'));
  assert.equal(badge(doc.querySelector('#payroll-campaign-payouts h4')).textContent, '3');
  assert.equal(badge(doc.querySelector('[data-manage-claims]')).textContent, '2');
  assert.equal(badge(doc.querySelector('[data-claim="c1"] h5')).title, '1 Review this claim');
  assert.equal(badge(doc.querySelector('[data-claim="c2"] h5')).title, '1 Pay this claim');
  assert.equal(badge(doc.querySelector('[data-claim="c3"] h5')), null);
  renderCampaignClaimTrail(doc, actions);
  assert.equal(header.querySelectorAll('.campaign-claim-badge').length, 2, 'rerendering does not duplicate badges');
  assert.equal(header.querySelectorAll('[data-campaign-claim-style]').length, 1, 'rerendering does not duplicate shadow styles');
  renderCampaignClaimTrail(doc, []);
  assert.ok([...doc.querySelectorAll('.campaign-claim-badge'), ...header.querySelectorAll('.campaign-claim-badge')].every(node => node.hidden));
});
