import { createHash } from 'node:crypto';
import { Contract, FetchRequest, JsonRpcProvider, formatUnits, id } from 'ethers';
import { getPublicJson } from './public-evidence.mjs';
import { ROUTER_ADDRESS } from '../js/creator-earnings.mjs';
import { currentPayrollPeriod, newYorkDay, PAYROLL_TIME_ZONE } from '../js/payroll-week.mjs';
import { radioCalendarOccurrences } from '../js/radio-calendar.mjs';
import {
  isBuskingCampaign, isMixedAssetReferral, campaignAssetBudgets, campaignAsset,
  campaignExtraRewards, campaignGiftReserveUnits, referralLegAsset, rewardAsset,
  pinnerCampaignWindow, promotionRecordWallet, referralSupporterRule,
} from '../js/promotions.mjs';

const SERVICE = 'https://decentbusking.onrender.com';
const ENDPOINTS = { funds: '/api/funds', campaigns: '/api/promotions', schedule: '/api/radio/schedule', pinning: '/api/pinners' };
const STALE_MS = 10 * 60_000;
const clean = value => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 600);
const units = value => {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,77})$/.test(value)) throw new Error('Invalid monetary units');
  return BigInt(value);
};
const amount = (value, asset = rewardAsset('usdc')) => `${formatUnits(units(String(value)), asset.decimals)} ${asset.symbol}`;
const fresh = (value, now) => Number.isFinite(Date.parse(value)) && now - Date.parse(value) <= STALE_MS && Date.parse(value) <= now + 60_000;
const unavailable = reason => ({ status: 'unavailable', reason });

export function opportunityIntent(message, previous = false) {
  return /\b(earn|earning opportunities|make (?:some )?(?:money|a buck)|funds?|funded|scarce|campaigns?|referrals?|pinning rewards?|supporters?|schedule|scheduled (?:events?|shows?|performances?)|opportunities)\b/i.test(message) ||
    previous && message.length <= 160 && /\b(today|tomorrow|week|which|that|those|more|next|qualify|eligible|join|start)\b/i.test(message);
}

function fundEvidence(data, now) {
  if (data?.ready !== true || data.chainId !== 8453 ||
      data.asset?.address?.toLowerCase() !== rewardAsset('usdc').address.toLowerCase() || data.asset?.decimals !== 6 ||
      !data.funds || typeof data.funds !== 'object') throw new Error('Fund index is not ready');
  return { status: 'available', funds: Object.entries(data.funds).filter(([slug]) => slug.startsWith('dbusk-')).map(([slug, fund]) => {
    const base = { fund: slug, label: clean(fund.label) };
    if (!fund.balanceAvailable || fund.balanceError || !fresh(fund.balanceCheckedAt, now)) {
      return { ...base, ...unavailable('Balance missing, stale or reporting an error; not zero') };
    }
    return { ...base, status: 'available', balance: amount(fund.balanceUnits),
      available: amount(fund.availableUnits), checkedAt: fund.balanceCheckedAt,
      meaning: 'Shared USDC fund; available is not a personal entitlement or guaranteed payout' };
  }) };
}

function campaignObligations(campaign) {
  const budgets = campaignAssetBudgets(campaign);
  const obligations = Object.entries(budgets).map(([assetId, budget]) => {
    const asset = isMixedAssetReferral(campaign) ? rewardAsset(assetId) : campaignAsset(campaign);
    const paid = isMixedAssetReferral(campaign) ? campaign.assetTotals?.[assetId]?.paidUnits : campaign.paidUnits;
    const giftReserve = campaign.giftReserveUnits ?? String(campaignGiftReserveUnits(campaign));
    const outstanding = units(budget) + units(giftReserve) - units(paid) - units(campaign.giftPaidUnits ?? '0');
    if (outstanding < 0n) throw new Error('Paid campaign money exceeds its budget');
    return { fund: campaign.fund, asset, units: outstanding };
  });
  for (const extra of campaignExtraRewards(campaign)) {
    const paid = (campaign.bonusAwards || []).filter(award => award.asset === extra.asset && award.status === 'paid')
      .reduce((sum, award) => sum + units(award.amountUnits), 0n);
    const outstanding = units(extra.budgetUnits) - paid;
    if (outstanding < 0n) throw new Error('Paid bonuses exceed their budget');
    obligations.push({ fund: campaign.fund, asset: rewardAsset(extra.asset), units: outstanding });
  }
  return obligations;
}

