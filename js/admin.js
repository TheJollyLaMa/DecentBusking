// js/admin.js?v=20261030-ad-cutoff — DecentBusking
//
// Admin panel: lets the DEFAULT_ADMIN_ROLE holder grant MINTER_ROLE or
// DEFAULT_ADMIN_ROLE to a specified wallet address via the DecentNFT contract.
//
// The panel is opened by dispatching a custom "open-admin" DOM event (wired up
// from header-admin-inject.js).  It follows the same architecture as payroll.js.

import { renderPlaylistShowPreview } from './admin-radio-playlists.mjs?v=20261116-longform';
import { fetchMintQueue, clearMintQueueAuthorization, pinQueuedMint, resolveMintArtwork, resolveBatchMintArtwork, mintPreparedProductsBatch, splitMintBatches, PRODUCT_BATCH_ABI } from './admin-mint-queue.js?v=20261222-worker-pin';
import { createBrowserIpfsUploader } from './ipfs-upload.js?v=20261015-mime-sniff';
import { reportMintCompletion } from './mint-reconciliation.js';
import { addNFTToSpace } from './space.js?v=20261030-ad-cutoff';
import { completeArtworkUpdateRequest, rejectArtworkUpdateRequest } from './artwork-update.mjs';
import { completeCreatorSplitProposal, fetchCreatorSplitProposal, rejectCreatorSplitProposal } from './creator-split-proposal.mjs?v=20261025-song-splits';
import { isAdminWallet } from './admin-access.mjs';
import { buildRadioScheduleAuthorizationMessage, newYorkInputToUtc, utcToNewYorkInput } from './radio-schedule-ui.mjs?v=20261025-community-reminder';
import { defaultRadioSchedule, upsertLivePerformanceEvent, validateWeeklyScheduleOverrides, cancelLivePerformanceEvent } from './radio-schedule.mjs?v=20261116-longform';
import { mountRadioProgrammingCalendar } from './radio-programming-calendar.mjs?v=20261201-cal-announce';
import { renderAdminRadioAnnouncements, requestRadioAnnouncement } from './admin-radio-announcements.mjs?v=20261201-cal-announce';
import { removeDevertCampaign } from './devert-campaigns.mjs';
import { renderWallet } from './wallet-label.mjs';
import { renderCreatorSplitPie } from './creator-split-pie.mjs?v=20261123-split-admin-pies';
import { WATCH_PARTY_V2_ESCROW_ABI, validWatchPartyRate } from './watch-party-booking.mjs';
import { ensureBaseNetwork } from './base-chain.mjs';
import { describeAdSale } from './ad-sale.mjs?v=20261217-agency';
import { mintPooledAd } from './ad-sale-mint.mjs?v=20261217-agency';

const ROLE_GRANT_ABI = [
  'function DEFAULT_ADMIN_ROLE() view returns (bytes32)',
  'function MINTER_ROLE() view returns (bytes32)',
  'function hasRole(bytes32 role, address account) view returns (bool)',
  'function grantRole(bytes32 role, address account) external',
  'function registerToken(uint256 maxSupply_, string calldata tokenURI_, uint8 kind_, address royaltyReceiver, uint96 royaltyFeeBps) external returns (uint256 tokenId)',
  'function mintProduct(address to, uint256 tokenId, uint256 amount) external',
  'event TokenRegistered(uint256 indexed tokenId, address indexed creator, uint256 maxSupply, uint8 kind, string uri)',
  ...PRODUCT_BATCH_ABI.slice(0, 1),
  PRODUCT_BATCH_ABI[2],
];
const DJUKE_SPLIT_ADMIN_ABI = [
  'function getSong(bytes32) view returns ((string audioURI,bool enabled,address[] recipients,uint16[] sharesBps))',
  'function configureSong(bytes32 songId,string audioURI,address[] recipients,uint16[] sharesBps)',
];

// ── DOM references (resolved after DOMContentLoaded) ─────────────────────────
let _modal, _radioModal, _connectedAddr, _roleSection,
  _targetAddr, _roleSelect, _statusEl, _grantBtn, _closeBtn,
  _mintSection, _mintQueueEl, _mintRefreshBtn, _mintSelectedBtn,
  _mintSelectAll, _mintStatusEl, _mintMoreBtn, _mintPendingBadge, _radioScheduleSection, _radioScheduleForm,
  _radioScheduleEventsEl, _radioScheduleStatusEl, _radioWeeklyForm;
let _adminSigner = null;
let _adminAddress = null;
let _mintQueue = [];
let _mintQueueOffset = 0;
let _mintQueueNextOffset = null;
let _mintQueueTotal = 0;
let _mintQueueLoading = false;
let _mintBusy = false;
let _adminOpen = false;
let _radioOpen = false;
let _radioSchedule = null;
let _programmingCalendar = null;
let _openRadioAnnouncement = null;
let _walletCheckId = 0;
let _watchPartyRateEscrow = null;
let _watchPartyRateSaving = false;
const _artworkPreviewUrls = new Map();
const AD_COVER_NOTE = '🎞️ A still from the cut becomes the cover. Choose a file or CID only to replace it.';
const _artworkPreviewGenerations = new Map();
let _artworkPreviewId = 0;
document.addEventListener('DOMContentLoaded', () => {
  _modal        = document.getElementById('admin-modal');
  _radioModal   = document.getElementById('radio-programming-modal');
  _connectedAddr = document.getElementById('admin-connected-addr');
  _roleSection  = document.getElementById('admin-role-section');
  _targetAddr   = document.getElementById('admin-target-addr');
  _roleSelect   = document.getElementById('admin-role-select');
  _statusEl     = document.getElementById('admin-status');
  _grantBtn     = document.getElementById('admin-grant-btn');
  _closeBtn     = document.getElementById('admin-close-btn');
  _mintSection  = document.getElementById('admin-mint-section');
  _mintQueueEl  = document.getElementById('admin-mint-queue');
  _mintRefreshBtn = document.getElementById('admin-mint-refresh-btn');
  _mintSelectedBtn = document.getElementById('admin-mint-selected-btn');
  _mintSelectAll = document.getElementById('admin-mint-select-all');
  _mintStatusEl = document.getElementById('admin-mint-status');
  _mintMoreBtn  = document.getElementById('admin-mint-more-btn');
  _mintPendingBadge = document.getElementById('admin-mint-pending-badge');
  _radioScheduleSection = document.getElementById('admin-radio-schedule');
  _radioScheduleForm = document.getElementById('admin-radio-schedule-form');
  _radioScheduleEventsEl = document.getElementById('admin-radio-schedule-events');
  _radioScheduleStatusEl = document.getElementById('admin-radio-schedule-status');
  _radioWeeklyForm = document.getElementById('admin-radio-weekly-form');

  if (!_modal) return; // guard: panel HTML not present

  _grantBtn?.addEventListener('click', _grantRole);
  _closeBtn?.addEventListener('click', _closeModal);
  document.getElementById('radio-programming-close-btn')?.addEventListener('click', _closeModal);
  _radioModal?.addEventListener('close', () => {
    if (_radioOpen && !_radioModal.open) _closeModal();
  });
  _radioModal?.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    _closeModal();
  });
  _radioModal?.addEventListener('click', event => {
    if (event.target !== _radioModal) return;
    const bounds = _radioModal.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) _closeModal();
  });
  _mintRefreshBtn?.addEventListener('click', () => _loadMintQueue({ reset: true }));
  _mintSection?.addEventListener('toggle', () => {
    if (_mintSection.open && _adminOpen && _adminSigner && _adminAddress) void _loadMintQueue();
  });
  document.getElementById('admin-devert-refresh')?.addEventListener('click', _loadDevertCampaigns);
  _mintMoreBtn?.addEventListener('click', () => _loadMintQueue({ reset: false }));
  document.getElementById('admin-radio-schedule-refresh')?.addEventListener('click',
    () => Promise.all([_loadRadioSchedule(), _loadWatchPartyRate()]));
  document.getElementById('admin-watch-party-rate')?.addEventListener('submit', _saveWatchPartyRate);
  document.getElementById('admin-radio-event-reset')?.addEventListener('click', _resetRadioScheduleForm);
  _radioWeeklyForm?.addEventListener('submit', _saveRadioWeeklySchedule);
  _radioScheduleForm?.addEventListener('submit', _saveRadioScheduleEvent);
  _radioScheduleForm?.addEventListener('input', () => renderPlaylistShowPreview(_radioSchedule));
  document.getElementById('admin-radio-event-type')?.addEventListener('change', event => {
    if (event.target.value === 'playlist_show') document.getElementById('admin-radio-event-title').value = 'Songs Awaiting Your Vote';
    renderPlaylistShowPreview(_radioSchedule);
  });
  _radioScheduleEventsEl?.addEventListener('click', event => {
    const edit = event.target.closest('[data-radio-event-edit]');
    const cancel = event.target.closest('[data-radio-event-cancel]');
    if (edit) _editRadioScheduleEvent(edit.dataset.radioEventEdit);
    if (cancel) _cancelRadioScheduleEvent(cancel.dataset.radioEventCancel);
  });
  _mintSelectedBtn?.addEventListener('click', _mintSelected);
  _mintSelectAll?.addEventListener('change', () => {
    _mintQueueEl?.querySelectorAll('.admin-mint-check').forEach((checkbox) => {
      checkbox.checked = _mintSelectAll.checked;
    });
  });
  _mintQueueEl?.addEventListener('click', (event) => {
    const approve = event.target.closest('.admin-mint-one, .admin-artwork-approve, .admin-split-approve');
    const reject = event.target.closest('.admin-artwork-reject, .admin-split-reject');
    if (approve) _processQueue([Number(approve.dataset.index)]);
    if (reject) {
      const track = _mintQueue[Number(reject.dataset.index)];
      if (track?.requestType === 'split-update') _rejectCreatorSplitUpdate(Number(reject.dataset.index));
      else _rejectArtworkUpdate(Number(reject.dataset.index));
    }
  });
  _mintQueueEl?.addEventListener('change', event => {
    if (event.target.matches('.admin-artwork, .admin-artwork-cid')) _updateArtworkPreview(Number(event.target.dataset.index));
  });

  // Close on backdrop click
  _modal.addEventListener('click', e => {
    if (e.target === _modal) _closeModal();
  });

  // Listen for the open event dispatched by the header inject script
  document.addEventListener('open-admin', _openModal);
  document.addEventListener('open-radio-programming', () => _openModal({ detail: { section: 'radio-programming' } }));
  document.addEventListener('promotions-changed', () => { if (_radioOpen) void _loadRadioSchedule(); });
  document.addEventListener('wallet-connected', () => {
    _resetAdminWallet();
    if (_adminOpen) _connectWallet();
  });
  document.addEventListener('wallet-disconnected', () => {
    _resetAdminWallet();
    if (_adminOpen) _setStatus('Connect your wallet in the header to use admin tools.');
  });
  document.addEventListener('mint-queue-count-updated', event => _setMintPendingCount(event.detail?.count));
});

