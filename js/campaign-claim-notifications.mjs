// Purple trail to campaign claims that need the owner: left ankh → Admin DCal → campaign → Manage → Claims & payments.
import { isAdminWallet } from './admin-access.mjs';

export const CAMPAIGN_CLAIM_POLL_MS = 5 * 60 * 1000;
const LABEL = 'campaign claims need you · Admin DCal → campaign → Claims & payments';
const STEP = { submitted: 'Review this claim', approved: 'Pay this claim', 'payment-pending': 'Reconcile this payment' };

export function campaignClaimActions(state = {}) {
  const campaigns = new Set((state.campaigns || []).map(campaign => campaign.id));
  return (state.claims || []).filter(claim => STEP[claim.status] && campaigns.has(claim.campaignId))
    .map(claim => ({ claimId: claim.id, campaignId: claim.campaignId, label: STEP[claim.status] }));
}

const BADGE_STYLE = `
 .campaign-claim-anchor { position: relative; }
 .campaign-claim-badge { display: inline-flex; align-items: center; justify-content: center;
  min-width: 1rem; height: 1rem; padding: 0 .18rem; margin-left: .45rem; border-radius: 999px;
  background: #b07cff; color: #12051f; border: 1px solid #e3ccff; font: 700 .68rem/1 system-ui;
  vertical-align: middle; pointer-events: none; }
 .campaign-claim-badge[hidden] { display: none; }
 .campaign-claim-anchor > .campaign-claim-badge { position: absolute; top: -5px; left: -5px;
  margin: 0; z-index: 3; box-shadow: 0 0 8px #b07cff99; }
`;

export function renderCampaignClaimBadge(target, count, label = LABEL, anchor = false) {
  if (!target) return;
  if (anchor) target.classList.add('campaign-claim-anchor');
  let badge = target.querySelector(':scope > .campaign-claim-badge');
  if (!badge && !count) return;
  if (!badge) {
    badge = target.ownerDocument.createElement('span');
    badge.className = 'campaign-claim-badge';
    badge.setAttribute('role', 'status');
    target.append(badge);
  }
  const text = count ? `${count}` : '';
  if (badge.textContent !== text) badge.textContent = text;
  badge.hidden = !count;
  const title = `${count} ${label}`;
  if (badge.title !== title) {
    badge.title = title;
    badge.setAttribute('aria-label', title);
  }
}

/** Paints every step of the trail that is currently in the DOM, including open header shadow roots. */
export function renderCampaignClaimTrail(doc, actions, observe = () => {}) {
  const count = actions.length;
  const visit = root => {
    observe(root);
    const host = root === doc ? doc.head : root;
    if ((root === doc || root.querySelector('.ankh-left')) && !host.querySelector(':scope > [data-campaign-claim-style]')) {
      const style = doc.createElement('style');
      style.dataset.campaignClaimStyle = '1';
      style.textContent = BADGE_STYLE;
      host.append(style);
    }
    renderCampaignClaimBadge(root.querySelector('.ankh-left'), count, LABEL, true);
    renderCampaignClaimBadge(root.querySelector('[data-radio-programming-item]'), count);
    root.querySelectorAll('*').forEach(element => { if (element.shadowRoot) visit(element.shadowRoot); });
  };
  visit(doc);
  const forCampaign = id => actions.filter(action => action.campaignId === id).length;
  doc.querySelectorAll('.radio-calendar-campaign-bar[data-campaign-id]').forEach(bar =>
    renderCampaignClaimBadge(bar, forCampaign(bar.dataset.campaignId), 'claims need you · open, then ⚙ Manage'));
  doc.querySelectorAll('[data-manage-claims]').forEach(button =>
    renderCampaignClaimBadge(button, forCampaign(button.dataset.manageClaims), 'claims need you in Claims & payments'));
  doc.querySelectorAll('[data-promo-claims]').forEach(list => {
    const ids = [...list.querySelectorAll('[data-claim]')].map(card => card.dataset.claim);
    const heading = list.previousElementSibling?.matches('h3') ? list.previousElementSibling : null;
    renderCampaignClaimBadge(heading, actions.filter(action => ids.includes(action.claimId)).length, 'claims need you');
  });
  doc.querySelectorAll('[data-claim]').forEach(card => {
    const action = actions.find(item => item.claimId === card.dataset.claim);
    renderCampaignClaimBadge(card.querySelector(':scope > h4'), action ? 1 : 0, action?.label || 'claim');
  });
}

function startNotifications() {
  let actions = [];
  let generation = 0;
  let timer;
  let queued = false;
  const observed = new WeakSet();
  const observe = root => {
    if (observed.has(root)) return;
    observed.add(root);
    new MutationObserver(records => {
      if (records.some(record => [...record.addedNodes].some(node => node.nodeType === 1 &&
          !node.matches('.campaign-claim-badge, [data-campaign-claim-style]')))) scheduleUpdate();
    }).observe(root, { childList: true, subtree: true });
  };
  const update = () => {
    queued = false;
    renderCampaignClaimTrail(document, actions, observe);
  };
  function scheduleUpdate() {
    if (queued) return;
    queued = true;
    queueMicrotask(update);
  }
  async function refresh() {
    const wallet = window._wallet?.address;
    const service = String(window.DecentConfig?.ipfsUploadServiceUrl || '').replace(/\/$/, '');
    if (!wallet || !isAdminWallet(wallet) || !service) return;
    const revision = generation;
    try {
      const response = await fetch(`${service}/api/promotions`, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
      const state = await response.json();
      if (!response.ok || !Array.isArray(state.claims)) throw new Error(state.error || 'Campaign claims unavailable');
      if (revision !== generation || wallet.toLowerCase() !== window._wallet?.address?.toLowerCase()) return;
      actions = campaignClaimActions(state);
      scheduleUpdate();
    } catch (error) {
      if (revision === generation) console.warn('[campaign-claim-notifications]', error.message);
    }
  }
  function reset() {
    generation++;
    clearInterval(timer);
    actions = [];
    scheduleUpdate();
    if (window._wallet?.address && isAdminWallet(window._wallet.address)) {
      void refresh();
      timer = setInterval(refresh, CAMPAIGN_CLAIM_POLL_MS);
    }
  }
  document.addEventListener('wallet-connected', reset);
  document.addEventListener('wallet-disconnected', reset);
  document.addEventListener('promotions-changed', () => { void refresh(); });
  reset();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startNotifications, { once: true });
  else startNotifications();
}
