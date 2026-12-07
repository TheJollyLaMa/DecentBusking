import { buildPinnerCommandMessage, PINNER_FUND, PINNER_POLICY, pinPinnerOwnership, readLocalPinnerIdentity, inspectLocalPinnerSetup, validatePinnerReceipt, pinnerPayrollSections } from './pinner-rewards.mjs';
import { setPayrollBadge } from './payroll-badges.mjs';
import { settleReviewedFundAllocation } from './radio-payroll.mjs?v=20261125-pinner-rewards';
import { promotionWallet } from './promotions-ui.mjs?v=20261126-eth-gifts';
import { isAdminWallet } from './admin-access.mjs';
import { formatUsdcUnits } from './usdc-format.mjs';
import { SETTLEMENT_ROUTER_ADDRESS } from './fund-admin.mjs';
import { infoTip } from './pinner-tip.mjs?v=20261205-pinner-calc';
import { loadStationIdentity, stationHeader } from './pinner-identity.mjs?v=20261130-pinner-stations';
import { pinnerQualification, QUALIFICATION_EXPLAINER } from './pinner-qualification.mjs?v=20261206-qualifying';
import { pinnerJoinLine } from './dbusk-calendar-core.mjs';

const service = () => {
  const value = window.DecentConfig?.ipfsUploadServiceUrl;
  if (!value) throw new Error('Platform service is not configured');
  return value.replace(/\/$/, '');
};
let openCampaignsRequest;
export const openPinnerCampaigns = (data, now = Date.now()) => (data?.campaigns || []).filter(c => c.template === 'pinner'
  && c.status === 'published' && (!c.application || c.application === 'decentbusking') && Date.parse(c.endsAt) > now);
const loadOpenPinnerCampaigns = fetchImpl => openCampaignsRequest ??= Promise.resolve().then(() => fetchImpl(`${service()}/api/promotions`))
  .then(response => response.ok ? response.json() : {}).then(data => openPinnerCampaigns(data))
  .catch(() => { openCampaignsRequest = undefined; return []; });
const OUTAGE_HINT = 'After a power outage or router restart: quit and reopen IPFS Desktop, wait for Public reachability, then Check my setup.';
const OUTAGE_STEPS = [
  'Quit and reopen IPFS Desktop so your router maps a fresh public swarm port.',
  'Wait a minute or two until IPFS Desktop reports Public reachability.',
  'Click Check my setup. It saves your new address for scheduled checks.',
  'Keep your marker: do not replace it, re-enroll or pay. Never expose port 5001.',
];
const unreachable = reason => String(reason || '').startsWith('Registered IPFS peer is not reachable');

export async function fetchPinnerState({ fetchImpl = fetch, body } = {}) {
  const response = await fetchImpl(`${service()}/api/pinners`, body ? {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(180000),
  } : { cache: 'no-store', signal: AbortSignal.timeout(15000) });
  const state = await response.json();
  if (!response.ok) throw new Error(state.error || `Pinner rewards unavailable (${response.status})`);
  if (state.chainId !== 8453 || state.fundSlug !== PINNER_FUND ||
    state.routerAddress?.toLowerCase() !== SETTLEMENT_ROUTER_ADDRESS.toLowerCase() ||
    !Array.isArray(state.participants) || !Array.isArray(state.receipts) ||
    JSON.stringify(state.policy) !== JSON.stringify(PINNER_POLICY) || !Number.isFinite(Date.parse(state.nextCloseAt || '')) ||
    ['availableUnits', 'reservedUnits'].some(key => typeof state.fund?.[key] !== 'string' || !/^\d+$/.test(state.fund[key])) ||
    state.participants.some(pinner => !pinner || !/^0x[0-9a-f]{40}$/.test(pinner.wallet || '') ||
      typeof pinner.peerId !== 'string' || !['pending', 'active', 'suspended'].includes(pinner.status) ||
      !Number.isSafeInteger(pinner.successfulChecks) || !Number.isSafeInteger(pinner.failedChecks) ||
      !/^\d+$/.test(pinner.estimatedUnits || ''))) throw new Error('Pinner rewards do not match this Base deployment');
  for (const record of state.receipts) validatePinnerReceipt(record.allocation, state.routerAddress);
  return state;
}

export async function signedPinnerCommand({ action, wallet, peerId, peerAddresses, fetchImpl = fetch, getWallet = promotionWallet }) {
  const w = await getWallet();
  const state = await fetchPinnerState({ fetchImpl });
  if (!state.ready || state.rewardStatus !== 'active') throw new Error(state.lastError || 'Pinner rewards are not ready; refresh shortly');
  const body = { action, address: w.address, wallet, peerId, revision: state.revision,
    nonce: crypto.randomUUID(), issuedAt: new Date().toISOString(),
    ...(peerAddresses === undefined ? {} : { peerAddresses }) };
  body.signature = await w.signer.signMessage(buildPinnerCommandMessage({ ...body, origin: location.origin }));
  await w.check();
  const result = await fetchPinnerState({ fetchImpl, body });
  await w.check();
  return result;
}

