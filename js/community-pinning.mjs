import { pinCommunityManifest } from './pinner-rewards.mjs';
import { createPinnerRewardsView } from './pinner-rewards-ui.mjs?v=20261130-music-ready';
import { createPinnerNetworkView } from './pinner-network-view.mjs?v=20261130-station-inbox';
import { initPinnerBanner } from './pinner-canopy-banner.mjs?v=20261205-pinner-calc';
import { createPinnerCalculator } from './pinner-calculator.mjs?v=20261205-pinner-calc';
import { infoTip } from './pinner-tip.mjs?v=20261205-pinner-calc';

export function initCommunityPinning({ fetchImpl = fetch } = {}) {
  const dialog = document.getElementById('community-pin-dialog');
  if (!dialog) return;
  const summary = document.getElementById('community-pin-summary');
  const progress = document.getElementById('community-pin-progress');
  const start = document.getElementById('community-pin-start');
  const key = document.getElementById('community-pin-key');
  const keyLabel = document.getElementById('community-pin-key-label');
  const rewardStatus = document.getElementById('community-pin-rewards-status');
  const copy = document.getElementById('pinner-music-step');
  const manage = document.getElementById('pinner-manage-pins');
  const copyLabel = document.getElementById('pinner-copy-label');
  let manifest = null;
  let busy = false;
  const rewardsRoot = document.getElementById('community-pinner-rewards');
  const networkRoot = document.getElementById('community-pinner-network');
  const banner = initPinnerBanner(dialog.querySelector('.pinner-canopy-head'));
  const celebrated = new Set();
  const calcRoot = document.getElementById('pinner-page-cost');
  const calculator = calcRoot ? createPinnerCalculator({ root: calcRoot }) : null;
  const fuel = () => { if (dialog.open) void banner.fuel(dialog); };
  let recheckTimer;
  const refreshStanding = () => {
    if (dialog.open && !document.hidden) {
      if (busy) recheckTimer = setTimeout(refreshStanding, 15000);
      else { void network?.load(); void rewardsView?.load(); }
    }
  };
  const network = networkRoot ? createPinnerNetworkView({ root: networkRoot, fetchImpl, onLoad: ({ mineHealth, state }) => {
    calculator?.update(state);
    const verified = mineHealth === 'verified';
    banner.setConnected(verified);
    const key = window._wallet?.address?.toLowerCase();
    if (verified && key && !celebrated.has(key)) { celebrated.add(key); fuel(); }
    clearTimeout(recheckTimer);
    const mine = state.participants.find(node => node.wallet === key && node.status === 'active');
    const due = Date.parse(mine?.nextCheckAt);
    if (dialog.open && Number.isFinite(due)) recheckTimer = setTimeout(refreshStanding, Math.max(60000, due - Date.now() + 15000));
  } }) : null;
  document.addEventListener('pinner-node-joined', fuel);
  const pages = [...dialog.querySelectorAll('[data-pinner-page]')];
  const showPage = name => {
    pages.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.pinnerPage === name)));
    dialog.querySelectorAll('[data-pinner-panel]').forEach(panel => { panel.hidden = panel.dataset.pinnerPanel !== name; });
    dialog.scrollTop = 0;
  };
  pages.forEach(button => button.addEventListener('click', () => {
    showPage(button.dataset.pinnerPage);
    if (button.dataset.pinnerPage === 'mine') void rewardsView?.load();
  }));
  const tips = [['community-pin-music-tip', ['Required to earn: the verifier spot-checks that your node serves random songs from this list. Joining only pins your private ownership marker, so pin the music too and keep IPFS Desktop running.',
      'Run it again after new music is released so your copy stays complete.']],
    ['community-pin-pinata-tip', 'Optional: an extra copy in your own Pinata account. It is not rewarded because the shared archive already lives on Pinata, so it adds little independent protection. Your own node is what earns.'],
    ['community-pin-setup-tip', 'Automatic local setup and a connectivity check: run node discord-bot/community-pinner-client.js --setup from your clone. It backs up your configuration first. Your router may still need permission; never expose port 5001.'],
  ];
  for (const [id, text] of tips) document.getElementById(id)?.replaceChildren(infoTip(document, text));
  const refresh = document.getElementById('community-pinner-network-refresh');
  refresh?.addEventListener('click', async () => {
    refresh.classList.add('is-spinning');
    try { await Promise.all([loadManifest(), network?.load(), rewardsView?.load()]); }
    finally { refresh.classList.remove('is-spinning'); updateProvider(); }
  });
  const rewardsView = rewardsRoot ? createPinnerRewardsView({ root: rewardsRoot, enrollment: true, fetchImpl,
    onMusicState: music => {
      copy.hidden = !music;
      if (!music) return;
      if (copy.classList.contains('is-managed') !== music.manage) manage.open = !music.manage;
      copy.classList.toggle('is-managed', music.manage);
      copy.classList.toggle('is-verified', music.verified);
      manage.querySelector('summary').hidden = !music.manage;
      copyLabel.textContent = music.manage ? music.label : 'Pin the music';
    },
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
    start.textContent = pinata ? 'Back up to my Pinata' : 'Pin music to my node';
    start.disabled = busy || !manifest?.entryCount || (pinata && !key.value.trim());
  }

  document.querySelectorAll('[name="community-pin-provider"]').forEach(input => input.addEventListener('change', updateProvider));
  key.addEventListener('input', updateProvider);
  window.addEventListener('open-community-pinning', async event => {
    showPage(['mine', 'cost'].includes(event.detail?.page) ? event.detail.page : 'network');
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
      if (result.successes.length && !result.failures.length) {
        const wallet = window._wallet?.address?.toLowerCase();
        if (wallet && selectedProvider === 'local') try { localStorage.setItem(`pinner-music-pinned:${wallet}`, new Date().toISOString()); } catch {}
        fuel();
      }
      rewardStatus.textContent = 'Your pins add a community copy. Only approved nodes that pass enough independent checks earn a weekly share.';
    } catch (error) { progress.textContent = error.message; }
    finally { key.value = ''; busy = false; updateProvider(); }
    await rewardsView?.load();
    await network?.load();
  });
  for (const event of ['wallet-connected', 'wallet-disconnected', 'creator-discord-linked']) document.addEventListener(event, () => {
    if (dialog.open) { void rewardsView?.load(); void network?.load(); }
  });
  document.addEventListener('visibilitychange', refreshStanding);
  window.addEventListener('online', refreshStanding);
  dialog.addEventListener('close', () => { clearTimeout(recheckTimer); key.value = ''; });
  updateProvider();
  const params = new URLSearchParams(window.location.search);
  if (params.has('pinning')) {
    const page = params.get('pinning');
    params.delete('pinning');
    const query = params.toString();
    window.history?.replaceState?.(null, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
    window.dispatchEvent(new CustomEvent('open-community-pinning', { detail: { page } }));
  }
}

if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', () => initCommunityPinning(), { once: true });
