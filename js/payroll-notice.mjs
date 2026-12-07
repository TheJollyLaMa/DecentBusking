import { isAdminWallet } from './admin-access.mjs';
import { getRepositoryPayrollStatus } from './repository-payroll-status.mjs?v=20261118-verified-backlog';
import { fetchPinnerState } from './pinner-rewards-ui.mjs?v=20261213-payroll-polish';
import { pinnerPayrollSections } from './pinner-rewards.mjs';
import { supporterRewardQueue, referralFundMatchQueue, isBuskingCampaign } from './promotions.mjs';
import { campaignPayoutClaims } from './campaign-payouts.mjs?v=20261202-campaign-payouts';
import { renderPayrollTrail } from './payroll-badges.mjs';

export function promotionPayrollSections(state, config) {
  if (state?.routerAddress?.toLowerCase() !== config.routerAddress?.toLowerCase() ||
      !Array.isArray(state.campaigns) || !Array.isArray(state.claims)) throw new Error('Campaign payroll status is unavailable or mismatched');
  const campaigns = state.campaigns.filter(isBuskingCampaign);
  return [
    { target: 'payroll-supporter-queue', label: 'Supporter tokens', count: supporterRewardQueue(campaigns).filter(item => item.status !== 'delivered').length },
    { target: 'payroll-referral-match-queue', label: 'Fund matches', count: referralFundMatchQueue(campaigns, state.claims).filter(item => item.status !== 'paid').length },
    { target: 'payroll-campaign-payouts', label: 'Campaign payouts', count: campaignPayoutClaims(state).filter(({ claim }) => claim.status !== 'needs-evidence').length },
  ];
}

export function weeklyPayrollFunds(state, config) {
  if (state?.ready !== true || state.lastError || state.chainId !== 8453 ||
      state.routerAddress?.toLowerCase() !== config.routerAddress?.toLowerCase() ||
      state.timeZone !== 'America/New_York') throw new Error('Weekly payroll status is unavailable or mismatched');
  return [['playback', config.radioFunds?.playback], ['top10', config.radioFunds?.topTen]].flatMap(([key, slug]) => {
    const fund = state.funds?.[key];
    if (!slug || fund?.slug !== slug || !/^\d+$/.test(fund.reservedUnits)) throw new Error('Weekly payroll commitments unavailable');
    return BigInt(fund.reservedUnits) > 0n ? [key === 'top10' ? 'Top10' : 'Playback'] : [];
  });
}