// ── Open / Close ──────────────────────────────────────────────────────────────
async function _openModal(event) {
  if (!isAdminWallet()) return;
  _closeModal();
  _resetAdminWallet();
  _radioOpen = event?.detail?.section === 'radio-programming';
  _connectedAddr = document.getElementById(_radioOpen ? 'radio-programming-connected-addr' : 'admin-connected-addr');
  _statusEl = document.getElementById(_radioOpen ? 'radio-programming-status' : 'admin-status');
  _adminOpen = true;
  if (_radioOpen) _radioModal.showModal();
  else _modal?.classList.remove('hidden');
  _setStatus('Verifying your admin wallet...');
  await _connectWallet();
}

function _closeModal() {
  _adminOpen = false;
  _radioOpen = false;
  ++_walletCheckId;
  if (_mintSection) _mintSection.open = false;
  _modal?.classList.add('hidden');
  _radioModal?.close();
  _setStatus('');
}

// ── Connect Wallet ────────────────────────────────────────────────────────────
async function _connectWallet() {
  const wallet = window._wallet;
  if (!isAdminWallet(wallet?.address)) {
    _resetAdminWallet();
    _closeModal();
    return;
  }
  if (!wallet?.signer || !wallet.address) {
    _resetAdminWallet();
    _setStatus('Connect your wallet in the header to use admin tools.');
    return;
  }

  const checkId = ++_walletCheckId;
  try {
    const signer = wallet.signer;
    const address = wallet.address;
    const cfg = window.DecentConfig || {};

    if (wallet.chainId !== (cfg.chainId || 8453)) {
      _resetAdminWallet();
      _setStatus(`⚠️ Switch MetaMask to ${cfg.chainName || 'Base Mainnet'} before using admin tools.`, true);
      return;
    }

    renderWallet(_connectedAddr, address);

    // Check that connected wallet is DEFAULT_ADMIN_ROLE on the contract
    const contract = new ethers.Contract(cfg.contractAddress, ROLE_GRANT_ABI, signer);
    const adminRole = await contract.DEFAULT_ADMIN_ROLE();
    const isAdmin   = await contract.hasRole(adminRole, address);
    if (checkId !== _walletCheckId || !_adminOpen) return;

    if (!isAdmin) {
      _resetAdminWallet();
      _setStatus(
        '⛔ Your wallet does not hold DEFAULT_ADMIN_ROLE on this contract and cannot grant roles.',
        true,
      );
      return;
    }

    _adminSigner = signer;
    _adminAddress = address;
    _setStatus('');
    if (_radioOpen) {
      _radioScheduleSection?.classList.remove('hidden');
      await Promise.all([_loadRadioSchedule(), _loadWatchPartyRate()]);
      return;
    }
    document.getElementById('admin-connected-role')?.removeAttribute('hidden');
    _mintSection?.classList.remove('hidden');
    _roleSection?.classList.remove('hidden');
    document.getElementById('admin-devert-campaigns')?.classList.remove('hidden');
    await _loadDevertCampaigns();
  } catch (err) {
    if (checkId === _walletCheckId) _setStatus(`❌ ${err.message || 'Wallet verification failed'}`, true);
  }
}

function _resetAdminWallet() {
  ++_walletCheckId;
  clearMintQueueAuthorization();
  _adminSigner = null;
  _adminAddress = null;
  _watchPartyRateEscrow = null;
  _watchPartyRateSaving = false;
  const rateForm = document.getElementById('admin-watch-party-rate');
  if (rateForm) rateForm.hidden = true;
  _mintQueue = [];
  _mintQueueOffset = 0;
  _mintQueueNextOffset = null;
  _mintQueueTotal = 0;
  _mintQueueLoading = false;
  if (_mintMoreBtn) _mintMoreBtn.classList.add('hidden');
  renderWallet(_connectedAddr, '');
  document.getElementById('admin-connected-role')?.setAttribute('hidden', '');
  if (_mintSection) _mintSection.open = false;
  _mintQueueEl?.replaceChildren();
  if (!isAdminWallet()) _setMintPendingCount(0);
  _mintSection?.classList.add('hidden');
  _roleSection?.classList.add('hidden');
  _radioScheduleSection?.classList.add('hidden');
  _radioSchedule = null;
  _programmingCalendar?.destroy();
  _programmingCalendar = null;
  _openRadioAnnouncement = null;
  document.getElementById('admin-programming-calendar')?.replaceChildren();
  document.getElementById('admin-devert-campaigns')?.classList.add('hidden');
  document.getElementById('admin-devert-list')?.replaceChildren();
  _radioScheduleEventsEl?.replaceChildren();
  _radioScheduleSection?.querySelector('[data-radio-announcements]')?.remove();
}