export async function settlePinnerReceipt({ record, router, signer, owner, hashReference, now = Date.now(), ...callbacks }) {
  const allocation = validatePinnerReceipt(record.allocation, router.target);
  if (Date.parse(allocation.endAt) > now) throw new Error('Only a closed New York week can be paid');
  if (hashReference(JSON.stringify(allocation)) !== record.metadataHash) throw new Error('Pinner receipt digest does not match');
  return settleReviewedFundAllocation({ allocation, metadataUri: record.metadataUri, metadataHash: record.metadataHash,
    router, signer, owner, hashReference, identityPrefix: 'ipfs-pinner', paymentLabel: 'Pinner rewards',
    workReferenceFor: entry => `${PINNER_FUND}:${allocation.week}:${entry.wallet.toLowerCase()}`, ...callbacks });
}

export function musicSampleVerified(mine, report, now = Date.now()) {
  if (!mine || mine.status === 'suspended') return false;
  const checkAt = mine.status === 'active' ? Date.parse(mine.lastCheck?.at) : NaN;
  const ownReport = report?.wallet === mine.wallet && report?.peerId === mine.peerId;
  const useReport = ownReport && (!Number.isFinite(checkAt) || report.at >= checkAt);
  const age = now - (useReport ? report.at : checkAt);
  return age >= 0 && age <= PINNER_POLICY.staleAfterMs && (useReport
    ? report.ownershipCheck?.ok === true && report.contentCheck?.ok === true : mine.lastCheck?.ok === true);
}

