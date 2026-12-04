// Payroll → 🏅 Campaign history: owner-only overview of every campaign, its people, funds and conversion funnel.
// Client-only: reads the public /api/promotions state (campaign summaries, members, claims, participant profiles).
import { campaignAsset, formatAssetUnits, isMusicianReferralCampaign, isBuskingCampaign, isMixedAssetReferral } from './promotions.mjs?v=20261211-ens-name-gift';
import { fetchPromotionsState } from './promotions-ui.mjs?v=20261126-eth-gifts';
import { isAdminWallet } from './admin-access.mjs';

const lower = value => String(value || '').toLowerCase();
const units = value => { try { return BigInt(value || 0); } catch { return 0n; } };
const time = value => { const at = Date.parse(value || ''); return Number.isFinite(at) ? at : 0; };
const day = iso => iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
const safeAsset = campaign => { try { return campaignAsset(campaign); } catch { return null; } };
const fallbackIdentify = wallet => Promise.resolve({ wallet, label: `${wallet.slice(0, 6)}…${wallet.slice(-4)}`, avatar: '' });
async function defaultIdentify(wallet) {
  const { referrerLabel } = await import('./inviter-prompt.mjs');
  return referrerLabel(wallet);
}

/** Whole percent of part over whole, or null when there is nothing to divide by. */
export function conversion(part, whole) {
  return whole > 0 ? Math.round((part / whole) * 100) : null;
}

/**
 * Funnel for one campaign, counted per subject (the invited musician for referrals, the participant otherwise):
 * joined → qualified (finished the work) → claimed (non-rejected claim) → paid (claim fully paid).
 */
export function campaignFunnel(campaign, state = {}) {
  const referral = isMusicianReferralCampaign(campaign);
  const members = (state.members || []).filter(member => member.campaignId === campaign.id);
  const joined = new Set(members.filter(member => !referral || member.referrer).map(member => lower(member.wallet)));
  const claims = (state.claims || []).filter(claim => claim.campaignId === campaign.id);
  const subject = claim => lower(claim.subjectWallet || claim.wallet);
  const claimed = new Set(claims.filter(claim => claim.status !== 'rejected').map(subject));
  const paid = new Set(claims.filter(claim => claim.status === 'paid').map(subject));
  const qualified = new Set(claimed);
  for (const profile of (state.participantProfiles || []).filter(item => item.campaignId === campaign.id)) {
    if (profile.template === 'pinner' && profile.eligible) qualified.add(lower(profile.recordWallet || profile.wallet));
    for (const person of profile.referred || []) {
      if (!person.radar && person.trackState === 'minted' && person.voteProgress >= (profile.requiredVotes ?? 10)) qualified.add(lower(person.wallet));
    }
  }
  for (const set of [claimed, qualified, paid]) for (const wallet of set) joined.add(wallet);
  const steps = [['joined', joined.size], ['qualified', qualified.size], ['claimed', claimed.size], ['paid', paid.size]];
  return {
    joined: joined.size, qualified: qualified.size, claimed: claimed.size, paid: paid.size,
    rates: Object.fromEntries(steps.slice(1).map(([key, value], index) => [key, conversion(value, steps[index][1])])),
    overall: conversion(paid.size, joined.size),
  };
}