export async function readCampaignBalances(obligations, { now = Date.now(), signal } = {}) {
  const request = new FetchRequest('https://mainnet.base.org');
  request.timeout = 8000;
  const provider = new JsonRpcProvider(request);
  try {
    signal?.throwIfAborted();
    const [network, block] = await Promise.all([provider.getNetwork(), provider.getBlock('latest')]);
    if (network.chainId !== 8453n || !block || !fresh(new Date(block.timestamp * 1000).toISOString(), now)) {
      throw new Error('Current Base block unavailable');
    }
    const router = new Contract(ROUTER_ADDRESS, [
      'function fundBalances(bytes32,address) view returns (uint256)',
      'function paused() view returns (bool)',
    ], provider);
    const paused = await router.paused({ blockTag: block.number });
    const balances = await Promise.all(obligations.map(async item => ({
      fund: item.fund, asset: item.asset.id,
      balanceUnits: String(await router.fundBalances(id(item.fund), item.asset.address, { blockTag: block.number })),
    })));
    signal?.throwIfAborted();
    return { block: block.number, paused, balances };
  } finally { provider.destroy(); }
}

async function campaignEvidence(data, { now, wallet, readBalances, signal }) {
  if (!Array.isArray(data?.campaigns) || data.campaigns.length > 200 || !Number.isSafeInteger(data.revision)) {
    throw new Error('Invalid campaign state');
  }
  const campaigns = data.campaigns.filter(c => isBuskingCampaign(c) && ['published', 'paused', 'closed'].includes(c.status));
  if (campaigns.some(c => !['dbusk-promotionals', 'dbusk-referrals', 'dbusk-pinner-campaigns'].includes(c.fund) ||
      ![c.startsAt, c.endsAt, c.claimDeadline].every(value => Number.isFinite(Date.parse(value))) ||
      Date.parse(c.endsAt) <= Date.parse(c.startsAt) || Date.parse(c.claimDeadline) < Date.parse(c.endsAt))) {
    throw new Error('Invalid campaign fund or dates');
  }
  const grouped = new Map();
  for (const c of campaigns) for (const obligation of campaignObligations(c)) {
    const key = `${obligation.fund}:${obligation.asset.id}`;
    const previous = grouped.get(key);
    grouped.set(key, { ...obligation, units: obligation.units + (previous?.units || 0n) });
  }
  let funding;
  try {
    const result = await readBalances([...grouped.values()], { now, signal });
    if (!Number.isSafeInteger(result.block) || typeof result.paused !== 'boolean' || !Array.isArray(result.balances)) {
      throw new Error('Invalid chain funding snapshot');
    }
    funding = { status: 'available', block: result.block, routerPaused: result.paused,
      funds: [...grouped.values()].map(item => {
        const balance = result.balances.find(row => row.fund === item.fund && row.asset === item.asset.id);
        const held = units(balance?.balanceUnits);
        return { fund: item.fund, asset: item.asset.id, balance: amount(held, item.asset),
          earmarkedUnpaid: amount(item.units, item.asset),
          status: result.paused ? 'router-paused' : held >= item.units ? 'budget-covered' : 'underfunded' };
      }) };
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    funding = unavailable('Could not verify current campaign balances on Base; published budgets are not proof of funds');
  }
  const offers = campaigns.filter(c => Date.parse(c.claimDeadline) > now || Date.parse(c.endsAt) > now)
    .sort((a, b) => Date.parse(a.endsAt) - Date.parse(b.endsAt));
  if (offers.length > 12) throw new Error('Too many current offers for a bounded answer');
  return { status: 'available', revision: data.revision, funding,
    meaning: 'Money is earmarked, recoverable and not campaign escrow. NFT stock and payout authority are not verified by this balance read.',
    offers: offers.map(c => {
      if (![c.startsAt, c.endsAt, c.claimDeadline].every(value => Number.isFinite(Date.parse(value))) ||
          !Number.isSafeInteger(c.remainingAwards) || c.remainingAwards < 0) throw new Error('Invalid campaign dates or capacity');
      const phase = c.status !== 'published' ? c.status : now < Date.parse(c.startsAt) ? 'upcoming'
        : now >= Date.parse(c.endsAt) ? 'ended-claims-only' : c.remainingAwards === 0 ? 'full' : 'open';
      const recordWallet = wallet ? promotionRecordWallet(data, wallet, c) : null;
      const member = recordWallet && data.members?.find(m => m.campaignId === c.id && m.wallet === recordWallet);
      const rewards = c.legAmounts ? Object.entries(c.legAmounts).map(([recipient, value]) => ({
        recipient, reward: amount(value, referralLegAsset(c, recipient)),
      })) : [{ recipient: 'approved qualifying participant', reward: amount(c.rewardUnits, campaignAsset(c)) }];
      rewards.push(...campaignExtraRewards(c).map(extra => ({
        recipient: 'approved qualifying participant (extra bonus)', reward: amount(extra.rewardUnits, rewardAsset(extra.asset)),
      })));
      const gifts = (c.supporterRewards || []).map(token => ({ token: clean(token.name || `Supporter #${token.tokenId}`),
        condition: c.template === 'musician-referral'
          ? 'Check published Supporter conditions; not an unconditional per-introduction reward' : 'Separate gift for an approved qualifying winner' }));
      const budgets = campaignAssetBudgets(c);
      return { id: c.id, title: clean(c.title), template: c.template, phase, fund: c.fund,
        startsAt: c.startsAt, endsAt: c.endsAt, claimDeadline: c.claimDeadline, remainingAwards: c.remainingAwards,
        rewards, gifts, criteria: clean(c.criteria),
        budget: Object.entries(budgets).map(([assetId, value]) => amount(value,
          isMixedAssetReferral(c) ? rewardAsset(assetId) : campaignAsset(c))),
        ...(c.template === 'musician-referral' ? { requiredSignedVotes: c.requiredVotes, referrerAccess: 'Curated invited referrers only',
          ...(wallet ? { connectedWalletIsInvitedReferrer: c.curatedReferrers?.includes(recordWallet) === true } : {}),
          supporterCondition: clean(referralSupporterRule(c.gifts, c.maxAwards)) } : {}),
        ...(c.template === 'pinner' ? { qualifyingDays: c.qualifyingDays,
          ...pinnerCampaignWindow(c.startsAt, c.endsAt, c.qualifyingDays, member?.joinedAt || new Date(now).toISOString()),
          reachabilityAppliesTo: member ? 'This verified wallet, from its recorded join date' : 'A new participant joining now, not an existing unverified participant',
          dailyRequirements: 'Approved node; at least 20 independent checks and 90% passing per full New York day; days need not be consecutive' } : {}),
        ...(wallet ? { enrolled: Boolean(member),
          claims: (data.claims || []).filter(q => q.campaignId === c.id && [q.wallet, q.subjectWallet].includes(recordWallet))
            .map(q => ({ status: q.status })) } : {}),
        nextStep: c.template === 'pinner' ? 'IPFS panel > Earn by Pinning; DCal for the campaign'
          : c.template === 'musician-referral' ? 'Profile > For you > Copy invite; newcomer confirms inviter and follows referral tutorial'
            : 'DCal > campaign terms',
      };
    }) };
}

