// Participant campaign lifecycle: what stays in For You, and the permanent 🏅 Campaign history on Profile.
// Built only from the public /api/promotions state.
import { campaignAsset, formatAssetUnits, CAMPAIGN_GIFT_ICONS, isMixedAssetReferral, referralLegAsset, participantMoneyText } from './promotions.mjs?v=20261211-ens-name-gift';
import { ensGiftInstructions } from './ens-name-gift.mjs?v=20261211-ens-name-gift';

export const CELEBRATE_MS = 7 * 86400000;
const OPEN = ['submitted', 'needs-evidence', 'approved', 'payment-pending'];
const GIFT_OPEN = ['approved', 'payment-pending'];
const lower = value => String(value || '').toLowerCase();
const units = value => { try { return BigInt(value || 0); } catch { return 0n; } };
const time = value => { const at = Date.parse(value || ''); return Number.isFinite(at) ? at : 0; };
const txLink = hash => /^0x[0-9a-f]{64}$/i.test(hash || '') ? `https://basescan.org/tx/${hash}` : '';

function campaignFor(state, stats) {
  return (state?.campaigns || []).find(campaign => campaign.id === stats.campaignId) || {};
}

function myClaims(state, stats, me) {
  return (state?.claims || []).filter(claim => claim.campaignId === stats.campaignId && (lower(claim.wallet) === me ||
    lower(claim.subjectWallet) === me || claim.legs?.some(leg => lower(leg.recipient) === me)));
}

/** Every settled payout or delivery for this wallet in one campaign, newest last. */
export function campaignReceipts(state, stats, wallet) {
  const me = lower(stats.recordWallet || wallet);
  const campaign = campaignFor(state, stats);
  const receipts = [];
  const claims = myClaims(state, stats, me);
  for (const claim of claims) {
    const legs = (claim.legs || []).filter(leg => leg.kind !== 'funding-needed' && lower(leg.recipient) === me);
    for (const leg of legs.filter(item => item.status === 'paid')) {
      receipts.push({ kind: 'payout', role: leg.recipientRole || '', asset: referralLegAsset(campaign, leg.id).id,
        units: String(leg.amountUnits || 0), txHash: leg.txHash || '', at: time(leg.paidAt) });
    }
    if (!claim.legs?.length && lower(claim.wallet) === me && claim.status === 'paid') {
      receipts.push({ kind: 'payout', role: '', units: String(claim.amountUnits || 0), txHash: claim.txHash || '', at: time(claim.paidAt) });
    }
    for (const award of (campaign.bonusAwards || []).filter(item => item.claimId === claim.id && item.status === 'paid')) {
      receipts.push({ kind: 'bonus', asset: award.asset, units: String(award.amountUnits || 0), txHash: award.txHash || '', at: time(award.paidAt) });
    }
  }
  for (const award of stats.giftAwards || []) {
    if (award.status === 'paid') {
      receipts.push({ kind: 'gift', trigger: award.trigger, units: String(award.amountUnits || 0), txHash: award.txHash || '', at: time(award.paidAt) });
    }
    if (award.ensName?.status === 'delivered') {
      receipts.push({ kind: 'ens', name: award.ensName.name || '', txHash: award.ensName.registerTxHash || '', at: time(award.ensName.deliveredAt) });
    }
  }
  for (const delivery of campaign.supporterToken?.deliveries || []) {
    if (lower(delivery.wallet) === me && delivery.status === 'delivered') {
      receipts.push({ kind: 'supporter', txHash: delivery.txHash || '', at: time(delivery.deliveredAt) });
    }
  }
  return receipts.sort((a, b) => a.at - b.at);
}

