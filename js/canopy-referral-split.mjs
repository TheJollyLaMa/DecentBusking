// Vendored verbatim by the Canopy editor. No wallet, network or worker dependencies.
export const CANOPY_REFERRAL_SPLIT = 'canopy-supporter-referral-v2';
export const CANOPY_REFERRAL_GIFT = Object.freeze({ chainId: 8453,
  contract: '0xe63ec9f8228720baac2fd528c0a6d06b3dc5439b', tokenId: '79', quantity: 1 });

// Optional one-year recipient-owned .eth name per #79 recipient, capped per name in wei (at most 1 ETH).
export function canopyEnsGiftConfig(value) {
  const minLength = value?.minLength ?? 5;
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.capAsset !== 'eth' ||
      typeof value.capUnits !== 'string' || !/^[1-9]\d{0,29}$/.test(value.capUnits) || BigInt(value.capUnits) > 10n ** 18n ||
      !Number.isSafeInteger(minLength) || minLength < 5 || minLength > 63) {
    throw new Error('ENS name gift needs a positive ETH cap up to 1 ETH per name and a 5–63 character minimum');
  }
  return { capAsset: 'eth', capUnits: value.capUnits, minLength };
}

export function supporterReferralSplitConfig(c) {
  if (c.template !== 'supporter-referral' || c.qualificationVersion !== CANOPY_REFERRAL_SPLIT ||
      c.asset !== 'eth' || c.fund !== undefined && c.fund !== 'dcanopy-referral' ||
      c.application !== undefined && c.application !== 'decentcanopy') throw new Error('Use the Canopy split ETH referral offer');
  if (!Number.isSafeInteger(c.maxAwards) || c.maxAwards < 1 || c.maxAwards > 10000) throw new Error('Award cap must be 1–10000');
  for (const [rate, budget] of [[c.rewardUnits, c.budgetUnits], [c.creatorRewardUnits, c.creatorBudgetUnits]]) {
    if (typeof rate !== 'string' || !/^[1-9]\d{0,20}$/.test(rate) || BigInt(rate) > 100n * 10n ** 18n ||
        budget !== String(BigInt(rate) * BigInt(c.maxAwards))) throw new Error('Each ETH budget must equal its positive fixed wei reward × award cap (maximum 100 ETH per reward)');
  }
  const [gift] = Array.isArray(c.supporterRewards) ? c.supporterRewards : [];
  if (c.supporterRewards?.length !== 1 || !gift || gift.chainId !== 8453 || typeof gift.contract !== 'string' ||
      gift.contract.toLowerCase() !== CANOPY_REFERRAL_GIFT.contract || gift.tokenId !== '79' || gift.quantity !== 1 ||
      Object.keys(gift).some(k => !['chainId', 'contract', 'tokenId', 'quantity', 'name'].includes(k)) ||
      c.extraRewards !== undefined && (!Array.isArray(c.extraRewards) || c.extraRewards.length) ||
      c.gifts !== undefined && (!Array.isArray(c.gifts) || c.gifts.length)) {
    throw new Error('The creator gift must be exactly one Base Canopy Supporter #79; no other rewards');
  }
  if (c.referrerGift !== undefined && typeof c.referrerGift !== 'boolean') throw new Error('Referrer gift must be true or false');
  if (c.canopyReferrers !== undefined && typeof c.canopyReferrers !== 'boolean') throw new Error('Canopy-wide referrers must be true or false');
  const wallets = c.curatedReferrers === undefined ? [] : c.curatedReferrers;
  if (!Array.isArray(wallets) || wallets.length > 50 || wallets.some(w =>
    typeof w !== 'string' || !/^0x[0-9a-f]{40}$/.test(w) || /^0x0{40}$/.test(w)) ||
    new Set(wallets).size !== wallets.length) throw new Error('Choose up to 50 distinct lowercase referrer wallets');
  return { application: 'decentcanopy', template: 'supporter-referral', qualificationVersion: CANOPY_REFERRAL_SPLIT,
    fund: 'dcanopy-referral', asset: 'eth', maxAwards: c.maxAwards, rewardUnits: c.rewardUnits, budgetUnits: c.budgetUnits,
    creatorRewardUnits: c.creatorRewardUnits, creatorBudgetUnits: c.creatorBudgetUnits, curatedReferrers: [...wallets],
    extraRewards: [], supporterRewards: [{ ...CANOPY_REFERRAL_GIFT }], ...(c.referrerGift ? { referrerGift: true } : {}),
    ...(c.canopyReferrers ? { canopyReferrers: true } : {}),
    ...(c.ensNameGift !== undefined ? { ensNameGift: canopyEnsGiftConfig(c.ensNameGift) } : {}) };
}

