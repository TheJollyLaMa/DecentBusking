import { MUSICIAN_REFERRAL_PILOT, REFERRALS_FUND, PROMOTIONS_USDC,
  referralCampaignTitle, musicianReferralConfig, CAMPAIGN_ASSETS, campaignAsset, formatAssetUnits, parseAssetAmount,
  campaignGifts, campaignGiftReserveUnits, CAMPAIGN_GIFT_TRIGGERS, CAMPAIGN_GIFT_ICONS, CAMPAIGN_GIFT_LABELS,
  ensNameGiftCapText, ENS_NAME_GIFT_DEFAULT_MIN_LENGTH } from './promotions.mjs?v=20261211-ens-name-gift';
import { SUPPORTER_REWARD_ABI, campaignSupporterRewards, supporterRewardKey,
  REFERRAL_SETTLEMENT_VERSION, referralFundMatchUnits, referralSettlementTerms } from './promotions.mjs?v=20261126-eth-gifts';
import { cachedEthUsd, loadEthUsd, weiToUsdText } from './eth-usd-quote.mjs?v=20261126-eth-gifts';
import { newYorkInputToUtc, utcToNewYorkInput } from './radio-calendar.mjs';
import { isAdminWallet } from './admin-access.mjs';
import { getBaseReadProvider } from './base-chain.mjs';
import { depositSettlementUsdc } from './settlement-funds.mjs';
import { fetchPromotionsState, signedPromotionCommand, promotionWallet, resolvePromotionWallet,
  openPromotionCalendarEditor, openCampaignPayouts, sendCampaignGift, reconcileCampaignGift, releaseCampaignGiftPreparation } from './promotions-ui.mjs?v=20261126-eth-gifts';
import { ensGiftStatusText, runEnsGiftRegistration } from './ens-name-gift.mjs?v=20261211-ens-name-gift';

export const REFERRAL_ROUTER_ADDRESS = '0x8ecca903e2a6Daa8CCbB933700e4F2C58C44A4B5';
const ROUTER_ABI = [
  'function paused() view returns(bool)',
  'function funds(bytes32) view returns(string metadataUri,bool active,bool exists)',
  'function fundBalances(bytes32,address) view returns(uint256)',
  'function approvedAssets(address) view returns(bool)',
  'function fundToken(bytes32,address,uint256)',
  'function fundNative(bytes32) payable',
];
const TOKEN_ABI = [
  'function decimals() view returns(uint8)', 'function balanceOf(address) view returns(uint256)',
  'function allowance(address,address) view returns(uint256)', 'function approve(address,uint256) returns(bool)',
];
const DAY = 86400000;
const BUDGET = BigInt(MUSICIAN_REFERRAL_PILOT.budgetUnits);
const LEG_ICONS = { referrer: '🤝', musician: '🎤', 'dbusk-top10': '🏆', 'dbusk-playback': '📻' };
const LEG_LABELS = { referrer: 'Referrer', musician: 'New musician', 'dbusk-top10': 'Top10 match', 'dbusk-playback': 'Playback match' };
const amountText = (units, asset) => formatAssetUnits(units, asset).replace(/^[$Ξ]/, '').replace(/,/g, '');
// Swaps a USDC amount to ETH (or back) at the spot rate, rounded to 0.000001 ETH or one cent.
export function convertCampaignUnits(units, from, to, rate) {
  if (from === to) return String(units);
  if (!rate) return null;
  const micros = BigInt(Math.round(rate * 1e6));
  if (to === 'eth') return ((BigInt(units) * 10n ** 18n / micros + 5n * 10n ** 11n) / 10n ** 12n * 10n ** 12n).toString();
  return ((BigInt(units) * micros / 10n ** 18n + 5000n) / 10000n * 10000n).toString();
}
export function dollarsToUnits(value) {
  const match = /^\$?\s*(\d{1,9})(?:\.(\d{1,2}))?$/.exec(String(value).trim());
  if (!match) return null;
  return (BigInt(match[1]) * 1_000_000n + BigInt((match[2] || '').padEnd(2, '0')) * 10_000n).toString();
}
const when = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const short = value => `${value.slice(0, 6)}…${value.slice(-4)}`;
let contributorsRequest;
let openDialog = null;

export function loadReferralContributors(fetchImpl = globalThis.fetch) {
  contributorsRequest ||= fetchImpl(new URL('../contributor-accounts.json', import.meta.url), { cache: 'no-store' })
    .then(response => response.ok ? response.json() : { contributors: [] })
    .then(data => (data.contributors || []).filter(c => /^0x[0-9a-f]{40}$/i.test(c.walletAddress || ''))
      .map(c => ({ wallet: c.walletAddress.toLowerCase(), name: c.displayName || c.github || short(c.walletAddress) })))
    .catch(() => { contributorsRequest = null; return []; });
  return contributorsRequest;
}

export function referralFundAvailability({ balanceUnits, campaigns = [], budgetUnits = BUDGET, asset = 'usdc' }) {
  const committed = campaigns.filter(c => c.fund === REFERRALS_FUND && campaignAsset(c).id === asset &&
      ['published', 'paused', 'closed'].includes(c.status))
    .reduce((total, c) => total + BigInt(c.budgetUnits || 0) + BigInt(c.giftReserveUnits || 0) -
      BigInt(c.paidUnits || 0) - BigInt(c.giftPaidUnits || 0), 0n);
  const balance = BigInt(balanceUnits);
  const available = balance > committed ? balance - committed : 0n;
  return { balance, committed, available, shortfall: budgetUnits > available ? budgetUnits - available : 0n };
}

export function referralTemplateFrom(campaign) {
  if (!campaign) return null;
  const start = Date.parse(campaign.startsAt || campaign.startUtc);
  const end = Date.parse(campaign.endsAt || campaign.endUtc);
  return {
    title: String(campaign.title || '').replace(/\s*referral campaign$/i, ''),
    durationMs: end > start ? end - start : 14 * DAY,
    claimGraceMs: Math.max(0, Date.parse(campaign.claimDeadline || campaign.endsAt || campaign.endUtc) - end) || 7 * DAY,
    referrers: [...(campaign.curatedReferrers || [])].map(item => item.toLowerCase()),
    names: { ...(campaign.curatedReferrerNames || {}) },
    ...(() => {
      const config = musicianReferralConfig({ ...campaign, baseBudgetUnits: campaign.baseBudgetUnits || campaign.budgetUnits });
      return config.valid ? { legAmounts: config.amounts, budgetUnits: config.baseBudgetUnits, requiredVotes: config.requiredVotes } : {};
    })(),
    asset: campaignAsset(campaign).id,
    gifts: campaignGifts(campaign.gifts || []) || [],
    supporterRewards: campaignSupporterRewards(campaign.supporterRewards),
  };
}

