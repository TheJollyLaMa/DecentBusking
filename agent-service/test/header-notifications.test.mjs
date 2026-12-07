import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const owner = '0x807061DF657A7697c04045dA7d16D941861cAABc';
const source = file => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

async function fixture(t, service = '') {
  const dom = new JSDOM('<body><section></section><app-title></app-title></body>', { runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const { window } = dom;
  const requests = [], timers = new Map();
  window._wallet = { address: null };
  window.DecentConfig = { adminWalletAddress: owner, ipfsUploadServiceUrl: service };
  window.isAdminWallet = () => window._wallet.address?.toLowerCase() === owner.toLowerCase();
  window.fetch = () => new Promise(resolve => requests.push(resolve));
  window.setInterval = (fn, ms) => { const id = timers.size + 1; timers.set(id, { fn, ms }); return id; };
  window.clearInterval = id => timers.delete(id);
  class AppTitle extends window.HTMLElement {
    constructor() { super(); this.attachShadow({ mode: 'open' }); this.render(); }
    render() { this.shadowRoot.innerHTML = '<div class="ankh-left"><ul class="dropdown-menu"></ul></div>'; }
  }
  window.customElements.define('app-title', AppTitle);
  const nested = window.document.createElement('app-title');
  window.document.querySelector('section').attachShadow({ mode: 'open' }).append(nested);
  for (const file of ['js/components/header-payroll-inject.js', 'js/components/header-admin-inject.js']) {
    window.eval(`(() => { ${source(file).replace(/^import .*;\n/gm, '')} })()`);
  }
  await new Promise(resolve => setImmediate(resolve));
  const headers = [window.document.querySelector('app-title'), nested];
  const publish = count => window.document.dispatchEvent(new window.CustomEvent('mint-queue-count-updated', { detail: { count } }));
  const connect = address => {
    window._wallet.address = address;
    window.document.dispatchEvent(new window.Event(address ? 'wallet-connected' : 'wallet-disconnected'));
  };
  return { window, headers, publish, connect, requests, timers };
}

test('mint badges follow every shadow header to Admin Nft Mint, survive rerenders, and do not overwrite live badges', async t => {
  const f = await fixture(t);
  f.connect(owner);
  const liveSource = source('js/live-booking-notifications.mjs');
  const renderLive = liveSource.slice(liveSource.indexOf('export function renderLiveActionBadge'), liveSource.indexOf('function startNotifications'));
  f.window.eval(renderLive.replace('export ', ''));
  for (const header of f.headers) {
    f.window.renderLiveActionBadge(header.shadowRoot.querySelector('.ankh-left'), 2, 'live-performance admin actions', true);
    f.window.renderLiveActionBadge(header.shadowRoot.querySelector('[data-admin-item]'), 2, 'live-performance admin actions');
  }
  f.publish(3);
  const checkTrail = () => {
    for (const header of f.headers) {
      for (const selector of ['.ankh-left > .admin-mint-count-badge', '[data-admin-item] > .admin-mint-count-badge']) {
        const badge = header.shadowRoot.querySelector(selector);
        assert.equal(badge.textContent, '3');
        assert.equal(badge.hidden, false);
        assert.match(badge.getAttribute('aria-label'), /Admin Nft Mint → NFT Requests/);
      }
    }
  };
  checkTrail();
  for (const header of f.headers) {
    assert.equal(header.shadowRoot.querySelector('[data-admin-item] > .live-action-badge').textContent, '2');
    header.shadowRoot.querySelector('[data-admin-item]').click();
    assert.equal(header.shadowRoot.querySelector('.admin-mint-count-badge').textContent, '3');
    header.render();
  }
  checkTrail();
  f.publish(0);
  for (const header of f.headers) {
    assert.equal(header.shadowRoot.querySelector('[data-admin-item] > .admin-mint-count-badge').hidden, true);
    assert.equal(header.shadowRoot.querySelector('.ankh-left > .admin-mint-count-badge').hidden, true);
  }
  f.connect('0x' + '11'.repeat(20));
  f.publish(4);
  for (const header of f.headers) assert.equal(header.shadowRoot.querySelector('.admin-mint-count-badge').hidden, true);
});

test('a delayed mint count cannot restore another wallet or an old owner session badge', async t => {
  const f = await fixture(t, 'https://worker.test');
  f.connect(owner);
  assert.equal(f.requests.length, 1);
  assert.equal([...f.timers.values()][0].ms, 300000);
  f.publish(3);
  f.connect(null);
  assert.equal(f.timers.size, 0);
  f.connect(owner);
  assert.equal(f.requests.length, 2);
  f.requests[0]({ ok: true, json: async () => ({ count: 9 }) });
  await new Promise(resolve => setImmediate(resolve));
  for (const header of f.headers) assert.equal(header.shadowRoot.querySelector('.admin-mint-count-badge').hidden, true);
  f.requests[1]({ ok: true, json: async () => ({ count: 1 }) });
  await new Promise(resolve => setImmediate(resolve));
  for (const header of f.headers) {
    assert.equal(header.shadowRoot.querySelector('[data-admin-item] > .admin-mint-count-badge').textContent, '1');
  }
});

test('payroll badges lead from closed ankh to Payroll, survive rerender and stay separate from mint/live work', async t => {
  const f = await fixture(t);
  const publish = detail => f.window.document.dispatchEvent(new f.window.CustomEvent('payroll-queue-status', { detail }));
  f.connect(owner);
  f.publish(3);
  publish({ count: 2, repositoryCount: 0, weeklyFunds: ['Playback', 'Top10'] });
  const check = (text, hidden = false) => {
    for (const header of f.headers) {
      for (const selector of ['.ankh-left > .payroll-count-badge', '[data-payroll-notice]']) {
        const badge = header.shadowRoot.querySelector(selector);
        assert.equal(badge.textContent, text);
        assert.equal(badge.hidden, hidden);
        if (!hidden) assert.match(badge.getAttribute('aria-label'), /Left ankh → Payroll/);
      }
    }
  };
  check('2');
  publish({ count: 1, sections: [{ target: 'pinner-weekly-receipts', label: 'Pinner weekly receipts', count: 1 }] });
  check('1');
  for (const header of f.headers) assert.match(header.shadowRoot.querySelector('[data-payroll-notice]').title, /Pinner weekly receipts/);
  publish({ count: 2, repositoryCount: 0, weeklyFunds: ['Playback', 'Top10'] });
  let opens = 0;
  f.window.document.addEventListener('open-payroll', () => { opens++; });
  f.headers[0].shadowRoot.querySelector('[data-payroll-item]').click();
  assert.equal(opens, 1);
  check('2', false);
  f.headers.forEach(header => header.render());
  check('2');
  for (const header of f.headers) assert.equal(header.shadowRoot.querySelector('.admin-mint-count-badge').textContent, '3');
  publish({ count: 2, weeklyFunds: ['Playback', 'Top10'], error: 'Repository unavailable' });
  check('2!');
  publish({ count: null, error: 'Weekly unavailable' });
  check('!');
  publish({ count: 0 });
  check('', true);
  publish({ count: 2 });
  f.connect(null);
  check('', true);
  publish({ count: 2 });
  check('2', true);
});
