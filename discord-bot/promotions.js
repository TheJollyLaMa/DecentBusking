import { randomBytes, randomUUID } from 'node:crypto';
import { promotionIdentities } from './promotions-identity.js';
import { promotionMigrationItems } from './promotions-migration-evidence.js';
import { Contract, Interface, id, verifyMessage, isAddress, ensNormalize } from 'ethers';
import { PAYMENT_EVENT_ABI } from './payment-ledger.js';
import { currentPayrollPeriod } from '../js/payroll-week.mjs';
import { PROMOTIONS_FUND, REFERRALS_FUND, referralCampaignTitle, PROMOTIONS_USDC, PROMOTIONS_ROUTER_ABI, PROMOTION_TEMPLATES, PROMOTION_ACTIVITY_WINDOWS,
  MUSICIAN_REFERRAL_PILOT, isMusicianReferralCampaign, CAMPAIGN_ASSETS, campaignAsset, configuredOmmmAsset, campaignGifts, campaignGiftReserveUnits,
  campaignGiftWinners, musicianReferralLegs, musicianReferralConfig, SUPPORTER_REWARD, SUPPORTER_REWARD_ABI,
  campaignSupporterRewards, supporterRewardKey, REFERRAL_SETTLEMENT_VERSION, referralFundMatchUnits, referralFundMatchQueue, referralSettlementTerms,
  REFERRAL_SETTLEMENT_VERSIONS, REFERRAL_MIXED_SETTLEMENT_VERSION, isMixedAssetReferral, referralLegAssets,
  referralLegAsset, referralAssetRewards, campaignAssetBudgets, referralSupporterRewards, referralSupporterCount,
  referralSupporterOutstanding, expandedReferralCampaign,
  isPromotionsFund, promotionAnnouncementDraft, promotionAuthorization, promotionWorkReference, promotionLink, pinnerPanelLink,
  PINNER_PROMOTION_DRAFT, PINNER_CAMPAIGN_VERSION, pinnerPromotionAmounts, pinnerCampaignAmounts, pinnerCampaignTerms, pinnerExtraRewards,
  campaignExtraRewards, rewardAsset, ensNameGiftConfig, ENS_NAME_GIFT_DEFAULT_MIN_LENGTH,
  PINNER_CAMPAIGN_FUND, campaignFundFor, campaignRewardAmounts,
  CANOPY_APPLICATION, CANOPY_CAMPAIGN_FUNDS, CANOPY_REFERRAL_VERSION, pinnerCampaignFund, supporterReferralTerms,
  promotionSupporterRewards, pinnerCampaignFullDays } from '../js/promotions.mjs';
import { newYorkDayPeriod } from '../js/payroll-week.mjs';
import { FIRST_PROJECT_VERSION, FIRST_PROJECT_FUND, validateFirstProjectCampaign } from './first-project.js';
import { CANOPY_REFERRAL_SPLIT, supporterReferralSplitConfig, splitGiftCopies } from '../js/canopy-referral-split.mjs';
import { validNewcomerWitness } from './canopy-campaigns.js';
import { isSplitReferral, awardWallet, giftWallets, validSplitQualification, validSplitJournal, inviterAtJoin,
  referralTerms, sizeCanopyReferral, expansionSize, validExpansion, validCanopyReferrer } from './canopy-referral-policy.js';
import { NFT_ESCROW, NFT_ESCROW_ABI, nftEscrowLabel, supporterWorkLabel } from '../js/nft-escrow.mjs';
import { ENS_GIFT_DURATION_SECONDS, ENS_GIFT_STATUSES } from '../js/ens-name-gift.mjs';

const address = value => {
  if (!isAddress(value) || /^0x0{40}$/i.test(value)) throw new Error('A valid nonzero wallet is required');
  return value.toLowerCase();
};
const text = (value, label, max = 2000) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`${label} is required (max ${max} characters)`);
  return value.trim();
};
// The name a referred newcomer was invited as is public member state: short, trimmed and inert.
const validInvitedAs = value => typeof value === 'string' && value === value.trim() && value.length >= 1 && value.length <= 60 &&
  !/[\p{Cc}<>]/u.test(value);
const ONE_PERSON_ONE_REFERRAL = 'Counted with the first join: one person, one referral';
const countedWithFirstJoin = (state, claim) =>
  !!state.members.find(m => m.campaignId === claim.campaignId && m.wallet === claim.subjectWallet)?.sameAs;
const units = value => {
  if (!/^[1-9]\d{0,29}$/.test(String(value))) throw new Error('Invalid positive reward units');
  return String(value);
};
const timestamp = (value, label) => {
  const raw = text(value, label, 40);
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.exec(raw);
  if (!parts) throw new Error(`${label} must include an explicit timezone`);
  const [year, month, day, hour, minute] = parts.slice(1, 6).map(Number);
  const second = parts[6] ? Number(parts[6]) : 0;
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day ||
      hour > 23 || minute > 59 || second > 59 || !Number.isFinite(Date.parse(raw))) {
    throw new Error(`Invalid ${label.toLowerCase()}`);
  }
  return new Date(raw).toISOString();
};
const statuses = new Set(['draft', 'published', 'paused', 'closed', 'archived']);
const ensGiftLabel = (input, minLength) => {
  const label = String(input || '').trim().replace(/\.eth$/i, '');
  if (!label || label.includes('.') || [...label].length < minLength || [...label].length > 63 || ensNormalize(label) !== label) {
    throw new Error(`Choose one ENSIP-15 normalized name of ${minLength}–63 characters`);
  }
  return label;
};
const ENS_APPROVAL_FIELDS = Object.freeze(['approvedAt', 'approvedBy', 'approvedPriceWei', 'maxValueWei', 'commitment', 'preparedAt',
  'commitTxHash', 'commitBlockNumber', 'commitBlockHash', 'committedAt', 'registerTxHash', 'registrationBlockNumber',
  'registrationBlockHash', 'deliveredAt', 'expiresAt', 'owner']);
const CANOPY_ENS_FIELDS = new Set(['capAsset', 'capUnits', 'minLength', 'status', 'history', 'label', 'name', 'chosenAt',
  'declinedAt', ...ENS_APPROVAL_FIELDS]);
const CANOPY_ENS_AWARD_FIELDS = new Set(['id', 'wallet', 'source', 'createdAt', 'grantedBy', 'ensName']);
const CANOPY_ENS_GIFT_ID = 'ens-name';
export const CANOPY_ENS_GIFT_VERSION = 'canopy-ens-gift-v1';
export const CANOPY_DIRECT_ENS_GIFT_VERSION = 'canopy-direct-ens-gift-v1';
// Steward .eth gifts outside any campaign live in the top-level ensGifts list.
const DIRECT_ENS_GIFT_ID = /^ens-[0-9a-f]{16}$/;
const DIRECT_ENS_GIFT_FIELDS = new Set(['id', 'wallet', 'application', 'source', 'createdAt', 'grantedBy', 'note', 'ensName']);
const ENS_GIFT_OPEN = status => !['delivered', 'declined'].includes(status);
// Statuses that commit the steward to (or record) a mainnet registration.
const ENS_REGISTERING = Object.freeze(['approved', 'prepared', 'committed']);
const held = claim => ['approved', 'payment-pending', 'paid'].includes(claim.status);
export const AUTO_ENROLLMENT_VERSION = 'auto-enroll-v1';
const unpaidReservedUnits = (claim, campaign, assetId) => claim.legs
  ? claim.legs.filter(leg => !assetId || referralLegAsset(campaign, leg.id).id === assetId)
    .filter(leg => leg.match ? leg.match.source.status !== 'paid' : leg.status !== 'paid')
    .reduce((total, leg) => total + BigInt(leg.amountUnits), 0n)
  : claim.status === 'paid' ? 0n : BigInt(claim.amountUnits);
const sourcePaidUnits = (claim, campaign, assetId) => claim.legs
  ? claim.legs.filter(leg => !assetId || referralLegAsset(campaign, leg.id).id === assetId)
    .filter(leg => leg.match ? leg.match.source.status === 'paid' : leg.kind === 'wallet' && leg.status === 'paid')
    .reduce((total, leg) => total + BigInt(leg.amountUnits), 0n)
  : claim.status === 'paid' ? BigInt(claim.amountUnits) : 0n;
const paymentTargets = next => [
  ...next.claims.flatMap(claim => [claim, ...(claim.legs || []).flatMap(leg => [leg, ...(leg.match ? [leg.match.source, leg.match.deposit] : [])])]),
  ...next.campaigns.flatMap(campaign => [...(campaign.giftAwards || []), ...(campaign.bonusAwards || []), ...(campaign.supporterToken?.deliveries || [])]),
];
function validateReferralSettlement(campaign) {
  if (campaign.template === 'pinner' && campaign.qualificationVersion === PINNER_CAMPAIGN_VERSION) return;
  if (!isMusicianReferralCampaign(campaign)) {
    if (campaign.settlementVersion !== undefined || campaign.fundMatchQuote !== undefined || campaign.settlementWallet !== undefined) {
      throw new Error('Referral settlement terms are only supported by musician-referral campaigns');
    }
    return;
  }
  if (campaign.settlementVersion === undefined) {
    if (campaign.supporterRewards !== undefined || campaign.fundMatchQuote !== undefined || campaign.settlementWallet !== undefined) {
      throw new Error('New referral settlement terms require a supported version');
    }
    return;
  }
  if (!isMusicianReferralCampaign(campaign) || !REFERRAL_SETTLEMENT_VERSIONS.includes(campaign.settlementVersion) ||
      !referralSupporterRewards(campaign) || campaign.supporterRewards === undefined ||
      !isAddress(campaign.settlementWallet) || /^0x0{40}$/i.test(campaign.settlementWallet) ||
      campaign.settlementWallet !== campaign.settlementWallet.toLowerCase() ||
      (campaign.gifts || []).some(gift => gift.amountUnits !== '0' || gift.supporter !== true && !gift.ensName)) {
    throw new Error('Invalid versioned referral settlement or Supporter basket');
  }
  if (isMixedAssetReferral(campaign)) {
    if (campaign.asset !== 'mixed' || !referralLegAssets(campaign.legAssets) || campaign.fundMatchQuote !== undefined ||
        campaign.gifts?.length) throw new Error('Mixed referrals require per-leg assets and completion-only escrowed Supporters');
    return;
  }
  if (campaign.legAssets !== undefined) throw new Error('Per-leg currencies require mixed-asset-v2');
  if (campaignAsset(campaign).id === 'eth') {
    referralFundMatchUnits('0', campaign.fundMatchQuote);
    for (const leg of MUSICIAN_REFERRAL_PILOT.rewardLegs.filter(leg => leg.kind === 'funding-needed')) {
      const amount = musicianReferralConfig(campaign).amounts[leg.id];
      if (BigInt(amount) > 0n && BigInt(referralFundMatchUnits(amount, campaign.fundMatchQuote)) < 10000n) {
        throw new Error('Each positive fund match must be at least one USDC cent');
      }
    }
  } else if (campaign.fundMatchQuote !== undefined) throw new Error('USDC campaigns do not use an ETH quote');
}
function campaignSupportsExtras(campaign) {
  return campaign.template === 'first-project' || campaign.template === 'referral' ||
    campaign.template === 'supporter-referral' || isMusicianReferralCampaign(campaign) ||
    campaign.template === 'pinner' && campaign.qualificationVersion === PINNER_CAMPAIGN_VERSION;
}
function campaignExtras(campaign) {
  if (!campaignSupportsExtras(campaign) && campaign.extraRewards !== undefined) {
    throw new Error('Extra reward assets are not supported by this campaign template');
  }
  return campaignExtraRewards(campaign);
}
// The split creator award uses the bonus journal, not the (referrer) extraRewards wire field.
const campaignBonuses = c => isSplitReferral(c)
  ? [{ asset: 'eth', rewardUnits: c.creatorRewardUnits, budgetUnits: c.creatorBudgetUnits }] : campaignExtras(c);
function configuredSupporterRewards(value) {
  if (value === undefined || Array.isArray(value) && value.length === 0) return [];
  const rewards = campaignSupporterRewards(value);
  if (!rewards) throw new Error('Invalid Base Supporter reward basket');
  return rewards;
}
function campaignSupporterBasket(campaign) {
  if (isMixedAssetReferral(campaign)) return referralSupporterRewards(campaign);
  if (campaign.template === 'pinner') return promotionSupporterRewards(campaign);
  if (isMusicianReferralCampaign(campaign) && campaign.settlementVersion) {
    return campaignSupporterRewards(campaign.supporterRewards);
  }
  if (isMusicianReferralCampaign(campaign) && campaign.gifts?.some(gift => gift.supporter)) {
    return campaignSupporterRewards(campaign.supporterRewards);
  }
  return configuredSupporterRewards(campaign.supporterRewards);
}
const paymentInterface = new Interface([
  ...PAYMENT_EVENT_ABI,
  'event Transfer(address indexed from,address indexed to,uint256 value)',
]);
const routerInterface = new Interface(PROMOTIONS_ROUTER_ABI);
const supporterInterface = new Interface(SUPPORTER_REWARD_ABI);
const escrowInterface = new Interface(NFT_ESCROW_ABI);
const fundInterface = new Interface([
  'event FundFunded(bytes32 indexed fundId,address indexed asset,address indexed funder,uint256 amount)',
]);
const lower = value => String(value || '').toLowerCase();
export const INVITER_SOURCES = new Set(['vote', 'upload', 'discord', 'profile', 'link', 'join']);

function inviterCycle(invited, wallet) {
  const seen = new Set([wallet]);
  for (let next = invited.get(wallet); next; next = invited.get(next)) {
    if (seen.has(next)) return true;
    seen.add(next);
  }
  return false;
}

function recordInviter(next, wallet, referrer, at, source) {
  next.inviters ||= [];
  if (!referrer) throw new Error('Choose who invited you');
  if (referrer === wallet) throw new Error('You cannot invite yourself');
  if (next.inviters.some(i => i.wallet === wallet)) throw new Error('Your inviter is already recorded');
  if (next.inviters.length >= 10000) throw new Error('Inviter capacity reached');
  const invited = new Map(next.inviters.map(i => [i.wallet, i.referrer]));
  invited.set(wallet, referrer);
  if (inviterCycle(invited, wallet)) throw new Error('That would make an invitation loop');
  next.inviters.push({ wallet, referrer, at, source: INVITER_SOURCES.has(source) ? source : 'profile', history: [] });
}