export function referralCampaignPayload({ title, startsAt, endsAt, claimDeadline, referrers, names = {},
  legAmounts = musicianReferralConfig().amounts, budgetUnits = MUSICIAN_REFERRAL_PILOT.budgetUnits,
  requiredVotes = MUSICIAN_REFERRAL_PILOT.requiredVotes, asset = 'usdc', gifts = [], supporterRewards,
  fundMatchQuote }) {
  const config = musicianReferralConfig({ legAmounts, baseBudgetUnits: budgetUnits, requiredVotes });
  if (!config.valid) throw new Error('Budget must be an exact multiple of the per-musician total, with a referrer reward');
  const giftList = campaignGifts(gifts);
  if (!giftList) throw new Error('Each gift needs an amount or a 🎖 Supporter token');
  if (giftList.some(gift => gift.amountUnits !== '0' || !gift.supporter && !gift.ensName)) {
    throw new Error('Referral gifts must include a Supporter DNFT or a one-year ENS name');
  }
  const rewards = campaignSupporterRewards(supporterRewards);
  if (!rewards) throw new Error('Choose 1–8 distinct Base Supporter DNFTs');
  for (const id of ['dbusk-top10', 'dbusk-playback']) {
    if (asset === 'eth' && BigInt(config.amounts[id]) > 0n && BigInt(referralFundMatchUnits(config.amounts[id], fundMatchQuote)) < 10000n) {
      throw new Error('Each positive fund match must be at least one USDC cent');
    }
  }
  if (!(Date.parse(startsAt) < Date.parse(endsAt))) throw new Error('End must be after start');
  if (Date.parse(endsAt) <= Date.now()) throw new Error('Choose an end date in the future');
  if (Date.parse(claimDeadline) < Date.parse(endsAt)) throw new Error('Claim date must be on or after the end');
  return { template: MUSICIAN_REFERRAL_PILOT.template, title: referralCampaignTitle(title),
    criteria: `A verified minted playlist track and ${config.requiredVotes} distinct campaign-scoped signed song votes per new musician; subject to admin review.`,
    terms: referralSettlementTerms({ ...config, asset, baseBudgetUnits: config.baseBudgetUnits, legAmounts: config.amounts,
      fundMatchQuote, gifts: giftList, maxAwards: config.maxConversions }),
    rewardUnits: config.rewardUnits, budgetUnits: config.baseBudgetUnits,
    maxAwards: config.maxConversions, fund: REFERRALS_FUND, legAmounts: config.amounts, requiredVotes: config.requiredVotes,
    asset: asset === 'eth' ? 'eth' : 'usdc', gifts: giftList,
    supporterRewards: rewards, settlementVersion: REFERRAL_SETTLEMENT_VERSION,
    ...(asset === 'eth' ? { fundMatchQuote } : {}),
    curatedReferrers: referrers,
    curatedReferrerNames: Object.fromEntries(Object.entries(names).filter(([w, n]) => referrers.includes(w) && n?.trim())),
    startsAt, endsAt, claimDeadline };
}

