import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { openIssueHelper } from '../../js/issue-helper.mjs';
import { initPayrollNotice, weeklyPayrollFunds } from '../../js/payroll-notice.mjs';

test('public helper gates exact copy/GitHub preview, invalidates edits and discards separate reports', async () => {
  const dom = new JSDOM('<button id="entry">Report</button>', { url: 'https://example.invalid' });
  const { document, HTMLDialogElement } = dom.window;
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  Object.defineProperty(dom.window, '_wallet', { get() { throw new Error('Must not read wallet'); } });
  dom.window.fetch = () => { throw new Error('Must not fetch or post'); };
  let copied = '';
  Object.defineProperty(dom.window.navigator, 'clipboard', { value: { writeText: async value => { copied = value; } } });
  document.getElementById('entry').focus();
  openIssueHelper({ document });
  openIssueHelper({ document });
  assert.equal(document.querySelectorAll('dialog').length, 1);
  const find = selector => document.querySelector(selector);
  assert.equal(find('[data-github]').getAttribute('href'), null);
  find('[data-title]').value = 'Mobile control blank';
  find('[data-body]').value = 'I click Play and see <script>alert(1)</script> instead. user@example.com';
  find('[data-review]').click();
  assert.equal(find('[data-preview]').hidden, false);
  assert.equal(find('[data-github]').getAttribute('href'), null);
  assert.equal(find('[data-copy]').disabled, true);
  assert.equal(find('[data-text] script'), null);
  assert.ok(!find('[data-text]').textContent.includes('user@example.com'));
  const confirm = selector => {
    find(selector).checked = true;
    find(selector).dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  };
  confirm('[data-duplicates]');
  assert.equal(find('[data-github]').getAttribute('href'), null);
  confirm('[data-confirm]');
  const url = new URL(find('[data-github]').href);
  assert.equal(url.searchParams.get('body'), find('[data-body]').value);
  find('[data-copy]').click();
  await Promise.resolve();
  assert.equal(copied, find('[data-text]').textContent);
  find('[data-body]').value += '\nMore details';
  find('[data-body]').dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  assert.equal(find('[data-github]').getAttribute('href'), null);
  assert.equal(find('[data-confirm]').checked, false);
  assert.equal(find('[data-copy]').disabled, true);
  find('[data-close]').click();
  assert.equal(find('dialog'), null);
  assert.equal(document.activeElement.id, 'entry');
  openIssueHelper({ document });
  assert.equal(find('[data-body]').value, '');
  find('[data-body]').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(find('dialog'), null);
  openIssueHelper({ document });
  find('dialog').dispatchEvent(new dom.window.Event('cancel', { cancelable: true }));
  assert.equal(find('dialog'), null);
  dom.window.close();
});

test('owner badge polls only while eligible, distinguishes failure, and ignores stale disconnected responses', async () => {
  const dom = new JSDOM('', { pretendToBeVisual: true });
  const { document } = dom.window;
  let owner = false, calls = 0, resolve, chainUnavailable = false;
  const notices = [];
  document.addEventListener('payroll-queue-status', event => notices.push(event.detail));
  const stop = initPayrollNotice({
    document, window: dom.window, isAdmin: () => owner,
    fetchQueue: () => { calls++; return new Promise(done => { resolve = done; }); },
    readStatus: async () => {
      if (chainUnavailable) throw new Error('Base verification offline');
      return { verified: true, pending: [{}, {}] };
    },
    readWeeklyStatus: async () => [],
    readPinnerStatus: async () => [], readPromotionsStatus: async () => [],
  });
  assert.equal(calls, 0);
  owner = true;
  document.dispatchEvent(new dom.window.Event('wallet-connected'));
  assert.equal(calls, 1);
  resolve({ ok: true, json: async () => ({ pending: [{ currency: 'ART' }, { currency: 'USDC' }, { currency: 'ETH' }, { currency: 'ART', retainedInFund: true }] }) });
  await new Promise(done => setImmediate(done));
  assert.equal(notices.at(-1).count, 2);
  document.dispatchEvent(new dom.window.Event('visibilitychange'));
  owner = false;
  document.dispatchEvent(new dom.window.Event('wallet-disconnected'));
  resolve({ ok: true, json: async () => ({ pending: [{ currency: 'ART' }] }) });
  await new Promise(done => setImmediate(done));
  assert.equal(notices.at(-1).count, 0);
  owner = true;
  document.dispatchEvent(new dom.window.Event('wallet-connected'));
  resolve({ ok: false, status: 503 });
  await new Promise(done => setImmediate(done));
  assert.equal(notices.at(-1).count, 0);
  assert.match(notices.at(-1).error, /unavailable/);
  chainUnavailable = true;
  document.dispatchEvent(new dom.window.Event('visibilitychange'));
  resolve({ ok: true, json: async () => ({ pending: [] }) });
  await new Promise(done => setImmediate(done));
  assert.equal(notices.at(-1).count, 0);
  assert.match(notices.at(-1).error, /unavailable/);
  stop();
  dom.window.close();
});

