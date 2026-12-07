// js/components/header-payroll-inject.js — DecentBusking
//
// Injects a "💸 Payroll" link into AppTitle's left ankh dropdown
// (the ☥ icon on the left side of the shared header component).
//
// Uses the same prototype-patching pattern as about-override.js so the
// injection survives any future re-renders of the AppTitle component.
// The button dispatches a custom "open-payroll" DOM event that payroll.js
// listens for — keeping the shadow-DOM boundary fully decoupled.

// Styles injected into the AppTitle shadow root. Inline styles are avoided
// in favour of a scoped <style> element so rules stay maintainable and
// consistent with the app's CSS custom properties.
import { isAdminWallet } from '../admin-access.mjs';

let queueNotice = { count: 0 };
const PAYROLL_LINK_STYLE = `
  .payroll-nav-item {
    list-style: none;
    padding: 0.45rem 1rem;
    cursor: pointer;
    white-space: nowrap;
    color: #f0c040;
    font-size: 0.9rem;
    transition: background 0.15s;
  }
  .payroll-nav-item:hover {
    background: rgba(240, 192, 64, 0.12);
  }
  .payroll-nav-item[hidden] { display: none; }
  .payroll-nav-item[data-dbusker-admin-item], .payroll-nav-item[data-payroll-item] { display: flex; align-items: center; gap: 0.45rem; }
  .payroll-nav-item[data-dbusker-admin-item][hidden], .payroll-nav-item[data-payroll-item][hidden] { display: none; }
  .payroll-nav-item img, .payroll-nav-icon { order: -1; width: 22px; height: 22px; border-radius: 50%; object-fit: cover; }
  .payroll-nav-icon { display: inline-grid; place-items: center; font-size: 1.05rem; line-height: 1; }
  .ankh-left { position: relative; }
  .payroll-count-badge { display: inline-grid; place-items: center; min-width: 1.25rem; padding: 0 .25rem;
    height: 1.25rem; border-radius: 999px; color: #10251a; background: #a7ffd3;
    box-shadow: 0 0 10px #7fffc388; font: 800 .7rem/1.25rem system-ui; cursor: inherit; }
  .payroll-count-badge[hidden] { display: none; }
  .ankh-left > .payroll-count-badge { position: absolute; bottom: -5px; left: -5px; z-index: 3; }
  .payroll-count-badge:not([hidden]) { animation: payroll-count-pulse 4s ease-in-out infinite; }
  @keyframes payroll-count-pulse { 50% { box-shadow: 0 0 16px #7fffc3cc; transform: scale(1.06); } }
  @media (prefers-reduced-motion: reduce) { .payroll-count-badge { animation: none !important; } }
`;

function _renderPayrollNotice(root) {
  if (!root) return;
  const ankh = root.querySelector('.ankh-left');
  let outer = ankh?.querySelector(':scope > .payroll-count-badge');
  if (ankh && !outer) {
    outer = document.createElement('span');
    outer.className = 'payroll-count-badge';
    outer.setAttribute('role', 'status');
    ankh.appendChild(outer);
  }
  const count = Number.isSafeInteger(queueNotice.count) && queueNotice.count > 0 ? queueNotice.count : 0;
  const parts = [];
  if (queueNotice.sections) {
    parts.push(...queueNotice.sections.filter(section => section.count > 0).map(section => `${section.label}: ${section.count}`));
  }
  else {
    if (queueNotice.weeklyFunds?.length) parts.push(`${queueNotice.weeklyFunds.join(' and ')} weekly funds awaiting settlement`);
    if (queueNotice.repositoryCount) parts.push(`${queueNotice.repositoryCount} unpaid repository items`);
  }
  if (!parts.length && count) parts.push(`${count} unpaid payroll items`);
  if (queueNotice.error) parts.push(queueNotice.error);
  const label = `${parts.join(' · ')} · Left ankh → Payroll`;
  for (const badge of [outer, root.querySelector('[data-payroll-notice]')]) {
    if (!badge) continue;
    badge.textContent = `${count || ''}${queueNotice.error ? '!' : ''}`;
    badge.hidden = !isAdminWallet() || (!count && !queueNotice.error);
    badge.title = label;
    badge.setAttribute('aria-label', label);
  }
}