async function readReferralFund(budgetUnits = BUDGET, asset = CAMPAIGN_ASSETS.usdc) {
  const ethers = window.ethers;
  const provider = getBaseReadProvider();
  if (!ethers || !provider) throw new Error('Base reader unavailable');
  const router = new ethers.Contract(REFERRAL_ROUTER_ADDRESS, ROUTER_ABI, provider);
  const fundId = ethers.id(REFERRALS_FUND);
  const [fund, balance, state] = await Promise.all([router.funds(fundId), router.fundBalances(fundId, asset.address), fetchPromotionsState()]);
  return { exists: !!(fund.exists ?? fund[2]), active: !!(fund.active ?? fund[1]), revision: state.revision, asset: asset.id,
    supportsSettlement: state.features?.referralSettlement === REFERRAL_SETTLEMENT_VERSION,
    supportsEnsGifts: state.features?.ensNameGift === true,
    ...referralFundAvailability({ balanceUnits: balance, campaigns: state.campaigns || [], budgetUnits, asset: asset.id }) };
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function pill(text, label, onClick) {
  const button = el('button', 'rc-pill', text);
  button.type = 'button';
  if (label) { button.setAttribute('aria-label', label); button.title = label; }
  if (onClick) button.addEventListener('click', onClick);
  return button;
}

export function openReferralCampaignEditor({ startsAt, template = null, campaign = null, anchor = null, onRan = () => {} } = {}) {
  if (openDialog?.open) openDialog.close();
  const viewing = !!campaign;
  const preset = referralTemplateFrom(campaign) || template || {};
  const firstStart = Math.max(Date.parse(startsAt || campaign?.startsAt || Date.now()), Math.ceil(Date.now() / 900000) * 900000);
  const values = {
    title: preset.title || '',
    startsAt: campaign?.startsAt || new Date(firstStart).toISOString(),
    endsAt: campaign?.endsAt || new Date(firstStart + (preset.durationMs || 14 * DAY)).toISOString(),
    claimDeadline: campaign?.claimDeadline || new Date(firstStart + (preset.durationMs || 14 * DAY) + (preset.claimGraceMs ?? 7 * DAY)).toISOString(),
    referrers: new Set(preset.referrers || []),
    names: { ...(preset.names || {}) },
    legAmounts: { ...(preset.legAmounts || musicianReferralConfig().amounts) },
    budgetUnits: preset.budgetUnits || MUSICIAN_REFERRAL_PILOT.budgetUnits,
    requiredVotes: preset.requiredVotes || MUSICIAN_REFERRAL_PILOT.requiredVotes,
    asset: preset.asset === 'eth' ? 'eth' : 'usdc',
    gifts: viewing ? (preset.gifts || []).map(gift => ({ ...gift }))
      : (preset.gifts?.length ? preset.gifts : [{ trigger: 'participation' }]).map(gift => ({ trigger: gift.trigger, amountUnits: '0', supporter: true })),
    supporterRewards: campaignSupporterRewards(preset.supporterRewards),
    fundMatchQuote: campaign?.fundMatchQuote || null,
  };
  const currentAsset = () => viewing ? campaignAsset(campaign) : CAMPAIGN_ASSETS[values.asset];
  const money = units => formatAssetUnits(units, currentAsset());
  let rate = cachedEthUsd();
  const fixQuote = () => {
    if (rate && !values.fundMatchQuote) values.fundMatchQuote = {
      ethUsdMicros: String(Math.round(rate * 1e6)), quotedAt: new Date().toISOString() };
  };
        fixQuote();
  const usd = units => currentAsset().id === 'eth' ? weiToUsdText(units, rate) : '';
  const both = units => usd(units) ? `${money(units)} (${usd(units)})` : money(units);
  const giftReserve = () => campaignGiftReserveUnits({ gifts: campaignGifts(values.gifts) || [], curatedReferrers: [...values.referrers] });
  const required = () => BigInt(values.budgetUnits) + giftReserve();
  const nameOf = wallet => values.names[wallet] || contributors.find(c => c.wallet === wallet)?.name || short(wallet);
  const giftChip = gift => `${CAMPAIGN_GIFT_ICONS[gift.trigger]} ${gift.amountUnits !== '0' ? money(gift.amountUnits) : ''}${gift.supporter ? '🎖' : ''}${gift.ensName ? '🪪' : ''}`.trim();
  const config = () => musicianReferralConfig({ legAmounts: values.legAmounts, baseBudgetUnits: values.budgetUnits, requiredVotes: values.requiredVotes });
  let fund = null;
  let busy = false;
  const dialog = el('dialog', 'referral-blob');
  dialog.setAttribute('aria-label', viewing ? campaign.title : 'Referral Campaign');
  openDialog = dialog;

  const header = el('header', 'rc-head');
  const heading = el('h3', 'rc-title');
  const info = el('p', 'rc-info');
  info.hidden = true;
  const renderInfo = () => {
    const c = config();
    info.replaceChildren(
      el('span', 'rc-info-line', '1 · Set dates and the referrers allowed to recruit. A newcomer accepts the public campaign terms and records their referrer.'),
      el('span', 'rc-info-line', `2 · A verified minted track + ${c.requiredVotes} distinct campaign song votes qualifies one newcomer, subject to admin review. The budget caps ${c.maxConversions || '—'} successes.`),
      el('span', 'rc-info-line', '3 · Referrer and musician shares are wallet rewards. Top10/Playback shares become per-newcomer USDC matches after the campaign ends or fills. Payroll releases the ETH share to the admin, then verifies the matching USDC deposit. No automatic swap.'),
      el('span', 'rc-info-line', '4 · Gifts are admin-held Base Supporter DNFTs: one of each selected token per earned recipient per campaign. Successful full campaigns also earn the default completion basket; optional gift criteria add eligible winners.'),
      el('span', 'rc-info-line', '5 · Run signs a public IPFS campaign and earmarks its budget; it does not immediately pay anyone or move DNFTs. A shortfall requests a separate deposit. ETH/USD match values shown here are fixed in the published terms.'));
  };
  renderInfo();
  header.append(el('span', 'rc-badge', '🤝'), heading,
    pill('ⓘ', 'How it works', () => { info.hidden = !info.hidden; }),
    pill('✕', 'Close', () => dialog.close()));
  const rows = el('div', 'rc-rows');
  const status = el('p', 'rc-status');
  status.setAttribute('role', 'status');
  const say = (text = '', tone = '') => { status.textContent = text; status.dataset.tone = tone; };

  function row(icon, label, summary, editor) {
    const wrap = el('div', 'rc-row');
    const head = el('button', 'rc-summary');
    head.type = 'button';
    head.setAttribute('aria-label', label);
    head.title = label;
    const value = el('span', 'rc-value');
    head.append(el('span', 'rc-icon', icon), value);
    wrap.append(head);
    const refresh = () => { value.textContent = summary(); };
    refresh();
    if (!editor || viewing) {
      head.disabled = true;
      return { wrap, refresh };
    }
    const body = el('div', 'rc-edit');
    body.hidden = true;
    const done = () => { body.hidden = true; head.setAttribute('aria-expanded', 'false'); refresh(); };
    editor(body, done);
    head.setAttribute('aria-expanded', 'false');
    head.addEventListener('click', () => {
      rows.querySelectorAll('.rc-edit').forEach(other => { if (other !== body && !other.hidden) other.previousElementSibling.click(); });
      body.hidden = !body.hidden;
      head.setAttribute('aria-expanded', String(!body.hidden));
      if (body.hidden) refresh();
      else body.querySelector('input')?.focus();
    });
    wrap.append(body);
    return { wrap, refresh };
  }
  const titleText = () => referralCampaignTitle(values.title);
  const titleRow = row('✏️', 'Title', titleText, (body, done) => {
    const input = el('input');
    input.maxLength = 80;
    input.size = 22;
    input.placeholder = 'Name (optional)';
    input.value = values.title;
    input.addEventListener('input', () => { values.title = input.value; heading.textContent = titleText(); });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); done(); } });
    body.append(input, el('span', 'rc-suffix', 'Referral Campaign'), pill('✓', 'Done', done));
  });
  const dateRow = (icon, label, key) => row(icon, label, () => when.format(new Date(values[key])), (body, done) => {
    const input = el('input');
    input.type = 'datetime-local';
    input.step = 60;
    input.value = utcToNewYorkInput(values[key]);
    input.addEventListener('change', () => {
      if (!input.value) return;
      values[key] = newYorkInputToUtc(input.value);
      check();
    });
    const picker = pill('📅', `Pick ${label.toLowerCase()}`, () => { try { input.showPicker(); } catch { input.focus(); } });
    picker.classList.add('rc-picker');
    body.append(picker, input, pill('✓', 'Done', done));
  });
  const contributors = [];
  const referrerText = () => {
    if (!values.referrers.size) return 'Add referrers';
    const names = [...values.referrers].map(wallet => values.names[wallet] || contributors.find(c => c.wallet === wallet)?.name || short(wallet));
    return names.length > 3 ? `${names.slice(0, 3).join(', ')} +${names.length - 3}` : names.join(', ');
  };
  let renderPeople = () => {};
  const peopleRow = row('👥', 'Referrers', referrerText, (body, done) => {
    const list = el('div', 'rc-people');
    const nameInput = el('input', 'rc-name');
    nameInput.size = 9;
    nameInput.maxLength = 40;
    nameInput.placeholder = 'Name';
    nameInput.setAttribute('aria-label', 'Referrer name');
    const add = el('input');
    add.size = 15;
    add.placeholder = '0x… or name.eth';
    add.setAttribute('aria-label', 'Add another referrer wallet');
    const addButton = pill('＋', 'Add referrer', async () => {
      try {
        const value = add.value.trim();
        if (!value) return;
        const wallet = /^0x[0-9a-f]{40}$/i.test(value) ? value : await resolvePromotionWallet(value, (await promotionWallet()).provider);
        values.referrers.add(wallet.toLowerCase());
        const name = nameInput.value.trim() || (/\.eth$/i.test(value) ? value : '');
        if (name) values.names[wallet.toLowerCase()] = name;
        add.value = '';
        nameInput.value = '';
        renderPeople();
        changed();
        say();
      } catch (error) { say(error.message, 'error'); }
    });
    renderPeople = () => {
      const everyone = [...contributors, ...[...values.referrers].filter(w => !contributors.some(c => c.wallet === w)).map(wallet => ({ wallet, name: values.names[wallet] || short(wallet) }))];
      const all = el('label', 'rc-check rc-all');
      const allBox = el('input');
      allBox.type = 'checkbox';
      allBox.checked = everyone.length > 0 && everyone.every(c => values.referrers.has(c.wallet));
      allBox.addEventListener('change', () => {
        everyone.forEach(c => allBox.checked ? values.referrers.add(c.wallet) : values.referrers.delete(c.wallet));
        renderPeople();
        changed();
      });
      all.append(allBox, el('span', '', 'All'));
      list.replaceChildren(all, ...everyone.map(person => {
        const label = el('label', 'rc-check');
        const box = el('input');
        box.type = 'checkbox';
        box.value = person.wallet;
        box.checked = values.referrers.has(person.wallet);
        box.addEventListener('change', () => {
          box.checked ? values.referrers.add(person.wallet) : values.referrers.delete(person.wallet);
          allBox.checked = everyone.every(c => values.referrers.has(c.wallet));
          changed();
        });
        label.title = person.wallet;
        label.append(box, el('span', '', person.name), el('small', '', short(person.wallet)));
        return label;
      }));
    };
    renderPeople();
    const adder = el('div', 'rc-inline');
    adder.append(nameInput, add, addButton);
    for (const input of [nameInput, add]) input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addButton.click(); } });
    body.append(list, adder, pill('✓', 'Done', done));
  });
  const moneyInput = (label, icon, initial, onValue) => {
    const a = currentAsset();
    const wrap = el('label', `rc-money${a.id === 'eth' ? ' is-eth' : ''}`);
    wrap.title = label;
    const input = el('input');
    input.inputMode = 'decimal';
    input.size = a.id === 'eth' ? 8 : 5;
    input.value = amountText(initial, a);
    input.setAttribute('aria-label', `${label} (${a.symbol})`);
    const hint = el('small', 'rc-usd', usd(initial));
    input.addEventListener('input', () => {
      const units = parseAssetAmount(input.value, a);
      input.classList.toggle('is-bad', units === null);
      if (units === null) { changed(); return; }
      hint.textContent = usd(units);
      onValue(units);
      changed();
    });
    if (icon) wrap.append(el('small', 'rc-field-name', label.replace(/ per musician$/, '')));
    if (icon) wrap.append(el('span', 'rc-icon', icon));
    wrap.append(el('span', 'rc-dollar', a.id === 'eth' ? 'Ξ' : '$'), input);
    if (a.id === 'eth') wrap.append(hint);
    return wrap;
  };
  let updateMath = () => {};
  let updateMatchPreview = () => {};
  let rerenderBudget = () => {};
  let rerenderGifts = () => {};
  let updateReserve = () => {};
  const currencyRow = row('💱', 'Currency', () => `${currentAsset().icon} ${currentAsset().symbol}`, (body, done) => {
    const choose = async to => {
      if (to !== values.asset) {
        say('⏳ ETH price…');
        rate = rate || await loadEthUsd();
        if (!rate) return say('⚠️ ETH price unavailable, try again', 'error');
        const from = values.asset;
        const c = config();
        const swap = units => convertCampaignUnits(units, from, to, rate);
        values.legAmounts = Object.fromEntries(Object.entries(values.legAmounts).map(([id, units]) => [id, swap(units)]));
        const reward = Object.values(values.legAmounts).reduce((total, units) => total + BigInt(units), 0n);
        values.budgetUnits = c.valid && reward > 0n ? (reward * BigInt(c.maxConversions)).toString() : swap(values.budgetUnits);
        values.gifts = values.gifts.map(gift => ({ ...gift, amountUnits: gift.amountUnits === '0' ? '0' : swap(gift.amountUnits) }));
        values.asset = to;
          fixQuote();
        picks.forEach(button => button.classList.toggle('is-on', button.textContent.includes(CAMPAIGN_ASSETS[to].symbol)));
        fund = null;
        say();
        rerenderBudget();
        rerenderGifts();
        changed();
        void refreshFund();
      }
      done();
    };
    const picks = Object.values(CAMPAIGN_ASSETS).map(a => {
      const button = pill(`${a.icon} ${a.symbol}`, `Run in ${a.symbol}`, () => choose(a.id));
      button.classList.toggle('is-on', a.id === values.asset);
      return button;
    });
    body.append(...picks);
  });
  const budgetText = () => {
    const c = config();
    return c.valid ? `${both(values.budgetUnits)} · ${c.maxConversions} × ${money(c.rewardUnits)} · 🗳 ${c.requiredVotes}`
      : `${money(values.budgetUnits)} · ⚠️ check breakdown`;
  };
  const budgetRow = row(currentAsset().icon, 'Budget', budgetText, (body, done) => {
    rerenderBudget = () => {
      const total = moneyInput('Total budget', '', values.budgetUnits, units => { values.budgetUnits = units; });
      total.classList.add('rc-total');
      const legs = el('div', 'rc-legs');
      legs.append(...MUSICIAN_REFERRAL_PILOT.rewardLegs.map(leg => moneyInput(`${LEG_LABELS[leg.id]} per musician`, LEG_ICONS[leg.id],
        values.legAmounts[leg.id], units => { values.legAmounts[leg.id] = units; })));
      const votes = el('label', 'rc-money rc-votes');
      votes.title = 'Votes each new musician casts';
      const votesInput = el('input');
      votesInput.type = 'number'; votesInput.min = 1; votesInput.max = 100; votesInput.value = values.requiredVotes;
      votesInput.setAttribute('aria-label', 'Votes required');
      votesInput.addEventListener('input', () => { values.requiredVotes = Number(votesInput.value); changed(); });
      votes.append(el('span', 'rc-icon', '🗳'), votesInput, el('small', 'rc-usd', 'votes'));
      const math = el('p', 'rc-math');
      updateMath = () => {
        const c = config();
        math.textContent = c.valid ? `${c.maxConversions} musicians × ${money(c.rewardUnits)}`
          : `⚠️ ${money(values.budgetUnits)} ÷ ${money(c.rewardUnits)} must be whole (max 100)`;
        math.dataset.tone = c.valid ? '' : 'error';
      };
      updateMath();
      const note = el('p', 'rc-help', 'Total budget is the cap. Each approved newcomer uses one complete split; unused slots spend nothing.');
      const match = el('p', 'rc-help');
      updateMatchPreview = () => {
        match.textContent = values.asset === 'eth' && values.fundMatchQuote
          ? `Per newcomer: Top10 ${formatAssetUnits(referralFundMatchUnits(values.legAmounts['dbusk-top10'], values.fundMatchQuote))} USDC · Playback ${formatAssetUnits(referralFundMatchUnits(values.legAmounts['dbusk-playback'], values.fundMatchQuote))} USDC, fixed at publication.`
          : 'Fund matches use the campaign currency; ETH matches fix their USDC value before publication.';
      };
      updateMatchPreview();
      const refreshQuote = pill('↻ Quote', 'Refresh and review the fixed ETH/USD match quote', async () => {
        rate = await loadEthUsd({ force: true });
        if (!rate) return say('ETH/USD quote unavailable; no campaign can be published with an unknown match value.', 'error');
        values.fundMatchQuote = null; fixQuote(); changed(); say('Quote updated. Review the USDC matches before Run.');
      });
      body.replaceChildren(note, total, legs, votes, math, match, refreshQuote, pill('✓', 'Done', done));
    };
    rerenderBudget();
  });
  const GIFT_HINTS = { participation: 'One approved newcomer earns it.', completion: 'Earned by converting referrers if all slots fill.', top: 'Most approved newcomers wins; tied winners each earn the basket.' };
  const giftOf = trigger => values.gifts.find(gift => gift.trigger === trigger);
  const giftsText = () => `${values.supporterRewards.length} Supporter DNFT${values.supporterRewards.length === 1 ? '' : 's'}${values.gifts.length ? ` · ${values.gifts.map(giftChip).join(' · ')}` : ''}${values.gifts.some(gift => gift.supporter && gift.trigger !== 'completion') ? '' : ' · 🎖 only if every slot fills'}`;
  const giftsRow = row('🎁', 'Gifts', giftsText, (body, done) => {
    const reserve = el('p', 'rc-math');
    rerenderGifts = () => {
      body.replaceChildren(...CAMPAIGN_GIFT_TRIGGERS.map(trigger => {
        const gift = giftOf(trigger);
        const line = el('div', 'rc-gift');
        line.title = CAMPAIGN_GIFT_LABELS[trigger];
        const toggle = el('label', 'rc-check rc-gift-on');
        const on = el('input');
        on.type = 'checkbox';
        on.checked = !!gift;
        on.setAttribute('aria-label', CAMPAIGN_GIFT_LABELS[trigger]);
        on.addEventListener('change', () => {
          if (on.checked) values.gifts.push({ trigger, amountUnits: '0', supporter: true });
          else values.gifts = values.gifts.filter(item => item.trigger !== trigger);
          rerenderGifts();
          changed();
        });
        toggle.append(on, el('span', 'rc-icon', CAMPAIGN_GIFT_ICONS[trigger]), el('span', '', trigger === 'top' ? 'Top referrer' : trigger === 'completion' ? 'Campaign filled' : 'Participation'));
        const options = el('div', 'rc-gift-options');
        if (gift) {
          const supporterLabel = el('label', 'rc-check');
          const supporter = el('input');
          supporter.type = 'checkbox';
          supporter.checked = !!gift.supporter;
          supporter.setAttribute('aria-label', `${trigger} Supporter DNFT gift`);
          supporter.addEventListener('change', () => {
            gift.supporter = supporter.checked;
            if (!gift.supporter && !gift.ensName && gift.amountUnits === '0') values.gifts = values.gifts.filter(item => item !== gift);
            changed();
          });
          supporterLabel.append(supporter, el('span', '', 'Supporter DNFT'));
          options.append(supporterLabel);

          const ensLabel = el('label', 'rc-check');
          const ensEnabled = el('input');
          ensEnabled.type = 'checkbox';
          ensEnabled.checked = !!gift.ensName;
          ensEnabled.setAttribute('aria-label', `${trigger} one-year ENS name gift`);
          ensEnabled.addEventListener('change', () => {
            gift.ensName = ensEnabled.checked
              ? { capAsset: 'eth', capUnits: '', minLength: ENS_NAME_GIFT_DEFAULT_MIN_LENGTH }
              : undefined;
            if (!gift.supporter && !gift.ensName && gift.amountUnits === '0') values.gifts = values.gifts.filter(item => item !== gift);
            rerenderGifts();
            changed();
          });
          ensLabel.append(ensEnabled, el('span', '', 'One-year .eth name'));
          options.append(ensLabel);
          if (gift.ensName) {
            const cap = el('input', 'rc-ens-cap');
            cap.type = 'number';
            cap.min = '0.000001';
            cap.max = '1';
            cap.step = '0.000001';
            cap.placeholder = 'Per-name cap (ETH)';
            cap.value = gift.ensName.capUnits
              ? formatAssetUnits(gift.ensName.capUnits, CAMPAIGN_ASSETS.eth).replace(/ ETH$/, '') : '';
            cap.setAttribute('aria-label', `Maximum mainnet ETH per ${trigger} ENS gift`);
            cap.addEventListener('change', () => {
              const capUnits = parseAssetAmount(cap.value, CAMPAIGN_ASSETS.eth);
              gift.ensName.capUnits = capUnits || '';
              changed();
            });
            const minLength = el('input', 'rc-ens-min-length');
            minLength.type = 'number';
            minLength.min = '5';
            minLength.max = '63';
            minLength.step = '1';
            minLength.value = String(gift.ensName.minLength || ENS_NAME_GIFT_DEFAULT_MIN_LENGTH);
            minLength.setAttribute('aria-label', `Minimum ENS name length for ${trigger} gift`);
            minLength.addEventListener('change', () => {
              gift.ensName.minLength = Number(minLength.value);
              changed();
            });
            const help = el('small', 'rc-help', 'Maximum 1 ETH per name. Mainnet ETH is paid separately from the Base campaign fund; choose the cap and minimum before publishing.');
            options.append(cap, minLength, help);
          }
        }
        line.append(toggle, el('small', 'rc-help', GIFT_HINTS[trigger]), options);
        return line;
      }), basketEditor(), reserve, pill('✓', 'Done', done));
      updateReserve();
    };
    updateReserve = () => {
      const valid = !!campaignGifts(values.gifts);
      const ensGift = values.gifts.find(gift => gift.ensName);
      let mainnetExposure = '';
      if (ensGift) {
        const c = config();
        if (c.valid && ensGift.ensName.capUnits && /^[1-9]\d*$/.test(ensGift.ensName.capUnits)) {
          const total = BigInt(ensGift.ensName.capUnits) * BigInt(c.maxConversions);
          mainnetExposure = ` · 🪪 worst case ${c.maxConversions} name${c.maxConversions === 1 ? '' : 's'} × ${ensNameGiftCapText(ensGift.ensName)} = ${formatAssetUnits(total, CAMPAIGN_ASSETS.eth)} mainnet ETH, plus gas (admin wallet; separate from Base funds)`;
        } else mainnetExposure = ' · 🪪 choose the per-name cap; mainnet ETH is funded separately by the admin';
      }
      reserve.textContent = !valid
        ? '⚠️ Each gift needs an amount or gift, and each campaign may include only one ENS name gift with a valid ETH cap.'
        : values.gifts.length ? `🔒 ${both(giftReserve())} set aside${mainnetExposure}` : '';
      reserve.dataset.tone = valid ? '' : 'error';
    };
    rerenderGifts();
  });
  function basketEditor() {
    const box = el('section', 'rc-basket');
    box.append(el('p', 'rc-help', 'Supporter basket · one of each DNFT per eligible referrer. After Run, lock copies in the shared NFT escrow from Payroll → 🔒 Escrow; winners are released from there and leftovers return after claims close. Without escrow they are sent from the admin wallet.'));
    for (const token of values.supporterRewards || []) {
      const line = el('div', 'rc-inline');
      const link = el('a', 'rc-chip', token.name || (supporterRewardKey(token) === supporterRewardKey()
        ? 'DecentBusking Supporter #75' : `Supporter #${token.tokenId}`));
      link.href = `https://basescan.org/token/${token.contract}?a=${token.tokenId}`;
      link.target = '_blank'; link.rel = 'noopener';
      line.append(link, pill('✕', `Remove Supporter #${token.tokenId}`, () => {
        if (values.supporterRewards.length === 1) return say('Keep at least one Supporter DNFT in the basket.', 'error');
        values.supporterRewards = values.supporterRewards.filter(item => supporterRewardKey(item) !== supporterRewardKey(token));
        rerenderGifts(); changed();
      }));
      box.append(line);
    }
    const contract = el('input'), tokenId = el('input'), name = el('input');
    contract.placeholder = 'Base ERC-1155 contract'; contract.setAttribute('aria-label', 'Supporter contract');
    tokenId.placeholder = 'Token ID'; tokenId.inputMode = 'numeric'; tokenId.setAttribute('aria-label', 'Supporter token ID');
    name.placeholder = 'Name (optional)'; name.maxLength = 100; name.setAttribute('aria-label', 'Supporter name');
    const add = pill('＋ Add DNFT', 'Add an owned Base Supporter DNFT', async () => {
      add.disabled = true;
      try {
        if (!isAdminWallet()) throw new Error('Connect the admin wallet');
        const candidate = { chainId: 8453, contract: contract.value.trim(), tokenId: tokenId.value.trim(), quantity: 1,
          ...(name.value.trim() ? { name: name.value.trim() } : {}) };
        const next = campaignSupporterRewards([...values.supporterRewards, candidate]);
        if (!next) throw new Error('Choose distinct Base ERC-1155 DNFTs, up to eight');
        const token = new window.ethers.Contract(candidate.contract, SUPPORTER_REWARD_ABI, getBaseReadProvider());
        if (!await token.supportsInterface('0xd9b67a26') || await token.balanceOf(window._wallet.address, candidate.tokenId) < 1n) {
          throw new Error('This must be an ERC-1155 token held by the admin wallet on Base');
        }
        values.supporterRewards = next;
        rerenderGifts(); changed(); say('DNFT added to the basket.');
      } catch (error) { say(error.shortMessage || error.message, 'error'); }
      finally { add.disabled = false; }
    });
    box.append(contract, tokenId, name, add);
    return box;
  }
  function changed() {
    updateMath(); updateMatchPreview(); updateReserve(); renderInfo();
    currencyRow.refresh(); budgetRow.refresh(); giftsRow.refresh(); peopleRow.refresh();
    check();
  }
  const allocation = el('p', 'rc-allocation');
  const fundRow = row('🏦', 'Fund', () => fund?.exists ? `${REFERRALS_FUND} · ${money(fund.available)} free` : REFERRALS_FUND);
  rows.append(titleRow.wrap, dateRow('🟢', 'Start', 'startsAt').wrap, dateRow('🏁', 'End', 'endsAt').wrap,
    dateRow('⏳', 'Claims close', 'claimDeadline').wrap, peopleRow.wrap, currencyRow.wrap, budgetRow.wrap,
    ...(!viewing || values.gifts.length ? [giftsRow.wrap] : []), fundRow.wrap, allocation);

  const footer = el('footer', 'rc-foot');
  const matchNotice = el('p', 'rc-match-notice');
  const runButton = el('button', 'rc-run', '▶ Run Campaign');
  runButton.type = 'button';
  if (viewing) {
    allocation.remove();
    const stats = el('div', 'rc-stats');
    stats.append(el('span', '', `🎯 ${campaign.remainingAwards ?? '—'} open`),
      el('span', '', `✅ ${campaign.qualifiedConversions ?? 0} converted`),
      el('span', '', `💸 ${money(campaign.paidUnits || 0)} paid`));
    rows.append(stats);
    if (campaign.gifts?.length) rows.append(giftAwardsView());
    const manage = pill('⚙ Manage', 'Edit terms, attribution and announcements', () => {
      dialog.close();
      openPromotionCalendarEditor({ startsAt: campaign.startsAt, endsAt: campaign.endsAt,
        campaignId: campaign.id, template: campaign.template, compact: true });
    });
    const payouts = pill('💸 Payouts', 'Review and pay claims in Payroll → Campaign payouts', () => openCampaignPayouts(payouts));
    payouts.dataset.manageClaims = campaign.id;
    footer.append(payouts, manage);
  } else footer.append(matchNotice, runButton);

  function giftAwardsView() {
    const box = el('div', 'rc-gift-awards');
    let current = campaign;
    const adminCommand = async c => signedPromotionCommand({ ...c, revision: (await fetchPromotionsState()).revision });
    const act = async (button, work) => {
      button.disabled = true;
      try {
        const next = await work();
        current = (next?.campaigns || (await fetchPromotionsState()).campaigns).find(c => c.id === campaign.id) || current;
        say('🎉', 'info');
        render();
        box.classList.remove('is-pop'); void box.offsetWidth; box.classList.add('is-pop');
        document.dispatchEvent(new CustomEvent('promotions-changed', { detail: { campaign: current } }));
      } catch (error) {
        const message = error.shortMessage || error.message;
        try {
          const refreshed = await fetchPromotionsState();
          current = refreshed.campaigns.find(c => c.id === campaign.id) || current;
          render();
          say(message, 'error');
        } catch (refreshError) {
          say(`${message}; refresh failed: ${refreshError.message}`, 'error');
          button.disabled = false;
        }
      }
    };
    const render = () => {
      const items = [];
      if (!current.giftAwards) {
        items.push(...current.gifts.map(gift => el('span', 'rc-chip', giftChip(gift))));
        const ready = Date.now() >= Date.parse(current.claimDeadline) || current.remainingAwards === 0;
        if (isAdminWallet()) {
          const award = pill('🎁 Award', ready ? 'Pick gift winners' : 'Opens when the campaign fills or claims close');
          award.disabled = !ready;
          award.addEventListener('click', () => act(award, () => adminCommand({ action: 'award-gifts', campaignId: current.id })));
          items.push(award);
        }
      } else if (!current.giftAwards.length) items.push(el('span', 'rc-chip', '🎁 no winners'));
      else items.push(...current.giftAwards.map(award => {
        const line = el('span', 'rc-chip rc-award');
        line.title = `${CAMPAIGN_GIFT_LABELS[award.trigger]} · ${award.wallet}`;
        line.append(el('span', '', `${CAMPAIGN_GIFT_ICONS[award.trigger]} ${nameOf(award.wallet)} ${award.amountUnits !== '0' ? money(award.amountUnits) : award.ensName ? '🪪' : '🎖'}`));
        if (award.ensName) {
          const ens = award.ensName;
          line.append(el('span', 'rc-ens-gift-status', ensGiftStatusText(ens)));
          if (isAdminWallet() && ens.status === 'chosen') {
            const approve = pill('✓ Approve name', `Approve ${ens.name} after reviewing the recipient and current ENS price`);
            approve.addEventListener('click', () => act(approve, () => adminCommand({
              action: 'approve-ens-name', campaignId: current.id, giftId: award.id, wallet: award.wallet,
            })));
            const reject = pill('↻ Request new name', `Reject ${ens.name}; recipient may choose another name`);
            reject.addEventListener('click', () => {
              const reason = prompt('Why should the recipient choose a different ENS name?');
              if (!reason?.trim()) return;
              void act(reject, () => adminCommand({ action: 'reject-ens-name', campaignId: current.id,
                giftId: award.id, wallet: award.wallet, reason }));
            });
            line.append(approve, reject);
          } else if (isAdminWallet() && ['approved', 'prepared', 'committed'].includes(ens.status)) {
            const register = pill('🪪 Register name', 'Commit, wait for the ENS anti-front-running delay, then register on Ethereum mainnet');
            register.addEventListener('click', () => act(register, () => runEnsGiftRegistration({
              campaign: current, award, command: adminCommand, adminAddress: window._wallet?.address,
              onStatus: message => say(message, 'info'),
            })));
            line.append(register);
            if (ens.status === 'prepared') {
              const hash = el('input', 'rc-gift-hash');
              hash.placeholder = 'Mainnet commit tx hash';
              hash.setAttribute('aria-label', `Ethereum commit transaction hash for ${ens.name}`);
              const reconcileCommit = pill('↻ Record commit', 'Verify and record a confirmed Ethereum mainnet ENS commit');
              reconcileCommit.addEventListener('click', () => act(reconcileCommit, () => adminCommand({
                action: 'record-ens-commit', campaignId: current.id, giftId: award.id,
                wallet: award.wallet, txHash: hash.value.trim(),
              })));
              line.append(hash, reconcileCommit);
            }
            if (ens.status === 'committed') {
              const hash = el('input', 'rc-gift-hash');
              hash.placeholder = 'Mainnet registration tx hash';
              hash.setAttribute('aria-label', `Ethereum registration transaction hash for ${ens.name}`);
              const reconcileRegistration = pill('↻ Verify registration', 'Verify ownership and address resolution from a confirmed mainnet registration');
              reconcileRegistration.addEventListener('click', () => act(reconcileRegistration, () => adminCommand({
                action: 'record-ens-registration', campaignId: current.id, giftId: award.id,
                wallet: award.wallet, txHash: hash.value.trim(),
              })));
              line.append(hash, reconcileRegistration);
            }
            if (['prepared', 'committed'].includes(ens.status)) {
              const reset = pill('↻ Reset ENS commit', 'Reset only if the commit was never broadcast or its on-chain window expired');
              reset.addEventListener('click', () => act(reset, () => adminCommand({
                action: 'reset-ens-commit', campaignId: current.id, giftId: award.id, wallet: award.wallet,
              })));
              line.append(reset);
            }
          }
          if (ens.status === 'delivered') {
            const receipt = el('a', '', `✅ expires ${new Date(ens.expiresAt).toLocaleDateString()}`);
            receipt.href = `https://etherscan.io/tx/${ens.registerTxHash}`;
            receipt.target = '_blank'; receipt.rel = 'noopener';
            line.append(receipt);
          }
        } else if (award.status === 'paid') {
          const receipt = el('a', '', '✅');
          receipt.href = `https://basescan.org/tx/${award.txHash}`;
          receipt.target = '_blank'; receipt.rel = 'noopener';
          receipt.setAttribute('aria-label', 'Payment receipt');
          line.append(receipt);
        } else if (award.status === 'supporter-only') line.append(el('span', '', '🎖'));
        else if (isAdminWallet() && award.status === 'approved') {
          const send = pill('🎁 Send', 'Send this gift from your wallet');
          send.addEventListener('click', () => act(send, async () => {
            await sendCampaignGift({ campaign: current, award, snapshot: await fetchPromotionsState(), command: adminCommand, status });
            return null;
          }));
          line.append(send);
        } else if (isAdminWallet()) {
          const hash = el('input', 'rc-gift-hash');
          hash.value = award.txHash || '';
          hash.placeholder = 'Tx hash';
          hash.setAttribute('aria-label', `Transaction hash for ${nameOf(award.wallet)} gift`);
          const reconcile = pill('↻', 'Reconcile gift payment');
          reconcile.addEventListener('click', () => act(reconcile, () => reconcileCampaignGift({
            campaign: current, award, command: adminCommand, txHash: hash.value })));
          const release = pill('↩', 'Release only if wallet history confirms no payment was broadcast');
          release.addEventListener('click', () => {
            if (!confirm('Inspect the admin wallet history. Confirm only if no gift payment was broadcast; otherwise reconcile its hash.')) return;
            const reason = prompt('Record why wallet history confirms no gift payment was broadcast:');
            if (!reason?.trim()) return;
            void act(release, () => releaseCampaignGiftPreparation({ campaign: current, award, command: adminCommand, reason }));
          });
          line.append(hash, reconcile, release);
        } else line.append(el('span', '', '⏳'));
        return line;
      }));
      box.replaceChildren(el('span', 'rc-icon', '🎁'), ...items);
    };
    render();
    return box;
  }
  function check() {
    if (viewing) return true;
    let message = '', tone = 'info', ok = false;
    const c = config();
    const need = required();
    const gifts = giftReserve();
    const ready = fund && !fund.error && fund.asset === values.asset;
    const shortfall = ready && need > fund.available ? need - fund.available : 0n;
    if (!c.valid) { message = '⚠️ Fix the budget breakdown'; tone = 'error'; }
    else if (dialog.querySelector('.rc-money input.is-bad')) { message = 'Correct the invalid amount before Run.'; tone = 'error'; }
    else if (values.asset === 'eth' && (!values.fundMatchQuote ||
        Math.abs(Date.now() - Date.parse(values.fundMatchQuote.quotedAt)) > 300000)) {
      message = 'Refresh the quote in Budget and review the fixed USDC matches before Run.'; tone = 'error';
    }
    else if (values.asset === 'eth' && ['dbusk-top10', 'dbusk-playback'].some(id =>
        BigInt(values.legAmounts[id]) > 0n && BigInt(referralFundMatchUnits(values.legAmounts[id], values.fundMatchQuote)) < 10000n)) {
      message = 'Each positive fund share must match at least one USDC cent.'; tone = 'error';
    }
    else if (!campaignGifts(values.gifts)) { message = '⚠️ Check the gift options; each campaign may include one ENS name gift with a valid per-name ETH cap.'; tone = 'error'; }
    else if (fund?.error) { message = `⚠️ ${fund.error}`; tone = 'error'; }
    else if (!ready) message = '⏳ Checking fund…';
    else if (!fund.supportsSettlement) { message = 'Campaign publication is paused until the new matching/basket backend is deployed. Do not use the older Run button.'; tone = 'error'; }
    else if (values.gifts.some(gift => gift.ensName) && !fund.supportsEnsGifts) { message = 'Campaign publication is paused until Ethereum mainnet ENS gift verification is available.'; tone = 'error'; }
    else if (!fund.exists || !fund.active) { message = `🏦 Create or restore ${REFERRALS_FUND} in Admin Community Calendar → Fund Allocations`; tone = 'error'; }
    else {
      const giftNote = gifts > 0n ? ` incl. 🎁 ${money(gifts)}` : '';
      message = shortfall > 0n
        ? `Allocating ${both(need)}${giftNote} of ${money(fund.available)} · ${money(shortfall)} more will be deposited from your wallet`
        : `Allocating ${both(need)}${giftNote} of ${money(fund.available)} in ${REFERRALS_FUND}`;
      ok = true;
      if (values.asset === 'eth') {
        message += ` · Fixed USDC per success: Top10 ${formatAssetUnits(referralFundMatchUnits(c.amounts['dbusk-top10'], values.fundMatchQuote))}, Playback ${formatAssetUnits(referralFundMatchUnits(c.amounts['dbusk-playback'], values.fundMatchQuote))}. No automatic swap.`;
      }
    }
    allocation.textContent = message;
    allocation.dataset.tone = tone;
    runButton.textContent = ok && shortfall > 0n ? `▶ Fund ${money(shortfall)} & Run` : '▶ Run Campaign';
    runButton.disabled = busy || !ok;
    runButton.title = message;
    matchNotice.textContent = fund && !fund.error && !fund.supportsSettlement
      ? 'Publication blocked: matching backend update required.'
      : c.valid && (values.asset !== 'eth' || values.fundMatchQuote)
        ? `USDC match / newcomer · 🏆 ${formatAssetUnits(values.asset === 'eth' ? referralFundMatchUnits(c.amounts['dbusk-top10'], values.fundMatchQuote) : c.amounts['dbusk-top10'])} · 📻 ${formatAssetUnits(values.asset === 'eth' ? referralFundMatchUnits(c.amounts['dbusk-playback'], values.fundMatchQuote) : c.amounts['dbusk-playback'])}. Fixed at publication; no automatic swap.`
        : 'Review the budget and ETH/USD quote before publication.';
    fundRow.refresh();
    return ok;
  }
  async function refreshFund() {
    const asset = currentAsset();
    let next;
    try { next = await readReferralFund(required(), asset); }
    catch (error) { next = { asset: asset.id, error: error.shortMessage || error.message || 'Fund check unavailable' }; }
    if (asset.id === values.asset) fund = next;
    if (dialog.isConnected) { budgetRow.refresh(); check(); }
  }
  runButton.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    runButton.disabled = true;
    try {
      if (!isAdminWallet()) throw new Error('Connect the admin wallet');
      const w = await promotionWallet();
      const payload = referralCampaignPayload({ ...values, referrers: [...values.referrers] });
      await refreshFund();
      if (fund.error || !fund.exists || !fund.active) throw new Error(fund.error || `Create ${REFERRALS_FUND} first`);
      if (!fund.supportsSettlement) throw new Error('The worker does not yet support verified fund matches and DNFT baskets');
      if (payload.gifts.some(gift => gift.ensName) && !fund.supportsEnsGifts) {
        throw new Error('The worker does not yet support verified Ethereum mainnet ENS gifts');
      }
      for (const reward of payload.supporterRewards) {
        const token = new w.ethers.Contract(reward.contract, SUPPORTER_REWARD_ABI, w.signer);
        if (!await token.supportsInterface('0xd9b67a26') || await token.balanceOf(w.address, reward.tokenId) < 1n) {
          throw new Error(`Admin wallet must hold the ERC-1155 Supporter #${reward.tokenId} before publication`);
        }
      }
      if (fund.shortfall > 0n && values.asset === 'eth') {
        const router = new w.ethers.Contract(REFERRAL_ROUTER_ADDRESS, ROUTER_ABI, w.signer);
        say(`🦊 Deposit ${money(fund.shortfall)}`);
        await w.check();
        const tx = await router.fundNative(w.ethers.id(REFERRALS_FUND), { value: fund.shortfall });
        say('⏳ Depositing…');
        if ((await tx.wait())?.status !== 1) throw new Error('ETH deposit did not confirm');
        await w.check();
        await refreshFund();
        if (fund.shortfall > 0n) throw new Error('Deposit confirmed but the fund still reads short; refresh and retry');
      } else if (fund.shortfall > 0n) {
        await depositSettlementUsdc({
          router: new w.ethers.Contract(REFERRAL_ROUTER_ADDRESS, ROUTER_ABI, w.signer),
          token: new w.ethers.Contract(PROMOTIONS_USDC, TOKEN_ABI, w.signer),
          signer: w.signer, owner: w.address, fundId: w.ethers.id(REFERRALS_FUND), amountUnits: fund.shortfall,
          onStep: text => say(`🦊 ${text}`),
        });
        await refreshFund();
        if (fund.shortfall > 0n) throw new Error('Deposit confirmed but the fund still reads short; refresh and retry');
      }
      say('✍️ Sign to run');
      const result = await signedPromotionCommand({ action: 'run', revision: fund.revision, campaign: payload });
      const ran = (result.campaigns || []).filter(c => c.template === MUSICIAN_REFERRAL_PILOT.template && c.status === 'published')
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
      dialog.close();
      document.dispatchEvent(new CustomEvent('promotions-changed', { detail: { campaign: ran } }));
      onRan(ran);
    } catch (error) {
      say(error.shortMessage || error.message, 'error');
    } finally {
      busy = false;
      check();
    }
  });

  heading.textContent = viewing ? campaign.title : titleText();
  dialog.append(header, info, rows, status, footer);
  document.body.append(dialog);
  dialog.addEventListener('close', () => { dialog.remove(); if (openDialog === dialog) openDialog = null; }, { once: true });
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    dialog.close();
  });
  dialog.showModal();
  if (anchor && innerWidth > 640) {
    dialog.style.inset = 'auto';
    dialog.style.margin = '0';
    const width = dialog.getBoundingClientRect().width;
    const height = parseFloat(getComputedStyle(dialog).maxHeight) || 560;
    dialog.style.left = `${Math.min(Math.max(12, anchor.x - width / 2), innerWidth - width - 12)}px`;
    dialog.style.top = `${Math.min(Math.max(12, anchor.y - 40), innerHeight - height - 12)}px`;
  }
  check();
  if (!viewing) void refreshFund();
  if (currentAsset().id === 'eth' && !rate) void loadEthUsd().then(value => { rate = value; fixQuote(); if (dialog.isConnected) changed(); });
  void loadReferralContributors().then(list => {
    contributors.splice(0, contributors.length, ...list);
    renderPeople();
    peopleRow.refresh();
  });
  return dialog;
}