async function _loadDevertCampaigns() {
  const status = document.getElementById('admin-devert-status');
  const list = document.getElementById('admin-devert-list');
  if (!_adminSigner || !list || !status) return;
  const checkId = _walletCheckId;
  const signer = _adminSigner;
  status.textContent = 'Loading confirmed campaigns...';
  try {
    const service = window.DecentConfig?.ipfsUploadServiceUrl;
    if (!service) throw new Error('Radio service is not configured');
    const response = await fetch(`${service.replace(/\/$/, '')}/api/devert`, { cache: 'no-store' });
    const snapshot = await response.json();
    if (!response.ok) throw new Error(snapshot.error || 'Campaigns could not be loaded');
    if (checkId !== _walletCheckId || !_adminOpen) return;
    list.replaceChildren();
    const campaigns = snapshot.campaigns.filter(campaign => Date.parse(campaign.startedAt) <= Date.now() &&
      Date.now() < Date.parse(campaign.expiresAt));
    for (const campaign of campaigns) {
      const item = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = `${campaign.title} (#${campaign.campaignId}) - ${campaign.advertiser} - ${
        campaign.removed ? 'removed; paid term ends' : 'active until'} ${new Date(campaign.expiresAt).toLocaleString()} `;
      item.append(label);
      if (!campaign.removed) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = 'Remove from playback';
        button.addEventListener('click', async () => {
          if (checkId !== _walletCheckId || !window.confirm('Remove this campaign from both radio players? No refund; its paid term remains unchanged.')) return;
          button.disabled = true;
          status.textContent = 'Sign the removal request in your wallet...';
          try {
            await removeDevertCampaign({ service, signer, campaignId: campaign.campaignId });
            await _loadDevertCampaigns();
          } catch (error) {
            status.textContent = `Removal failed: ${error.message}`;
            button.disabled = false;
          }
        });
        item.append(button);
      }
      list.append(item);
    }
    status.textContent = campaigns.length ? `${campaigns.length} campaign(s) within their paid term.` : 'No campaigns within their paid term.';
  } catch (error) {
    if (checkId === _walletCheckId) status.textContent = `Campaigns unavailable: ${error.message}`;
  }
}

function _setMintPendingCount(count) {
  if (!_mintPendingBadge) return;
  const value = Number.isSafeInteger(count) && count > 0 ? count : 0;
  _mintPendingBadge.textContent = value > 0 ? String(value) : '';
  _mintPendingBadge.hidden = value <= 0;
  _mintPendingBadge.classList.toggle('is-pending', value > 0);
  _mintPendingBadge.title = `${value} pending NFT requests`;
  _mintPendingBadge.setAttribute('aria-label', _mintPendingBadge.title);
}

async function _loadRadioSchedule() {
  if (!_adminSigner || !_adminAddress) return;
  const checkId = _walletCheckId;
  _setRadioScheduleStatus('Loading the shared radio calendar…');
  try {
    const service = window.DecentConfig?.ipfsUploadServiceUrl;
    if (!service) throw new Error('The radio service is not configured');
    const response = await fetch(`${service.replace(/\/$/, '')}/api/radio/schedule`, { cache: 'no-store' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || `Schedule unavailable (${response.status})`);
    if (checkId !== _walletCheckId) return;
    try {
      const promotionsResponse = await fetch(`${service.replace(/\/$/, '')}/api/promotions`, { cache: 'no-store' });
      const promotions = await promotionsResponse.json();
      payload.promotionEvents = promotionsResponse.ok ? (promotions.campaigns || [])
        .filter(campaign => ['draft', 'published', 'paused', 'closed'].includes(campaign.status))
        .map(campaign => ({ id: campaign.id, title: campaign.title, status: campaign.status,
          startUtc: campaign.startsAt, endUtc: campaign.endsAt, remainingAwards: campaign.remainingAwards, campaign })) : [];
      if (!promotionsResponse.ok) payload.promotionEventsError = promotions.error || `Promotions unavailable (${promotionsResponse.status})`;
    } catch (error) {
      payload.promotionEvents = [];
      payload.promotionEventsError = error.message;
    }
    if (checkId !== _walletCheckId) return;
    _radioSchedule = payload;
    renderPlaylistShowPreview(payload);
    _populateRadioWeeklyForm(payload.schedule || defaultRadioSchedule(payload.weeklySchedule));
    _renderRadioScheduleEvents();
    _setRadioScheduleStatus(payload.ready ? 'Shared calendar loaded. Times below use America/New_York.' : 'Calendar is read-only until durable Pinata storage is available.', !payload.ready);
    const saveButton = document.getElementById('admin-radio-event-save');
    if (saveButton) saveButton.disabled = payload.ready !== true;
    const weeklyButton = document.getElementById('admin-radio-weekly-save');
    if (weeklyButton) weeklyButton.disabled = payload.ready !== true;
  } catch (error) {
    if (checkId === _walletCheckId) _setRadioScheduleStatus(`❌ ${error.message}`, true);
  }
}

function _showWatchPartyRateStatus(text, error = false) {
  const status = document.getElementById('admin-watch-party-rate-status');
  status.textContent = text;
  status.classList.toggle('error', error);
}

async function _loadWatchPartyRate() {
  const form = document.getElementById('admin-watch-party-rate');
  const cfg = window.DecentConfig;
  const address = cfg?.watchPartyEscrowAddress;
  const signer = _adminSigner;
  const checkId = _walletCheckId;
  if (!form || !_radioOpen || !signer || !/^0x[0-9a-f]{40}$/i.test(address || '') || _watchPartyRateSaving) return;
  const field = document.getElementById('admin-watch-party-rate-units');
  const save = document.getElementById('admin-watch-party-rate-save');
  _watchPartyRateEscrow = null;
  form.hidden = false;
  field.disabled = save.disabled = true;
  field.value = '';
  _showWatchPartyRateStatus('Reading the active Base escrow…');
  try {
    const response = await fetch(`${cfg.ipfsUploadServiceUrl.replace(/\/$/, '')}/api/watch-party/bookings`, { cache: 'no-store' });
    const data = await response.json();
    if (checkId !== _walletCheckId) return;
    if (!response.ok) throw new Error(data.error || 'Watch party pricing unavailable');
    if (data.escrowAddress?.toLowerCase() !== address.toLowerCase()) throw new Error('The site and worker are not on the same escrow yet.');
    if (data.pricingVersion !== 2) {
      _showWatchPartyRateStatus('The current escrow has a fixed rate. Editing opens after the escrow upgrade.');
      return;
    }
    const escrow = new ethers.Contract(address, WATCH_PARTY_V2_ESCROW_ABI, signer);
    const [owner, rate, version] = await Promise.all([escrow.owner(), escrow.unitPrice(), escrow.pricingVersion()]);
    if (checkId !== _walletCheckId) return;
    if (Number(version) !== 2 || !validWatchPartyRate(Number(rate))) throw new Error('Could not verify the active escrow price.');
    field.value = ethers.formatUnits(rate, 6);
    if (owner.toLowerCase() !== _adminAddress.toLowerCase()) {
      _showWatchPartyRateStatus('Only the escrow owner can change this rate.');
      return;
    }
    _watchPartyRateEscrow = escrow;
    field.disabled = save.disabled = false;
    _showWatchPartyRateStatus('Changes apply only to new bookings.');
  } catch (error) {
    if (checkId === _walletCheckId) _showWatchPartyRateStatus(error.shortMessage || error.message, true);
  }
}

async function _saveWatchPartyRate(event) {
  event.preventDefault();
  const escrow = _watchPartyRateEscrow;
  const signer = _adminSigner;
  const checkId = _walletCheckId;
  if (!_radioOpen || !escrow || !signer || _watchPartyRateSaving) return;
  const field = document.getElementById('admin-watch-party-rate-units');
  const save = document.getElementById('admin-watch-party-rate-save');
  _watchPartyRateSaving = field.disabled = save.disabled = true;
  try {
    const text = field.value.trim();
    if (!/^(?:\d{1,4}(?:\.\d{1,6})?|\.\d{1,6})$/.test(text)) throw new Error('Enter a positive USDC rate with up to six decimals.');
    const rate = ethers.parseUnits(text, 6);
    if (!validWatchPartyRate(Number(rate))) throw new Error('Enter a rate from 0.000001 to 4294.967295 USDC.');
    await ensureBaseNetwork(signer.provider);
    const previous = await escrow.unitPrice();
    if (checkId !== _walletCheckId || signer !== _adminSigner) return;
    if (rate === previous) { _showWatchPartyRateStatus('That rate is already active.'); return; }
    _showWatchPartyRateStatus('Confirm the rate update in your wallet.');
    const tx = await escrow.setUnitPrice(rate);
    if (checkId === _walletCheckId) _showWatchPartyRateStatus('Waiting for Base confirmation…');
    const receipt = await tx.wait();
    if (receipt?.status !== 1) throw new Error('Price update did not confirm.');
    const confirmed = await escrow.unitPrice({ blockTag: receipt.blockNumber });
    if (confirmed !== rate) throw new Error('The new rate could not be confirmed. Refresh before retrying.');
    if (checkId !== _walletCheckId) return;
    field.value = ethers.formatUnits(confirmed, 6);
    _showWatchPartyRateStatus(`New bookings: ${field.value} USDC per 5 minutes.`);
  } catch (error) {
    if (checkId === _walletCheckId) _showWatchPartyRateStatus(error.shortMessage || error.message, true);
  } finally {
    if (checkId === _walletCheckId) _watchPartyRateSaving = field.disabled = save.disabled = false;
  }
}

function _populateRadioWeeklyForm(schedule) {
  const slots = [
    ['friday-top10-hype', 'admin-radio-top10-start', 'admin-radio-top10-end'],
    ['friday-live-performance', 'admin-radio-live-start', 'admin-radio-live-end'],
  ];
  for (const [id, startId, endId] of slots) {
    const show = schedule.find(item => item.id === id);
    for (const [elementId, selected, last] of [[startId, show?.startHourLocal ?? 20, 23], [endId, show?.endHourLocal ?? 21, 24]]) {
      const select = document.getElementById(elementId);
      if (!select) continue;
      select.replaceChildren();
      for (let hour = 0; hour <= last; hour++) {
        const suffix = hour >= 12 ? 'PM' : 'AM';
        const value = hour % 12 || 12;
        const option = document.createElement('option');
        option.value = String(hour);
        option.textContent = hour === 24 ? '12:00 AM (Saturday)' : `${value}:00 ${suffix}`;
        select.append(option);
      }
      select.value = String(selected);
    }
  }
}

function _renderRadioScheduleEvents() {
  const calendarRoot = document.getElementById('admin-programming-calendar');
  if (!_radioScheduleEventsEl) return;
  const signer = _adminSigner;
  const address = _adminAddress;
  const checkId = _walletCheckId;
  _openRadioAnnouncement = signer && address && _radioSchedule ? renderAdminRadioAnnouncements({
    anchor: _radioScheduleEventsEl, schedule: _radioSchedule,
    isCurrent: () => checkId === _walletCheckId && signer === _adminSigner,
    request: async (action, payload) => {
      if (checkId !== _walletCheckId || signer !== _adminSigner) throw new Error('Wallet changed; reopen the admin calendar');
      const result = await requestRadioAnnouncement({ serviceUrl: window.DecentConfig.ipfsUploadServiceUrl,
        signer, address, action, payload, isCurrent: () => checkId === _walletCheckId && signer === _adminSigner });
      if (checkId !== _walletCheckId || signer !== _adminSigner) throw new Error('Wallet changed; reopen the admin calendar');
      return result;
    },
  }) : null;
  if (calendarRoot && _radioSchedule) {
    if (!_programmingCalendar) _programmingCalendar = mountRadioProgrammingCalendar(calendarRoot, {
      getSchedule: () => _radioSchedule,
      save: _saveRadioSchedule,
      isCurrent: () => !!_adminSigner && !!_adminAddress,
      lookupYoutube: async link => {
        const response = await fetch(`${window.DecentConfig.ipfsUploadServiceUrl}/api/watch-party/youtube?url=${encodeURIComponent(link)}`);
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || 'YouTube lookup is unavailable');
        return body;
      },
      announceNow: event => {
        if (!_openRadioAnnouncement) throw new Error('Discord announcements are unavailable; refresh the calendar.');
        return _openRadioAnnouncement(event);
      },
    });
    else _programmingCalendar.refresh();
  }
  const now = Date.now();
  const events = (_radioSchedule?.events || []).filter(event => Date.parse(event.endUtc) > now)
    .sort((first, second) => Date.parse(first.startUtc) - Date.parse(second.startUtc));
  if (!events.length) {
    _radioScheduleEventsEl.innerHTML = '<li class="admin-schedule-empty">No active or upcoming events.</li>';
    return;
  }
  _radioScheduleEventsEl.innerHTML = events.map(event => {
    if (event.status === 'cancelled') return `<li class="admin-schedule-event"><div><strong>${_esc(event.title)} · Canceled</strong><span>${_esc(event.cancellationReason)}</span></div></li>`;
    const active = Date.parse(event.startUtc) <= now && now < Date.parse(event.endUtc);
    const date = value => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(value));
    return `<li class="admin-schedule-event"><div><strong>${_esc(event.title)}${event.type === 'playlist_show' ? ' · Playlist show' : ''}</strong><span>${date(event.startUtc)} – ${date(event.endUtc)} ET${active ? ' · LIVE NOW' : ''}</span></div><div class="admin-schedule-actions"><button class="admin-btn admin-btn-secondary" type="button" data-radio-event-edit="${_esc(event.id)}" aria-label="Edit ${_esc(event.title)}">Edit</button><button class="admin-btn admin-btn-secondary" type="button" data-radio-event-cancel="${_esc(event.id)}" aria-label="Cancel ${_esc(event.title)}">Cancel</button></div></li>`;
  }).join('');
}