/** One row per non-draft campaign (newest first) with people, funds, funnel and gift counts. */
export function campaignHistoryRows(state = {}, now = Date.now()) {
  return (state.campaigns || []).filter(campaign => isBuskingCampaign(campaign) && campaign.status !== 'draft').map(campaign => {
    const asset = safeAsset(campaign);
    const members = (state.members || []).filter(member => member.campaignId === campaign.id);
    const claims = (state.claims || []).filter(claim => claim.campaignId === campaign.id);
    const referral = isMusicianReferralCampaign(campaign);
    const people = new Map();
    for (const member of members) people.set(lower(member.wallet), referral ? (member.referrer ? 'musician' : 'referrer') : campaign.template === 'pinner' ? 'pinner' : 'member');
    for (const claim of claims) if (!people.has(lower(claim.wallet))) people.set(lower(claim.wallet), referral ? 'referrer' : 'member');
    const paidByAsset = new Map();
    const addPaid = (id, value) => { if (id && units(value) > 0n) paidByAsset.set(id, (paidByAsset.get(id) || 0n) + units(value)); };
    if (isMixedAssetReferral(campaign)) {
      for (const [id, totals] of Object.entries(campaign.assetTotals || {})) addPaid(id, totals.paidUnits);
    } else addPaid(asset?.id, units(campaign.paidUnits) + units(campaign.giftPaidUnits));
    for (const award of (campaign.bonusAwards || []).filter(item => item.status === 'paid')) addPaid(lower(award.asset), award.amountUnits);
    const gifts = campaign.giftAwards || [];
    return {
      campaign, asset, people: [...people].map(([wallet, role]) => ({ wallet, role })),
      phase: campaign.status === 'archived' ? 'archived' : campaign.status === 'paused' ? 'paused'
        : now < time(campaign.startsAt) ? 'upcoming' : now < time(campaign.endsAt) && campaign.status === 'published' ? 'live' : 'ended',
      budget: units(campaign.budgetUnits), reserved: units(campaign.committedUnits), paid: units(campaign.paidUnits) + units(campaign.giftPaidUnits),
      paidByAsset, funnel: campaignFunnel(campaign, state),
      referred: referral ? members.filter(member => member.referrer).length : 0,
      giftsDelivered: gifts.filter(award => ['paid', 'supporter-only'].includes(award.status)).length,
      ensDelivered: gifts.filter(award => award.ensName?.status === 'delivered').length,
      supporterDelivered: (campaign.supporterToken?.deliveries || []).filter(item => item.status === 'delivered').length,
    };
  }).filter(row => row.campaign.status !== 'archived' || row.people.length)
    .sort((a, b) => time(b.campaign.startsAt) - time(a.campaign.startsAt));
}

/** Totals across every row: paid per asset, distinct participants and the overall joined → paid conversion. */
export function campaignHistoryTotals(rows) {
  const paidByAsset = new Map();
  const assets = new Map();
  const wallets = new Set();
  let joined = 0, paid = 0;
  for (const row of rows) {
    for (const [id, value] of row.paidByAsset) paidByAsset.set(id, (paidByAsset.get(id) || 0n) + value);
    if (row.asset) assets.set(row.asset.id, row.asset);
    for (const person of row.people) wallets.add(person.wallet);
    joined += row.funnel.joined; paid += row.funnel.paid;
  }
  return { campaigns: rows.length, paidByAsset, assets, participants: wallets.size, joined, paid, overall: conversion(paid, joined) };
}

const ROLE_ICON = { referrer: '🛸', musician: '🎵', pinner: '📌', member: '🤝' };
const PHASE = { live: '🟢 live', upcoming: '🌅 soon', paused: '⏸ paused', ended: '🏁 ended', archived: '🗄 archived' };