test('weekly reminder uses unpaid commitments, not live estimates, and rejects unavailable or mismatched state', () => {
  const config = { routerAddress: '0x' + '1'.repeat(40), radioFunds: { playback: 'dbusk-playback', topTen: 'dbusk-top10' } };
  const state = { ready: true, chainId: 8453, routerAddress: config.routerAddress, timeZone: 'America/New_York',
    funds: { playback: { slug: 'dbusk-playback', reservedUnits: '704595', budgetUnits: '35481' },
      top10: { slug: 'dbusk-top10', reservedUnits: '13890625', budgetUnits: '109375' } } };
  assert.deepEqual(weeklyPayrollFunds(state, config), ['Playback', 'Top10']);
  state.funds.playback.reservedUnits = '0';
  assert.deepEqual(weeklyPayrollFunds(state, config), ['Top10']);
  state.funds.top10.reservedUnits = '0';
  assert.deepEqual(weeklyPayrollFunds(state, config), [], 'current-week budget is not payable payroll');
  for (const changes of [{ ready: false }, { chainId: 1 }, { routerAddress: '0x' + '2'.repeat(40) }, { lastError: 'RPC offline' }, { funds: {} }]) {
    assert.throws(() => weeklyPayrollFunds({ ...state, ...changes }, config), /unavailable|mismatched/);
  }
});

test('weekly work appears while repo checks wait, survives repo failure, and clears after settlement refresh', async () => {
  const dom = new JSDOM('', { pretendToBeVisual: true });
  const { document } = dom.window;
  const notices = [];
  let rejectRepo, weekly = ['Playback', 'Top10'], repoFails = true;
  document.addEventListener('payroll-queue-status', e => notices.push(e.detail));
  const stop = initPayrollNotice({ document, window: dom.window, isAdmin: () => true,
    fetchQueue: () => repoFails ? new Promise((_, reject) => { rejectRepo = reject; }) : Promise.resolve({ ok: true, json: async () => ({}) }),
    readStatus: async () => ({ verified: true, pending: [] }),
    readWeeklyStatus: async () => weekly,
    readPinnerStatus: async () => [], readPromotionsStatus: async () => [],
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(notices.at(-1).count, 2, 'weekly reminder must not wait for repository RPC');
  rejectRepo(new Error('repository unavailable'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(notices.at(-1).count, 2);
  assert.match(notices.at(-1).error, /Repository unavailable/);
  weekly = [];
  repoFails = false;
  document.dispatchEvent(new dom.window.Event('payroll-updated'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(notices.at(-1).count, 0);
  assert.equal(notices.at(-1).error, '');
  stop();
  dom.window.close();
});

test('a wallet reconnect during an in-flight request queues a fresh read and suppresses the old response', async () => {
  const dom = new JSDOM('', { pretendToBeVisual: true });
  const { document } = dom.window;
  let owner = true, calls = 0, release;
  const notices = [];
  document.addEventListener('payroll-queue-status', e => notices.push(e.detail));
  const stop = initPayrollNotice({ document, window: dom.window, isAdmin: () => owner,
    fetchQueue: async () => ({ ok: true, json: async () => ({}) }),
    readStatus: async () => ({ verified: true, pending: [] }),
    readWeeklyStatus: () => ++calls === 1 ? new Promise(resolve => { release = resolve; }) : Promise.resolve(['Top10']),
    readPinnerStatus: async () => [], readPromotionsStatus: async () => [],
  });
  owner = false;
  document.dispatchEvent(new dom.window.Event('wallet-disconnected'));
  owner = true;
  document.dispatchEvent(new dom.window.Event('wallet-connected'));
  release(['Playback', 'Top10']);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 2);
  assert.equal(notices.at(-1).count, 1);
  assert.equal(notices.some(n => n.count === 2), false);
  stop(); dom.window.close();
});

test('pinner-only work reaches the outer reminder without radio or repository work and survives another source failure', async () => {
  const dom = new JSDOM('', { pretendToBeVisual: true });
  const notices = [];
  dom.window.document.addEventListener('payroll-queue-status', e => notices.push(e.detail));
  let count = 1, failed = false;
  const stop = initPayrollNotice({ document: dom.window.document, window: dom.window, isAdmin: () => true,
    fetchQueue: async () => ({ ok: true, json: async () => ({}) }),
    readStatus: async () => ({ verified: true, pending: [] }),
    readWeeklyStatus: async () => [],
    readPinnerStatus: async () => {
      if (failed) throw new Error('Pinner verification unavailable');
      return [{ target: 'pinner-weekly-receipts', label: 'Pinner weekly receipts', count }];
    },
    readPromotionsStatus: async () => { throw new Error('Campaigns offline'); },
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(notices.at(-1).count, 1);
  assert.match(notices.at(-1).error, /Campaigns unavailable/);
  assert.equal(notices.at(-1).sections.find(s => s.target === 'pinner-weekly-receipts').count, 1);
  failed = true;
  dom.window.document.dispatchEvent(new dom.window.Event('payroll-updated'));
  await new Promise(resolve => setImmediate(resolve));
  assert.match(notices.at(-1).sections.find(s => s.target === 'payroll-pinner-rewards').error, /Pinners unavailable/);
  failed = false; count = 0;
  dom.window.document.dispatchEvent(new dom.window.Event('payroll-updated'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(notices.at(-1).count, 0);
  stop(); dom.window.close();
});
