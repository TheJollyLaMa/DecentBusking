import { promotionLink, campaignAsset, formatAssetUnits, pinnerCampaignWindow, CAMPAIGN_GIFT_ICONS, CAMPAIGN_GIFT_LABELS,
  ensNameGiftCapText, isMixedAssetReferral, referralLegAsset, participantMoneyText } from './promotions.mjs?v=20261211-ens-name-gift';
import { cachedEthUsd, ethWithUsd, loadEthUsd } from './eth-usd-quote.mjs?v=20261128-pinner-eth';
import { normalizeEnsGiftLabel, quoteEnsGiftName, ensGiftEthText, ensGiftUsdcText, renderEnsGiftCard } from './ens-name-gift.mjs?v=20261216-ensv2-gift';
import { signedPromotionCommand } from './promotions-ui.mjs?v=20261209-referral-guide';
import { renderReferralJourney } from './referral-journey.mjs?v=20261202-referral-next-steps';
import { forYouStage } from './campaign-history.mjs?v=20261213-campaign-history';

const short = wallet => `${wallet.slice(0, 6)}…${wallet.slice(-4)}`;

function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderEnsGiftSection(stats, award, gift, doc) {
  const section = el(doc, 'section', 'inbox-ens-gift');
  const template = doc.createElement('template');
  template.innerHTML = renderEnsGiftCard({
    campaign: { id: stats.campaignId, title: stats.title },
    award,
    gift: { ...gift.ensName, capText: ensNameGiftCapText(gift.ensName) },
  });
  section.append(template.content.cloneNode(true));
  const form = section.querySelector('[data-ens-gift-form]');
  if (!form) return section;
  const input = form.elements.namedItem('label');
  const message = form.querySelector('[data-ens-gift-quote]');
  const checkButton = form.querySelector('[data-ens-gift-check]');
  const query = async () => {
    const normalize = globalThis.window?.ethers?.ensNormalize;
    if (typeof normalize !== 'function') throw new Error('ENS name normalisation is unavailable');
    const label = normalizeEnsGiftLabel(input.value, gift.ensName.minLength, normalize);
    const quote = await quoteEnsGiftName(label);
    const priceWei = quote.baseWei + quote.premiumWei;
    if (!quote.available) throw new Error('That .eth name is already taken; choose another');
    if (quote.premiumWei > 0n) throw new Error('Premium names are not covered by this gift');
    if (priceWei > BigInt(gift.ensName.capUnits)) {
      throw new Error(`One-year price ${ensGiftEthText(priceWei)} exceeds the published cap`);
    }
    return { label, priceWei, price: `${ensGiftUsdcText(quote.baseUsdc)} (≈ ${ensGiftEthText(priceWei)})` };
  };
  checkButton?.addEventListener('click', async () => {
    checkButton.disabled = true;
    try {
      const { label, price } = await query();
      message.textContent = `${label}.eth is available; current one-year price: ${price}. The admin will recheck before approval.`;
      message.dataset.label = label;
    } catch (error) {
      message.textContent = error.message || 'Could not check the ENS name';
      message.dataset.label = '';
    } finally { checkButton.disabled = false; }
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      const { label, price } = await query();
      await signedPromotionCommand({ action: 'choose-ens-name', campaignId: stats.campaignId,
        giftId: award.id, label });
      message.textContent = `${label}.eth selected. Current one-year price: ${price}. The admin will review it and approve registration.`;
      message.dataset.label = label;
      document.dispatchEvent(new CustomEvent('promotions-changed', {
        detail: { campaignId: stats.campaignId, giftId: award.id, ensName: `${label}.eth` },
      }));
    } catch (error) {
      message.textContent = error.shortMessage || error.message || 'Could not save your ENS name choice';
    } finally { submit.disabled = false; }
  });
  return section;
}