export function createPinnerRewardsView({ root, enrollment = false, fetchImpl = fetch, getWallet = promotionWallet, onMusicState = () => {},
  isBusy = () => false, setBusy = () => {}, loadIdentity = loadStationIdentity }) {
  let state, busy = false, line, diagnostics, discord = { wallet: '', linked: false, checked: false };
  const doc = root.ownerDocument;
  const element = (tag, text = '', className = '') => {
    const node = doc.createElement(tag); node.textContent = text; node.className = className; return node;
  };
  const outagePlaybook = () => {
    const steps = element('ol', '', 'pinner-help pinner-outage-steps');
    steps.setAttribute('aria-label', 'After a power outage or router restart');
    steps.append(...OUTAGE_STEPS.map(step => element('li', step)));
    return steps;
  };
  const status = (text, error = false) => {
    if (line) { line.textContent = text; line.classList.toggle('is-error', error); }
  };
  const short = wallet => `${wallet.slice(0, 6)}...${wallet.slice(-4)}`;
  const admin = () => isAdminWallet() && window._wallet?.address?.toLowerCase() === state?.ownerWallet?.toLowerCase();
  const identity = wallet => loadIdentity(wallet, { fetchImpl });
  const money = units => `${formatUsdcUnits(String(units || '0'))} USDC`;
  const button = (label, action, parent = root, payment = false) => {
    const node = element('button', label, 'payroll-btn payroll-btn-secondary');
    node.type = 'button'; node.disabled = busy || isBusy() || !state?.ready || state.rewardStatus !== 'active';
    node.addEventListener('click', () => run(action, payment)); parent.append(node); return node;
  };
  const discordStatus = async () => {
    const wallet = window._wallet?.address?.toLowerCase() || '';
    if (!wallet) { discord = { wallet: '', linked: false, checked: true }; return; }
    if (discord.wallet === wallet && discord.linked) return;
    try {
      const response = await fetchImpl(`${service()}/api/creator/profile?${new URLSearchParams({ address: wallet })}`,
        { cache: 'no-store', signal: AbortSignal.timeout(15000) });
      const profile = response.ok ? await response.json() : null;
      discord = { wallet, linked: !!profile?.discord, name: profile?.discord?.displayName || profile?.discord?.username || '', checked: !!profile };
    } catch { discord = { wallet, linked: false, checked: false }; }
  };
  const image = (src, alt = '') => {
    const node = doc.createElement('img'); node.src = src; node.alt = alt; node.loading = 'lazy'; node.decoding = 'async'; return node;
  };
  function processStrip() {
    const strip = element('ol', '', 'pinner-flow');
    strip.setAttribute('aria-label', 'Your computer plus IPFS plus your wallet plus DBusk checks equals a share of the weekly fund');
    const steps = [['💻', 'your computer'], ['img/IPFS_Logo.png', 'IPFS Desktop'], ['img/MetaMaskFox.png', 'your wallet'],
      ['img/D_Busker.jpeg', 'DBusk checks'], ['img/Ens_Eth_Breathe.png', 'weekly share']];
    steps.forEach(([icon, label], index) => {
      const item = element('li', '', `pinner-flow-step${index === steps.length - 1 ? ' is-payout' : ''}`);
      item.style.setProperty('--i', String(index));
      const badge = element('span', icon.startsWith('img/') ? '' : icon, 'pinner-flow-icon');
      if (icon.startsWith('img/')) badge.append(image(icon));
      item.append(badge, element('small', label));
      strip.append(item);
      if (index < steps.length - 1) strip.append(element('li', index === steps.length - 2 ? '=' : '+', 'pinner-flow-op'));
    });
    return strip;
  }
  function checklist(mine, music) {
    const wallet = window._wallet?.address?.toLowerCase();
    const list = element('ul', '', 'pinner-checklist');
    const item = (done, icon, text, extra, waiting = false) => {
      const row = element('li', '', done ? 'is-done' : waiting ? 'is-waiting' : '');
      const mark = element('span', done && icon !== '🎵' ? '✓' : icon, 'pinner-check-mark');
      mark.setAttribute('aria-hidden', 'true');
      row.append(mark, element('span', text));
      if (extra) row.append(extra);
      list.append(row);
    };
    item(!!wallet, '🦊', wallet ? `Wallet ${short(wallet)}` : 'Connect your wallet in the header');
    if (!wallet) item(false, '💬', 'Discord');
    else if (discord.wallet !== wallet) item(false, '💬', 'Checking Discord…');
    else if (discord.linked) item(true, '💬', `Discord ${discord.name || 'linked'}`);
    else {
      const connect = element('button', 'Connect Discord', 'pinner-pill');
      connect.type = 'button';
      connect.addEventListener('click', () => doc.dispatchEvent(new CustomEvent('open-discord-link')));
      item(false, '💬', discord.checked ? 'Discord not linked' : 'Discord status unavailable', connect);
    }
    let pinnedAt = '';
    try { pinnedAt = wallet ? window.localStorage?.getItem(`pinner-music-pinned:${wallet}`) || '' : ''; } catch {}
    const jump = element('button', 'Pin music', 'pinner-pill');
    jump.type = 'button';
    jump.addEventListener('click', () => {
      doc.getElementById('pinner-music-step')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      doc.getElementById('community-pin-start')?.focus({ preventScroll: true });
    });
    item(music.verified, '🎵', !music.manage && pinnedAt ? 'Music pinned on this device · not verified' : music.label,
      music.manage || pinnedAt ? null : jump, music.manage && !music.verified);
    item(mine?.status === 'active', '📡', mine ? `Node ${mine.status === 'active' ? 'approved' : mine.status}` : 'Node not joined yet',
      mine ? null : infoTip(doc, 'Join signs a free message and pins a private node-ownership marker in IPFS Desktop. An admin then verifies and approves the node.'));
    return list;
  }
  function renderEnrollment() {
    const wallet = window._wallet?.address?.toLowerCase();
    const mine = state.participants.find(pinner => pinner.wallet === wallet);
    const close = new Date(state.nextCloseAt).toLocaleString('en-US', { timeZone: 'America/New_York', timeZoneName: 'short' });
    const head = element('div', '', 'pinner-mine-head');
    head.append(element('h4', 'My node'), infoTip(doc, [
      `Qualified means at least 20 independent checks this week, 90% of them passing, and a passing check in the last 24 hours. Checks run about hourly, so a new node needs about a day before it can qualify. Next close: ${close}.`,
      'Pinning earns a share of the weekly fund with or without a campaign. While a pinning campaign runs, approved online nodes are in it automatically, and a bonus is filed once your node has passed enough full New York days.',
      'Re-enrolling or re-approving a node restarts its campaign day count, so stay enrolled while a campaign runs.',
      'Shared Pinata stays primary; your node is an independent community copy.',
    ], 'How pinner rewards work'));
    root.append(head);
    const joinBy = element('div', '', 'pinner-join-by');
    root.append(joinBy);
    loadOpenPinnerCampaigns(fetchImpl).then(campaigns => {
      for (const campaign of campaigns) {
        const line = pinnerJoinLine(campaign);
        if (!line) continue;
        const row = element('p', '', 'pinner-help');
        row.append(element('strong', `📌 ${campaign.title}: `), line);
        joinBy.append(row);
      }
    });
    if (wallet) root.append(stationHeader(doc, wallet, { mine: true, health: mine ? mine.status : '', fetchImpl }));
    const verified = musicSampleVerified(mine, diagnostics);
    const approved = mine?.status === 'active';
    const music = { verified, manage: verified || approved, label: verified ? 'Music verified on your node'
      : approved ? 'Approved node · awaiting a successful music check' : 'Pin the music on your node' };
    onMusicState(music);
    root.append(processStrip(), checklist(mine, music));
    if (mine) {
      const card = element('div', '', 'pinner-personal');
      const standing = pinnerQualification(mine, { now: Date.now(), closeAt: Date.parse(state.nextCloseAt) });
      const meter = element('meter');
      meter.min = 0; meter.max = standing.meter.max; meter.value = standing.meter.value;
      meter.setAttribute('aria-label', `Checks this week toward the ${standing.needChecks} needed`);
      card.append(element('strong', `${mine.successfulChecks} ✓ · ${mine.failedChecks} ✕ · ${standing.headline}`), meter,
        element('span', mine.qualified ? `≈ ${formatUsdcUnits(mine.estimatedUnits)} USDC this week` : standing.detail),
        infoTip(doc, QUALIFICATION_EXPLAINER, 'What qualified means'));
      if (mine.status === 'active' && Number.isFinite(Date.parse(mine.nextCheckAt))) {
        const due = new Date(mine.nextCheckAt).toLocaleString('en-US', { timeZone: 'America/New_York', timeZoneName: 'short' });
        card.append(element('span', `Next check due: ${due}`));
      }
      if (mine.lastCheck?.reason) card.append(infoTip(doc, `Last check: ${mine.lastCheck.reason}`, 'Last check'));
      if (!mine.lastCheck?.ok && unreachable(mine.lastCheck?.reason)) card.append(element('span', OUTAGE_HINT, 'pinner-help'));
      root.append(card);
      for (const record of state.receipts) {
        const entry = record.allocation.entries.find(entry => entry.wallet === wallet);
        if (entry) root.append(element('p', `${record.allocation.week} · ${formatUsdcUnits(entry.amountUnits)} USDC · ${record.paidWorkReferences?.includes(entry.workReferenceText) ? 'paid on Base' : 'awaiting payroll'}`, 'pinner-personal'));
      }
    }
    const actions = element('div', '', 'pinner-actions');
    if (mine && state.features?.nodeDiagnostics) button('Check my setup', async () => {
      diagnostics = undefined;
      status('Testing your registered node from the platform verifier. This signs a message, not a payment...');
      const identity = await readLocalPinnerIdentity({ ipfsApiUrl: window.DecentConfig?.ipfsApiUrl || 'http://127.0.0.1:5001', fetchImpl });
      if (identity.peerId !== mine.peerId) throw new Error('IPFS Desktop is running a different peer than your registered node. Switch to the registered node or deliberately enroll the replacement.');
      state = await signedPinnerCommand({ action: 'diagnose', wallet, ...identity, fetchImpl, getWallet });
      const report = state.diagnostics;
      if (!report || typeof report.ownershipCheck?.ok !== 'boolean' ||
        report.contentCheck !== null && typeof report.contentCheck?.ok !== 'boolean') throw new Error('Invalid pinner diagnostic response');
      let local, localError = '';
      try {
        local = await inspectLocalPinnerSetup({ peerId: mine.peerId, ownershipCid: report.ownershipCid,
          ipfsApiUrl: window.DecentConfig?.ipfsApiUrl || 'http://127.0.0.1:5001', fetchImpl });
      } catch (error) { localError = error.message; }
      diagnostics = { wallet, peerId: mine.peerId, at: Date.now(), local, localError, ownershipCheck: report.ownershipCheck, contentCheck: report.contentCheck };
      const passed = !localError && local?.markerPinned && report.ownershipCheck.ok && report.contentCheck?.ok;
      status(passed && report.ownershipCheck.path === 'hole-punch' ? 'Marker and sampled music verified through a relay introduction. Reward checks need a direct route; see the setup report.'
        : passed ? (approved ? 'Marker and sampled music verified. Scheduled reward checks continue automatically.'
        : 'Marker and sampled music verified. Owner approval is still required.')
        : 'Setup report is below. No node was reset or approved, and no payment was requested.', !passed || report.ownershipCheck.path === 'hole-punch');
    }, actions);
    const join = button(mine ? 'Replace missing node marker' : '📡 Join with this node', async () => {
      if (mine && !window.confirm('Only replace the marker if Check my setup says it is missing or you are replacing the computer. This creates a new marker and returns the node to pending approval. Existing awards are kept; new eligibility pauses until reapproved. Continue?')) {
        status('Reset canceled. Your existing node approval is unchanged.'); return;
      }
      const w = await getWallet();
      const ipfsApiUrl = window.DecentConfig?.ipfsApiUrl || 'http://127.0.0.1:5001';
      status('Detecting your IPFS Desktop peer...');
      const identity = await readLocalPinnerIdentity({ ipfsApiUrl, fetchImpl });
      state = await signedPinnerCommand({ action: 'enroll', wallet: w.address, ...identity, fetchImpl, getWallet });
      doc.dispatchEvent(new CustomEvent('pinner-registration-changed'));
      diagnostics = undefined;
      status('Pinning your private node-ownership marker locally...');
      await pinPinnerOwnership({ ownership: state.ownership, ipfsApiUrl, fetchImpl });
      status('Node joined. An admin can now verify and approve it. Keep IPFS Desktop running.');
      doc.dispatchEvent(new CustomEvent('pinner-node-joined', { detail: { wallet: w.address } }));
    }, actions);
    if (!mine) join.classList.add('is-primary');
    if (mine && diagnostics?.wallet === wallet && diagnostics.local?.markerPinned) join.hidden = true;
    if (!mine && (!wallet || discord.checked && !discord.linked)) join.disabled = true;
    const guide = element('a', '📖 Pinner guide', 'pinner-pill');
    guide.href = 'https://github.com/TheJollyLaMa/DecentBusking/blob/main/wiki/Earn-by-Pinning.md';
    guide.target = '_blank'; guide.rel = 'noopener';
    actions.append(guide);
    root.append(actions);
    if (mine && diagnostics?.wallet === wallet && diagnostics.peerId === mine.peerId &&
      !(mine.lastCheck?.ok && Date.parse(mine.lastCheck.at) > diagnostics.at)) {
      const report = element('section', '', 'pinner-setup-report pinner-node-card');
      report.append(element('h4', 'Setup report'));
      const row = (ok, text) => report.append(element('p', `${ok === null ? '○' : ok ? '✓' : '✕'} ${text}`, ok === false ? 'is-error' : ''));
      if (diagnostics.localError) row(false, `Local inspection unavailable: ${diagnostics.localError}`);
      else {
        row(true, 'IPFS Desktop matches your registered node.');
        row(diagnostics.local.markerPinned, diagnostics.local.markerPinned ? 'Enrollment marker is pinned locally.' : 'Enrollment marker is missing. Replace it, then retry approval.');
        row(diagnostics.local.reachability === 'Public' ? true : null, `IPFS reports ${diagnostics.local.reachability} reachability. This alone does not prove block transfers work.`);
      }
      const punched = diagnostics.ownershipCheck.path === 'hole-punch';
      row(diagnostics.ownershipCheck.ok, diagnostics.ownershipCheck.ok
        ? `Verifier fetched the ownership marker${punched ? ' after a relay introduction opened a direct hole-punched connection' : ''}.`
        : `Verifier could not fetch the marker: ${diagnostics.ownershipCheck.reason || 'request failed'}.`);
      row(diagnostics.contentCheck?.ok ?? null, diagnostics.contentCheck === null ? 'Music was not tested because the marker could not be fetched. This does not mean your music is missing.'
        : diagnostics.contentCheck.ok ? 'Verifier fetched a sampled music block.' : `Music sample failed: ${diagnostics.contentCheck.reason || 'request failed'}. Pin the music and retry.`);
      if (punched && diagnostics.ownershipCheck.ok) {
        report.append(element('p', 'Your node answered, but only after a relay introduction. Weekly reward checks still dial your node directly, so follow the outage steps below until Check my setup passes without the relay.', 'pinner-help'));
        report.append(outagePlaybook());
      }
      if (diagnostics.local?.markerPinned && !diagnostics.ownershipCheck.ok) {
        if (mine?.status === 'pending') report.append(element('strong', 'Not earning yet: weekly checks start after owner approval. This setup test does not count as a reward check.'));
        const blockFailure = diagnostics.ownershipCheck.reason === 'Peer could not serve the selected IPFS blocks';
        if (blockFailure) report.append(element('p', 'Keep your marker. The verifier could not read the block; this is not evidence that your pin is missing.', 'pinner-help'));
        else {
          if (diagnostics.ownershipCheck.path === 'relay') report.append(element('p', 'A relay reached your node, but your router or firewall blocked the direct connection that reward checks need.', 'pinner-help'));
          report.append(outagePlaybook());
        }
        if (approved) report.append(element('p', 'You are still approved. Scheduled checks retry automatically, even with this website closed. No re-pin, re-enrollment or payment is needed.'));
        if (blockFailure) {
          const issue = element('a', 'Follow the verifier investigation · #546', 'pinner-pill');
          issue.href = 'https://github.com/TheJollyLaMa/DecentBusking/issues/546'; issue.target = '_blank'; issue.rel = 'noopener';
          report.append(issue);
        }
      }
      root.append(report);
    }
  }
  function render() {
    delete root.dataset.payrollAttention;
    if (enrollment && state?.ready && state.rewardStatus === 'active') {
      root.replaceChildren();
      renderEnrollment();
      if (admin()) renderAdmin();
      line = element('p', '', 'pinner-status'); line.setAttribute('role', 'status'); line.setAttribute('aria-live', 'polite'); root.append(line);
      return;
    }
    if (enrollment) onMusicState(null);
    root.replaceChildren(element('h4', enrollment ? 'My node' : 'Community pinner rewards'));
    if (!state?.ready || state.rewardStatus !== 'active') {
      line = element('p', state?.lastError || 'Pinner rewards are restoring or temporarily unavailable.', 'pinner-status is-error');
      line.setAttribute('role', 'status'); root.append(line);
      return;
    }
    const sections = pinnerPayrollSections(state);
    root.dataset.payrollAttention = JSON.stringify(sections);
    const attention = sections.reduce((sum, section) => sum + section.count, 0);
    setPayrollBadge(root.querySelector('h4'), attention, `${attention} pinner actions awaiting admin attention`);
    const help = element('details', '', 'pinner-info');
    const summary = element('summary', 'ⓘ');
    summary.setAttribute('aria-label', 'About Community Pinner Rewards');
    help.append(summary, element('p', 'Owner-approved musicians and listeners earn Base USDC for independently serving shared IPFS content. Shared Pinata stays primary. At least 20 checks, 90% availability and a verified check within 24 hours of cutoff qualify a pinner. The full unreserved weekly pot is shared by qualifying pinners; unpaid awards stay reserved.', 'pinner-help'));
    root.append(help);
    const balance = BigInt(state.fund.balanceUnits || '0');
    const reserved = BigInt(state.fund.reservedUnits || '0');
    const available = BigInt(state.fund.availableUnits || '0');
    const denominator = balance > 0n ? balance : available + reserved;
    const reservePercent = denominator > 0n ? Number(reserved * 10000n / denominator) / 100 : 0;
    const fund = element('section', '', 'pinner-fund-visual');
    const fundHead = element('div', '', 'pinner-fund-head');
    fundHead.append(element('strong', '🏦 Community fund'), infoTip(doc,
      'Available is spendable this week. Reserved protects approved awards that have not yet been paid.'));
    const bar = element('div', '', 'pinner-fund-bar');
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', `${money(available)} available; ${money(reserved)} reserved`);
    const free = element('span', '', 'pinner-fund-available');
    free.style.width = `${Math.max(0, 100 - reservePercent)}%`;
    const held = element('span', '', 'pinner-fund-reserved');
    held.style.width = `${Math.min(100, reservePercent)}%`;
    bar.append(free, held);
    const totals = element('div', '', 'pinner-fund-totals');
    totals.append(element('span', `🟢 ${money(available)} available`), element('span', `🔒 ${money(reserved)} reserved`));
    fund.append(fundHead, bar, totals);
    if (state.fund.warning) fund.append(element('p', state.fund.warning, 'pinner-help'));
    root.append(fund);
    renderAdmin();
    line = element('p', '', 'pinner-status'); line.setAttribute('role', 'status'); line.setAttribute('aria-live', 'polite'); root.append(line);
  }
  function renderAdmin() {
    if (admin()) {
      if (!enrollment) {
        renderPayrollAdmin();
        return;
      }
      const approvals = element('section', '', 'pinner-approvals');
      approvals.append(element('h5', 'Admin-approved nodes'));
      for (const pinner of state.participants) {
        const row = element('article', '', 'pinner-row');
        row.append(element('strong', `${short(pinner.wallet)} | ${pinner.status}`),
          element('code', pinner.peerId), element('p', `${pinner.successfulChecks} successful / ${pinner.failedChecks} failed checks this week`));
        button(pinner.status === 'active' ? 'Suspend' : 'Verify node & approve', async () => {
          status('Checking the registered node and confirming your signed decision...');
          state = await signedPinnerCommand({ action: pinner.status === 'active' ? 'suspend' : 'approve',
            wallet: pinner.wallet, peerId: pinner.peerId, fetchImpl, getWallet });
          doc.dispatchEvent(new CustomEvent('pinner-registration-changed'));
          status('Pinner status saved.');
        }, row);
        approvals.append(row);
      }
      if (!state.participants.length) approvals.append(element('p', 'No nodes are waiting for approval.', 'pinner-help'));
      root.append(approvals);
      if (!enrollment) {
        for (const record of [...state.receipts].reverse()) {
          const row = element('article', '', 'pinner-row');
          const unpaid = record.allocation.entries.filter(entry => !record.paidWorkReferences?.includes(entry.workReferenceText));
          row.append(element('strong', `${record.allocation.week} | ${formatUsdcUnits(record.allocation.allocatedUnits)} USDC awarded`));
          for (const entry of record.allocation.entries) row.append(element('p',
            `${short(entry.wallet)} | ${formatUsdcUnits(entry.amountUnits)} USDC | ${unpaid.includes(entry) ? 'owed' : 'paid on Base'}`));
          const proof = element('a', 'Immutable weekly receipt');
          proof.href = `https://ipfs.io/ipfs/${record.metadataUri.slice(7)}`; proof.target = '_blank'; proof.rel = 'noopener'; row.append(proof);
          if (unpaid.length) button('Pay unpaid pinners', async () => {
            const w = await getWallet();
            if (!admin() || w.address.toLowerCase() !== state.ownerWallet.toLowerCase()) throw new Error('Connect the registered owner wallet');
            const { PROMOTIONS_ROUTER_ABI } = await import('./promotions.mjs?v=20261126-eth-gifts');
            const result = await settlePinnerReceipt({ record, router: new w.ethers.Contract(state.routerAddress, PROMOTIONS_ROUTER_ABI, w.signer),
              signer: w.signer, owner: state.ownerWallet, hashReference: w.ethers.id,
              onStep: text => status(text) });
            await w.check();
            status(`${result.confirmed.length} pinner payments confirmed; ${result.skipped} already-paid entries skipped. Queue status refreshes within a minute.`);
          }, row, true);
          root.append(row);
        }
        if (!state.receipts.length) root.append(element('p', 'No closed-week pinner receipts yet. Verified checks begin after node approval.'));
      }
    }
  }
  function renderPayrollAdmin() {
    const people = new Map();
    for (const pinner of state.participants) people.set(pinner.wallet.toLowerCase(), {
      ...pinner, paidUnits: 0n, owedUnits: 0n,
    });
    for (const record of state.receipts) {
      const paid = new Set(record.paidWorkReferences || []);
      for (const entry of record.allocation.entries) {
        const key = entry.wallet.toLowerCase();
        const person = people.get(key) || { wallet: entry.wallet, status: 'paid', successfulChecks: 0, failedChecks: 0, paidUnits: 0n, owedUnits: 0n };
        if (paid.has(entry.workReferenceText)) person.paidUnits += BigInt(entry.amountUnits || '0');
        else person.owedUnits += BigInt(entry.amountUnits || '0');
        people.set(key, person);
      }
    }

    const heading = element('section', '', 'pinner-admin-overview');
    const stats = element('div', '', 'pinner-admin-stats');
    const owed = [...people.values()].reduce((sum, person) => sum + person.owedUnits, 0n);
    const paid = [...people.values()].reduce((sum, person) => sum + person.paidUnits, 0n);
    const qualified = state.participants.filter(person => person.qualified).length;
    for (const [icon, value, label] of [
      ['📡', String(state.participants.length), 'pinners'],
      ['✅', String(qualified), 'qualified this week'],
      ['💸', money(paid), 'paid'],
      ['⏳', money(owed), 'owed'],
    ]) {
      const item = element('div', '', 'pinner-admin-stat');
      item.append(element('span', icon), element('strong', value), element('small', label));
      stats.append(item);
    }
    heading.append(stats);
    root.append(heading);

    const cards = element('section', '', 'pinner-admin-cards');
    cards.id = 'pinner-payroll-nodes';
    cards.setAttribute('aria-label', 'Community pinners');
    cards.append(element('h5', '📡 Pinners'));
    const approvals = state.participants.filter(person => person.status === 'pending').length;
    setPayrollBadge(cards.querySelector('h5'), approvals, `${approvals} nodes awaiting approval`);
    if (!people.size) cards.append(element('p', 'No pinners yet.'));
    for (const person of people.values()) {
      const card = element('article', '', 'pinner-admin-card');
      const banner = element('div', '', 'pinner-admin-banner');
      const face = element('div', '', 'pinner-admin-face');
      const avatar = doc.createElement('img');
      avatar.alt = '';
      avatar.hidden = true;
      const fallback = element('span', '📡', 'pinner-admin-avatar-fallback');
      face.append(avatar, fallback);
      const name = element('strong', short(person.wallet), 'pinner-admin-name');
      const walletLink = element('a', short(person.wallet), 'pinner-admin-wallet');
      walletLink.href = `https://basescan.org/address/${encodeURIComponent(person.wallet)}`;
      walletLink.target = '_blank'; walletLink.rel = 'noopener';
      const statusChip = element('span', person.status, `pinner-admin-status is-${person.status}`);
      const head = element('div', '', 'pinner-admin-card-head');
      head.append(face, element('div', '', 'pinner-admin-person'));
      head.lastChild.append(name, walletLink, statusChip);
      card.append(banner, head);
      const totalChecks = Number(person.successfulChecks || 0) + Number(person.failedChecks || 0);
      const facts = element('div', '', 'pinner-admin-facts');
      facts.append(
        element('span', `✓ ${Number(person.successfulChecks || 0)} checks`),
        element('span', `◉ ${totalChecks ? Math.round(Number(person.successfulChecks || 0) * 100 / totalChecks) : 0}% availability`),
        element('span', `💰 ${money(person.estimatedUnits || '0')} estimated`),
        element('span', `💸 ${money(person.paidUnits)} paid`),
        element('span', `⏳ ${money(person.owedUnits)} owed`),
      );
      card.append(facts);
      if (person.peerId) {
        const approve = button(person.status === 'active' ? 'Suspend' : 'Verify & approve', async () => {
          status('Checking the registered node and confirming your signed decision...');
          state = await signedPinnerCommand({ action: person.status === 'active' ? 'suspend' : 'approve',
            wallet: person.wallet, peerId: person.peerId, fetchImpl, getWallet });
          doc.dispatchEvent(new CustomEvent('pinner-registration-changed'));
          status('Pinner status saved.');
        }, card);
        setPayrollBadge(approve, person.status === 'pending' ? 1 : 0, 'Node awaiting verification and approval');
      }
      cards.append(card);
      void identity(person.wallet).then(found => {
        if (!found || !card.isConnected) return;
        name.textContent = found.name;
        if (found.banner) {
          banner.style.backgroundImage = `linear-gradient(90deg, #100c19aa, #100c1933), url("${found.banner}")`;
        }
        if (found.avatar.length) {
          avatar.src = found.avatar[0];
          avatar.hidden = false;
          fallback.hidden = true;
          avatar.addEventListener('error', () => {
            avatar.remove();
            fallback.hidden = false;
          }, { once: true });
        }
      });
    }
    root.append(cards);

    const receipts = element('section', '', 'pinner-admin-receipts');
    receipts.id = 'pinner-weekly-receipts';
    const receiptTitle = element('div', '', 'pinner-fund-head');
    receiptTitle.append(element('h5', '🧾 Weekly receipts'), infoTip(doc,
      'Each receipt is the immutable weekly allocation. A payout is complete only after its Base work reference is confirmed.'));
    receipts.append(receiptTitle);
    const unpaidCount = pinnerPayrollSections(state).find(section => section.target === receipts.id).count;
    setPayrollBadge(receiptTitle.querySelector('h5'), unpaidCount, `${unpaidCount} pinner payments awaiting settlement`);
    if (!state.receipts.length) receipts.append(element('p', 'No closed-week awards yet.'));
    for (const record of [...state.receipts].reverse()) {
      const row = element('article', '', 'pinner-admin-receipt');
      const unpaid = record.allocation.entries.filter(entry => !record.paidWorkReferences?.includes(entry.workReferenceText));
      row.append(element('strong', `${record.allocation.week} · ${money(record.allocation.allocatedUnits)} awarded`));
      setPayrollBadge(row.querySelector('strong'), unpaid.length, `${unpaid.length} unpaid pinners in ${record.allocation.week}`);
      for (const entry of record.allocation.entries) {
        const settled = !unpaid.includes(entry);
        const lineItem = element('div', '', 'pinner-receipt-person');
        lineItem.append(element('span', short(entry.wallet)), element('span', money(entry.amountUnits)),
          element('span', settled ? '✅ paid' : '⏳ owed', settled ? 'is-paid' : 'is-owed'));
        row.append(lineItem);
      }
      const proof = element('a', 'View IPFS receipt');
      proof.href = `https://ipfs.io/ipfs/${record.metadataUri.slice(7)}`;
      proof.target = '_blank'; proof.rel = 'noopener'; row.append(proof);
      if (unpaid.length) {
        const pay = button('Pay unpaid pinners', async () => {
          const w = await getWallet();
          if (!admin() || w.address.toLowerCase() !== state.ownerWallet.toLowerCase()) throw new Error('Connect the registered owner wallet');
          const { PROMOTIONS_ROUTER_ABI } = await import('./promotions.mjs?v=20261126-eth-gifts');
          const result = await settlePinnerReceipt({ record, router: new w.ethers.Contract(state.routerAddress, PROMOTIONS_ROUTER_ABI, w.signer),
            signer: w.signer, owner: state.ownerWallet, hashReference: w.ethers.id,
            onStep: text => status(text) });
          await w.check();
          status(`${result.confirmed.length} pinner payments confirmed; ${result.skipped} already-paid entries skipped. Queue status refreshes within a minute.`);
        }, row, true);
        setPayrollBadge(pay, unpaid.length, `${unpaid.length} pinner payments require your wallet confirmation`);
      }
      receipts.append(row);
    }
    root.append(receipts);
  }
  async function run(action, payment = false) {
    if (busy || isBusy()) return;
    busy = true; setBusy(true);
    let message = '', failed = false;
    try {
      render();
      await action();
      message = line.textContent;
      failed = line.classList.contains('is-error');
    } catch (error) {
      failed = true; message = `${error.shortMessage || error.message}. ${payment
        ? 'Inspect wallet receipts before retrying a payment.'
        : 'Node setup, checks and approval use message signatures, not payments. Fix the failed step before retrying.'}`;
    } finally {
      busy = false; setBusy(false);
      try { state = await fetchPinnerState({ fetchImpl }); }
      catch (error) { failed = true; message = `${message} Status refresh failed: ${error.message}`; }
      render(); status(message, failed);
      doc.dispatchEvent(new CustomEvent('payroll-updated'));
    }
  }
  async function load() {
    if (busy) return;
    try {
      if (enrollment) void discordStatus().then(() => { if (!busy && state) render(); });
      state = await fetchPinnerState({ fetchImpl }); render();
    }
    catch (error) {
      state = undefined; onMusicState(null); delete root.dataset.payrollAttention;
      root.textContent = `Pinner rewards unavailable: ${error.message}`;
    }
  }
  return { load };
}

let payrollView;
export async function loadPinnerPayroll(doc = document, options = {}) {
  const root = doc.getElementById('payroll-pinner-rewards');
  if (!root) return;
  if (payrollView?.root !== root) payrollView = { root, view: createPinnerRewardsView({ root, ...options }) };
  const current = payrollView;
  current.loading ||= current.view.load().finally(() => { current.loading = null; });
  await current.loading;
}