function patchAppTitle() {
  const cls = customElements.get('app-title');
  if (!cls) return;

  // Wrap render() so every future call also injects the Payroll link.
  const originalRender = cls.prototype.render;
  cls.prototype.render = function () {
    originalRender.call(this);
    _injectPayrollLink(this.shadowRoot);
    _renderPayrollNotice(this.shadowRoot);
  };

  // Inject into any AppTitle instances already rendered in the DOM.
  _findAllAppTitles().forEach(el => {
    _injectPayrollLink(el.shadowRoot);
    _renderPayrollNotice(el.shadowRoot);
  });
}

function _injectPayrollLink(shadowRoot) {
  if (!shadowRoot) return;

  const leftMenu = shadowRoot.querySelector('.ankh-left .dropdown-menu');
  if (!leftMenu) return;

  // Don't inject twice.
  if (leftMenu.querySelector('[data-payroll-item]')) return;

  // Inject scoped styles if not already present.
  if (!shadowRoot.querySelector('#payroll-nav-style')) {
    const style = document.createElement('style');
    style.id = 'payroll-nav-style';
    style.textContent = PAYROLL_LINK_STYLE;
    shadowRoot.appendChild(style);
  }

  // The CDN AppTitle's left dropdown currently contains only placeholder
  // items ("Option1", "Option 2"). We replace those with real navigation
  // links so the dropdown has meaningful content. If the CDN component
  // is later updated to include real items, this section should be revised
  // to append instead of replace.
  leftMenu.innerHTML = '';

  const historyItem = document.createElement('li');
  historyItem.className = 'payroll-nav-item';
  historyItem.dataset.playHistoryTotalsItem = '1';
  historyItem.textContent = 'Playback Tally';
  historyItem.addEventListener('click', (event) => {
    event.stopPropagation();
    leftMenu.style.display = 'none';
    document.dispatchEvent(new CustomEvent('open-radio-history', { detail: { mode: 'totals' } }));
  });
  leftMenu.appendChild(historyItem);
  for (const [label, eventName, datasetKey] of [
    ['Admin Nft Mint', 'open-admin', 'adminItem'], ['Payroll', 'open-payroll', 'payrollItem'],
    ['DBusker', 'open-dbusker-admin', 'dbuskerAdminItem'],
  ]) {
    const item = document.createElement('li');
    item.className = 'payroll-nav-item';
    item.dataset[datasetKey] = '1';
    item.dataset.adminOnly = '1';
    item.textContent = label;
    if (eventName === 'open-payroll') {
      const notice = document.createElement('span');
      notice.className = 'payroll-count-badge';
      notice.dataset.payrollNotice = '1';
      notice.setAttribute('role', 'status');
      item.appendChild(notice);
      const icon = document.createElement('span');
      icon.className = 'payroll-nav-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = '💰';
      item.appendChild(icon);
    }
    if (eventName === 'open-dbusker-admin') {
      const icon = document.createElement('img');
      icon.src = 'img/D_Busker.jpeg';
      icon.alt = '';
      item.appendChild(icon);
    }
    item.hidden = !isAdminWallet();
    item.addEventListener('click', event => {
      event.stopPropagation();
      if (!isAdminWallet()) return;
      leftMenu.style.display = 'none';
      document.dispatchEvent(new CustomEvent(eventName));
    });
    leftMenu.appendChild(item);
  }
}

// Shadow-DOM aware traversal — same helper pattern as about-override.js.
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

// Bootstrap — patch immediately if already defined, otherwise wait.
if (customElements.get('app-title')) {
  patchAppTitle();
} else {
  customElements.whenDefined('app-title').then(patchAppTitle);
}

function updateAdminItems() {
  queueNotice = { count: 0 };
  for (const title of _findAllAppTitles()) {
    title.shadowRoot?.querySelectorAll('[data-admin-only]').forEach(item => { item.hidden = !isAdminWallet(); });
    _renderPayrollNotice(title.shadowRoot);
  }
}
document.addEventListener('wallet-connected', updateAdminItems);
document.addEventListener('wallet-disconnected', updateAdminItems);

document.addEventListener('payroll-queue-status', event => {
  queueNotice = event.detail || { count: 0 };
  for (const title of _findAllAppTitles()) {
    _renderPayrollNotice(title.shadowRoot);
  }
});
