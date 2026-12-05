import { PROMOTION_TEMPLATES, PROMOTION_ACTIVITY_WINDOWS, MUSICIAN_REFERRAL_PILOT, MUSICIAN_REFERRAL_TERMS, PROMOTIONS_FUND, PROMOTIONS_USDC, PROMOTIONS_ROUTER_ABI, isPromotionsFund,
  promotionAuthorization, promotionWorkReference, promotionMoney, promotionUnits, promotionLink, campaignAsset, rewardAsset, musicianReferralConfig, parseAssetAmount,
  pinnerEthAmounts, PINNER_CAMPAIGN_VERSION, promotionSupporterRewards, pinnerCampaignFullDays, pinnerCampaignWindow,
  PINNER_CAMPAIGN_FUND, REFERRALS_FUND, CAMPAIGN_ASSETS } from './promotions.mjs?v=20261126-pinner-dashboard';
import { cachedEthUsd, ethWithUsd, loadEthUsd } from './eth-usd-quote.mjs?v=20261126-eth-gifts';
import { getBaseReadProvider } from './base-chain.mjs?v=20261018-shared-provider';
import { loadSupporterInventory } from './supporter-inventory.mjs?v=20261129-pinner-fund-load';
import { newYorkInputToUtc, utcToNewYorkInput } from './radio-calendar.mjs';
import { radioListenerId } from './radio-client.mjs';
import { getAudibleBroadcast } from './public-broadcast-client.mjs?v=20261125-song-tail';
import { isAdminWallet } from './admin-access.mjs';
import { escapeLive as escape } from './live-bookings.mjs';
import { routerPayout as sharedRouterPayout } from './promotion-payout.mjs';
import { workerEnsProvider } from './ens-client.mjs?v=20261016-ens-worker';
import { isMixedAssetReferral, referralLegAsset, campaignMoneyText, promotionRecordWallet, referralSupporterOutstanding,
  expandedReferralCampaign, supporterRewardKey } from './promotions.mjs';
import { nftEscrowReady, readEscrowLot, depositEscrowLot } from './nft-escrow.mjs';

const service = () => {
  const value = window.DecentConfig?.ipfsUploadServiceUrl;
  if (!value) throw new Error('Platform service is not configured');
  return value.replace(/\/$/, '');
};
async function request(body) {
  const response = await fetch(`${service()}/api/promotions`, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(45000),
  } : { cache: 'no-store', signal: AbortSignal.timeout(15000) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `Promotions HTTP ${response.status}`);
  return result;
}
async function wallet() {
  const current = window._wallet;
  if (!current?.signer || !current.address) throw new Error('Connect your wallet using the header, then retry');
  const { signer, address } = current;
  const check = async () => {
    const chainId = Number((await signer.provider.getNetwork()).chainId);
    if (window._wallet?.signer !== signer || window._wallet?.address?.toLowerCase() !== address.toLowerCase() ||
        chainId !== 8453) throw new Error('Wallet or network changed; reconnect on Base and refresh');
  };
  await check();
  return { signer, address, check, provider: signer.provider, ethers: window.ethers };
}
async function signed(command) {
  const w = await wallet();
  const body = { command, address: w.address, origin: location.origin, issuedAt: new Date().toISOString() };
  body.signature = await w.signer.signMessage(promotionAuthorization(body));
  await w.check();
  const result = await request(body);
  await w.check();
  if (isAdminWallet(w.address)) document.dispatchEvent(new CustomEvent('promotions-changed', { detail: { campaigns: result.campaigns, address: w.address } }));
  return result;
}
export const fetchPromotionsState = () => request();
export const signedPromotionCommand = command => signed(command);
export const promotionWallet = () => wallet();
export const resolvePromotionWallet = (value, provider) => resolvedWallet(value, provider);
export async function recordMusicianReferralUpload({ referrer, trackId } = {}) {
  const referral = String(referrer || '').trim();
  if (!referral) return null;
  const publicState = await request();
  const campaigns = (publicState.campaigns || []).filter(campaign =>
    campaign.template === 'musician-referral' && campaign.status === 'published' &&
    campaign.remainingAwards > 0 && Date.parse(campaign.startsAt) <= Date.now() && Date.now() < Date.parse(campaign.endsAt));
  const linkedId = new URLSearchParams(location.search).get('promotion');
  const campaign = campaigns.find(item => item.id === linkedId) ||
    (campaigns.length === 1 ? campaigns[0] : null);
  if (!campaign) throw new Error(campaigns.length > 1
    ? 'More than one musician referral campaign is open; register through its campaign link first.'
    : 'No open musician referral campaign is accepting this upload.');
  const w = await wallet();
  // Evidence freezes once a claim exists; a later upload has nothing to add, so skip the extra signatures.
  if ((publicState.claims || []).some(claim => claim.campaignId === campaign.id && claim.status !== 'rejected' &&
      claim.subjectWallet === promotionRecordWallet(publicState, w.address, campaign))) return null;
  const referrerWallet = await resolvedWallet(referral, w.provider);
  const mine = await signed({ action: 'view' });
  const member = mine.members?.find(item => item.campaignId === campaign.id &&
    item.wallet === promotionRecordWallet(mine, w.address, campaign));
  if (member && member.referrer === promotionRecordWallet(mine, referrerWallet, campaign) && !trackId) return mine;
  return member
    ? signed({ action: 'correct-my-attribution', campaignId: campaign.id, referrer: referrerWallet,
        trackId, reason: 'Attributed at first upload in the active musician referral campaign' })
    : signed({ action: 'join', campaignId: campaign.id, referrer: referrerWallet, trackId,
        acceptTerms: true, termsVersion: campaign.version });
}

export async function activeMusicianReferralCampaign() {
  const state = await request();
  return (state.campaigns || []).filter(campaign =>
    campaign.template === 'musician-referral' && campaign.status === 'published' &&
    campaign.remainingAwards > 0 && Date.parse(campaign.startsAt) <= Date.now() && Date.now() < Date.parse(campaign.endsAt));
}
const money = (value, asset) => promotionMoney(value || '0', asset);
// ETH campaign amounts are the fixed promise; the live USD estimate rides alongside in parentheses.
const reward = (value, asset) => asset?.id === 'eth' ? ethWithUsd(value || '0') : money(value, asset);
const ethInput = units => promotionMoney(units || '0', CAMPAIGN_ASSETS.eth).replace(/ ETH$/, '');
const SETTLEMENT_ROUTER = '0x8ecca903e2a6Daa8CCbB933700e4F2C58C44A4B5';

export async function readCampaignFund(slug, { asset = CAMPAIGN_ASSETS.eth, routerAddress = SETTLEMENT_ROUTER,
  provider = getBaseReadProvider(), ethers = globalThis.window?.ethers } = {}) {
  if (!ethers || !provider) throw new Error('Base reader unavailable');
  const router = new ethers.Contract(routerAddress, PROMOTIONS_ROUTER_ABI, provider);
  const fundId = ethers.id(slug);
  const [fund, balance] = await Promise.all([router.funds(fundId), router.fundBalances(fundId, asset.address)]);
  return { exists: !!(fund.exists ?? fund[2]), active: !!(fund.active ?? fund[1]), balanceUnits: BigInt(balance) };
}
export function prepareSettlementFund(slug) {
  document.dispatchEvent(new CustomEvent('prepare-settlement-fund', { detail: { slug } }));
}
const date = value => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) + ' New York';
async function resolvedWallet(value, provider) {
  const input = String(value || '').trim();
  if (/^0x[0-9a-f]{40}$/i.test(input)) return input;
  if (!input.includes('.')) throw new Error('Enter a valid wallet address or ENS name');
  const result = await workerEnsProvider.resolveName(input);
  if (!/^0x[0-9a-f]{40}$/i.test(result || '')) throw new Error('ENS name did not resolve to a wallet');
  return result;
}
export function promotionInputToUtc(value) {
  const result = newYorkInputToUtc(value);
  const epoch = Date.parse(result);
  if ([-3600000, 3600000].some(offset => utcToNewYorkInput(new Date(epoch + offset).toISOString()) === value)) {
    throw new Error('That New York time occurs twice during daylight-saving change; choose an unambiguous time');
  }
  return result;
}
const field = (name, label, type = 'text', value = '') =>
  `<label>${label}<input name="${name}" type="${type}" value="${escape(value)}" required></label>`;
const sectionInfo = (label, text) => `<button type="button" class="promotion-section-info" data-promo-info
  aria-label="${escape(label)}" aria-expanded="false">ⓘ</button><p class="promotion-help" hidden>${escape(text)}</p>`;