/** True while money, a gift, an ENS name, a Supporter token or an imminent claim is still owed to this wallet. */
export function campaignUnsettled(state, stats, wallet, now = Date.now()) {
  const me = lower(stats.recordWallet || wallet);
  const deadline = time(stats.claimDeadline || stats.endsAt);
  if (myClaims(state, stats, me).some(claim => OPEN.includes(claim.status) && (claim.legs?.length
    ? claim.legs.some(leg => lower(leg.recipient) === me && leg.kind !== 'funding-needed' && leg.status !== 'paid')
    : lower(claim.wallet) === me))) return true;
  if (stats.template === 'pinner') {
    return OPEN.includes(stats.claimStatus) || (stats.eligible === true && stats.claimStatus === 'not-submitted' && now < deadline) ||
      (stats.nftGifts || []).some(token => ['owed', 'transfer-pending'].includes(token.status)) ||
      (stats.extraRewards || []).some(reward => GIFT_OPEN.includes(reward.status));
  }
  if (isMixedAssetReferral(stats) ? Object.values(stats.assetUnits || {}).some(t => units(t.pendingUnits) + units(t.approvedUnits) > 0n)
    : units(stats.pendingUnits) + units(stats.approvedUnits) > 0n) return true;
  if ((stats.giftAwards || []).some(award => GIFT_OPEN.includes(award.status) ||
    (award.ensName && award.ensName.status !== 'delivered'))) return true;
  if (stats.supporterToken?.eligible && stats.supporterToken.delivery !== 'delivered') return true;
  // A referred musician who finished before the close is about to have a claim filed automatically.
  const required = stats.requiredVotes ?? 10;
  const claimed = new Set((state?.claims || []).filter(claim => claim.campaignId === stats.campaignId)
    .map(claim => lower(claim.subjectWallet || claim.wallet)));
  return now < deadline && (stats.referred || []).some(person => !person.radar && person.trackState === 'minted' &&
    person.voteProgress >= required && (lower(person.referrer) === me || person.self) && !claimed.has(lower(person.wallet)));
}

/** Latest settlement moment; falls back to the claim deadline when no timestamp was recorded. */
export function campaignSettledAt(state, stats, wallet) {
  const latest = Math.max(0, ...campaignReceipts(state, stats, wallet).map(receipt => receipt.at));
  return latest || time(stats.claimDeadline || stats.endsAt);
}

function inOfferWindow(stats, now) {
  return stats.status === 'published' && time(stats.startsAt) <= now && now < time(stats.endsAt) &&
    (stats.registered === true || stats.invited === true);
}

/**
 * Where one participant profile belongs in For You:
 * 'active' during the offer, 'unsettled' while anything is owed, 'celebrate' for 7 days after the last payout, else ''.
 */
export function forYouStage(state, stats, wallet, now = Date.now()) {
  if (!wallet || lower(stats?.wallet) !== lower(wallet)) return '';
  if (inOfferWindow(stats, now)) return 'active';
  if (campaignUnsettled(state, stats, wallet, now)) return 'unsettled';
  if (campaignReceipts(state, stats, wallet).length && now < campaignSettledAt(state, stats, wallet) + CELEBRATE_MS) return 'celebrate';
  return '';
}

function roles(stats, me) {
  if (stats.template === 'pinner') return [{ icon: '📌', label: 'Pinner' }];
  const list = [];
  if (stats.curated || stats.invited || (stats.attributedMusicians || []).length) list.push({ icon: '🛸', label: 'Inviter' });
  if ((stats.referred || []).some(person => person.self && lower(person.wallet) === me)) list.push({ icon: '🎵', label: 'Musician' });
  return list.length ? list : [{ icon: '🤝', label: 'Participant' }];
}