export function validatePromotionCheckpoint(value) {
  const fail = () => { throw new Error('Invalid promotions checkpoint; restore a verified backup before accepting writes'); };
  const validDate = date => typeof date === 'string' && Number.isFinite(Date.parse(date));
  const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
  const validWallet = wallet => typeof wallet === 'string' && isAddress(wallet) && wallet === wallet.toLowerCase() && !/^0x0{40}$/.test(wallet);
  const validGiftPayee = (award, campaign) => award.preparedWallet === undefined ||
    !campaign.application && validWallet(award.preparedWallet) && validDate(award.paymentPreparedAt) &&
      ['approved', 'payment-pending', 'paid'].includes(award.status);
  if (value?.schemaVersion !== 1 || !Number.isSafeInteger(value.revision) || value.revision < 0 ||
      !['campaigns', 'claims', 'members', 'votes'].every(key => Array.isArray(value[key])) ||
      value.campaigns.length > 1000 || value.claims.length > 10000 || value.members.length > 10000 || value.votes.length > 30000) fail();
  const campaigns = new Map(), claims = new Set(), members = new Map(), votes = new Set(), browsers = new Map();
  const transactionHashes = new Set();
  // One recipient-owned ENS name: musician-referral giftAwards[].ensName and DecentCanopy ensGiftAwards[].ensName.
  const validateEnsGift = (ens, wallet, config, { canopy = false } = {}) => {
    let normalized = '';
    try { normalized = ensNormalize(ens?.label || ''); } catch {}
    const declined = canopy && ens?.status === 'declined';
    const hasChoice = ens?.status !== 'owed' && (!declined || ens.label !== undefined || ens.name !== undefined);
    if (!config || !ens || typeof ens !== 'object' || 'secret' in ens || JSON.stringify(ensNameGiftConfig({
      capAsset: ens.capAsset, capUnits: ens.capUnits, minLength: ens.minLength,
    })) !== JSON.stringify(config) ||
        canopy && (typeof ens.capUnits !== 'string' || Object.keys(ens).some(key => !CANOPY_ENS_FIELDS.has(key)) ||
          hasChoice && [...(ens.label || '')].length < ens.minLength || !hasChoice && ens.chosenAt !== undefined) ||
        ![...ENS_GIFT_STATUSES].filter(status => canopy || status !== 'declined').includes(ens.status) ||
        !Array.isArray(ens.history) ||
        hasChoice && (!normalized || normalized !== ens.label || ens.name !== `${ens.label}.eth`) ||
        !hasChoice && (ens.label || ens.name) ||
        hasChoice && !validDate(ens.chosenAt) ||
        (declined ? !validDate(ens.declinedAt) : ens.declinedAt !== undefined) ||
        canopy && ['owed', 'chosen', 'declined'].includes(ens.status) && ENS_APPROVAL_FIELDS.some(key => ens[key] !== undefined) ||
        ['approved', 'prepared', 'committed', 'delivered'].includes(ens.status) &&
          (!validDate(ens.approvedAt) || !validWallet(ens.approvedBy) ||
           !/^[1-9]\d{0,29}$/.test(ens.approvedPriceWei || '') ||
           !/^[1-9]\d{0,29}$/.test(ens.maxValueWei || '') ||
           BigInt(ens.approvedPriceWei) > BigInt(ens.maxValueWei) ||
           BigInt(ens.maxValueWei) > BigInt(ens.capUnits)) ||
        ['prepared', 'committed', 'delivered'].includes(ens.status) &&
          (!/^0x[0-9a-f]{64}$/i.test(ens.commitment || '') || !validDate(ens.preparedAt)) ||
        ['committed', 'delivered'].includes(ens.status) &&
          (!/^0x[0-9a-f]{64}$/.test(ens.commitTxHash || '') ||
           !Number.isSafeInteger(ens.commitBlockNumber) || ens.commitBlockNumber < 0 ||
           !/^0x[0-9a-f]{64}$/i.test(ens.commitBlockHash || '') || !validDate(ens.committedAt)) ||
        ens.status === 'delivered' &&
          (!/^0x[0-9a-f]{64}$/.test(ens.registerTxHash || '') ||
           !Number.isSafeInteger(ens.registrationBlockNumber) || ens.registrationBlockNumber < 0 ||
           !/^0x[0-9a-f]{64}$/i.test(ens.registrationBlockHash || '') ||
           !validDate(ens.deliveredAt) || !validDate(ens.expiresAt) ||
           ens.owner !== wallet || Date.parse(ens.expiresAt) <= Date.parse(ens.deliveredAt) ||
           Date.parse(ens.expiresAt) - Date.parse(ens.deliveredAt) < (ENS_GIFT_DURATION_SECONDS - 86400) * 1000)) fail();
    for (const hash of [ens.commitTxHash, ens.registerTxHash].filter(Boolean)) {
      if (!/^0x[0-9a-f]{64}$/.test(hash) || transactionHashes.has(hash)) fail();
      transactionHashes.add(hash);
    }
    for (const entry of ens.history) {
      if (!entry || !validDate(entry.at) || !validWallet(entry.reviewer) ||
          !['rejected', 'reset-commit'].includes(entry.action)) fail();
      text(entry.reason, 'Checkpoint ENS gift review reason', 500);
    }
  };
  for (const c of value.campaigns) {
    if (!c || !validId(c.id) || campaigns.has(c.id) || !statuses.has(c.status) ||
        c.version !== 1 || !isPromotionsFund(c.fund) || !PROMOTION_TEMPLATES.some(t => t.id === c.template) ||
        !validDate(c.startsAt) || !validDate(c.endsAt) || !validDate(c.claimDeadline) ||
        !(Date.parse(c.startsAt) < Date.parse(c.endsAt) && Date.parse(c.endsAt) <= Date.parse(c.claimDeadline)) ||
        !Number.isSafeInteger(c.maxAwards) || c.maxAwards < 1 || c.maxAwards > 10000) fail();
    text(c.title, 'Checkpoint title', 100); text(c.criteria, 'Checkpoint criteria'); text(c.terms, 'Checkpoint terms');
    units(c.rewardUnits); units(c.budgetUnits);
    if (c.template === 'first-project') validateFirstProjectCampaign(c);
    else if (c.application === CANOPY_APPLICATION) {
      if (!['pinner', 'supporter-referral'].includes(c.template) || c.fund !== campaignFundFor(c.template, '', c.application) ||
          c.template === 'pinner' && c.qualificationVersion !== PINNER_CAMPAIGN_VERSION) fail();
    } else if (c.application !== undefined || c.fund === FIRST_PROJECT_FUND || CANOPY_CAMPAIGN_FUNDS.includes(c.fund) ||
        c.template === 'supporter-referral') fail();
    if (c.template === 'pinner' && c.qualificationVersion === PINNER_CAMPAIGN_VERSION) {
      if (!['eth', 'usdc'].includes(c.asset) || !Number.isSafeInteger(c.qualifyingDays) || c.qualifyingDays < 1 || c.qualifyingDays > 365 ||
          c.qualifyingDays > pinnerCampaignFullDays(c.startsAt, c.endsAt) ||
          c.fund !== pinnerCampaignFund(c) || !promotionSupporterRewards(c) ||
          (() => { try { return c.budgetUnits !== pinnerCampaignAmounts(c.rewardUnits, c.maxAwards, c.asset).budgetUnits; } catch { return true; } })() ||
          (() => { try { pinnerExtraRewards(c); return false; } catch { return true; } })() ||
          c.terms !== pinnerCampaignTerms(c) || !c.supporterToken ||
          !Array.isArray(c.supporterToken.eligibleWallets) ||
          c.supporterToken.eligibleWallets.some(w => !validWallet(w))) fail();
    } else if (c.template === 'pinner' && (!['draft', 'archived'].includes(c.status) || c.asset !== 'eth' ||
        c.maxAwards !== PINNER_PROMOTION_DRAFT.maxAwards ||
        JSON.stringify(c.pinnerPilot) !== JSON.stringify(PINNER_PROMOTION_DRAFT) ||
        !validDate(c.draftQuote?.quotedAt) ||
        c.rewardUnits !== pinnerPromotionAmounts(c.draftQuote?.ethUsdMicros).rewardUnits ||
        c.budgetUnits !== pinnerPromotionAmounts(c.draftQuote?.ethUsdMicros).budgetUnits)) fail();
    if (c.template !== 'pinner' && c.fund === PINNER_CAMPAIGN_FUND) fail();
    if (isSplitReferral(c)) {
      const config = supporterReferralSplitConfig(c);
      if (Object.keys(config).some(key => JSON.stringify(config[key]) !== JSON.stringify(c[key])) ||
          c.terms !== referralTerms(c) || c.supporterToken?.status !== 'payroll-queue' ||
          c.giftAwards !== undefined || c.gifts !== undefined || c.curationHistory !== undefined) fail();
    } else if (c.creatorRewardUnits !== undefined || c.creatorBudgetUnits !== undefined ||
        c.qualificationVersion === CANOPY_REFERRAL_SPLIT) fail();
    if (c.template === 'supporter-referral' && !isSplitReferral(c) && (c.qualificationVersion !== CANOPY_REFERRAL_VERSION ||
        !['eth', 'usdc'].includes(c.asset) ||
        (() => { try { return c.budgetUnits !== campaignRewardAmounts(c.rewardUnits, c.maxAwards, c.asset).budgetUnits; } catch { return true; } })() ||
        (() => { try { return c.terms !== supporterReferralTerms(c); } catch { return true; } })())) fail();
    if (c.template === 'album' && (!Number.isSafeInteger(c.minOriginalTracks) || c.minOriginalTracks < 1 || c.minOriginalTracks > 1000) ||
        c.template === 'referral' && (!Number.isSafeInteger(c.requiredReferrals) || c.requiredReferrals < 2 || c.requiredReferrals > 100 ||
          !PROMOTION_ACTIVITY_WINDOWS.some(window => window.id === c.activityWindow)) ||
        c.template === 'sponsor' && !/^[1-9]\d{0,14}$/.test(c.minPurchaseUnits || '') ||
        c.template === 'sponsor-match' && (c.status !== 'draft' && c.status !== 'archived' ||
          !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(c.matchTargetFund || '') ||
          !/^[1-9]\d{0,14}$/.test(c.minContributionUnits || ''))) fail();
    if (BigInt(c.budgetUnits) < BigInt(c.rewardUnits)) fail();
    const referralConfig = isMusicianReferralCampaign(c) ? musicianReferralConfig(c) : null;
    if (referralConfig && (!referralConfig.valid || c.rewardUnits !== referralConfig.rewardUnits ||
        c.maxAwards !== referralConfig.maxConversions ||
        BigInt(c.budgetUnits) % BigInt(referralConfig.rewardUnits) !== 0n ||
        BigInt(c.budgetUnits) > BigInt(referralConfig.baseBudgetUnits) + (c.amendments || []).reduce((n, a) => n + BigInt(a?.budgetIncreaseUnits || 0), 0n) ||
        c.curatedReferrerNames !== undefined && (!c.curatedReferrerNames || typeof c.curatedReferrerNames !== 'object' ||
          Object.entries(c.curatedReferrerNames).some(([w, name]) => !c.curatedReferrers?.includes(w) ||
            typeof name !== 'string' || !name.trim() || name.length > 40)) ||
        !Array.isArray(c.curatedReferrers) || !Array.isArray(c.amendments) ||
        !c.supporterToken || !['eligibility-only', 'payroll-queue'].includes(c.supporterToken.status) ||
        !Array.isArray(c.supporterToken.eligibleWallets) ||
        c.supporterToken.eligibleWallets.some(w => !validWallet(w)))) fail();
    if (c.curatedReferrers && c.curatedReferrers.some(w => !validWallet(w))) fail();
    if (c.asset !== undefined && (!['usdc', 'eth', 'ommm', 'mixed'].includes(c.asset) ||
        c.asset === 'mixed' && !isMixedAssetReferral(c) ||
        c.asset === 'eth' && !isMusicianReferralCampaign(c) && !['pinner', 'referral', 'supporter-referral'].includes(c.template) ||
        c.asset === 'ommm' && c.template !== 'custom')) fail();
    if (!isMixedAssetReferral(c)) campaignAsset(c);
    if (c.extraRewards !== undefined) {
      try {
        const extras = campaignExtras(c);
        if (!extras.length && !isSplitReferral(c) || JSON.stringify(extras) !== JSON.stringify(c.extraRewards)) fail();
      } catch { fail(); }
    }
    if (c.supporterRewards !== undefined) {
      if (!['first-project', 'referral', 'pinner', 'supporter-referral'].includes(c.template) && !isMusicianReferralCampaign(c)) fail();
      try {
        const rewards = campaignSupporterBasket(c);
        if (!rewards || JSON.stringify(rewards) !== JSON.stringify(c.supporterRewards)) fail();
      } catch { fail(); }
    }
    if (c.asset !== 'ommm' && c.ommm !== undefined) fail();
    if (c.gifts !== undefined && (!(isMusicianReferralCampaign(c) || c.template === 'custom') ||
        JSON.stringify(campaignGifts(c.gifts)) !== JSON.stringify(c.gifts) ||
        c.gifts.some(gift => gift.ensName && !isMusicianReferralCampaign(c)) ||
        c.template === 'custom' && (c.gifts.length && c.maxAwards > 100 || c.gifts.some(g => g.supporter || g.trigger === 'top')))) fail();
    validateReferralSettlement(c);
    if (c.giftAwards !== undefined) {
      if (!Array.isArray(c.giftAwards) || c.giftAwards.length > 200 || !validDate(c.giftsAwardedAt)) fail();
      const awarded = new Set();
      for (const award of c.giftAwards) {
        const gift = c.gifts?.find(item => item.trigger === award?.trigger);
        if (!award || !gift || award.id !== `gift-${award.trigger}` || !validWallet(award.wallet) ||
            !validGiftPayee(award, c) || !(c.template === 'custom' ? value.claims.some(claim => claim.campaignId === c.id && claim.wallet === award.wallet && held(claim))
              : c.curatedReferrers.includes(award.wallet)) || awarded.has(`${award.id}:${award.wallet}`) ||
            !/^(?:0|[1-9]\d{0,29})$/.test(award.amountUnits || '') || BigInt(award.amountUnits) > BigInt(gift.amountUnits) ||
            !['approved', 'payment-pending', 'paid', 'supporter-only'].includes(award.status) ||
            (award.status === 'supporter-only') !== (award.amountUnits === '0') ||
            award.txHash && (!/^0x[0-9a-f]{64}$/.test(award.txHash) || transactionHashes.has(award.txHash)) ||
            award.status === 'paid' && (!award.txHash || !Number.isSafeInteger(award.paymentBlockNumber) ||
              !/^0x[0-9a-f]{64}$/i.test(award.paymentBlockHash || '') || !validDate(award.paidAt))) fail();
        if (award.txHash) transactionHashes.add(award.txHash);
        if (gift.ensName) validateEnsGift(award.ensName, award.wallet, gift.ensName);
        else if (award.ensName !== undefined) fail();
        if (award.paymentHistory !== undefined) {
          if (!Array.isArray(award.paymentHistory)) fail();
          for (const h of award.paymentHistory) {
            if (!h || !validDate(h.at) || !validWallet(h.reviewer) || h.action !== 'no-broadcast-confirmed') fail();
            text(h.reason, 'Checkpoint gift payment review reason');
          }
        }
        awarded.add(`${award.id}:${award.wallet}`);
      }
    }
    if (c.ensNameGift !== undefined && !isSplitReferral(c)) fail();
    if (c.ensGiftAwards !== undefined) {
      if (c.application !== CANOPY_APPLICATION || !['pinner', 'supporter-referral'].includes(c.template) || c.status === 'draft' ||
          !Array.isArray(c.ensGiftAwards) || c.ensGiftAwards.length > 2 * c.maxAwards + 50) fail();
      const ensWallets = new Set();
      for (const award of c.ensGiftAwards) {
        if (!award || typeof award !== 'object' || Object.keys(award).some(key => !CANOPY_ENS_AWARD_FIELDS.has(key)) ||
            award.id !== CANOPY_ENS_GIFT_ID || !validWallet(award.wallet) || ensWallets.has(award.wallet) ||
            !validDate(award.createdAt) || !['basket', 'grant'].includes(award.source) ||
            (award.source === 'grant' ? !validWallet(award.grantedBy) : award.grantedBy !== undefined || !c.ensNameGift)) fail();
        ensWallets.add(award.wallet);
        validateEnsGift(award.ensName, award.wallet, award.source === 'basket' ? c.ensNameGift
          : ensNameGiftConfig({ capAsset: 'eth', capUnits: award.ensName?.capUnits, minLength: ENS_NAME_GIFT_DEFAULT_MIN_LENGTH }),
          { canopy: true });
      }
    }
    if (c.bonusAwards !== undefined) {
      const extras = campaignBonuses(c);
      if (!Array.isArray(c.bonusAwards) || !extras.length || c.bonusAwards.length > c.maxAwards * extras.length) fail();
      const seen = new Set();
      for (const award of c.bonusAwards) {
        const extra = extras.find(x => x.asset === award?.asset);
        const claim = value.claims.find(q => q.id === award?.claimId);
        const kind = c.template === 'pinner' ? 'pinner-bonus' : 'campaign-bonus';
        if (!award || !extra || award.kind !== kind || award.id !== `${award.asset}-${award.claimId}` || seen.has(award.id) ||
            !claim || claim.campaignId !== c.id || awardWallet(c, claim) !== award.wallet || !validWallet(award.wallet) || !validGiftPayee(award, c) ||
            isSplitReferral(c) && (!held(claim) || !validSplitJournal(award)) ||
            award.amountUnits !== extra.rewardUnits || !['approved', 'payment-pending', 'paid'].includes(award.status) ||
            award.txHash && (!/^0x[0-9a-f]{64}$/.test(award.txHash) || transactionHashes.has(award.txHash)) ||
            award.status === 'paid' && (!award.txHash || !Number.isSafeInteger(award.paymentBlockNumber) ||
              !/^0x[0-9a-f]{64}$/i.test(award.paymentBlockHash || '') || !validDate(award.paidAt))) fail();
        if (award.txHash) transactionHashes.add(award.txHash);
        for (const h of award.paymentHistory || []) {
          if (!h || !validDate(h.at) || !validWallet(h.reviewer) || h.action !== 'no-broadcast-confirmed') fail();
          text(h.reason, 'Checkpoint bonus payment review reason');
        }
        seen.add(award.id);
      }
    }
    if (c.supporterToken?.deliveries !== undefined) {
      const deliveries = c.supporterToken.deliveries;
      if (!Array.isArray(deliveries) || deliveries.length > (isSplitReferral(c) ? splitGiftCopies(c) : c.referralExpansions ? c.maxAwards * c.supporterRewards.length : 1600)) fail();
      const delivered = new Set();
      for (const d of deliveries) {
        const tokenKey = d?.tokenKey || supporterRewardKey();
        if (!(promotionSupporterRewards(c) || []).some(token => supporterRewardKey(token) === tokenKey)) fail();
        if (!d || !validWallet(d.wallet) || !c.supporterToken.eligibleWallets.includes(d.wallet) || delivered.has(`${d.wallet}:${tokenKey}`) ||
            isSplitReferral(c) && !validSplitJournal(d, true) || d.preparedWallet !== undefined && (c.application || !validWallet(d.preparedWallet)) ||
            !['owed', 'transfer-pending', 'delivered'].includes(d.status) || !validDate(d.preparedAt) ||
            d.txHash && (!/^0x[0-9a-f]{64}$/.test(d.txHash) || transactionHashes.has(d.txHash)) ||
            d.lastRevertedHash !== undefined && !/^0x[0-9a-f]{64}$/.test(d.lastRevertedHash) ||
            d.status === 'delivered' && (!d.txHash || !Number.isSafeInteger(d.blockNumber) ||
              !/^0x[0-9a-f]{64}$/i.test(d.blockHash || '') || !validDate(d.deliveredAt))) fail();
        if (d.txHash) transactionHashes.add(d.txHash);
        if (d.history !== undefined && !Array.isArray(d.history)) fail();
        for (const h of d.history || []) {
          if (!h || !validDate(h.at) || !validWallet(h.reviewer) || h.action !== 'no-broadcast-confirmed') fail();
          text(h.reason, 'Checkpoint Supporter delivery review reason');
        }
        delivered.add(`${d.wallet}:${tokenKey}`);
      }
    }
    for (const curation of c.curationHistory || []) {
      if (!curation || !validId(curation.id) || !validWallet(curation.wallet) ||
          !validWallet(curation.reviewer) || !validDate(curation.at) ||
          !c.curatedReferrers.includes(curation.wallet)) fail();
      text(curation.reason, 'Checkpoint curation reason');
      if (curation.name !== undefined) text(curation.name, 'Checkpoint referrer name', 40);
    }
    if (c.nameHistory !== undefined && !Array.isArray(c.nameHistory)) fail();
    for (const change of c.nameHistory || []) {
      if (!validId(change.id) || !validWallet(change.reviewer) || !validDate(change.at)) fail();
      text(change.before, 'Previous campaign name', 100);
      text(change.after, 'Campaign name', 100);
    }
    if (c.referralExpansions !== undefined) {
      if (c.template !== 'supporter-referral' || !Array.isArray(c.referralExpansions) || !c.referralExpansions.length ||
          c.referralExpansions.length > 200) fail();
      let previous;
      for (const e of c.referralExpansions) {
        if (!validId(e?.id) || !validWallet(e.reviewer) || !validDate(e.at) ||
            !validExpansion(e.before, e.after) || Date.parse(e.before.endsAt) <= Date.parse(c.startsAt) ||
            previous && JSON.stringify(previous) !== JSON.stringify(e.before) ||
            e.originalTerms !== referralTerms(sizeCanopyReferral(c, e.before.maxAwards, e.before.endsAt, e.before.claimDeadline,
              e.before.canopyReferrers))) fail();
        previous = e.after;
      }
      if (JSON.stringify(previous) !== JSON.stringify(expansionSize(c))) fail();
    }
    let amendmentBudget = BigInt(referralConfig?.baseBudgetUnits || MUSICIAN_REFERRAL_PILOT.budgetUnits), amendmentEnd = null;
    for (const amendment of c.amendments || []) {
      if (!amendment || !validId(amendment.id) || !validWallet(amendment.reviewer) || !validDate(amendment.at) ||
          !validDate(amendment.before?.endsAt) || !validDate(amendment.after?.endsAt) ||
          !validDate(amendment.before?.claimDeadline) || !validDate(amendment.after?.claimDeadline) ||
          !/^(?:0|[1-9]\d{0,14})$/.test(amendment.budgetIncreaseUnits || '') ||
          Date.parse(amendment.after.endsAt) < Date.parse(amendment.before.endsAt) ||
          Date.parse(amendment.after.claimDeadline) < Date.parse(amendment.before.claimDeadline) ||
          BigInt(amendment.before.budgetUnits || 0) !== amendmentBudget ||
          BigInt(amendment.after.budgetUnits || 0) !== amendmentBudget + BigInt(amendment.budgetIncreaseUnits) ||
          amendmentEnd && Date.parse(amendment.before.endsAt) !== Date.parse(amendmentEnd)) fail();
      text(amendment.reason, 'Checkpoint amendment reason');
      for (const [key, valid] of [['earnedSupporters', validWallet], ['settlementClaimIds', validId]]) {
        if (amendment[key] !== undefined && (!isMixedAssetReferral(c) || !Array.isArray(amendment[key]) ||
            new Set(amendment[key]).size !== amendment[key].length || amendment[key].some(item => !valid(item)))) fail();
      }
      if (amendment.earnedSupporters?.some(wallet => !c.curatedReferrers.includes(wallet)) ||
          amendment.settlementClaimIds?.some(claimId => !value.claims.some(claim => claim.id === claimId && claim.campaignId === c.id))) fail();
      amendmentBudget += BigInt(amendment.budgetIncreaseUnits);
      amendmentEnd = amendment.after.endsAt;
    }
    if (isMusicianReferralCampaign(c) && (BigInt(c.budgetUnits) !== amendmentBudget ||
        Date.parse(c.endsAt) !== Date.parse(amendmentEnd || c.endsAt))) fail();
    if (c.announcement) {
      const a = c.announcement;
      if (!['pending', 'sent'].includes(a.status) || !/^Promotion [0-9a-f]{32}$/.test(a.marker || '') ||
          !validDate(a.createdAt) || !validWallet(a.reviewer) || a.draft?.campaignId !== c.id ||
          a.draft?.version !== c.version) fail();
      const draft = promotionAnnouncementDraft({ ...a.draft, site: a.draft.link });
      if (JSON.stringify(draft) !== JSON.stringify(a.draft)) fail();
      if (a.status === 'sent' && (!/^\d+$/.test(a.messageId || '') ||
          !/^https:\/\/discord\.com\/channels\/\d+\/\d+\/\d+$/.test(a.messageUrl || '') ||
          !validDate(a.announcedAt))) fail();
    }
    campaigns.set(c.id, c);
  }
  for (const m of value.members) {
    const key = `${m?.campaignId}:${m?.wallet}`;
    if (!m || !campaigns.has(m.campaignId) || !validWallet(m.wallet) || !validDate(m.joinedAt) || members.has(key) ||
        m.referrer !== '' && (!validWallet(m.referrer) || m.referrer === m.wallet) ||
        m.termsVersion !== campaigns.get(m.campaignId).version || !validDate(m.acceptedAt) ||
        !Array.isArray(m.attributionHistory) ||
        m.uploadTrackIds !== undefined && (!Array.isArray(m.uploadTrackIds) ||
          m.uploadTrackIds.length > 100 || m.uploadTrackIds.some(id => typeof id !== 'string' || !id.trim() || id.length > 200))) fail();
    for (const h of m.attributionHistory) {
      if (!h || !validDate(h.at) || !validWallet(h.reviewer) ||
          h.from && !validWallet(h.from) || h.to && !validWallet(h.to)) fail();
      text(h.reason, 'Checkpoint attribution reason');
    }
    members.set(key, m);
    if (m.uploadMintRecipients !== undefined && (!m.uploadMintRecipients || typeof m.uploadMintRecipients !== 'object' ||
        Array.isArray(m.uploadMintRecipients) || Object.entries(m.uploadMintRecipients).some(([track, recipient]) =>
          !m.uploadTrackIds?.includes(track) || !validWallet(recipient)))) fail();
  }
  if (value.members.some(m => m.referrer && !members.has(`${m.campaignId}:${m.referrer}`) &&
      !campaigns.get(m.campaignId)?.curatedReferrers?.includes(m.referrer))) fail();
  if (value.inviters !== undefined) {
    if (!Array.isArray(value.inviters) || value.inviters.length > 10000) fail();
    const invited = new Map();
    for (const i of value.inviters) {
      if (!i || !validWallet(i.wallet) || !validWallet(i.referrer) || i.referrer === i.wallet || invited.has(i.wallet) ||
          !validDate(i.at) || !INVITER_SOURCES.has(i.source) || !Array.isArray(i.history)) fail();
      for (const h of i.history) {
        if (!h || !validDate(h.at) || !validWallet(h.reviewer) || h.from && !validWallet(h.from) || !validWallet(h.to)) fail();
        text(h.reason, 'Checkpoint inviter reason');
      }
      invited.set(i.wallet, i.referrer);
    }
    if (value.inviters.some(i => inviterCycle(invited, i.wallet))) fail();
  }
  const inviters = new Map((value.inviters || []).map(i => [i.wallet, i]));
  const referredIn = new Map();
  for (const m of value.members) {
    const c = campaigns.get(m.campaignId);
    if (!validCanopyReferrer(m, c)) fail();
    if (isSplitReferral(c)) {
      const global = inviterAtJoin(inviters.get(m.wallet), m.joinedAt);
      if (m.attributionHistory.length || m.acceptedAt !== m.joinedAt ||
          Date.parse(m.joinedAt) < Date.parse(c.startsAt) || Date.parse(m.joinedAt) >= Date.parse(c.endsAt) ||
          (m.referrer ? !validNewcomerWitness(m.newcomer, m.wallet) || m.newcomer.referrer !== m.referrer ||
            global && global !== m.referrer && m.newcomer.recordedInviter !== global ||
            m.newcomer.recordedInviter !== undefined && (m.newcomer.recordedInviter !== global || global === m.referrer) ||
            !c.canopyReferrers && c.curatedReferrers.length && !c.curatedReferrers.includes(m.referrer) ||
            !c.curatedReferrers.includes(m.referrer) && Date.parse(members.get(`${c.id}:${m.referrer}`)?.joinedAt) > Date.parse(m.joinedAt)
            : m.newcomer !== undefined)) fail();
    }
    if (m.referrer && c.template === 'supporter-referral') {
      if (referredIn.has(m.wallet) && (isSplitReferral(c) || referredIn.get(m.wallet))) fail();
      referredIn.set(m.wallet, isSplitReferral(c));
    }
    const sameLink = (link, keys) => !!link && typeof link === 'object' && !Array.isArray(link) &&
      Object.keys(link).sort().join() === keys && validWallet(link.wallet) && link.wallet !== m.wallet && validDate(link.at) &&
      members.has(`${m.campaignId}:${link.wallet}`);
    const links = ['sameAsk', 'sameAs', 'sameAnswer'].filter(key => m[key] !== undefined);
    if ((m.invitedAs !== undefined || m.sharedBrowser !== undefined || links.length) && (!isSplitReferral(c) || !m.referrer) ||
        m.invitedAs !== undefined && !validInvitedAs(m.invitedAs) || m.sharedBrowser !== undefined && m.sharedBrowser !== true ||
        links.length > 1 || m.sameAsk !== undefined && !sameLink(m.sameAsk, 'at,wallet') ||
        m.sameAs !== undefined && !sameLink(m.sameAs, 'at,wallet') ||
        m.sameAnswer !== undefined && (!sameLink(m.sameAnswer, 'answer,at,wallet') || m.sameAnswer.answer !== 'no')) fail();
  }
  const referralMints = new Map(), revertedHashes = new Set();
  const participantClaims = new Set(), heldWallets = new Set(), heldSubjects = new Set();
  const reservations = new Map();
  const voteKey = (campaignId, wallet, week, playId, at) => JSON.stringify([campaignId, wallet, week, playId, at]);
  const recordedVotes = new Set(value.votes.map(v => voteKey(v?.campaignId, v?.wallet, v?.week, v?.playId, v?.at)));
  for (const c of value.claims) {
    const campaign = campaigns.get(c?.campaignId);
    const participant = `${c?.campaignId}:${c?.wallet}`;
    const conversion = isMusicianReferralCampaign(campaign);
    const participantClaimKey = conversion || campaign?.template === 'supporter-referral' ? `${participant}:${c?.subjectWallet}` : participant;
    if (!c || !validId(c.id) || claims.has(c.id) || !campaign || !members.has(participant) || participantClaims.has(participantClaimKey) ||
        c.amountUnits !== campaign.rewardUnits || c.fund !== campaign.fund || c.termsVersion !== campaign.version ||
        !['submitted', 'needs-evidence', 'rejected', 'approved', 'payment-pending', 'paid'].includes(c.status) ||
        !Array.isArray(c.history) || !validDate(c.createdAt) ||
        c.txHash && (!/^0x[0-9a-f]{64}$/.test(c.txHash) || transactionHashes.has(c.txHash)) ||
        c.lastRevertedHash && !/^0x[0-9a-f]{64}$/.test(c.lastRevertedHash) ||
        c.preparedWallet !== undefined && (conversion || !validWallet(c.preparedWallet) ||
          !validDate(c.paymentPreparedAt) || !['approved', 'payment-pending', 'paid'].includes(c.status) || campaign.application) ||
        c.status === 'paid' && !conversion && (!c.txHash || !Number.isSafeInteger(c.paymentBlockNumber) || c.paymentBlockNumber < 0 ||
          !/^0x[0-9a-f]{64}$/i.test(c.paymentBlockHash || '') || !validDate(c.paidAt))) fail();
    text(c.evidence, 'Checkpoint evidence');
    if (campaign.template === 'first-project') {
      const q = c.qualification;
      if (c.application !== 'decentcanopy' || q?.version !== FIRST_PROJECT_VERSION ||
          q.wallet !== c.wallet || !/^[a-zA-Z0-9_-]{1,50}$/.test(q.projectKey || '') ||
          q.projectId !== `decent-project:${c.wallet}:${q.projectKey}` || q.projectHash !== id(q.projectId) ||
          !/^0x[0-9a-f]{64}$/.test(q.mintTxHash || '') ||
          !/^(0|[1-9]\d{0,77})$/.test(q.listingId || '')) fail();
    } else if (c.application !== campaign.application) fail();
    if (campaign.template === 'supporter-referral') {
      const q = c.qualification, referee = members.get(`${c.campaignId}:${c.subjectWallet}`);
      if (!validWallet(c.subjectWallet) || c.subjectWallet === c.wallet || referee?.referrer !== c.wallet ||
          q?.version !== campaign.qualificationVersion || q.wallet !== c.subjectWallet || !/^0x[0-9a-f]{64}$/.test(q.mintTxHash || '') ||
          !/^(0|[1-9]\d{0,77})$/.test(q.tokenId || '') || !/^0x[0-9a-f]{64}$/.test(q.projectHash || '') || !validDate(q.mintedAt) ||
          Date.parse(q.mintedAt) < Math.max(Date.parse(campaign.startsAt), Date.parse(referee.joinedAt)) ||
          Date.parse(q.mintedAt) >= Date.parse(campaign.endsAt)) fail();
      const split = isSplitReferral(campaign);
      const reviewed = c.history.at(-1)?.action;
      if (split && (c.legs !== undefined || !validSplitQualification(c, referee) || !validSplitJournal(c) ||
          referee.sameAs && c.status !== 'rejected' ||
          Date.parse(members.get(participant).acceptedAt) > Date.parse(c.createdAt) ||
          held(c) !== (reviewed === 'approved') || (c.status === 'rejected') !== (reviewed === 'rejected') ||
          c.status === 'needs-evidence' && reviewed !== 'needs-evidence')) fail();
      for (const key of [q.mintTxHash, ...(q.collection ? [`${lower(q.collection)}:${q.tokenId}`] : [])]) {
        if (referralMints.has(key) && (split || referralMints.get(key))) fail();
        referralMints.set(key, split);
      }
    }
    if (campaign.template === 'pinner') {
      const q = c.qualification;
      if (campaign.qualificationVersion !== PINNER_CAMPAIGN_VERSION || !q ||
          !/^0x[0-9a-f]{64}$/.test(q.participantKey || '') || !validDate(q.completedAt) ||
          !Array.isArray(q.days) || q.days.length !== campaign.qualifyingDays ||
          q.completedAt !== q.days.at(-1)?.endAt) fail();
      for (const [index, day] of q.days.entries()) {
        const period = newYorkDayPeriod(day.day);
        if (day.startAt !== period.startAt || day.endAt !== period.endAt ||
            Date.parse(day.startAt) < Math.max(Date.parse(campaign.startsAt), Date.parse(members.get(participant).joinedAt)) ||
            Date.parse(day.endAt) > Math.min(Date.parse(campaign.endsAt), Date.parse(c.createdAt)) ||
            index > 0 && day.day <= q.days[index - 1].day ||
            !Number.isSafeInteger(day.successfulChecks) || day.successfulChecks < 0 ||
            !Number.isSafeInteger(day.failedChecks) || day.failedChecks < 0 ||
            day.successfulChecks + day.failedChecks < 20 ||
            day.successfulChecks * 10000 < (day.successfulChecks + day.failedChecks) * 9000) fail();
      }
    }
    for (const h of c.history) {
      if (!h || !validDate(h.at) || !validWallet(h.reviewer) || !['approved', 'rejected', 'needs-evidence'].includes(h.action)) fail();
      text(h.reason, 'Checkpoint review reason');
    }
    if (campaign.template === 'buddy' && (!validWallet(c.subjectWallet) || c.subjectWallet === c.wallet)) fail();
    if (campaign.template === 'referral' && (!c.qualification || !/^NY-\d{4}-\d{2}-\d{2}$/.test(c.qualification.week || '') ||
        c.qualification.window !== campaign.activityWindow || !Array.isArray(c.qualification.wallets) ||
        c.qualification.wallets.length !== campaign.requiredReferrals ||
        c.qualification.wallets.some(w => !validWallet(w) || w === c.wallet || !members.has(`${c.campaignId}:${w}`)) ||
        new Set(c.qualification.wallets).size !== campaign.requiredReferrals ||
        !Array.isArray(c.qualification.activity) || c.qualification.activity.length !== campaign.requiredReferrals ||
        c.qualification.activity.some((v, index) => !v || v.wallet !== c.qualification.wallets[index] ||
          campaign.activityWindow === 'current-week' && v.week !== c.qualification.week ||
          !recordedVotes.has(voteKey(c.campaignId, v.wallet, v.week, v.playId, v.at))))) fail();
    if (conversion) {
      const expected = musicianReferralLegs(c.wallet, c.subjectWallet, campaign);
      const { requiredVotes } = musicianReferralConfig(campaign);
      const member = members.get(`${campaign.id}:${c.subjectWallet}`);
      if (!validWallet(c.subjectWallet) || c.subjectWallet === c.wallet || !member || member.referrer !== c.wallet ||
            !c.qualification || c.qualification.voteCount !== requiredVotes ||
            !Array.isArray(c.qualification.playIds) ||
            c.qualification.playIds.length !== requiredVotes ||
            new Set(c.qualification.playIds).size !== requiredVotes ||
            c.qualification.playIds.some(playId => !value.votes.some(v => v.campaignId === campaign.id && v.playId === playId &&
              v.subjectWallet === c.subjectWallet &&
              Date.parse(v.at) >= Date.parse(member.joinedAt) && Date.parse(v.at) < Date.parse(campaign.endsAt))) ||
            !c.qualification.track || c.qualification.track.mintStatus !== 'minted' ||
            !member.uploadTrackIds?.includes(c.qualification.track.trackId) ||
            !/^\d+$/.test(String(c.qualification.track.tokenId || '')) ||
            lower(c.qualification.track.mintRecipient) !== (Object.hasOwn(member.uploadMintRecipients || {}, c.qualification.track.trackId)
              ? member.uploadMintRecipients[c.qualification.track.trackId] : c.subjectWallet) ||
            !Array.isArray(c.legs) || c.legs.length !== expected.length ||
            c.legs.some((leg, index) => leg.id !== expected[index].id || leg.kind !== expected[index].kind ||
              leg.asset !== expected[index].asset ||
              leg.amountUnits !== expected[index].amountUnits ||
              (leg.kind === 'wallet' && (!validWallet(leg.recipient) || leg.recipient !== expected[index].recipient ||
                !['pending', 'approved', 'payment-pending', 'paid'].includes(leg.status))) ||
              (leg.kind === 'funding-needed' && (leg.fund !== expected[index].fund ||
                !['funding-needed', 'paid'].includes(leg.status))) ||
              leg.preparedWallet !== undefined && (leg.kind !== 'wallet' || !validWallet(leg.preparedWallet) ||
                !validDate(leg.paymentPreparedAt) || !['approved', 'payment-pending', 'paid'].includes(leg.status) || campaign.application) ||
              leg.txHash && !/^0x[0-9a-f]{64}$/.test(leg.txHash) ||
              leg.status === 'paid' && (!leg.txHash || !Number.isSafeInteger(leg.paymentBlockNumber) ||
                leg.paymentBlockNumber < 0 || !/^0x[0-9a-f]{64}$/i.test(leg.paymentBlockHash || '') || !validDate(leg.paidAt)))) fail();
      for (const [index, leg] of c.legs.entries()) {
        const match = expected[index].match;
        if (!match) { if (leg.match !== undefined) fail(); continue; }
        if (!leg.match || leg.match.usdcUnits !== match.usdcUnits ||
            leg.match.source?.id !== leg.id || leg.match.source?.amountUnits !== leg.amountUnits ||
            leg.match.source?.asset !== match.source.asset ||
            leg.match.source?.recipient !== campaign.settlementWallet ||
            !['pending', 'approved', 'payment-pending', 'paid'].includes(leg.match.source?.status) ||
            !['owed', 'deposit-pending', 'paid'].includes(leg.match.deposit?.status) ||
            (leg.status === 'paid') !== (leg.match.deposit.status === 'paid') ||
            leg.match.deposit.status !== 'owed' && leg.match.source.status !== 'paid') fail();
        for (const phase of [leg.match.source, leg.match.deposit]) {
          if (phase.txHash && !/^0x[0-9a-f]{64}$/.test(phase.txHash) ||
              ['payment-pending', 'deposit-pending'].includes(phase.status) && !validDate(phase.paymentPreparedAt) ||
              phase.status === 'paid' && (!phase.txHash || !Number.isSafeInteger(phase.paymentBlockNumber) ||
                phase.paymentBlockNumber < 0 || !/^0x[0-9a-f]{64}$/i.test(phase.paymentBlockHash || '') || !validDate(phase.paidAt)) ||
              phase.lastRevertedHash && !/^0x[0-9a-f]{64}$/.test(phase.lastRevertedHash) ||
              phase.paymentHistory !== undefined && (!Array.isArray(phase.paymentHistory) ||
                phase.paymentHistory.some(h => !validDate(h.at) || !validWallet(h.reviewer) ||
                  h.action !== 'no-broadcast-confirmed' || typeof h.reason !== 'string' || !h.reason.trim()))) fail();
        }
        if (leg.status === 'paid' && (leg.txHash !== leg.match.deposit.txHash ||
            leg.paymentBlockNumber !== leg.match.deposit.paymentBlockNumber ||
            leg.paymentBlockHash !== leg.match.deposit.paymentBlockHash || leg.paidAt !== leg.match.deposit.paidAt)) fail();
        if (!held(c) && [leg.match.source, leg.match.deposit].some(phase => phase.txHash || phase.status === 'paid' ||
            phase.status.endsWith('-pending'))) fail();
      }
    }
    if (campaign.template === 'sponsor' && (!/^0x[0-9a-f]{64}$/.test(c.purchaseHash || '') ||
        !validWallet(c.purchaser) || c.purchaser === c.wallet || !/^\d{1,30}$/.test(c.advertId || '') ||
        !c.qualification || c.qualification.purchaseHash !== c.purchaseHash || c.qualification.purchaser !== c.purchaser ||
        c.qualification.advertId !== c.advertId || !/^[1-9]\d{0,38}$/.test(c.qualification.amountUnits || '') ||
        BigInt(c.qualification.amountUnits) < BigInt(campaign.minPurchaseUnits))) fail();
    if (c.paymentHistory !== undefined) {
      if (!Array.isArray(c.paymentHistory)) fail();
      for (const h of c.paymentHistory) {
        if (!h || !validDate(h.at) || !validWallet(h.reviewer) || h.action !== 'no-broadcast-confirmed') fail();
        text(h.reason, 'Checkpoint payment review reason');
      }
    }
    for (const hash of [c.txHash, ...(c.legs || []).flatMap(leg =>
      [leg.match?.deposit.txHash || leg.txHash, leg.match?.source.txHash])].filter(Boolean)) {
      if (transactionHashes.has(hash)) fail();
      transactionHashes.add(hash);
    }
    if (held(c)) {
      const walletScope = `${campaign.application || 'decentbusking'}:${c.wallet}`;
      const stacks = conversion || ['pinner', 'supporter-referral'].includes(campaign.template);
      if (!stacks && heldWallets.has(walletScope)) fail();
      if (!stacks) heldWallets.add(walletScope);
      const reserved = reservations.get(c.campaignId) || { count: 0, units: 0n };
      reserved.count++;
      reserved.units += BigInt(c.amountUnits);
      reservations.set(c.campaignId, reserved);
      for (const subject of [!isSplitReferral(campaign) && c.subjectWallet, ...(campaign.template === 'referral' ? c.qualification.wallets : [])].filter(Boolean)) {
        if (heldSubjects.has(subject)) fail();
        heldSubjects.add(subject);
      }
    }
    claims.add(c.id); participantClaims.add(participantClaimKey);
  }
  for (const [campaignId, reserved] of reservations) {
    const campaign = campaigns.get(campaignId);
    if (reserved.count > campaign.maxAwards || reserved.units > BigInt(campaign.budgetUnits)) fail();
  }
  for (const campaign of value.campaigns.filter(c => c.template === 'pinner')) {
    const keys = value.claims.filter(c => c.campaignId === campaign.id && held(c)).map(c => c.qualification.participantKey);
    if (new Set(keys).size !== keys.length || campaign.supporterToken?.eligibleWallets.some(wallet =>
      !promotionSupporterRewards(campaign)?.length ||
      !value.claims.some(c => c.campaignId === campaign.id && c.wallet === wallet && held(c)))) fail();
  }
  for (const campaign of value.campaigns.filter(c => ['first-project', 'referral', 'supporter-referral'].includes(c.template) &&
      campaignSupporterBasket(c)?.length)) {
    const eligible = campaign.supporterToken?.eligibleWallets;
    const approved = value.claims.filter(c => c.campaignId === campaign.id && held(c));
    if (!Array.isArray(eligible) || new Set(eligible).size !== eligible.length ||
       eligible.some(wallet => !validWallet(wallet) ||
         !approved.some(c => giftWallets(campaign, c).includes(wallet)))) fail();
    if (isSplitReferral(campaign)) {
      const bonuses = campaign.bonusAwards || [], deliveries = campaign.supporterToken.deliveries || [];
      const recorded = value.claims.filter(c => c.campaignId === campaign.id && c.status !== 'rejected');
      if (recorded.length > campaign.maxAwards || new Set(approved.flatMap(c => giftWallets(campaign, c))).size !== eligible.length ||
          approved.length !== bonuses.length ||
          campaign.status === 'draft' && recorded.length ||
          campaign.status === 'archived' && (recorded.some(c => c.status !== 'paid') || bonuses.some(a => a.status !== 'paid') ||
            deliveries.filter(d => d.status === 'delivered').length !== eligible.length)) fail();
      for (const t of [...recorded, ...bonuses, ...deliveries]) for (const h of t.revertedHashes || []) {
        if (transactionHashes.has(h) || revertedHashes.has(h)) fail();
        revertedHashes.add(h);
      }
    }
  }
  if (value.ensGifts !== undefined) {
    if (!Array.isArray(value.ensGifts) || value.ensGifts.length > 1000) fail();
    const ids = new Set(), open = new Set();
    for (const gift of value.ensGifts) {
      if (!gift || typeof gift !== 'object' || Object.keys(gift).some(key => !DIRECT_ENS_GIFT_FIELDS.has(key)) ||
          !DIRECT_ENS_GIFT_ID.test(gift.id || '') || ids.has(gift.id) || !validWallet(gift.wallet) ||
          gift.application !== CANOPY_APPLICATION || gift.source !== 'direct' || !validDate(gift.createdAt) ||
          !validWallet(gift.grantedBy)) fail();
      if (gift.note !== undefined) text(gift.note, 'Checkpoint ENS gift note', 280);
      ids.add(gift.id);
      validateEnsGift(gift.ensName, gift.wallet,
        ensNameGiftConfig({ capAsset: 'eth', capUnits: gift.ensName?.capUnits, minLength: ENS_NAME_GIFT_DEFAULT_MIN_LENGTH }), { canopy: true });
      if (ENS_GIFT_OPEN(gift.ensName.status)) {
        if (open.has(gift.wallet)) fail();
        open.add(gift.wallet);
      }
    }
  }
  for (const campaign of value.campaigns.filter(c => c.ensGiftAwards?.length)) {
    const parties = value.claims.filter(q => q.campaignId === campaign.id);
    for (const award of campaign.ensGiftAwards) {
      if (award.source === 'basket' ? !parties.some(q => giftWallets(campaign, q).includes(award.wallet))
        : !members.has(`${campaign.id}:${award.wallet}`) &&
          !parties.some(q => q.wallet === award.wallet || q.subjectWallet === award.wallet)) fail();
    }
  }
  for (const v of value.votes) {
    const campaign = campaigns.get(v?.campaignId);
    const key = `${v?.campaignId}:${v?.wallet}:${isMusicianReferralCampaign(campaign) ? `${v?.subjectWallet}:${v?.playId}` : v?.week}`;
    const member = members.get(`${v?.campaignId}:${v?.wallet}`);
    if (!v || !validWallet(v.wallet) || !member || Date.parse(v.at) < Date.parse(member.joinedAt) ||
        v.signerWallet !== undefined && (!validWallet(v.signerWallet) || campaign.application) ||
        isMusicianReferralCampaign(campaign) && (!validWallet(v.subjectWallet) || !members.has(`${v.campaignId}:${v.subjectWallet}`)) ||
        !/^0x[0-9a-f]{64}$/.test(v.browser) || !validDate(v.at) ||
        currentPayrollPeriod(Date.parse(v.at)).week !== v.week || votes.has(key) ||
        browsers.has(v.browser) && browsers.get(v.browser) !== v.wallet) fail();
    text(v.playId, 'Checkpoint play ID', 200);
    votes.add(key); browsers.set(v.browser, v.wallet);
  }
}

