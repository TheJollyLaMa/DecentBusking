import { id } from 'ethers';
import { CANOPY_REFERRAL_GIFT, CANOPY_REFERRAL_SPLIT, supporterReferralSplitTerms } from '../js/canopy-referral-split.mjs';
import { supporterReferralTerms } from '../js/promotions.mjs';
import { CANOPY_CREATOR_MINTER, validNewcomerWitness } from './canopy-campaigns.js';

export const isSplitReferral = c => c?.template === 'supporter-referral' && c.qualificationVersion === CANOPY_REFERRAL_SPLIT;
export const referralTerms = c => isSplitReferral(c) ? supporterReferralSplitTerms(c) : supporterReferralTerms(c);
export const awardWallet = (c, claim) => isSplitReferral(c) ? claim.subjectWallet : claim.wallet;
// Supporter recipients for an approved claim; a split offer with referrerGift also gifts the referrer.
export const giftWallets = (c, claim) => isSplitReferral(c) && c.referrerGift ? [claim.subjectWallet, claim.wallet] : [awardWallet(c, claim)];
const cid = v => /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|baf[a-z2-7]{20,100})$/.test(v || '');
const hash = v => /^0x[0-9a-f]{64}$/.test(v || '');
const block = n => Number.isSafeInteger(n) && n >= 0;
const time = v => Date.parse(v);

export function validSplitQualification(claim, member) {
  const q = claim.qualification, witness = member.newcomer;
  return validNewcomerWitness(witness, claim.subjectWallet) && q.version === CANOPY_REFERRAL_SPLIT &&
    q.wallet === member.wallet && hash(q.mintTxHash) && q.collection === CANOPY_REFERRAL_GIFT.contract && q.minter === CANOPY_CREATOR_MINTER &&
    typeof q.tokenId === 'string' &&
    block(q.mintBlockNumber) && q.mintBlockNumber > witness.blockNumber && hash(q.mintBlockHash) &&
    block(q.checkedBlock) && q.checkedBlock >= q.mintBlockNumber + 1 &&
    q.projectId === `decent-project:${q.wallet}:${q.projectKey}` && /^[a-zA-Z0-9_-]{1,50}$/.test(q.projectKey || '') &&
    q.projectHash === id(q.projectId) && /^[0-9a-f]{40}$/.test(q.sourceRevision || '') &&
    q.sourceRevision !== witness.sourceRevision && cid(q.profileCid) && cid(q.firstProfileCid) && cid(q.firstProjectCid) &&
    Number.isSafeInteger(q.profileRevision) && Number.isSafeInteger(q.firstProjectRevision) &&
    q.profileRevision >= q.firstProjectRevision && q.firstProjectRevision >= 1 &&
    (q.profileRevision !== q.firstProjectRevision || q.profileCid === q.firstProjectCid) &&
    (q.firstProjectRevision !== 1 || q.firstProfileCid === q.firstProjectCid && q.firstProfilePublishedAt === q.firstProjectPublishedAt) &&
    time(member.joinedAt) < time(q.firstProfilePublishedAt) && time(q.firstProfilePublishedAt) <= time(q.firstProjectPublishedAt) &&
    time(q.firstProjectPublishedAt) < time(q.mintedAt) && time(q.mintedAt) <= time(claim.createdAt) &&
    BigInt(q.tokenId) >= BigInt(witness.nextTokenId) && BigInt(q.tokenId) - BigInt(witness.nextTokenId) <= 512n;
}

// The Busking inviter journal can have later audited corrections. Neither those
// corrections nor Busking wallet migrations rewrite a signed Canopy invitation.
export function inviterAtJoin(inviter, joinedAt) {
  if (!inviter || time(inviter.at) > time(joinedAt)) return '';
  let referrer = inviter.referrer;
  for (const h of [...inviter.history].reverse()) if (time(h.at) > time(joinedAt)) referrer = h.from;
  return referrer;
}

