// js/components/header-admin-inject.js — DecentBusking
//
// Injects a "🔑 Admin" link into the AppTitle left-ankh dropdown and a small
// pending-mint badge on the left ankh for the owner wallet.

const ADMIN_LINK_STYLE = `
  .admin-nav-item {
    list-style: none;
    padding: 0.45rem 1rem;
    cursor: pointer;
    white-space: nowrap;
    color: #a0e0ff;
    font-size: 0.9rem;
    transition: background 0.15s;
  }
  .admin-mint-count-badge.is-inline {
    position: static;
    display: inline-block;
    margin-left: .45rem;
    vertical-align: middle;
  }
  .admin-mint-count-badge[hidden] { display: none; }
  .admin-nav-item:hover { background: rgba(160, 224, 255, 0.12); }
  .ankh-left { position: relative; }
  .admin-mint-count-badge {
    position: absolute;
    top: -5px;
    right: -5px;
    z-index: 2;
    min-width: 1.15rem;
    height: 1.15rem;
    padding: 0 0.22rem;
    border-radius: 999px;
    color: #fff8ef;
    background: linear-gradient(180deg, rgba(255, 145, 82, .96), rgba(148, 45, 24, .96));
    box-shadow: 0 0 0 1px rgba(255, 213, 176, .22), 0 0 10px rgba(255, 145, 82, .42);
    text-align: center;
    font: 700 0.66rem / 1.15rem system-ui, sans-serif;
    pointer-events: none;
  }
  .admin-mint-count-badge.is-pending { animation: admin-mint-count-pulse 4.2s ease-in-out infinite; }
  @keyframes admin-mint-count-pulse {
    0%, 100% { transform: scale(1); box-shadow: 0 0 0 1px rgba(255, 213, 176, .22), 0 0 10px rgba(255, 145, 82, .38); }
    50% { transform: scale(1.07); box-shadow: 0 0 0 1px rgba(255, 237, 216, .34), 0 0 14px rgba(255, 145, 82, .7); }
  }
  @media (prefers-reduced-motion: reduce) {
    .admin-mint-count-badge.is-pending { animation: none; }
  }
`;

let _badgePollTimer = 0;
let _currentCount = 0;
let _countGeneration = 0;

function patchAppTitle() {
  const cls = customElements.get('app-title');
  if (!cls) return;

  const originalRender = cls.prototype.render;
  cls.prototype.render = function () {
    originalRender.call(this);
    _injectAdminLink(this.shadowRoot);
    _ensureMintBadge(this.shadowRoot);
  };

  _findAllAppTitles().forEach(el => {
    _injectAdminLink(el.shadowRoot);
    _ensureMintBadge(el.shadowRoot);
  });
}

function _injectAdminLink(shadowRoot) {
  if (!shadowRoot) return;
  const leftMenu = shadowRoot.querySelector('.ankh-left .dropdown-menu');
  if (!leftMenu) return;

  _injectStyle(shadowRoot);

  if (!leftMenu.querySelector('[data-admin-item]')) {
    const li = document.createElement('li');
    li.className = 'admin-nav-item';
    li.dataset.adminItem = '1';
    li.textContent = '🔑 Admin';
    li.addEventListener('click', e => {
      e.stopPropagation();
      leftMenu.style.display = 'none';
      document.dispatchEvent(new CustomEvent('open-admin'));
    });
    leftMenu.appendChild(li);
  }

  if (!leftMenu.querySelector('[data-radio-programming-item]')) {
    const li = document.createElement('li');
    li.className = 'admin-nav-item';
    li.dataset.radioProgrammingItem = '1';
    li.textContent = '⚸ 🗓️ Admin DCal ⨘ 🜐';
    li.addEventListener('click', e => {
      e.stopPropagation();
      leftMenu.style.display = 'none';
      document.dispatchEvent(new CustomEvent('open-radio-programming'));
    });
    leftMenu.appendChild(li);
  }
}

function _injectStyle(shadowRoot) {
  if (!shadowRoot || shadowRoot.querySelector('#admin-nav-style')) return;
  const style = document.createElement('style');
  style.id = 'admin-nav-style';
  style.textContent = ADMIN_LINK_STYLE;
  shadowRoot.appendChild(style);
}