/** Every campaign this wallet took part in, newest first, with final stats for the 🏅 history row. */
export function campaignHistory(state, wallet, now = Date.now()) {
  const me = lower(wallet);
  if (!me) return [];
  return (state?.participantProfiles || []).filter(stats => lower(stats.wallet) === me && stats.status !== 'draft' &&
    time(stats.startsAt) <= now).map(stats => {
    const receipts = campaignReceipts(state, stats, me);
    const record = stats.recordWallet || me;
    const self = (stats.referred || []).find(person => person.self && lower(person.wallet) === record);
    const referred = (stats.referred || []).filter(person => !person.self && !person.radar && lower(person.referrer) === record);
    return {
      stats, receipts, roles: roles(stats, record), live: inOfferWindow(stats, now),
      unsettled: campaignUnsettled(state, stats, me, now),
      paidUnits: String(stats.paidUnits || 0),
      owedUnits: (units(stats.pendingUnits) + units(stats.approvedUnits)).toString(),
      referred: referred.length,
      qualified: referred.filter(person => person.trackState === 'minted' && person.voteProgress >= (stats.requiredVotes ?? 10)).length,
      song: self ? self.trackState === 'minted' : null,
      votes: self ? `${self.voteProgress}/${stats.requiredVotes ?? 10}` : '',
      days: stats.template === 'pinner' ? `${Math.min(stats.completedDays || 0, stats.qualifyingDays || 0)}/${stats.qualifyingDays || 0}` : '',
      gifts: (stats.giftAwards || []).filter(award => award.status !== 'rejected'),
      supporter: stats.supporterToken?.eligible ? stats.supporterToken.delivery : '',
    };
  }).filter(entry => entry.stats.registered || entry.receipts.length || entry.referred || entry.unsettled)
    .sort((a, b) => time(b.stats.endsAt) - time(a.stats.endsAt));
}

const day = value => value ? new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';