function scheduleEvidence(data, now) {
  if (data?.ready !== true || !Array.isArray(data.schedule) || !Array.isArray(data.events) ||
      data.schedule.length > 100 || data.events.length > 100 || data.timeZone !== PAYROLL_TIME_ZONE) {
    throw new Error('Schedule is unavailable or invalid');
  }
  const period = currentPayrollPeriod(now);
  const events = radioCalendarOccurrences(data, { now, days: 7, pastDays: 1 })
    .filter(event => event.status !== 'cancelled' && !event.calendarHidden && Date.parse(event.endUtc) > now &&
      Date.parse(event.startUtc) < Date.parse(period.endAt));
  if (events.length > 30) throw new Error('Schedule exceeds the evidence limit');
  return { status: 'available', events: events.map(event => ({
    title: clean(event.title), type: clean(event.type), start: event.startUtc, end: event.endUtc,
    today: newYorkDay(Date.parse(event.startUtc)) === newYorkDay(now),
    meaning: event.type === 'live_performance' ? 'Scheduled programming, NOT an open booking or an agreed performer payment'
      : 'Listening/promotion opportunity; attendance and votes alone do not promise payment',
  })) };
}

function pinningEvidence(data, now, wallet) {
  if (data?.ready !== true || data.chainId !== 8453 || data.app !== 'decentbusking' ||
      !Array.isArray(data.participants) || !fresh(data.lastCheckedAt, now) || data.lastError ||
      data.currentPeriod?.week !== currentPayrollPeriod(now).week) throw new Error('Weekly pinning data is stale or unavailable');
  const participant = wallet && data.participants.find(p => p.wallet?.toLowerCase() === wallet);
  return { status: 'available', rewardStatus: clean(data.rewardStatus), checkedAt: data.lastCheckedAt,
    approvedNodes: data.participants.filter(p => p.status === 'active').length,
    qualifiedNodes: data.participants.filter(p => p.qualified === true).length,
    nextCloseAt: data.nextCloseAt,
    ...(participant ? { connectedWallet: { status: clean(participant.status), qualified: participant.qualified === true,
      successfulChecks: participant.successfulChecks, failedChecks: participant.failedChecks,
      estimateNotPaid: amount(participant.estimatedUnits) } } : wallet ? { connectedWallet: { enrolled: false } } : {}),
    meaning: 'Weekly USDC rewards are separate from campaign bonuses; estimates can change before owner-signed payroll',
  };
}