// Copies of #79 an offer can owe: one per new creator, plus one per referrer when referrerGift is set.
export const splitGiftCopies = c => c.maxAwards * (c.referrerGift ? 2 : 1);

function eth(units) {
  const digits = units.padStart(19, '0'), fraction = digits.slice(-18).replace(/0+$/, '');
  return `${digits.slice(0, -18)}${fraction ? `.${fraction}` : ''} ETH`;
}

function ensGiftTerms(config) {
  const gift = config.ensNameGift;
  if (!gift) return '';
  const copies = splitGiftCopies(config);
  return ` ENS name gift: each wallet that receives #79 from this offer may accept one year of its own .eth name (ENSIP-15 normalised, ${gift.minLength}+ characters, up to ${eth(gift.capUnits)} per name) or decline it; at most ${copies} ${copies === 1 ? 'name' : 'names'}, worst case ${eth(String(BigInt(gift.capUnits) * BigInt(copies)))} plus mainnet gas from the steward's separate wallet. After steward approval the steward wallet registers it on Ethereum mainnet through the official ENS ETHRegistrarController with the recipient's wallet as owner and address record; DecentCanopy never holds it. Premium or over-cap names are not covered, a name taken before registration must be chosen again, and renewal after one year is the owner's responsibility. Mainnet is used only for this gift; payouts stay on Base.`;
}

// canopyReferrers offers enrol each referrer when a new creator joins through their link; older offers keep their exact text.
function referrerTerms(config) {
  if (!config.canopyReferrers) return `${config.curatedReferrers.length ? 'Only the published curated referrers may refer.' : 'A registered participant may refer.'} Both parties must accept the published terms before claiming.`;
  return `Any creator with a published Canopy profile${config.curatedReferrers.length ? ', and each published curated referrer,' : ''} may refer. Referrers need no sign-up: a referrer is enrolled automatically when a new creator joins through their link, and the new creator accepts these terms when joining.`;
}

export function supporterReferralSplitTerms(c) {
  const config = supporterReferralSplitConfig(c);
  const custody = c.giftEscrow ? 'ETH is earmarked, not escrowed. NFT gifts lock in Base escrow before activation.' : 'Funds and inventory are earmarked, not escrowed.';
  return `${config.maxAwards} approved referrals maximum. Join through your recorded referrer before Canopy onboarding. Publish a wallet-signed creator profile and first project, then register and mint your first approved project-bound Supporter series on Base within the offer window. Prior Busking participation or payment is not disqualifying. No self-referrals, repeated Canopy referrals or reused mints. ${referrerTerms(config)} Per approval, dcanopy-referral pays ${eth(config.rewardUnits)} to the referrer and ${eth(config.creatorRewardUnits)} separately to the new creator. ${config.referrerGift ? `Each new creator receives one Base DecentCanopy Supporter #79 (${CANOPY_REFERRAL_GIFT.contract}), and each referrer receives one #79 per offer however many referrals they bring.` : `Only the new creator receives one Base DecentCanopy Supporter #79 (${CANOPY_REFERRAL_GIFT.contract}).`} ETH amounts are fixed; no other rewards or USD value are promised. ${custody} Steward review of identity, public evidence and disputes, then separate owner-authorized deliveries, are required. Wallets, attribution and receipts are public on IPFS and Base; do not submit private data.${ensGiftTerms(config)}`;
}
