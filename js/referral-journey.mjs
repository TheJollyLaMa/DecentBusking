// The invited musician's referral checklist, built only from the public /api/promotions state.
import { referralLegAsset, formatAssetUnits, promotionRecordWallet } from './promotions.mjs?v=20261211-ens-name-gift';

const lower = value => String(value || '').toLowerCase();
const isWallet = value => /^0x[0-9a-f]{40}$/.test(lower(value));
const DONE_REVIEW = ['approved', 'payment-pending', 'paid'];

function pickCampaign(state, me, campaignId, now) {
  const referral = (state.campaigns || []).filter(c => c.template === 'musician-referral');
  if (campaignId) return referral.find(c => c.id === campaignId) || null;
  const joined = (state.members || []).filter(m => m.wallet === me && m.referrer)
    .map(m => referral.find(c => c.id === m.campaignId))
    .filter(c => c && (now < Date.parse(c.claimDeadline || c.endsAt) ||
      (state.claims || []).some(claim => claim.campaignId === c.id && claim.subjectWallet === me &&
        !['paid', 'rejected'].includes(claim.status))));
  if (joined.length) return joined.at(-1);
  return referral.find(c => c.status === 'published' && Date.parse(c.startsAt) <= now && now < Date.parse(c.endsAt)) || null;
}

/**
 * Returns `{ campaign, inviter, steps }` for an invited musician, or null without an inviter.
 * Step status: done · current (their move) · waiting (someone else's move) · blocked.
 */
export function referralJourney(state = {}, wallet, { campaignId = '', referrer = '', now = Date.now() } = {}) {
  const me = promotionRecordWallet(state, wallet);
  if (!isWallet(me)) return null;
  const inviter = (state.inviters || []).find(item => item.wallet === me)?.referrer ||
    (state.members || []).find(m => m.wallet === me && m.referrer)?.referrer || (isWallet(referrer) ? lower(referrer) : '');
  if (!inviter) return null;
  const campaign = pickCampaign(state, me, campaignId, now);
  if (!campaign) return { campaign: null, inviter, steps: [] };
  const asset = referralLegAsset(campaign, 'musician');
  const money = units => formatAssetUnits(units || 0, asset);
  const enrolled = (state.members || []).some(m => m.campaignId === campaign.id && m.wallet === me);
  const profile = (state.participantProfiles || []).find(p => p.campaignId === campaign.id && (p.recordWallet || p.wallet) === me);
  const self = profile?.referred?.find(item => item.self);
  const required = profile?.requiredVotes ?? campaign.requiredVotes ?? 10;
  const claim = (state.claims || []).find(c => c.campaignId === campaign.id && c.subjectWallet === me && c.status !== 'rejected') ||
    (state.claims || []).find(c => c.campaignId === campaign.id && c.subjectWallet === me);
  const leg = claim?.legs?.find(item => item.recipient === me);
  const votes = claim ? required : Math.min(required, self?.voteProgress || 0);
  const minted = !!claim || self?.trackState === 'minted';
  const approved = DONE_REVIEW.includes(claim?.status);
  const steps = [
    { id: 'inviter', icon: '🛸', status: 'done', label: 'Inviter saved' },
    { id: 'song', icon: '🎵', status: minted ? 'done' : 'current',
      label: minted ? 'Song minted' : 'Bring a minted song on this wallet',
      detail: minted ? '' : enrolled ? 'Submit it in the 💼 briefcase; it counts once approved and minted.'
        : 'Already minted? It is checked at your first vote. If not, submit in the 💼 briefcase.' },
    { id: 'votes', icon: '🗳', status: votes >= required ? 'done' : 'current', label: `Radio votes ${votes}/${required}`,
      detail: votes >= required ? '' : enrolled ? 'Tune in and tap 👍 or 👎 with this wallet. Either direction counts.'
        : 'Your first signed 👍 or 👎 on the radio joins you to the campaign.' },
    { id: 'claim', icon: '🧾', status: claim ? 'done' : 'waiting',
      label: claim ? 'Claim filed for you' : 'Claim files automatically',
      detail: claim ? '' : 'Nothing to fill in: it files once your song and votes are in.' },
    { id: 'review', icon: '🔍', label: approved ? 'Claim approved' : claim?.status === 'rejected' ? 'Claim not approved' : 'Admin review',
      status: !claim ? 'waiting' : approved ? 'done' : claim.status === 'rejected' ? 'blocked'
        : claim.status === 'needs-evidence' ? 'current' : 'waiting',
      detail: !claim ? '' : claim.status === 'submitted' ? 'Waiting on the admin. Nothing more to do.'
        : claim.status === 'needs-evidence' ? 'More evidence was requested. Ask DBusker what is missing.'
        : claim.status === 'rejected' ? 'Not approved. Ask DBusker why.' : '' },
    { id: 'paid', icon: '💸', label: `Paid on Base${leg ? ` · ${money(leg.amountUnits)}` : ''}`,
      status: leg?.status === 'paid' ? 'done' : claim?.status === 'rejected' ? 'blocked' : 'waiting',
      detail: leg?.status === 'payment-pending' ? 'Payment is being sent on Base.' : '',
      receipt: leg?.status === 'paid' && leg.txHash ? `https://basescan.org/tx/${leg.txHash}` : '' },
  ];
  const current = steps.find(step => step.status !== 'done');
  if (current) current.next = true;
  return { campaign, inviter, steps };
}

export function renderReferralJourney(journey, { doc = document } = {}) {
  const list = doc.createElement('ol');
  list.className = 'referral-journey';
  list.setAttribute('aria-label', 'Your referral steps');
  for (const step of journey?.steps || []) {
    const item = doc.createElement('li');
    item.className = `is-${step.status}${step.next ? ' is-next' : ''}`;
    item.dataset.step = step.id;
    const icon = doc.createElement('span');
    icon.className = 'referral-journey-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = step.status === 'done' ? '✅' : step.status === 'blocked' ? '⛔' : step.icon;
    const text = doc.createElement('span');
    text.className = 'referral-journey-text';
    const label = doc.createElement('strong');
    label.textContent = step.label;
    text.append(label);
    if (step.receipt) {
      const link = doc.createElement('a');
      link.href = step.receipt;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = 'receipt';
      text.append(' · ', link);
    }
    if (step.detail) {
      const detail = doc.createElement('small');
      detail.textContent = step.detail;
      text.append(detail);
    }
    const state = { done: 'done', current: 'your next step', waiting: 'waiting', blocked: 'stopped' }[step.status];
    item.setAttribute('aria-label', `${step.label}: ${state}`);
    item.append(icon, text);
    list.append(item);
  }
  return list;
}