const campaignManagement = () => import('./campaign-management.mjs?v=20261205-management-growth');
const termsNotice = 'All promotion records are public, including drafts, wallet/referrer links, submitted evidence, activity, review notes and payment receipts. Records are stored on public IPFS; do not submit secrets or personal information about others. Public copies may persist permanently. Rewards require evidence and admin approval. Promotionals is earmarked, not escrowed. Wallets/browsers are not proof of unique humans. Song activity means a signed vote in the stated window, not a positive vote or verified listening time. Pinning campaigns use independent node checks instead.';
function campaignCard(c) {
  return `<h3>${escape(c.title)}</h3><p><strong>${campaignMoneyText(c, 'rewardUnits', reward)}</strong> per approved award · ${escape(c.status)} · ${c.remainingAwards} awards available</p>
    ${c.template === 'pinner' ? c.qualificationVersion === PINNER_CAMPAIGN_VERSION
      ? `<p>📌 Pin ${c.qualifyingDays} qualifying days → <strong>${reward(c.rewardUnits, campaignAsset(c))}</strong> · first ${c.maxAwards} finishers · bonus budget ${reward(c.budgetUnits, campaignAsset(c))} from ${escape(c.fund)}. Approved online nodes join automatically; ordinary weekly USDC pinning rewards continue with or without a campaign.</p>`
      : '<p>Legacy draft · edit and save the timebox and bonus terms before publication.</p>' : ''}
    <p>${c.template === 'sponsor-match' ? `Match destination: ${escape(c.matchTargetFund || '')}; draft only.` : 'Reward recipient: claimant wallet.'}
    Funding: ${escape(c.fund)}; one award per wallet.</p>
    ${c.template === 'album' ? `<p>Minimum original tracks: ${c.minOriginalTracks}</p>` : ''}
    ${c.template === 'referral' ? `<p>Required referrals: ${c.requiredReferrals} · activity: ${escape(PROMOTION_ACTIVITY_WINDOWS.find(w => w.id === c.activityWindow)?.label || 'unavailable')}</p>` : ''}
    ${c.template === 'sponsor' ? `<p>Minimum confirmed DVert purchase: ${money(c.minPurchaseUnits)}</p>` : ''}
    ${c.template === 'musician-referral' ? `<p>${c.settlementVersion
      ? `Conversion: verified minted playlist track + ${musicianReferralConfig(c).requiredVotes} distinct signed song votes. ${Object.entries(musicianReferralConfig(c).amounts).map(([id, amount]) => `${escape(id)} ${money(amount, referralLegAsset(c, id))}`).join(' · ')}. Fund shares use the two-stage Payroll USDC match.`
      : 'Conversion: verified minted playlist track + 10 distinct signed song votes. Allocation: $10 referrer + $5 musician + $5 Top10 funding-needed + $5 Playback funding-needed.'}</p>
      <p>Curated referrers: ${(c.curatedReferrers || []).map(escape).join(', ') || 'none'}</p>
      <p>Supporter token: ${c.supporterToken?.eligibleWallets?.length ? `🎖 ${c.supporterToken.eligibleWallets.length} earned, ${(c.supporterToken.deliveries || []).filter(d => d.status === 'delivered').length} delivered` : 'none earned yet'} · sent from the dev payroll queue.</p>` : ''}
    <p>${escape(c.criteria)}</p><p class="promotion-terms">${escape(c.terms)}</p>
    <p>${date(c.startsAt)} – ${date(c.endsAt)}<br>Claim by ${date(c.claimDeadline)}</p>
    ${(c.amendments || []).map(a => `<p><strong>Immutable amendment ${escape(a.id)}:</strong> ${escape(a.reason)} · ${isMixedAssetReferral(c) ? `slots ${escape(a.before.budgetUnits)} → ${escape(a.after.budgetUnits)}` : `budget ${money(a.before.budgetUnits)} → ${money(a.after.budgetUnits)}`} · end ${date(a.before.endsAt)} → ${date(a.after.endsAt)} · claim ${date(a.before.claimDeadline)} → ${date(a.after.claimDeadline)}</p>`).join('')}`;
}
export function pinnerCampaignStatsCard(stats) {
  const asset = campaignAsset(stats);
  const unavailable = stats.completedDays === null || stats.nodeStatus === 'unavailable';
  const count = Math.min(stats.completedDays || 0, stats.qualifyingDays);
  const progress = unavailable ? `<p role="status">Verification unavailable: ${escape(stats.error || 'Independent checks are unavailable')}</p>`
    : `<p>📌 ${count} / ${stats.qualifyingDays} qualifying days · ${escape(stats.nodeStatus)}</p>
      <progress max="${stats.qualifyingDays}" value="${count}" aria-label="Qualifying pinning days"></progress>
      <p>${stats.eligible ? '🏁 Qualified for bonus review' : stats.rank ? `Completion rank ${stats.rank} · first ${stats.maxAwards} bonus slots` : 'Keep pinning to qualify'} · ${escape(stats.claimStatus)}</p>
      <p>A qualifying day is a full New York day (midnight to midnight) with 20+ independent checks and 90%+ passing. The day you join never counts.${(() => {
        try {
          const fit = stats.joinedAt ? pinnerCampaignWindow(stats.startsAt, stats.endsAt, stats.qualifyingDays, stats.joinedAt) : null;
          return fit && !fit.reachable && Date.parse(stats.endsAt) > Date.now()
            ? ` <strong>You joined too late to finish all ${stats.qualifyingDays} days (${fit.countableDays} possible), so this bonus cannot be completed. Weekly pot rewards still count.</strong>` : '';
        } catch { return ''; }
      })()}</p>`;
  return `<article class="promotion-card pinner-campaign-card"><h3>📌 ${escape(stats.title)}</h3>
    <p>${date(stats.startsAt)} – ${date(stats.endsAt)}</p>${progress}
    <div class="pinner-campaign-amounts"><span>⏳ Pending<br>${reward(stats.pendingUnits, asset)}</span>
      <span>✓ Approved<br>${reward(stats.approvedUnits, asset)}</span><span>💸 Paid<br>${reward(stats.paidUnits, asset)}</span></div>
    <p>Pin ${stats.qualifyingDays} days → campaign bonus <strong>${reward(stats.rewardUnits, asset)}</strong>. Weekly USDC pinning rewards are separate.</p>
    ${(stats.extraRewards || []).filter(x => rewardAsset(x.asset)).map(x => `<p>${escape(rewardAsset(x.asset).icon)} Plus ${escape(promotionMoney(x.rewardUnits, rewardAsset(x.asset)))} · ${escape(x.status)}${x.txHash ? ` · <a href="https://basescan.org/tx/${escape(x.txHash)}" target="_blank" rel="noopener">receipt</a>` : ''}</p>`).join('')}
    ${(stats.nftGifts || []).map(token => `<p>🎖 NFT #${escape(token.tokenId)} · ${escape(token.status)}</p>`).join('')}
    ${stats.txHash ? `<a href="https://basescan.org/tx/${escape(stats.txHash)}" target="_blank" rel="noopener">Payment proof</a>` : ''}
    <a href="?promotion=${encodeURIComponent(stats.campaignId)}">Open campaign · auto-enrolled while your node is approved</a>
    <details><summary>Independent daily checks</summary>${(stats.days || []).map(day => {
      const total = day.successfulChecks + day.failedChecks;
      return `<p>${escape(day.day)} · ${day.successfulChecks}/${total} passed · ${total ? Math.floor(day.successfulChecks * 100 / total) : 0}% · ${day.qualified ? '✓ qualifying' : 'not qualifying'}</p>`;
    }).join('') || '<p>No completed verification days yet.</p>'}</details></article>`;
}
export function publicPromotionRecords(state, campaignId) {
  if (!state?.campaigns.some(c => c.id === campaignId)) return '';
  const claims = (state.claims || []).filter(c => c.campaignId === campaignId);
  const members = (state.members || []).filter(m => m.campaignId === campaignId);
  const votes = (state.votes || []).filter(v => v.campaignId === campaignId);
  const campaign = state.campaigns.find(c => c.id === campaignId);
  const uri = state.checkpointUri;
  const checkpoint = /^ipfs:\/\/[a-zA-Z0-9]+$/.test(uri || '')
    ? `<a href="https://dweb.link/ipfs/${escape(uri.slice(7))}" target="_blank" rel="noopener">Public IPFS recovery snapshot</a>` : '';
  return `<section aria-label="Public promotion records"><h3>Public records</h3>
    <p>${members.length} registered participants · ${claims.length} claims. ${checkpoint}</p>
    ${claims.map(c => `<article class="promotion-card">
      <p>${escape(c.wallet)} · ${isMixedAssetReferral(campaign) ? campaignMoneyText(campaign, 'rewardUnits', money) : money(c.amountUnits, campaignAsset(campaign))} · <strong>${escape(c.status)}</strong></p>
      <p class="promotion-terms">${escape(c.evidence)}</p>
      ${(c.legs || []).map(leg => `<p>${escape(leg.id)} · ${money(leg.amountUnits, referralLegAsset(campaign, leg.id))} · ${escape(leg.status)}${leg.recipient ? ` · ${escape(promotionPaymentWallet(c, leg))}` : ` · ${escape(leg.fund)}`}${leg.match ? ` · ${money(leg.match.usdcUnits)} USDC match (${escape(leg.match.deposit.status)})${leg.match.source.txHash ? ` · <a href="https://basescan.org/tx/${escape(leg.match.source.txHash)}" target="_blank" rel="noopener">source receipt</a>` : ''}` : ''}${leg.txHash ? ` · <a href="https://basescan.org/tx/${escape(leg.txHash)}" target="_blank" rel="noopener">deposit/payment receipt</a>` : ''}</p>`).join('')}
      ${(c.history || []).map(h => `<p>${escape(h.at)} · ${escape(h.reviewer)} · ${escape(h.action)}: ${escape(h.reason)}</p>`).join('')}
      ${c.status === 'paid' && /^0x[0-9a-f]{64}$/i.test(c.txHash || '') ? `<p>Paid to ${escape(promotionPaymentWallet(c))} · <a href="https://basescan.org/tx/${escape(c.txHash)}" target="_blank" rel="noopener">Confirmed payment receipt</a></p>` : ''}
    </article>`).join('') || '<p>No claims submitted.</p>'}
    <details><summary>Evidence, referrals and activity audit data (public)</summary>
      <pre class="promotion-terms">${escape(JSON.stringify({ claims, members, votes }, null, 2))}</pre>
    </details></section>`;
}
const routerPayout = options => sharedRouterPayout({ ...options, routerAbi: PROMOTIONS_ROUTER_ABI });
export function promotionPaymentWallet(claim, leg = null) {
  const target = leg || claim;
  return target.preparedWallet || target.nextPaymentWallet || leg?.recipient || claim.wallet;
}

export async function payPromotion({ claim, snapshot, command, status, storage = localStorage, sponsorReviewConfirmed = false, leg = null }) {
  const w = await wallet();
  if (!isAdminWallet(w.address)) throw new Error('Connect the admin wallet');
  const campaign = (snapshot.campaigns || []).find(c => c.id === claim.campaignId);
  const recipient = promotionPaymentWallet(claim, leg);
  await routerPayout({ w, routerAddress: snapshot.routerAddress, fund: claim.fund, asset: leg ? referralLegAsset(campaign, leg.id) : campaignAsset(campaign),
    recipientWallet: recipient, amountUnits: leg?.amountUnits || claim.amountUnits,
    reference: promotionWorkReference(claim, leg?.id), storage, status,
    key: `decentbusking:promotion-payment:${claim.id}${leg ? `:${leg.id}` : ''}`,
    prepare: async () => {
      const next = await command({ action: 'prepare-payment', claimId: claim.id, legId: leg?.id,
        expectedRecipient: recipient, confirmRefundAndDisputeReview: sponsorReviewConfirmed });
      if (recipient !== (leg?.recipient || claim.wallet)) {
        const updated = next.claims?.find(c => c.id === claim.id);
        const target = leg ? updated?.legs?.find(item => item.id === leg.id) : updated;
        if (target?.status !== 'payment-pending' || target.preparedWallet !== recipient) {
          throw new Error('Worker did not confirm the new payout destination; reconcile the preparation before retrying');
        }
      }
    },
    reconcile: txHash => command({ action: 'reconcile', claimId: claim.id, legId: leg?.id, txHash }),
    isPaid: next => {
      const updated = next.claims.find(c => c.id === claim.id);
      return leg ? updated?.legs.find(item => item.id === leg.id)?.status === 'paid' : updated?.status === 'paid';
    } });
}
export async function payReferralFundMatchSource({ claim, leg, snapshot, command, status, storage = localStorage }) {
  const w = await wallet();
  if (!isAdminWallet(w.address) || leg.match?.source.recipient !== w.address.toLowerCase()) throw new Error('Connect the configured settlement admin wallet');
  const campaign = snapshot.campaigns.find(item => item.id === claim.campaignId);
  await enablePromotionRecipient({ claim: { wallet: w.address, status: 'approved' }, snapshot, status });
  await routerPayout({ w, routerAddress: snapshot.routerAddress, fund: campaign.fund,
    asset: referralLegAsset(campaign, leg.id),
    confirmationTimeout: 120000,
    recipientWallet: leg.match.source.recipient, amountUnits: leg.amountUnits,
    reference: promotionWorkReference(claim, leg.id), storage, status,
    key: `decentbusking:referral-match:${claim.id}:${leg.id}:source`,
    prepare: () => command({ action: 'prepare-fund-match-source', claimId: claim.id, legId: leg.id }),
    reconcile: txHash => command({ action: 'reconcile-fund-match-source', claimId: claim.id, legId: leg.id, txHash }),
    isPaid: next => next.claims.find(item => item.id === claim.id)?.legs.find(item => item.id === leg.id)?.match?.source.status === 'paid' });
}
const campaignAwards = campaign => [...(campaign?.giftAwards || []), ...(campaign?.bonusAwards || [])];
// Sends one frozen gift award (campaign.giftAwards entry, or a pinner extra in campaign.bonusAwards) from the campaign's fund in its currency.
export async function sendCampaignGift({ campaign, award, snapshot, command, status, storage = localStorage }) {
  const w = await wallet();
  if (!isAdminWallet(w.address)) throw new Error('Connect the admin wallet');
  if (award.status !== 'approved') throw new Error('Gift payment is pending; reconcile it or release its preparation after wallet-history review');
  const target = { campaignId: campaign.id, giftId: award.id, wallet: award.wallet };
  const recipient = promotionPaymentWallet(award);
  await enablePromotionRecipient({ claim: { wallet: recipient, status: 'approved' }, snapshot, status });
  await routerPayout({ w, routerAddress: snapshot.routerAddress, fund: campaign.fund,
    asset: award.asset ? rewardAsset(award.asset) : campaignAsset(campaign),
    recipientWallet: recipient, amountUnits: award.amountUnits, storage, status,
    reference: promotionWorkReference({ campaignId: campaign.id, wallet: award.wallet,
      ...(campaign.application && campaign.template !== 'first-project' ? { application: campaign.application } : {}) }, award.id),
    key: `decentbusking:promotion-gift:${campaign.id}:${award.id}:${award.wallet}`,
    prepare: async () => {
      const next = await command({ action: 'prepare-gift', ...target, expectedRecipient: recipient });
      if (recipient !== award.wallet) {
        const prepared = campaignAwards(next.campaigns?.find(c => c.id === campaign.id)).find(a => a.id === award.id && a.wallet === award.wallet);
        if (prepared?.status !== 'payment-pending' || prepared.preparedWallet !== recipient) throw new Error('Worker did not confirm the gift recipient');
      }
    },
    reconcile: txHash => command({ action: 'reconcile-gift', ...target, txHash }),
    isPaid: next => campaignAwards(next.campaigns.find(c => c.id === campaign.id))
      .find(item => item.id === award.id && item.wallet === award.wallet)?.status === 'paid' });
}
export async function reconcileCampaignGift({ campaign, award, command, storage = localStorage, txHash = '' }) {
  const key = `decentbusking:promotion-gift:${campaign.id}:${award.id}:${award.wallet}`;
  const entry = storage.getItem(key);
  let journal = null;
  if (entry) {
    try { journal = JSON.parse(entry); }
    catch { throw new Error('Gift payment journal is invalid; inspect wallet history before proceeding'); }
  }
  const hash = String(txHash || journal?.hash || award.txHash || '').trim();
  if (!hash) throw new Error('Enter the transaction hash or confirm no payment was broadcast');
  const result = await command({ action: 'reconcile-gift', campaignId: campaign.id, giftId: award.id,
    wallet: award.wallet, txHash: hash });
  const updated = campaignAwards(result.campaigns?.find(item => item.id === campaign.id))
    .find(item => item.id === award.id && item.wallet === award.wallet);
  if (updated?.status === 'paid' || updated?.lastRevertedHash === hash.toLowerCase()) storage.removeItem(key);
  return result;
}
export async function releaseCampaignGiftPreparation({ campaign, award, command, storage = localStorage, reason }) {
  if (!reason?.trim()) throw new Error('Record why wallet history confirms no gift payment was broadcast');
  const result = await command({ action: 'release-gift-preparation', campaignId: campaign.id, giftId: award.id,
    wallet: award.wallet, confirmNoBroadcast: true, reason: reason.trim() });
  storage.removeItem(`decentbusking:promotion-gift:${campaign.id}:${award.id}:${award.wallet}`);
  return result;
}

export async function enablePromotionRecipient({ claim, snapshot, status, confirmAction = globalThis.confirm }) {
  const w = await wallet();
  if (!isAdminWallet(w.address) || claim.status !== 'approved') throw new Error('Connect the admin and approve this claim first');
  const router = new w.ethers.Contract(snapshot.routerAddress, PROMOTIONS_ROUTER_ABI, w.signer);
  const recipient = await router.contributors(claim.wallet);
  if (recipient.approved ?? recipient[1]) return;
  if (!await router.hasRole(await router.CONTRIBUTOR_ADMIN_ROLE(), w.address)) throw new Error('Contributor admin role is required');
  const existing = recipient.githubIdHash ?? recipient[0];
  const identity = existing && existing.toLowerCase() !== w.ethers.ZeroHash.toLowerCase()
    ? existing : w.ethers.id(`promotions:${claim.wallet.toLowerCase()}`);
  if (!confirmAction(`Enable ${claim.wallet} as a recipient on the shared settlement router? This separate transaction does not transfer USDC, but enables payouts from other funds too.`)) {
    throw new Error('Recipient enablement canceled');
  }
  await router.setContributorApproved.staticCall(claim.wallet, identity, true);
  await w.check();
  const tx = await router.setContributorApproved(claim.wallet, identity, true);
  status.textContent = `Recipient enablement pending: ${tx.hash}. Check wallet history before retrying.`;
  if ((await tx.wait(2))?.status !== 1) throw new Error('Recipient enablement did not confirm');
  await w.check();
  const updated = await router.contributors(claim.wallet);
  if (!(updated.approved ?? updated[1])) throw new Error('Recipient enablement is not active');
}

let promotionEditorDialog = null;

/** Leaves the calendar for Payroll → Campaign payouts, where claims are reviewed and paid. */
export function openCampaignPayouts(from) {
  for (let dialog = from?.closest?.('dialog'); dialog; dialog = dialog.parentElement?.closest('dialog')) dialog.close?.();
  const doc = from?.ownerDocument || document;
  doc.dispatchEvent(new CustomEvent('open-payroll'));
  setTimeout(() => doc.getElementById('payroll-campaign-payouts')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }), 300);
}

export function openPromotionCalendarEditor({ startsAt, endsAt, campaignId, template, sourceCampaign, compact = false } = {}) {
  if (isMixedAssetReferral(sourceCampaign) || (!campaignId && template === 'musician-referral')) {
    void import('./referral-campaign-editor.mjs').then(({ openReferralCampaignEditor, referralTemplateFrom }) =>
      openReferralCampaignEditor({ startsAt, template: referralTemplateFrom(sourceCampaign) }));
    return;
  }
  if (promotionEditorDialog?.open) return;
  const dialog = document.createElement('dialog');
  promotionEditorDialog = dialog;
  dialog.className = compact ? 'referral-blob promotion-blob' : 'promotion-calendar-editor-dialog promotion-dialog';
  if (compact && campaignId) dialog.classList.add('promotion-management');
  dialog.setAttribute('aria-label', campaignId ? 'Promotion details' : 'Promotions workspace');
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = compact ? '✕' : 'Close';
  close.className = compact ? 'rc-pill' : 'promotion-calendar-editor-close';
  close.setAttribute('aria-label', 'Close');
  const body = document.createElement('div');
  if (compact) {
    const header = document.createElement('header');
    header.className = 'rc-head';
    const badge = document.createElement('span');
    badge.className = 'rc-badge';
    badge.textContent = template === 'pinner' ? '📌' : '🎪';
    const title = document.createElement('h3');
    title.className = 'rc-title';
    title.textContent = sourceCampaign?.title || PROMOTION_TEMPLATES.find(item => item.id === template)?.title || 'Campaign';
    title.dataset.promoHeading = '';
    header.append(badge, title, close);
    body.className = 'rc-rows';
    dialog.append(header, body);
  } else dialog.append(close, body);
  document.body.append(dialog);
  close.addEventListener('click', () => dialog.close());
  const cleanup = mountAdminPromotions(body, { startsAt, endsAt, campaignId, template, sourceCampaign, calendarMode: true, compact,
    customOnly: !compact && template === 'custom' && !campaignId && !sourceCampaign });
  dialog.addEventListener('close', () => {
    cleanup();
    dialog.remove();
    if (promotionEditorDialog === dialog) promotionEditorDialog = null;
  }, { once: true });
  dialog.showModal();
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
}

function compactPromotionForm(form) {
  const rows = [];
  const sections = new Map();
  function disclosure(container, label, icon, controls) {
    const details = document.createElement('details');
    details.className = 'rc-row promotion-blob-row';
    const summary = document.createElement('summary');
    summary.className = 'rc-summary';
    const mark = document.createElement('span');
    mark.className = 'rc-icon';
    mark.textContent = icon;
    const value = document.createElement('span');
    value.className = 'rc-value';
    summary.append(mark, value);
    const body = document.createElement('div');
    body.className = 'rc-edit';
    controls.forEach(control => body.append(control));
    details.append(summary, body);
    container.append(details);
    const refresh = () => {
      const inputs = body.querySelectorAll('input, select, textarea');
      const parts = [...inputs].filter(input => input.type !== 'hidden')
        .map(input => input.tagName === 'SELECT' ? input.selectedOptions[0]?.textContent : input.value)
        .filter(Boolean);
      const currentLabel = controls.length === 1 && controls[0].tagName === 'LABEL'
        ? controls[0].firstChild.textContent.trim() : label;
      parts.push(...[...body.querySelectorAll('[data-inline-usd]:not([hidden])')].map(note => note.textContent));
      const text = ['criteria', 'terms'].includes(inputs[0]?.name) ? '' : parts.join(' · ');
      value.textContent = `${currentLabel}${text ? ` · ${text.length > 100 ? `${text.slice(0, 100)}…` : text}` : ''}`;
    };
    details.addEventListener('input', refresh);
    details.addEventListener('change', refresh);
    rows.push(refresh);
  }
  form.querySelector('[name="template"]').parentElement.hidden = true;
  for (const [name, icon] of [
    ['title', '✏️'], ['criteria', '📋'], ['terms', 'ⓘ'], ['reward', '💵'],
    ['budget', '💰'], ['maxAwards', '🎯'], ['fund', '🏦'],
    ['startsAt', '🟢'], ['endsAt', '🏁'], ['claimDeadline', '⏳'],
  ]) {
    const control = form.elements.namedItem(name).parentElement;
    const label = control.firstChild.textContent.trim();
    const holder = document.createElement('div');
    control.replaceWith(holder);
    disclosure(holder, label, icon, [control]);
    sections.set(name, holder);
  }
  for (const [selector, label, icon] of [
    ['[data-promo-pinner]', 'Pinning requirements & gift', '📌'],
    ['[data-promo-album]', 'Album requirements', '🎵'],
    ['[data-promo-referral]', 'Referral requirements', '🤝'],
    ['[data-promo-curated]', 'Curated referrers', '👥'],
    ['[data-promo-sponsor-terms]', 'Sponsor requirements', '📣'],
    ['[data-promo-match-terms]', 'Match requirements · draft only', '🏦'],
  ]) {
    const section = form.querySelector(selector);
    const controls = [...section.children];
    disclosure(section, label, icon, controls);
    sections.set(selector, section);
  }
  for (const key of ['title', 'startsAt', 'endsAt', 'claimDeadline', '[data-promo-pinner]',
    '[data-promo-album]', '[data-promo-referral]', '[data-promo-curated]', '[data-promo-sponsor-terms]',
    '[data-promo-match-terms]', 'reward', 'budget', 'maxAwards', 'fund', 'criteria', 'terms']) {
    form.append(sections.get(key));
  }
  form.append(...form.querySelectorAll(':scope > button'));
  form.addEventListener('invalid', event => {
    for (let parent = event.target.parentElement; parent && parent !== form; parent = parent.parentElement) {
      if (parent.tagName === 'DETAILS') parent.open = true;
    }
  }, true);
  return () => rows.forEach(refresh => refresh());
}

export function mountAdminPromotions(root, calendarOptions = {}) {
  if (!root) return;
  let state;
  let busy = false;
  let generation = 0;
  let browseId = 0;
  let editId = '';
  let editingCampaign = null;
  let activeCampaignId = calendarOptions.campaignId || '';
  const focused = Boolean(calendarOptions.compact && calendarOptions.campaignId);
  let people;
  root.innerHTML = `${calendarOptions.calendarMode ? '' : '<summary>Invites &amp; Promotions</summary>'}
    <p>${termsNotice}</p>
    <p>Funding sources: 📌 Pin Reward Campaigns → <strong>${PINNER_CAMPAIGN_FUND}</strong> (ETH or USDC) · 🤝 Referral Campaigns → <strong>${REFERRALS_FUND}</strong> · other one-off offers → <strong>${PROMOTIONS_FUND}</strong>. Create and deposit in ⚸ Fund Allocations; nothing is moved here automatically.</p>
    <button type="button" data-promo-unlock>Refresh campaigns · no signature</button>
    <p role="status" data-promo-status></p><div data-promo-funding></div>
    <div class="promotion-fund-check" data-promo-pinner-fund hidden></div>
    <div data-promo-workspace hidden>
      <details ${calendarOptions.calendarMode && !calendarOptions.campaignId ? 'open' : ''}><summary>Create or edit a draft</summary>
        <form data-promo-form>
          <label>Offer template<select name="template">${PROMOTION_TEMPLATES.filter(t => !t.application && t.id !== 'first-project').map(t => `<option value="${t.id}">${escape(t.title)}</option>`).join('')}</select></label>
          ${field('title', 'Title')}
          <label>Qualification / required evidence<textarea name="criteria" maxlength="2000" required></textarea></label>
          <label>Terms, limits, rights, privacy, disputes / refunds<textarea name="terms" maxlength="2000" required></textarea></label>
          <label>Reward currency<select name="asset"><option value="usdc">Base USDC</option><option value="ommm" disabled>Shared Ommm v1 (requires configured deployment)</option><option value="eth" disabled>ETH (pinning campaign)</option></select></label>
          ${field('reward', 'Reward (Base USDC)', 'text', '10')}
          ${field('budget', 'Total campaign budget (Base USDC)', 'text', '50')}
          ${field('maxAwards', 'Maximum awards (one per participant)', 'number', '5')}
          ${field('fund', 'Dedicated promotional funding source', 'text', PROMOTIONS_FUND)}
          <div data-promo-custom-gifts>
            <p>Optional gifts use the same campaign currency. Their budget is additional to the reward budget and must be funded before publication.</p>
            <label>Extra gift per approved participant<input name="participationGift" inputmode="decimal" placeholder="Optional"></label>
            <label>Extra gift per approved participant when all award slots fill<input name="completionGift" inputmode="decimal" placeholder="Optional"></label>
          </div>
          <div data-promo-pinner>
            <p class="promotion-usd" data-promo-pinner-usd aria-live="polite"></p>
            ${field('qualifyingDays', 'Required qualifying days inside this timebox (1–365)', 'number', '30')}
            <p>Each full New York day after registration requires 20 independent checks and 90% availability. Days need not be consecutive. First finishers win; weekly pinning rewards are unchanged.</p>
            <label>🎖 Supporter gift from the admin wallet<select data-promo-supporter-pick><option value="">No NFT gift</option></select></label>
            <p class="promotion-usd" data-promo-supporter-status aria-live="polite"></p>
            <details class="promotion-manual-nft"><summary>Other ERC-1155 token (manual)</summary>
              <label>Base ERC-1155 NFT gift contract<input name="pinnerNftContract" placeholder="0x…"></label>
              <label>NFT token ID<input name="pinnerNftTokenId" placeholder="77"></label>
            </details>
            <p>Blank means no NFT promise. One token per winner stays in the admin wallet (not escrowed) and is sent through Payroll after approval.</p>
          </div>
          <div data-promo-album>${field('minOriginalTracks', 'Minimum original tracks', 'number', '3')}</div>
          <div data-promo-referral>
            ${field('requiredReferrals', 'Required qualified referrals (2–100)', 'number', '2')}
            <label>Referral activity window<select name="activityWindow">${PROMOTION_ACTIVITY_WINDOWS.map(w => `<option value="${w.id}">${escape(w.label)}</option>`).join('')}</select></label>
          </div>
          <div data-promo-curated>
            <label>Curated referrers (wallets or ENS, one per line)<textarea name="curatedReferrers" maxlength="4000" placeholder="jose.eth&#10;0x…"></textarea></label>
          </div>
          <div data-promo-sponsor-terms>${field('minPurchase', 'Minimum eligible DVert purchase (USDC)', 'text', '5')}</div>
          <div data-promo-match-terms>
            ${field('matchTargetFund', 'Chosen artist fund slug', 'text', 'dbusk-playback')}
            ${field('minContribution', 'Minimum first sponsor contribution (USDC)', 'text', '5')}
            <p>Draft only: matching fund delivery is not yet available.</p>
          </div>
          ${field('startsAt', 'Opens (New York time)', 'datetime-local')}
          ${field('endsAt', 'Closes (New York time)', 'datetime-local')}
          ${field('claimDeadline', 'Claim deadline (New York time)', 'datetime-local')}
          <button data-promo-save>Save draft only</button><button type="button" data-promo-new>New draft</button>
        </form>
      </details><div data-promo-campaigns></div><h3>Attribution review</h3><div data-promo-members></div>
      <p class="promotion-payroll-pointer" data-promo-claims><button type="button" data-open-campaign-payouts>💸 Claims &amp; payouts → Payroll</button></p>
    </div>`;
  const status = root.querySelector('[data-promo-status]');
  const form = root.querySelector('form');
  const input = name => form.elements.namedItem(name);
  async function managementWallet() {
    const w = await wallet(), version = generation, check = w.check;
    w.check = async () => {
      await check();
      if (!root.isConnected || version !== generation) throw new Error('Campaign panel or wallet changed; reopen and review before continuing');
    };
    return w;
  }
  if (focused) {
    root.querySelector('[data-promo-unlock]').hidden = true;
    root.querySelector('[data-promo-funding]').hidden = true;
    form.closest('details').hidden = true;
  }
  if (calendarOptions.customOnly) {
    input('template').parentElement.hidden = true;
    root.querySelector('[data-promo-campaigns]').hidden = true;
    const members = root.querySelector('[data-promo-members]');
    members.previousElementSibling.hidden = true;
    members.hidden = true;
    root.querySelector('[data-promo-claims]').hidden = true;
    const note = document.createElement('p');
    note.textContent = 'Save a draft here, then select its calendar bar to review and publish it.';
    form.after(note);
  }
  const refreshCompact = calendarOptions.compact ? compactPromotionForm(form) : () => {};
  if (calendarOptions.compact) {
    const notice = document.createElement('details');
    notice.className = 'promotion-blob-review';
    const info = document.createElement('summary');
    info.textContent = 'ⓘ Campaign information';
    const paragraphs = [...root.querySelectorAll(':scope > p')].filter(p => !p.hasAttribute('data-promo-status'));
    paragraphs[0].before(notice);
    notice.append(info, ...paragraphs);
    const refresh = root.querySelector('[data-promo-unlock]');
    refresh.classList.add('rc-pill');
    refresh.textContent = '↻';
    refresh.setAttribute('aria-label', 'Refresh campaigns without signing');
    status.classList.add('rc-status');
    const workspace = root.querySelector('[data-promo-workspace]');
    for (const selector of ['[data-promo-members]']) {
      const contents = root.querySelector(selector);
      const heading = contents.previousElementSibling;
      const details = document.createElement('details');
      details.className = 'promotion-blob-review';
      const summary = document.createElement('summary');
      summary.textContent = heading.textContent;
      heading.replaceWith(details);
      details.append(summary, contents);
    }
    workspace.querySelector('form').closest('details').classList.add('promotion-blob-form');
  }
  function templateFields() {
    const pinner = input('template').value === 'pinner';
    const custom = input('template').value === 'custom';
    input('asset').querySelector('[value="ommm"]').disabled = !state?.features?.ommm;
    input('asset').disabled = !custom;
    if (pinner) input('asset').value = 'eth';
    else if (!custom || input('asset').value === 'eth') input('asset').value = 'usdc';
    const referralAsset = input('template').value === 'musician-referral' && editingCampaign?.template === 'musician-referral'
      ? campaignAsset(editingCampaign) : null;
    const symbol = referralAsset ? `Base ${referralAsset.symbol}` : input('asset').value === 'ommm' ? 'Ommm' : 'Base USDC';
    input('budget').disabled = pinner;
    input('reward').parentElement.firstChild.textContent = pinner ? 'Fixed bonus per finisher (Base ETH)' : `Reward (Base ${referralAsset?.symbol || 'USDC'})`;
    input('budget').parentElement.firstChild.textContent = pinner ? 'Total bonus budget (ETH · bonus × awards)' : `Total campaign budget (Base ${referralAsset?.symbol || 'USDC'})`;
    const fixedFund = pinner ? PINNER_CAMPAIGN_FUND : input('template').value === 'musician-referral' ? REFERRALS_FUND : '';
    if (fixedFund) input('fund').value = fixedFund;
    else if ([PINNER_CAMPAIGN_FUND, REFERRALS_FUND].includes(input('fund').value)) input('fund').value = PROMOTIONS_FUND;
    input('fund').readOnly = !!fixedFund;
    input('fund').parentElement.firstChild.textContent = fixedFund ? 'Campaign fund (fixed for this template)' : 'Dedicated promotional funding source';
    if (!pinner && !referralAsset) {
      input('reward').parentElement.firstChild.textContent = `Reward (${symbol})`;
      input('budget').parentElement.firstChild.textContent = `Total campaign reward budget (${symbol})`;
    }
    for (const [selector, active] of [
      ['[data-promo-album]', input('template').value === 'album'],
      ['[data-promo-referral]', input('template').value === 'referral'],
      ['[data-promo-curated]', ['referral', 'musician-referral'].includes(input('template').value)],
      ['[data-promo-sponsor-terms]', input('template').value === 'sponsor'],
      ['[data-promo-match-terms]', input('template').value === 'sponsor-match'],
      ['[data-promo-pinner]', pinner],
      ['[data-promo-custom-gifts]', custom],
    ]) {
      const section = root.querySelector(selector);
      section.hidden = !active;
      section.querySelectorAll('input, select, textarea').forEach(el => { el.disabled = !active; });
    }
    root.querySelector('[data-promo-save]').textContent = pinner ? '💾 Save draft · then fund if short' : 'Save draft only';
    if (pinner && !supporters && window._wallet?.address) void loadSupporters();
    pinnerAmounts();
    void refreshPinnerFund();
    refreshCompact();
  }
  function formPinnerUnits() {
    const units = parseAssetAmount(input('reward').value, CAMPAIGN_ASSETS.eth);
    const awards = Number(input('maxAwards').value);
    if (!units || BigInt(units) <= 0n || !Number.isSafeInteger(awards) || awards < 1) return null;
    return { rewardUnits: units, budgetUnits: (BigInt(units) * BigInt(awards)).toString() };
  }
  function inlineUsd(name, units) {
    let note = input(name).parentElement.querySelector(`[data-inline-usd="${name}"]`);
    if (!note) {
      note = document.createElement('small');
      note.className = 'promotion-inline-usd';
      note.dataset.inlineUsd = name;
      note.setAttribute('aria-live', 'polite');
      input(name).after(note);
    }
    const usd = units ? ethWithUsd(units).match(/\(([^)]+)\)/)?.[1] : '';
    note.hidden = !units;
    note.textContent = units ? (usd ? `≈ ${usd}` : '≈ $… loading') : '';
  }
  function pinnerAmounts() {
    const hint = root.querySelector('[data-promo-pinner-usd]');
    const pinner = input('template').value === 'pinner';
    const units = pinner ? formPinnerUnits() : null;
    inlineUsd('reward', units?.rewardUnits);
    inlineUsd('budget', units?.budgetUnits);
    if (!pinner) { hint.textContent = ''; return; }
    if (units) input('budget').value = ethInput(units.budgetUnits);
    paintSupporterPick();
    hint.textContent = !units ? 'Enter the ETH bonus, e.g. 0.002 (up to six decimals).'
      : `Pin ${input('qualifyingDays').value || '…'} days → ${ethWithUsd(units.rewardUnits)} each · total ${ethWithUsd(units.budgetUnits)}${cachedEthUsd() ? ' · USD is a live estimate; the ETH amount is what is promised.' : ' · live USD estimate loading…'}`;
    if (!cachedEthUsd()) void loadEthUsd().then(rate => { if (rate && root.isConnected) pinnerAmounts(); });
    paintPinnerFund();
  }
  let pinnerFund = null, pinnerFundRead = 0;
  function pinnerContext() {
    const campaign = activeCampaignId ? state?.campaigns.find(c => c.id === activeCampaignId) : null;
    return campaign ? { pinner: campaign.template === 'pinner', campaign } : { pinner: input('template').value === 'pinner' };
  }
  function paintPinnerFund() {
    const holder = root.querySelector('[data-promo-pinner-fund]');
    const { pinner, campaign } = pinnerContext();
    holder.hidden = !pinner;
    if (!pinner) return;
    holder.replaceChildren();
    const line = document.createElement('p');
    const action = (label, title) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'rc-pill';
      button.textContent = label;
      button.title = title;
      button.addEventListener('click', () => {
        root.closest('dialog')?.close();
        prepareSettlementFund(PINNER_CAMPAIGN_FUND);
      });
      holder.append(line, button);
    };
    holder.append(line);
    if (!pinnerFund) { line.textContent = `🏦 Checking ${PINNER_CAMPAIGN_FUND} on Base…`; return; }
    if (pinnerFund.error) { line.textContent = `🏦 ${PINNER_CAMPAIGN_FUND} check unavailable (${pinnerFund.error}). Funding is checked again before publishing.`; return; }
    if (!pinnerFund.exists) {
      line.textContent = `🏦 ${PINNER_CAMPAIGN_FUND} does not exist yet. Create it once, then deposit ETH; every pin reward campaign draws from it.`;
      action('⚸ Create pinner campaign fund', 'Opens Fund Allocations to save metadata and create the allocation on Base');
      return;
    }
    if (!pinnerFund.active) {
      line.textContent = `🏦 ${PINNER_CAMPAIGN_FUND} is archived. Restore it before publishing.`;
      action('⚸ Restore fund', 'Opens Fund Allocations to restore this fund');
      return;
    }
    const others = (state?.campaigns || []).filter(c => c.fund === PINNER_CAMPAIGN_FUND && c.id !== campaign?.id &&
      ['published', 'paused', 'closed'].includes(c.status))
      .reduce((sum, c) => sum + BigInt(c.budgetUnits || 0) - BigInt(c.paidUnits || 0), 0n);
    const free = pinnerFund.balanceUnits > others ? pinnerFund.balanceUnits - others : 0n;
    const need = BigInt(campaign?.budgetUnits || formPinnerUnits()?.budgetUnits || 0);
    line.textContent = `🏦 ${PINNER_CAMPAIGN_FUND} · ${ethWithUsd(free)} free${others ? ` (after ${ethWithUsd(others)} reserved by other pinner campaigns)` : ''}` +
      (need > free ? ` · needs ${ethWithUsd(need - free)} more before publishing.` : need ? ' · covers this budget ✓' : '');
    if (need > free) action('⚸ Deposit ETH', 'Opens Fund Allocations with this fund selected');
  }
  async function refreshPinnerFund() {
    if (!pinnerContext().pinner) { paintPinnerFund(); return pinnerFund; }
    const read = ++pinnerFundRead;
    pinnerFund = null;
    paintPinnerFund();
    let next;
    try { next = await readCampaignFund(PINNER_CAMPAIGN_FUND, { routerAddress: state?.routerAddress || SETTLEMENT_ROUTER }); }
    catch (error) { next = { error: error.shortMessage || error.message || 'Base read failed' }; }
    if (read !== pinnerFundRead || !root.isConnected) return next;
    pinnerFund = next;
    paintPinnerFund();
    return next;
  }
  let supporters = null, supporterLoad = 0;
  const pick = () => root.querySelector('[data-promo-supporter-pick]');
  function paintSupporterPick() {
    const select = pick(), note = root.querySelector('[data-promo-supporter-status]');
    if (!select) return;
    const contract = input('pinnerNftContract').value.trim().toLowerCase();
    const tokenId = input('pinnerNftTokenId').value.trim();
    const chosen = contract && tokenId ? `${contract}:${tokenId}` : '';
    const options = [new Option('No NFT gift', '')];
    for (const token of supporters?.tokens || []) {
      options.push(new Option(`${token.name} · #${token.tokenId} · ${token.balance} in wallet`, `${token.contract}:${token.tokenId}`));
    }
    if (chosen && !options.some(option => option.value === chosen)) options.push(new Option(`Manual · #${tokenId} · ${contract.slice(0, 8)}…`, chosen));
    select.replaceChildren(...options);
    select.value = chosen;
    const token = supporters?.tokens?.find(item => `${item.contract}:${item.tokenId}` === chosen);
    const awards = Number(input('maxAwards').value) || 0;
    note.textContent = !supporters ? '🎖 Reading Supporter DNFTs in the admin wallet…'
      : supporters.error ? `🎖 Wallet inventory unavailable (${supporters.error}); use the manual fields.`
      : !supporters.tokens.length ? '🎖 No Supporter DNFTs found in the admin wallet; use the manual fields.'
      : token && BigInt(token.balance) < BigInt(awards) ? `⚠️ Only ${token.balance} in the wallet for ${awards} awards; top up before publishing.`
      : token ? `🎖 ${token.balance} held · one per finisher, sent from this wallet after approval.` : '';
  }
  async function loadSupporters(refresh = false) {
    const read = ++supporterLoad;
    supporters = null;
    paintSupporterPick();
    let next;
    try {
      const owner = window._wallet?.address;
      next = { tokens: await loadSupporterInventory({ owner, ethers: window.ethers, provider: getBaseReadProvider(), refresh }) };
    } catch (error) { next = { tokens: [], error: error.shortMessage || error.message || 'Base read failed' }; }
    if (read !== supporterLoad || !root.isConnected) return;
    supporters = next;
    paintSupporterPick();
    refreshCompact();
  }
  function applySupporterPick(value) {
    const [contract = '', tokenId = ''] = value.split(':');
    input('pinnerNftContract').value = contract;
    input('pinnerNftTokenId').value = tokenId;
  }
  // After a pinner draft saves, offer to create the fund or deposit the shortfall with a separate wallet confirmation.
  async function fundPinnerAfterSave(budgetUnits) {
    const fund = await refreshPinnerFund();
    if (!fund || fund.error) return `Draft saved. ${PINNER_CAMPAIGN_FUND} could not be read; check funding before publishing.`;
    if (!fund.exists || !fund.active) {
      if (confirm(`Draft saved.\n${PINNER_CAMPAIGN_FUND} ${fund.exists ? 'is archived' : 'does not exist yet'}. Open Fund Allocations to ${fund.exists ? 'restore' : 'create'} it now?`)) {
        root.closest('dialog')?.close();
        prepareSettlementFund(PINNER_CAMPAIGN_FUND);
      }
      return `Draft saved. ${fund.exists ? 'Restore' : 'Create'} ${PINNER_CAMPAIGN_FUND}, then deposit ETH before publishing.`;
    }
    const reserved = (state?.campaigns || []).filter(c => c.fund === PINNER_CAMPAIGN_FUND && ['published', 'paused', 'closed'].includes(c.status))
      .reduce((sum, c) => sum + BigInt(c.budgetUnits || 0) - BigInt(c.paidUnits || 0), 0n);
    const free = fund.balanceUnits > reserved ? fund.balanceUnits - reserved : 0n;
    const shortfall = BigInt(budgetUnits) > free ? BigInt(budgetUnits) - free : 0n;
    if (!shortfall) return 'Draft saved · the pinner campaign fund already covers this budget.';
    if (!confirm(`Draft saved.\nDeposit ${ethWithUsd(shortfall)} from your wallet into ${PINNER_CAMPAIGN_FUND} now?\nThis is earmarked and admin-recoverable, not escrow. It does not publish the campaign.`)) {
      return `Draft saved · ${PINNER_CAMPAIGN_FUND} still needs ${ethWithUsd(shortfall)} before publishing.`;
    }
    const w = await wallet();
    const router = new w.ethers.Contract(state?.routerAddress || SETTLEMENT_ROUTER, ['function fundNative(bytes32) payable'], w.signer);
    status.textContent = `🦊 Confirm the ${ethWithUsd(shortfall)} deposit in your wallet…`;
    const tx = await router.fundNative(w.ethers.id(PINNER_CAMPAIGN_FUND), { value: shortfall });
    status.textContent = '⏳ Depositing on Base…';
    if ((await tx.wait())?.status !== 1) throw new Error('ETH deposit did not confirm');
    await w.check();
    await refreshPinnerFund();
    document.dispatchEvent(new CustomEvent('settlement-fund-changed', { detail: { slug: PINNER_CAMPAIGN_FUND } }));
    return `Draft saved and ${ethWithUsd(shortfall)} deposited into ${PINNER_CAMPAIGN_FUND}. Review and publish when ready.`;
  }
  // Loads a campaign into the form; drafts keep their id so Save updates them instead of creating a copy.
  function editCampaign(campaign) {
    if (isMixedAssetReferral(campaign)) {
      void import('./referral-campaign-editor.mjs').then(({ openReferralCampaignEditor, referralTemplateFrom }) =>
        openReferralCampaignEditor(campaign.status === 'draft' ? { campaign } : { template: referralTemplateFrom(campaign) }));
      return;
    }
    editId = campaign.status === 'draft' ? campaign.id : '';
    editingCampaign = campaign;
    for (const name of ['title', 'criteria', 'terms', 'template', 'maxAwards', 'fund']) input(name).value = campaign[name];
    const asset = campaign.template === 'musician-referral' ? campaignAsset(campaign) : undefined;
    input('reward').value = money(campaign.rewardUnits, asset).replace(/ (?:ETH|USDC)$/, '');
    input('budget').value = money(campaign.budgetUnits, asset).replace(/ (?:ETH|USDC)$/, '');
    if (campaign.template === 'pinner') {
      input('reward').value = ethInput(campaign.rewardUnits);
      input('budget').value = ethInput(campaign.budgetUnits);
      input('qualifyingDays').value = campaign.qualifyingDays || 30;
      input('pinnerNftContract').value = campaign.supporterRewards?.[0]?.contract || '';
      input('pinnerNftTokenId').value = campaign.supporterRewards?.[0]?.tokenId || '';
    }
    if (campaign.minOriginalTracks) input('minOriginalTracks').value = campaign.minOriginalTracks;
    if (campaign.requiredReferrals) input('requiredReferrals').value = campaign.requiredReferrals;
    if (campaign.activityWindow) input('activityWindow').value = campaign.activityWindow;
    if (campaign.minPurchaseUnits) input('minPurchase').value = String(Number(campaign.minPurchaseUnits) / 1e6);
    if (campaign.matchTargetFund) input('matchTargetFund').value = campaign.matchTargetFund;
    if (campaign.minContributionUnits) input('minContribution').value = String(Number(campaign.minContributionUnits) / 1e6);
    input('curatedReferrers').value = (campaign.curatedReferrers || []).join('\n');
    templateFields();
    for (const name of ['startsAt', 'endsAt', 'claimDeadline']) input(name).value = utcToNewYorkInput(campaign[name]);
    refreshCompact();
    form.closest('details').open = true;
  }
  function template() {
    const t = PROMOTION_TEMPLATES.find(t => t.id === input('template').value);
    input('title').value = t.title;
    input('criteria').value = t.criteria;
    input('terms').value = 'One award per participant. No self-referrals or reward stacking. Admin reviews identity, rights, evidence and disputes before approval. No guaranteed payout. Only wallet-signed song votes recorded through this promotion qualify as activity. No positive-vote requirement. All promotion records, evidence, referral links and review notes are public on IPFS; copies may persist permanently. Do not submit secrets or personal information about others.';
    if (t.id === MUSICIAN_REFERRAL_PILOT.template) {
      input('reward').value = '25';
      input('budget').value = '150';
      input('maxAwards').value = '6';
      input('terms').value = MUSICIAN_REFERRAL_TERMS;
    }
    if (t.id === 'pinner') {
      input('reward').value = '0.002'; input('budget').value = '0.01'; input('maxAwards').value = '5';
      input('terms').value = 'Fixed campaign terms are generated from the selected timebox, required days, fixed ETH bonus, award cap and optional NFT. Bonuses are separate from weekly USDC rewards.';
    }
    if (t.id === 'custom') {
      for (const name of ['title', 'criteria', 'terms', 'reward', 'budget']) input(name).value = '';
    }
    templateFields();
  }
  function reset() {
    editId = '';
    editingCampaign = null;
    form.reset();
    if (calendarOptions.calendarMode) input('template').value = calendarOptions.template || MUSICIAN_REFERRAL_PILOT.template;
    template();
    const start = Date.parse(calendarOptions.startsAt || new Date().toISOString());
    input('startsAt').value = utcToNewYorkInput(new Date(start).toISOString());
    input('endsAt').value = utcToNewYorkInput(new Date(start + (input('template').value === 'pinner' ? 31 : 7) * 86400000).toISOString());
    input('claimDeadline').value = utcToNewYorkInput(new Date(start + (input('template').value === 'pinner' ? 38 : 14) * 86400000).toISOString());
    if (calendarOptions.startsAt) input('startsAt').value = utcToNewYorkInput(calendarOptions.startsAt);
    if (calendarOptions.endsAt) input('endsAt').value = utcToNewYorkInput(calendarOptions.endsAt);
    if (calendarOptions.endsAt) input('claimDeadline').value = utcToNewYorkInput(calendarOptions.endsAt);
    const source = calendarOptions.sourceCampaign;
    if (source) {
      for (const name of ['title', 'criteria', 'terms', 'template', 'maxAwards', 'fund', 'asset',
        'minOriginalTracks', 'requiredReferrals', 'activityWindow', 'matchTargetFund']) {
        if (source[name] !== undefined) input(name).value = source[name];
      }
      if (source.template !== 'pinner') {
        const symbol = campaignAsset(source).symbol;
        input('reward').value = money(source.rewardUnits, campaignAsset(source)).replace(` ${symbol}`, '');
        input('budget').value = money(source.budgetUnits, campaignAsset(source)).replace(` ${symbol}`, '');
        for (const [name, trigger] of [['participationGift', 'participation'], ['completionGift', 'completion']]) {
          const gift = source.gifts?.find(g => g.trigger === trigger);
          input(name).value = gift ? money(gift.amountUnits, campaignAsset(source)).replace(` ${symbol}`, '') : '';
        }
      }
      if (source.template === 'pinner') {
        input('reward').value = ethInput(source.rewardUnits);
        input('budget').value = ethInput(source.budgetUnits);
        input('qualifyingDays').value = source.qualifyingDays || 30;
        input('pinnerNftContract').value = source.supporterRewards?.[0]?.contract || '';
        input('pinnerNftTokenId').value = source.supporterRewards?.[0]?.tokenId || '';
      }
      if (source.minPurchaseUnits) input('minPurchase').value = String(Number(source.minPurchaseUnits) / 1e6);
      if (source.minContributionUnits) input('minContribution').value = String(Number(source.minContributionUnits) / 1e6);
      input('curatedReferrers').value = (source.curatedReferrers || []).join('\n');
      const start = Date.parse(calendarOptions.startsAt || source.startsAt);
      input('startsAt').value = utcToNewYorkInput(new Date(start).toISOString());
      input('endsAt').value = utcToNewYorkInput(new Date(start + Date.parse(source.endsAt) - Date.parse(source.startsAt)).toISOString());
      input('claimDeadline').value = utcToNewYorkInput(new Date(start + Date.parse(source.claimDeadline) - Date.parse(source.startsAt)).toISOString());
      templateFields();
    }
    refreshCompact();
  }
  function render() {
    templateFields();
    root.querySelector('[data-promo-workspace]').hidden = false;
    root.querySelector('[data-promo-funding]').textContent = state.storageError ||
      (state.funds?.length
        ? `${state.funds.map(f => `${f.slug}: ${f.error || money(f.balanceUnits, campaignAsset(f))}`).join(' · ')}. ETH funding is checked at publication. Campaign reservations are service accounting, not on-chain escrow.`
        : calendarOptions.compact ? '🏦 Balance unavailable · checked before publishing. Not escrow.'
          : 'Fund balances are unavailable in the public view. Funding is checked when publishing; campaign reservations are not on-chain escrow.');
    const eligibleCampaigns = state.campaigns.filter(c => !c.application);
    const campaigns = activeCampaignId
      ? eligibleCampaigns.filter(c => c.id === activeCampaignId)
      : calendarOptions.compact ? []
      : eligibleCampaigns;
    const heading = root.closest('dialog')?.querySelector('[data-promo-heading]');
    if (heading && activeCampaignId && campaigns[0]) heading.textContent = campaigns[0].title;
    if (focused) form.closest('details').hidden = campaigns[0]?.status !== 'draft';
    root.querySelector('[data-promo-campaigns]').innerHTML = campaigns.map(c => `<article class="promotion-card" data-campaign="${c.id}">
      ${calendarOptions.compact ? `<details><summary>📋 ${escape(c.status)} · ${c.remainingAwards ?? 0} awards open · ${campaignMoneyText(c, 'budgetUnits', money)} budget</summary>` : ''}
      ${campaignCard(c)}<p>Budget: ${campaignMoneyText(c, 'budgetUnits', money)} · remaining: ${campaignMoneyText(c, 'remainingUnits', money)} · committed: ${campaignMoneyText(c, 'committedUnits', money)}</p>
      <p>Approved: ${campaignMoneyText(c, 'approvedUnits', money)} · payment pending: ${campaignMoneyText(c, 'paymentPendingUnits', money)} · paid: ${campaignMoneyText(c, 'paidUnits', money)} · ${c.applications} claims (${c.awaitingReview} awaiting review)</p>
      ${calendarOptions.compact ? '</details>' : ''}
      ${focused ? `<hr><section class="promotion-section" aria-label="Campaign name">
        <button type="button" data-promo-rename-toggle aria-expanded="false">✏ Edit name</button>
        <div data-promo-rename-fields hidden>
          <label>Campaign name<input data-promo-name maxlength="100" value="${escape(c.title)}"></label>
          <button type="button" data-promo-rename>Save name</button>
        </div></section><hr>` : ''}
      ${calendarOptions.compact && c.template === 'sponsor-match' ? '<p>Draft only · fund-to-fund delivery is not available.</p>' : ''}
      <button type="button" data-promo-edit>${c.status === 'draft' ? 'Edit draft' : 'Duplicate as draft'}</button>
      <button type="button" data-promo-share>Copy offer link</button>
      ${({ draft: ['published', 'archived'], published: ['paused', 'closed'], paused: ['published', 'closed'], closed: ['archived'], archived: [] }[c.status])
        .filter(s => !(calendarOptions.compact && c.template === 'sponsor-match' && s === 'published'))
        .map(s => `<button type="button" data-promo-state="${s}">${{ published: 'Publish offer', paused: 'Pause offer', closed: 'Close offer', archived: c.status === 'draft' ? '🗑 Discard draft' : 'Archive' }[s]}</button>`).join('')}
      ${c.announcement?.status === 'sent' ? `<p>Discord poster sent: <a href="${escape(c.announcement.messageUrl)}" target="_blank" rel="noopener">view message</a></p>` : ''}
      ${c.announcement?.status === 'pending' ? '<p>Discord delivery is uncertain; do not send again.</p><button type="button" data-promo-reconcile-discord>Reconcile Discord delivery</button>' : ''}
      ${c.template === 'musician-referral' ? `<hr><section class="promotion-section" aria-label="Add referrer">
        <h4>Add referrer</h4>
        ${sectionInfo('About adding referrers', 'Adding a referrer checks Supporter escrow first. Any missing copies require your confirmation and a wallet transfer before the curation signature. Existing reward amounts and conversion slots stay fixed. Names are public display labels, not wallet authority.')}
        <label>Referrer name, wallet or ENS<input data-promo-curated-ref list="promotion-people-${escape(c.id)}" maxlength="255" placeholder="Bobdub, name.eth or 0x…"></label>
        <datalist id="promotion-people-${escape(c.id)}" data-promo-people></datalist>
        <label>Display name (optional)<input data-promo-curated-name maxlength="40" placeholder="A regular name"></label>
        <label>Reason<input data-promo-curated-reason maxlength="2000"></label>
        <button type="button" data-promo-curate>Record curated referrer</button>
      </section><hr><section class="promotion-section" aria-label="Expand or extend campaign">
        <h4>Expand or extend campaign</h4>
        ${sectionInfo('About campaign expansion', 'Increase the total number of conversion slots at the published per-person rates. The review shows required ETH, USDC and existing Supporter gifts before wallet approval. Existing earned gifts and settlement obligations remain owed. New converting referrers earn the existing completion gift when the enlarged campaign fills. No new gift rules or automatic token swaps.')}
        ${isMixedAssetReferral(c) ? `<label>Total conversion slots<input data-promo-slots type="number" min="${c.maxAwards}" max="100" step="1" value="${c.maxAwards}"></label>`
          : '<label>Top-up (USDC, optional)<input data-promo-topup type="number" min="0.000001" step="0.000001"></label>'}
        <label>Extend end (New York, optional)<input name="amendedEnd" type="datetime-local"></label>
        <label>Extend claim date (New York, optional)<input name="amendedClaim" type="datetime-local"></label>
        <label>Reason for expansion or extension<input data-promo-amend-reason maxlength="2000"></label>
        <button type="button" data-promo-amend>${isMixedAssetReferral(c) ? 'Review funding & expand' : 'Record explicit amendment'}</button>
      </section>
      ${isMixedAssetReferral(c) ? `<hr><section class="promotion-section" aria-label="Add to the pot">
        <h4>Add to the pot</h4>
        ${sectionInfo('About campaign gifts and funding', 'ETH, USDC and approved Base ERC-20 deposits go to this campaign’s shared, admin-recoverable fund. Only the currencies already promised count toward its rewards; another ERC-20 is reserve inventory, not a new participant reward. Supporter copies go to this campaign’s NFT escrow under the existing gift rule. Depositing alone does not add conversion slots; use Expand above. Every transfer requires wallet approval.')}
        <label>Gift or funding asset<select data-promo-pot-asset>
          <option value="eth">ETH</option><option value="usdc">USDC</option><option value="erc20">Other approved ERC-20 (reserve only)</option>
          ${(promotionSupporterRewards(c) || []).map(token => `<option value="${escape(supporterRewardKey(token))}">Supporter #${escape(token.tokenId)}${token.name ? ` · ${escape(token.name)}` : ''}</option>`).join('')}
        </select></label>
        <label data-promo-token-field hidden>Base ERC-20 contract<input data-promo-pot-token placeholder="0x…"></label>
        <label>Amount / copies<input data-promo-pot-amount inputmode="decimal" placeholder="Amount to add"></label>
        <button type="button" data-promo-add-pot>Review & add to pot</button>
        <p data-promo-pot-receipt></p>
      </section>` : ''}` : ''}
      <hr>
      ${c.status === 'published' && !c.announcement ? `<details ${state.announcementPreview?.campaignId === c.id ? 'open' : ''}><summary>Prepare a Discord poster</summary>
        <p>One poster, one brief supporting sentence and the offer link. No mentions. Preview and confirm before sending.</p>
        <label>HTTPS poster image URL<input data-promo-poster type="url" maxlength="2048"></label>
        <label>One brief supporting sentence<input data-promo-sentence maxlength="180"></label>
        <button type="button" data-promo-preview-discord>Preview Discord poster</button>
        ${state.announcementPreview?.campaignId === c.id ? `<figure data-promo-discord-preview>
          <img src="${escape(state.announcementPreview.posterUrl)}" alt="Poster preview">
          <figcaption>${escape(state.announcementPreview.sentence)}<br>${escape(state.announcementPreview.link)}</figcaption>
          <button type="button" data-promo-send-discord>Confirm — send poster to Discord</button>
        </figure>` : ''}
      </details>` : ''}</article>`).join('') || (calendarOptions.compact
        ? (activeCampaignId ? '<p>Campaign unavailable. Refresh and try again.</p>' : '')
        : '<p>No offers yet. Templates above save as drafts.</p>');
    root.querySelector('[data-promo-members]').innerHTML = state.members
      .filter(m => calendarOptions.compact ? m.campaignId === activeCampaignId : !activeCampaignId || m.campaignId === activeCampaignId).map(m => `<article class="promotion-card" data-member="${escape(m.wallet)}" data-member-campaign="${escape(m.campaignId)}">
      <p>${escape(state.campaigns.find(c => c.id === m.campaignId)?.title || m.campaignId)} · ${escape(m.wallet)}</p>
      <p>Current referrer: ${escape(m.referrer || 'none')} · joined ${escape(m.joinedAt)}</p>
      ${m.attributionHistory.map(h => `<p>${escape(h.at)} · ${escape(h.reviewer)}: ${escape(h.from || 'none')} → ${escape(h.to || 'none')} · ${escape(h.reason)}</p>`).join('')}
      <label>Correct referrer wallet (blank for none)<input data-promo-correct-ref value="${escape(m.referrer)}"></label>
      <label>Reason for correction<input data-promo-correct-reason maxlength="2000"></label>
      <button type="button" data-promo-correct>Record attribution correction</button>
    </article>`).join('') || '<p>No registrations.</p>';
    if (people) root.querySelectorAll('[data-promo-people]').forEach(list =>
      list.replaceChildren(...people.map(person => new Option(person.name, person.name))));
  }
  async function command(c) {
    browseId++;
    const result = await signed({ ...c, revision: state?.revision });
    state = result;
    render();
    return result;
  }
  async function guard(fn) {
    if (busy) return;
    busy = true;
    const version = generation;
    status.textContent = 'Working…';
    status.dataset.tone = '';
    try {
      if (!isAdminWallet()) throw new Error('Connect the admin wallet');
      const message = await fn();
      if (version === generation) status.textContent = typeof message === 'string' ? message
        : calendarOptions.customOnly ? 'Ready to create a custom draft.' : 'Updated; review the delivery and payment status below.';
    } catch (error) {
      if (version === generation) { status.textContent = error.message; status.dataset.tone = 'error'; }
    } finally { busy = false; }
  }
  async function openNewReferral() {
    const startsAt = promotionInputToUtc(input('startsAt').value);
    const { openReferralCampaignEditor } = await import('./referral-campaign-editor.mjs');
    root.closest('dialog')?.close();
    openReferralCampaignEditor({ startsAt });
  }
  form.addEventListener('change', event => {
    if (event.target.name !== 'template') return;
    if (!editingCampaign && input('template').value === 'musician-referral') void guard(openNewReferral);
    else template();
  });
  form.addEventListener('input', event => {
    if (event.target.matches?.('[data-promo-supporter-pick]')) applySupporterPick(event.target.value);
    if (input('template').value === 'pinner') {
      pinnerAmounts();
      refreshCompact();
    }
  });
  root.addEventListener('input', event => {
    if (event.target.matches('[data-promo-poster], [data-promo-sentence]') && state?.announcementPreview) {
      delete state.announcementPreview;
      root.querySelector('[data-promo-discord-preview]')?.remove();
    }
  });
  root.addEventListener('focusin', event => {
    if (!event.target.matches('[data-promo-curated-ref]') || people) return;
    void campaignManagement().then(module => module.loadCampaignPeople()).then(result => {
      people = result;
      root.querySelectorAll('[data-promo-people]').forEach(list => list.replaceChildren(...people.map(person => new Option(person.name, person.name))));
    }).catch(error => { status.textContent = error.message; status.dataset.tone = 'error'; });
  });
  root.addEventListener('change', event => {
    if (event.target.matches('[data-promo-pot-asset]')) {
      event.target.closest('[data-campaign]').querySelector('[data-promo-token-field]').hidden = event.target.value !== 'erc20';
    }
  });
  input('asset').addEventListener('change', templateFields);
  form.addEventListener('submit', event => {
    event.preventDefault();
    void guard(async () => {
      if (!editingCampaign && input('template').value === 'musician-referral') return openNewReferral();
      let pinner = {};
      if (input('template').value === 'pinner') {
        if (state?.features?.pinnerCampaign !== PINNER_CAMPAIGN_VERSION) throw new Error('The campaign worker needs the fixed-ETH pinning upgrade before saving or publishing this offer');
        const units = formPinnerUnits();
        if (!units) throw new Error('Enter a positive ETH bonus with up to six decimals');
        const maxAwards = Number(input('maxAwards').value);
        if (Number(input('qualifyingDays').value) > pinnerCampaignFullDays(
          promotionInputToUtc(input('startsAt').value), promotionInputToUtc(input('endsAt').value))) {
          throw new Error('The required qualifying days do not fit inside this timebox; adjust the days or dates');
        }
        const contract = input('pinnerNftContract').value.trim();
        const tokenId = input('pinnerNftTokenId').value.trim();
        if (!!contract !== !!tokenId) throw new Error('Configure both the NFT contract and token ID, or leave both blank');
        pinner = { asset: 'eth', qualificationVersion: PINNER_CAMPAIGN_VERSION, fund: PINNER_CAMPAIGN_FUND,
          qualifyingDays: Number(input('qualifyingDays').value),
          supporterRewards: contract ? [{ chainId: 8453, contract, tokenId, quantity: 1 }] : [],
          ...pinnerEthAmounts(units.rewardUnits, maxAwards) };
      }
      const custom = input('template').value === 'custom';
      const asset = custom && input('asset').value === 'ommm'
        ? campaignAsset({ asset: 'ommm', ommm: state?.features?.ommm }) : campaignAsset();
      const referralSource = input('template').value === 'musician-referral' && editingCampaign?.template === 'musician-referral'
        ? editingCampaign : null;
      const amount = (name, original) => {
        if (input('template').value === 'pinner') return '0';
        if (!referralSource || campaignAsset(referralSource).id !== 'eth') return promotionUnits(input(name).value, asset);
        const text = input(name).value.trim();
        if (text === promotionMoney(original, campaignAsset(referralSource)).replace(/ ETH$/, '')) return String(original);
        const value = parseAssetAmount(text, campaignAsset(referralSource));
        if (!value || BigInt(value) <= 0n) throw new Error('Enter a positive ETH amount with up to six decimals');
        return value;
      };
      const preservedReferral = referralSource
        ? Object.fromEntries(['asset', 'legAmounts', 'requiredVotes', 'gifts', 'curatedReferrerNames',
          'settlementVersion', 'supporterRewards', 'fundMatchQuote']
          .filter(key => referralSource[key] !== undefined).map(key => [key, referralSource[key]]))
        : {};
      const campaign = { template: input('template').value, title: input('title').value,
        criteria: input('criteria').value, terms: input('terms').value,
        rewardUnits: amount('reward', referralSource?.rewardUnits), budgetUnits: amount('budget', referralSource?.budgetUnits),
        ...(custom ? { asset: asset.id, ...(asset.id === 'ommm' ? { ommm: state.features.ommm } : {}),
          gifts: [['participationGift', 'participation'], ['completionGift', 'completion']]
            .filter(([name]) => input(name).value.trim()).map(([name, trigger]) =>
              ({ trigger, amountUnits: promotionUnits(input(name).value, asset), supporter: false })) } : {}),
        maxAwards: Number(input('maxAwards').value), fund: input('fund').value.trim(),
        curatedReferrers: await (async () => {
          if (!['referral', 'musician-referral'].includes(input('template').value)) return [];
          const values = String(input('curatedReferrers').value || '').split(/[\n,]/)
            .map(value => value.trim()).filter(Boolean);
          if (!values.length) return [];
          const provider = (await wallet()).provider;
          return Promise.all(values.map(value => resolvedWallet(value, provider)));
        })(),
        ...(input('template').value === 'album' ? { minOriginalTracks: Number(input('minOriginalTracks').value) } : {}),
        ...(input('template').value === 'referral' ? { requiredReferrals: Number(input('requiredReferrals').value),
          activityWindow: input('activityWindow').value } : {}),
        ...(input('template').value === 'sponsor' ? { minPurchaseUnits: promotionUnits(input('minPurchase').value) } : {}),
        ...(input('template').value === 'sponsor-match' ? { matchTargetFund: input('matchTargetFund').value.trim(),
          minContributionUnits: promotionUnits(input('minContribution').value) } : {}),
        ...Object.fromEntries(['startsAt', 'endsAt', 'claimDeadline'].map(k => [k, promotionInputToUtc(input(k).value)])),
        ...preservedReferral, ...pinner };
      const existingIds = new Set(state.campaigns.map(item => item.id));
      const savedId = editId;
      const result = await command({ action: 'save', campaignId: savedId || undefined, campaign });
      if (calendarOptions.compact) {
        const created = result.campaigns.filter(item => !existingIds.has(item.id));
        activeCampaignId = savedId || (created.length === 1 ? created[0].id : '');
        if (!activeCampaignId) throw new Error('Draft was saved, but its identity could not be confirmed. Refresh the calendar before trying again.');
        form.closest('details').open = false;
        render();
      }
      const funded = pinner.budgetUnits ? await fundPinnerAfterSave(pinner.budgetUnits) : '';
      const savedDraft = calendarOptions.compact && state.campaigns.find(c => c.id === activeCampaignId);
      if (savedDraft?.status === 'draft') editCampaign(savedDraft);
      else reset();
      if (calendarOptions.customOnly) return 'Draft saved. Select its calendar bar to review and publish it.';
      if (funded) return funded;
    });
  });
  root.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target || target.type === 'submit') return;
    if (target.matches('[data-promo-info]')) {
      const help = target.nextElementSibling;
      help.hidden = !help.hidden;
      target.setAttribute('aria-expanded', String(!help.hidden));
      return;
    }
    if (target.matches('[data-promo-rename-toggle]')) {
      const fields = target.nextElementSibling;
      fields.hidden = !fields.hidden;
      target.setAttribute('aria-expanded', String(!fields.hidden));
      if (!fields.hidden) fields.querySelector('input').focus();
      return;
    }
    if (target.matches('[data-open-campaign-payouts]')) return openCampaignPayouts(target);
    if (target.matches('[data-promo-unlock]')) {
      const version = generation;
      const read = ++browseId;
      if (busy) return;
      status.textContent = 'Loading campaigns…';
      request().then(result => {
        if (version !== generation || read !== browseId || !root.isConnected) return;
        state = result; render(); status.textContent = 'Campaigns loaded · no signature.';
      }).catch(error => { if (version === generation && read === browseId) status.textContent = error.message; });
      return;
    }
    void guard(async () => {
      if (target.matches('[data-promo-new]')) return reset();
      const campaign = state?.campaigns.find(c => c.id === target.closest('[data-campaign]')?.dataset.campaign);
      if (campaign) {
        if (target.matches('[data-promo-rename]')) {
          if (state.features?.campaignManagement !== 'campaign-management-v1') throw new Error('Campaign management backend update is required');
          const title = target.closest('[data-campaign]').querySelector('[data-promo-name]').value.trim();
          if (!title || title.length > 100) throw new Error('Enter a campaign name of 1–100 characters');
          await command({ action: 'rename-campaign', campaignId: campaign.id, title });
          return 'Campaign name updated. Rewards and campaign identity are unchanged.';
        }
        if (target.matches('[data-promo-curate]')) {
          const card = target.closest('[data-campaign]');
          const w = await managementWallet();
          const entered = card.querySelector('[data-promo-curated-ref]').value.trim();
          let name = card.querySelector('[data-promo-curated-name]').value.trim();
          let referrer;
          if (/^0x[0-9a-f]{40}$/i.test(entered) || entered.includes('.')) referrer = (await resolvedWallet(entered, w.provider)).toLowerCase();
          else {
            const module = await campaignManagement();
            const person = module.campaignPerson(entered, people || await module.loadCampaignPeople(), state);
            referrer = person.wallet; name ||= person.name;
          }
          if (name.length > 40) throw new Error('Display names are 40 characters max');
          if (name && state.features?.campaignManagement !== 'campaign-management-v1') throw new Error('Named referrers require the campaign management backend update');
          const reason = card.querySelector('[data-promo-curated-reason]').value.trim();
          if (!reason) throw new Error('Enter a public reason for adding this referrer');
          if (/^0x0{40}$/i.test(referrer)) throw new Error('Enter a nonzero referrer wallet');
          state = await request();
          const current = state.campaigns.find(c => c.id === campaign.id);
          if (!current || !['draft', 'published', 'paused'].includes(current.status) || Date.now() > Date.parse(current.endsAt)) {
            throw new Error('Referrers can only be added before the campaign ends, while draft, published or paused');
          }
          if (current.curatedReferrers?.includes(referrer)) throw new Error('Referrer is already curated');
          let deposited = 0;
          try {
            if (isMixedAssetReferral(current) && current.status !== 'draft') {
              const rewards = promotionSupporterRewards(current);
              if (!rewards) throw new Error('Campaign Supporter terms are unavailable');
              if (rewards.length && !nftEscrowReady(state.features)) throw new Error('Campaign NFT escrow is unavailable');
              const lots = await Promise.all(rewards.map(async token => {
                const needed = BigInt(referralSupporterOutstanding({ ...current, curatedReferrers: [...current.curatedReferrers, referrer] }, token));
                const lot = await readEscrowLot({ ethers: w.ethers, provider: w.provider, id: current.id, token });
                if (!lot.accepted || lot.depositor.toLowerCase() !== w.address.toLowerCase() ||
                    lot.claimDeadline < Date.parse(current.claimDeadline)) {
                  throw new Error(`Supporter #${token.tokenId} escrow owner, token or deadline does not match the campaign`);
                }
                return { token, quantity: needed > lot.held ? needed - lot.held : 0n };
              }));
              const missing = lots.filter(lot => lot.quantity > 0n);
              if (missing.length) {
                const copies = missing.map(({ token, quantity }) => `${quantity} × Supporter #${token.tokenId} (${token.contract})`).join('\n');
                if (!confirm(`Add ${referrer} to "${current.title}"?\nFirst transfer these missing gifts into its Base escrow:\n${copies}\nClaim deadline: ${date(current.claimDeadline)}.\nThen sign the referrer addition. No ETH/USDC budget, slots or dates change.\nConfirmed deposits remain if a later step is cancelled. Retrying checks escrow and transfers only any remaining shortfall.`)) {
                  throw new Error('Referrer addition cancelled; no NFT transfer or curation was requested');
                }
                for (const { token, quantity } of missing) {
                  await depositEscrowLot({ w, id: current.id, token, quantity, claimDeadline: current.claimDeadline,
                    onStep: message => { if (root.isConnected) status.textContent = message; } });
                  deposited++;
                }
              }
            }
            state = await request();
            await w.check();
            await command({ action: 'curate-referrer', campaignId: current.id, referrer, ...(name ? { name } : {}), reason });
            return 'Referrer added. Existing reward amounts, conversion slots and dates are unchanged.';
          } catch (error) {
            if (deposited) throw new Error(`Supporter escrow deposit confirmed, but the referrer addition was not confirmed: ${error.message}. Retry to recheck escrow without depositing the same copies again.`);
            throw error;
          }
        }
        if (target.matches('[data-promo-amend]')) {
          const card = target.closest('[data-campaign]');
          const topup = card.querySelector('[data-promo-topup]')?.value;
          const ending = card.querySelector('[name="amendedEnd"]').value;
          const deadline = card.querySelector('[name="amendedClaim"]').value;
          if (isMixedAssetReferral(campaign)) {
            const maxAwards = Number(card.querySelector('[data-promo-slots]').value);
            const reason = card.querySelector('[data-promo-amend-reason]').value.trim();
            if (!reason) throw new Error('Enter a public reason for expanding or extending this campaign');
            state = await request();
            const current = state.campaigns.find(item => item.id === campaign.id);
            if (!current) throw new Error('Campaign is unavailable');
            const proposed = expandedReferralCampaign(current, { maxAwards,
              endsAt: ending ? promotionInputToUtc(ending) : current.endsAt,
              claimDeadline: deadline ? promotionInputToUtc(deadline) : current.claimDeadline });
            if (proposed.maxAwards === current.maxAwards && Date.parse(proposed.endsAt) === Date.parse(current.endsAt) &&
                Date.parse(proposed.claimDeadline) === Date.parse(current.claimDeadline)) return 'Campaign already has these slots and dates. Nothing was transferred or changed.';
            if (Date.parse(proposed.endsAt) <= Date.now()) throw new Error('Extend the campaign end into the future before adding slots');
            const w = await managementWallet(), module = await campaignManagement();
            const plan = await module.readCampaignExpansion({ w, state, campaign: current, proposed });
            if (!confirm(module.campaignExpansionSummary(current, proposed, plan))) return 'Expansion cancelled; no transactions or amendment requested.';
            try {
              await module.fundCampaignExpansion({ w, state, campaign: current, proposed, approvedPlan: plan,
                onStep: message => { status.textContent = message; } });
              await command({ action: 'amend', campaignId: current.id, maxAwards: proposed.maxAwards,
                endsAt: proposed.endsAt, claimDeadline: proposed.claimDeadline, reason });
              return 'Campaign expanded. Existing reward rates, earned gifts and payment records are preserved.';
            } catch (error) {
              throw new Error(`Expansion not confirmed: ${error.message}. Any confirmed funding or NFT deadline extension remains. Retry rechecks coverage before requesting more.`);
            }
          }
          return command({ action: 'amend', campaignId: campaign.id,
            budgetIncreaseUnits: topup ? promotionUnits(topup) : '0',
            endsAt: ending ? promotionInputToUtc(ending) : campaign.endsAt,
            claimDeadline: deadline ? promotionInputToUtc(deadline) : campaign.claimDeadline,
            reason: card.querySelector('[data-promo-amend-reason]').value });
        }
        if (target.matches('[data-promo-add-pot]')) {
          const card = target.closest('[data-campaign]');
          const selected = card.querySelector('[data-promo-pot-asset]').value;
          const amount = card.querySelector('[data-promo-pot-amount]').value.trim();
          const tokenAddress = card.querySelector('[data-promo-pot-token]').value.trim();
          const w = await managementWallet(), module = await campaignManagement();
          const fresh = await request();
          const current = fresh.campaigns.find(item => item.id === campaign.id);
          if (!current || !['draft', 'published', 'paused'].includes(current.status) || Date.now() >= Date.parse(current.claimDeadline)) {
            throw new Error('This campaign is not accepting additional gifts');
          }
          const nft = (promotionSupporterRewards(current) || []).find(token => supporterRewardKey(token) === selected);
          const asset = selected === 'erc20' ? await module.readCampaignToken(w, tokenAddress) : CAMPAIGN_ASSETS[selected];
          if (nft && !/^[1-9]\d{0,3}$/.test(amount)) throw new Error('Enter a whole number of Supporter copies');
          if (!nft && (!asset || !amount)) throw new Error('Choose an asset and enter an amount');
          if (!confirm(`Add ${amount} ${nft ? `copies of Supporter #${nft.tokenId} (${nft.contract})` : `${asset.symbol} (${asset.address})`}?\n` +
              (nft ? `Destination: "${current.title}" NFT escrow through ${date(current.claimDeadline)}.` :
                `Destination: ${current.fund}, the shared admin-recoverable fund. This deposit does not change campaign rewards or slots.${selected === 'erc20' ? ' This token is reserve inventory only; it is not added to participant rewards.' : ''}`))) {
            return 'Gift deposit cancelled; no transfer requested.';
          }
          const onStep = message => { status.textContent = message; };
          const result = nft ? { txHash: await module.addCampaignSupporters({ w, campaign: current, token: nft, quantity: amount, onStep }) }
            : selected === 'erc20' ? await module.depositCampaignToken({ w, campaign: current, asset, amount, onStep })
            : await module.depositCampaignMoney({ w, campaign: current, asset: selected, amount, onStep });
          const receipt = document.createElement('a');
          receipt.href = `https://basescan.org/tx/${result.txHash}`; receipt.target = '_blank'; receipt.rel = 'noopener';
          receipt.textContent = result.stage === 'approval' ? 'Token approval receipt · deposit still needed' : 'Confirmed deposit receipt';
          card.querySelector('[data-promo-pot-receipt]').replaceChildren(receipt);
          if (result.stage !== 'approval') card.querySelector('[data-promo-pot-amount]').value = '';
          return result.stage === 'approval' ? 'Approval checked. Review and add again to deposit.' : 'Gift funding confirmed. Existing rewards and slots are unchanged.';
        }
        if (target.matches('[data-promo-preview-discord]')) {
          const card = target.closest('[data-campaign]');
          return command({ action: 'preview-discord', campaignId: campaign.id,
            posterUrl: card.querySelector('[data-promo-poster]').value.trim(),
            sentence: card.querySelector('[data-promo-sentence]').value.trim() });
        }
        if (target.matches('[data-promo-send-discord]')) {
          if (!confirm('Send exactly this poster and offer link to Discord without mentions?')) return;
          return command({ action: 'send-discord', campaignId: campaign.id, preview: state.announcementPreview });
        }
        if (target.matches('[data-promo-reconcile-discord]')) return command({ action: 'reconcile-discord', campaignId: campaign.id });
        if (target.matches('[data-promo-edit]')) return editCampaign(campaign);
        if (target.matches('[data-promo-share]')) {
          await navigator.clipboard.writeText(promotionLink(campaign.id));
          return;
        }
        if (target.dataset.promoState) {
          if (target.dataset.promoState === 'archived' && campaign.status === 'draft' &&
              !confirm(`Discard the draft “${campaign.title}”?\nIt is archived (kept in the public record) and leaves the calendar.`)) return;
          if (target.dataset.promoState === 'published' && campaign.template === 'pinner' && campaign.status === 'draft') {
            if (campaign.qualificationVersion !== PINNER_CAMPAIGN_VERSION) throw new Error('Edit and save this draft with a fixed ETH bonus first');
            await loadEthUsd();
            if (!confirm(`Publish ${campaign.title}?\n${date(campaign.startsAt)} – ${date(campaign.endsAt)}\nPin ${campaign.qualifyingDays} qualifying full NY days; first ${campaign.maxAwards} finishers.\nFixed bonus ${ethWithUsd(campaign.rewardUnits)} each; total ${ethWithUsd(campaign.budgetUnits)} from ${campaign.fund}.\nUSD is a live estimate; the ETH amount is fixed.\n${promotionSupporterRewards(campaign).length ? 'Configured NFT gifts are also promised.' : 'No NFT gift.'}\nWeekly pinning rewards remain separate. Funding is required.`)) return;
          }
          return command({ action: 'status', campaignId: campaign.id, status: target.dataset.promoState });
        }
      }
      const memberCard = target.closest('[data-member]');
      if (memberCard && target.matches('[data-promo-correct]')) return command({ action: 'correct-attribution',
        campaignId: memberCard.dataset.memberCampaign, memberWallet: memberCard.dataset.member,
        referrer: memberCard.querySelector('[data-promo-correct-ref]').value.trim(),
        reason: memberCard.querySelector('[data-promo-correct-reason]').value });
    });
  });
  const clear = () => {
    generation++;
    state = null;
    root.querySelector('[data-promo-workspace]').hidden = true;
    root.querySelector('[data-promo-campaigns]').replaceChildren();
    root.querySelector('[data-promo-members]').replaceChildren();
    root.querySelector('[data-promo-funding]').textContent = '';
    status.textContent = 'Connect the admin wallet, then unlock promotions.';
    if (focused) {
      const version = generation, read = ++browseId;
      request().then(result => {
        if (version !== generation || read !== browseId || !root.isConnected) return;
        state = result; render(); status.textContent = '';
      }).catch(error => { if (version === generation) status.textContent = error.message; });
    }
  };
  for (const name of ['wallet-connected', 'wallet-disconnected']) document.addEventListener(name, clear);
  reset();
  const version = generation;
  const read = ++browseId;
  request().then(result => {
    if (version !== generation || read !== browseId || !root.isConnected) return;
    state = result;
    render();
    const opened = calendarOptions.campaignId && state.campaigns.find(c => c.id === calendarOptions.campaignId);
    if (opened?.status === 'draft') editCampaign(opened);
    status.textContent = opened?.status === 'draft' ? 'Editing this draft · Save updates it in place.'
      : focused ? '' : calendarOptions.compact ? 'Ready · changes require a signature.' : 'Campaigns loaded. Only protected changes require an admin signature.';
  }).catch(error => { if (version === generation && read === browseId) status.textContent = error.message; });
  return () => {
    generation++;
    for (const name of ['wallet-connected', 'wallet-disconnected']) document.removeEventListener(name, clear);
  };
}