export function sparkle(target, doc = target.ownerDocument) {
  const burst = el(doc, 'span', 'inbox-burst');
  for (let index = 0; index < 8; index += 1) {
    const dot = el(doc, 'i');
    dot.style.setProperty('--a', `${index * 45}deg`);
    burst.append(dot);
  }
  target.append(burst);
  setTimeout(() => burst.remove(), 900);
}

// The live payment slot keeps its own element; other sources replace their card list by key.
export function createProfileInbox({ doc = document, slots = [], isOwnProfile = () => true } = {}) {
  const element = el(doc, 'section', 'profile-inbox');
  element.setAttribute('aria-label', 'For you');
  const header = el(doc, 'header', 'profile-inbox-head');
  const count = el(doc, 'span', 'profile-inbox-count');
  const previous = el(doc, 'button', 'profile-inbox-arrow', '‹');
  const next = el(doc, 'button', 'profile-inbox-arrow', '›');
  for (const [button, label] of [[previous, 'Previous'], [next, 'Next']]) {
    button.type = 'button';
    button.setAttribute('aria-label', label);
  }
  header.append(el(doc, 'span', 'profile-inbox-title', '✨ For you'), count, previous, next);
  const track = el(doc, 'div', 'profile-inbox-track');
  const empty = el(doc, 'p', 'profile-inbox-empty', '🌙 All caught up');
  const lists = new Map();
  element.append(header, track, empty);
  const visible = () => [...track.children].filter(child => !child.hidden);
  const position = () => Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
  const refresh = () => {
    const cards = visible();
    const index = Math.min(position(), Math.max(0, cards.length - 1));
    count.textContent = cards.length > 1 ? `${index + 1} / ${cards.length}` : cards.length ? '1' : '';
    count.classList.toggle('has-items', cards.length > 0);
    // Write only changes: re-setting `hidden` queues a mutation and would re-trigger the observer forever.
    const set = (node, key, value) => { if (node[key] !== value) node[key] = value; };
    set(previous, 'hidden', cards.length < 2);
    set(next, 'hidden', cards.length < 2);
    set(previous, 'disabled', index <= 0);
    set(next, 'disabled', index >= cards.length - 1);
    set(empty, 'hidden', cards.length > 0);
    set(track, 'hidden', !cards.length);
    set(element, 'hidden', !cards.length && !isOwnProfile());
  };
  const go = step => track.scrollBy({ left: step * track.clientWidth, behavior: 'smooth' });
  previous.addEventListener('click', () => go(-1));
  next.addEventListener('click', () => go(1));
  track.addEventListener('scroll', () => requestAnimationFrame(refresh), { passive: true });
  for (const slot of slots) {
    slot.classList.add('profile-inbox-card');
    track.append(slot);
  }
  if (typeof MutationObserver === 'function') {
    new MutationObserver(refresh).observe(track, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  }
  const render = () => {
    const fixed = slots;
    track.replaceChildren(...fixed, ...[...lists.values()].flat());
    refresh();
  };
  return {
    element,
    refresh,
    setCards(key, cards = []) {
      cards.forEach(card => card.classList.add('profile-inbox-card'));
      lists.set(key, cards);
      render();
    },
    reveal(card) {
      if (!card || !track.contains(card)) return;
      element.scrollIntoView({ block: 'start', behavior: 'smooth' });
      track.scrollTo({ left: card.offsetLeft - track.offsetLeft, behavior: 'smooth' });
    },
  };
}

const MIGRATION_ITEM_TEXT = { done: '✓ Done', kept: '⤺ Kept on old', 'needs-admin': '✓ Pending admin approval', unavailable: '⏳ Checking', blocked: 'Not cleared' };

// Shown once the migrator hands off: pending admin approval, then a ✅ notification when the worker puts it through.
export function renderWalletMigrationCard({ migration, status }, { doc = document } = {}) {
  const done = !!migration.completedAt;
  const holds = status?.steps?.flatMap(step => step.items || []).filter(item => ['blocked', 'unavailable'].includes(item.status)) || [];
  const card = el(doc, 'article', `inbox-referral inbox-migration${done ? ' is-celebrate' : ' is-pending'}`);
  card.dataset.walletMigrationCard = migration.id;
  const head = el(doc, 'header', 'inbox-referral-head');
  head.append(el(doc, 'span', 'inbox-badge inbox-migration-mark', '⇍⇒'), el(doc, 'strong', 'inbox-referral-title', 'Wallet migration'),
    el(doc, 'span', `inbox-chip ${done ? 'is-migrated' : 'is-admin'}`, done ? '✅ Migrated' : holds.length ? 'Migration on hold' : '✓ Pending admin approval'));
  const wallets = el(doc, 'p', 'inbox-migration-wallets');
  wallets.append(el(doc, 'code', '', short(migration.oldWallet)), el(doc, 'span', 'inbox-migration-arrow', done ? '⇢' : '→'),
    el(doc, 'code', '', short(migration.newWallet)));
  const items = el(doc, 'ul', 'inbox-migration-items');
  for (const item of [...(status?.adminItems || []), ...holds.filter(item => !item.admin)]) {
    const row = el(doc, 'li', `is-${item.status}`);
    row.append(el(doc, 'span', '', item.label), el(doc, 'span', `inbox-migration-chip is-${item.status}`, MIGRATION_ITEM_TEXT[item.status] || item.status));
    items.append(row);
  }
  card.append(head, wallets, ...(items.children.length ? [items] : []), el(doc, 'p', 'inbox-journey', done
    ? `Put through ${new Date(migration.completedAt).toLocaleDateString()} · DecentBusking now uses ${short(migration.newWallet)}`
    : holds.length ? 'Open Migrate wallets for the outstanding items. Nothing is marked complete until it is verified.'
      : 'You’ve done everything. This card updates when it’s put through.'));
  return card;
}

// For You stays short: active offers, anything still owed, then a 7-day ✅ Paid celebration; the rest lives in 🏅 Campaign history.
function forYouCards(state, wallet, now, pinner) {
  return (state?.participantProfiles || []).filter(item => (item.template === 'pinner') === pinner)
    .map(item => ({ item, stage: forYouStage(state, item, wallet, now) }))
    .filter(entry => entry.stage).map(({ item, stage }) => ({ ...item, forYou: stage }));
}

export function activeReferralInvites(state, wallet, now = Date.now()) {
  return forYouCards(state, wallet, now, false);
}

/** The checklist alone: before an invited musician joins, and after the offer closes until their reward settles. */
export function renderReferralJourneyCard(journey, { doc = document } = {}) {
  const card = el(doc, 'article', 'inbox-referral referral-journey-card');
  card.dataset.campaignId = journey.campaign.id;
  const head = el(doc, 'header', 'inbox-referral-head');
  const guide = el(doc, 'button', 'inbox-guide', '🐇');
  guide.type = 'button';
  guide.title = 'Referral campaign guide';
  guide.setAttribute('aria-label', 'Open the referral campaign bunny guide');
  guide.addEventListener('click', () => {
    card.closest?.('dialog[open]')?.close();
    doc.dispatchEvent(new CustomEvent('dbusk:tutorial:start', { detail: { card: 'referrals' } }));
  });
  head.append(el(doc, 'span', 'inbox-badge', '🛸'), el(doc, 'strong', 'inbox-referral-title', journey.campaign.title || 'Referral Campaign'), guide);
  card.append(head, renderReferralJourney(journey, { doc }));
  return card;
}

function ring(doc, fraction, label) {
  const wrap = el(doc, 'div', 'inbox-ring');
  wrap.style.setProperty('--p', String(Math.max(0, Math.min(1, fraction))));
  wrap.append(el(doc, 'strong', '', label));
  return wrap;
}

export function renderReferralInviteCard(stats, { wallet, doc = document, now = Date.now(), resolveAvatar = async () => null,
  writeText = text => navigator.clipboard.writeText(text), site = globalThis.location?.href, journey = null } = {}) {
  const card = el(doc, 'article', stats.forYou === 'celebrate' ? 'inbox-referral is-celebrate' : 'inbox-referral');
  card.dataset.campaignId = stats.campaignId;
  const earned = ['pendingUnits', 'approvedUnits', 'paidUnits'].reduce((n, key) => n + BigInt(stats[key] || 0), 0n);
  const possible = earned + BigInt(stats.maxEarningsUnits || 0);
  const ended = now >= Date.parse(stats.endsAt);
  const claimsOpen = ['published', 'paused'].includes(stats.status) &&
    now < Date.parse(stats.claimDeadline || stats.endsAt);
  const supporterOwed = stats.supporterToken?.eligible && stats.supporterToken.delivery !== 'delivered';
  const ensAwards = (stats.giftAwards || []).filter(award => award.ensName);
  const ensStatus = ensAwards.length ? ensAwards.every(award => award.ensName.status === 'delivered')
    ? '🪪 your .eth name' : '🪪 name gift pending' : '';
  const days = Math.max(0, Math.ceil((Date.parse(stats.endsAt) - now) / 86400000));
  const head = el(doc, 'header', 'inbox-referral-head');
  head.append(el(doc, 'span', 'inbox-badge', '🤝'),
    el(doc, 'strong', 'inbox-referral-title', stats.title || 'Referral Campaign'),
    el(doc, 'span', 'inbox-chip', stats.forYou === 'celebrate' ? '✅ Paid' : !claimsOpen && ensStatus ? ensStatus :
      !claimsOpen && supporterOwed ? '🎖 awaiting delivery' : ended ? '⏳ claims open' : `⏳ ${days}d`));
  const guide = el(doc, 'button', 'inbox-guide', '🐇');
  guide.type = 'button';
  guide.title = 'Referral campaign guide';
  guide.setAttribute('aria-label', 'Open the referral campaign bunny guide');
  guide.addEventListener('click', () => {
    // The tour opens Profile itself and will not start over an open dialog.
    card.closest?.('dialog[open]')?.close();
    doc.dispatchEvent(new CustomEvent('dbusk:tutorial:start', { detail: { card: 'referrals' } }));
  });
  head.append(guide);
  const body = el(doc, 'div', 'inbox-referral-body');
  const mixed = isMixedAssetReferral(stats);
  const money = (units, leg = 'referrer') => formatAssetUnits(units || 0, referralLegAsset(stats, leg));
  const legs = stats.legAmounts || {};
  const facts = el(doc, 'div', 'inbox-facts');
  const ensGiftCards = [];
  facts.append(el(doc, 'span', '', `🤝 ${money(legs.referrer)} each`),
    el(doc, 'span', '', `🎤 ${money(legs.musician, 'musician')} them`),
    el(doc, 'span', '', `🗳 ${stats.requiredVotes ?? 10} votes`),
    el(doc, 'span', '', `🎯 ${stats.remainingConversions ?? '—'} open`));
  if (stats.supporterToken?.eligible) {
    const delivery = stats.supporterToken.delivery;
    const chip = el(doc, 'span', 'is-glow', delivery === 'delivered' ? '🎖 Supporter ✅' : '🎖 Supporter 🎁');
    chip.title = delivery === 'delivered' ? 'Supporter token delivered to your wallet' : 'Supporter token earned — on its way to your wallet';
    facts.append(chip);
  } else if (stats.curated && (!mixed || stats.supporterRewards?.length) &&
      !(stats.gifts || []).some(gift => gift.supporter && gift.trigger !== 'completion')) {
    const chip = el(doc, 'span', 'inbox-gift', stats.maxConversions ? `🎖 if all ${stats.maxConversions} fill` : '🎖 if every slot fills');
    chip.title = mixed ? 'Every invited referrer with an approved conversion earns the basket only when every slot completes and is approved'
      : 'Supporter gift: every converting referrer earns it only when every newcomer slot fills and is paid';
    facts.append(chip);
  }
  for (const gift of stats.gifts || []) {
    const mine = (stats.giftAwards || []).filter(award => award.trigger === gift.trigger);
    const amount = mine[0]?.amountUnits ?? gift.amountUnits;
    const complete = mine.every(a => ['paid', 'supporter-only'].includes(a.status) &&
      (!a.ensName || a.ensName.status === 'delivered')) &&
      (!gift.supporter || stats.supporterToken?.delivery === 'delivered');
    const chip = el(doc, 'span', mine.length ? 'is-glow inbox-gift' : 'inbox-gift',
      `${CAMPAIGN_GIFT_ICONS[gift.trigger]} ${amount !== '0' ? money(amount) : ''}${gift.supporter ? '🎖' : ''}${mine.length ? (complete ? ' ✅' : ' 🎁') : ''}`);
    chip.title = mine.length ? `You won: ${CAMPAIGN_GIFT_LABELS[gift.trigger]}` : `Gift: ${CAMPAIGN_GIFT_LABELS[gift.trigger]}`;
    facts.append(chip);
    if (gift.ensName) {
      const award = mine.find(item => item.ensName);
      if (award) {
        const status = award.ensName.status === 'delivered' ? '✅' : award.ensName.status;
        const ensChip = el(doc, 'span', award.ensName.status === 'delivered' ? 'is-glow inbox-gift' : 'inbox-gift',
          `🪪 ${award.ensName.name || 'Choose your .eth name'} · ${status}`);
        ensChip.title = `One-year .eth name gift · ${award.ensName.status}`;
        facts.append(ensChip);
        ensGiftCards.push(renderEnsGiftSection(stats, award, gift, doc));
      }
    }
  }
  body.append(ring(doc, mixed ? Math.min(1, (stats.qualifiedCount || 0) / Math.max(1, stats.maxConversions || 1))
    : possible > 0n ? Number(earned) / Number(possible) : 0,
    participantMoneyText(stats, ['pendingUnits', 'approvedUnits', 'paidUnits'])),
    el(doc, 'div', 'inbox-ring-label', `of ${participantMoneyText(stats, ['pendingUnits', 'approvedUnits', 'paidUnits', 'maxEarningsUnits'])} possible`), facts);
  const aliens = el(doc, 'div', 'inbox-aliens');
  aliens.setAttribute('aria-label', 'Musicians you brought in');
  const referred = (stats.referred || []).filter(item => !item.self && item.referrer?.toLowerCase() === wallet.toLowerCase());
  for (const person of referred) {
    const done = person.trackState === 'minted' && person.voteProgress >= (stats.requiredVotes ?? 10);
    const avatar = el(doc, 'span', `inbox-alien${done ? ' is-done' : ''}${person.radar ? ' is-radar' : ''}`);
    avatar.style.setProperty('--p', String(Math.min(1, person.voteProgress / (stats.requiredVotes || 10))));
    avatar.title = `${short(person.wallet)} · ${person.radar ? '📡 on radar · joins automatically at their first signed vote · ' : ''}🗳 ${person.voteProgress}/${stats.requiredVotes ?? 10} · ${person.trackState === 'minted' ? '🎵 minted' : '🎵 not yet'}`;
    const face = el(doc, 'span', 'inbox-alien-face', '👽');
    avatar.append(face);
    void resolveAvatar(person.wallet).then(found => {
      if (!found?.src) return;
      const image = el(doc, 'img');
      image.alt = '';
      image.src = found.src;
      image.onerror = () => image.remove();
      face.replaceChildren(image);
      if (found.name) avatar.title = `${found.name} · ${avatar.title.split(' · ').slice(1).join(' · ')}`;
    }).catch(() => {});
    aliens.append(avatar);
  }
  if (!referred.length) aliens.append(el(doc, 'span', 'inbox-alien is-empty', '👽'), el(doc, 'small', '', 'Invite your first alien'));
  const self = (stats.referred || []).find(item => item.self && item.referrer);
  const journeyNode = self && journey?.steps?.length ? renderReferralJourney(journey, { doc }) : self ? el(doc, 'p', 'inbox-journey',
    `Your run: 🎵 ${self.trackState === 'minted' ? '✅' : '…'} · 🗳 ${self.voteProgress}/${stats.requiredVotes ?? 10}`) : null;
  const actions = el(doc, 'footer', 'inbox-actions');
  const copy = el(doc, 'button', 'inbox-action', '🔗 Copy invite');
  copy.type = 'button';
  copy.disabled = ended || !['published', 'paused'].includes(stats.status);
  copy.addEventListener('click', async () => {
    try {
      await writeText(promotionLink(stats.campaignId, wallet, site));
      copy.textContent = '✨ Copied';
      copy.classList.add('is-done');
      sparkle(copy, doc);
      setTimeout(() => { copy.textContent = '🔗 Copy invite'; copy.classList.remove('is-done'); }, 1800);
    } catch {
      copy.textContent = '⚠️ Copy failed';
    }
  });
  actions.append(copy);
  card.append(head, body, aliens, ...(journeyNode ? [journeyNode] : []), ...ensGiftCards, actions);
  return card;
}

const PINNER_GUIDE = 'https://github.com/TheJollyLaMa/DecentBusking/blob/main/wiki/Earn-by-Pinning.md';

export function activePinnerCampaigns(state, wallet, now = Date.now()) {
  return forYouCards(state, wallet, now, true);
}

export function renderPinnerCampaignCard(stats, { doc = document, now = Date.now(), site = globalThis.location?.href } = {}) {
  const card = el(doc, 'article', `inbox-referral inbox-pinner${stats.forYou === 'celebrate' ? ' is-celebrate' : ''}`);
  card.dataset.campaignId = stats.campaignId;
  const asset = campaignAsset(stats);
  const money = units => asset.id === 'eth' ? ethWithUsd(units || 0) : formatAssetUnits(units || 0, asset);
  const priced = [];
  const unavailable = stats.completedDays === null || stats.nodeStatus === 'unavailable';
  const done = Math.min(stats.completedDays || 0, stats.qualifyingDays);
  const started = now >= Date.parse(stats.startsAt);
  const ended = now >= Date.parse(stats.endsAt);
  const days = Math.max(0, Math.ceil((Date.parse(started ? stats.endsAt : stats.startsAt) - now) / 86400000));
  const head = el(doc, 'header', 'inbox-referral-head');
  head.append(el(doc, 'span', 'inbox-badge', '📌'), el(doc, 'strong', 'inbox-referral-title', stats.title || 'Pin Reward Campaign'),
    el(doc, 'span', 'inbox-chip', stats.forYou === 'celebrate' ? '✅ Paid' : ended ? '⏳ claims open' : started ? `⏳ ${days}d left` : `🌅 starts in ${days}d`));
  const body = el(doc, 'div', 'inbox-referral-body');
  let timebox = null;
  try { if (stats.joinedAt) timebox = pinnerCampaignWindow(stats.startsAt, stats.endsAt, stats.qualifyingDays, stats.joinedAt); } catch {}
  const next = unavailable ? `⚠️ Verification unavailable: ${stats.error || 'independent checks are unavailable'}`
    : stats.nodeStatus === 'not-enrolled' ? '① Enroll your IPFS node to start counting days'
      : stats.nodeStatus === 'pending' ? '② Node awaiting admin approval'
        : stats.claimStatus === 'paid' ? '✅ Bonus paid'
          : stats.eligible ? (stats.claimStatus === 'not-submitted' ? '🏁 Qualified · bonus files automatically' : `🏁 Bonus ${stats.claimStatus}`)
            : stats.rank ? `Finished · rank ${stats.rank}; first ${stats.maxAwards} win`
              : timebox && !ended && !timebox.reachable ? `Joined too late to finish all ${stats.qualifyingDays} days (${timebox.countableDays} possible) · weekly pot still pays`
                : timebox?.firstDayAt && !ended && !(stats.days || []).length ? `Your first full day starts ${new Date(timebox.firstDayAt).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })} · joining day never counts`
                  : `Keep pinning · ${stats.qualifyingDays - done} more qualifying ${stats.qualifyingDays - done === 1 ? 'day' : 'days'}`;
  const facts = el(doc, 'div', 'inbox-facts');
  const fact = (className, label, units, suffix = '') => {
    const span = el(doc, 'span', className, `${label} ${money(units)}${suffix}`);
    priced.push(() => { span.textContent = `${label} ${money(units)}${suffix}`; });
    return span;
  };
  facts.append(fact('', `🎁 Pin ${stats.qualifyingDays} days → get`, stats.rewardUnits),
    el(doc, 'span', '', `🏅 first ${stats.maxAwards}`),
    el(doc, 'span', stats.nodeStatus === 'active' ? 'is-glow' : '', `🛰 node ${unavailable ? 'unverified' : stats.nodeStatus}`));
  for (const [key, label] of [['pendingUnits', '⏳'], ['approvedUnits', '✓'], ['paidUnits', '💸']]) {
    if (BigInt(stats[key] || 0) > 0n) facts.append(fact('is-glow', label, stats[key]));
  }
  if (asset.id === 'eth' && !cachedEthUsd()) void loadEthUsd().then(rate => { if (rate) priced.forEach(paint => paint()); }).catch(() => {});
  for (const token of stats.nftGifts || []) facts.append(el(doc, 'span', token.status === 'delivered' ? 'is-glow' : '', `🎖 NFT #${token.tokenId} · ${token.status}`));
  body.append(ring(doc, unavailable ? 0 : done / Math.max(1, stats.qualifyingDays), `${unavailable ? '—' : done}/${stats.qualifyingDays}`),
    el(doc, 'div', 'inbox-ring-label', next), facts);
  const strip = el(doc, 'div', 'inbox-days');
  strip.setAttribute('aria-label', 'Independently verified New York days');
  const record = stats.days || [];
  for (let index = 0; index < stats.qualifyingDays; index += 1) {
    const day = record.filter(item => item.qualified)[index];
    const dot = el(doc, 'i', day ? 'is-done' : '');
    dot.title = day ? `${day.day} · ${day.successfulChecks}/${day.successfulChecks + day.failedChecks} checks passed` : `Day ${index + 1}`;
    strip.append(dot);
  }
  const note = el(doc, 'p', 'inbox-journey', 'Weekly USDC pinning share is paid separately; this bonus is extra.');
  const actions = el(doc, 'footer', 'inbox-actions');
  if (stats.eligible && stats.claimStatus === 'not-submitted') {
    const claim = el(doc, 'a', 'inbox-action', '🏁 Claim bonus');
    claim.href = new URL(`?promotion=${encodeURIComponent(stats.campaignId)}`, site || 'https://thejollylama.github.io/DecentBusking/').href;
    actions.append(claim);
  } else {
    const node = el(doc, 'button', 'inbox-action', '🛰 My node & map');
    node.type = 'button';
    node.addEventListener('click', () => window.dispatchEvent(new CustomEvent('open-community-pinning', { detail: { page: 'mine' } })));
    actions.append(node);
  }
  if (['not-enrolled', 'pending'].includes(stats.nodeStatus)) {
    const guide = el(doc, 'a', 'inbox-action', '📖 Node guide');
    guide.href = PINNER_GUIDE; guide.target = '_blank'; guide.rel = 'noopener';
    actions.append(guide);
  }
  if (/^0x[0-9a-f]{64}$/i.test(stats.txHash || '')) {
    const proof = el(doc, 'a', 'inbox-action', '↗ Proof');
    proof.href = `https://basescan.org/tx/${stats.txHash}`; proof.target = '_blank'; proof.rel = 'noopener';
    actions.append(proof);
  }
  card.append(head, body, strip, note, actions);
  return card;
}