/** Compact medallion row; each medallion opens its final stats below. DOM-only, no HTML strings. */
export function renderCampaignHistory(entries, { doc = document, own = false } = {}) {
  const el = (tag, className = '', text) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const link = (href, text) => {
    const a = el('a', '', text);
    a.href = href; a.target = '_blank'; a.rel = 'noopener';
    return a;
  };
  const section = el('section', 'campaign-history');
  section.setAttribute('aria-label', 'Campaign history');
  section.hidden = !entries.length;
  if (!entries.length) return section;
  const head = el('header', 'campaign-history-head');
  head.append(el('span', 'campaign-history-title', '🏅 Campaign history'), el('span', 'profile-inbox-count has-items', String(entries.length)));
  const row = el('div', 'campaign-history-medals');
  row.setAttribute('role', 'tablist');
  const panel = el('div', 'campaign-history-panel');
  panel.hidden = true;
  const medals = [];
  const open = (entry, medal) => {
    const again = medal.getAttribute('aria-selected') === 'true';
    medals.forEach(item => item.setAttribute('aria-selected', 'false'));
    panel.hidden = again;
    if (again) return;
    medal.setAttribute('aria-selected', 'true');
    panel.replaceChildren(detail(entry));
  };
  for (const entry of entries) {
    const paid = units(entry.paidUnits) > 0n || entry.receipts.length > 0;
    const medal = el('button', `campaign-medal${paid ? ' is-paid' : ''}${entry.live ? ' is-live' : ''}${entry.unsettled ? ' is-owed' : ''}`);
    medal.type = 'button';
    medal.setAttribute('role', 'tab');
    medal.setAttribute('aria-selected', 'false');
    medal.dataset.campaignId = entry.stats.campaignId;
    medal.title = `${entry.stats.title || 'Campaign'} · ${day(entry.stats.startsAt)}–${day(entry.stats.endsAt)}`;
    medal.append(el('span', 'campaign-medal-face', entry.roles.map(role => role.icon).join('')),
      el('span', 'campaign-medal-mark', entry.live ? '⏳' : entry.unsettled ? '🎁' : paid ? '✅' : '·'));
    medal.addEventListener('click', () => open(entry, medal));
    medals.push(medal);
    row.append(medal);
  }
  function detail(entry) {
    const { stats } = entry;
    const money = value => formatAssetUnits(value || 0, campaignAsset(stats));
    const box = el('article', 'campaign-history-card');
    const title = el('a', 'campaign-history-name', stats.title || 'Campaign');
    title.href = `?promotion=${encodeURIComponent(stats.campaignId)}`;
    box.append(title, el('small', 'campaign-history-dates',
      `${entry.roles.map(role => `${role.icon} ${role.label}`).join(' · ')} · ${day(stats.startsAt)} – ${day(stats.endsAt)}`));
    const facts = el('div', 'inbox-facts');
    if (stats.template === 'pinner') {
      facts.append(el('span', '', `📌 ${entry.days} days`));
      if (stats.rank) facts.append(el('span', '', `🏅 rank ${stats.rank}`));
    } else {
      if (entry.referred) facts.append(el('span', '', `👽 ${entry.referred} referred · ${entry.qualified} qualified`));
      if (entry.song !== null) facts.append(el('span', '', `🎵 ${entry.song ? '✅' : '—'}`), el('span', '', `🗳 ${entry.votes}`));
    }
    facts.append(el('span', entry.receipts.length ? 'is-glow' : '', `💸 ${participantMoneyText(stats, 'paidUnits')} paid`));
    if (isMixedAssetReferral(stats) ? Object.values(stats.assetUnits || {}).some(t => units(t.pendingUnits) + units(t.approvedUnits) > 0n)
      : units(entry.owedUnits) > 0n) facts.append(el('span', '', `⏳ ${participantMoneyText(stats, ['pendingUnits', 'approvedUnits'])} owed`));
    for (const award of entry.gifts) {
      const done = award.status === 'paid' || award.status === 'supporter-only';
      facts.append(el('span', done ? 'is-glow' : '', `${CAMPAIGN_GIFT_ICONS[award.trigger] || '🎁'} ${units(award.amountUnits) > 0n ? money(award.amountUnits) : 'gift'}${done ? ' ✅' : ' 🎁'}`));
    }
    if (entry.supporter) facts.append(el('span', entry.supporter === 'delivered' ? 'is-glow' : '', `🎖 Supporter ${entry.supporter === 'delivered' ? '✅' : '🎁'}`));
    box.append(facts);
    const proofs = entry.receipts.filter(receipt => txLink(receipt.txHash));
    if (proofs.length) {
      const list = el('div', 'campaign-history-receipts');
      for (const receipt of proofs) {
        const label = receipt.kind === 'payout' ? `💸 ${formatAssetUnits(receipt.units, campaignAsset({ ...stats, asset: receipt.asset || stats.asset }))}` : receipt.kind === 'gift'
          ? `${CAMPAIGN_GIFT_ICONS[receipt.trigger] || '🎁'} ${money(receipt.units)}` : receipt.kind === 'bonus'
            ? `🎁 ${formatAssetUnits(receipt.units, campaignAsset({ asset: receipt.asset }))}` : receipt.kind === 'ens' ? `🪪 ${receipt.name}` : '🎖 token';
        const a = link(receipt.kind === 'ens' ? `https://etherscan.io/tx/${receipt.txHash}` : txLink(receipt.txHash), `${label} ↗`);
        a.title = receipt.kind === 'ens' ? 'Etherscan receipt' : 'BaseScan receipt';
        list.append(a);
      }
      box.append(list);
    }
    for (const award of entry.gifts.filter(item => item.ensName?.status === 'delivered')) {
      const ens = award.ensName;
      const info = el('details', 'campaign-history-ens');
      const summary = el('summary', '', `🪪 ${ens.name}${ens.expiresAt ? ` · renew by ${new Date(ens.expiresAt).toISOString().slice(0, 10)}` : ''} ⓘ`);
      const list = el('ul', 'ens-gift-instructions');
      for (const line of ensGiftInstructions(ens)) list.append(el('li', '', line));
      info.append(summary, list);
      if (own && ens.name) info.append(link(`https://app.ens.domains/${encodeURIComponent(ens.name)}`, '🔁 Renew at app.ens.domains'));
      box.append(info);
    }
    if (own && entry.gifts.some(item => item.ensName && item.ensName.status !== 'delivered')) {
      box.append(el('p', 'campaign-history-note', '🪪 name gift in progress · see ✨ For you'));
    }
    return box;
  }
  section.append(head, row, panel);
  return section;
}