export function mountPublicPromotion() {
  const params = new URLSearchParams(location.search);
  const campaignId = params.get('promotion');
  if (!campaignId) return;
  const launcher = document.createElement('button');
  launcher.type = 'button';
  launcher.className = 'promotion-launcher';
  launcher.textContent = 'Return to promotion';
  launcher.hidden = true;
  const overlay = document.createElement('dialog');
  overlay.className = 'promotion-dialog';
  overlay.innerHTML = `<button type="button" data-promo-close>Close</button><h2>Invites &amp; Promotions</h2>
    <p>${termsNotice}</p><p role="status" data-promo-status></p><div data-promo-offer></div>
    <div data-promo-public-records></div>
    <button type="button" data-promo-referral-guide hidden>🐇 Referral campaign · show me the steps</button>
    <p>Close this panel to use the radio; choose Return to promotion to come back.</p>
    <button type="button" data-promo-connect>Connect wallet</button>
    <button type="button" data-promo-refresh>Refresh offer</button>
    <button type="button" data-promo-mine>My participation (wallet signature)</button>
    <p data-promo-identity-notice hidden></p>
    <div data-promo-member hidden>
      <p data-promo-activity></p>
      <label>Invited by (ENS or wallet; confirm before registration)<input data-promo-ref value="${escape(params.get('ref') || '')}"></label>
      <label><input type="checkbox" data-promo-accept> I accept the displayed offer terms and public IPFS publication of my wallet, referral links, evidence, activity and reviews. I will not submit secrets or personal information about others.</label>
      <button type="button" data-promo-join>Register for this offer</button>
      <button type="button" data-promo-correct-mine>Correct my campaign referrer</button>
      <button type="button" data-promo-invite>Copy my referral invite</button>
      <button type="button" data-promo-node hidden>📌 Set up / enroll my node · weekly rewards</button>
      <p data-promo-radio-help>With your wallet connected, 👍/👎 on the radio bar count automatically after one free sign-in (valid 7 days). Both directions qualify; anonymous past votes cannot be attributed retroactively. These buttons are a fallback that signs each vote.</p>
      <button type="button" data-promo-vote="1">Vote up on current song</button>
      <button type="button" data-promo-vote="-1">Vote down on current song</button>
      <form data-promo-claim>
        <label>Public evidence / catalog or event references (no secrets or others' personal information)<textarea name="evidence" maxlength="2000" required></textarea></label>
        <div data-promo-sponsor hidden>
          ${field('purchaser', 'Advert purchaser wallet')}
          ${field('advertId', 'DVert campaign ID')}
          ${field('purchaseHash', 'Confirmed campaign purchase transaction')}
        </div>
        <div data-promo-buddy hidden>${field('subjectWallet', 'Musician helped (different wallet)')}</div>
        <div data-promo-musician hidden>${field('musicianWallet', 'Referred musician wallet (server checks playlist mint evidence)')}</div>
        <button>Submit claim for review</button>
      </form><div data-promo-my-claims></div>
    </div>`;
  document.body.append(launcher, overlay);
  launcher.addEventListener('click', () => { launcher.hidden = true; overlay.showModal(); });
  overlay.addEventListener('close', () => { launcher.hidden = false; });
  overlay.showModal();
  const status = overlay.querySelector('[data-promo-status]');
  const memberPanel = overlay.querySelector('[data-promo-member]');
  let state;
  let participantState;
  let busy = false;
  let generation = 0;
  function render() {
    const campaign = state?.campaigns.find(c => c.id === campaignId && !['draft', 'archived'].includes(c.status));
    overlay.querySelector('[data-promo-offer]').innerHTML = campaign ? campaignCard(campaign) : '<p>This offer is not published or does not exist.</p>';
    overlay.querySelector('[data-promo-public-records]').innerHTML = publicPromotionRecords(state, campaignId);
    overlay.querySelector('[data-promo-referral-guide]').hidden = campaign?.template !== 'musician-referral';
    memberPanel.hidden = !participantState || !campaign;
    const identityNotice = overlay.querySelector('[data-promo-identity-notice]');
    identityNotice.hidden = true;
    if (!participantState || !campaign) return;
    const me = promotionRecordWallet(participantState, participantState.viewerWallet, campaign);
    const member = participantState.members.find(m => m.campaignId === campaignId && m.wallet === me);
    const identity = !campaign.application && participantState.profileLinks?.[participantState.viewerWallet];
    if (identity && (!me || identity.currentWallet !== participantState.viewerWallet)) {
      memberPanel.hidden = true;
      identityNotice.hidden = false;
      identityNotice.textContent = me ? `Connect ${identity.currentWallet} to manage this participation.`
        : 'Conflicting promotion records on linked wallets. Ask the steward to review them before participating.';
      return;
    }
    const activity = participantState.participation.find(item => item.campaignId === campaignId);
    overlay.querySelector('[data-promo-activity]').textContent = member
      ? `Registered · ${activity.week} · ${activity.voted ? 'Song vote recorded this week' : 'No song vote recorded this week'} · Referrals for this offer: ${activity.registered} registered, ${activity.activeThisWeek} active this week, ${activity.activeDuringOffer} active during this offer`
      : 'Not registered for this offer.';
    const stats = participantState.participantStats?.find(item => item.campaignId === campaignId);
    let holder = overlay.querySelector('[data-promo-progress]');
    if (!holder) { holder = document.createElement('div'); holder.dataset.promoProgress = ''; memberPanel.append(holder); }
    holder.replaceChildren();
    if (campaign.template === 'pinner') {
      overlay.querySelector('[data-promo-activity]').textContent = member
        ? '📌 You\'re in automatically while your approved node stays online. Qualifying claims file themselves; weekly USDC pinning rewards continue separately.'
        : '📌 No sign-up needed: every approved, online pinner node joins open pinning campaigns automatically. Set up your node to take part.';
      if (stats) holder.innerHTML = pinnerCampaignStatsCard(stats);
    } else if (stats) {
      overlay.querySelector('[data-promo-activity]').textContent += ` · Qualified ${stats.qualifiedCount}; pending ${money(stats.pendingUnits)}; approved ${money(stats.approvedUnits)}; paid ${money(stats.paidUnits)}; maximum referrer earnings ${money(stats.maxEarningsUnits)}. ${stats.attributedMusicians.length} attributed musicians; curated referrers: ${stats.referrers.join(', ') || 'none'}. Supporter token: ${stats.supporterToken.eligible ? (stats.supporterToken.delivery === 'delivered' ? 'delivered' : 'earned; queued for delivery') : 'not yet earned'}.`;
      const progress = document.createElement('ul');
      progress.innerHTML = stats.referred.map(item => `<li>${escape(item.wallet)} · votes ${item.voteProgress}/${musicianReferralConfig(campaign).requiredVotes} · ${escape(item.trackState)}${item.track ? ` · token #${escape(item.track.tokenId)}` : ''}</li>`).join('');
      holder.replaceChildren(progress);
    }
    const pinner = campaign.template === 'pinner';
    overlay.querySelector('[data-promo-ref]').parentElement.hidden = pinner;
    for (const selector of ['[data-promo-invite]', '[data-promo-correct-mine]', '[data-promo-vote="1"]', '[data-promo-vote="-1"]', '[data-promo-radio-help]']) {
      overlay.querySelector(selector).hidden = pinner;
    }
    overlay.querySelector('[data-promo-node]').hidden = !pinner;
    const evidenceInput = overlay.querySelector('[name="evidence"]');
    evidenceInput.required = !pinner;
    evidenceInput.parentElement.hidden = pinner;
    overlay.querySelector('[data-promo-claim] button').disabled = pinner && (!stats?.eligible || stats.claimStatus !== 'not-submitted');
    overlay.querySelector('[data-promo-ref]').disabled = !!member && campaign.template !== 'musician-referral';
    overlay.querySelector('[data-promo-join]').disabled = !!member;
    overlay.querySelector('[data-promo-join]').hidden = pinner;
    overlay.querySelector('[data-promo-accept]').parentElement.hidden = pinner;
    const sponsor = overlay.querySelector('[data-promo-sponsor]');
    sponsor.hidden = campaign.template !== 'sponsor';
    sponsor.querySelectorAll('input').forEach(el => { el.required = !sponsor.hidden; el.disabled = sponsor.hidden; });
    const buddy = overlay.querySelector('[data-promo-buddy]');
    buddy.hidden = campaign.template !== 'buddy';
    buddy.querySelectorAll('input').forEach(el => { el.required = !buddy.hidden; el.disabled = buddy.hidden; });
    const musician = overlay.querySelector('[data-promo-musician]');
    musician.hidden = campaign.template !== 'musician-referral';
    musician.querySelectorAll('input').forEach(el => { el.required = !musician.hidden; el.disabled = musician.hidden; });
    const claims = participantState.claims.filter(c => c.campaignId === campaignId && c.wallet === me);
    overlay.querySelector('[data-promo-my-claims]').innerHTML = claims.map(c => `<p>${escape(c.status)} · ${isMixedAssetReferral(campaign) ? campaignMoneyText(campaign, 'rewardUnits', money) : money(c.amountUnits, campaignAsset(campaign))}</p>
      ${(c.legs || []).map(leg => `<p>${escape(leg.id)} · ${money(leg.amountUnits)} · ${escape(leg.status)}${leg.kind === 'funding-needed' ? ' · settlement funding needed, not paid' : leg.txHash ? ` · <a href="https://basescan.org/tx/${escape(leg.txHash)}">receipt</a>` : ''}</p>`).join('')}
      ${c.history.map(h => `<p>${escape(h.action)}: ${escape(h.reason)}</p>`).join('')}
      ${c.status === 'needs-evidence' ? `<button type="button" data-promo-evidence="${c.id}">Update evidence from the form above</button>` : ''}
      ${c.status === 'paid' && !c.legs ? `<a href="https://basescan.org/tx/${escape(c.txHash)}">Payment proof</a>` : ''}`).join('');
  }
  async function command(c) {
    participantState = await signed({ ...c, campaignId });
    state = participantState;
    render();
  }
  async function guard(fn) {
    if (busy) return;
    busy = true;
    const version = generation;
    status.textContent = 'Working…';
    try { await fn(); if (version === generation) status.textContent = 'Updated. No payment has been promised by registration or voting.'; }
    catch (error) { if (version === generation) status.textContent = error.message; }
    finally { busy = false; }
  }
  overlay.querySelector('[data-promo-close]').addEventListener('click', () => overlay.close());
  overlay.addEventListener('click', event => {
    const target = event.target.closest('button[type="button"]');
    if (!target || target.matches('[data-promo-close]')) return;
    void guard(async () => {
      if (target.matches('[data-promo-refresh]')) { state = await request(); render(); return; }
      if (target.matches('[data-promo-referral-guide]')) {
        overlay.close();
        document.dispatchEvent(new CustomEvent('dbusk:tutorial:start', { detail: { card: 'referrals' } }));
        return;
      }
      if (target.matches('[data-promo-connect]')) {
        if (!window._wallet?.connect) throw new Error('Wallet connection is not available; enable your wallet extension and retry');
        await window._wallet.connect();
        await wallet();
        return;
      }
      if (target.matches('[data-promo-mine]')) return command({ action: 'view' });
      if (target.matches('[data-promo-node]')) {
        overlay.close();
        window.dispatchEvent(new CustomEvent('open-community-pinning', { detail: { page: 'mine' } }));
        return;
      }
      if (target.matches('[data-promo-join]')) {
        if (!overlay.querySelector('[data-promo-accept]').checked) throw new Error('Accept the offer terms before registering');
        const campaign = state?.campaigns.find(c => c.id === campaignId);
        const entered = overlay.querySelector('[data-promo-ref]').value.trim();
        const referrer = entered && campaign.template !== 'pinner' ? await resolvedWallet(entered, (await wallet()).provider) : '';
        return command({ action: 'join', referrer,
          acceptTerms: true, termsVersion: campaign?.version });
      }
      if (target.matches('[data-promo-correct-mine]')) {
        const campaign = state?.campaigns.find(c => c.id === campaignId);
        if (campaign?.template !== 'musician-referral') throw new Error('Retroactive self-correction is only available for the musician pilot');
        const w = await wallet();
        const entered = overlay.querySelector('[data-promo-ref]').value.trim();
        const referrer = entered ? await resolvedWallet(entered, w.provider) : '';
        const reason = prompt('Why should your campaign referrer be corrected? This public audit note is immutable.');
        if (!reason?.trim()) throw new Error('An attribution correction reason is required');
        return command({ action: 'correct-my-attribution', referrer, reason });
      }
      if (target.matches('[data-promo-invite]')) {
        const w = await wallet();
        if (!participantState?.members.some(m => m.campaignId === campaignId && m.wallet ===
            promotionRecordWallet(participantState, w.address, state?.campaigns.find(c => c.id === campaignId)))) throw new Error('Register first');
        return navigator.clipboard.writeText(promotionLink(campaignId, w.address));
      }
      if (target.dataset.promoVote) {
        const response = await fetch(`${service()}/api/radio`, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw new Error('Radio is unavailable');
        const radio = await response.json();
        const audible = radio.publicBroadcast?.selected ? getAudibleBroadcast() : null;
        const nowPlaying = audible?.program || radio.nowPlaying;
        if (!nowPlaying || nowPlaying.isDevert) throw new Error('Wait for a song, not an advert');
        const campaign = state?.campaigns.find(item => item.id === campaignId);
        return command({ action: 'vote', playId: nowPlaying.playId, voterId: radioListenerId(localStorage),
          vote: Number(target.dataset.promoVote),
          ...(campaign?.template === 'musician-referral' ? { subjectWallet: (await wallet()).address } : {}) });
      }
      if (target.dataset.promoEvidence) return command({ action: 'evidence', claimId: target.dataset.promoEvidence,
        ...Object.fromEntries(new FormData(overlay.querySelector('form'))) });
    });
  });
  overlay.querySelector('form').addEventListener('submit', event => {
    event.preventDefault();
    void guard(async () => {
      const data = Object.fromEntries(new FormData(event.target));
      if (state?.campaigns.find(c => c.id === campaignId)?.template === 'pinner') {
        data.evidence = 'Server-verified independent pinning days for the registered campaign timebox';
      }
      await command({ action: 'claim', ...data });
    });
  });
  const clear = () => {
    generation++;
    participantState = null;
    overlay.querySelector('form').reset();
    overlay.querySelector('[data-promo-accept]').checked = false;
    overlay.querySelector('[data-promo-activity]').textContent = '';
    if (state) state = { campaigns: state.campaigns.filter(c => !c.application && !['draft', 'archived'].includes(c.status)) };
    render();
    memberPanel.hidden = true;
    overlay.querySelector('[data-promo-my-claims]').replaceChildren();
    status.textContent = 'Wallet changed; sign My participation again.';
  };
  for (const name of ['wallet-connected', 'wallet-disconnected']) document.addEventListener(name, clear);
  void guard(async () => { state = await request(); render(); });
}