function _editRadioScheduleEvent(eventId) {
  const event = _radioSchedule?.events?.find(item => item.id === eventId);
  if (!event || !_radioSchedule?.ready) return;
  document.getElementById('admin-radio-event-type').value = event.type || 'live_performance';
  document.getElementById('admin-radio-event-playlist').value = event.playlistId || 'songs-awaiting-your-vote';
  document.getElementById('admin-radio-event-id').value = event.id;
  document.getElementById('admin-radio-event-title').value = event.title;
  document.getElementById('admin-radio-event-start').value = utcToNewYorkInput(event.startUtc);
  document.getElementById('admin-radio-event-end').value = utcToNewYorkInput(event.endUtc);
  document.getElementById('admin-radio-event-save').textContent = 'Save event';
  renderPlaylistShowPreview(_radioSchedule);
  document.getElementById('admin-radio-event-title').focus();
}

function _resetRadioScheduleForm() {
  _radioScheduleForm?.reset();
  renderPlaylistShowPreview(_radioSchedule);
  const id = document.getElementById('admin-radio-event-id');
  if (id) id.value = '';
  const saveButton = document.getElementById('admin-radio-event-save');
  if (saveButton) saveButton.textContent = 'Schedule event';
}

async function _saveRadioScheduleEvent(event) {
  event.preventDefault();
  if (!_radioSchedule?.ready || !_adminSigner || !_adminAddress) return;
  try {
    const eventId = document.getElementById('admin-radio-event-id').value || crypto.randomUUID();
    const nextEvents = upsertLivePerformanceEvent(_radioSchedule.events || [], {
      id: eventId,
      type: document.getElementById('admin-radio-event-type').value,
      playlistId: document.getElementById('admin-radio-event-playlist').value,
      title: document.getElementById('admin-radio-event-title').value.trim(),
      startUtc: newYorkInputToUtc(document.getElementById('admin-radio-event-start').value),
      endUtc: newYorkInputToUtc(document.getElementById('admin-radio-event-end').value),
    });
    renderPlaylistShowPreview(_radioSchedule);
    const preview = document.getElementById('admin-radio-playlist-preview')?.textContent || '';
    if (preview.includes('Overlaps:') && !window.confirm(`${preview}\nSchedule this playlist show anyway?`)) return;
    await _saveRadioSchedule(nextEvents, _radioSchedule.weeklySchedule || {});
    _resetRadioScheduleForm();
  } catch (error) {
    _setRadioScheduleStatus(`❌ ${error.message}`, true);
  }
}

async function _saveRadioWeeklySchedule(event) {
  event.preventDefault();
  if (!_radioSchedule?.ready || !_adminSigner || !_adminAddress) return;
  try {
    const weeklySchedule = validateWeeklyScheduleOverrides({
      ..._radioSchedule.weeklySchedule,
      'friday-top10-hype': { weekday: 5,
        startHourLocal: Number(document.getElementById('admin-radio-top10-start').value),
        endHourLocal: Number(document.getElementById('admin-radio-top10-end').value) },
      'friday-live-performance': { weekday: 5,
        startHourLocal: Number(document.getElementById('admin-radio-live-start').value),
        endHourLocal: Number(document.getElementById('admin-radio-live-end').value) },
    });
    await _saveRadioSchedule(_radioSchedule.events || [], weeklySchedule);
  } catch (error) {
    _setRadioScheduleStatus(`❌ ${error.message}`, true);
  }
}