export function validSplitJournal(target, nft = false) {
  const pending = nft ? 'transfer-pending' : 'payment-pending', paid = nft ? 'delivered' : 'paid';
  const preparedAt = nft ? target.preparedAt : target.paymentPreparedAt;
  const number = nft ? target.blockNumber : target.paymentBlockNumber;
  const proof = nft ? target.blockHash : target.paymentBlockHash;
  const paidAt = nft ? target.deliveredAt : target.paidAt;
  return target.preparedWallet === undefined && target.recipient === undefined &&
    (!['submitted', 'needs-evidence', 'rejected'].includes(target.status) ||
      preparedAt === undefined && !target.paymentHistory && !target.revertedHashes) &&
    (!target.txHash || target.status === pending || target.status === paid) &&
    (preparedAt === undefined ? target.preparedBlock === undefined : Number.isFinite(time(preparedAt)) && block(target.preparedBlock)) &&
    (![pending, paid].includes(target.status) || Number.isFinite(time(preparedAt))) &&
    (target.status === paid ? hash(target.txHash) && block(number) && number > target.preparedBlock && hash(proof) && time(paidAt) >= time(preparedAt)
      : number === undefined && proof === undefined && paidAt === undefined) &&
    (target.revertedHashes === undefined ? target.lastRevertedHash === undefined :
      Array.isArray(target.revertedHashes) && target.revertedHashes.length > 0 && target.revertedHashes.every(hash) &&
      target.lastRevertedHash === target.revertedHashes.at(-1) && !target.revertedHashes.includes(target.txHash) &&
      new Set(target.revertedHashes).size === target.revertedHashes.length);
}

export function sizeCanopyReferral(campaign, maxAwards, endsAt, claimDeadline, canopyReferrers) {
  const scale = rate => String(BigInt(rate) * BigInt(maxAwards));
  const sized = { ...campaign, maxAwards, endsAt, claimDeadline, budgetUnits: scale(campaign.rewardUnits),
    ...(isSplitReferral(campaign) ? { creatorBudgetUnits: scale(campaign.creatorRewardUnits) } : {}),
    ...(campaign.extraRewards && { extraRewards: campaign.extraRewards.map(x => ({ ...x, budgetUnits: scale(x.rewardUnits) })) }) };
  if (canopyReferrers) sized.canopyReferrers = true;
  else delete sized.canopyReferrers;
  return sized;
}
export const expansionSize = c => ({ maxAwards: c.maxAwards, endsAt: c.endsAt, claimDeadline: c.claimDeadline,
  ...(c.canopyReferrers ? { canopyReferrers: true } : {}) });
const referrerFlag = size => size.canopyReferrers === undefined || size.canopyReferrers === true;
// Opening an offer to everyone on the Canopy only widens it, so it is an expansion and can never be undone.
export function validExpansion(before, after) {
  return Number.isSafeInteger(before?.maxAwards) && before.maxAwards >= 1 && Number.isSafeInteger(after?.maxAwards) &&
    after.maxAwards >= before.maxAwards && after.maxAwards <= 10000 &&
    time(before.endsAt) <= time(before.claimDeadline) && time(after.endsAt) <= time(after.claimDeadline) &&
    time(before.endsAt) <= time(after.endsAt) && time(before.claimDeadline) <= time(after.claimDeadline) &&
    referrerFlag(before) && referrerFlag(after) && (!before.canopyReferrers || after.canopyReferrers) &&
    (before.maxAwards !== after.maxAwards || time(before.endsAt) !== time(after.endsAt) || time(before.claimDeadline) !== time(after.claimDeadline) ||
      !before.canopyReferrers && after.canopyReferrers);
}

// A canopyReferrers offer enrols each referrer without their signature when a new creator joins through their link,
// or when the owner opens an older curated offer. Such a row is never a referee and is either a published curated
// referrer or carries public evidence of the referrer's signed Canopy creator profile at that join.
export function validCanopyReferrer(member, campaign) {
  if (member.enrollment !== 'canopy-referrer') return member.canopyCreator === undefined;
  const proof = member.canopyCreator;
  return isSplitReferral(campaign) && campaign.canopyReferrers === true && member.referrer === '' && member.newcomer === undefined &&
    (proof === undefined ? campaign.curatedReferrers.includes(member.wallet) : !!proof && typeof proof === 'object' &&
      Object.keys(proof).length === 2 && /^[0-9a-f]{40}$/.test(proof.sourceRevision || '') && cid(proof.profileCid));
}