export function createCampaignHistory({ root, fetchState = fetchPromotionsState, identify = defaultIdentify,
  isAdmin = () => isAdminWallet(), now = () => Date.now() } = {}) {
  const doc = root.ownerDocument;
  const el = (tag, className = '', text) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const info = text => {
    const box = el('details', 'ph-info');
    const summary = el('summary', '', 'ⓘ');
    summary.setAttribute('aria-label', 'What is this?');
    box.append(summary, el('p', '', text));
    return box;
  };
  const money = (value, asset) => asset ? formatAssetUnits(value, asset) : String(value);

  function person({ wallet, role }) {
    const chip = el('a', 'cp-person ph-person');
    chip.href = `https://basescan.org/address/${wallet}`; chip.target = '_blank'; chip.rel = 'noopener';
    chip.title = wallet;
    const avatar = el('span', 'cp-avatar', ROLE_ICON[role] || '👤');
    const name = el('span', 'ph-name', `…${wallet.slice(-4)}`);
    chip.append(avatar, name);
    void Promise.resolve().then(() => identify(wallet)).catch(() => fallbackIdentify(wallet)).then(found => {
      if (found?.label && !found.label.startsWith('0x')) name.textContent = found.label;
      if (!found?.avatar) return;
      const img = el('img');
      img.alt = ''; img.src = found.avatar; img.onerror = () => img.remove();
      avatar.replaceChildren(img);
      avatar.dataset.role = ROLE_ICON[role] || '';
    });
    return chip;
  }

  function tile(icon, value, label) {
    const box = el('div', 'ph-tile');
    box.append(el('span', 'ph-tile-icon', icon), el('strong', '', value), el('small', '', label));
    return box;
  }

  function totals(rows) {
    const sum = campaignHistoryTotals(rows);
    const strip = el('div', 'ph-totals');
    strip.append(tile('🎟', String(sum.campaigns), 'campaigns'));
    const paid = [...sum.paidByAsset].filter(([, value]) => value > 0n);
    if (!paid.length) strip.append(tile('💸', '0', 'paid'));
    for (const [id, value] of paid) strip.append(tile('💸', money(value, sum.assets.get(id) || safeAsset({ asset: id })), 'paid'));
    strip.append(tile('👥', String(sum.participants), 'people'),
      tile('🎯', sum.overall == null ? '—' : `${sum.overall}%`, `${sum.paid}/${sum.joined} paid`),
      info('Totals across every non-draft campaign. 💸 counts settled rewards and gifts per asset. 👥 counts distinct wallets. 🎯 is the share of joined participants (invited musicians for referral campaigns) whose claim was fully paid.'));
    return strip;
  }

  function fundBar(row) {
    if (isMixedAssetReferral(row.campaign) && !row.asset) {
      const box = el('div', 'ph-fund-assets');
      for (const [id, totals] of Object.entries(row.campaign.assetTotals || {})) box.append(fundBar({
        ...row, asset: campaignAsset({ asset: id }), budget: units(totals.budgetUnits),
        reserved: units(totals.committedUnits), paid: units(totals.paidUnits),
      }));
      return box;
    }
    const box = el('div', 'ph-fund');
    const bar = el('div', 'ph-bar');
    bar.setAttribute('role', 'img');
    const budget = row.budget > 0n ? row.budget : 1n;
    const pct = value => `${Math.min(100, Number((value * 10000n) / budget) / 100)}%`;
    const held = row.reserved > row.paid ? row.reserved - row.paid : 0n;
    const paid = el('span', 'ph-bar-paid'); paid.style.width = pct(row.paid);
    const reserved = el('span', 'ph-bar-reserved'); reserved.style.width = pct(held);
    bar.append(paid, reserved);
    const label = `${money(row.paid, row.asset)} paid · ${money(held, row.asset)} reserved · ${money(row.budget, row.asset)} budget`;
    bar.setAttribute('aria-label', label);
    const legend = el('div', 'ph-legend');
    legend.append(el('span', 'is-paid', `💸 ${money(row.paid, row.asset)}`), el('span', 'is-reserved', `🔒 ${money(held, row.asset)}`),
      el('span', '', `🎯 ${money(row.budget, row.asset)}`),
      info('Bar = campaign budget. Green is paid on Base (rewards + gifts), gold is approved but not yet paid, empty is still available. Budgets are earmarked, not escrowed.'));
    box.append(bar, legend);
    return box;
  }

  function funnel(row) {
    const list = el('ol', 'ph-funnel');
    const { funnel: f } = row;
    const top = Math.max(1, f.joined);
    for (const [key, icon, label] of [['joined', '👥', 'joined'], ['qualified', '🏁', 'qualified'], ['claimed', '🧾', 'claimed'], ['paid', '💸', 'paid']]) {
      const item = el('li', `ph-step is-${key}`);
      item.dataset.step = key;
      item.style.setProperty('--w', String(f[key] / top));
      const rate = f.rates[key];
      item.append(el('span', 'ph-step-icon', icon), el('strong', '', String(f[key])), el('small', '', label),
        el('em', '', key === 'joined' ? '' : rate == null ? '—' : `${rate}%`));
      list.append(item);
    }
    const wrap = el('div', 'ph-funnel-wrap');
    wrap.append(list, info(isMusicianReferralCampaign(row.campaign)
      ? 'Counted per invited musician. Qualified = minted song + required radio votes. Claimed = claim filed and not rejected. Paid = every leg paid. % = conversion from the previous step.'
      : 'Counted per participant. Qualified = finished the campaign work. Claimed = claim filed and not rejected. Paid = settled on Base. % = conversion from the previous step.'));
    return wrap;
  }

  function card(row) {
    const { campaign } = row;
    const article = el('article', `cp-card ph-card is-${row.phase}`);
    article.dataset.campaign = campaign.id;
    const head = el('h5', 'cp-head');
    const title = el('a', '', `${campaign.template === 'pinner' ? '📌' : isMusicianReferralCampaign(campaign) ? '🛸' : '🎟'} ${campaign.title || 'Campaign'}`);
    title.href = `?promotion=${encodeURIComponent(campaign.id)}`;
    head.append(title, el('span', `cp-chip ph-phase is-${row.phase}`, PHASE[row.phase]));
    const meta = el('small', 'ph-meta', `${day(campaign.startsAt)} – ${day(campaign.endsAt)} · ${row.asset ? `${row.asset.icon || ''} ${row.asset.symbol}`.trim() : campaign.asset || ''}`);
    const people = el('div', 'cp-people ph-people');
    const shown = row.people.slice(0, 8);
    for (const item of shown) people.append(person(item));
    if (row.people.length > shown.length) people.append(el('span', 'ph-more', `+${row.people.length - shown.length}`));
    if (!row.people.length) people.append(el('span', 'ph-empty', '👻 no one yet'));
    const extras = el('div', 'inbox-facts ph-extras');
    if (row.referred) extras.append(el('span', '', `🎵 ${row.referred} referred`));
    if (row.giftsDelivered) extras.append(el('span', 'is-glow', `🎁 ${row.giftsDelivered}`));
    if (row.ensDelivered) extras.append(el('span', 'is-glow', `🪪 ${row.ensDelivered}`));
    if (row.supporterDelivered) extras.append(el('span', 'is-glow', `🎖 ${row.supporterDelivered}`));
    article.append(head, meta, people, fundBar(row), funnel(row));
    if (extras.childElementCount) article.append(extras);
    return article;
  }

  function render(state) {
    const rows = campaignHistoryRows(state, now());
    const head = el('div', 'supporter-payroll-head');
    head.append(el('h4', '', '🏅 Campaign history'), el('span', 'supporter-payroll-count', `${rows.length}`));
    const grid = el('div', 'cp-grid ph-grid');
    for (const row of rows) grid.append(card(row));
    root.replaceChildren(head, totals(rows), grid);
    if (!rows.length) root.append(el('p', 'payroll-status', 'No campaigns yet. 🌱'));
  }

  return {
    async load() {
      if (!isAdmin()) { root.hidden = true; root.replaceChildren(); return; }
      root.hidden = false;
      try { render(await fetchState()); }
      catch (error) { root.textContent = `Campaign history unavailable: ${error.message}`; }
    },
  };
}

let mounted;
export async function loadCampaignHistory(doc = globalThis.document, options = {}) {
  const root = doc?.getElementById('payroll-campaign-history');
  if (!root) return;
  if (mounted?.root !== root) mounted = { root, view: createCampaignHistory({ root, ...options }) };
  await mounted.view.load();
}
