import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { initDBusker, validServiceUrl } from '../../js/dbusker.mjs';

test('public pilot configuration contains only the separate service URL and enabled flag', () => {
  const window = {};
  runInNewContext(readFileSync(new URL('../../decent.config.js', import.meta.url), 'utf8'), { window });
  assert.equal(window.DecentConfig.dbusker.enabled, true);
  assert.equal(window.DecentConfig.dbusker.serviceUrl, 'https://decentbusking-dbusker.onrender.com');
  assert.equal(Object.keys(window.DecentConfig.dbusker).sort().join(','), 'enabled,serviceUrl');
  const index = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  assert.match(index, /decent\.config\.js\?v=[^"']+/);
  assert.match(index, /js\/main\.js\?v=[^"']+/);
  assert.match(readFileSync(new URL('../../js/main.js', import.meta.url), 'utf8'),
    /dbusker\.mjs\?v=[^"']+/);
});

async function fixture(t, enabled = true, connected = true, search = '') {
  const dom = new JSDOM('<body><button id="header-wallet">Wallet</button><footer id="radio-footer">Radio</footer></body>',
    { url: `http://localhost:8080/${search}` });
  t.after(() => dom.window.close());
  const { window } = dom, { document } = window;
  window.HTMLElement.prototype.scrollIntoView = function () {};
  window.DecentConfig = { dbusker: { enabled, serviceUrl: 'http://localhost:8788' } };
  window._wallet = connected ? { address: '0x1111111111111111111111111111111111111111', chainId: 8453 } : {};
  let calls = [], invitationCalls = [];
  window.fetch = async (...args) => {
    if (args[0].endsWith('/invitation')) {
      invitationCalls.push(args);
      return Response.json({ invited: true });
    }
    calls.push(args); throw new Error('Offline test');
  };
  initDBusker({ document, window });
  await new Promise(resolve => window.setTimeout(resolve, 0));
  const host = document.getElementById('dbusker-companion');
  return { window, document, host, root: host?.shadowRoot, calls, invitationCalls };
}

test('disabled widget does not mount, prompt for a wallet, or request the service', async t => {
  const f = await fixture(t, false);
  assert.equal(f.host, null);
  assert.equal(f.calls.length, 0);
  assert.equal(f.invitationCalls.length, 0);
});

test('report button opens the local helper without submitting, signing in or copying chat', async t => {
  const f = await fixture(t);
  const reports = [];
  f.document.addEventListener('open-issue-helper', event => reports.push(event.detail));
  f.root.querySelector('.open-issue-helper').click();
  assert.equal(reports.length, 1);
  assert.equal(reports[0], null);
  assert.equal(f.calls.length, 0);
});

test('disconnected widget stays hidden and sends no address or request until a Base wallet connects', async t => {
  const f = await fixture(t, true, false), { window, document, root, host } = f;
  assert.equal(host.hidden, true);
  root.querySelector('.launcher').click();
  assert.equal(root.querySelector('section').hidden, true);
  assert.equal(f.invitationCalls.length, 0);
  window._wallet = { address: '0x1111111111111111111111111111111111111111', chainId: 1 };
  document.dispatchEvent(new window.Event('wallet-connected'));
  await new Promise(resolve => window.setTimeout(resolve, 0));
  assert.equal(host.hidden, true);
  assert.equal(f.invitationCalls.length, 0);
  window._wallet.chainId = 8453;
  document.dispatchEvent(new window.Event('wallet-connected'));
  assert.equal(host.hidden, true, 'Hidden while server invitation check is pending');
  await new Promise(resolve => window.setTimeout(resolve, 0));
  assert.equal(host.hidden, false);
  assert.equal(f.invitationCalls.length, 1);
  const init = f.invitationCalls[0][1];
  assert.equal(init.credentials, 'omit');
  assert.equal(init.headers.Authorization, undefined);
  assert.equal(JSON.parse(init.body).address, window._wallet.address);
  root.querySelector('.launcher').click();
  document.dispatchEvent(new window.Event('wallet-disconnected'));
  assert.equal(host.hidden, true);
  assert.equal(root.querySelector('section').hidden, true);
});

test('uninvited, invalid, offline and stale invitation responses fail closed without losing the race', async t => {
  const f = await fixture(t), { window, document, host } = f;
  const warnings = [];
  t.mock.method(console, 'warn', (...args) => warnings.push(args));
  for (const result of [{ invited: false }, {}, null]) {
    window.fetch = async () => {
      if (result === null) throw new Error('Offline test');
      return Response.json(result);
    };
    document.dispatchEvent(new window.Event('wallet-connected'));
    await new Promise(resolve => window.setTimeout(resolve, 0));
    assert.equal(host.hidden, true);
  }
  assert.equal(warnings.length, 2, 'Invalid responses and transport failures are reported');
  let finish;
  window.fetch = () => new Promise(resolve => { finish = resolve; });
  document.dispatchEvent(new window.Event('wallet-connected'));
  window._wallet.address = '0x2222222222222222222222222222222222222222';
  document.dispatchEvent(new window.Event('wallet-disconnected'));
  finish(Response.json({ invited: true }));
  await new Promise(resolve => window.setTimeout(resolve, 0));
  assert.equal(host.hidden, true, 'Old successful check cannot reveal a disconnected/new account');
});

test('returning to the same invited wallet rechecks without closing the reading panel; revocation closes it', async t => {
  const f = await fixture(t), { window, document, host, root } = f;
  Object.defineProperty(document, 'hidden', { value: false });
  root.querySelector('.launcher').click();
  root.querySelector('.rabbit-toggle').click();
  document.dispatchEvent(new window.Event('visibilitychange'));
  assert.equal(root.querySelector('section').hidden, false);
  await new Promise(resolve => window.setTimeout(resolve, 0));
  assert.equal(root.querySelector('section').hidden, false);
  assert.equal(root.querySelector('.rabbit-trails').hidden, false);
  window.fetch = async () => Response.json({ invited: false });
  document.dispatchEvent(new window.Event('visibilitychange'));
  await new Promise(resolve => window.setTimeout(resolve, 0));
  assert.equal(host.hidden, true);
  assert.equal(root.querySelector('section').hidden, true);
});

test('rabbit pathway opens and closes its tutorial menu', async t => {
  const { root } = await fixture(t);
  for (const kind of ['payroll', 'playlists', 'splits']) {
    const link = root.querySelector(`a[href="?tutorial=${kind}"]`);
    assert.ok(link);
    assert.equal(link.target, '_blank');
    assert.equal(link.rel, 'noopener noreferrer');
  }
  const trails = root.querySelector('.rabbit-trails'), toggle = root.querySelector('.rabbit-toggle');
  assert.equal(trails.hidden, true);
  toggle.click();
  assert.equal(trails.hidden, false);
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(trails.querySelectorAll('ol li a').length, 4);
  assert.equal(trails.querySelectorAll('a').length, 4);
  assert.equal(trails.querySelector('a[href*="issues"]'), null);
  toggle.click();
  assert.equal(trails.hidden, true);
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
});

test('bug pathway explains reporting and contributor onboarding without submitting', async t => {
  const f = await fixture(t), { root } = f;
  const info = root.querySelector('.issue-info'), toggle = root.querySelector('.issue-info-toggle');
  assert.ok(root.querySelector('.starters').contains(root.querySelector('.report-issue')));
  assert.equal(info.hidden, true);
  toggle.click();
  assert.equal(info.hidden, false);
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.match(info.textContent, /publicly includes your GitHub handle and payout address/);
  assert.ok(info.querySelector('a[href*="bug-report.yml"]'));
  assert.ok(info.querySelector('a[href*="whitelist-request.yml"]'));
  assert.equal(f.calls.length, 0);
});

test('greeting is dismissible; opening and closing does not fetch or alter radio', async t => {
  const f = await fixture(t), { root, document } = f;
  root.querySelector('.dismiss').click();
  assert.equal(f.window.localStorage.getItem('decentbusking:dbusker:dismissed:v1'), '1');
  root.querySelector('.launcher').click();
  assert.equal(root.querySelector('section').hidden, false);
  root.querySelector('.close').click();
  assert.equal(root.querySelector('section').hidden, true);
  assert.equal(root.activeElement, root.querySelector('.launcher'));
  assert.equal(document.getElementById('radio-footer').textContent, 'Radio');
  assert.equal(f.calls.length, 0);
});

test('Escape returns focus to the launcher when the shadow host retargets native focus', async t => {
  const { root, document, host, window } = await fixture(t);
  const launcher = root.querySelector('.launcher');
  launcher.focus();
  assert.equal(document.activeElement, host);
  launcher.click();
  root.querySelector('.close').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(root.querySelector('section').hidden, true);
  assert.equal(root.activeElement, launcher);
});

test('tour offers invited wallets a one-press handoff without stacking the floating companion', async t => {
  const f = await fixture(t);
  const tour = f.document.createElement('div');
  tour.id = 'decentbusking-tutorial-overlay';
  tour.hidden = false;
  const ask = f.document.createElement('button');
  ask.id = 'tutorial-ask-dbusker';
  ask.hidden = true;
  tour.append(ask);
  f.document.body.append(tour);
  await new Promise(resolve => f.window.setTimeout(resolve, 5));
  assert.equal(f.host.hidden, true);
  assert.equal(ask.hidden, false);
  tour.hidden = true;
  f.document.dispatchEvent(new f.window.Event('dbusk:ask-dbusker'));
  assert.equal(f.host.hidden, false);
  assert.equal(f.root.querySelector('section').hidden, false);
  f.document.dispatchEvent(new f.window.Event('wallet-disconnected'));
  assert.equal(ask.hidden, true);
  assert.equal(f.host.hidden, true);
});

test('direct guide link connects only on request, keeps denials closed and can retry an unavailable check', async t => {
  const { window, document, host, root, invitationCalls } = await fixture(t, true, false, '?dbusker=1');
  const entry = root.querySelector('.entry'), action = entry.querySelector('button');
  const tick = () => new Promise(resolve => window.setTimeout(resolve, 0));
  assert.equal(host.hidden || entry.hidden, false);
  assert.equal(root.querySelector('.launcher').hidden, true);
  assert.equal(invitationCalls.length, 0);
  window._wallet.connect = () => {
    Object.assign(window._wallet, { address: '0x1111111111111111111111111111111111111111', chainId: 1 });
    document.dispatchEvent(new window.Event('wallet-connected'));
  };
  action.click();
  assert.match(entry.textContent, /Switch.*Base/);
  assert.equal(invitationCalls.length, 0);
  window._wallet.chainId = 8453;
  const requests = [];
  const warn = t.mock.method(console, 'warn', () => {});
  window.fetch = async url => {
    requests.push(url);
    if (requests.length === 2) throw new Error('Offline');
    return Response.json({ invited: requests.length > 2, accessMode: 'address-only' });
  };
  document.dispatchEvent(new window.Event('wallet-connected'));
  await tick();
  assert.match(entry.textContent, /not invited/);
  assert.equal(root.querySelector('section').hidden, true);
  window._wallet.choose = () => {
    window._wallet.address = '0x2222222222222222222222222222222222222222';
    document.dispatchEvent(new window.Event('wallet-connected'));
  };
  action.click();
  await tick();
  assert.equal(warn.mock.callCount(), 1);
  assert.equal(action.textContent, 'Retry');
  assert.equal(root.querySelector('section').hidden, true);
  action.click();
  await tick();
  assert.equal(entry.hidden, true);
  assert.equal(root.querySelector('section').hidden, false);
  assert.equal(root.querySelector('textarea').disabled, false);
  assert.equal(root.querySelector('.cabin-foot').hidden, true, 'no budget status until a session exists');
  assert.deepEqual(requests, Array(3).fill('http://localhost:8788/invitation'));
  root.querySelector('.close').click();
  document.dispatchEvent(new window.Event('wallet-connected'));
  await tick();
  assert.equal(root.querySelector('section').hidden, true, 'rechecks do not reopen a closed panel');
});

test('a modal inside a hidden ancestor does not hide DBusker; opening it does', async t => {
  const f = await fixture(t);
  const wrapper = f.document.createElement('div');
  wrapper.className = 'hidden';
  wrapper.innerHTML = '<div role="dialog" aria-modal="true">Mint</div>';
  f.document.body.append(wrapper);
  await new Promise(resolve => f.window.setTimeout(resolve, 5));
  assert.equal(f.host.hidden, false);
  wrapper.className = '';
  await new Promise(resolve => f.window.setTimeout(resolve, 5));
  assert.equal(f.host.hidden, true);
  wrapper.style.display = 'none';
  await new Promise(resolve => f.window.setTimeout(resolve, 5));
  assert.equal(f.host.hidden, false);
});

test('consent is required and the widget reuses the site wallet without connecting automatically', async t => {
  const f = await fixture(t), { root } = f;
  assert.equal(root.querySelector('.signin').disabled, true);
  const consent = root.querySelector('input');
  consent.checked = true;
  consent.dispatchEvent(new f.window.Event('change'));
  root.querySelector('.signin').click();
  await new Promise(resolve => f.window.setTimeout(resolve, 0));
  assert.match(root.querySelector('.status').textContent, /site header first/);
  assert.equal(f.calls.length, 0);
});

async function addressOnlyChat(t) {
  const { root, window, document } = await fixture(t);
  const calls = [];
  window.fetch = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('/invitation')) return Response.json({ invited: true, accessMode: 'address-only' });
    if (url.endsWith('/challenge')) return Response.json({ message: 'challenge', accessMode: 'address-only' });
    if (url.endsWith('/session')) return Response.json({
      token: 'a'.repeat(64), wallet: window._wallet.address, expiresAt: Date.now() + 60000,
      capabilities: { reviews: false }, handoff: { commit: '1'.repeat(40), digest: '2'.repeat(64) },
    });
    if (url.endsWith('/budget')) return Response.json({ spent: 5, monthlyBudget: 50, currency: 'usd',
      month: new Date().toISOString().slice(0, 7), updatedAt: new Date().toISOString() });
    if (url.endsWith('/chat') && JSON.parse(init.body).message === 'parle vous francaise?') {
      return Response.json({ answer: 'Oui, je parle français !', abstained: false,
        sources: [], routing: { attempts: 0, review: 'ready' } });
    }
    if (url.endsWith('/chat')) return Response.json({ answer: 'Hello', sources: [{
      kind: 'live-opportunities', file: 'Current earning opportunities', line: 1,
      url: 'https://decentbusking.onrender.com/api/promotions',
      references: [{ label: 'Funding block', url: 'https://basescan.org/block/123' }],
    }] });
    throw new Error(`Unexpected request: ${url}`);
  };
  document.dispatchEvent(new window.Event('wallet-connected'));
  await new Promise(resolve => window.setTimeout(resolve, 5));
  return { root, window, document, calls };
}

test('address-only chat checks the invitation and opens a session without a wallet signature', async t => {
  const { root, window, document, calls } = await addressOnlyChat(t);
  assert.equal(root.querySelector('.consent').hidden, true);
  assert.equal(root.querySelector('.signin').hidden, true);
  assert.equal(root.querySelector('.privacy-info').hidden, false);
  root.querySelector('textarea').value = 'Hello';
  root.querySelector('form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  await new Promise(resolve => window.setTimeout(resolve, 10));
  assert.equal(root.querySelector('.transcript').textContent.includes('Hello'), true);
  assert.equal(root.querySelector('.cabin-foot').hidden, false);
  assert.match(root.querySelector('.budget-label').textContent, /\$45\.00 left of \$50\.00/);
  assert.equal(root.querySelector('.budget-progress').value, 90);
  assert.deepEqual(JSON.parse(calls.find(call => call.url.endsWith('/session')).init.body), { message: 'challenge' });
  assert.equal(calls.some(call => call.url.endsWith('/reviews') || call.url.endsWith('/usage')), false);
  const earn = root.querySelector('.path-sun');
  earn.click();
  earn.click();
  await new Promise(resolve => window.setTimeout(resolve, 10));
  const questions = calls.filter(call => call.url.endsWith('/chat'));
  assert.equal(questions.length, 2, 'One shortcut selection makes exactly one additional chat request');
  assert.equal(JSON.parse(questions[1].init.body).message, earn.dataset.starter);
  assert.equal(root.querySelector('textarea').value, '');
  assert.equal(root.querySelectorAll('.transcript article').length, 4);
  assert.equal(root.querySelectorAll('a[href="https://basescan.org/block/123"]').length, 2);
  let reports = 0;
  document.addEventListener('open-issue-helper', () => reports++);
  root.querySelector('.report-issue').click();
  await new Promise(resolve => window.setTimeout(resolve, 10));
  assert.match(JSON.parse(calls.filter(call => call.url.endsWith('/chat')).at(-1).init.body).message, /bug catcher/);
  assert.equal(reports, 0, 'The bug shortcut asks DBusker; it does not silently submit a report');

  root.querySelector('textarea').value = 'parle vous francaise?';
  root.querySelector('form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  await new Promise(resolve => window.setTimeout(resolve, 10));
  assert.match(root.querySelector('.from-dbusker:last-child').textContent, /je parle français/);
  assert.doesNotMatch(root.querySelector('.route-result').textContent, /not found/);
  assert.doesNotMatch(root.querySelector('.status').textContent, /links|doesn't know/);
});

test('chat keeps native arrow editing and sends only on plain Enter', async t => {
  const { root, window, calls } = await addressOnlyChat(t);
  const question = root.querySelector('textarea');
  const press = (key, options) => question.dispatchEvent(new window.KeyboardEvent('keydown',
    { key, bubbles: true, composed: true, cancelable: true, ...options }));
  const flightKeys = [];
  window.addEventListener('keydown', event => {
    flightKeys.push(event.key);
    if (event.key.startsWith('Arrow')) event.preventDefault();
  });
  question.value = '   ';
  press('Enter');
  question.value = 'Bonjour\nDBusker';
  for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'w']) assert.ok(press(key), key);
  assert.deepEqual(flightKeys, []);
  assert.ok(press('Enter', { shiftKey: true }));
  assert.ok(press('Enter', { isComposing: true }));
  press('Enter', { repeat: true });
  assert.equal(calls.some(call => call.url.endsWith('/challenge')), false);
  assert.equal(press('Enter'), false);
  press('Enter');
  await new Promise(resolve => window.setTimeout(resolve, 10));
  const chats = calls.filter(call => call.url.endsWith('/chat'));
  assert.deepEqual(chats.map(call => JSON.parse(call.init.body).message), ['Bonjour\nDBusker']);
  assert.equal(question.value, '');
});

test('shortcuts respect signed-session consent instead of sending or opening a wallet prompt', async t => {
  const f = await fixture(t), { root } = f;
  const route = root.querySelector('.path-tools');
  route.click();
  assert.match(root.querySelector('textarea').value, /not a coder/);
  assert.match(root.querySelector('.status').textContent, /not sent/);
  assert.equal(root.querySelector('textarea').disabled, true);
  assert.equal(root.activeElement, root.querySelector('input'));
  assert.equal(root.querySelector('.transcript').children.length, 0);
  assert.equal(f.calls.length, 0);
});

test('portrait welcome and illustrated paths preserve readable accessible names', async t => {
  const { root } = await fixture(t);
  assert.doesNotMatch(root.querySelector('.launcher').textContent, /friendly signal/i);
  assert.equal(root.querySelector('.hello').textContent, 'How can I help you, Earthling?');
  assert.match(root.querySelector('.greeting').textContent, /How can I help you, Earthling\?/);
  assert.match(root.querySelector('.portrait-port img').alt, /DBusker/);
  for (const route of root.querySelectorAll('[data-starter]')) {
    assert.ok(route.querySelector('[aria-hidden="true"]'));
    assert.ok(route.getAttribute('aria-label').includes(route.dataset.label));
  }
});

test('mode selection defaults to Balanced and changes only the compute explanation, without requests or persistence', async t => {
  const { root, window, calls } = await fixture(t);
  const mode = root.querySelector('#dbusker-mode');
  assert.ok(root.querySelector('form').contains(mode));
  assert.equal(root.querySelector('textarea').placeholder, 'Your question');
  assert.ok(root.querySelector('form').contains(root.querySelector('.privacy-info')));
  assert.match(root.querySelector('.mode-label').title, /Efficient.*Deep dive/);
  assert.equal(mode.value, 'balanced');
  assert.deepEqual([...mode.options].map(option => option.value), ['efficient', 'balanced', 'deep']);
  mode.value = 'efficient';
  mode.dispatchEvent(new window.Event('change'));
  assert.match(root.querySelector('.mode-note').textContent, /One light-model pass/);
  assert.match(root.querySelector('.mode-note').textContent, /Efficient selected for your next question/);
  assert.match(root.querySelector('.mode-note').textContent, /does not resend/);
  assert.equal(root.querySelector('.mode-note').getAttribute('aria-live'), 'polite');
  mode.value = 'deep';
  mode.dispatchEvent(new window.Event('change'));
  assert.match(root.querySelector('.mode-note').textContent, /missing evidence/);
  assert.equal(calls.length, 0);
  assert.equal(window.localStorage.length, 0);
});

test('avatar pathways support hover, keyboard Escape and touch without opening the bug helper', async t => {
  const { root, window, document } = await fixture(t);
  const portrait = root.querySelector('.portrait-port'), paths = root.querySelector('.starters');
  let reports = 0;
  document.addEventListener('open-issue-helper', () => reports++);
  assert.equal(paths.hidden, true);
  portrait.dispatchEvent(new window.Event('pointerenter'));
  assert.equal(paths.hidden, false);
  root.querySelector('.issue-info-toggle').click();
  assert.equal(paths.hidden, true);
  assert.equal(root.querySelector('.issue-info').hidden, false);
  assert.equal(reports, 0);
  portrait.focus();
  assert.equal(paths.hidden, false);
  portrait.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(paths.hidden, true);
  portrait.click();
  assert.equal(paths.hidden, false);
  portrait.click();
  assert.equal(paths.hidden, true);
});

test('wallet switch clears an in-flight sign-in and cannot leak its session into the new account', async t => {
  const f = await fixture(t), { root, window } = f;
  let finishSignature;
  window._wallet = { address: '0x1111111111111111111111111111111111111111', chainId: 8453,
    signer: { signMessage: () => new Promise(resolve => { finishSignature = resolve; }) } };
  window.fetch = async url => Response.json(url.endsWith('/invitation')
    ? { invited: true } : { message: 'offline test challenge' });
  root.querySelector('input').checked = true;
  root.querySelector('input').dispatchEvent(new window.Event('change'));
  root.querySelector('.signin').click();
  await new Promise(resolve => window.setTimeout(resolve, 0));
  window._wallet.address = '0x2222222222222222222222222222222222222222';
  f.document.dispatchEvent(new window.Event('wallet-connected'));
  finishSignature('offline-signature');
  await new Promise(resolve => window.setTimeout(resolve, 0));
  assert.equal(root.querySelector('textarea').disabled, true);
  assert.equal(root.querySelector('.transcript').children.length, 0);
  assert.equal(root.querySelector('.signout').hidden, true);
});

test('signed-in chat renders answers as text, cites sources and clears on disconnect', async t => {
  const f = await fixture(t), { root, window } = f;
  const address = '0x1111111111111111111111111111111111111111', token = 'a'.repeat(64);
  const calls = [];
  window._wallet = { address, chainId: 8453, signer: { signMessage: async () => 'offline-signature' } };
  window.fetch = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('/invitation')) return Response.json({ invited: true });
    if (url.endsWith('/challenge')) return Response.json({ message: 'offline challenge' });
    if (url.endsWith('/session') && init.method === 'POST') return Response.json({
      token, wallet: address, expiresAt: Date.now() + 60000,
      handoff: { commit: '1'.repeat(40), digest: '2'.repeat(64) },
    });
    if (url.endsWith('/chat')) return Response.json({
      answer: '<img src=x onerror=alert(1)> is plain text, not markup.', abstained: false,
      routing: { mode: 'efficient', models: ['offline-light-model'], attempts: 1, review: 'ready' },
      sources: [{ file: 'README.md', line: 1,
        url: `https://github.com/TheJollyLaMa/DecentBusking/blob/${'1'.repeat(40)}/README.md#L1` }],
    });
    return Response.json({ cleared: true });
  };
  const consent = root.querySelector('input');
  consent.checked = true;
  consent.dispatchEvent(new window.Event('change'));
  root.querySelector('.signin').click();
  await new Promise(resolve => window.setTimeout(resolve, 5));
  assert.equal(root.querySelector('textarea').disabled, false);
  root.querySelector('#dbusker-mode').value = 'efficient';
  root.querySelector('textarea').value = 'Can I listen?';
  root.querySelector('form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  await new Promise(resolve => window.setTimeout(resolve, 5));
  assert.equal(root.querySelector('.transcript img'), null);
  assert.equal(root.querySelector('.transcript a').textContent, 'README.md:1');
  const chat = calls.find(call => call.url.endsWith('/chat'));
  assert.equal(chat.init.headers.Authorization, `Bearer ${token}`);
  assert.equal(JSON.parse(chat.init.body).consent, true);
  assert.equal(JSON.parse(chat.init.body).mode, 'efficient');
  assert.match(root.querySelector('.route-result').textContent, /efficient.*offline-light-model.*1 provider pass/);
  assert.match(root.querySelector('.route-result').textContent, /^Last answer:/);
  assert.match(root.querySelector('.transcript').textContent, /plain text/);
  const hash = `0x${'a'.repeat(64)}`;
  window.fetch = async () => Response.json({ answer: 'Verified subset, not lifetime income.', sources: [{
    kind: 'chain', file: 'Base wallet earnings evidence', url: `https://basescan.org/address/${address}`,
    references: [{ url: `https://basescan.org/tx/${hash}`, label: 'Payment transaction' },
      { url: 'https://basescan.org/block/53199272', label: 'Base block 53199272' }],
  }] });
  root.querySelector('textarea').value = 'When was I paid?';
  root.querySelector('form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  await new Promise(resolve => window.setTimeout(resolve, 5));
  assert.equal(root.querySelector(`a[href="https://basescan.org/tx/${hash}"]`).textContent, 'Payment transaction');
  assert.equal(root.querySelector('a[href="https://basescan.org/block/53199272"]').target, '_blank');
  window.fetch = async () => Response.json({ answer: 'Do not display this.', sources: [{
    kind: 'chain', file: 'Unsafe', url: 'https://basescan.org.evil.example/tx/' + hash,
  }] });
  root.querySelector('textarea').value = 'Check another payment';
  root.querySelector('form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  await new Promise(resolve => window.setTimeout(resolve, 5));
  assert.match(root.querySelector('.status').textContent, /unexpected source URL/);
  assert.ok(!root.querySelector('.transcript').textContent.includes('Do not display this.'));
  window.fetch = async () => Response.json({ error: 'Answer space exceeded. [model:output_limit]' }, { status: 503 });
  root.querySelector('textarea').value = 'Another question';
  root.querySelector('form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  await new Promise(resolve => window.setTimeout(resolve, 5));
  assert.match(root.querySelector('.status').textContent, /Efficient.*did not return an answer.*model:output_limit/);
  assert.equal(root.querySelector('textarea').value, 'Another question', 'Failed question remains editable');
  assert.equal(root.querySelector('textarea').disabled, false);
  assert.equal(root.querySelectorAll('.from-dbusker').length, 2, 'No success-shaped answer is added on failure');
  window.fetch = async () => Response.json({ cleared: true });
  f.document.dispatchEvent(new window.Event('wallet-disconnected'));
  assert.equal(root.querySelector('.transcript').children.length, 0);
  assert.equal(root.querySelector('.route-result').textContent, '');
  assert.equal(root.querySelector('textarea').disabled, true);
});

test('usage is private UI data and an exchange is shared only after a deliberate preview action, with deletion', async t => {
  const { root, window, document } = await fixture(t);
  const address = '0x1111111111111111111111111111111111111111', exchangeId = 'c'.repeat(64);
  const calls = [];
  let shared = false;
  const usage = { calls: 2, inputTokens: 123, outputTokens: 45, usageMissing: 1, startedAt: '2026-10-28T19:00:00Z' };
  window._wallet = { address, chainId: 8453, signer: { signMessage: async () => 'offline-signature' } };
  window.fetch = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('/challenge')) return Response.json({ message: 'challenge' });
    if (url.endsWith('/session') && init.method === 'POST') return Response.json({
      token: 'a'.repeat(64), wallet: address, expiresAt: Date.now() + 60000,
      usage, capabilities: { reviews: true, chain: true },
      handoff: { commit: '1'.repeat(40), digest: '2'.repeat(64) },
    });
    if (url.endsWith('/usage')) return Response.json(usage);
    if (url.endsWith('/reviews')) return Response.json({ reviews: shared ? [{ id: exchangeId, expiresAt: Date.now() + 100000 }] : [] });
    if (url.endsWith('/chat')) return Response.json({ answer: 'A helpful answer', sources: [], exchangeId,
      routing: { mode: 'efficient', models: ['offline'], attempts: 1, review: 'ready' }, handoffDigest: '2'.repeat(64) });
    if (url.endsWith('/review')) {
      assert.deepEqual(JSON.parse(init.body), { exchangeId, consent: true });
      shared = true; return Response.json({ id: exchangeId });
    }
    if (url.endsWith(`/review/${exchangeId}`)) {
      assert.equal(init.method, 'DELETE'); shared = false; return Response.json({ deleted: true });
    }
    return Response.json({ cleared: true });
  };
  root.querySelector('input').checked = true;
  root.querySelector('input').dispatchEvent(new window.Event('change'));
  root.querySelector('.signin').click();
  await new Promise(resolve => window.setTimeout(resolve, 10));
  assert.match(root.querySelector('.usage-note').textContent, /2 provider passes.*123 in \/ 45 out/);
  assert.equal(root.querySelector('.handoff'), null);
  root.querySelector('textarea').value = 'PRIVATE question';
  root.querySelector('form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  await new Promise(resolve => window.setTimeout(resolve, 10));
  assert.equal(root.querySelector('.review-share').hidden, false);
  assert.equal(root.querySelector('.review-share').open, false);
  assert.match(root.querySelector('.review-preview').textContent, /PRIVATE question.*|A helpful answer/);
  assert.equal(calls.filter(call => call.url.endsWith('/review')).length, 0, 'No automatic sharing');
  root.querySelector('.review-share').open = true;
  root.querySelector('.share-exchange').click();
  await new Promise(resolve => window.setTimeout(resolve, 10));
  assert.equal(shared, true);
  assert.match(root.querySelector('.review-status').textContent, /Shared with the steward/);
  root.querySelector('.shared-reviews button').click();
  await new Promise(resolve => window.setTimeout(resolve, 10));
  assert.equal(shared, false);
  assert.match(root.querySelector('.review-status').textContent, /deleted/);
  document.dispatchEvent(new window.Event('wallet-disconnected'));
  assert.equal(root.querySelector('.usage-note').textContent, '');
  assert.equal(root.querySelector('.review-preview').textContent, '');
  assert.equal(root.querySelector('.shared-reviews').children.length, 0);
});

test('service URL requires HTTPS outside explicit localhost and never embeds credentials', () => {
  assert.equal(validServiceUrl('https://agent.example.org/'), 'https://agent.example.org');
  assert.throws(() => validServiceUrl('http://agent.example.org'), /HTTPS/);
  assert.throws(() => validServiceUrl('https://user:pass@agent.example.org'), /HTTPS/);
});