const validateCheckpoint = validatePromotionCheckpoint;

export function createPromotions({ restore, save, getCheckpointUri = () => '', provider, activationProvider, routerAddress, ownerWallet,
  resolveBuskingPayee, profileIdentity,
  voteOnRadio, readPlaylist = () => [], readFunding, readSupporterInventory, readPinnerProgress, listPinners,
  readFirstProject, readSupporterMint, canopyPinners = false, ommmAddress, announcements, siteUrl, devertContractAddress = '', now = Date.now,
  verifySignature = verifyMessage, nftEscrow = NFT_ESCROW, readEscrowHeld, readEscrowInfo,
  quoteEnsGiftName, verifyEnsGiftCommit, ensGiftCommitStatus, verifyEnsGiftRegistration }) {
  const owner = address(ownerWallet);
  const nextWallet = (original, campaign) => campaign.application || !resolveBuskingPayee ? original : address(resolveBuskingPayee(original));
  const checkExpected = (command, original, recipient) => {
    if ((command.expectedRecipient === undefined ? original : address(command.expectedRecipient)) !== recipient) {
      throw new Error('Payout destination changed; refresh and review the recipient again');
    }
  };
  // The router deduplicates by work reference, not recipient. An old wallet prompt may still settle it.
  const pinnedWallet = (claim, leg, original) => {
    const target = leg || claim;
    return target.preparedWallet || ((target.paymentPreparedAt || target.lastRevertedHash ||
      claim.paymentHistory?.some(entry => entry.action === 'no-broadcast-confirmed' && entry.legId === leg?.id)) ? original : '');
  };
  const claimsForDisplay = () => {
    const campaigns = new Map(state.campaigns.map(campaign => [campaign.id, campaign]));
    const preview = (claim, leg, original, campaign) => {
      const target = leg || claim;
      if (target.status !== 'approved') return target;
      const recipient = pinnedWallet(claim, leg, original) || nextWallet(original, campaign);
      return recipient === original ? target : { ...target, nextPaymentWallet: recipient };
    };
    return state.claims.map(claim => {
      const campaign = campaigns.get(claim.campaignId);
      if (!claim.legs) return preview(claim, null, claim.wallet, campaign);
      return { ...claim, legs: claim.legs.map(leg => leg.kind === 'wallet' ? preview(claim, leg, leg.recipient, campaign) : leg) };
    });
  };
  const escrowAddress = nftEscrow?.address ? lower(nftEscrow.address) : '';
  const features = () => ({ referralSettlement: REFERRAL_SETTLEMENT_VERSION,
    campaignManagement: 'campaign-management-v1',
    referralSettlementVersions: REFERRAL_SETTLEMENT_VERSIONS, pinnerCampaign: PINNER_CAMPAIGN_VERSION,
    pinnerCampaignAssets: ['eth', 'usdc'], pinnerExtraRewards: ['eth', 'usdc', 'ommm'],
    campaignExtraRewards: ['eth', 'usdc', 'ommm'], campaignSupporterRewards: true,
    ensNameGift: Boolean(quoteEnsGiftName && verifyEnsGiftCommit && ensGiftCommitStatus && verifyEnsGiftRegistration),
    canopyEnsGift: quoteEnsGiftName && verifyEnsGiftCommit && ensGiftCommitStatus && verifyEnsGiftRegistration
      ? CANOPY_ENS_GIFT_VERSION : null,
    canopyDirectEnsGift: quoteEnsGiftName && verifyEnsGiftCommit && ensGiftCommitStatus && verifyEnsGiftRegistration
      ? CANOPY_DIRECT_ENS_GIFT_VERSION : null,
    ensGiftProofs: Boolean(verifyEnsGiftCommit && verifyEnsGiftRegistration),
    autoEnrollment: AUTO_ENROLLMENT_VERSION,
    firstProject: readFirstProject ? FIRST_PROJECT_VERSION : null, supporterContracts: readFirstProject?.deployment || null,
    canopyPinnerCampaign: canopyPinners && readPinnerProgress ? PINNER_CAMPAIGN_VERSION : null,
    supporterReferral: readSupporterMint ? CANOPY_REFERRAL_VERSION : null, canopyFunds: [...CANOPY_CAMPAIGN_FUNDS],
    supporterReferralSplit: readSupporterMint?.verifyNewcomer ? CANOPY_REFERRAL_SPLIT : null,
    canopyReferrers: readSupporterMint?.verifyNewcomer && readSupporterMint.verifyCreator ? 'canopy-referrers-v1' : null,
    canopyReferralExpansion: 'canopy-referral-expansion-v1',
    ...(escrowAddress ? { nftEscrow: nftEscrow.version, nftEscrowAddress: escrowAddress,
      canopyGiftEscrow: 'before-publish-v1' } : {}) });
  // Supporter copies already locked for this campaign in the shared RewardNftEscrow sidecar.
  // Money and escrow gates read one pinned recent block: the shared read router caches `latest` eth_calls for up to a
  // minute, which once refused an activation seconds after its USDC deposit had confirmed.
  // A few blocks (~0.6s on Base) of slack keeps a slightly lagging public endpoint from answering "header not found";
  // any pinned-read failure falls back to the previous `latest` behaviour rather than adding a new outage.
  const gateBlock = async () => {
    const latest = Number(await provider.getBlockNumber?.().catch(() => NaN));
    return Number.isSafeInteger(latest) && latest > 3 ? latest - 3 : 'latest';
  };
  const pinned = async read => {
    const blockTag = await gateBlock();
    if (blockTag === 'latest') return read('latest');
    try { return await read(blockTag); } catch { return read('latest'); }
  };
  // The production activation reader bypasses both provider caches. A recent historical
  // block can still precede the just-confirmed deposit.
  const activationRead = read => activationProvider ? read(activationProvider, 'latest') : pinned(tag => read(provider, tag));
  const escrowHeld = async (campaignId, reward, required = false) => {
    if (!escrowAddress) return 0n;
    const escrowId = id(nftEscrowLabel('campaign', campaignId));
    if (readEscrowHeld) return BigInt(await readEscrowHeld({ escrowId, campaignId, reward }));
    // An unreadable escrow counts as empty so the wallet-inventory check stays strict.
    try { return BigInt(await activationRead((reader, blockTag) =>
      new Contract(escrowAddress, NFT_ESCROW_ABI, reader).held(escrowId, reward.contract, reward.tokenId, { blockTag }))); }
    catch (error) {
      if (required) throw error;
      return 0n;
    }
  };
  async function verifiedEscrow(campaign, reward, required = 0n) {
    if (!escrowAddress && required) throw new Error('Campaign NFT escrow is not configured');
    const held = await escrowHeld(campaign.id, reward, Boolean(required));
    if (!held && !required) return 0n;
    const shortage = `Escrow ${required} copies of Supporter #${reward.tokenId} from the admin through the claim deadline before activation`;
    if (held < required) throw new Error(shortage);
    const escrowId = id(nftEscrowLabel('campaign', campaign.id));
    const escrow = new Contract(escrowAddress, NFT_ESCROW_ABI, activationProvider || provider);
    const info = readEscrowInfo ? await readEscrowInfo({ campaignId: campaign.id, escrowId, reward }) :
      await activationRead((_, blockTag) => escrow.escrows(escrowId, { blockTag }));
    const kind = info.tokenKind ?? await escrow.tokenKind(reward.contract);
    if (Number(kind) !== 1 || lower(info.depositor) !== owner ||
        !(Number(info.claimDeadline) * 1000 >= Date.parse(campaign.claimDeadline))) {
      if (required) throw new Error(shortage);
      return 0n;
    }
    return held;
  }
  function requireReferralEscrow(campaign, reward) {
    return verifiedEscrow(campaign, reward, BigInt(referralSupporterOutstanding(campaign, reward)));
  }
  const router = new Contract(routerAddress, PROMOTIONS_ROUTER_ABI, provider);
  const ommmAsset = ommmAddress ? configuredOmmmAsset(ommmAddress) : null;
  let state = { schemaVersion: 1, revision: 0, campaigns: [], claims: [], members: [], votes: [] };
  let identities;
  let initialization;
  let fault = '';
  let queue = Promise.resolve();
  const limits = new Map();
  const proofFailures = new Map();
  const run = fn => {
    const result = queue.then(fn);
    queue = result.catch(() => {});
    return result;
  };
  const initialize = () => initialization ||= (async () => {
    if (!restore || !save) throw new Error('Promotions public checkpoint storage is not configured');
    const value = await restore();
    if (value) {
      validateCheckpoint(value);
      if (value.campaigns.some(c => c.settlementWallet && c.settlementWallet !== owner)) throw new Error('Referral settlement wallet differs from the configured owner');
      state = value;
    }
  })();
  const refresh = async () => {
    await initialize();
    const latest = await restore();
    if (!latest) {
      if (state.revision !== 0) throw new Error('Promotions storage lost its current state; writes stopped');
      identities = promotionIdentities(state, profileIdentity, address);
      return;
    }
    validateCheckpoint(latest);
    if (latest.campaigns.some(c => c.settlementWallet && c.settlementWallet !== owner)) throw new Error('Referral settlement wallet differs from the configured owner');
    if (latest.revision < state.revision ||
        latest.revision === state.revision && JSON.stringify(latest) !== JSON.stringify(state)) {
      fault = 'Promotions storage revision is inconsistent; restore a verified current backup before accepting writes.';
      throw new Error(fault);
    }
    state = latest;
    identities = promotionIdentities(state, profileIdentity, address);
  };
  // Shared by signed promotion votes and wallet-pass radio votes so both follow identical qualification rules.
  // Returns 'counted', 'already' (no change needed), 'stale' (an earlier anonymous vote) or 'other-wallet'.
  function qualifyCampaignVote(next, campaign, { wallet, signer, voterId, playId, duplicate }) {
    const browser = id(voterId);
    if (next.votes.some(v => v.browser === browser && v.wallet !== wallet)) return 'other-wallet';
    const musician = isMusicianReferralCampaign(campaign);
    const week = currentPayrollPeriod(now()).week;
    const already = musician
      ? next.votes.some(v => v.campaignId === campaign.id && v.wallet === wallet && v.subjectWallet === wallet && v.playId === playId)
      : next.votes.some(v => v.campaignId === campaign.id && v.wallet === wallet && v.week === week);
    if (already) return 'already';
    if (duplicate) return 'stale';
    if (next.votes.length >= 30000) throw new Error('Promotion activity capacity reached');
    next.votes.push({ campaignId: campaign.id, wallet, ...(signer !== wallet ? { signerWallet: signer } : {}),
      browser, week, playId, at: new Date(now()).toISOString(),
      ...(musician ? { subjectWallet: wallet } : {}) });
    return 'counted';
  }
  const persist = async next => {
    validateCheckpoint(next);
    if (fault) throw new Error(fault);
    identities.assertUnchanged();
    next.revision = state.revision + 1;
    try {
      const uri = await save(structuredClone(next), state.revision);
      if (!/^ipfs:\/\//.test(uri || '')) throw new Error('Public IPFS storage receipt missing');
      state = next;
      identities = promotionIdentities(state, profileIdentity, address);
    } catch (error) {
      if (error.code === 'PROMOTIONS_STALE') {
        await refresh();
        throw error;
      }
      fault = `Promotions checkpoint is uncertain: ${error.message}. Writes stopped; restore/restart and reconcile before retrying.`;
      throw new Error(fault);
    }
  };
  // Canopy pinner/referral gifts carry Canopy work references; First Project gifts keep their historical reference.
  const giftApplication = campaign => campaign.application && campaign.template !== 'first-project'
    ? { application: campaign.application } : {};
  async function recheckSupporterMint(next, claim, campaign) {
    if (!readSupporterMint) throw new Error('Supporter referral verification is unavailable');
    const referee = next.members.find(m => m.wallet === claim.subjectWallet && m.campaignId === campaign.id);
    if (referee?.referrer !== claim.wallet) throw new Error('Referral attribution no longer matches this claim');
    const original = claim.qualification;
    const verified = await readSupporterMint({ wallet: claim.subjectWallet, mintTxHash: original.mintTxHash,
      campaign, joinedAt: referee.joinedAt, newcomer: referee.newcomer });
    if (isSplitReferral(campaign) && ['wallet', 'mintTxHash', 'tokenId', 'mintBlockHash', 'projectHash', 'firstProjectCid',
      'firstProfileCid', 'firstProjectPublishedAt', 'firstProfilePublishedAt'].some(k => verified[k] !== original[k])) {
      throw new Error('Original first project or mint evidence changed; do not replace an earned referral');
    }
    return verified;
  }
  function supporterEarners(next, campaign) {
    if (isMixedAssetReferral(campaign)) {
      if (!campaignSupporterBasket(campaign)?.length) return [];
      const completed = next.claims.filter(c => c.campaignId === campaign.id && held(c));
      const earned = (campaign.amendments || []).flatMap(amendment => amendment.earnedSupporters || []);
      if (completed.length === campaign.maxAwards) earned.push(...completed.map(c => c.wallet)
        .filter(wallet => campaign.curatedReferrers.includes(wallet)));
      return [...new Set(earned)];
    }
    if (campaign.template === 'pinner') return campaignSupporterBasket(campaign)?.length
      ? next.claims.filter(c => c.campaignId === campaign.id && held(c)).map(c => c.wallet) : [];
    if (['first-project', 'referral', 'supporter-referral'].includes(campaign.template)) {
      return campaignSupporterBasket(campaign)?.length
        ? [...new Set(next.claims.filter(c => c.campaignId === campaign.id && held(c)).flatMap(c => giftWallets(campaign, c)))] : [];
    }
    if (!isMusicianReferralCampaign(campaign)) return [];
    const recorded = campaign.supporterToken?.eligibleWallets || [];
    if (campaign.giftAwards) return recorded;
    const earned = campaignGiftWinners(campaign, next.claims, next.members)
      .filter(award => award.supporter && award.trigger !== 'top')
      .map(award => award.wallet);
    return [...new Set([...recorded, ...earned])];
  }
  // Musician-referral gifts live in giftAwards, DecentCanopy gifts in ensGiftAwards; both share the ENS commands.
  const ensGiftAward = (campaign, giftId, recipient) => [...(campaign?.giftAwards || []), ...(campaign?.ensGiftAwards || [])]
    .find(item => item.id === giftId && item.wallet === recipient);
  // An existing DecentCanopy award, or the basket award an eligible #79 recipient opens by choosing or declining.
  function canopyEnsAward(next, campaign, giftId, recipient, at) {
    if (campaign?.application !== CANOPY_APPLICATION || giftId !== CANOPY_ENS_GIFT_ID || campaign.status === 'draft') {
      throw new Error('This wallet has no selectable ENS name gift');
    }
    const existing = (campaign.ensGiftAwards || []).find(item => item.wallet === recipient);
    if (existing) return existing;
    if (!campaign.ensNameGift || !supporterEarners(next, campaign).includes(recipient)) {
      throw new Error('This wallet has no selectable ENS name gift');
    }
    const award = { id: CANOPY_ENS_GIFT_ID, wallet: recipient, source: 'basket', createdAt: at,
      ensName: { ...campaign.ensNameGift, status: 'owed', history: [] } };
    (campaign.ensGiftAwards ||= []).push(award);
    return award;
  }
  // A mainnet receipt settles ENS progress by itself: the verifiers accept only the configured admin's confirmed
  // transaction for the commitment the admin already signed, so the signed and unsigned paths share these.
  async function recordEnsCommit(ens, txHash) {
    if (!ens || !['prepared', 'committed'].includes(ens.status) || typeof verifyEnsGiftCommit !== 'function') {
      throw new Error('ENS registration is not prepared or mainnet commit verification is unavailable');
    }
    if (ens.status === 'committed' && ens.commitTxHash === lower(txHash)) return false;
    const proof = await verifyEnsGiftCommit({ txHash, commitment: ens.commitment, admin: owner });
    Object.assign(ens, { status: 'committed', commitTxHash: proof.txHash,
      commitBlockNumber: proof.blockNumber, commitBlockHash: proof.blockHash, committedAt: proof.committedAt });
    return true;
  }
  async function recordEnsRegistration(award, txHash) {
    const ens = award?.ensName;
    if (!ens || !['committed', 'delivered'].includes(ens.status) || typeof verifyEnsGiftRegistration !== 'function') {
      throw new Error('ENS registration is not committed or mainnet registration verification is unavailable');
    }
    if (ens.status === 'delivered' && ens.registerTxHash === lower(txHash)) return false;
    const proof = await verifyEnsGiftRegistration({ txHash, commitment: ens.commitment,
      label: ens.label, owner: award.wallet, admin: owner, capWei: ens.maxValueWei });
    Object.assign(ens, { status: 'delivered', registerTxHash: proof.txHash,
      registrationBlockNumber: proof.blockNumber, registrationBlockHash: proof.blockHash,
      deliveredAt: proof.deliveredAt, expiresAt: proof.expiresAt, owner: proof.owner });
    return true;
  }
  // Grant and approve may carry the commitment of a plan whose secret the admin's browser already saved.
  const ensPlan = (value, at) => {
    if (value === undefined || value === null || value === '') return null;
    if (!/^0x[0-9a-f]{64}$/i.test(String(value))) throw new Error('ENS registration commitment is invalid');
    return { status: 'prepared', commitment: String(value).toLowerCase(), preparedAt: at };
  };
  async function approvedEnsPrice(label, capUnits, granting = false) {
    if (typeof quoteEnsGiftName !== 'function') throw new Error('Ethereum mainnet ENS price verification is not configured');
    const quote = await quoteEnsGiftName(label);
    const priceWei = BigInt(quote.baseWei) + BigInt(quote.premiumWei);
    if (!quote.available) {
      throw new Error(granting ? 'Name is not available; grant another name or let the recipient choose'
        : 'Name is no longer available; reject it so the recipient can choose another');
    }
    if (BigInt(quote.premiumWei) > 0n) {
      throw new Error(granting ? 'Premium ENS names are not covered; grant another name'
        : 'Premium ENS names are not covered; ask the recipient to choose another');
    }
    if (priceWei <= 0n || priceWei > BigInt(capUnits)) {
      throw new Error(granting ? 'Current one-year ENS price is above this grant\'s per-name cap'
        : 'Current one-year ENS price is above the published per-name cap');
    }
    return priceWei.toString();
  }
  function summary(campaign, admin = false) {
    const claims = state.claims.filter(c => c.campaignId === campaign.id);
    const reserved = claims.filter(held);
    const committed = reserved.reduce((n, c) => n + BigInt(c.amountUnits), 0n);
    const total = status => claims.filter(c => c.status === status).reduce((n, c) => n + BigInt(c.amountUnits), 0n);
    const { announcement, ...offer } = campaign;
    const legTotal = status => claims.flatMap(c => c.legs || []).filter(leg => leg.kind === 'wallet' && leg.status === status)
      .reduce((n, leg) => n + BigInt(leg.amountUnits), 0n);
    const special = isMusicianReferralCampaign(campaign);
    const supporterRewards = campaignSupporterBasket(campaign);
    const eligibleWallets = supporterRewards?.length ? supporterEarners(state, campaign) : [];
    const displayAward = award => {
      if (award.status !== 'approved') return award;
      const recipient = pinnedWallet(award, null, award.wallet) || nextWallet(award.wallet, campaign);
      return recipient === award.wallet ? award : { ...award, nextPaymentWallet: recipient };
    };
    return { ...offer, ...(admin && announcement ? { announcement } : {}),
      ...(campaign.giftAwards && { giftAwards: campaign.giftAwards.map(displayAward) }),
      ...(campaign.bonusAwards && { bonusAwards: campaign.bonusAwards.map(displayAward) }),
      ...(supporterRewards?.length ? { supporterToken: { ...campaign.supporterToken,
        eligibleWallets, nextWallets: Object.fromEntries(eligibleWallets.flatMap(w => {
          // Only previously unprepared lots can move. A delivery row always pins that token's route.
          const recipient = campaignSupporterBasket(campaign).some(token => !campaign.supporterToken?.deliveries?.some(d =>
            d.wallet === w && (d.tokenKey || supporterRewardKey()) === supporterRewardKey(token))) ? nextWallet(w, campaign) : w;
          return recipient !== w ? [[w, recipient]] : [];
        })) } } : {}),
      ...(isMusicianReferralCampaign(campaign) || campaign.template === 'custom' ? { giftReserveUnits: giftReserve(campaign).toString(),
        giftPaidUnits: giftPaid(campaign).toString() } : {}),
      committedUnits: committed.toString(), approvedUnits: special && !isMixedAssetReferral(campaign) ? legTotal('approved').toString() : total('approved').toString(),
      paymentPendingUnits: special && !isMixedAssetReferral(campaign) ? legTotal('payment-pending').toString() : total('payment-pending').toString(),
      paidUnits: special && !isMixedAssetReferral(campaign) ? claims.reduce((n, c) => n + sourcePaidUnits(c), 0n).toString() : total('paid').toString(),
      remainingUnits: (BigInt(campaign.budgetUnits) - committed).toString(),
      ...(isSplitReferral(campaign) ? {
        creatorCommittedUnits: String(BigInt(campaign.creatorRewardUnits) * BigInt(reserved.length)),
        creatorPaidUnits: String((campaign.bonusAwards || []).filter(a => a.status === 'paid').reduce((n, a) => n + BigInt(a.amountUnits), 0n)),
      } : {}),
      remainingAwards: Math.max(0, Math.min(campaign.maxAwards -
        (special || isSplitReferral(campaign) ? claims.filter(claim => claim.status !== 'rejected').length : reserved.length),
        Number((BigInt(campaign.budgetUnits) - committed) / BigInt(campaign.rewardUnits)))),
      applications: claims.length, awaitingReview: claims.filter(c => ['submitted', 'needs-evidence'].includes(c.status)).length,
      ...(isMusicianReferralCampaign(campaign) ? {
        qualifiedConversions: claims.filter(c => c.status !== 'rejected').length,
        fundingNeededUnits: claims.flatMap(c => c.legs || []).filter(leg => leg.kind === 'funding-needed' && leg.status !== 'paid')
          .reduce((n, leg) => n + BigInt(leg.amountUnits), 0n).toString(),
      } : {}),
      ...(isMixedAssetReferral(campaign) ? { assetTotals: Object.fromEntries(Object.entries(campaignAssetBudgets(campaign)).map(([assetId, budget]) => {
        const sum = (list, filter = () => true) => list.flatMap(c => c.legs || [])
          .filter(leg => referralLegAsset(campaign, leg.id).id === assetId && filter(leg))
          .reduce((n, leg) => n + BigInt(leg.amountUnits), 0n);
        const committed = sum(reserved);
        return [assetId, { budgetUnits: budget, committedUnits: committed.toString(),
          remainingUnits: (BigInt(budget) - committed).toString(),
          approvedUnits: sum(reserved, leg => leg.kind === 'wallet' && leg.status === 'approved').toString(),
          paymentPendingUnits: sum(reserved, leg => leg.kind === 'wallet' && leg.status === 'payment-pending').toString(),
          paidUnits: reserved.reduce((n, c) => n + sourcePaidUnits(c, campaign, assetId), 0n).toString() }];
      })) } : {}) };
  }
  const open = campaign => campaign.status === 'published' && Date.parse(campaign.startsAt) <= now() &&
    now() < Date.parse(campaign.endsAt) && (!(isMusicianReferralCampaign(campaign) || isSplitReferral(campaign)) ||
      state.claims.filter(claim => claim.campaignId === campaign.id && claim.status !== 'rejected').length < campaign.maxAwards);
  // Each fund holds one balance per asset, so commitments only compete within the same fund and asset.
  const assetIdsOf = campaign => Object.keys(campaignAssetBudgets(campaign));
  const assetFor = (campaign, assetId) => !isMixedAssetReferral(campaign) && campaignAsset(campaign).id === assetId
    ? campaignAsset(campaign) : rewardAsset(assetId);
  const giftReserve = c => c.giftAwards ? c.giftAwards.reduce((n, a) => n + BigInt(a.amountUnits), 0n) : campaignGiftReserveUnits(c);
  const giftPaid = c => (c.giftAwards || []).filter(a => a.status === 'paid').reduce((n, a) => n + BigInt(a.amountUnits), 0n);
  // Pinner extras are separate fixed bonuses in other assets, tracked in campaign.bonusAwards.
  const reservedIn = (next, campaign, assetId = campaignAsset(campaign).id) => {
    const bucket = next.campaigns.filter(c => c.fund === campaign.fund);
    const primary = new Set(bucket.filter(c => assetIdsOf(c).includes(assetId)).map(c => c.id));
    return next.claims.filter(c => held(c) && primary.has(c.campaignId)).reduce((n, c) =>
      n + unpaidReservedUnits(c, next.campaigns.find(p => p.id === c.campaignId), assetId), 0n) +
      bucket.flatMap(c => [...(primary.has(c.id) ? c.giftAwards || [] : []), ...(c.bonusAwards || []).filter(a => a.asset === assetId)])
        .filter(a => a.status !== 'paid').reduce((n, a) => n + BigInt(a.amountUnits), 0n);
  };
  async function assertPublishable(next, campaign) {
    if (campaign.template === 'first-project' && !readFirstProject) {
      throw new Error('First Project is unavailable until the deployed creator collection and seller listings are configured and verified');
    }
    if (campaign.template === 'first-project') await readFirstProject.ready?.();
    if (campaign.template === 'pinner') {
      if (campaign.qualificationVersion !== PINNER_CAMPAIGN_VERSION) throw new Error('Legacy pinner campaign is draft-only: edit and save the campaign timebox and bonus terms before publishing');
      if (!readPinnerProgress) throw new Error('Independent pinning qualification is not configured');
      readPinnerProgress({ wallet: owner, campaignId: campaign.id, startsAt: campaign.startsAt,
        endsAt: campaign.endsAt, joinedAt: campaign.startsAt, qualifyingDays: campaign.qualifyingDays,
        ...(campaign.application ? { application: campaign.application } : {}) });
    }
    if (campaign.template === 'supporter-referral' && (!readSupporterMint || isSplitReferral(campaign) && !readSupporterMint.verifyNewcomer)) {
      throw new Error('Supporter referrals are unavailable until the Base creator minter is configured');
    }
    if (campaign.canopyReferrers && !readSupporterMint?.verifyCreator) throw new Error('Canopy-wide referrers are unavailable until creator verification is configured');
    validateReferralSettlement(campaign);
    if ((campaign.gifts?.some(gift => gift.ensName) || campaign.ensNameGift) && !features().ensNameGift) {
      throw new Error('Ethereum mainnet ENS gift verification is not configured');
    }
    if (campaign.settlementVersion) {
      if (campaign.status === 'draft' && !isMixedAssetReferral(campaign) && campaignAsset(campaign).id === 'eth' &&
          Math.abs(now() - Date.parse(campaign.fundMatchQuote.quotedAt)) > 300000) throw new Error('Refresh the publication quote and review the fixed matches before signing');
      for (const reward of campaignSupporterBasket(campaign)) {
        if (isMixedAssetReferral(campaign)) {
          await requireReferralEscrow(campaign, reward);
          continue;
        }
        const token = new Contract(reward.contract, SUPPORTER_REWARD_ABI, provider);
        const stock = readSupporterInventory ? await readSupporterInventory(reward, owner) : {
          erc1155: await token.supportsInterface('0xd9b67a26'), balanceUnits: await token.balanceOf(owner, reward.tokenId) };
        if (!stock.erc1155 || BigInt(stock.balanceUnits) < 1n) throw new Error(`Admin must hold Base ERC-1155 Supporter #${reward.tokenId}`);
      }
    }
    if (['pinner', 'first-project', 'referral', 'supporter-referral'].includes(campaign.template) ||
        campaignSharesSplitGift(next, campaign)) await assertSupporterCoverage(next, campaign, { activation: true });
    if (campaign.template === 'sponsor-match') throw new Error('Sponsor matching is draft-only until fund-to-fund settlement is implemented and verified');
    if (now() >= Date.parse(campaign.endsAt)) throw new Error('Offer has expired');
    await assertFundCoverage(next, campaign);
  }
  function campaignSharesSplitGift(next, campaign) {
    return campaignSupporterBasket(campaign)?.some(reward => next.campaigns.some(c => isSplitReferral(c) &&
      ['published', 'paused', 'closed'].includes(c.status) && supporterRewardKey(c.supporterRewards[0]) === supporterRewardKey(reward)));
  }
  async function assertSupporterCoverage(next, campaign, { activation = false, fullCoverage = false } = {}) {
    for (const reward of campaignSupporterBasket(campaign) || []) {
      const key = supporterRewardKey(reward);
      const strict = fullCoverage || next.campaigns.some(c => isSplitReferral(c) &&
        (c.id === campaign.id || ['published', 'paused', 'closed'].includes(c.status)) && supporterRewardKey(c.supporterRewards[0]) === key);
      const stock = readSupporterInventory ? await readSupporterInventory(reward, owner) : await activationRead(async (reader, blockTag) => {
        const token = new Contract(reward.contract, SUPPORTER_REWARD_ABI, reader);
        return { erc1155: await token.supportsInterface('0xd9b67a26', { blockTag }), balanceUnits: await token.balanceOf(owner, reward.tokenId, { blockTag }) };
      });
      let obligations = 0n;
      for (const c of next.campaigns) {
        if (!(c.id === campaign.id || ['published', 'paused', 'closed'].includes(c.status) || strict && c.status === 'archived') ||
            !campaignSupporterBasket(c)?.some(t => supporterRewardKey(t) === key)) continue;
        if (strict && isMixedAssetReferral(c)) continue; // This version can ONLY deliver from its segregated escrow.
        const delivered = (c.supporterToken?.deliveries || []).filter(d =>
          (d.tokenKey || supporterRewardKey()) === key && d.status === 'delivered').length;
        const count = c.status !== 'archived' && (strict || ['pinner', 'first-project', 'referral', 'supporter-referral'].includes(c.template))
          ? (isSplitReferral(c) ? splitGiftCopies(c) : c.maxAwards) : supporterEarners(next, c).length;
        const unpaid = BigInt(Math.max(0, count - delivered));
        // A lot only backs its own offer. Existing wallet-backed offers can still settle.
        const canopy = c.application === CANOPY_APPLICATION;
        const locked = canopy ? await verifiedEscrow(c, reward, activation && c.id === campaign.id ? unpaid : 0n)
          : strict ? 0n : await escrowHeld(c.id, reward);
        obligations += unpaid > locked ? unpaid - locked : 0n;
      }
      if (!stock.erc1155 || BigInt(stock.balanceUnits) < obligations) {
        throw new Error(`Admin inventory cannot cover ${obligations} promised Base ERC-1155 #${reward.tokenId} gifts beyond escrowed copies`);
      }
    }
  }
  async function assertFundCoverage(next, campaign) {
    const paid = (c, assetId) => next.claims.filter(q => q.campaignId === c.id)
      .reduce((sum, q) => sum + (c.settlementVersion ? sourcePaidUnits(q, c, assetId) : q.status === 'paid' ? BigInt(q.amountUnits) : 0n), 0n) + giftPaid(c);
    const extras = campaignBonuses;
    const committed = next.campaigns.filter(c => c.fund === campaign.fund &&
      (c.id === campaign.id || ['published', 'paused', 'closed'].includes(c.status)));
    for (const assetId of new Set([...assetIdsOf(campaign), ...extras(campaign).map(x => x.asset)])) {
      const exposure = committed.reduce((n, c) => {
        const primary = assetIdsOf(c).includes(assetId) ? BigInt(campaignAssetBudgets(c)[assetId]) + giftReserve(c) - paid(c, assetId) : 0n;
        const extra = extras(c).find(x => x.asset === assetId);
        const extraPaid = (c.bonusAwards || []).filter(a => a.asset === assetId && a.status === 'paid').reduce((m, a) => m + BigInt(a.amountUnits), 0n);
        return n + primary + (extra ? BigInt(extra.budgetUnits) - extraPaid : 0n);
      }, 0n) + next.campaigns.filter(c => campaign.template === 'supporter-referral' && c.fund === campaign.fund && c.status === 'archived')
        .flatMap(c => c.bonusAwards || []).filter(a => a.status !== 'paid' && a.asset === assetId)
        .reduce((n, a) => n + BigInt(a.amountUnits), 0n);
      const asset = assetFor(campaign, assetId);
      if (await funding(campaign.fund, asset, { fresh: true }) < exposure) {
        throw new Error(assetIdsOf(campaign).includes(assetId) ? 'Fund balance cannot cover campaign budgets and gifts already earmarked, including other campaign commitments'
          : `${asset.symbol} fund balance cannot cover the extra ${asset.symbol} bonuses already earmarked`);
      }
    }
  }
  async function funding(fundSlug = PROMOTIONS_FUND, asset = CAMPAIGN_ASSETS.usdc, { fresh = false } = {}) {
    if (!isPromotionsFund(fundSlug)) throw new Error('A dedicated Promotionals fund is required');
    if (asset.id === 'ommm' && (!ommmAsset || lower(asset.address) !== ommmAsset.address)) throw new Error('This campaign’s shared Ommm deployment is unavailable; never substitute USDC or an old token');
    if (readFunding) return readFunding(fundSlug, asset.id);
    const read = fresh ? activationRead : fn => fn(provider, 'latest');
    if (asset.id === 'ommm') {
      const network = await (fresh && activationProvider ? activationProvider : provider).getNetwork();
      if (Number(network.chainId) !== 8453) throw new Error('Promotions require Base');
      const shared = new Contract(asset.address, ['function asset() view returns(address)', 'function INITIAL_PRICE() view returns(uint256)',
        'function MAX_DROP_BPS() view returns(uint256)', 'function prototypeRetired() view returns(bool)', 'function paused() view returns(bool)'], provider);
      if (lower(await shared.asset()) !== lower(PROMOTIONS_USDC) || await shared.INITIAL_PRICE() !== 100n ||
          await shared.MAX_DROP_BPS() !== 1000n || await shared.prototypeRetired() || await shared.paused()) {
        throw new Error('Shared Ommm v1 backing/economics are invalid or the token is unavailable');
      }
    }
    if (Number((await provider.getNetwork()).chainId) !== 8453) throw new Error('Promotions require Base');
    if (asset.id === 'eth') {
      const fundId = id(fundSlug);
      const [fund, balance, actual, paused, role, approved] = await read(async (reader, blockTag) => {
        const contract = router.connect(reader);
        const adminRole = await contract.DEFAULT_ADMIN_ROLE({ blockTag });
        return Promise.all([
          contract.funds(fundId, { blockTag }), contract.fundBalances(fundId, asset.address, { blockTag }),
          reader.getBalance(routerAddress, blockTag), contract.paused({ blockTag }), contract.hasRole(adminRole, owner, { blockTag }),
          contract.approvedAssets(asset.address, { blockTag }),
        ]);
      });
      if (!fund.exists || !fund.active || paused || !role || !approved) {
        throw new Error(`Create and activate ${fundSlug} in Settlements Router; verify owner role, ETH and unpaused router`);
      }
      return balance < actual ? balance : actual;
    }
    const fundId = id(fundSlug);
    const [fund, balance, actual, paused, role, decimals, approved] = await read(async (reader, blockTag) => {
      const contract = router.connect(reader);
      const token = new Contract(asset.address, ['function balanceOf(address) view returns (uint256)', 'function decimals() view returns (uint8)'], reader);
      const adminRole = await contract.DEFAULT_ADMIN_ROLE({ blockTag });
      return Promise.all([
        contract.funds(fundId, { blockTag }), contract.fundBalances(fundId, asset.address, { blockTag }),
        token.balanceOf(routerAddress, { blockTag }), contract.paused({ blockTag }), contract.hasRole(adminRole, owner, { blockTag }),
        token.decimals(), contract.approvedAssets(asset.address, { blockTag }),
      ]);
    });
    if (!fund.exists || !fund.active || paused || !role || Number(decimals) !== asset.decimals || !approved) {
      throw new Error(`Create and activate ${fundSlug} in Settlements Router; verify owner role, ${asset.symbol} and unpaused router`);
    }
    return balance < actual ? balance : actual;
  }
  async function sponsorEvidence(claim, campaign) {
    if (Number((await provider.getNetwork()).chainId) !== 8453) throw new Error('DVert purchase verification requires Base');
    const { purchaseHash, purchaser, advertId } = claim;
    if (!isAddress(devertContractAddress) || !/^0x[0-9a-f]{64}$/i.test(purchaseHash || '')) throw new Error('Configured DVert source and purchase transaction required');
    const receipt = await provider.getTransactionReceipt(purchaseHash);
    if (!receipt || Number(receipt.status) !== 1 || await provider.getBlockNumber() - receipt.blockNumber + 1 < 2) throw new Error('DVert purchase needs two confirmed Base blocks');
    if ((await provider.getBlock(receipt.blockNumber))?.hash !== receipt.blockHash) throw new Error('DVert purchase is not in the canonical Base block');
    const events = new Interface(['event CampaignCreated(uint256 indexed campaignId,address indexed advertiser,uint64 indexed weekId,string title,string audioURI,uint128 offerUnits,uint64 startedAt,uint64 expiresAt)']);
    const created = receipt.logs.map((log, index) => {
      if (lower(log.address) !== lower(devertContractAddress)) return null;
      try { return { index, event: events.parseLog(log) }; } catch { return null; }
    }).filter(item => item?.event?.name === 'CampaignCreated');
    const match = created.find(({ event: e }) => String(e.args.campaignId) === advertId && lower(e.args.advertiser) === purchaser &&
      e.args.offerUnits > 0n && Number(e.args.startedAt) * 1000 >= Date.parse(campaign.startsAt) &&
      Number(e.args.startedAt) * 1000 < Date.parse(campaign.endsAt));
    if (!match) throw new Error('No matching paid DVert campaign created within this promotion');
    const event = match.event;
    if (event.args.offerUnits < BigInt(campaign.minPurchaseUnits)) throw new Error('DVert purchase is below the published minimum');
    const preceding = Math.max(-1, ...created.filter(item => item.index < match.index).map(item => item.index));
    const paid = receipt.logs.slice(preceding + 1, match.index).some(log => {
      if (lower(log.address) !== lower(PROMOTIONS_USDC)) return false;
      try {
        const transfer = paymentInterface.parseLog(log);
        return transfer?.name === 'Transfer' && lower(transfer.args.from) === purchaser &&
          lower(transfer.args.to) === lower(devertContractAddress) && transfer.args.value === event.args.offerUnits;
      } catch { return false; }
    });
    if (!paid) throw new Error('Missing exact native Base USDC purchase transfer for this DVert campaign');
    return { purchaseHash, purchaser, advertId, amountUnits: String(event.args.offerUnits) };
  }
  async function setSponsorEvidence(next, claim, campaign, command) {
    claim.purchaseHash = text(command.purchaseHash, 'Purchase hash', 66).toLowerCase();
    claim.purchaser = address(command.purchaser);
    if (identities.key(claim.purchaser) === claim.wallet) throw new Error('Sponsor self-referrals are not eligible');
    claim.advertId = text(command.advertId, 'Advert campaign ID', 30);
    if (next.claims.some(c => c.id !== claim.id && c.purchaseHash === claim.purchaseHash && c.advertId === claim.advertId &&
        c.status !== 'rejected')) throw new Error('DVert conversion already claimed');
    claim.qualification = await sponsorEvidence(claim, campaign);
  }
  function setBuddySubject(next, claim, command) {
    claim.subjectWallet = identities.key(address(command.subjectWallet));
    if (claim.subjectWallet === claim.wallet) throw new Error('The helper and musician must be different wallets');
    if (next.claims.some(c => c.id !== claim.id && c.subjectWallet === claim.subjectWallet && c.status !== 'rejected')) {
      throw new Error('This musician already has a buddy-onboarding claim');
    }
  }
  function referralEvidence(next, claim, campaign) {
    const week = currentPayrollPeriod(now()).week;
    const joins = next.members.filter(m => m.campaignId === claim.campaignId && m.referrer === claim.wallet);
    const active = new Map(next.votes.filter(v => v.campaignId === campaign.id &&
      (campaign.activityWindow === 'offer-window' || v.week === week)).map(v => [v.wallet, v]));
    const qualified = joins.filter(m => active.has(m.wallet) && identities.get(m.wallet).recordWallet === m.wallet);
    if (qualified.length < campaign.requiredReferrals) {
      const count = campaign.requiredReferrals === 2 ? 'Two' : campaign.requiredReferrals;
      const window = campaign.activityWindow === 'current-week' ? 'this New York week' : 'during this offer';
      throw new Error(`${count} registered referrals must each vote on a song ${window}`);
    }
    const wallets = qualified.slice(0, campaign.requiredReferrals).map(m => m.wallet);
    const activity = wallets.map(wallet => {
      const { playId, at, week: voteWeek } = active.get(wallet);
      return { wallet, playId, at, week: voteWeek };
    });
    return { week, window: campaign.activityWindow, wallets, activity };
  }
  function mintedTrackEvidence(wallet, uploadTrackIds = null) {
    const tracks = readPlaylist();
    if (!Array.isArray(tracks)) throw new Error('Playlist evidence is unavailable; do not qualify this conversion');
    const allowed = Array.isArray(uploadTrackIds) ? new Set(uploadTrackIds) : null;
    const profile = identities.get(wallet);
    if (!profile.recordWallet) throw new Error('Conflicting musician profiles; steward review required');
    const track = tracks.find(item => item && item.mintStatus === 'minted' && (!allowed || allowed.has(item.trackId)) &&
      /^\d+$/.test(String(item.tokenId || '')) &&
      profile.wallets.includes(lower(item.mintRecipient)) && item.trackId);
    if (!track) throw new Error('Referred musician needs a verified minted track in the DecentBusking playlist');
    return { trackId: track.trackId, tokenId: String(track.tokenId), mintStatus: track.mintStatus,
      mintRecipient: lower(track.mintRecipient), title: text(track.title || '', 'Minted track title', 120) };
  }
  function musicianReferralEvidence(next, claim, campaign) {
    const member = next.members.find(item => item.campaignId === campaign.id && item.wallet === claim.subjectWallet);
    if (!member || member.referrer !== claim.wallet) throw new Error('The musician must be attributed to this referrer');
    const votes = next.votes.filter(v => v.campaignId === campaign.id && v.subjectWallet === claim.subjectWallet &&
      Date.parse(v.at) >= Date.parse(member.joinedAt) && Date.parse(v.at) >= Date.parse(campaign.startsAt) &&
      Date.parse(v.at) < Date.parse(campaign.endsAt));
    const playIds = [...new Set(votes.map(v => v.playId))].sort();
    const { requiredVotes } = musicianReferralConfig(campaign);
    if (playIds.length < requiredVotes) {
      throw new Error(`${playIds.length}/${requiredVotes} distinct signed song votes recorded; qualification is all-or-nothing`);
    }
    playIds.splice(requiredVotes);
    identities.key(member.referrer);
    const track = mintedTrackEvidence(member.wallet, member.uploadTrackIds);
    if (track.mintRecipient !== member.wallet) {
      member.uploadMintRecipients = { ...member.uploadMintRecipients, [track.trackId]: track.mintRecipient };
    }
    return { voteCount: playIds.length, playIds, track };
  }
  function pinnerStandings(next, campaign) {
    if (!readPinnerProgress) throw new Error('Independent pinning qualification is not configured');
    const rows = next.members.filter(m => m.campaignId === campaign.id).map(member => {
      const claim = next.claims.find(c => c.campaignId === campaign.id && c.wallet === member.wallet);
      const readNode = wallet => readPinnerProgress({ wallet, campaignId: campaign.id,
        startsAt: campaign.startsAt, endsAt: campaign.endsAt, joinedAt: member.joinedAt, qualifyingDays: campaign.qualifyingDays,
        ...(campaign.application ? { application: campaign.application } : {}) });
      let progress = readNode(member.wallet);
      // Do not splice days across node registrations. If there is no registration
      // on the ledger wallet, look for the actual node on the current Busking wallet.
      if (!campaign.application && progress.status === 'not-enrolled') {
        const profile = identities.get(member.wallet);
        if (profile.recordWallet && profile.currentWallet !== member.wallet) progress = readNode(profile.currentWallet);
      }
      return { wallet: member.wallet, joinedAt: member.joinedAt, ...progress,
        ...(claim && held(claim) ? { ...claim.qualification, status: 'active', completedDays: campaign.qualifyingDays } : {}),
        rejected: claim?.status === 'rejected' };
    });
    const completed = rows.filter(row => row.completedAt && !row.rejected)
      .sort((a, b) => a.completedAt.localeCompare(b.completedAt) || a.joinedAt.localeCompare(b.joinedAt) || a.wallet.localeCompare(b.wallet));
    const nodeKeys = new Set();
    const winners = completed.filter(row => {
      if (nodeKeys.has(row.participantKey)) return false;
      nodeKeys.add(row.participantKey);
      return true;
    });
    return rows.map(row => ({ ...row, rank: winners.findIndex(winner => winner.wallet === row.wallet) + 1 || null,
      eligible: winners.slice(0, campaign.maxAwards).some(winner => winner.wallet === row.wallet) }));
  }
  function pinnerEvidence(next, claim, campaign) {
    const progress = pinnerStandings(next, campaign).find(row => row.wallet === claim.wallet);
    if (!progress?.eligible) throw new Error('Finish the required independently verified days and qualify within the first campaign bonus slots');
    return { participantKey: progress.participantKey, completedAt: progress.completedAt,
      days: progress.days.filter(day => day.qualified).slice(0, campaign.qualifyingDays) };
  }
  // Active pinner nodes join every open pinning campaign; joining never shortens counted days before activation.
  function autoEnrollPinners(next, at) {
    if (!listPinners) return 0;
    let joined = 0;
    const pinnersFor = new Map();
    for (const campaign of next.campaigns.filter(c => c.template === 'pinner' &&
      c.qualificationVersion === PINNER_CAMPAIGN_VERSION && open(c))) {
      const app = campaign.application || 'decentbusking';
      if (!pinnersFor.has(app)) {
        const listed = campaign.application ? listPinners(campaign.application) : listPinners();
        pinnersFor.set(app, listed.filter(pinner => pinner.status === 'active' && validPinnerSince(pinner.activeSince)));
      }
      for (const pinner of pinnersFor.get(app)) {
        const nodeWallet = lower(pinner.wallet);
        const wallet = campaign.application ? nodeWallet : identities.get(nodeWallet).recordWallet;
        if (!wallet) continue;
        if (next.members.some(m => m.wallet === wallet && m.campaignId === campaign.id) || next.members.length >= 10000) continue;
        const joinedAt = new Date(Math.min(now(), Math.max(Date.parse(campaign.startsAt), Date.parse(pinner.activeSince)))).toISOString();
        next.members.push({ wallet, campaignId: campaign.id, referrer: '', joinedAt, termsVersion: campaign.version,
          acceptedAt: at, attributionHistory: [], uploadTrackIds: [], enrollment: 'pinner-node' });
        joined++;
      }
    }
    return joined;
  }
  function validPinnerSince(value) {
    return typeof value === 'string' && Number.isFinite(Date.parse(value)) && Date.parse(value) <= now();
  }
  // A musician whose recorded inviter is a whitelisted (or registered) referrer joins on their first signed vote.
  function autoEnrollInvited(next, campaign, wallet, at) {
    if (!isMusicianReferralCampaign(campaign) || !open(campaign) ||
      next.members.some(m => m.wallet === wallet)) return false;
    const referrer = next.inviters?.find(i => i.wallet === wallet)?.referrer;
    if (!referrer || referrer === wallet || !identities.get(referrer).recordWallet) return false;
    const curated = campaign.curatedReferrers?.includes(referrer);
    if (!curated && !next.members.some(m => m.wallet === referrer && m.campaignId === campaign.id)) return false;
    if (next.members.length >= 9999) return false;
    if (curated && !next.members.some(m => m.wallet === referrer && m.campaignId === campaign.id)) {
      next.members.push({ wallet: referrer, campaignId: campaign.id, referrer: '', joinedAt: at, termsVersion: campaign.version,
        acceptedAt: at, attributionHistory: [], uploadTrackIds: [], enrollment: 'whitelisted-referrer' });
    }
    next.members.push({ wallet, campaignId: campaign.id, referrer, joinedAt: at, termsVersion: campaign.version,
      acceptedAt: at, attributionHistory: [], uploadTrackIds: ownMintedTrack(wallet), enrollment: 'invited-musician' });
    return true;
  }
  function ownMintedTrack(wallet) {
    try { return [mintedTrackEvidence(wallet).trackId]; } catch { return []; }
  }
  // Files claims for participants who already meet the published rules; the owner still reviews and pays them.
  function autoClaims(next, at) {
    let claimed = 0;
    for (const campaign of next.campaigns.filter(c => ['published', 'paused', 'closed'].includes(c.status) &&
      now() <= Date.parse(c.claimDeadline))) {
      const base = wallet => ({ id: randomUUID(), campaignId: campaign.id, wallet, fund: campaign.fund,
        amountUnits: campaign.rewardUnits, status: 'submitted', createdAt: at, termsVersion: campaign.version, history: [],
        ...(campaign.application ? { application: campaign.application } : {}) });
      if (campaign.template === 'pinner' && campaign.qualificationVersion === PINNER_CAMPAIGN_VERSION) {
        let rows;
        try { rows = pinnerStandings(next, campaign); } catch { continue; }
        for (const row of rows.filter(r => r.eligible && (campaign.application || identities.get(r.wallet).recordWallet) &&
          !next.claims.some(c => c.campaignId === campaign.id && c.wallet === r.wallet))) {
          const claim = { ...base(row.wallet), evidence: 'Independently verified pinning days inside the campaign timebox' };
          try { claim.qualification = pinnerEvidence(next, claim, campaign); } catch { continue; }
          next.claims.push(claim); claimed++;
        }
      } else if (isMusicianReferralCampaign(campaign)) {
        for (const member of next.members.filter(m => m.campaignId === campaign.id && m.referrer)) {
          if (!identities.get(member.wallet).recordWallet || !identities.get(member.referrer).recordWallet) continue;
          if (next.claims.filter(c => c.campaignId === campaign.id && c.status !== 'rejected').length >= campaign.maxAwards) break;
          if (!next.members.some(m => m.campaignId === campaign.id && m.wallet === member.referrer) ||
            next.claims.some(c => c.campaignId === campaign.id && c.subjectWallet === member.wallet)) continue;
          if (member.enrollment === 'invited-musician' && !member.uploadTrackIds?.length) member.uploadTrackIds = ownMintedTrack(member.wallet);
          const claim = { ...base(member.referrer), subjectWallet: member.wallet,
            evidence: 'Automatic: the invited musician has a minted track and cast the required signed votes' };
          try {
            claim.qualification = musicianReferralEvidence(next, claim, campaign);
            claim.legs = musicianReferralLegs(claim.wallet, claim.subjectWallet, campaign);
          } catch { continue; }
          next.claims.push(claim); claimed++;
        }
      }
    }
    return claimed;
  }
  function participantStats(wallet, pinning = new Map(), external = false) {
    const campaigns = state.campaigns.filter(c => !external && isMusicianReferralCampaign(c));
    const result = [];
    for (const campaign of campaigns) {
      const memberWallets = state.members.filter(m => m.campaignId === campaign.id).map(m => m.wallet);
      const invited = !!campaign.curatedReferrers?.includes(wallet);
      if (!memberWallets.includes(wallet) && !invited) continue;
      const config = musicianReferralConfig(campaign);
      const claims = state.claims.filter(c => c.campaignId === campaign.id);
      const earned = claims.filter(c => c.status !== 'rejected' && c.legs?.some(l => l.recipient === wallet));
      const totals = (status, assetId) => earned.flatMap(c => c.legs || []).filter(l => l.kind === 'wallet' && l.recipient === wallet &&
        l.status === status && (!assetId || referralLegAsset(campaign, l.id).id === assetId))
        .reduce((n, l) => n + BigInt(l.amountUnits), 0n);
      const relevantMembers = state.members.filter(m => m.campaignId === campaign.id && (m.referrer === wallet || m.wallet === wallet));
      const supporterEligible = supporterEarners(state, campaign).includes(wallet);
      const occupiedConversions = claims.filter(claim => claim.status !== 'rejected').length;
      const remainingConversions = Math.max(0, Math.min(
        campaign.maxAwards - occupiedConversions,
        Number((BigInt(campaign.budgetUnits) - BigInt(summary(campaign).committedUnits)) /
          BigInt(config.rewardUnits))));
      const ownConversion = state.members.find(member => member.campaignId === campaign.id &&
        member.wallet === wallet && member.referrer);
      const referred = relevantMembers.map(member => {
        const track = (() => {
          try { return mintedTrackEvidence(member.wallet, member.uploadTrackIds); } catch { return null; }
        })();
        const progress = new Set(state.votes.filter(v => v.campaignId === campaign.id &&
          Date.parse(v.at) >= Date.parse(member.joinedAt) && (!isMusicianReferralCampaign(campaign) || v.subjectWallet === member.wallet) &&
          Date.parse(v.at) < Date.parse(campaign.endsAt)).map(v => v.playId));
        return { wallet: member.wallet, self: member.wallet === wallet,
          referrer: member.referrer, voteProgress: Math.min(config.requiredVotes, progress.size),
          track: track ? { trackId: track.trackId, tokenId: track.tokenId } : null, trackState: track ? 'minted' : 'missing-minted-track' };
      });
      const radar = (state.inviters || []).filter(i => i.referrer === wallet &&
        !state.members.some(m => m.campaignId === campaign.id && m.wallet === i.wallet)).map(i => {
        const track = (() => { try { return mintedTrackEvidence(i.wallet); } catch { return null; } })();
        return { wallet: i.wallet, self: false, referrer: wallet, voteProgress: 0, radar: true,
          joinable: !state.members.some(m => m.wallet === i.wallet),
          track: track ? { trackId: track.trackId, tokenId: track.tokenId } : null, trackState: track ? 'minted' : 'missing-minted-track' };
      });
      if (!memberWallets.includes(wallet) && !invited && !radar.length) continue;
      result.push({ campaignId: campaign.id, title: campaign.title, status: campaign.status,
        startsAt: campaign.startsAt, endsAt: campaign.endsAt, claimDeadline: campaign.claimDeadline,
        invited, registered: memberWallets.includes(wallet), requiredVotes: config.requiredVotes,
        legAmounts: config.amounts, maxConversions: config.maxConversions, remainingConversions,
        qualifiedCount: earned.filter(c => c.status !== 'rejected').length,
        pendingUnits: isMixedAssetReferral(campaign) ? '0' : (totals('pending') + totals('payment-pending')).toString(),
        approvedUnits: isMixedAssetReferral(campaign) ? '0' : totals('approved').toString(),
        paidUnits: isMixedAssetReferral(campaign) ? '0' : totals('paid').toString(),
        maxEarningsUnits: isMixedAssetReferral(campaign) ? '0' : (BigInt(remainingConversions) * BigInt(config.amounts.referrer) +
          (ownConversion && !claims.some(claim => claim.subjectWallet === wallet) ? BigInt(config.amounts.musician) : 0n)).toString(),
        referrers: campaign.curatedReferrers,
        attributedMusicians: state.members.filter(m => m.campaignId === campaign.id && m.referrer === wallet).map(m => m.wallet),
        referred: [...referred, ...radar], curated: campaign.curatedReferrers.includes(wallet),
        asset: campaign.asset || 'usdc', gifts: campaign.gifts || [],
        ...(isMixedAssetReferral(campaign) ? { settlementVersion: campaign.settlementVersion, legAssets: campaign.legAssets,
          supporterRewards: campaign.supporterRewards,
          assetUnits: Object.fromEntries(assetIdsOf(campaign).map(assetId => [assetId, {
            pendingUnits: (totals('pending', assetId) + totals('payment-pending', assetId)).toString(),
            approvedUnits: totals('approved', assetId).toString(), paidUnits: totals('paid', assetId).toString(),
            maxEarningsUnits: ((campaign.legAssets.referrer === assetId ? BigInt(remainingConversions) * BigInt(config.amounts.referrer) : 0n) +
              (ownConversion && !claims.some(c => c.subjectWallet === wallet) && campaign.legAssets.musician === assetId ? BigInt(config.amounts.musician) : 0n)).toString(),
          }])) } : {}),
        giftAwards: (campaign.giftAwards || []).filter(award => award.wallet === wallet),
        supporterToken: { status: campaign.supporterToken?.status || 'eligibility-only', eligible: supporterEligible,
          delivery: supporterEligible ? (() => {
            const tokens = campaignSupporterBasket(campaign);
            const deliveries = tokens.map(token => campaign.supporterToken.deliveries?.find(item => item.wallet === wallet &&
              (item.tokenKey || supporterRewardKey()) === supporterRewardKey(token))?.status || 'owed');
            return deliveries.every(status => status === 'delivered') ? 'delivered' :
              deliveries.some(status => status === 'transfer-pending') ? 'transfer-pending' : 'owed';
          })() : '',
          note: isMixedAssetReferral(campaign) ? 'Earned Supporter baskets are released only from this campaign’s NFT escrow in Payroll.'
            : 'Earned Supporter tokens join the dev payroll queue and are released from the campaign NFT escrow when it holds them, otherwise sent from the admin wallet.' } });
    }
    for (const campaign of state.campaigns.filter(c => !!c.application === external && c.template === 'pinner' &&
      c.qualificationVersion === PINNER_CAMPAIGN_VERSION && !['draft', 'archived'].includes(c.status))) {
      if (!state.members.some(m => m.campaignId === campaign.id && m.wallet === wallet)) continue;
      let progress;
      try {
        if (!pinning.has(campaign.id)) {
          try { pinning.set(campaign.id, { rows: pinnerStandings(state, campaign) }); }
          catch (error) { pinning.set(campaign.id, { error }); }
        }
        const standing = pinning.get(campaign.id);
        if (standing.error) throw standing.error;
        progress = standing.rows.find(row => row.wallet === wallet);
      }
      catch (error) { progress = { status: 'unavailable', completedDays: null, days: [], error: error.message }; }
      const { participantKey, rejected, status: nodeStatus, ...publicProgress } = progress;
      const claim = state.claims.find(c => c.campaignId === campaign.id && c.wallet === wallet);
      const amount = statuses => claim && statuses.includes(claim.status) ? claim.amountUnits : '0';
      const tokens = promotionSupporterRewards(campaign);
      result.push({ campaignId: campaign.id, template: 'pinner', title: campaign.title, asset: campaign.asset,
        status: campaign.status, startsAt: campaign.startsAt, endsAt: campaign.endsAt, claimDeadline: campaign.claimDeadline,
        registered: true, maxAwards: campaign.maxAwards, qualifyingDays: campaign.qualifyingDays,
        nodeStatus, ...publicProgress, pendingUnits: amount(['submitted', 'needs-evidence', 'payment-pending']),
        approvedUnits: amount(['approved']), paidUnits: amount(['paid']), rewardUnits: campaign.rewardUnits,
        claimStatus: claim?.status || 'not-submitted',
        extraRewards: (campaign.extraRewards || []).map(x => ({ asset: x.asset, rewardUnits: x.rewardUnits,
          status: (campaign.bonusAwards || []).find(a => a.claimId === claim?.id && a.asset === x.asset)?.status ||
            (claim && held(claim) ? 'approved' : 'not-earned'),
          txHash: (campaign.bonusAwards || []).find(a => a.claimId === claim?.id && a.asset === x.asset && a.status === 'paid')?.txHash || '' })),
        nftGifts: tokens.map(token => ({
          ...token, status: campaign.supporterToken?.deliveries?.find(d =>
            d.wallet === wallet && d.tokenKey === supporterRewardKey(token))?.status ||
            (claim && held(claim) ? 'owed' : 'not-earned'),
        })), txHash: claim?.status === 'paid' ? claim.txHash : '' });
    }
    return result;
  }
  function updateSupporterEligibility(next, campaign) {
    if (!isMusicianReferralCampaign(campaign)) return;
    if (isMixedAssetReferral(campaign)) {
      campaign.supporterToken.eligibleWallets = supporterEarners(next, campaign);
      if (campaign.supporterToken.eligibleWallets.length && !campaign.supporterToken.evaluatedAt) {
        campaign.supporterToken.evaluatedAt = new Date(now()).toISOString();
      }
      return;
    }
    const qualifyingClaims = next.claims.filter(item => item.campaignId === campaign.id &&
      held(item) && item.legs?.length && item.legs.filter(leg => !campaign.settlementVersion || leg.kind === 'wallet')
        .every(leg => leg.status === 'paid' && leg.paidAt &&
          (campaign.settlementVersion || Date.parse(leg.paidAt) < Date.parse(campaign.endsAt))));
    if (qualifyingClaims.length !== musicianReferralConfig(campaign).maxConversions) return;
    campaign.supporterToken ||= { status: 'payroll-queue', eligibleWallets: [] };
    campaign.supporterToken.status = 'payroll-queue';
    campaign.supporterToken.eligibleWallets = [...new Set([...campaign.supporterToken.eligibleWallets,
      ...qualifyingClaims.map(item => item.wallet)])];
    campaign.supporterToken.evaluatedAt = new Date(now()).toISOString();
  }
  function publicView() {
    const pinning = new Map();
    const participantProfiles = [...new Set([...state.members.map(member => member.wallet),
      ...state.campaigns.filter(c => isMusicianReferralCampaign(c) && c.status !== 'draft' && c.status !== 'archived')
        .flatMap(c => c.curatedReferrers || []),
      ...state.campaigns.flatMap(c => supporterEarners(state, c))])].flatMap(wallet =>
      [...(identities.get(wallet).recordWallet === wallet ? participantStats(wallet, pinning).map(stats => ({
        wallet: identities.get(wallet).currentWallet, recordWallet: wallet, ...stats })) : []),
        ...participantStats(wallet, pinning, true).map(stats => ({ wallet, ...stats }))]);
    return structuredClone({ ...state, claims: claimsForDisplay(), features: features(), routerAddress, inviters: state.inviters || [], campaigns: state.campaigns.map(c => summary(c, true)),
      checkpointUri: getCheckpointUri(), participantProfiles, profileLinks: identities.publicLinks(),
      notice: 'All promotion records, including drafts, evidence, referral links, activity and review notes, are public and checkpointed to IPFS. Do not submit secrets or personal information about others. Drafts are not live offers. Rewards require admin approval; budgets are earmarked, not escrowed.' });
  }
  async function snapshot(signer, admin) {
    const wallet = identities.get(signer).recordWallet;
    const external = new Set(state.campaigns.filter(c => c.application).map(c => c.id));
    const viewerFor = m => external.has(m.campaignId) ? signer : wallet;
    const campaigns = state.campaigns.filter(c => admin || c.status !== 'draft' && c.status !== 'archived').map(c => summary(c, admin));
    const week = currentPayrollPeriod(now()).week;
    const active = new Set(state.votes.filter(v => v.week === week).map(v => `${v.campaignId}:${v.wallet}`));
    const activeDuringOffer = new Set(state.votes.map(v => `${v.campaignId}:${v.wallet}`));
    const referralCounts = new Map();
    for (const member of state.members) {
      if (member.referrer !== viewerFor(member)) continue;
      const count = referralCounts.get(member.campaignId) || { registered: 0, activeThisWeek: 0, activeDuringOffer: 0 };
      count.registered++;
      if (active.has(`${member.campaignId}:${member.wallet}`)) count.activeThisWeek++;
      if (activeDuringOffer.has(`${member.campaignId}:${member.wallet}`)) count.activeDuringOffer++;
      referralCounts.set(member.campaignId, count);
    }
    const participation = state.members.filter(m => m.wallet === viewerFor(m)).map(member => {
      return { campaignId: member.campaignId, week, voted: active.has(`${member.campaignId}:${member.wallet}`),
        votedDuringOffer: activeDuringOffer.has(`${member.campaignId}:${member.wallet}`),
        ...(referralCounts.get(member.campaignId) || { registered: 0, activeThisWeek: 0, activeDuringOffer: 0 }) };
    });
    const fundBuckets = admin ? [...new Map([
      { fund: PROMOTIONS_FUND, asset: CAMPAIGN_ASSETS.usdc },
      { fund: REFERRALS_FUND, asset: CAMPAIGN_ASSETS.usdc },
      { fund: PINNER_CAMPAIGN_FUND, asset: CAMPAIGN_ASSETS.eth },
      { fund: PINNER_CAMPAIGN_FUND, asset: CAMPAIGN_ASSETS.usdc },
      ...CANOPY_CAMPAIGN_FUNDS.map(fund => ({ fund, asset: CAMPAIGN_ASSETS.eth })),
      ...state.campaigns.flatMap(campaign => assetIdsOf(campaign).map(assetId =>
        ({ fund: campaign.fund, asset: assetFor(campaign, assetId) }))),
    ].map(bucket => [`${bucket.fund}:${bucket.asset.address}`, bucket])).values()] : [];
    const funds = await Promise.all(fundBuckets.map(async bucket => {
      const { fund, asset } = bucket;
      const result = { slug: fund, asset: asset.id, ...(asset.id === 'ommm' ? { ommm: asset } : {}) };
      try { return { ...result, balanceUnits: (await funding(fund, asset, { fresh: false })).toString(), error: '' }; }
      catch (error) { return { ...result, balanceUnits: null, error: error.message }; }
    }));
    const defaultFund = funds.find(fund => fund.slug === PROMOTIONS_FUND && fund.asset === 'usdc');
    return structuredClone({ revision: state.revision, features: { ...features(), ommm: ommmAsset }, viewerWallet: signer,
      profileLinks: identities.publicLinks(), campaigns, fundSlug: PROMOTIONS_FUND, routerAddress,
      funds, fundBalanceUnits: defaultFund?.balanceUnits ?? null, fundingError: defaultFund?.error || '', storageError: fault,
      checkpointUri: getCheckpointUri(),
      claims: claimsForDisplay(),
      members: state.members,
      votes: state.votes,
      inviters: state.inviters || [],
      ensGifts: state.ensGifts || [],
      participation,
      participantStats: [...(wallet ? participantStats(wallet) : []), ...participantStats(signer, new Map(), true)],
      activity: wallet ? { week, voted: state.votes.some(v => v.wallet === wallet && v.week === week) } : null,
    });
  }
  // Without a work reference, matching receipts alone cannot prove a pending transfer was replaced.
  async function assertWalletReplacement(originalHash, replacementHash, bindHashes = false) {
    const [original, replacement] = await Promise.all([
      provider.getTransaction(originalHash), provider.getTransaction(replacementHash),
    ]);
    if (!original || !replacement || bindHashes && (lower(original.hash) !== originalHash || lower(replacement.hash) !== replacementHash) ||
        !Number.isSafeInteger(original.nonce) || original.nonce < 0 ||
        original.nonce !== replacement.nonce || lower(original.from) !== owner || lower(replacement.from) !== owner ||
        lower(original.to) !== lower(replacement.to) || !original.data || lower(original.data) !== lower(replacement.data) ||
        BigInt(original.value || 0) !== BigInt(replacement.value || 0)) {
      throw new Error('Cannot prove this replaces the original wallet transaction; do not send again');
    }
  }
  async function markSplitPreparation(campaign, target) {
    if (!isSplitReferral(campaign)) return;
    const block = await provider.getBlockNumber();
    if (!Number.isSafeInteger(block) || block < 1) throw new Error('Cannot establish the Base block before preparation');
    target.preparedBlock = block;
  }
  function checkSplitAttempt(next, campaign, target, hash, receipt) {
    if (!isSplitReferral(campaign)) return;
    if (!['payment-pending', 'transfer-pending'].includes(target.status) || !Number.isSafeInteger(target.preparedBlock)) {
      throw new Error('Prepare this exact award before reconciling a receipt');
    }
    if (paymentTargets(next).some(t => t.revertedHashes?.includes(hash))) throw new Error('That reverted attempt has already been reconciled');
    if (receipt && (lower(receipt.hash) !== hash || lower(receipt.from) !== owner ||
        ![0, 1].includes(receipt.status) || !Number.isSafeInteger(receipt.blockNumber) ||
        receipt.blockNumber <= target.preparedBlock || !/^0x[0-9a-f]{64}$/i.test(receipt.blockHash || ''))) {
      throw new Error('Wrong receipt identity or transaction predates this award preparation');
    }
  }
  async function confirmations(campaign, receipt) {
    const head = await provider.getBlockNumber();
    if (isSplitReferral(campaign) && !Number.isSafeInteger(head)) throw new Error('Base confirmation depth unavailable');
    return head - receipt.blockNumber + 1;
  }
  async function reconcileSupporter(next, delivery, hash, reward, campaignId) {
    if (Number((await provider.getNetwork()).chainId) !== SUPPORTER_REWARD.chainId) throw new Error('Supporter reconciliation requires Base');
    if (!/^0x[0-9a-f]{64}$/i.test(hash || '')) throw new Error('Enter a valid Base transaction hash');
    const txHash = lower(hash);
    if (paymentTargets(next).some(item => item !== delivery && item.txHash === txHash)) {
      throw new Error('Transaction already assigned');
    }
    const receipt = await provider.getTransactionReceipt(txHash);
    const campaign = next.campaigns.find(c => c.id === campaignId);
    checkSplitAttempt(next, campaign, delivery, txHash, receipt);
    if (delivery.txHash && delivery.txHash !== txHash && (!receipt || Number(receipt.status) !== 1)) {
      throw new Error('Original transfer is unresolved; only a matching successful replacement may reconcile another hash');
    }
    if (!receipt || await confirmations(campaign, receipt) < 2) {
      if (isSplitReferral(campaign) && delivery.txHash && delivery.txHash !== txHash) throw new Error('Original transfer remains unresolved; wait for a confirmed replacement');
      delivery.txHash = txHash;
      return;
    }
    if ((await provider.getBlock(receipt.blockNumber))?.hash !== receipt.blockHash) throw new Error('Transfer is not in the canonical Base block');
    if (delivery.txHash && delivery.txHash !== txHash && Number(receipt.status) === 1) await assertWalletReplacement(delivery.txHash, txHash, isSplitReferral(campaign));
    const viaEscrow = Boolean(escrowAddress) && lower(receipt.to) === escrowAddress;
    if (isMixedAssetReferral(next.campaigns.find(c => c.id === campaignId)) && !viaEscrow) throw new Error('This campaign requires Supporter delivery from its NFT escrow');
    if (!viaEscrow && lower(receipt.to) !== lower(reward.contract)) throw new Error('Wrong Supporter transfer target');
    const tokenId = BigInt(reward.tokenId), quantity = BigInt(reward.quantity);
    const escrowId = id(nftEscrowLabel('campaign', campaignId));
    const workRef = id(supporterWorkLabel(campaignId, delivery.wallet, supporterRewardKey(reward)));
    const recipient = delivery.preparedWallet || delivery.wallet;
    const exactRelease = args => lower(args[0]) === escrowId && lower(args[1]) === lower(reward.contract) &&
      BigInt(args[2]) === tokenId && lower(args[3]) === recipient && BigInt(args[4]) === quantity && lower(args[5]) === workRef;
    if (Number(receipt.status) !== 1 || isSplitReferral(campaign)) {
      const tx = await provider.getTransaction(txHash);
      let parsed;
      try { parsed = tx && (viaEscrow ? escrowInterface : supporterInterface).parseTransaction({ data: tx.data, value: tx.value || 0 }); } catch {}
      const args = parsed?.args;
      const exact = viaEscrow
        ? tx && lower(tx.to) === escrowAddress && lower(tx.from) === owner && parsed?.name === 'release' && exactRelease(args)
        : tx && lower(tx.to) === lower(reward.contract) && lower(tx.from) === owner && parsed?.name === 'safeTransferFrom' &&
          lower(args[0]) === owner && lower(args[1]) === recipient && args[2] === tokenId && args[3] === quantity;
      if (!exact || isSplitReferral(campaign) && (lower(tx.hash) !== txHash || tx.value !== 0n || !viaEscrow && args[4] !== '0x')) {
        throw new Error('Transaction does not prove this exact admin Supporter transfer attempt');
      }
    }
    if (Number(receipt.status) !== 1) {
      delivery.txHash = '';
      delivery.status = 'owed';
      delivery.lastRevertedHash = txHash;
      if (isSplitReferral(campaign)) (delivery.revertedHashes ||= []).push(txHash);
      return;
    }
    const sender = viaEscrow ? escrowAddress : owner;
    const match = receipt.logs.some(log => {
      if (lower(log.address) !== lower(reward.contract)) return false;
      let e;
      try { e = supporterInterface.parseLog(log); } catch { return false; }
      return e?.name === 'TransferSingle' && lower(e.args.from) === sender && lower(e.args.to) === recipient &&
        e.args.id === tokenId && e.args.value === quantity && (!isSplitReferral(campaign) || lower(e.args.operator) === sender);
    });
    const released = !viaEscrow || receipt.logs.some(log => {
      if (lower(log.address) !== escrowAddress) return false;
      let e;
      try { e = escrowInterface.parseLog(log); } catch { return false; }
      return e?.name === 'Released' && exactRelease(e.args);
    });
    if (!match || !released) throw new Error(`Missing a transfer of exactly ${quantity} Supporter #${tokenId} from the ${viaEscrow ? 'campaign escrow' : 'admin wallet'} to this recipient`);
    Object.assign(delivery, { status: 'delivered', txHash, blockNumber: receipt.blockNumber,
      blockHash: receipt.blockHash, deliveredAt: new Date(now()).toISOString() });
  }
  async function reconcile(next, claim, hash, leg = null) {
    if (Number((await provider.getNetwork()).chainId) !== 8453) throw new Error('Payment reconciliation requires Base');
    if (!/^0x[0-9a-f]{64}$/i.test(hash || '')) throw new Error('Enter a valid Base transaction hash');
    const paymentTarget = leg || claim;
    const paymentWallet = paymentTarget.preparedWallet || leg?.recipient || claim.wallet;
    const paymentUnits = leg?.amountUnits || claim.amountUnits;
    const asset = leg?.asset ? rewardAsset(leg.asset) : campaignAsset(next.campaigns.find(item => item.id === claim.campaignId));
    if (paymentTargets(next).some(item => item !== paymentTarget && item.txHash === lower(hash))) throw new Error('Transaction already assigned');
    const receipt = await provider.getTransactionReceipt(hash);
    const campaign = next.campaigns.find(c => c.id === claim.campaignId);
    checkSplitAttempt(next, campaign, paymentTarget, lower(hash), receipt);
    if (paymentTarget.txHash && paymentTarget.txHash !== lower(hash) && (!receipt || Number(receipt.status) !== 1)) {
      throw new Error('Original payment is unresolved; only a matching successful replacement may reconcile another hash');
    }
    if (!receipt || await confirmations(campaign, receipt) < 2) {
      if (isSplitReferral(campaign) && paymentTarget.txHash && paymentTarget.txHash !== lower(hash)) throw new Error('Original payment remains unresolved; wait for a confirmed replacement');
      paymentTarget.txHash = lower(hash);
      paymentTarget.status = 'payment-pending';
      if (leg) claim.status = 'payment-pending';
      return;
    }
    if ((await provider.getBlock(receipt.blockNumber))?.hash !== receipt.blockHash) throw new Error('Payment is not in the canonical Base block');
    if (lower(receipt.to) !== lower(routerAddress)) throw new Error('Wrong payment transaction target');
    if (Number(receipt.status) !== 1) {
      if (paymentTarget.txHash && paymentTarget.txHash !== lower(hash)) throw new Error('Check the originally recorded payment before another hash');
      const tx = await provider.getTransaction(hash);
      let parsed;
      try { parsed = tx && routerInterface.parseTransaction({ data: tx.data, value: tx.value || 0 }); } catch {}
      const args = parsed?.args;
      if (!tx || lower(tx.to) !== lower(routerAddress) || lower(tx.from) !== owner || parsed?.name !== 'payout' ||
          isSplitReferral(campaign) && (lower(tx.hash) !== lower(hash) || tx.value !== 0n) ||
          args[0] !== id(claim.fund) || lower(args[1]) !== lower(asset.address) ||
          lower(args[2]) !== paymentWallet || args[3] !== BigInt(paymentUnits) ||
          args[4] !== id(promotionWorkReference(claim, leg?.id))) {
        throw new Error('Reverted transaction does not prove this exact owner-authorized reward attempt');
      }
      paymentTarget.txHash = '';
      paymentTarget.status = 'approved';
      if (leg) claim.status = 'approved';
      claim.lastRevertedHash = lower(hash);
      paymentTarget.lastRevertedHash = lower(hash);
      if (isSplitReferral(campaign)) (paymentTarget.revertedHashes ||= []).push(lower(hash));
      return;
    }
    const events = receipt.logs.flatMap(log => {
      if (![lower(routerAddress), lower(asset.address)].includes(lower(log.address))) return [];
      try { return [{ emitter: lower(log.address), parsed: paymentInterface.parseLog(log) }]; } catch { return []; }
    });
    const reference = id(promotionWorkReference(claim, leg?.id));
    const match = events.some(({ emitter, parsed: e }) => emitter === lower(routerAddress) && e?.name === 'PayrollPaid' &&
      e.args.fundId === id(claim.fund) && lower(e.args.asset) === lower(asset.address) &&
      lower(e.args.recipient) === paymentWallet && e.args.amount === BigInt(paymentUnits) && e.args.workReference === reference);
    // The router reverts unless a native ETH send succeeds, so PayrollPaid alone proves an ETH payout.
    const transfer = asset.id === 'eth' || events.some(({ emitter, parsed: e }) => emitter === lower(asset.address) && e?.name === 'Transfer' &&
      lower(e.args.from) === lower(routerAddress) && lower(e.args.to) === paymentWallet && e.args.value === BigInt(paymentUnits));
    if (!match || !transfer) throw new Error(`Missing matching Promotionals payout and ${asset.symbol} transfer proofs`);
    paymentTarget.status = 'paid';
    paymentTarget.txHash = lower(hash);
    paymentTarget.paymentBlockNumber = receipt.blockNumber;
    paymentTarget.paymentBlockHash = receipt.blockHash;
    paymentTarget.paidAt = new Date(now()).toISOString();
    if (leg) {
      claim.status = claim.legs.every(item => item.status === 'paid') ? 'paid' : 'approved';
      updateSupporterEligibility(next, next.campaigns.find(item => item.id === claim.campaignId));
    }
  }
  async function reconcileFundMatchDeposit(next, claim, leg, hash) {
    if (Number((await provider.getNetwork()).chainId) !== 8453) throw new Error('Fund matching requires Base');
    if (!/^0x[0-9a-f]{64}$/i.test(hash || '')) throw new Error('Enter a valid Base funding transaction hash');
    const txHash = lower(hash), deposit = leg.match.deposit;
    if (paymentTargets(next).some(item => item !== deposit && item.txHash === txHash)) throw new Error('Transaction already assigned');
    const receipt = await provider.getTransactionReceipt(txHash);
    if (deposit.txHash && deposit.txHash !== txHash && (!receipt || Number(receipt.status) !== 1)) throw new Error('Original deposit is unresolved; only a matching successful replacement may reconcile another hash');
    if (!receipt || await provider.getBlockNumber() - receipt.blockNumber + 1 < 2) {
      deposit.txHash = txHash;
      deposit.status = 'deposit-pending';
      return;
    }
    if ((await provider.getBlock(receipt.blockNumber))?.hash !== receipt.blockHash) throw new Error('Deposit is not in the canonical Base block');
    if (deposit.txHash && deposit.txHash !== txHash && Number(receipt.status) === 1) await assertWalletReplacement(deposit.txHash, txHash);
    if (lower(receipt.to) !== lower(routerAddress)) throw new Error('Wrong funding transaction target');
    const amount = BigInt(leg.match.usdcUnits);
    if (Number(receipt.status) !== 1) {
      const transaction = await provider.getTransaction(txHash);
      let parsed;
      try { parsed = transaction && routerInterface.parseTransaction({ data: transaction.data, value: transaction.value || 0 }); } catch {}
      if (!transaction || lower(transaction.to) !== lower(routerAddress) || lower(transaction.from) !== owner ||
          parsed?.name !== 'fundToken' || parsed.args[0] !== id(leg.fund) ||
          lower(parsed.args[1]) !== lower(PROMOTIONS_USDC) || parsed.args[2] !== amount) {
        throw new Error('Reverted transaction does not prove this exact admin USDC fund deposit attempt');
      }
      deposit.status = 'owed'; deposit.txHash = ''; deposit.lastRevertedHash = txHash;
      return;
    }
    const funded = receipt.logs.some(log => {
      if (lower(log.address) !== lower(routerAddress)) return false;
      let event;
      try { event = fundInterface.parseLog(log); } catch { return false; }
      return event?.name === 'FundFunded' && event.args.fundId === id(leg.fund) &&
        lower(event.args.asset) === lower(PROMOTIONS_USDC) && lower(event.args.funder) === owner &&
        event.args.amount === amount;
    });
    const transferred = receipt.logs.some(log => {
      if (lower(log.address) !== lower(PROMOTIONS_USDC)) return false;
      let event;
      try { event = paymentInterface.parseLog(log); } catch { return false; }
      return event?.name === 'Transfer' && lower(event.args.from) === owner &&
        lower(event.args.to) === lower(routerAddress) && event.args.value === amount;
    });
    if (!funded || !transferred) throw new Error('Missing exact target-fund funding and admin USDC transfer proofs');
    const proof = { txHash, paymentBlockNumber: receipt.blockNumber, paymentBlockHash: receipt.blockHash,
      paidAt: new Date(now()).toISOString() };
    Object.assign(deposit, { status: 'paid', ...proof });
    Object.assign(leg, { status: 'paid', ...proof });
    claim.status = claim.legs.every(item => item.status === 'paid') ? 'paid' : 'approved';
  }
  return {
    migrationEvidence(oldAddress, newAddress) {
      return run(async () => {
        try {
          await refresh();
          if (fault) throw new Error(fault);
          const oldWallet = address(oldAddress), newWallet = address(newAddress);
          if (oldWallet === newWallet) throw new Error('Migration requires two different wallets');
          return promotionMigrationItems({ state, oldWallet, newWallet, identities, pinnedWallet, supporterEarners,
            basket: campaignSupporterBasket, tokenKey: supporterRewardKey, canRoute: !!resolveBuskingPayee,
            nextWallet, identityConfigured: !!profileIdentity, now: now() });
        } catch (error) { return { error: error.message }; }
      });
    },
    async calendarEvents() {
      return run(async () => {
        await refresh();
        if (fault) throw new Error(fault);
        return structuredClone(state.campaigns
          .filter(campaign => ['draft', 'published', 'paused', 'closed'].includes(campaign.status))
          .map(campaign => ({ id: campaign.id, title: campaign.title, status: campaign.status,
            startUtc: campaign.startsAt, endUtc: campaign.endsAt,
            announcementStatus: campaign.announcement?.status || '',
            campaignLink: campaign.template === 'pinner' ? pinnerPanelLink(siteUrl) : promotionLink(campaign.id, '', siteUrl) })));
      });
    },
    async publicState() {
      return run(async () => {
        await refresh();
        return publicView();
      });
    },
    // Unsigned relay of a confirmed admin mainnet ENS transaction (see recordEnsCommit); it returns the public view.
    async recordEnsProof(body) {
      return run(async () => {
        await refresh();
        const command = body?.command;
        const commit = command?.action === 'record-ens-commit';
        if (!commit && command?.action !== 'record-ens-registration') throw new Error('Invalid or expired promotions authorization');
        if (!/^0x[0-9a-f]{64}$/i.test(command.txHash || '')) throw new Error('Enter a valid Ethereum mainnet transaction hash');
        if (fault) throw new Error(fault);
        const next = structuredClone(state);
        const recipient = lower(command.wallet);
        const campaign = command.campaignId === undefined ? null : next.campaigns.find(c => c.id === command.campaignId);
        if (campaign === undefined || campaign && (campaign.application || undefined) !== (body.application || undefined)) {
          throw new Error('No ENS gift matches this transaction proof');
        }
        const award = campaign ? ensGiftAward(campaign, command.giftId, recipient)
          : body.application === CANOPY_APPLICATION && DIRECT_ENS_GIFT_ID.test(String(command.giftId || ''))
            ? (next.ensGifts || []).find(gift => gift.id === command.giftId && gift.wallet === recipient) : null;
        if (!award?.ensName) throw new Error('No ENS gift matches this transaction proof');
        const key = `${campaign?.id || ''}:${award.id}:${award.wallet}`;
        for (const [entry, failures] of proofFailures) if (failures.until <= now()) proofFailures.delete(entry);
        if (proofFailures.get(key)?.count >= 20) throw new Error('Too many unverified ENS proofs for this gift; retry within the hour');
        try {
          if (await (commit ? recordEnsCommit(award.ensName, command.txHash) : recordEnsRegistration(award, command.txHash))) {
            if (campaign) campaign.updatedAt = new Date(now()).toISOString();
            await persist(next);
          }
        } catch (error) {
          const failures = proofFailures.get(key) || { count: 0, until: now() + 3600000 };
          failures.count++;
          proofFailures.set(key, failures);
          throw error;
        }
        return publicView();
      });
    },
    // Periodic sweep: enroll active pinner nodes into open pinning campaigns and file claims that already qualify.
    async syncCampaigns() {
      return run(async () => {
        await refresh();
        if (fault) throw new Error(fault);
        const next = structuredClone(state);
        const at = new Date(now()).toISOString();
        const joined = autoEnrollPinners(next, at);
        const claimed = autoClaims(next, at);
        if (joined || claimed) await persist(next);
        return { joined, claimed };
      });
    },
    // Counts a wallet-pass radio vote (already accepted by the radio) toward every open campaign the wallet joined.
    async recordRadioVote({ wallet, voterId, playId, duplicate = false }) {
      return run(async () => {
        await refresh();
        if (fault) throw new Error(fault);
        const signer = address(wallet);
        if (identities.get(signer).currentWallet !== signer) throw new Error('Use your current profile wallet to vote');
        const member = identities.key(signer);
        if (!/^[a-zA-Z0-9_-]{16,128}$/.test(voterId || '')) throw new Error('Invalid radio listener');
        const play = text(playId, 'Play ID', 200);
        const next = structuredClone(state);
        const at = new Date(now()).toISOString();
        const enrolled = next.campaigns.filter(campaign => autoEnrollInvited(next, campaign, member, at)).length;
        const results = next.campaigns.filter(campaign => !campaign.application && open(campaign) &&
          campaign.template !== 'pinner' && campaign.template !== 'first-project' &&
          next.members.some(m => m.wallet === member && m.campaignId === campaign.id))
          .map(campaign => ({ campaign, outcome: qualifyCampaignVote(next, campaign, { wallet: member, signer, voterId, playId: play, duplicate }) }));
        const claimed = results.some(item => item.outcome === 'counted') ? autoClaims(next, at) : 0;
        if (enrolled || claimed || results.some(item => item.outcome === 'counted')) await persist(next);
        return results.map(({ campaign, outcome }) => {
          const entry = { campaignId: campaign.id, title: campaign.title, outcome };
          if (isMusicianReferralCampaign(campaign)) {
            entry.required = musicianReferralConfig(campaign).requiredVotes;
            entry.progress = Math.min(entry.required, new Set(next.votes.filter(v => v.campaignId === campaign.id &&
              v.subjectWallet === member).map(v => v.playId)).size);
          }
          return entry;
        });
      });
    },
    async execute(body, origin) {
      return run(async () => {
        await refresh();
        const signer = address(body.address);
        if (body.origin !== origin || Math.abs(now() - Date.parse(body.issuedAt)) > 300000 || !Number.isFinite(Date.parse(body.issuedAt)) ||
            lower(verifySignature(promotionAuthorization(body), body.signature)) !== signer) throw new Error('Invalid or expired promotions authorization');
        const command = body.command;
        if (!command || typeof command.action !== 'string') throw new Error('Missing promotion action');
        const admin = signer === owner;
        const view = () => snapshot(signer, admin);
        if (command.action === 'view') return view();
        const external = body.application === CANOPY_APPLICATION;
        // Never translate the signer of an external command or an admin permission.
        // Global inviter actions do not belong to an external application.
        if (external && ['set-inviter', 'correct-inviter'].includes(command.action)) throw new Error('Use the Busking signed inviter flow');
        const recordKey = value => external ? address(value) : identities.key(address(value));
        if (!external && identities.get(signer).currentWallet !== signer) throw new Error('Use your current profile wallet for promotion changes');
        const wallet = recordKey(signer);
        for (const [key, entry] of limits) if (entry.until <= now()) limits.delete(key);
        const limit = limits.get(wallet) || { count: 0, until: now() + 3600000 };
        if (limit.count >= 60 || !limits.has(wallet) && limits.size >= 2000) throw new Error('Promotion request limit reached; retry later');
        limit.count++;
        limits.set(wallet, limit);
        if (fault) throw new Error(fault);
        const next = structuredClone(state);
        const at = new Date(now()).toISOString();
        const claimCampaignId = command.claimId && next.claims.find(c => c.id === command.claimId)?.campaignId;
        if (claimCampaignId && command.campaignId && claimCampaignId !== command.campaignId) throw new Error('Claim belongs to a different campaign');
        const referencedCampaignId = claimCampaignId || command.campaignId;
        let campaign = next.campaigns.find(c => c.id === referencedCampaignId);
        if (campaign && (campaign.application || undefined) !== body.application) {
          throw new Error('Campaign belongs to a different application; use its own signed flow');
        }
        // A DecentCanopy .eth gift outside any campaign; every ENS step below resolves it by its own id.
        const directEns = external && !referencedCampaignId && DIRECT_ENS_GIFT_ID.test(String(command.giftId || ''));
        const ensAwardFor = recipient => directEns
          ? (next.ensGifts || []).find(gift => gift.id === command.giftId && gift.wallet === recipient)
          : ensGiftAward(campaign, command.giftId, recipient);
        // Returns a prepared or committed plan to approved once mainnet shows its commitment can never register:
        // made for the retired ENSv1 controller, never broadcast, or past the registrar's maximum commitment age.
        const voidEnsPlan = async (ens, refusal) => {
          if (typeof ensGiftCommitStatus !== 'function') throw new Error('ENS commit cannot be safely reset');
          const status = await ensGiftCommitStatus(ens.commitment);
          if (status !== 'retired' && !(ens.status === 'prepared' && status === 'missing') &&
              !(ens.status === 'committed' && status === 'expired')) throw new Error(refusal);
          ens.history.push({ at, reviewer: owner, action: 'reset-commit', reason: {
            retired: 'ENS retired the controller this commitment was made for',
            missing: 'Mainnet confirms no commitment was broadcast',
            expired: 'ENS commitment exceeded its on-chain maximum age',
          }[status] });
          for (const key of ['commitment', 'preparedAt', 'commitTxHash', 'commitBlockNumber', 'commitBlockHash', 'committedAt']) {
            delete ens[key];
          }
          ens.status = 'approved';
        };
        const adminActions = ['save', 'run', 'amend', 'expand-canopy-referral', 'rename-campaign', 'curate-referrer', 'correct-inviter', 'status', 'review', 'correct-attribution', 'prepare-payment', 'release-payment-preparation',
          'reconcile', 'reconcile-funding-leg', 'preview-discord', 'send-discord', 'reconcile-discord',
          'award-gifts', 'prepare-gift', 'reconcile-gift', 'release-gift-preparation',
          'grant-ens-name', 'cancel-ens-gift', 'approve-ens-name', 'reject-ens-name', 'prepare-ens-commit', 'record-ens-commit', 'reset-ens-commit', 'record-ens-registration',
          'prepare-supporter', 'reconcile-supporter', 'release-supporter-preparation'];
        adminActions.push('prepare-fund-match-source', 'reconcile-fund-match-source', 'prepare-fund-match-deposit',
          'reconcile-fund-match-deposit', 'release-fund-match-preparation');
        if (adminActions.includes(command.action)) {
          if (!admin) throw new Error('Only the configured admin may manage promotions');
          if (command.revision !== state.revision) throw new Error('Promotions changed; refresh before retrying');
        }
        if (command.action === 'preview-discord') {
          if (!announcements || !campaign || campaign.status !== 'published' || now() >= Date.parse(campaign.endsAt)) {
            throw new Error('Discord preview needs an available, published, unexpired offer');
          }
          const draft = promotionAnnouncementDraft({ campaignId: campaign.id, version: campaign.version,
            posterUrl: command.posterUrl, sentence: command.sentence, site: siteUrl });
          return { ...await view(), announcementPreview: draft };
        } else if (command.action === 'send-discord') {
          if (!announcements || !campaign) throw new Error('Discord announcements are unavailable');
          if (campaign.announcement?.status === 'sent') return { ...await view(), announcementDuplicate: true };
          if (campaign.announcement?.status === 'pending') throw new Error('Discord delivery is pending; reconcile instead of sending again');
          if (campaign.status !== 'published' || now() >= Date.parse(campaign.endsAt)) throw new Error('Offer is not available for announcement');
          const draft = promotionAnnouncementDraft({ campaignId: campaign.id, version: campaign.version,
            posterUrl: command.preview?.posterUrl, sentence: command.preview?.sentence, site: siteUrl });
          if (JSON.stringify(draft) !== JSON.stringify(command.preview)) throw new Error('Discord preview changed; preview and confirm again');
          await announcements.check();
          campaign.announcement = { status: 'pending', marker: `Promotion ${randomBytes(16).toString('hex')}`,
            createdAt: at, reviewer: owner, draft };
          const pending = structuredClone(campaign.announcement);
          await persist(next);
          try {
            await refresh();
            const current = state.campaigns.find(c => c.id === campaign.id);
            if (current?.status !== 'published' || now() >= Date.parse(current.endsAt) ||
                Math.abs(now() - Date.parse(body.issuedAt)) > 300000) {
              throw new Error('Offer or authorization changed before delivery');
            }
            const delivery = await announcements.send(draft, pending);
            await refresh();
            const completed = structuredClone(state);
            const target = completed.campaigns.find(c => c.id === campaign.id)?.announcement;
            if (target?.status !== 'pending' || target.marker !== pending.marker) throw new Error('Announcement journal changed');
            Object.assign(target, delivery, { status: 'sent' });
            validateCheckpoint(completed);
            await persist(completed);
          } catch (error) {
            throw new Error(`Discord delivery is uncertain; reconcile the journal before any retry. ${error.message}`);
          }
          return view();
        } else if (command.action === 'reconcile-discord') {
          if (!announcements || campaign?.announcement?.status !== 'pending') throw new Error('No pending Discord delivery to reconcile');
          Object.assign(campaign.announcement, await announcements.reconcile(campaign.announcement), { status: 'sent' });
          validateCheckpoint(next);
        } else if (command.action === 'save' || command.action === 'run') {
          const running = command.action === 'run';
          if (running && (campaign || command.campaign?.template !== MUSICIAN_REFERRAL_PILOT.template)) {
            throw new Error('Run Campaign starts a new musician referral campaign');
          }
          if (running && !REFERRAL_SETTLEMENT_VERSIONS.includes(command.campaign?.settlementVersion)) {
            throw new Error('Update the calendar editor: Run requires verified fund matching and the Supporter basket policy');
          }
          if (!campaign && next.campaigns.length >= 1000) throw new Error('Promotion storage capacity reached; export and review before adding offers');
          if (campaign && campaign.status !== 'draft') throw new Error('Published terms are immutable; duplicate into a new draft');
          const input = command.campaign;
          if (!PROMOTION_TEMPLATES.some(t => t.id === input?.template)) throw new Error('Unknown promotion template');
          if (!isSplitReferral(input) && (input.creatorRewardUnits !== undefined || input.creatorBudgetUnits !== undefined ||
              input.qualificationVersion === CANOPY_REFERRAL_SPLIT)) throw new Error('Creator ETH requires the explicit Canopy split referral version');
          if (isSplitReferral(campaign) && !isSplitReferral(input)) throw new Error('Create a separate draft for different referral terms');
          const startsAt = timestamp(input.startsAt, 'Start');
          const endsAt = timestamp(input.endsAt, 'End');
          const claimDeadline = timestamp(input.claimDeadline, 'Claim deadline');
          if (!(Date.parse(startsAt) < Date.parse(endsAt) && Date.parse(endsAt) <= Date.parse(claimDeadline))) throw new Error('Start must precede end, and claim deadline must be at/after end');
          if (!Number.isSafeInteger(input.maxAwards) || input.maxAwards < 1 || input.maxAwards > 10000) throw new Error('Max awards must be 1-10000');
          const rewardUnits = units(input.rewardUnits), budgetUnits = units(input.budgetUnits);
          if (BigInt(budgetUnits) < BigInt(rewardUnits)) throw new Error('Budget must cover at least one reward');
          const canopy = body.application === CANOPY_APPLICATION;
          if (canopy ? !(input.template === 'first-project' || input.template === 'supporter-referral' ||
                input.template === 'pinner' && input.qualificationVersion === PINNER_CAMPAIGN_VERSION)
            : input.template === 'first-project' || input.template === 'supporter-referral') {
            throw new Error('Canopy funds and First Project terms are restricted to the Canopy campaign flow');
          }
          const fund = input.template === 'first-project' ? FIRST_PROJECT_FUND :
            input.template === 'pinner' && input.qualificationVersion !== PINNER_CAMPAIGN_VERSION
              ? campaign?.fund || PROMOTIONS_FUND : campaignFundFor(input.template, input.fund, body.application);
          if (!isPromotionsFund(fund)) throw new Error('Use a dedicated promotional fund; artist, pinner and repo funds are reserved');
          if (!canopy && (fund === FIRST_PROJECT_FUND || CANOPY_CAMPAIGN_FUNDS.includes(fund))) {
            throw new Error('Canopy funds and First Project terms are restricted to the Canopy campaign flow');
          }
          if (new Set([...next.campaigns.map(c => c.fund), fund]).size > 20) throw new Error('At most 20 dedicated promotional funds are supported');
          const curatedReferrers = input.curatedReferrers === undefined
            ? campaign?.curatedReferrers || []
            : (() => {
              if (!Array.isArray(input.curatedReferrers) || input.curatedReferrers.length > 50 ||
                  input.curatedReferrers.some(item => !isAddress(item) || /^0x0{40}$/i.test(item))) throw new Error('Curated referrers must be 0–50 valid wallets');
              return [...new Set(input.curatedReferrers.map(recordKey))];
            })();
          let qualification = {};
          if (input.template === 'first-project') {
            validateFirstProjectCampaign({ ...input, fund });
            qualification = { application: 'decentcanopy', asset: 'usdc', qualificationVersion: FIRST_PROJECT_VERSION };
          } else
          if (input.template === 'pinner' && input.qualificationVersion === PINNER_CAMPAIGN_VERSION) {
            const asset = input.asset === 'usdc' ? 'usdc' : input.asset === 'eth' ? 'eth' : null;
            if (!asset) throw new Error('Choose ETH or USDC for the pinning bonus');
            const amounts = pinnerCampaignAmounts(input.rewardUnits, input.maxAwards, asset);
            if (!Number.isSafeInteger(input.qualifyingDays) || input.qualifyingDays < 1 || input.qualifyingDays > 365 ||
                input.qualifyingDays > pinnerCampaignFullDays(startsAt, endsAt)) {
              throw new Error('Choose 1–365 qualifying full New York days that fit inside the campaign timebox');
            }
            const supporterRewards = promotionSupporterRewards(input);
            if (!supporterRewards || rewardUnits !== amounts.rewardUnits ||
                budgetUnits !== amounts.budgetUnits) throw new Error('Invalid fixed bonus amounts or optional NFT gift');
            const extraRewards = pinnerExtraRewards({ asset, maxAwards: input.maxAwards, extraRewards: input.extraRewards || [] });
            if (extraRewards.length && campaign?.bonusAwards?.length) throw new Error('Bonus awards already exist; extra bonus terms are locked');
            qualification = { ...(canopy ? { application: CANOPY_APPLICATION } : {}),
              asset, qualificationVersion: PINNER_CAMPAIGN_VERSION, ...(extraRewards.length ? { extraRewards } : {}),
              qualifyingDays: input.qualifyingDays, supporterRewards,
              supporterToken: { status: 'payroll-queue', eligibleWallets: [] } };
          } else if (input.template === 'pinner') {
            const amounts = pinnerPromotionAmounts(input.draftQuote?.ethUsdMicros);
            if (input.maxAwards !== 5 || rewardUnits !== amounts.rewardUnits || budgetUnits !== amounts.budgetUnits ||
                input.asset !== 'eth') throw new Error('Pinner draft must use five $5 ETH awards and a $25 total at its recorded draft quote');
            qualification = { asset: 'eth', pinnerPilot: { ...PINNER_PROMOTION_DRAFT },
              draftQuote: { ethUsdMicros: input.draftQuote.ethUsdMicros, quotedAt: timestamp(input.draftQuote.quotedAt, 'Draft quote') } };
          } else if (isSplitReferral(input)) {
            qualification = { ...supporterReferralSplitConfig(input), supporterToken: { status: 'payroll-queue', eligibleWallets: [] } };
            if (qualification.ensNameGift && !features().ensNameGift) throw new Error('Ethereum mainnet ENS gift verification is not configured');
          } else if (input.template === 'supporter-referral') {
            if (input.qualificationVersion !== undefined && input.qualificationVersion !== CANOPY_REFERRAL_VERSION) throw new Error('Unknown Canopy referral version');
            const asset = input.asset === 'usdc' ? 'usdc' : input.asset === 'eth' ? 'eth' : null;
            if (!asset) throw new Error('Choose ETH or USDC for the referral reward');
            const amounts = campaignRewardAmounts(input.rewardUnits, input.maxAwards, asset);
            if (rewardUnits !== amounts.rewardUnits || budgetUnits !== amounts.budgetUnits) throw new Error('Invalid fixed referral reward amounts');
            qualification = { application: CANOPY_APPLICATION, asset, qualificationVersion: CANOPY_REFERRAL_VERSION };
          } else if (input.template === 'album') {
            if (!Number.isSafeInteger(input.minOriginalTracks) || input.minOriginalTracks < 1 || input.minOriginalTracks > 1000) {
              throw new Error('Album offers need a minimum of 1–1000 original tracks');
            }
            qualification = { minOriginalTracks: input.minOriginalTracks };
          } else if (input.template === 'referral') {
            if (!Number.isSafeInteger(input.requiredReferrals) || input.requiredReferrals < 2 || input.requiredReferrals > 100) {
              throw new Error('Set the required referral count between 2 and 100');
            }
            if (!PROMOTION_ACTIVITY_WINDOWS.some(window => window.id === input.activityWindow)) {
              throw new Error('Choose a supported referral activity window');
            }
            const asset = input.asset === undefined ? campaign?.asset || 'usdc' : input.asset;
            if (!['usdc', 'eth'].includes(asset)) throw new Error('Referral campaign currency must be USDC or ETH');
            qualification = { asset, requiredReferrals: input.requiredReferrals, activityWindow: input.activityWindow };
          } else if (input.template === MUSICIAN_REFERRAL_PILOT.template) {
            if (campaign?.amendments?.length && units(input.budgetUnits) !== campaign.budgetUnits) {
              throw new Error('Amended budgets change only through an explicit amendment');
            }
            const config = musicianReferralConfig({
              settlementVersion: input.settlementVersion || campaign?.settlementVersion,
              legAssets: input.legAssets || campaign?.legAssets,
              legAmounts: input.legAmounts === undefined ? campaign?.legAmounts : input.legAmounts,
              budgetUnits: units(input.budgetUnits),
              baseBudgetUnits: campaign?.amendments?.length ? musicianReferralConfig(campaign).baseBudgetUnits : units(input.budgetUnits),
              requiredVotes: input.requiredVotes === undefined ? campaign?.requiredVotes : input.requiredVotes });
            if (!config.valid) {
              throw new Error('Referral breakdown needs a referrer reward, votes 1–100, and a budget that is an exact multiple of the per-musician total (max 100)');
            }
            if (units(input.rewardUnits) !== config.rewardUnits || input.maxAwards !== config.maxConversions) {
              throw new Error('Per-musician reward and conversion count must match the breakdown');
            }
            const names = input.curatedReferrerNames === undefined ? campaign?.curatedReferrerNames || {} : input.curatedReferrerNames;
            if (!names || typeof names !== 'object' || Array.isArray(names)) throw new Error('Referrer names must be wallet → name');
            const curatedReferrerNames = Object.fromEntries(Object.entries(names)
              .map(([w, name]) => [isAddress(w) ? recordKey(w) : w, String(name ?? '').trim()])
              .filter(([w, name]) => name && curatedReferrers.includes(w)));
            if (Object.values(curatedReferrerNames).some(name => name.length > 40)) throw new Error('Referrer names are 40 characters max');
            const asset = input.asset === undefined ? campaign?.asset || 'usdc' : input.asset;
            if (!['usdc', 'eth'].includes(asset) && !(asset === 'mixed' && isMixedAssetReferral(input))) throw new Error('Campaign currency must be USDC or ETH, or a versioned mixed split');
            const gifts = campaignGifts(input.gifts === undefined ? campaign?.gifts || [] : input.gifts);
            if (!gifts) throw new Error('Gifts need one entry per trigger, only one ENS name gift, and a valid per-name ETH cap');
            if (gifts.some(gift => gift.ensName) && !features().ensNameGift) {
              throw new Error('Ethereum mainnet ENS gift verification is not configured');
            }
            let settlement = {};
            if (input.settlementVersion !== undefined || input.supporterRewards !== undefined || input.fundMatchQuote !== undefined) {
              const supporterRewards = referralSupporterRewards(input);
              settlement = { settlementVersion: input.settlementVersion || REFERRAL_SETTLEMENT_VERSION, supporterRewards, settlementWallet: owner,
                ...(isMixedAssetReferral(input) ? { legAssets: referralLegAssets(input.legAssets) } : {}),
                ...(asset === 'eth' ? { fundMatchQuote: input.fundMatchQuote } : {}) };
              validateReferralSettlement({ ...input, asset, gifts, ...settlement, legAmounts: config.amounts });
            }
            qualification = { campaignConfigId: MUSICIAN_REFERRAL_PILOT.id, asset, gifts,
              ...settlement,
              legAmounts: config.amounts, baseBudgetUnits: config.baseBudgetUnits, requiredVotes: config.requiredVotes,
              curatedReferrerNames, curatedReferrers, amendments: campaign?.amendments || [],
              supporterToken: campaign?.supporterToken || { status: 'payroll-queue', eligibleWallets: [],
                note: 'Earned Supporter tokens join the dev payroll queue and are released from the campaign NFT escrow when it holds them, otherwise sent from the admin wallet.' } };
          } else if (input.template === 'sponsor') {
            qualification = { minPurchaseUnits: units(input.minPurchaseUnits) };
          } else if (input.template === 'sponsor-match') {
            const target = text(input.matchTargetFund, 'Artist fund', 64);
            if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(target) || target === fund) throw new Error('Choose a different valid artist fund');
            qualification = { matchTargetFund: target, minContributionUnits: units(input.minContributionUnits) };
          }
          if (!isSplitReferral(input) && campaignSupportsExtras({ template: input.template, qualificationVersion: input.qualificationVersion || campaign?.qualificationVersion })) {
            const extraRewards = campaignExtras({ template: input.template,
              ...(isMixedAssetReferral(input) ? { settlementVersion: input.settlementVersion } : {}),
              qualificationVersion: qualification.qualificationVersion || input.qualificationVersion || campaign?.qualificationVersion,
              asset: qualification.asset || input.asset || campaign?.asset || 'usdc',
              maxAwards: input.maxAwards, extraRewards: input.extraRewards === undefined ? campaign?.extraRewards || [] : input.extraRewards });
            if (extraRewards.length && campaign?.bonusAwards?.length &&
                JSON.stringify(extraRewards) !== JSON.stringify(campaign.extraRewards)) {
              throw new Error('Bonus awards already exist; extra bonus terms are locked');
            }
            if (extraRewards.length) qualification.extraRewards = extraRewards;
            const rawSupporterRewards = input.supporterRewards === undefined ? campaign?.supporterRewards : input.supporterRewards;
            const supporterRewards = configuredSupporterRewards(rawSupporterRewards);
            if (supporterRewards.length) {
              qualification.supporterRewards = supporterRewards;
              qualification.supporterToken = campaign?.supporterToken || { status: 'payroll-queue', eligibleWallets: [] };
            }
          } else if (!isSplitReferral(input) && (input.extraRewards !== undefined || input.supporterRewards !== undefined)) {
            throw new Error('Extra reward assets and Supporter rewards are not supported by this campaign template');
          }
          if (input.template === 'custom') {
            const asset = input.asset ?? campaign?.asset ?? 'usdc';
            if (!['usdc', 'ommm'].includes(asset)) throw new Error('Custom rewards support Base USDC or configured shared Ommm');
            if (asset === 'ommm' && !ommmAsset) throw new Error('Shared Ommm v1 is not configured; do not use the old DLang prototypes');
            if (asset === 'ommm' && input.ommm && lower(input.ommm.address) !== ommmAsset.address) throw new Error('Campaign uses a different shared Ommm deployment');
            const gifts = campaignGifts(input.gifts ?? campaign?.gifts ?? []);
            if (!gifts || gifts.some(g => g.supporter || g.trigger === 'top') || gifts.length && input.maxAwards > 100) {
              throw new Error('Custom gifts support funded participation/completion token gifts, with up to 100 participants');
            }
            qualification = { ...qualification, asset, ...(asset === 'ommm' ? { ommm: ommmAsset } : {}), gifts };
          } else if (input.asset === 'ommm') throw new Error('Shared Ommm currently uses custom promotional campaigns; ETH/USDC referral matching is unchanged');
          const saved = { id: campaign?.id || randomUUID(), status: 'draft', version: 1,
            title: running ? text(referralCampaignTitle(input.title), 'Title', 100) : text(input.title, 'Title', 100),
            template: input.template, criteria: text(input.criteria, 'Qualification terms'), terms: text(input.terms, 'Limits, privacy, disputes and refund terms'),
            rewardUnits, budgetUnits, maxAwards: input.maxAwards, startsAt, endsAt, claimDeadline,
            fund, ...qualification, createdAt: campaign?.createdAt || at, updatedAt: at };
          if (canopy && saved.supporterRewards?.length) saved.giftEscrow = true;
          if (canopy && campaign) {
            // A cancelled publish can leave real copies in a draft. Keep their reclaim route.
            for (const token of campaign.supporterRewards || []) {
              if (!saved.supporterRewards?.some(t => supporterRewardKey(t) === supporterRewardKey(token)) &&
                  await escrowHeld(campaign.id, token, true) > 0n) {
                throw new Error('This draft has locked gifts. Keep the token or archive the draft and reclaim after the deadline');
              }
            }
            delete campaign.giftEscrow;
            delete campaign.supporterRewards;
          }
          if (isMixedAssetReferral(saved)) saved.terms = referralSettlementTerms(saved);
          if (saved.qualificationVersion === PINNER_CAMPAIGN_VERSION) saved.terms = pinnerCampaignTerms(saved);
          if (saved.template === 'supporter-referral') saved.terms = referralTerms(saved);
          if (campaign && saved.qualificationVersion === PINNER_CAMPAIGN_VERSION) {
            for (const key of ['draftQuote', 'rewardUsdCents', 'pinnerPilot', 'extraRewards']) delete campaign[key];
          }
          // Optional split terms are omitted when off, so a re-saved draft must drop them explicitly.
          if (campaign && isSplitReferral(saved)) for (const key of ['referrerGift', 'ensNameGift', 'canopyReferrers']) delete campaign[key];
          if (campaign) Object.assign(campaign, saved);
          else next.campaigns.push(saved);
          if (running) {
            await assertPublishable(next, saved);
            saved.status = 'published';
          }
        } else if (command.action === 'rename-campaign') {
          if (!campaign || campaign.status === 'archived') throw new Error('This campaign cannot be renamed');
          const title = text(command.title, 'Campaign name', 100);
          if (title === campaign.title) throw new Error('Campaign name is unchanged');
          campaign.nameHistory ||= [];
          campaign.nameHistory.push({ id: randomUUID(), at, reviewer: owner, before: campaign.title, after: title });
          campaign.title = title;
          campaign.updatedAt = at;
        } else if (command.action === 'curate-referrer') {
          if (!campaign || !isMusicianReferralCampaign(campaign) || !['draft', 'published', 'paused'].includes(campaign.status) ||
              now() > Date.parse(campaign.endsAt)) throw new Error('Curated referrers can only be changed in an active or draft pilot');
          const referrer = recordKey(command.referrer);
          campaign.curatedReferrers ||= [];
          if (campaign.curatedReferrers.includes(referrer)) throw new Error('Referrer is already curated');
          campaign.curatedReferrers.push(referrer);
          const name = command.name === undefined || command.name === '' ? '' : text(command.name, 'Referrer name', 40);
          if (name) {
            campaign.curatedReferrerNames ||= {};
            campaign.curatedReferrerNames[referrer] = name;
          }
          if (isMixedAssetReferral(campaign) && campaign.status !== 'draft') {
            for (const reward of campaignSupporterBasket(campaign)) await requireReferralEscrow(campaign, reward);
          }
          campaign.curationHistory ||= [];
          campaign.curationHistory.push({ id: randomUUID(), wallet: referrer, at, reviewer: owner,
            ...(name ? { name } : {}), reason: text(command.reason, 'Curator reason') });
          campaign.updatedAt = at;
        } else if (command.action === 'expand-canopy-referral') {
          if (campaign?.template !== 'supporter-referral' || !['published', 'paused'].includes(campaign.status) ||
              !command.campaignId) throw new Error('Expand a published or paused Canopy referral offer');
          if (Object.keys(command).some(k => !['action', 'revision', 'campaignId', 'addSlots', 'endsAt', 'claimDeadline', 'canopyReferrers'].includes(k))) {
            throw new Error('Expansion cannot change rates, gifts, attribution or any other terms');
          }
          if (command.canopyReferrers !== undefined && (command.canopyReferrers !== true || !isSplitReferral(campaign))) {
            throw new Error('Only a split Canopy offer can be opened to everyone on the Canopy, and that cannot be undone');
          }
          if (command.canopyReferrers && !readSupporterMint?.verifyCreator) throw new Error('Canopy-wide referrers are unavailable until creator verification is configured');
          if (!Number.isSafeInteger(command.addSlots) || command.addSlots < 0) throw new Error('addSlots must be a nonnegative integer');
          const before = expansionSize(campaign), after = {
            maxAwards: campaign.maxAwards + command.addSlots,
            endsAt: command.endsAt === undefined ? campaign.endsAt : timestamp(command.endsAt, 'Expanded end'),
            claimDeadline: command.claimDeadline === undefined ? campaign.claimDeadline : timestamp(command.claimDeadline, 'Expanded claim deadline'),
            ...((campaign.canopyReferrers || command.canopyReferrers) && { canopyReferrers: true }),
          };
          if (!validExpansion(before, after)) throw new Error('Add capacity (up to 10000), extend dates without shortening either deadline, or open referrals to everyone on the Canopy');
          if ((campaign.referralExpansions?.length || 0) >= 200) throw new Error('Expansion history limit reached; use a successor offer');
          const originalTerms = campaign.terms;
          Object.assign(campaign, sizeCanopyReferral(campaign, after.maxAwards, after.endsAt, after.claimDeadline, after.canopyReferrers));
          await assertFundCoverage(next, campaign);
          await assertSupporterCoverage(next, campaign, { activation: true, fullCoverage: true });
          (campaign.referralExpansions ||= []).push({ id: randomUUID(), at, reviewer: owner, before, after, originalTerms });
          campaign.terms = referralTerms(campaign);
          campaign.updatedAt = at;
          if (after.canopyReferrers && !before.canopyReferrers) {
            // Earlier joins could only name published curated referrers, who may never have signed; enrol them now.
            const unsigned = [...new Set(next.members.filter(m => m.campaignId === campaign.id && m.referrer).map(m => m.referrer))]
              .filter(referrer => !next.members.some(m => m.campaignId === campaign.id && m.wallet === referrer));
            if (unsigned.length && Date.parse(at) >= Date.parse(campaign.endsAt)) throw new Error('Extend the offer end before opening it to everyone on the Canopy');
            if (next.members.length + unsigned.length > 10000) throw new Error('Promotion participant capacity reached');
            for (const referrer of unsigned) next.members.push({ wallet: referrer, campaignId: campaign.id, referrer: '', joinedAt: at,
              termsVersion: campaign.version, acceptedAt: at, attributionHistory: [], uploadTrackIds: [], enrollment: 'canopy-referrer' });
          }
        } else if (command.action === 'amend') {
          if (!campaign || !isMusicianReferralCampaign(campaign) || campaign.status === 'archived') throw new Error('Pilot amendment is unavailable');
          const mixed = isMixedAssetReferral(campaign);
          if (!mixed && next.claims.some(c => c.campaignId === campaign.id && c.legs?.some(leg => leg.match &&
              ['paid', 'payment-pending'].includes(leg.match.source.status)))) throw new Error('Do not amend a campaign after fund matching starts');
          let budgetIncreaseUnits = command.budgetIncreaseUnits === undefined || command.budgetIncreaseUnits === '0'
            ? '0' : units(command.budgetIncreaseUnits);
          const endsAt = timestamp(command.endsAt || campaign.endsAt, 'Amended end');
          const claimDeadline = timestamp(command.claimDeadline || campaign.claimDeadline, 'Amended claim deadline');
          const expanded = mixed ? expandedReferralCampaign(campaign, { maxAwards: command.maxAwards, endsAt, claimDeadline }) : null;
          if (mixed) {
            if (budgetIncreaseUnits !== '0') throw new Error('Use the total conversion slots, not a money top-up, to expand mixed referrals');
            if (Date.parse(expanded.endsAt) <= now()) throw new Error('Extend the campaign end into the future before adding slots');
            budgetIncreaseUnits = String(expanded.maxAwards - campaign.maxAwards);
          }
          if (budgetIncreaseUnits === '0' && endsAt === campaign.endsAt && claimDeadline === campaign.claimDeadline) throw new Error('Amendment does not change the budget or dates');
          if (Date.parse(endsAt) < Date.parse(campaign.endsAt) || Date.parse(claimDeadline) < Date.parse(campaign.claimDeadline) ||
              Date.parse(campaign.startsAt) >= Date.parse(endsAt) || Date.parse(endsAt) > Date.parse(claimDeadline)) {
            throw new Error('An amendment may only extend end/claim dates and preserve date ordering');
          }
          const nextBudget = BigInt(campaign.budgetUnits) + BigInt(budgetIncreaseUnits);
          if (['published', 'paused', 'closed'].includes(campaign.status)) {
            const amended = { ...(expanded || campaign), budgetUnits: nextBudget.toString(), endsAt, claimDeadline };
            const amendedState = { ...next, campaigns: next.campaigns.map(c => c.id === campaign.id ? amended : c) };
            await assertFundCoverage(amendedState, amended);
            if (isMixedAssetReferral(campaign)) {
              for (const reward of campaignSupporterBasket(campaign)) await requireReferralEscrow(amended, reward);
            }
          }
          const amendment = { id: randomUUID(), at, reviewer: owner, reason: text(command.reason, 'Immutable amendment reason'),
            budgetIncreaseUnits, before: { budgetUnits: campaign.budgetUnits, endsAt: campaign.endsAt,
              claimDeadline: campaign.claimDeadline, status: campaign.status },
            after: { budgetUnits: nextBudget.toString(), endsAt, claimDeadline, status: campaign.status } };
          if (mixed) {
            amendment.earnedSupporters = supporterEarners(next, campaign);
            amendment.settlementClaimIds = [...new Set(referralFundMatchQueue([campaign], next.claims, now()).map(item => item.claimId))];
            campaign.maxAwards = expanded.maxAwards;
          }
          campaign.amendments ||= [];
          campaign.amendments.push(amendment);
          campaign.budgetUnits = nextBudget.toString();
          campaign.endsAt = endsAt;
          campaign.claimDeadline = claimDeadline;
          if (mixed) campaign.terms = referralSettlementTerms(campaign);
          campaign.updatedAt = at;
        } else if (command.action === 'status') {
          if (!campaign || !statuses.has(command.status)) throw new Error('Invalid campaign status');
          const allowed = { draft: ['published', 'archived'], published: ['paused', 'closed'], paused: ['published', 'closed'], closed: ['archived'], archived: [] };
          if (!allowed[campaign.status].includes(command.status)) throw new Error('Invalid campaign transition');
          if (command.status === 'published') await assertPublishable(next, campaign);
          if (command.status === 'archived' && next.claims.some(c => c.campaignId === campaign.id && c.status !== 'paid' && c.status !== 'rejected')) throw new Error('Resolve outstanding claims before archiving');
          if (command.status === 'archived' && campaign.ensGiftAwards?.some(a => ENS_REGISTERING.includes(a.ensName.status))) {
            throw new Error('Register or reject approved ENS name gifts before archiving');
          }
          // Archived campaigns take no more choices, so an unanswered gift would be stranded. Closed keeps it open.
          if (command.status === 'archived' && campaign.ensGiftAwards?.some(a => ENS_GIFT_OPEN(a.ensName.status))) {
            throw new Error('Wait until every .eth gift recipient chooses or declines before archiving; a closed campaign keeps their gift open');
          }
          const managedReferral = isSplitReferral(campaign) || campaign.referralExpansions;
          if (command.status === 'archived' && managedReferral && campaign.bonusAwards?.some(a => a.status !== 'paid')) {
            throw new Error(isSplitReferral(campaign) ? 'Resolve outstanding creator ETH rewards before archiving' : 'Resolve outstanding referral bonuses before archiving');
          }
          if (command.status === 'archived' && (managedReferral || ['pinner', 'first-project', 'referral'].includes(campaign.template)) &&
              campaignSupporterBasket(campaign)?.length &&
              supporterEarners(next, campaign).some(wallet => campaignSupporterBasket(campaign).some(token =>
                !campaign.supporterToken?.deliveries?.some(d => d.wallet === wallet &&
                  (d.tokenKey || supporterRewardKey()) === supporterRewardKey(token) && d.status === 'delivered')))) {
            throw new Error('Deliver owed Supporter rewards before archiving this campaign');
          }
          campaign.status = command.status;
          campaign.updatedAt = at;
        } else if (command.action === 'join') {
          if (!campaign || !open(campaign)) throw new Error('Promotion is not accepting participants');
          if (next.members.some(m => m.wallet === wallet && m.campaignId === campaign.id)) throw new Error('Already registered; referral attribution cannot be changed');
          if (command.acceptTerms !== true || command.termsVersion !== campaign.version) throw new Error('Accept the current published terms before registering');
          if (campaign.template === 'first-project' && next.members.filter(m => m.campaignId === campaign.id).length >= 12) {
            throw new Error('First Project participant capacity reached: twelve registrations maximum');
          }
          const referrer = command.referrer ? recordKey(command.referrer) : '';
          const recordedInviter = next.inviters?.find(item => item.wallet === wallet);
          const split = isSplitReferral(campaign);
          const invitedAs = typeof command.invitedAs === 'string' ? command.invitedAs.trim() : command.invitedAs;
          if (invitedAs !== undefined && !validInvitedAs(invitedAs)) {
            throw new Error('Invited-as name must be 1–60 characters without control characters, < or >');
          }
          if (command.sharedBrowser !== undefined && command.sharedBrowser !== true) throw new Error('sharedBrowser must be true when present');
          // The shared journal keeps a migrated inviter under their historical record wallet, while a
          // split Canopy offer names wallets literally. Accept only that same profile's current wallet.
          const sameInviter = recorded => recorded === referrer || split && external && !!referrer &&
            identities.get(recorded).recordWallet === recorded && identities.get(recorded).currentWallet === referrer;
          if (referrer && recordedInviter && !sameInviter(recordedInviter.referrer)) {
            throw new Error('Campaign referrer must match your recorded inviter; ask the steward to review a correction');
          }
          if (next.members.length >= 10000) throw new Error('Promotion participant capacity reached');
          if (referrer && split) {
            // Known aliases are negative evidence only; never translate Canopy
            // signing authority, membership, attribution or an earned payee.
            const aliases = identities.get(wallet).wallets;
            if (aliases.includes(referrer)) throw new Error('Referrer must be a different creator, not your own wallet or linked wallet');
            if (next.inviters?.some(i => aliases.includes(i.wallet) && !sameInviter(i.referrer))) {
              throw new Error('Campaign referrer must match your recorded inviter');
            }
          }
          if (referrer && (split ? next.members.some(m => m.wallet === wallet && m.referrer &&
              next.campaigns.some(c => c.id === m.campaignId && c.template === 'supporter-referral')) : next.members.some(m => m.wallet === wallet))) {
            throw new Error(split ? 'A Canopy referral is already recorded for this creator' : 'Only new promotion participants can be referrals');
          }
          if (referrer && split && next.members.some(m => m.wallet !== wallet && identities.get(wallet).wallets.includes(m.wallet) &&
              m.referrer && next.campaigns.some(c => c.id === m.campaignId && c.template === 'supporter-referral'))) {
            throw new Error('A Canopy referral is already recorded for your linked wallet');
          }
          const curated = (isMusicianReferralCampaign(campaign) || split) && campaign.curatedReferrers?.includes(referrer);
          // On a canopyReferrers offer anyone with a published Canopy profile refers; the newcomer's join enrols them unsigned.
          const canopyWide = split && campaign.canopyReferrers === true;
          const referrerRow = referrer ? next.members.find(m => m.wallet === referrer && m.campaignId === campaign.id) : null;
          const enrolled = !!referrerRow;
          // Membership alone is not a profile: a self-joined wallet or an unpublished referee is checked like anyone else.
          const vouched = curated || referrerRow?.enrollment === 'canopy-referrer';
          if (referrer && split && !canopyWide && campaign.curatedReferrers.length && !curated) throw new Error('Only the published curated referrers may refer');
          if (referrer && (referrer === wallet || (!curated && !canopyWide && !enrolled))) throw new Error('Referrer must be a different registered or curated participant in this promotion');
          const uploadTrackIds = command.trackId ? [text(command.trackId, 'Submitted track ID', 200)]
            : isMusicianReferralCampaign(campaign) ? ownMintedTrack(wallet) : [];
          if (uploadTrackIds.length) {
            const track = readPlaylist().find(item => item?.trackId === uploadTrackIds[0] &&
              (external ? lower(item.mintRecipient) === wallet : identities.get(wallet).wallets.includes(lower(item.mintRecipient))));
            if (!track) throw new Error('Submitted track is not owned by this connected musician wallet');
          }
          let newcomer, canopyCreator;
          if (split && referrer) {
            if (!readSupporterMint?.verifyNewcomer) throw new Error('Pre-onboarding creator verification unavailable');
            if (canopyWide && !vouched) {
              if (!readSupporterMint.verifyCreator) throw new Error('Canopy referrer verification unavailable');
              const proof = await readSupporterMint.verifyCreator({ wallet: referrer });
              canopyCreator = { sourceRevision: proof.sourceRevision, profileCid: proof.profileCid };
            }
            // Restores cannot see profile links, so keep the honoured historical inviter as evidence.
            newcomer = { ...await readSupporterMint.verifyNewcomer({ wallet }), referrer,
              ...(recordedInviter && recordedInviter.referrer !== referrer && { recordedInviter: recordedInviter.referrer }) };
          }
          const joinedAt = newcomer ? new Date(now()).toISOString() : at;
          if (canopyWide && referrer && !enrolled) {
            if (next.members.length >= 9999) throw new Error('Promotion participant capacity reached');
            next.members.push({ wallet: referrer, campaignId: campaign.id, referrer: '', joinedAt, termsVersion: campaign.version,
              acceptedAt: joinedAt, attributionHistory: [], uploadTrackIds: [], enrollment: 'canopy-referrer', ...(canopyCreator && { canopyCreator }) });
          }
          next.members.push({ wallet, campaignId: campaign.id, referrer, joinedAt, ...(newcomer && { newcomer }),
            termsVersion: campaign.version, acceptedAt: joinedAt, attributionHistory: [], uploadTrackIds,
            ...(split && referrer && invitedAs !== undefined && { invitedAs }),
            ...(split && referrer && command.sharedBrowser === true && { sharedBrowser: true }) });
          if (referrer && !next.inviters?.some(i => i.wallet === wallet) &&
              (!external || [wallet, referrer].every(w => identities.get(w).wallets.length === 1))) {
            recordInviter(next, wallet, referrer, at, 'join');
          }
        } else if (command.action === 'set-inviter') {
          recordInviter(next, wallet, recordKey(command.referrer), at, command.source);
        } else if (command.action === 'correct-inviter') {
          const member = recordKey(command.wallet);
          const referrer = recordKey(command.referrer);
          const reason = text(command.reason, 'Inviter correction reason');
          const current = next.inviters?.find(i => i.wallet === member);
          if (!current) recordInviter(next, member, referrer, at, 'profile');
          else {
            if (referrer === member) throw new Error('A wallet cannot invite itself');
            if (current.referrer === referrer) throw new Error('Inviter is unchanged');
            const invited = new Map(next.inviters.map(i => [i.wallet, i.referrer]));
            invited.set(member, referrer);
            if (inviterCycle(invited, member)) throw new Error('That would make an invitation loop');
            current.history.push({ at, reviewer: owner, from: current.referrer, to: referrer, reason });
            current.referrer = referrer;
          }
        } else if (command.action === 'same-person-ask' || command.action === 'same-person') {
          // A referred join the steward asks about, or its own signer declares, as the same person as another member.
          const asking = command.action === 'same-person-ask';
          if (asking && !admin) throw new Error('Only the configured admin may manage promotions');
          if (asking && command.revision !== undefined && command.revision !== state.revision) throw new Error('Promotions changed; refresh before retrying');
          if (!asking && !['yes', 'no'].includes(command.answer)) throw new Error("Answer 'yes' or 'no'");
          if (!isSplitReferral(campaign)) throw new Error('Same-person links are only for split Canopy referral offers');
          const subject = asking ? recordKey(command.wallet) : wallet, other = recordKey(command.other);
          const member = next.members.find(m => m.campaignId === campaign.id && m.wallet === subject);
          if (!member || other === subject || !next.members.some(m => m.campaignId === campaign.id && m.wallet === other)) {
            throw new Error('Both wallets must be different members of this Canopy referral offer');
          }
          if (!member.referrer) throw new Error('Only a referred join can be counted with another join');
          if (member.sameAs) throw new Error('This join is already counted with another join');
          if (next.claims.some(c => c.campaignId === campaign.id && c.subjectWallet === subject && c.status !== 'rejected')) {
            throw new Error('This referred join already has a referral claim');
          }
          if (asking) {
            member.sameAsk = { wallet: other, at };
            delete member.sameAnswer;
          } else if (command.answer === 'yes') {
            member.sameAs = { wallet: other, at };
            delete member.sameAsk;
            delete member.sameAnswer;
          } else {
            if (member.sameAsk?.wallet !== other) throw new Error('Answer no only to a steward question about that wallet');
            member.sameAnswer = { wallet: other, answer: 'no', at };
            delete member.sameAsk;
          }
        } else if (command.action === 'vote') {
          if (next.votes.length >= 30000) throw new Error('Promotion activity capacity reached');
          if (!campaign || !open(campaign) || !next.members.some(m => m.wallet === wallet && m.campaignId === campaign.id)) throw new Error('Join an open promotion first');
          if (campaign.template === 'pinner') throw new Error('Pinning campaigns qualify through independent node checks, not song votes');
          if (campaign.template === 'first-project') throw new Error('First Project requires public project and mint/listing evidence, not song votes');
          if (!/^[a-zA-Z0-9_-]{16,128}$/.test(command.voterId || '') || ![1, -1].includes(command.vote)) throw new Error('Invalid promotion vote');
          const subjectWallet = isMusicianReferralCampaign(campaign) ? address(command.subjectWallet) : '';
          if (subjectWallet && subjectWallet !== signer) {
            throw new Error('A musician must sign each qualifying song vote with their own wallet');
          }
          const playId = text(command.playId, 'Play ID', 200);
          if (next.votes.some(v => v.browser === id(command.voterId) && v.wallet !== wallet)) throw new Error('This browser has already qualified a different wallet');
          if (next.votes.some(v => v.wallet === wallet && v.campaignId === campaign.id && v.playId === playId)) return view();
          if (!voteOnRadio) throw new Error('Radio voting is unavailable');
          const result = await voteOnRadio({ playId, voterId: command.voterId, vote: command.vote });
          if (result.playId !== playId || ![1, -1].includes(result.vote)) throw new Error('Radio did not confirm a song vote');
          const outcome = qualifyCampaignVote(next, campaign, { wallet, signer, voterId: command.voterId, playId, duplicate: result.duplicate });
          if (outcome === 'stale') throw new Error('An earlier anonymous or other-offer vote cannot qualify this offer; vote on the next song after registration');
        } else if (command.action === 'claim') {
          if (next.claims.length >= 10000) throw new Error('Promotion claim capacity reached');
          if (!campaign || !['published', 'paused', 'closed'].includes(campaign.status) || now() > Date.parse(campaign.claimDeadline)) throw new Error('Claim window is closed');
          const member = next.members.find(m => m.wallet === wallet && m.campaignId === campaign.id);
          if (!member) throw new Error('Register before the promotion closes');
          if (campaign.template === 'supporter-referral') {
            if (!readSupporterMint) throw new Error('Supporter referral verification is unavailable');
            const subject = command.subjectWallet ? address(command.subjectWallet) : wallet;
            const referee = next.members.find(m => m.wallet === subject && m.campaignId === campaign.id);
            if (!referee?.referrer) throw new Error('This creator did not join this offer through a referral link');
            if (referee.sameAs) throw new Error(ONE_PERSON_ONE_REFERRAL);
            if (wallet !== subject && wallet !== referee.referrer) throw new Error('Only the referred creator or their referrer can submit this referral');
            if (next.claims.some(c => c.campaignId === campaign.id && c.subjectWallet === subject)) throw new Error('This referred creator is already recorded');
            if (next.claims.filter(c => c.campaignId === campaign.id && c.status !== 'rejected').length >= campaign.maxAwards) {
              throw new Error('All referral rewards are already recorded');
            }
            if (!next.members.some(m => m.campaignId === campaign.id && m.wallet === referee.referrer)) {
              throw new Error('Curated referrer must join and accept the published terms before the claim');
            }
            const split = isSplitReferral(campaign);
            if (next.claims.some(c => {
              const offer = next.campaigns.find(p => p.id === c.campaignId);
              return offer.template === 'supporter-referral' && (split || isSplitReferral(offer)) &&
                (c.subjectWallet === subject || c.qualification.mintTxHash === lower(command.mintTxHash));
            })) throw new Error('A Canopy referral already used this creator or mint');
            const qualification = await readSupporterMint({ wallet: subject, mintTxHash: command.mintTxHash, campaign,
              joinedAt: referee.joinedAt, newcomer: referee.newcomer });
            if (split && qualification.mintTxHash !== lower(command.mintTxHash)) throw new Error('Mint hash differs from the submitted referral');
            next.claims.push({ id: randomUUID(), campaignId: campaign.id, wallet: referee.referrer, subjectWallet: subject,
              application: CANOPY_APPLICATION, fund: campaign.fund, amountUnits: campaign.rewardUnits, status: 'submitted',
              evidence: split ? 'New published creator, signed first project and first approved Base series after the attributed join'
                : 'The referred creator minted their own approved Supporter series on Base inside the offer window',
              createdAt: at, termsVersion: campaign.version, history: [], qualification });
          } else {
            if (isMusicianReferralCampaign(campaign) && next.claims.filter(c =>
                c.campaignId === campaign.id && c.status !== 'rejected').length >= campaign.maxAwards) {
              throw new Error('All musician referral conversion slots are already recorded');
            }
            const duplicate = next.claims.some(c => c.campaignId === campaign.id && c.wallet === wallet &&
              (!isMusicianReferralCampaign(campaign) || c.subjectWallet === recordKey(command.musicianWallet)));
            if (duplicate) throw new Error(isMusicianReferralCampaign(campaign) ?
              'This musician conversion is already recorded' : 'One claim per participant per campaign');
            const claim = { id: randomUUID(), campaignId: campaign.id, wallet, fund: campaign.fund, amountUnits: campaign.rewardUnits,
              status: 'submitted', evidence: campaign.template === 'pinner' ? 'Independently verified pinning days inside the campaign timebox'
                : text(command.evidence, 'Evidence'), createdAt: at, termsVersion: campaign.version, history: [],
              ...(campaign.application ? { application: campaign.application } : {}) };
            if (campaign.template === 'first-project') {
              if (!readFirstProject) throw new Error('First Project verification is unavailable');
              claim.application = 'decentcanopy';
              claim.qualification = await readFirstProject({ wallet, projectKey: command.projectKey,
                mintTxHash: command.mintTxHash, listingId: command.listingId, campaign, joinedAt: member.joinedAt });
            }
            if (campaign.template === 'referral') claim.qualification = referralEvidence(next, claim, campaign);
            if (campaign.template === 'pinner') claim.qualification = pinnerEvidence(next, claim, campaign);
            if (isMusicianReferralCampaign(campaign)) {
              claim.subjectWallet = recordKey(command.musicianWallet);
              claim.qualification = musicianReferralEvidence(next, claim, campaign);
              claim.legs = musicianReferralLegs(claim.wallet, claim.subjectWallet, campaign);
            }
            if (campaign.template === 'sponsor') await setSponsorEvidence(next, claim, campaign, command);
            if (campaign.template === 'buddy') setBuddySubject(next, claim, command);
            next.claims.push(claim);
          }
        } else if (command.action === 'correct-attribution') {
          if (!campaign) throw new Error('Promotion not found');
          if (isSplitReferral(campaign)) throw new Error('The original pre-onboarding referral cannot be reassigned');
          const memberWallet = recordKey(command.memberWallet);
          const member = next.members.find(m => m.campaignId === campaign.id && m.wallet === memberWallet);
          if (!member) throw new Error('Participant not found');
          const referrer = command.referrer ? recordKey(command.referrer) : '';
          const reason = text(command.reason, 'Attribution correction reason');
          if (referrer === member.referrer && !command.trackId) throw new Error('Attribution is unchanged');
          const curated = isMusicianReferralCampaign(campaign) && campaign.curatedReferrers?.includes(referrer);
          if (referrer && (referrer === memberWallet || !curated &&
              !next.members.some(m => m.campaignId === campaign.id && m.wallet === referrer &&
                Date.parse(m.joinedAt) <= Date.parse(member.joinedAt)))) {
            throw new Error('Referrer must be a different participant already registered in this promotion');
          }
          if (referrer && next.members.find(m => m.wallet === memberWallet) !== member) {
            throw new Error('Only a participant’s first promotion registration can be referred');
          }
          if (next.claims.some(c => c.campaignId === campaign.id &&
              (c.subjectWallet === memberWallet || c.wallet === memberWallet || [member.referrer, referrer].includes(c.wallet)))) {
            throw new Error('Attribution and frozen evidence cannot change after this musician has any claim; resolve the dispute before submitting evidence');
          }
          member.attributionHistory.push({ at, reviewer: owner, from: member.referrer, to: referrer, reason });
          member.referrer = referrer;
        } else if (command.action === 'correct-my-attribution') {
          if (!campaign || !isMusicianReferralCampaign(campaign) || !open(campaign)) throw new Error('Retroactive attribution is only available during this pilot');
          const member = next.members.find(m => m.campaignId === campaign.id && m.wallet === wallet);
          if (!member) throw new Error('Register for this pilot before correcting attribution');
          if (next.claims.some(c => c.campaignId === campaign.id && c.subjectWallet === wallet)) {
            throw new Error('This musician already has a claim; resolve the attribution dispute before changing frozen evidence');
          }
          const referrer = command.referrer ? recordKey(command.referrer) : '';
          const recordedInviter = next.inviters?.find(item => item.wallet === wallet);
          if (referrer && recordedInviter && recordedInviter.referrer !== referrer) {
            throw new Error('Campaign referrer must match your recorded inviter; ask the steward to review a correction');
          }
          if (referrer && next.members.find(item => item.wallet === wallet) !== member) {
            throw new Error('Only a participant’s first promotion registration can be referred');
          }
          if (referrer === member.referrer && !command.trackId) throw new Error('Attribution is unchanged');
          const curated = campaign.curatedReferrers?.includes(referrer);
          if (referrer && (referrer === wallet || (!curated && !next.members.some(m => m.campaignId === campaign.id &&
              m.wallet === referrer && Date.parse(m.joinedAt) <= Date.parse(member.joinedAt))))) {
            throw new Error('Choose a different registered or curated referrer');
          }
          member.attributionHistory.push({ at, reviewer: signer, from: member.referrer, to: referrer,
            reason: text(command.reason, 'Attribution correction reason') });
          member.referrer = referrer;
          if (command.trackId) {
            const trackId = text(command.trackId, 'Submitted track ID', 200);
            const track = readPlaylist().find(item => item?.trackId === trackId &&
              identities.get(wallet).wallets.includes(lower(item.mintRecipient)));
            if (!track) throw new Error('Submitted track is not owned by this connected musician wallet');
            member.uploadTrackIds ||= [];
            if (!member.uploadTrackIds.includes(trackId)) member.uploadTrackIds.push(trackId);
          }
        } else if (['prepare-fund-match-source', 'reconcile-fund-match-source', 'prepare-fund-match-deposit',
          'reconcile-fund-match-deposit', 'release-fund-match-preparation'].includes(command.action)) {
          const claim = next.claims.find(c => c.id === command.claimId);
          campaign = next.campaigns.find(c => c.id === claim?.campaignId);
          const leg = claim?.legs?.find(item => item.id === command.legId);
          if (!leg?.match || !REFERRAL_SETTLEMENT_VERSIONS.includes(campaign?.settlementVersion) ||
              !referralFundMatchQueue(next.campaigns, next.claims, now()).some(item => item.claimId === claim.id && item.legId === leg.id)) {
            throw new Error('Fund matching requires an approved newcomer after the campaign ends, closes or fills');
          }
          const sourcePhase = command.action.endsWith('-source') || command.action === 'release-fund-match-preparation' && command.phase === 'source';
          const target = sourcePhase ? leg.match.source : leg.match.deposit;
          if (command.action === 'release-fund-match-preparation') {
            if (!['source', 'deposit'].includes(command.phase) || target.txHash ||
                target.status !== (sourcePhase ? 'payment-pending' : 'deposit-pending') || command.confirmNoBroadcast !== true) {
              throw new Error('Only an unbroadcast preparation can be released after wallet-history review');
            }
            target.paymentHistory ||= [];
            target.paymentHistory.push({ at, reviewer: owner, action: 'no-broadcast-confirmed',
              reason: text(command.reason, 'Wallet-history review reason') });
            target.status = sourcePhase ? 'approved' : 'owed';
          } else {
            if (target.status === 'paid') throw new Error('This match phase is already paid');
            if (!sourcePhase && leg.match.source.status !== 'paid') throw new Error('Verify the referral-fund source payout before depositing USDC');
            if (!sourcePhase && ((await provider.getBlock(leg.match.source.paymentBlockNumber))?.hash !== leg.match.source.paymentBlockHash ||
                await provider.getBlockNumber() - leg.match.source.paymentBlockNumber + 1 < 2)) {
              throw new Error('Source payout proof is no longer canonical; stop and reconcile before depositing USDC');
            }
            if (command.action.startsWith('prepare-')) {
              if (target.txHash || ['payment-pending', 'deposit-pending'].includes(target.status)) throw new Error('This match phase is unresolved; reconcile before retrying');
              const asset = referralLegAsset(campaign, leg.id);
              if (sourcePhase && await funding(campaign.fund, asset) < reservedIn(next, campaign, asset.id)) {
                throw new Error('Referral fund cannot cover its outstanding source commitments');
              }
              target.status = sourcePhase ? 'payment-pending' : 'deposit-pending';
              target.paymentPreparedAt = at;
            } else {
              target.paymentPreparedAt ||= at;
              if (sourcePhase) await reconcile(next, claim, command.txHash, target);
              else await reconcileFundMatchDeposit(next, claim, leg, command.txHash);
            }
          }
          claim.status = claim.legs.every(item => item.status === 'paid') ? 'paid' :
            claim.legs.some(item => item.status === 'payment-pending' || item.match?.source.status === 'payment-pending' ||
              item.match?.deposit.status === 'deposit-pending') ? 'payment-pending' : 'approved';
        } else if (['review', 'prepare-payment', 'release-payment-preparation', 'reconcile',
            'reconcile-funding-leg'].includes(command.action)) {
          const claim = next.claims.find(c => c.id === command.claimId);
          if (!claim) throw new Error('Claim not found');
          campaign = next.campaigns.find(c => c.id === claim.campaignId);
          if (command.action === 'reconcile-funding-leg') {
            if (!isMusicianReferralCampaign(campaign) || !admin || claim.status !== 'approved') {
              throw new Error('Funding reconciliation requires an approved conversion and authorized pilot admin');
            }
            const leg = claim.legs?.find(item => item.id === command.legId);
            if (!leg || leg.kind !== 'funding-needed' || leg.status === 'paid') throw new Error('Unknown or already reconciled funding leg');
            if (leg.match) throw new Error('Use the two-stage Payroll fund match; a deposit alone cannot settle this leg');
            const hash = /^0x[0-9a-f]{64}$/i.test(command.txHash || '') ? lower(command.txHash) : '';
            if (!hash) throw new Error('Enter a valid Base funding transaction hash');
            const receipt = await provider.getTransactionReceipt(hash);
            if (!receipt || receipt.status !== 1 || lower(receipt.to) !== lower(routerAddress)) throw new Error('Funding transaction is not a confirmed router transaction');
            const head = await provider.getBlockNumber();
            if (head - receipt.blockNumber + 1 < 2) throw new Error('Funding transaction needs two confirmed Base blocks');
            const block = await provider.getBlock(receipt.blockNumber);
            if (block?.hash !== receipt.blockHash) throw new Error('Funding transaction is not in the canonical Base block');
            const event = receipt.logs.map(log => {
              if (lower(log.address) !== lower(routerAddress)) return null;
              try { return fundInterface.parseLog(log); } catch { return null; }
            }).find(parsed => parsed?.name === 'FundFunded' && parsed.args.fundId === id(leg.fund) &&
              lower(parsed.args.asset) === lower(campaignAsset(campaign).address) &&
              lower(parsed.args.funder) === owner && parsed.args.amount === BigInt(leg.amountUnits));
            if (!event) throw new Error(`Transaction does not fund this exact allocation leg with ${campaignAsset(campaign).symbol}`);
            if (next.claims.some(item => item.id !== claim.id && item.legs?.some(existing => lower(existing.txHash) === hash)) ||
                claim.legs.some(item => item.id !== leg.id && lower(item.txHash) === hash)) throw new Error('Funding transaction was already assigned');
            Object.assign(leg, { status: 'paid', txHash: hash, paymentBlockNumber: Number(receipt.blockNumber),
              paymentBlockHash: receipt.blockHash, paidAt: at });
            claim.status = claim.legs.every(item => item.status === 'paid') ? 'paid' : 'approved';
            claim.history.push({ at, action: 'approved', reason: `Funding leg ${leg.id} verified from Base transaction ${hash}`,
              reviewer: owner });
            updateSupporterEligibility(next, campaign);
          }
          else if (command.action === 'review') {
            if (!(['submitted', 'needs-evidence'].includes(claim.status) ||
                claim.status === 'approved' && command.decision === 'rejected') ||
                !['approved', 'rejected', 'needs-evidence'].includes(command.decision)) throw new Error('Claim is not reviewable');
            if (command.decision !== 'approved' && (claim.legs
              ? claim.legs.some(leg => leg.kind === 'wallet' && pinnedWallet(claim, leg, leg.recipient))
              : pinnedWallet(claim, null, claim.wallet))) {
              throw new Error('Do not reverse a reward whose prepared payment can still settle');
            }
            if (isMusicianReferralCampaign(campaign) && command.decision !== 'approved' &&
                claim.legs.some(leg => leg.kind === 'wallet' && ['paid', 'payment-pending'].includes(leg.status) ||
                  leg.match && ['paid', 'payment-pending'].includes(leg.match.source.status))) {
              throw new Error('Do not reverse conversion evidence after a wallet leg has payment evidence or pending reconciliation');
            }
            const reason = text(command.reason, 'Review reason');
            if (isMixedAssetReferral(campaign) && command.decision !== 'approved' &&
                campaign.supporterToken?.deliveries?.some(d => ['transfer-pending', 'delivered'].includes(d.status))) {
              throw new Error('Do not reverse a completed campaign after a Supporter basket transfer is pending or delivered');
            }
            if (campaignSupportsExtras(campaign) && command.decision !== 'approved' &&
                campaign.supporterToken?.deliveries?.some(d => d.wallet === awardWallet(campaign, claim) &&
                  (isSplitReferral(campaign) || ['transfer-pending', 'delivered'].includes(d.status)))) {
              throw new Error(campaign.template === 'pinner'
                ? 'Do not reverse a pinning award after its NFT transfer is pending or delivered'
                : 'Do not reverse an award after its Supporter transfer is pending or delivered');
            }
            if (campaignSupportsExtras(campaign) && command.decision !== 'approved' &&
                campaign.bonusAwards?.some(a => a.claimId === claim.id && (a.status !== 'approved' || pinnedWallet(a, null, a.wallet)))) {
              throw new Error('Do not reverse an award after an extra bonus payment is pending or paid');
            }
            if (command.decision === 'approved') {
              if (!campaign.application) {
                for (const w of [claim.wallet, claim.subjectWallet, ...(claim.qualification?.wallets || [])].filter(Boolean)) identities.key(w);
                if (claim.purchaser && identities.key(claim.purchaser) === claim.wallet) throw new Error('Sponsor self-referrals are not eligible');
              }
              if (campaign.template === 'first-project') {
                if (command.confirmParticipantReview !== true) throw new Error('Review the participant and project before approving the First Project reward; wallets do not prove unique people');
                if (!readFirstProject) throw new Error('First Project verification is unavailable');
                const member = next.members.find(m => m.wallet === claim.wallet && m.campaignId === campaign.id);
                claim.qualification = await readFirstProject({ ...claim.qualification, wallet: claim.wallet,
                  campaign, joinedAt: member.joinedAt });
              }
              if (campaign.template === 'supporter-referral') {
                if (countedWithFirstJoin(next, claim)) throw new Error(ONE_PERSON_ONE_REFERRAL);
                if (command.confirmParticipantReview !== true) throw new Error('Review the referrer and referred creator before approving; wallets do not prove unique people');
                claim.qualification = await recheckSupporterMint(next, claim, campaign);
              }
              if (campaign.template === 'referral') claim.qualification = referralEvidence(next, claim, campaign);
              if (isMusicianReferralCampaign(campaign)) claim.qualification = musicianReferralEvidence(next, claim, campaign);
              if (campaign.template === 'pinner') claim.qualification = pinnerEvidence(next, claim, campaign);
              if (campaign.template === 'sponsor') {
                if (command.confirmNewAdvertiser !== true || command.confirmRefundAndDisputeReview !== true) {
                  throw new Error('Review new-advertiser, refund and attribution-dispute eligibility before approval');
                }
                claim.qualification = await sponsorEvidence(claim, campaign);
              }
              const s = summary(campaign);
              const claimSlot = (isMusicianReferralCampaign(campaign) || isSplitReferral(campaign)) &&
                ['submitted', 'needs-evidence'].includes(claim.status) ? 1 : 0;
              if (s.remainingAwards + claimSlot <= 0 ||
                  BigInt(s.remainingUnits) < BigInt(claim.amountUnits)) throw new Error('Campaign reward capacity exhausted');
              if (isSplitReferral(campaign)) {
                // Same-asset rewards are one obligation, not two independent
                // comparisons against the same wei. Cover every remaining slot.
                await assertFundCoverage(next, campaign);
                await assertSupporterCoverage(next, campaign);
              }
              for (const [assetId, amount] of Object.entries(isSplitReferral(campaign) ? {} : referralAssetRewards(campaign))) {
                const asset = assetFor(campaign, assetId);
                const balance = await funding(campaign.fund, asset);
                if (balance < reservedIn(next, campaign, assetId) + BigInt(amount)) throw new Error('Promotionals balance cannot cover reward commitments');
              }
              for (const extra of campaignExtras(campaign)) {
                const asset = rewardAsset(extra.asset);
                if (await funding(campaign.fund, asset) < reservedIn(next, campaign, extra.asset) + BigInt(extra.rewardUnits)) {
                  throw new Error(`${asset.symbol} fund balance cannot cover the extra bonus`);
                }
              }
              // No automatic stacking of the same participant's promotional rewards.
              const stacking = template => ['pinner', 'supporter-referral'].includes(template);
              if (!isMusicianReferralCampaign(campaign) && !stacking(campaign.template) &&
                  next.claims.some(c => c.id !== claim.id && c.wallet === claim.wallet && held(c) &&
                    (c.application || 'decentbusking') === (campaign.application || 'decentbusking') &&
                    !stacking(next.campaigns.find(p => p.id === c.campaignId)?.template))) throw new Error('Participant already has another approved promotional reward; review stacking outside this pilot');
              const subjects = new Set([claim.subjectWallet, ...(campaign.template === 'referral' ? claim.qualification.wallets : [])].filter(Boolean));
              if (!isSplitReferral(campaign) && subjects.size && next.claims.some(c => c.id !== claim.id && held(c) &&
                  [c.subjectWallet, ...(c.qualification?.wallets || [])].some(subject => subject && subjects.has(subject)))) {
                throw new Error('This musician or referred participant is already counted in another reserved reward');
              }
            }
            claim.status = command.decision;
            if (command.decision !== 'approved' && campaign.ensGiftAwards?.some(a => a.source === 'basket' &&
                [...ENS_REGISTERING, 'delivered'].includes(a.ensName.status) && !supporterEarners(next, campaign).includes(a.wallet))) {
              throw new Error('Do not reverse an award after its ENS name gift is approved or registered');
            }
            if (isMixedAssetReferral(campaign)) updateSupporterEligibility(next, campaign);
            if (campaign.template === 'pinner' ||
                ['first-project', 'referral', 'supporter-referral'].includes(campaign.template) && campaignSupporterBasket(campaign)?.length) {
              campaign.supporterToken.eligibleWallets = supporterEarners(next, campaign);
            }
            if (campaignSupportsExtras(campaign)) {
              const others = (campaign.bonusAwards || []).filter(a => a.claimId !== claim.id);
              const kind = campaign.template === 'pinner' ? 'pinner-bonus' : 'campaign-bonus';
              const mine = command.decision === 'approved' ? campaignBonuses(campaign).map(x => ({ id: `${x.asset}-${claim.id}`,
                kind, claimId: claim.id, wallet: awardWallet(campaign, claim), asset: x.asset, amountUnits: x.rewardUnits, status: 'approved' })) : [];
              if (others.length || mine.length) campaign.bonusAwards = [...others, ...mine];
              else delete campaign.bonusAwards;
            }
            if (isMusicianReferralCampaign(campaign) && command.decision === 'approved') {
              for (const leg of claim.legs.filter(item => item.kind === 'wallet')) leg.status = 'approved';
              for (const leg of claim.legs.filter(item => item.match)) leg.match.source.status = 'approved';
            } else if (isMusicianReferralCampaign(campaign) && command.decision === 'rejected') {
              for (const leg of claim.legs.filter(item => item.kind === 'wallet')) leg.status = 'pending';
            }
            claim.history.push({ at, action: command.decision, reason, reviewer: owner,
              ...(campaign.template === 'sponsor' && command.decision === 'approved'
                ? { newAdvertiserReviewed: true, refundAndDisputeReviewed: true } : {}) });
          } else if (command.action === 'prepare-payment') {
            if (claim.status !== 'approved') throw new Error('Reward is not approved or already has an unresolved payment');
            if (!campaign.application) for (const w of [claim.wallet, claim.subjectWallet].filter(Boolean)) identities.key(w);
            if (campaign.template === 'first-project') {
              if (!readFirstProject) throw new Error('First Project verification is unavailable');
              const member = next.members.find(m => m.wallet === claim.wallet && m.campaignId === campaign.id);
              claim.qualification = await readFirstProject({ ...claim.qualification, wallet: claim.wallet,
                campaign, joinedAt: member.joinedAt });
            }
            if (campaign.template === 'supporter-referral') {
              if (countedWithFirstJoin(next, claim)) throw new Error(ONE_PERSON_ONE_REFERRAL);
              claim.qualification = await recheckSupporterMint(next, claim, campaign);
            }
            const leg = isMusicianReferralCampaign(campaign)
              ? claim.legs.find(item => item.id === command.legId && item.kind === 'wallet')
              : null;
            if (isMusicianReferralCampaign(campaign) && (!leg || leg.status !== 'approved')) {
              throw new Error('Choose one approved wallet reward leg; funding-needed allocations cannot be paid by this router');
            }
            if (campaign.template === 'sponsor') {
              if (command.confirmRefundAndDisputeReview !== true) throw new Error('Recheck refund and dispute eligibility before preparing payment');
              claim.qualification = await sponsorEvidence(claim, campaign);
            }
            const asset = leg ? referralLegAsset(campaign, leg.id) : campaignAsset(campaign);
            const balance = await funding(campaign.fund, asset);
            const reserved = reservedIn(next, campaign, asset.id);
            if (balance < reserved) throw new Error('Promotionals balance cannot cover existing reward commitments');
            const original = leg?.recipient || claim.wallet;
            const recipient = pinnedWallet(claim, leg, original) || nextWallet(original, campaign);
            checkExpected(command, original, recipient);
            await markSplitPreparation(campaign, leg || claim);
            if (recipient !== original) (leg || claim).preparedWallet = recipient;
            if (leg) {
              leg.status = 'payment-pending';
              leg.paymentPreparedAt = at;
              claim.status = 'payment-pending';
            } else {
              claim.status = 'payment-pending';
              claim.paymentPreparedAt = at;
            }
          } else if (command.action === 'release-payment-preparation') {
            if (claim.status !== 'payment-pending' || claim.txHash || command.confirmNoBroadcast !== true) {
              throw new Error('Only an unbroadcast preparation without a transaction hash can be released after wallet-history review');
            }
            const reason = text(command.reason, 'Wallet-history review reason');
            const leg = isMusicianReferralCampaign(campaign) ? claim.legs.find(item => item.id === command.legId) : null;
            if (isMusicianReferralCampaign(campaign) && (!leg || leg.kind !== 'wallet' || leg.status !== 'payment-pending' || leg.txHash)) {
              throw new Error('Choose the prepared wallet reward leg without a transaction hash');
            }
            claim.paymentHistory ||= [];
            claim.paymentHistory.push({ at, reviewer: owner, action: 'no-broadcast-confirmed', reason,
              ...(leg ? { legId: leg.id } : {}) });
            if (leg) {
              leg.status = 'approved';
              claim.status = 'approved';
            } else claim.status = 'approved';
          } else {
            const leg = isMusicianReferralCampaign(campaign)
              ? claim.legs.find(item => item.id === command.legId && item.kind === 'wallet')
              : null;
            if (isMusicianReferralCampaign(campaign) && !leg) throw new Error('Choose a wallet reward leg to reconcile');
            if (!leg && !['approved', 'payment-pending'].includes(claim.status) ||
                leg && !['approved', 'payment-pending'].includes(leg.status)) throw new Error('Claim or leg does not need payment reconciliation');
            await reconcile(next, claim, command.txHash, leg);
          }
        } else if (command.action === 'award-gifts') {
          if (!campaign || !(isMusicianReferralCampaign(campaign) || campaign.template === 'custom') || !campaign.gifts?.length) throw new Error('This campaign has no gifts');
          if (campaign.giftAwards) throw new Error('Gifts are already awarded');
          const campaignClaims = next.claims.filter(c => c.campaignId === campaign.id);
          for (const w of [...(campaign.curatedReferrers || []), ...next.members.filter(m => m.campaignId === campaign.id).map(m => m.wallet)]) identities.key(w);
          if (now() < Date.parse(campaign.claimDeadline) && campaignClaims.filter(held).length < campaign.maxAwards) {
            throw new Error('Gifts are awarded once the campaign fills or its claim window closes');
          }
          if (campaignClaims.some(c => ['submitted', 'needs-evidence'].includes(c.status))) throw new Error('Review open claims before awarding gifts');
          const winners = campaignGiftWinners(campaign, next.claims, next.members);
          campaign.giftAwards = winners.map(({ supporter, ...award }) => ({
            ...award,
            status: award.amountUnits === '0' ? 'supporter-only' : 'approved',
            ...(award.ensName ? { ensName: { ...award.ensName, status: 'owed', history: [] } } : {}),
          }));
          campaign.giftsAwardedAt = at;
          const supporters = winners.filter(award => award.supporter).map(award => award.wallet);
          if (supporters.length) {
            campaign.supporterToken.eligibleWallets = [...new Set([...campaign.supporterToken.eligibleWallets, ...supporters])];
            campaign.supporterToken.status = 'payroll-queue';
            campaign.supporterToken.evaluatedAt = at;
          }
          campaign.updatedAt = at;
        } else if (['prepare-gift', 'reconcile-gift', 'release-gift-preparation'].includes(command.action)) {
          const award = [...(campaign?.giftAwards || []), ...(campaign?.bonusAwards || [])]
            .find(item => item.id === command.giftId && item.wallet === lower(command.wallet));
          if (!award) throw new Error('Gift award not found');
          if (command.action === 'prepare-gift') {
            if (award.status !== 'approved') throw new Error('Gift is not ready to send');
            if (isSplitReferral(campaign)) {
              const claim = next.claims.find(c => c.id === award.claimId);
              claim.qualification = await recheckSupporterMint(next, claim, campaign);
            }
            if (!campaign.application) identities.key(award.wallet);
            const giftAsset = award.asset ? rewardAsset(award.asset) : campaignAsset(campaign);
            if (await funding(campaign.fund, giftAsset) < reservedIn(next, campaign, giftAsset.id)) {
              throw new Error('Fund balance cannot cover existing reward and gift commitments');
            }
            const recipient = pinnedWallet(award, null, award.wallet) || nextWallet(award.wallet, campaign);
            checkExpected(command, award.wallet, recipient);
            await markSplitPreparation(campaign, award);
            if (recipient !== award.wallet) award.preparedWallet = recipient;
            award.status = 'payment-pending';
            award.paymentPreparedAt = at;
          } else if (command.action === 'release-gift-preparation') {
            if (award.status !== 'payment-pending' || award.txHash || command.confirmNoBroadcast !== true) {
              throw new Error('Only an unbroadcast gift preparation can be released after wallet-history review');
            }
            const reason = text(command.reason, 'Wallet-history review reason');
            award.paymentHistory ||= [];
            award.paymentHistory.push({ at, reviewer: owner, action: 'no-broadcast-confirmed', reason });
            award.status = 'approved';
          } else {
            if (!['approved', 'payment-pending'].includes(award.status)) throw new Error('Gift does not need payment reconciliation');
            await reconcile(next, { id: `gift:${campaign.id}`, campaignId: campaign.id, wallet: award.wallet,
              fund: campaign.fund, legs: [award], ...giftApplication(campaign) }, command.txHash, award);
          }
        } else if (command.action === 'decline-ens-name' ||
            command.action === 'choose-ens-name' && (directEns || campaign?.application === CANOPY_APPLICATION)) {
          const declining = command.action === 'decline-ens-name';
          const award = directEns ? ensAwardFor(wallet) : canopyEnsAward(next, campaign, command.giftId, wallet, at);
          if (!award) throw new Error('This wallet has no selectable ENS name gift');
          const ens = award.ensName;
          if (ens.status === 'declined') throw new Error('This ENS name gift was declined');
          if (!['owed', 'chosen'].includes(ens.status)) {
            throw new Error(declining ? 'Only an owed or chosen ENS name gift can be declined'
              : 'This wallet has no selectable ENS name gift');
          }
          if (declining) {
            Object.assign(ens, { status: 'declined', declinedAt: at });
          } else {
            if (campaign?.status === 'archived') throw new Error('Archived campaigns no longer accept ENS name choices');
            if (award.source === 'basket' && !supporterEarners(next, campaign).includes(wallet)) {
              throw new Error('This wallet has no selectable ENS name gift');
            }
            const label = ensGiftLabel(command.label, ens.minLength);
            Object.assign(ens, { label, name: `${label}.eth`, chosenAt: at, status: 'chosen' });
          }
          if (campaign) campaign.updatedAt = at;
        } else if (command.action === 'grant-ens-name') {
          if (!features().ensNameGift) throw new Error('Ethereum mainnet ENS gift verification is not configured');
          const direct = external && !referencedCampaignId;
          if (!direct && (campaign?.application !== CANOPY_APPLICATION || campaign.template !== 'supporter-referral' ||
              !['published', 'paused', 'closed'].includes(campaign.status))) {
            throw new Error('ENS name grants need a published, paused or closed DecentCanopy referral campaign');
          }
          const recipient = address(command.wallet);
          if (!direct && !next.members.some(m => m.campaignId === campaign.id && m.wallet === recipient) &&
              !next.claims.some(c => c.campaignId === campaign.id && (c.wallet === recipient || c.subjectWallet === recipient))) {
            throw new Error('ENS names can only be granted to a participant of this campaign');
          }
          if (direct ? (next.ensGifts || []).some(gift => gift.wallet === recipient && ENS_GIFT_OPEN(gift.ensName.status))
            : (campaign.ensGiftAwards || []).some(item => item.wallet === recipient)) {
            throw new Error(direct ? 'This wallet already has an open .eth name gift' : 'This wallet already has an ENS name gift in this campaign');
          }
          if (direct && (next.ensGifts || []).length >= 1000) throw new Error('Direct .eth gift capacity reached');
          const note = direct && typeof command.note === 'string' && command.note.trim() ? text(command.note, 'ENS gift note', 280) : '';
          const config = typeof command.capUnits === 'string' &&
            ensNameGiftConfig({ capAsset: 'eth', capUnits: command.capUnits, minLength: ENS_NAME_GIFT_DEFAULT_MIN_LENGTH });
          if (!config) throw new Error('ENS name grant needs a positive per-name ETH cap in wei, up to 1 ETH');
          const ensName = { ...config, status: 'owed', history: [] };
          const plan = ensPlan(command.commitment, at);
          if (command.label !== undefined && command.label !== null && String(command.label).trim()) {
            const label = ensGiftLabel(command.label, config.minLength);
            const approvedPriceWei = await approvedEnsPrice(label, config.capUnits, true);
            Object.assign(ensName, { label, name: `${label}.eth`, chosenAt: at, status: 'approved', approvedAt: at,
              approvedBy: owner, approvedPriceWei, maxValueWei: config.capUnits }, plan);
          } else if (plan) throw new Error('A prepared ENS grant needs the granted name');
          if (direct) {
            const id = command.giftId === undefined ? `ens-${randomBytes(8).toString('hex')}` : String(command.giftId);
            if (!DIRECT_ENS_GIFT_ID.test(id) || (next.ensGifts || []).some(gift => gift.id === id)) {
              throw new Error('Direct .eth gift id is invalid or already used');
            }
            (next.ensGifts ||= []).push({ id, wallet: recipient, application: CANOPY_APPLICATION,
              source: 'direct', createdAt: at, grantedBy: owner, ...(note ? { note } : {}), ensName });
          } else {
            (campaign.ensGiftAwards ||= []).push({ id: CANOPY_ENS_GIFT_ID, wallet: recipient, source: 'grant',
              createdAt: at, grantedBy: owner, ensName });
            campaign.updatedAt = at;
          }
        } else if (command.action === 'cancel-ens-gift') {
          const gift = directEns && ensAwardFor(lower(command.wallet));
          if (!gift || !['owed', 'chosen', 'approved'].includes(gift.ensName.status)) {
            throw new Error('Only a direct .eth gift that has not started its mainnet commit can be cancelled');
          }
          next.ensGifts = next.ensGifts.filter(item => item !== gift);
        } else if (command.action === 'choose-ens-name') {
          if (!campaign || !isMusicianReferralCampaign(campaign)) throw new Error('ENS gifts are only available in referral campaigns');
          const award = (campaign.giftAwards || []).find(item => item.id === command.giftId && item.wallet === wallet);
          if (!award?.ensName || !['owed', 'chosen'].includes(award.ensName.status)) {
            throw new Error('This wallet has no selectable ENS name gift');
          }
          if ((campaign.giftAwards || []).some(item => item.wallet === wallet && item !== award &&
              ['chosen', 'approved', 'prepared', 'committed', 'delivered'].includes(item.ensName?.status))) {
            throw new Error('Only one ENS name gift may be claimed per wallet in this campaign');
          }
          const label = ensGiftLabel(command.label, award.ensName.minLength);
          award.ensName.label = label;
          award.ensName.name = `${label}.eth`;
          award.ensName.chosenAt = at;
          award.ensName.status = 'chosen';
          campaign.updatedAt = at;
        } else if (command.action === 'approve-ens-name') {
          const award = ensAwardFor(lower(command.wallet));
          if (!award?.ensName || award.ensName.status !== 'chosen') throw new Error('Choose a name before approving it');
          if (campaign?.ensGiftAwards?.includes(award) && (campaign.status === 'archived' ||
              award.source === 'basket' && !supporterEarners(next, campaign).includes(award.wallet))) {
            throw new Error('This ENS name gift is no longer owed by an active campaign award');
          }
          const approvedPriceWei = await approvedEnsPrice(award.ensName.label, award.ensName.capUnits);
          Object.assign(award.ensName, { status: 'approved', approvedAt: at, approvedBy: owner,
            approvedPriceWei, maxValueWei: award.ensName.capUnits }, ensPlan(command.commitment, at));
          if (campaign) campaign.updatedAt = at;
        } else if (command.action === 'reject-ens-name') {
          const award = ensAwardFor(lower(command.wallet));
          if (!award?.ensName || !['chosen', 'approved'].includes(award.ensName.status)) {
            throw new Error('Only a chosen or approved ENS name can be rejected');
          }
          const reason = text(command.reason, 'ENS name rejection reason', 500);
          award.ensName.history.push({ at, reviewer: owner, action: 'rejected', reason });
          for (const key of ['label', 'name', 'chosenAt', 'approvedAt', 'approvedBy', 'approvedPriceWei', 'maxValueWei',
            'commitment', 'preparedAt', 'commitTxHash', 'commitBlockNumber', 'commitBlockHash', 'committedAt']) {
            delete award.ensName[key];
          }
          award.ensName.status = 'owed';
          if (campaign) campaign.updatedAt = at;
        } else if (command.action === 'prepare-ens-commit') {
          const award = ensAwardFor(lower(command.wallet));
          const ens = award?.ensName;
          if (!ens || !ENS_REGISTERING.includes(ens.status) || !/^0x[0-9a-f]{64}$/i.test(command.commitment || '')) {
            throw new Error('ENS registration is not approved or the commitment is invalid');
          }
          // A new plan replaces one only when the replaced commitment can never register.
          if (ens.status !== 'approved' && ens.commitment !== command.commitment.toLowerCase()) {
            await voidEnsPlan(ens, 'This ENS registration is still in progress from another browser; finish it there, or press again once its commit expires');
          }
          if (ens.status === 'committed') throw new Error('ENS registration is already committed');
          Object.assign(ens, { status: 'prepared', commitment: command.commitment.toLowerCase(), preparedAt: at });
          if (campaign) campaign.updatedAt = at;
        } else if (command.action === 'record-ens-commit') {
          if (!await recordEnsCommit(ensAwardFor(lower(command.wallet))?.ensName, command.txHash)) return view();
          if (campaign) campaign.updatedAt = at;
        } else if (command.action === 'reset-ens-commit') {
          const award = ensAwardFor(lower(command.wallet));
          const ens = award?.ensName;
          if (!ens || !['prepared', 'committed'].includes(ens.status) || typeof ensGiftCommitStatus !== 'function') {
            throw new Error('ENS commit cannot be safely reset');
          }
          await voidEnsPlan(ens, 'Only an unbroadcast commitment or an expired ENS commit can be reset; reconcile any registration first');
          if (campaign) campaign.updatedAt = at;
        } else if (command.action === 'record-ens-registration') {
          if (!await recordEnsRegistration(ensAwardFor(lower(command.wallet)), command.txHash)) return view();
          if (campaign) campaign.updatedAt = at;
        } else if (['prepare-supporter', 'reconcile-supporter', 'release-supporter-preparation'].includes(command.action)) {
          const recipient = lower(command.wallet);
          if (!campaign || !supporterEarners(next, campaign).includes(recipient)) throw new Error('No Supporter token is owed to this wallet');
          const tokenKey = command.tokenKey || supporterRewardKey();
          const reward = campaignSupporterBasket(campaign)?.find(token => supporterRewardKey(token) === tokenKey);
          if (!reward) throw new Error('This Supporter DNFT is not in the published campaign basket');
          campaign.supporterToken.deliveries ||= [];
          let delivery = campaign.supporterToken.deliveries.find(item => item.wallet === recipient &&
            (item.tokenKey || supporterRewardKey()) === tokenKey);
          if (command.action === 'prepare-supporter') {
            if (delivery && delivery.status !== 'owed') throw new Error('Supporter token is already pending or delivered');
            if (isSplitReferral(campaign)) {
              const claim = next.claims.find(c => c.campaignId === campaign.id && giftWallets(campaign, c).includes(recipient) && held(c));
              claim.qualification = await recheckSupporterMint(next, claim, campaign);
            }
            if (!campaign.application) identities.key(recipient);
            const payee = delivery ? delivery.preparedWallet || delivery.wallet : nextWallet(recipient, campaign);
            checkExpected(command, recipient, payee);
            if (!campaign.supporterToken.eligibleWallets.includes(recipient)) campaign.supporterToken.eligibleWallets.push(recipient);
            campaign.supporterToken.status = 'payroll-queue';
            campaign.supporterToken.evaluatedAt ||= at;
            if (!delivery) campaign.supporterToken.deliveries.push(delivery = { wallet: recipient,
              ...(campaign.supporterRewards ? { tokenKey } : {}) });
            await markSplitPreparation(campaign, delivery);
            if (payee !== recipient) delivery.preparedWallet = payee;
            delivery.status = 'transfer-pending';
            delivery.preparedAt = at;
          } else if (command.action === 'release-supporter-preparation') {
            if (delivery?.status !== 'transfer-pending' || delivery.txHash || command.confirmNoBroadcast !== true) {
              throw new Error('Only an unbroadcast Supporter transfer can be released after wallet-history review');
            }
            const reason = text(command.reason, 'Wallet-history review reason');
            delivery.history ||= [];
            delivery.history.push({ at, reviewer: owner, action: 'no-broadcast-confirmed', reason });
            delivery.status = 'owed';
          } else {
            if (delivery?.status !== 'transfer-pending') throw new Error('Supporter token does not need transfer reconciliation');
            await reconcileSupporter(next, delivery, command.txHash, reward, campaign.id);
          }
          campaign.updatedAt = at;
        } else if (command.action === 'evidence') {
          const claim = next.claims.find(c => c.id === command.claimId && c.wallet === wallet);
          if (!claim || claim.status !== 'needs-evidence') throw new Error('Claim is not awaiting evidence');
          campaign = next.campaigns.find(c => c.id === claim.campaignId);
          if (campaign.template === 'sponsor') await setSponsorEvidence(next, claim, campaign, command);
          if (campaign.template === 'buddy') setBuddySubject(next, claim, command);
          if (campaign.template === 'pinner') claim.qualification = pinnerEvidence(next, claim, campaign);
          claim.evidence = campaign.template === 'pinner' ? 'Independently verified pinning days inside the campaign timebox'
            : text(command.evidence, 'Evidence');
          claim.status = 'submitted';
        } else throw new Error('Unknown promotion action');
        if (['join', 'vote'].includes(command.action) && !open(campaign)) throw new Error('Promotion closed before participation could be recorded');
        if (command.action === 'claim' && now() > Date.parse(campaign.claimDeadline)) throw new Error('Claim window closed before submission completed');
        await persist(next);
        return view();
      });
    },
  };
}