async function _cancelRadioScheduleEvent(eventId) {
  if (!_radioSchedule?.ready || !_adminSigner || !_adminAddress) return;
  try {
    const event = (_radioSchedule.events || []).find(event => event.id === eventId);
    if (!event) throw new Error('Event is no longer in the shared calendar');
    const reason = window.prompt('Public cancellation reason:');
    if (reason === null || !window.confirm('Cancel this occurrence? The cancellation stays public. No performer payments are changed.')) return;
    const nextEvents = cancelLivePerformanceEvent(_radioSchedule.events || [], event, reason);
    await _saveRadioSchedule(nextEvents, _radioSchedule.weeklySchedule || {});
    _resetRadioScheduleForm();
  } catch (error) {
    _setRadioScheduleStatus(`❌ ${error.message}`, true);
  }
}

async function _saveRadioSchedule(events, weeklySchedule = _radioSchedule?.weeklySchedule || {}) {
  const service = window.DecentConfig?.ipfsUploadServiceUrl;
  if (!service) throw new Error('The radio service is not configured');
  const signer = _adminSigner;
  const address = _adminAddress;
  const checkId = _walletCheckId;
  if (!signer || !address) throw new Error('Connect the owner wallet before saving the calendar');
  const issuedAt = new Date().toISOString();
  const authorization = { address, origin: window.location.origin, issuedAt, events,
    weeklySchedule: validateWeeklyScheduleOverrides(weeklySchedule) };
  _setRadioScheduleStatus('Sign the calendar update with the owner wallet…');
  const signature = await signer.signMessage(buildRadioScheduleAuthorizationMessage(authorization));
  if (checkId !== _walletCheckId || signer !== _adminSigner || address !== _adminAddress) throw new Error('Wallet changed before the schedule update completed');
  _setRadioScheduleStatus('Saving the shared calendar…');
  const response = await fetch(`${service.replace(/\/$/, '')}/api/radio/schedule`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...authorization, signature }),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || `Schedule update failed (${response.status})`);
  if (checkId !== _walletCheckId) throw new Error('Calendar saved, but wallet changed. Refresh with the owner wallet to view it.');
  _radioSchedule = { ...payload,
    promotionEvents: payload.promotionEvents ?? _radioSchedule?.promotionEvents,
    promotionEventsError: payload.promotionEventsError ?? _radioSchedule?.promotionEventsError };
  _populateRadioWeeklyForm(payload.schedule || defaultRadioSchedule(payload.weeklySchedule));
  _renderRadioScheduleEvents();
  _setRadioScheduleStatus('Calendar saved to the shared schedule.');
  document.dispatchEvent(new CustomEvent('radio-schedule-updated'));
}

function _setRadioScheduleStatus(message, isError = false) {
  if (!_radioScheduleStatusEl) return;
  _radioScheduleStatusEl.textContent = message;
  _radioScheduleStatusEl.classList.toggle('error', isError);
}