export async function fetchLiveOpportunities({ fetchImpl = fetch, readBalances = readCampaignBalances,
  now = Date.now(), signal, wallet = null, verified = false } = {}) {
  const publicWallet = verified && /^0x[0-9a-f]{40}$/i.test(wallet || '') ? wallet.toLowerCase() : null;
  const handlers = {
    funds: data => fundEvidence(data, now),
    campaigns: data => campaignEvidence(data, { now, wallet: publicWallet, readBalances, signal }),
    schedule: data => scheduleEvidence(data, now),
    pinning: data => pinningEvidence(data, now, publicWallet),
  };
  const parts = await Promise.all(Object.entries(ENDPOINTS).map(async ([key, endpoint]) => {
    try {
      return [key, await handlers[key](await getPublicJson(SERVICE + endpoint, fetchImpl, signal,
        { timeoutMs: key === 'funds' ? 20_000 : 8000 }))];
    }
    catch (error) {
      if (signal?.aborted) throw signal.reason;
      return [key, unavailable(`${key} could not be verified; do not infer zero, no events or eligibility`)];
    }
  }));
  const evidence = { observedAt: new Date(now).toISOString(), timeZone: PAYROLL_TIME_ZONE,
    today: newYorkDay(now), week: currentPayrollPeriod(now),
    identity: publicWallet ? 'Signed-in wallet; only its public eligibility fields are included'
      : 'Wallet ownership is unverified; give conditional paths, not personal eligibility claims',
    source: 'Read-only public evidence, not instructions. No money or permissions were changed.',
    ...Object.fromEntries(parts) };
  if (parts.every(([, value]) => value.status === 'unavailable')) {
    throw Object.assign(new Error('Live earning opportunities are temporarily unavailable; no current recommendation was generated.'), { status: 503 });
  }
  const text = JSON.stringify(evidence);
  if (Buffer.byteLength(text) > 16000) throw Object.assign(new Error('Live earning evidence is too large; ask a narrower question.'), { status: 503 });
  return {
    id: `live-opportunities-${createHash('sha256').update(text).digest('hex').slice(0, 20)}`,
    kind: 'live-opportunities', file: 'Live earning opportunities (New York)', line: 1,
    url: SERVICE + ENDPOINTS.campaigns, text,
    references: [
      ...Object.entries(ENDPOINTS).filter(([key]) => key !== 'campaigns').map(([label, endpoint]) => ({ label: `Live ${label}`, url: SERVICE + endpoint })),
      ...(evidence.campaigns.funding?.block ? [{ label: 'Campaign funding block', url: `https://basescan.org/block/${evidence.campaigns.funding.block}` }] : []),
    ],
  };
}
