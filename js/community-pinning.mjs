import { pinCommunityManifest } from './pinner-rewards.mjs';
import { createPinnerRewardsView } from './pinner-rewards-ui.mjs?v=20261204-ipfs-canopy';
import { createPinnerNetworkView, monthlyPinnerCost } from './pinner-network-view.mjs?v=20261204-ipfs-canopy';
import { initPinnerBanner } from './pinner-canopy-banner.mjs?v=20261204-ipfs-canopy';
import { infoTip } from './pinner-tip.mjs?v=20261129-pinner-auto';

export function initCommunityPinning({ fetchImpl = fetch } = {}) {
  const dialog = document.getElementById('community-pin-dialog');
  if (!dialog) return;
  const summary = document.getElementById('community-pin-summary');
  const progress = document.getElementById('community-pin-progress');
  const start = document.getElementById('community-pin-start');
  const key = document.getElementById('community-pin-key');
  const keyLabel = document.getElementById('community-pin-key-label');
  const rewardStatus = document.getElementById('community-pin-rewards-status');
  let manifest = null;
  let busy = false;
  const rewardsRoot = document.getElementById('community-pinner-rewards');
  const networkRoot = document.getElementById('community-pinner-network');
  const banner = initPinnerBanner(dialog.querySelector('.pinner-canopy-head'));
  const celebrated = new Set();
  const fuel = () => { if (dialog.open) void banner.fuel(dialog); };
  const network = networkRoot ? createPinnerNetworkView({ root: networkRoot, fetchImpl, onLoad: ({ mineHealth }) => {
    const verified = mineHealth === 'verified';
    banner.setConnected(verified);
    const key = window._wallet?.address?.toLowerCase();
    if (verified && key && !celebrated.has(key)) { celebrated.add(key); fuel(); }
  } }) : null;
  document.addEventListener('pinner-node-joined', fuel);
  const pages = [...dialog.querySelectorAll('[data-pinner-page]')];
  const showPage = name => {
    pages.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.pinnerPage === name)));
    dialog.querySelectorAll('[data-pinner-panel]').forEach(panel => { panel.hidden = panel.dataset.pinnerPanel !== name; });
  };
  pages.forEach(button => button.addEventListener('click', () => {
    showPage(button.dataset.pinnerPage);
    if (button.dataset.pinnerPage === 'mine') void rewardsView?.load();
  }));
  const tips = [['community-pin-pinata-tip', 'A voluntary extra copy in your own Pinata account. It helps the archive but is not a reward node.'],
    ['community-pin-setup-tip', 'Automatic local setup and a connectivity check: run node discord-bot/community-pinner-client.js --setup from your clone. It backs up your configuration first. Your router may still need permission; never expose port 5001.'],
    ['pinner-cost-tip', 'Optional 30-day estimate. Enter the extra power used for pinning, not your whole computer if it already runs. Rates stay in this tab.']];
  for (const [id, text] of tips) document.getElementById(id)?.replaceChildren(infoTip(document, text));
  const refresh = document.getElementById('community-pinner-network-refresh');
  refresh?.addEventListener('click', async () => {
    refresh.classList.add('is-spinning');
    try { await Promise.all([loadManifest(), network?.load(), rewardsView?.load()]); }
    finally { refresh.classList.remove('is-spinning'); updateProvider(); }
  });
  document.getElementById('pinner-cost-form')?.addEventListener('submit', event => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const output = document.getElementById('pinner-cost-result');
    try {
      const cost = monthlyPinnerCost({ watts: values.get('watts'), hoursPerDay: values.get('hours'),
        pricePerKwh: values.get('rate'), hosting: values.get('hosting') });
      output.textContent = `About $${cost.toFixed(2)} / 30 days, excluding hardware, storage and bandwidth charges. Rewards fluctuate; profit is not guaranteed.`;
    } catch (error) { output.textContent = error.message; }
  });
  const rewardsView = rewardsRoot ? createPinnerRewardsView({ root: rewardsRoot, enrollment: true, fetchImpl,
    isBusy: () => busy, setBusy: value => { busy = value; updateProvider(); } }) : null;
  const provider = () => document.querySelector('[name="community-pin-provider"]:checked')?.value || 'local';

  async function loadManifest() {
    manifest = null;
    start.disabled = true;
    summary.textContent = 'Loading manifest…';
    const service = (window.DecentConfig?.ipfsUploadServiceUrl || '').replace(/\/$/, '');
    if (!service) { summary.textContent = 'Community pin manifest is not configured.'; return; }
    try {
      const response = await fetchImpl(`${service}/api/pinners/manifest`, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || `HTTP ${response.status}`);
      if (value.schemaVersion !== 1 || !Array.isArray(value.entries)) throw new Error('Invalid pin manifest');
      manifest = value;
      summary.textContent = `${value.entryCount} CIDs · songs, albums, playlist`;
      rewardStatus.textContent = value.rewardStatus === 'active' ? '' : `Pinner reward status: ${value.rewardStatus}.`;
      start.disabled = !value.entryCount;
    } catch (error) { summary.textContent = `Manifest unavailable: ${error.message}`; }
  }

  function updateProvider() {
    const pinata = provider() === 'pinata';
    key.hidden = !pinata;
    keyLabel.hidden = !pinata;
    start.textContent = pinata ? 'Pin to my Pinata' : 'Pin to IPFS Desktop';
    start.disabled = busy || !manifest?.entryCount || (pinata && !key.value.trim());
  }

  document.querySelectorAll('[name="community-pin-provider"]').forEach(input => input.addEventListener('change', updateProvider));
  key.addEventListener('input', updateProvider);
  window.addEventListener('open-community-pinning', async event => {
    showPage(event.detail?.page === 'mine' ? 'mine' : 'network');
    if (!dialog.open) dialog.showModal();
    await Promise.all([loadManifest(), network?.load(), rewardsView?.load()]);
    updateProvider();
  });
  document.getElementById('community-pin-cancel').addEventListener('click', () => { key.value = ''; dialog.close(); updateProvider(); });
  start.addEventListener('click', async () => {
    if (!manifest || busy) return;
    busy = true;
    updateProvider();
    const selectedProvider = provider();
    const pinataJwt = selectedProvider === 'pinata' ? key.value.trim() : '';
    try {
      const result = await pinCommunityManifest({ manifest, provider: selectedProvider, pinataJwt,
        ipfsApiUrl: window.DecentConfig?.ipfsApiUrl || 'http://127.0.0.1:5001', fetchImpl,
        onProgress: ({ completed, total }) => { progress.textContent = `Pinned ${completed} of ${total} CIDs…`; } });
      progress.textContent = `Pinned ${result.successes.length} of ${manifest.entryCount}. ${result.failures.length ? `${result.failures.length} could not be pinned; try again later.` : 'All selected CIDs are pinned.'}`;
      if (result.successes.length && !result.failures.length) fuel();
      rewardStatus.textContent = 'Your pins add a community copy. Only joined, approved nodes with qualifying independent checks earn weekly awards.';
    } catch (error) { progress.textContent = error.message; }
    finally { key.value = ''; busy = false; updateProvider(); }
    await rewardsView?.load();
    await network?.load();
  });
  for (const event of ['wallet-connected', 'wallet-disconnected', 'creator-discord-linked']) document.addEventListener(event, () => {
    if (dialog.open) { void rewardsView?.load(); void network?.load(); }
  });
  dialog.addEventListener('close', () => { key.value = ''; });
  updateProvider();
}

if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', () => initCommunityPinning(), { once: true });