// ── NFT Mint Queue ───────────────────────────────────────────────────────────
  async function _loadMintQueue({ reset = true } = {}) {
    if (!_adminSigner || !_adminAddress || _mintBusy || _mintQueueLoading) return;
    const checkId = _walletCheckId;
    _mintQueueLoading = true;
    const targetOffset = reset ? 0 : (_mintQueueNextOffset ?? _mintQueue.length);
    _setMintStatus(reset ? 'Loading private mint queue…' : 'Loading more requests…');
    if (_mintMoreBtn) _mintMoreBtn.disabled = true;
    try {
      const cfg = window.DecentConfig || {};
      const response = await fetchMintQueue({
        serviceUrl: cfg.ipfsUploadServiceUrl,
        signer: _adminSigner,
        address: _adminAddress,
        origin: window.location.origin,
        offset: targetOffset,
        limit: 20,
      });
      if (checkId !== _walletCheckId) return;

      let newItems = [];
      if (Array.isArray(response)) {
        newItems = response;
        _mintQueueNextOffset = null;
        _mintQueueTotal = response.length;
      } else {
        newItems = response.requests || [];
        _mintQueueNextOffset = response.nextOffset;
        _mintQueueTotal = response.total || (targetOffset + newItems.length);
      }

      if (reset) {
        _mintQueue = newItems;
        _mintQueueOffset = 0;
      } else {
        _mintQueue = _mintQueue.concat(newItems);
        _mintQueueOffset = targetOffset;
      }

      _renderMintQueue();

      if (_mintMoreBtn) {
        if (_mintQueueNextOffset !== null && _mintQueue.length < _mintQueueTotal) {
          _mintMoreBtn.classList.remove('hidden');
          _mintMoreBtn.disabled = false;
        } else {
          _mintMoreBtn.classList.add('hidden');
        }
      }

      const totalDisplay = _mintQueueTotal > _mintQueue.length
        ? `${_mintQueue.length} of ${_mintQueueTotal} pending request(s) loaded.`
        : `${_mintQueue.length} pending request(s).`;
      _setMintStatus(_mintQueue.length ? totalDisplay : 'The mint queue is empty.');
      _setMintPendingCount(_mintQueueTotal || _mintQueue.length);
      document.dispatchEvent(new CustomEvent('mint-queue-count-updated', {
        detail: { count: _mintQueueTotal || _mintQueue.length },
      }));
    } catch (err) {
      if (checkId === _walletCheckId) _setMintStatus(`❌ ${err.message}`, true);
    } finally {
      _mintQueueLoading = false;
      if (_mintMoreBtn) _mintMoreBtn.disabled = false;
    }
  }

  function _renderMintQueue() {
    const batchMintEnabled = window.DecentConfig?.nftBatchMintEnabled === true;
    ++_artworkPreviewId;
    _artworkPreviewGenerations.clear();
    for (const url of _artworkPreviewUrls.values()) URL.revokeObjectURL(url);
    _artworkPreviewUrls.clear();
    if (!_mintQueueEl) return;
    if (_mintQueue.length === 0) {
      _mintQueueEl.innerHTML = '<div class="admin-mint-empty">No pending NFT requests.</div>';
      if (_mintSelectedBtn) _mintSelectedBtn.disabled = true;
      return;
    }
    _mintQueueEl.innerHTML = _mintQueue.map((track, index) => `
      <div class="admin-mint-request">
        <input class="admin-mint-check" type="checkbox" data-index="${index}" aria-label="Select ${_esc(track.title)}" />
        <div>
          ${track.requestType === 'artwork-update' ? `
            <div class="admin-artwork-compare">
              <img class="admin-artwork-preview" data-index="${index}" ${track.currentArtworkCid ? `src="${_esc(_gatewayUrl(track.currentArtworkCid))}"` : 'hidden'} alt="Current artwork for ${_esc(track.title)}" />
              <span aria-hidden="true">→</span>
              <img class="admin-artwork-preview" data-index="${index}" ${track.artworkCid ? `src="${_esc(_gatewayUrl(track.artworkCid))}"` : 'hidden'} alt="New artwork for ${_esc(track.title)}" />
            </div>
            <strong>${_esc(track.title)}</strong>
            <span>Artwork update · Token #${_esc(track.tokenId)}</span>
            <span>by ${_esc(track.uploader)} · ${_esc(track.requestedAt ? new Date(track.requestedAt).toLocaleString() : '')}</span>
            <span>Current → new artwork</span>
            <span class="admin-artwork-status" data-index="${index}" role="status">Pending review</span>
          ` : track.requestType === 'split-update' ? `
            <div class="admin-split-compare" aria-label="Current to proposed song split">
              <div class="admin-split-state"><span>Current</span><div data-admin-split-before="${index}"></div></div>
              <span class="admin-split-arrow" aria-hidden="true">→</span>
              <div class="admin-split-state"><span>Proposed</span><div data-admin-split-after="${index}"></div></div>
            </div>
            <strong>${_esc(track.title)}</strong>
            <span>Song split change · by ${_esc(track.uploader || 'musician')}</span>
            <span class="admin-artwork-status" role="status">Requested change waiting for admin approval.</span>
          ` : `
          <img class="admin-artwork-preview" data-index="${index}" ${track.artworkCid ? `src="${_esc(_gatewayUrl(track.artworkCid))}"` : 'hidden'} alt="Artwork for ${_esc(track.title)}" />
          <strong>${_esc(track.title)}</strong>
          <span>${track.isDevertAd === true ? 'Ad' : 'Song'} · ${track.mediaType === 'video/mp4' ? 'Video' : 'Audio'}</span>
          <span>by ${_esc(track.uploader)} · ${_esc(track.requestedAt ? new Date(track.requestedAt).toLocaleString() : '')}</span>
          <span>${_esc(track.recipient)}</span>
          ${track.adSale ? `<span class="admin-ad-sale">🪙 ${_esc(describeAdSale(track.adSale))} Two confirmations.</span>` : ''}
          ${track.creatorSplits ? `<span>DJuke creator shares: ${track.creatorSplits.map(entry => `${_esc(entry.wallet)} · ${_esc(entry.shareBps / 100)}%`).join(' / ')}</span>` : ''}
          <a href="${_esc(_gatewayUrl(track.ipfsCid))}" target="_blank" rel="noopener noreferrer">Open ${track.mediaType === 'video/mp4' ? 'video' : 'audio'}</a>
          ${batchMintEnabled && !track.adSale ? '<span class="admin-artwork-status" role="status">Queued artwork will be used; requests without artwork will mint without an image.</span>' : `
            <label class="admin-artwork-label">${track.artworkCid ? 'Replace default artwork (up to 10 MB)' : 'Choose artwork (up to 10 MB)'}
              <input class="admin-artwork" type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-index="${index}" />
            </label>
            <label class="admin-artwork-label">Image / GIF file CID (optional, including files over 10 MB)
              <input class="admin-artwork-cid" type="text" maxlength="160" placeholder="bafy... or ipfs://..." data-index="${index}" />
            </label>
            <span class="admin-artwork-status" data-index="${index}" role="status">${track.artworkCid ? 'Queued artwork is selected by default. Leave both fields empty to keep it.' : track.adSale ? AD_COVER_NOTE : 'No default image available; select artwork before minting.'}</span>
          `}
          `}
        </div>
        ${track.requestType === 'artwork-update'
          ? `<div class="admin-mint-actions"><button class="admin-btn admin-btn-secondary admin-artwork-approve" type="button" data-index="${index}">Approve</button><button class="admin-btn admin-btn-secondary admin-artwork-reject" type="button" data-index="${index}">Reject</button></div>`
          : track.requestType === 'split-update'
            ? `<div class="admin-mint-actions"><button class="admin-btn admin-btn-secondary admin-split-approve" type="button" data-index="${index}">Apply split</button><button class="admin-btn admin-btn-secondary admin-split-reject" type="button" data-index="${index}">Reject</button></div>`
          : `<button class="admin-btn admin-btn-secondary admin-mint-one" type="button" data-index="${index}">Mint</button>`}
      </div>
    `).join('');
    for (const [index, track] of _mintQueue.entries()) {
      if (track.requestType !== 'split-update') continue;
      renderCreatorSplitPie(
        _mintQueueEl.querySelector(`[data-admin-split-before="${index}"]`),
        track.currentRecipients.map((wallet, item) => ({
          wallet, shareBps: Number(track.currentSharesBps[item]),
        })),
        { label: `Current payout split for ${track.title}`, size: 'compact' },
      );
      renderCreatorSplitPie(
        _mintQueueEl.querySelector(`[data-admin-split-after="${index}"]`),
        track.recipients.map((wallet, item) => ({
          wallet, shareBps: Number(track.sharesBps[item]),
        })),
        { label: `Proposed payout split for ${track.title}`, size: 'compact' },
      );
    }
    if (_mintSelectedBtn) _mintSelectedBtn.disabled = false;
  }

  function _mintSelected() {
    const selected = [...(_mintQueueEl?.querySelectorAll('.admin-mint-check:checked') || [])]
      .map((checkbox) => Number(checkbox.dataset.index));
    if (selected.length === 0) {
      _setMintStatus('Select at least one request.', true);
      return;
    }
    _processQueue(selected);
  }

  async function _updateArtworkPreview(index) {
    const track = _mintQueue[index];
    if (!track || _mintBusy) return;
    const generation = ++_artworkPreviewId;
    _artworkPreviewGenerations.set(index, generation);
    const image = _mintQueueEl.querySelector(`.admin-artwork-preview[data-index="${index}"]`);
    const status = _mintQueueEl.querySelector(`.admin-artwork-status[data-index="${index}"]`);
    try {
      const file = _mintQueueEl.querySelector(`.admin-artwork[data-index="${index}"]`)?.files?.[0];
      const cid = _mintQueueEl.querySelector(`.admin-artwork-cid[data-index="${index}"]`)?.value || '';
      if (track.adSale && !track.artworkCid && !file && !cid.trim()) {
        image.hidden = true;
        status.textContent = AD_COVER_NOTE;
        return;
      }
      const uri = await resolveMintArtwork({ file, cid, defaultCid: track.artworkCid,
        serviceUrl: window.DecentConfig?.ipfsUploadServiceUrl, upload: async value => {
          const prior = _artworkPreviewUrls.get(index); if (prior) URL.revokeObjectURL(prior);
          const url = URL.createObjectURL(value); _artworkPreviewUrls.set(index, url); return url;
        } });
      if (_artworkPreviewGenerations.get(index) !== generation) return;
      image.src = uri.startsWith('ipfs://') ? _gatewayUrl(uri.slice(7)) : uri;
      image.hidden = false;
      status.textContent = file ? 'New upload preview; it will be pinned when you mint.' : cid ? 'IPFS image preview; no new file upload required.' : 'Queued default artwork selected.';
    } catch (error) {
      if (_artworkPreviewGenerations.get(index) !== generation) return;
      status.textContent = error.message;
    }
  }

  async function _processQueue(indices) {
    if (_mintBusy || !_adminSigner) return;
    _mintBusy = true;
    _setMintControlsDisabled(true);
    let completed = false;
    let completedBatches = 0;
    let completedItems = 0;
    let failureMessage = '';
    try {
      const selectedTracks = indices.map(index => ({ index, track: _mintQueue[index] })).filter(entry => entry.track);
      // A pooled DVert sale mints many editions to several wallets, so it never joins a one-edition batch.
      const hasSpecialRequests = selectedTracks.some(entry => entry.track.requestType !== 'mint' || entry.track.adSale);
      if (!hasSpecialRequests && window.DecentConfig?.nftBatchMintEnabled === true) {
        const batches = splitMintBatches(indices);
        for (let index = 0; index < batches.length; index++) {
          _setMintStatus(`Preparing batch ${index + 1}/${batches.length} (${batches[index].length} songs)…`);
          await _mintQueuedBatch(batches[index]);
          completedBatches++;
          completedItems += batches[index].length;
        }
      } else {
        for (let position = 0; position < selectedTracks.length; position++) {
          const { index, track } = selectedTracks[position];
          _setMintStatus(`Processing ${position + 1}/${selectedTracks.length}: ${track.title}`);
          if (track.requestType === 'artwork-update') await _approveArtworkUpdate(track, index);
          else if (track.requestType === 'split-update') await _approveCreatorSplitUpdate(track);
          else await _mintQueuedTrack(track, index);
          completedItems++;
        }
      }
      completed = true;
    } catch (err) {
      failureMessage = `❌ Stopped after ${completedBatches} confirmed batch(es): ${err.message}`;
      _setMintStatus(failureMessage, true);
    } finally {
      _mintBusy = false;
      _setMintControlsDisabled(false);
    }
    if (completed || completedBatches > 0) {
      await _loadMintQueue();
      if (completed) _setMintStatus(`✅ Processed ${completedItems} queue request(s).`);
      else _setMintStatus(failureMessage, true);
    }
  }

  // A pooled sale's cover and details are pinned by the worker, so only a hand-picked artwork file needs a signature.
  async function _prepareQueuedTrack(track, index, { batch = false, extra = {}, pin = null } = {}) {
    const cfg = window.DecentConfig || {};
    const artwork = _mintQueueEl?.querySelector(`.admin-artwork[data-index="${index}"]`)?.files?.[0];
    const upload = createBrowserIpfsUploader({
      provider: cfg.ipfsUploadProvider || 'pinata',
      serviceUrl: cfg.ipfsUploadServiceUrl,
      ipfsApiUrl: cfg.ipfsApiUrl,
      signer: _adminSigner,
      address: _adminAddress,
      origin: window.location.origin,
    });

    let image;
    const artworkCid = _mintQueueEl?.querySelector(`.admin-artwork-cid[data-index="${index}"]`)?.value || '';
    const picker = _mintQueueEl?.querySelector(`.admin-artwork[data-index="${index}"]`);
    // Without a picker on the row (batch minting is on) a song mints with its queued artwork or none, as the row says.
    if (batch || !picker) image = resolveBatchMintArtwork(track.artworkCid);
    else if (pin && !artwork && !artworkCid.trim()) image = null;
    else {
      image = await resolveMintArtwork({ file: artwork, cid: artworkCid, defaultCid: track.artworkCid,
        serviceUrl: cfg.ipfsUploadServiceUrl, upload: async file => {
          _setMintStatus(`Uploading artwork for ${track.title}…`);
          return upload(file);
        } });
    }
    const metadata = {
      name: track.title,
      description: `Shared through DecentJukebox by ${track.uploader}`,
      animation_url: `ipfs://${track.ipfsCid}`,
      ...(track.releaseAlbums?.length ? { releaseAlbums: track.releaseAlbums } : {}),
      audioUrl: `ipfs://${track.ipfsCid}`,
      ...(track.mediaType ? { mediaType: track.mediaType } : {}),
      ...(track.mediaType === 'video/mp4' ? { videoUrl: `ipfs://${track.ipfsCid}` } : {}),
      ...(track.isDevertAd === true ? { isDevertAd: true } : {}),
      ...(track.creatorSplits ? { creatorSplits: track.creatorSplits } : {}),
      ...(track.adCredits ? { adCredits: track.adCredits } : {}),
      ...(track.adLinks ? { adLinks: track.adLinks } : {}),
      ...extra,
      ...(image ? { image } : {}),
      artist: track.recipient,
      creator: track.recipient,
      tipWallet: track.tipWallet || track.recipient,
      ...(track.parentTokenId > 0 ? { parentTokenId: track.parentTokenId, royaltyChain: { parentTokenId: track.parentTokenId } } : {}),
      registeredBy: _adminAddress,
      mintedAt: new Date().toISOString(),
    };
    const metadataFile = new File(
      [JSON.stringify(metadata, null, 2)],
      `${_slugify(track.title)}.json`,
      { type: 'application/json' },
    );
    if (batch) return { metadata, metadataFile };
    if (pin) {
      _setMintStatus(`Pinning the cover and token details for ${track.title}…`);
      const pinned = await pin(metadata);
      metadata.image = pinned.image;
      return { metadata, metadataUrl: pinned.metadataUrl };
    }
    _setMintStatus(`Uploading metadata for ${track.title}…`);
    const metadataUrl = await upload(metadataFile);
    return { metadata, metadataUrl };
  }

  async function _mintPooledAd(track, index) {
    const cfg = window.DecentConfig || {};
    let metadata;
    const minted = await mintPooledAd({ ethers, signer: _adminSigner, admin: _adminAddress, nftAddress: cfg.contractAddress, track,
      say: _setMintStatus, uploadMetadata: async extra => {
        const prepared = await _prepareQueuedTrack(track, index, { extra, pin: details => pinQueuedMint({
          serviceUrl: cfg.ipfsUploadServiceUrl, signer: _adminSigner, address: _adminAddress,
          origin: window.location.origin, trackId: track.trackId, metadata: details }) });
        metadata = prepared.metadata;
        return prepared.metadataUrl;
      } });
    try {
      await reportMintCompletion({ serviceUrl: cfg.ipfsUploadServiceUrl, trackId: track.trackId, tokenId: minted.tokenId, txHash: minted.txHash });
      minted.done();
      if (metadata) addNFTToSpace({ tokenId: Number(minted.tokenId), contractAddress: cfg.contractAddress,
        chainId: cfg.chainId, metadataUri: minted.metadataUrl, ...metadata });
    } catch (err) {
      throw new Error(`Token #${minted.tokenId} is minted and on sale, but Discord sync failed. Press mint again to retry the sync; ` +
        `nothing will be minted twice. ${err.message}`);
    }
  }

  async function _mintQueuedTrack(track, index) {
    if (track.adSale) return _mintPooledAd(track, index);
    const cfg = window.DecentConfig || {};
    const { metadata, metadataUrl } = await _prepareQueuedTrack(track, index);
    const contract = new ethers.Contract(cfg.contractAddress, ROLE_GRANT_ABI, _adminSigner);
    _setMintStatus(`Registering ${track.title} — confirm transaction 1/2…`);
    const registration = await contract.registerToken(0, metadataUrl, 0, track.recipient, 500);
    const registrationReceipt = await registration.wait();
    let tokenId = null;
    for (const log of registrationReceipt.logs) {
      try {
        const event = contract.interface.parseLog(log);
        if (event?.name === 'TokenRegistered') {
          tokenId = event.args.tokenId.toString();
          break;
        }
      } catch (_) {}
    }
    if (tokenId === null) throw new Error(`Could not read the token ID for ${track.title}`);

    _setMintStatus(`Minting ${track.title} as token #${tokenId} — confirm transaction 2/2…`);
    const mint = await contract.mintProduct(track.recipient, tokenId, 1);
    const mintReceipt = await mint.wait();
    const txHash = mintReceipt.hash || mint.hash;
    try {
      await reportMintCompletion({
        serviceUrl: cfg.ipfsUploadServiceUrl,
        trackId: track.trackId,
        tokenId,
        txHash,
      });
      addNFTToSpace({ tokenId: Number(tokenId), contractAddress: cfg.contractAddress,
        chainId: cfg.chainId, metadataUri: metadataUrl, ...metadata });
    } catch (err) {
      throw new Error(
        `Token #${tokenId} minted, but Discord sync failed. Use /jukeloop mark-minted with ` +
        `track ${track.trackId}, token ${tokenId}, and tx ${txHash}. ${err.message}`,
      );
    }
  }

  async function _approveArtworkUpdate(track, index) {
    const cfg = window.DecentConfig || {};
    if (!track || track.requestType !== 'artwork-update') throw new Error('Artwork update request not found');
    const contract = new ethers.Contract(cfg.contractAddress, [
      'function setTokenURI(uint256 tokenId,string uri) external',
      'function multicall(bytes[] data) external returns (bytes[] results)',
    ], _adminSigner);
    _setMintStatus(`Updating artwork for token #${track.tokenId}…`);
    const tx = await contract.setTokenURI(track.tokenId, track.metadataUri);
    const receipt = await tx.wait();
    const txHash = receipt.hash || tx.hash;
    await completeArtworkUpdateRequest({
      serviceUrl: cfg.ipfsUploadServiceUrl,
      signer: _adminSigner,
      address: _adminAddress,
      origin: window.location.origin,
      requestId: track.trackId,
      txHash,
    });
    _setMintStatus(`✅ Artwork updated for ${track.title}.`);
  }

  async function _approveCreatorSplitUpdate(track) {
    if (!track || track.requestType !== 'split-update' || track.kind !== 'song') {
      throw new Error('DJuke song split update not found');
    }
    const cfg = window.DecentConfig || {};
    const contract = new ethers.Contract(cfg.djukeContractAddress, DJUKE_SPLIT_ADMIN_ABI, _adminSigner);
    const { request } = await fetchCreatorSplitProposal({ serviceUrl: cfg.ipfsUploadServiceUrl, requestId: track.trackId });
    if (request.kind !== 'song' || request.status !== 'pending' || Date.parse(request.expiresAt) <= Date.now() ||
        !Number.isFinite(Date.parse(request.expiresAt)) ||
        request.contractAddress.toLowerCase() !== cfg.djukeContractAddress.toLowerCase() ||
        request.resourceId !== track.resourceId) {
      throw new Error('Split request is stale; refresh the owner queue');
    }
    const current = await contract.getSong(request.resourceId);
    if (!current.enabled || current.audioURI !== request.audioURI ||
        current.recipients.length !== request.currentRecipients.length ||
        current.recipients.some((wallet, index) => wallet.toLowerCase() !== request.currentRecipients[index].toLowerCase() ||
          Number(current.sharesBps[index]) !== Number(request.currentSharesBps[index]))) {
      throw new Error('On-chain song split changed; create a new approval request');
    }
    _setMintStatus(`Applying approved creator split for ${track.title}…`);
    const tx = await contract.configureSong(request.resourceId, request.audioURI, request.recipients, request.sharesBps);
    const receipt = await tx.wait();
    if (Number(receipt?.status) !== 1) throw new Error('DJuke split update transaction did not confirm');
    await completeCreatorSplitProposal({
      serviceUrl: cfg.ipfsUploadServiceUrl,
      signer: _adminSigner,
      address: _adminAddress,
      requestId: track.trackId,
      txHash: receipt.hash || tx.hash,
      origin: window.location.origin,
    });
    _setMintStatus(`✅ Creator split updated for ${track.title}.`);
  }

  async function _rejectCreatorSplitUpdate(index) {
    const track = _mintQueue[index];
    if (!track || track.requestType !== 'split-update') return;
    const cfg = window.DecentConfig || {};
    try {
      await rejectCreatorSplitProposal({
        serviceUrl: cfg.ipfsUploadServiceUrl,
        signer: _adminSigner,
        address: _adminAddress,
        requestId: track.trackId,
      });
      await _loadMintQueue();
      _setMintStatus(`Rejected split update for ${track.title}.`);
    } catch (error) {
      _setMintStatus(`❌ ${error.message}`, true);
    }
  }

  async function _rejectArtworkUpdate(index) {
    const track = _mintQueue[index];
    if (!track || track.requestType !== 'artwork-update') return;
    const cfg = window.DecentConfig || {};
    try {
      await rejectArtworkUpdateRequest({
        serviceUrl: cfg.ipfsUploadServiceUrl,
        signer: _adminSigner,
        address: _adminAddress,
        origin: window.location.origin,
        requestId: track.trackId,
      });
      await _loadMintQueue();
      _setMintStatus(`Rejected artwork update for ${track.title}.`);
    } catch (error) {
      _setMintStatus(`❌ ${error.message}`, true);
    }
  }

  async function _mintQueuedBatch(indices) {
    if (indices.length > 20) throw new Error('Select up to 20 songs per batch');
    const cfg = window.DecentConfig || {};
    const signer = _adminSigner;
    const owner = _adminAddress;
    const walletCheck = _walletCheckId;
    const prepared = [];
    for (const index of indices) {
      const track = _mintQueue[index];
      if (!track) throw new Error('Mint queue changed; reload before minting');
      prepared.push({ track, ...await _prepareQueuedTrack(track, index, { batch: true }) });
      if (walletCheck !== _walletCheckId) throw new Error('Wallet changed during batch preparation');
    }
    if (Number((await signer.provider.getNetwork()).chainId) !== 8453) throw new Error('Batch minting is Base-only');
    if (walletCheck !== _walletCheckId || signer !== _adminSigner || cfg.contractAddress !== window.DecentConfig?.contractAddress) {
      throw new Error('Wallet or contract changed; reload before minting');
    }
    const batchUploader = createBrowserIpfsUploader({ provider: cfg.ipfsUploadProvider || 'pinata',
      serviceUrl: cfg.ipfsUploadServiceUrl, ipfsApiUrl: cfg.ipfsApiUrl, signer,
      address: owner, origin: window.location.origin });
    _setMintStatus(`Authorize and upload metadata for ${prepared.length} songs…`);
    const metadataUris = await batchUploader.batch(prepared.map(item => item.metadataFile));
    prepared.forEach((item, index) => { item.metadataUrl = metadataUris[index]; });
    if (walletCheck !== _walletCheckId || signer !== _adminSigner) throw new Error('Wallet changed during batch upload');
    const contract = new ethers.Contract(cfg.contractAddress, ROLE_GRANT_ABI, signer);
    const products = prepared.map(({ track, metadataUrl }) => ({ recipient: track.recipient,
      amount: 1, maxSupply: 0, tokenURI: metadataUrl, royaltyReceiver: track.recipient, royaltyFeeBps: 500 }));
    _setMintStatus(`Confirm one batch transaction for ${products.length} songs…`);
    const result = await mintPreparedProductsBatch({ contract, products, owner,
      onBroadcast: hash => _setMintStatus(`Batch submitted: ${hash}. Waiting for confirmation…`) });
    const failures = [];
    for (let index = 0; index < prepared.length; index++) {
      const { track, metadata, metadataUrl } = prepared[index];
      const tokenId = result.tokenIds[index];
      addNFTToSpace({ ...metadata, tokenId: Number(tokenId), contractAddress: cfg.contractAddress,
        chainId: 8453, metadataUri: metadataUrl });
      try {
        await reportMintCompletion({ serviceUrl: cfg.ipfsUploadServiceUrl, trackId: track.trackId,
          tokenId, txHash: result.txHash });
      } catch (error) { failures.push(`${track.trackId}: token ${tokenId} (${error.message})`); }
    }
    if (failures.length) throw new Error(`Batch already minted: ${result.txHash}. Do not mint again. Pending Discord sync: ${failures.join('; ')}`);
  }

  function _setMintControlsDisabled(disabled) {
    if (_mintRefreshBtn) _mintRefreshBtn.disabled = disabled;
    if (_mintSelectedBtn) _mintSelectedBtn.disabled = disabled;
    if (_mintMoreBtn) _mintMoreBtn.disabled = disabled;
    _mintQueueEl?.querySelectorAll('button, input').forEach((control) => { control.disabled = disabled; });
  }

  function _setMintStatus(message, isError = false) {
    if (!_mintStatusEl) return;
    _mintStatusEl.textContent = message;
    _mintStatusEl.classList.toggle('error', isError);
  }

  function _slugify(value) {
    return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'track';
  }

  function _gatewayUrl(cid) {
    const gateway = (window.DecentConfig?.ipfsGateway || 'https://gateway.pinata.cloud/ipfs/').replace(/\/$/, '');
    return `${gateway}${gateway.endsWith('/ipfs') ? '' : '/ipfs'}/${cid}`;
  }

  function _esc(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

// ── Grant Role ────────────────────────────────────────────────────────────────
async function _grantRole() {
  const target = _targetAddr?.value.trim();
  if (!target || !/^0x[0-9a-fA-F]{40}$/.test(target)) {
    _setStatus('⚠️ Enter a valid Ethereum address (0x…).', true);
    return;
  }

  const roleKey = _roleSelect?.value; // "minter" | "admin"

  try {
    const cfg      = window.DecentConfig || {};
    const provider = new ethers.BrowserProvider(window._wallet?.rawProvider || window.ethereum);
    const signer   = await provider.getSigner();
    const contract = new ethers.Contract(cfg.contractAddress, ROLE_GRANT_ABI, signer);

    const roleBytes = roleKey === 'admin'
      ? await contract.DEFAULT_ADMIN_ROLE()
      : await contract.MINTER_ROLE();

    const roleName = roleKey === 'admin' ? 'DEFAULT_ADMIN_ROLE' : 'MINTER_ROLE';

    // Check if the target already holds the role (saves gas)
    const already = await contract.hasRole(roleBytes, target);
    if (already) {
      _setStatus(`ℹ️ ${target} already holds ${roleName}.`);
      return;
    }

    _setStatus(`⏳ Granting ${roleName} to ${target} — confirm in MetaMask…`);
    if (_grantBtn) _grantBtn.disabled = true;

    const tx = await contract.grantRole(roleBytes, target);
    _setStatus(`⏳ Waiting for confirmation…`);
    await tx.wait();

    _setStatus(`✅ ${roleName} granted to ${target}.`);
    if (_targetAddr) _targetAddr.value = '';
  } catch (err) {
    _setStatus(`❌ ${err.message || 'Grant role failed'}`, true);
  } finally {
    if (_grantBtn) _grantBtn.disabled = false;
  }
}

// ── Status helper ─────────────────────────────────────────────────────────────
function _setStatus(msg, isError = false) {
  if (!_statusEl) return;
  _statusEl.textContent = msg;
  _statusEl.classList.toggle('error', isError);
}