function _ensureMintBadge(shadowRoot) {
  if (!shadowRoot) return;
  _injectStyle(shadowRoot);
  const leftAnkh = shadowRoot.querySelector('.ankh-left');
  if (!leftAnkh) return;
  for (const [target, inline] of [[leftAnkh, false], [shadowRoot.querySelector('[data-admin-item]'), true]]) {
    if (!target) continue;
    let badge = target.querySelector(':scope > .admin-mint-count-badge');
    if (!badge) {
      badge = document.createElement('span');
      badge.className = `admin-mint-count-badge${inline ? ' is-inline' : ''}`;
      badge.setAttribute('role', 'status');
      target.appendChild(badge);
    }
    const total = _currentCount + _posterCount;
    badge.textContent = total > 0 ? String(total) : '';
    badge.hidden = total <= 0;
    badge.classList.toggle('is-pending', total > 0);
    badge.title = [_currentCount > 0 && `${_currentCount} pending NFT requests · Admin Nft Mint → NFT Requests`,
      _posterCount > 0 && 'Weekly poster awaiting approval · Admin → Weekly poster'].filter(Boolean).join(' · ') || 'No admin actions waiting';
    badge.setAttribute('aria-label', badge.title);
  }
}

let _posterCount = 0;

function _applyPosterCount(count) {
  const config = window.DecentConfig || {};
  const owner = (config.adminWalletAddress || config.mintOwnerWallet || '').toLowerCase();
  _posterCount = owner && window._wallet?.address?.toLowerCase() === owner && Number.isSafeInteger(count) && count > 0 ? count : 0;
  _findAllAppTitles().forEach(el => _ensureMintBadge(el.shadowRoot));
}

function _applyCount(count) {
  const config = window.DecentConfig || {};
  const owner = (config.adminWalletAddress || config.mintOwnerWallet || '').toLowerCase();
  _currentCount = owner && window._wallet?.address?.toLowerCase() === owner &&
    Number.isSafeInteger(count) && count > 0 ? count : 0;
  _findAllAppTitles().forEach(el => _ensureMintBadge(el.shadowRoot));
}

async function _refreshPendingCount() {
  const config = window.DecentConfig || {};
  const owner = (config.adminWalletAddress || config.mintOwnerWallet || '').toLowerCase();
  const connected = (window._wallet?.address || '').toLowerCase();
  const generation = _countGeneration;
  if (!owner || connected !== owner || !config.ipfsUploadServiceUrl) {
    document.dispatchEvent(new CustomEvent('mint-queue-count-updated', { detail: { count: 0 } }));
    return;
  }
  void fetch(`${config.ipfsUploadServiceUrl.replace(/\/$/, '')}/api/community-poster/badge`, { cache: 'no-store' })
    .then(response => response.ok ? response.json() : { awaiting: 0 })
    .then(payload => {
      if (generation !== _countGeneration) return;
      document.dispatchEvent(new CustomEvent('community-poster-count-updated', { detail: { count: payload.awaiting } }));
    }).catch(() => {});
  try {
    const response = await fetch(`${config.ipfsUploadServiceUrl.replace(/\/$/, '')}/api/mint-queue/pending-count`, { cache: 'no-store' });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !Number.isSafeInteger(payload.count)) throw new Error(payload.error || 'Pending mint count unavailable');
    if (generation !== _countGeneration || connected !== window._wallet?.address?.toLowerCase()) return;
    document.dispatchEvent(new CustomEvent('mint-queue-count-updated', { detail: { count: payload.count } }));
  } catch (error) {
    console.warn('[mint-queue-badge]', error.message);
  }
}

function _syncPolling() {
  _countGeneration++;
  clearInterval(_badgePollTimer);
  _badgePollTimer = 0;
  document.dispatchEvent(new CustomEvent('mint-queue-count-updated', { detail: { count: 0 } }));
  _applyPosterCount(0);
  if (!window._wallet?.address) {
    return;
  }
  void _refreshPendingCount();
  const owner = (window.DecentConfig?.adminWalletAddress || window.DecentConfig?.mintOwnerWallet || '').toLowerCase();
  if ((window._wallet.address || '').toLowerCase() === owner && window.DecentConfig?.ipfsUploadServiceUrl) {
    _badgePollTimer = window.setInterval(() => { void _refreshPendingCount(); }, 5 * 60 * 1000);
  } else {
    _applyCount(0);
  }
}

function _findAllAppTitles() {
  const found = [];
  function walk(root) {
    root.querySelectorAll('app-title').forEach(el => found.push(el));
    root.querySelectorAll('*').forEach(el => {
      if (el.shadowRoot) walk(el.shadowRoot);
    });
  }
  walk(document);
  return found;
}

if (customElements.get('app-title')) {
  patchAppTitle();
} else {
  customElements.whenDefined('app-title').then(patchAppTitle);
}

document.addEventListener('wallet-connected', _syncPolling);
document.addEventListener('wallet-disconnected', _syncPolling);
document.addEventListener('community-poster-count-updated', event => {
  _applyPosterCount(event.detail?.count);
});
document.addEventListener('mint-queue-count-updated', event => {
  _applyCount(event.detail?.count);
});

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => _syncPolling(), { once: true });
} else {
  _syncPolling();
}