export function initPayrollNotice({ document = globalThis.document, window = globalThis.window,
  isAdmin = () => isAdminWallet(), fetchQueue = () => window.fetch(
    'https://raw.githubusercontent.com/TheJollyLaMa/DecentBusking/main/payroll-queue.json',
    { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(15000) }),
  readStatus, readWeeklyStatus, readPinnerStatus, readPromotionsStatus,
} = {}) {
  let configTask;
  const loadConfig = () => configTask ||= (async () => {
    const response = await window.fetch(new URL('../payroll-assets.json', import.meta.url),
      { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Payroll assets unavailable (${response.status})`);
    return response.json();
  })().catch(error => { configTask = null; throw error; });
  readStatus ||= async queue => getRepositoryPayrollStatus({ queue, config: await loadConfig(), ethers: window.ethers });
  readWeeklyStatus ||= async () => {
    const service = window.DecentConfig?.ipfsUploadServiceUrl?.replace(/\/$/, '');
    if (!service) throw new Error('Weekly payroll service is not configured');
    const [response, config] = await Promise.all([
      window.fetch(`${service}/api/payroll/weekly?view=summary`,
        { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(15000) }), loadConfig(),
    ]);
    if (!response.ok) throw new Error(`Weekly payroll unavailable (${response.status})`);
    return weeklyPayrollFunds(await response.json(), config);
  };
  readPinnerStatus ||= async () => pinnerPayrollSections(await fetchPinnerState({ fetchImpl: window.fetch.bind(window) }));
  readPromotionsStatus ||= async () => {
    const service = window.DecentConfig?.ipfsUploadServiceUrl?.replace(/\/$/, '');
    if (!service) throw new Error('Campaign service is not configured');
    const response = await window.fetch(`${service}/api/promotions`,
      { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Campaign payroll unavailable (${response.status})`);
    return promotionPayrollSections(await response.json(), await loadConfig());
  };
  let generation = 0, pending = false, again = false, stopped = false;
  let sources = {};
  const publish = detail => {
    document.dispatchEvent(new window.CustomEvent('payroll-queue-status', { detail }));
    renderPayrollTrail(document, detail);
  };
  async function refresh() {
    if (stopped) return;
    if (!isAdmin()) {
      generation++;
      sources = {};
      publish({ count: 0 });
      return;
    }
    if (document.hidden) return;
    if (pending) { again = true; return; }
    const attempt = generation;
    pending = true;
    const read = async (source, action) => {
      let result;
      try { result = await action(); }
      catch (error) {
        console.warn('[payroll-notice]', source, error.message);
        const errorText = `${source} unavailable; open Payroll and retry.`;
        const target = { Repository: 'payroll-queue-header', Weekly: 'weekly-artist-payroll',
          Pinners: 'payroll-pinner-rewards', Campaigns: 'payroll-campaign-payouts' }[source];
        result = { error: errorText, sections: [{ target, label: source, error: errorText }] };
      }
      if (attempt !== generation || stopped || !isAdmin()) return;
      sources[source] = result;
      const known = Object.values(sources).filter(value => Number.isSafeInteger(value.count));
      publish({
        count: known.length ? known.reduce((sum, value) => sum + value.count, 0) : null,
        repositoryCount: sources.Repository?.count,
        weeklyFunds: sources.Weekly?.funds,
        sections: Object.values(sources).flatMap(value => value.sections || []),
        error: Object.values(sources).map(value => value.error).filter(Boolean).join(' '),
      });
    };
    try {
      await Promise.all([
        read('Repository', async () => {
          const response = await fetchQueue();
          if (!response.ok) throw new Error(`Payroll queue unavailable (${response.status})`);
          const status = await readStatus(await response.json());
          if (status.verified !== true) throw new Error('Payroll completion is unverified');
          return { count: status.pending.length, sections: [{ target: 'payroll-queue-header', label: 'Repository payouts', count: status.pending.length }] };
        }),
        read('Weekly', async () => {
          const funds = await readWeeklyStatus();
          return { count: funds.length, funds, sections: [{ target: 'weekly-artist-payroll', label: 'Artist payroll', count: funds.length }] };
        }),
        ...[['Pinners', readPinnerStatus], ['Campaigns', readPromotionsStatus]].map(([source, action]) => read(source, async () => {
          const sections = await action();
          return { count: sections.reduce((sum, section) => sum + section.count, 0), sections };
        })),
      ]);
    } finally {
      pending = false;
      if (again) {
        again = false;
        void refresh();
      }
    }
  }
  const changed = () => { generation++; sources = {}; publish({ count: 0 }); void refresh(); };
  const paymentChanged = () => { generation++; void refresh(); };
  document.addEventListener('wallet-connected', changed);
  document.addEventListener('wallet-disconnected', changed);
  document.addEventListener('visibilitychange', refresh);
  document.addEventListener('payroll-updated', paymentChanged);
  document.addEventListener('payroll-ledger-synced', paymentChanged);
  document.addEventListener('pinner-registration-changed', paymentChanged);
  document.addEventListener('promotions-changed', paymentChanged);
  const timer = window.setInterval(refresh, 60000);
  void refresh();
  return () => {
    stopped = true;
    generation++;
    window.clearInterval(timer);
    document.removeEventListener('wallet-connected', changed);
    document.removeEventListener('wallet-disconnected', changed);
    document.removeEventListener('visibilitychange', refresh);
    document.removeEventListener('payroll-updated', paymentChanged);
    document.removeEventListener('payroll-ledger-synced', paymentChanged);
    document.removeEventListener('pinner-registration-changed', paymentChanged);
    document.removeEventListener('promotions-changed', paymentChanged);
  };
}

if (typeof document !== 'undefined') initPayrollNotice();
