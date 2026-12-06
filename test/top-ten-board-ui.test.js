const test = require('node:test');
const assert = require('node:assert/strict');

test('Hype pins the real chart, updates live ranks independently, and restores drawer state at handoff', async t => {
  const globals = ['document', 'window', 'fetch', 'setTimeout', 'clearTimeout', 'sessionStorage'];
  const original = Object.fromEntries(globals.map(key => [key, global[key]]));
  t.after(() => { for (const key of globals) global[key] = original[key]; });
  class Node extends EventTarget {
    constructor() {
      super();
      this.children = [];
      this.dataset = {};
      this.attributes = {};
      this.className = '';
      this.style = { setProperty() {} };
      this.scrollTop = 0;
      const classes = () => new Set(this.className.split(' ').filter(Boolean));
      this.classList = {
        contains: name => classes().has(name),
        add: name => { this.className = [...classes().add(name)].join(' '); },
        remove: name => { const next = classes(); next.delete(name); this.className = [...next].join(' '); },
        toggle: (name, enabled) => enabled ? this.classList.add(name) : this.classList.remove(name),
      };
    }
    append(...nodes) { for (const node of nodes) { node.parent = this; this.children.push(node); } }
    appendChild(node) { this.append(node); return node; }
    before(node) { node.parent = this.parent; this.parent.children.splice(this.parent.children.indexOf(this), 0, node); }
    after(node) { node.parent = this.parent; this.parent.children.splice(this.parent.children.indexOf(this) + 1, 0, node); }
    remove() { this.parent.children = this.parent.children.filter(node => node !== this); }
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
    setAttribute(name, value) { this.attributes[name] = value; }
    getAttribute(name) { return this.attributes[name] ?? null; }
    removeAttribute(name) { delete this.attributes[name]; }
    contains(node) { return node === this || this.children.some(child => child.contains(node)); }
    querySelectorAll(selector) {
      const names = selector.split(',').map(part => part.trim().replace(/^\./, '').split('[')[0]);
      return this.children.flatMap(child => [...(names.some(name => child.classList.contains(name)) ? [child] : []), ...child.querySelectorAll(selector)]);
    }
    querySelector(selector) {
      const found = this.querySelectorAll(selector)[0];
      if (found || this.id !== 'payment-celebration-root' || !selector.startsWith('.payment-')) return found || null;
      const paymentNode = new Node();
      paymentNode.className = selector.slice(1);
      this.append(paymentNode);
      return paymentNode;
    }
    getBoundingClientRect() { return { top: 0, bottom: 60, left: 0, width: 400, height: 60 }; }
    getAnimations() {
      return this.classList.contains('top-ten-song-title-text')
        ? [this.titleAnimation ||= { currentTime: 0 }] : [];
    }
    focus() { document.activeElement = this; }
    showModal() { this.open = true; }
    close() { this.open = false; this.dispatchEvent(new Event('close')); }
    scrollIntoView() { this.scrolled = true; }
  }
  const ids = Object.fromEntries(['top-ten-tab', 'top-ten-panel', 'top-ten-content', 'top-ten-status', 'top-ten-week', 'top-ten-panel-close',
    'top-ten-info', 'top-ten-instructions', 'top-ten-instructions-close']
    .map(id => [id, new Node()]));
  const panel = ids['top-ten-panel'];
  const heading = new Node();
  heading.className = 'top-ten-panel-heading';
  heading.append(ids['top-ten-week'], ids['top-ten-panel-close']);
  panel.append(heading, ids['top-ten-status'], ids['top-ten-content']);
  ids['top-ten-tab'].setAttribute('aria-expanded', 'false');
  const doc = new EventTarget();
  doc.head = new Node();
  doc.body = new Node();
  doc.body.append(ids['top-ten-tab'], panel);
  doc.getElementById = id => ids[id] || null;
  doc.createElement = () => new Node();
  doc.createElementNS = () => new Node();
  doc.hidden = false;
  doc.activeElement = null;
  global.document = doc;
  global.window = { DecentConfig: { ipfsUploadServiceUrl: 'https://worker.test' },
    matchMedia: () => Object.assign(new EventTarget(), { matches: true }) };
  const timers = new Map();
  let timerId = 0;
  global.setTimeout = (callback, delay) => { timers.set(++timerId, { callback, delay }); return timerId; };
  global.clearTimeout = id => timers.delete(id);
  const tracks = [{ trackId: 'a', title: 'A', artist: 'Artist', votes: 10, plays: 1 },
    { trackId: 'b', title: 'B', artist: 'Artist', votes: 5, plays: 1 }];
  const now = Date.now();
  const hype = { instanceId: 'preview', status: 'ready', startAt: new Date(now - 1000).toISOString(),
    endAt: new Date(now + 3600_000).toISOString(), tracks: tracks.map((track, index) => ({ ...track, openingRank: index + 1 })), skipped: [] };
  let radio = { serverTime: now, activeShow: { id: 'friday-top10-hype' }, topTenHype: hype,
    nowPlaying: { trackId: 'b', title: 'B', hype: { openingRank: 2, encore: false } } };
  const weekly = { ready: true, currentPeriod: { week: 'NY-2026-10-12' }, fundShareBps: 10000,
    funds: { top10: { balanceUnits: '11000000', reservedUnits: '1000000', budgetUnits: '10000000' } } };
  let funds = { ready: true, funds: { 'dbusk-top10': { balanceUnits: '21000000', balanceAvailable: true } } };
  let fundsAvailable = true;
  let delayedFunds = null;
  let requestsHang = false;
  global.fetch = async url => {
    if (url.includes('/api/funds') || url.includes('/api/payroll/weekly')) {
      assert.equal(new URL(url).searchParams.get('view'), 'summary', 'prizes must not wait for full transaction histories');
    }
    if (requestsHang) return new Promise(() => {});
    if (url.includes('/api/funds') && delayedFunds) await delayedFunds;
    return { ok: !url.includes('/api/funds') || fundsAvailable, json: async () => url.includes('/history')
      ? { weeks: [{ current: true, week: 'NY-2026-10-12', tracks }] }
      : url.includes('/payroll') ? weekly : url.includes('/funds') ? funds : radio };
  };
  const stored = new Map();
  global.sessionStorage = {
    getItem: key => stored.get(key) || null,
    setItem: (key, value) => stored.set(key, value),
    removeItem: key => stored.delete(key),
  };
  global.sessionStorage.setItem('decentbusking:weekly-top-ten', JSON.stringify({
    savedAt: Date.now(),
    report: { current: true, week: 'NY-2026-10-12', tracks },
  }));
  const { initTopTenBoard } = await import('../js/top-ten-board.mjs');
  initTopTenBoard();
  const publish = () => doc.dispatchEvent(new CustomEvent('dbusk-radio-state', { detail: radio }));
  const settle = async () => { await new Promise(resolve => setImmediate(resolve)); };
  publish();
  assert.equal(panel.querySelectorAll('.top-ten-song').length, 2, 'the saved chart renders before any network refresh completes');
  await settle();
  assert.equal(ids['top-ten-tab'].getAttribute('aria-expanded'), 'true');
  assert.equal(ids['top-ten-panel-close'].getAttribute('aria-disabled'), null, 'Hype panel can be minimized');
  assert.equal(panel.querySelectorAll('.hype-festival').length, 1);
  assert.equal(panel.querySelectorAll('.top-ten-playlist-add').length, 2);
  assert.equal(panel.querySelectorAll('.top-ten-watchlist-add').length, 2);
  assert.equal(panel.querySelector('.top-ten-playlist-add').textContent, '+');
  assert.equal(panel.querySelector('.top-ten-watchlist-add').textContent, '👀');
  assert.match(panel.querySelector('.top-ten-prize').innerHTML, /\$10\.00/, 'latest ledger balance, not stale payroll budget');
  panel.querySelector('.top-ten-song-title-text').getAnimations()[0].currentTime = 8200;
  funds = { ...funds, funds: { 'dbusk-top10': { balanceUnits: '31000000', balanceAvailable: true } } };
  doc.dispatchEvent(new CustomEvent('fund-state-updated', { detail: { ...funds, weekly } }));
  assert.match(panel.querySelector('.top-ten-prize').innerHTML, /\$15\.00/, 'header refresh immediately updates the visible chart');
  assert.equal(panel.querySelector('.top-ten-song-title-text').getAnimations()[0].currentTime, 8200,
    'chart refresh preserves title scrolling so the end remains reachable');
  doc.dispatchEvent(new CustomEvent('fund-state-updated', { detail: { funds: {
    'dbusk-top10': { balanceUnits: null, balanceAvailable: false },
  }, weekly } }));
  assert.equal(panel.querySelector('.top-ten-prize').textContent, '—', 'unavailable balances never leave stale prize estimates');
  assert.match(ids['top-ten-status'].textContent, /unavailable/);
  doc.dispatchEvent(new CustomEvent('fund-state-updated', { detail: { ...funds, weekly: {
    ...weekly, currentPeriod: { week: 'another-week' },
  } } }));
  assert.equal(panel.querySelector('.top-ten-prize').textContent, '—', 'never use a different week’s payroll');
  doc.dispatchEvent(new CustomEvent('fund-state-updated', { detail: { ...funds, weekly } }));
  assert.match(panel.querySelector('.top-ten-watchlist-add').getAttribute('aria-label'), /watchlist/);
  doc.dispatchEvent(new Event('click'));
  assert.equal(ids['top-ten-tab'].getAttribute('aria-expanded'), 'true', 'stray page clicks do not hide the Hype board');
  ids['top-ten-panel-close'].dispatchEvent(new Event('click'));
  assert.equal(ids['top-ten-tab'].getAttribute('aria-expanded'), 'false', 'close button minimizes during Hype');
  publish();
  assert.equal(ids['top-ten-tab'].getAttribute('aria-expanded'), 'false', 'radio polls do not re-open a minimized Hype panel');
  assert.equal(panel.querySelectorAll('.hype-festival').length, 1, 'festival stays mounted while minimized');
  ids['top-ten-tab'].dispatchEvent(new Event('click'));
  await settle();
  assert.equal(ids['top-ten-tab'].getAttribute('aria-expanded'), 'true');
  ids['top-ten-info'].dispatchEvent(new Event('click'));
  assert.equal(ids['top-ten-instructions'].open, true);
  const modalEscape = new Event('keydown', { cancelable: true }); modalEscape.key = 'Escape';
  ids['top-ten-instructions'].dispatchEvent(modalEscape);
  assert.equal(modalEscape.defaultPrevented, true);
  assert.equal(ids['top-ten-instructions'].open, false);
  assert.equal(doc.activeElement, ids['top-ten-info']);
  assert.equal(ids['top-ten-tab'].getAttribute('aria-expanded'), 'true');
  ids['top-ten-info'].dispatchEvent(new Event('click'));
  ids['top-ten-instructions-close'].dispatchEvent(new Event('click'));
  assert.equal(ids['top-ten-instructions'].open, false);
  const escape = new Event('keydown'); escape.key = 'Escape'; doc.dispatchEvent(escape);
  assert.equal(ids['top-ten-tab'].getAttribute('aria-expanded'), 'false', 'Escape minimizes during Hype');
  ids['top-ten-tab'].dispatchEvent(new Event('click'));
  await settle();
  doc.dispatchEvent(new CustomEvent('left-drawer-open', { detail: 'djuke' }));
  assert.equal(ids['top-ten-tab'].getAttribute('aria-expanded'), 'false', 'another drawer may take over during Hype');
  ids['top-ten-tab'].dispatchEvent(new Event('click'));
  await settle();
  tracks[1].votes = 20;
  const refresh = [...timers.values()].find(timer => timer.delay === 15000);
  await refresh.callback();
  fundsAvailable = false;
  await refresh.callback();
  assert.equal(panel.querySelector('.top-ten-prize').textContent, '—', 'ledger outage does not fall back to stale payroll money');
  assert.match(ids['top-ten-status'].textContent, /unavailable/);
  fundsAvailable = true;
  await refresh.callback();
  let releaseFunds;
  delayedFunds = new Promise(resolve => { releaseFunds = resolve; });
  const staleRefresh = refresh.callback();
  doc.dispatchEvent(new CustomEvent('fund-state-updated', { detail: {
    funds: { 'dbusk-top10': { balanceUnits: '41000000', balanceAvailable: true } }, weekly,
  } }));
  releaseFunds();
  await staleRefresh;
  assert.match(panel.querySelector('.top-ten-prize').innerHTML, /\$20\.00/, 'a slower chart request cannot overwrite a newer header update');
  delayedFunds = null;
  const first = panel.querySelector('.top-ten-song');
  assert.equal(first.dataset.trackId, 'b');
  assert.equal(first.querySelector('.top-ten-opening-rank').textContent, 'Opening #2 · live #1');
  assert.equal(panel.querySelector('.hype-position').textContent, 'OPENING #2');
  radio = { serverTime: now, activeShow: { type: 'live_performance', id: 'friday-live-performance' } };
  publish();
  assert.equal(panel.querySelectorAll('.hype-festival').length, 0);
  assert.equal(panel.querySelectorAll('.top-ten-opening-rank').length, 0);
  assert.equal(ids['top-ten-panel-close'].getAttribute('aria-disabled'), null);
  assert.equal(ids['top-ten-tab'].getAttribute('aria-expanded'), 'false');
  ids['top-ten-tab'].dispatchEvent(new Event('click'));
  await settle();
  assert.equal(ids['top-ten-tab'].getAttribute('aria-expanded'), 'true');
  radio = { serverTime: now, activeShow: { id: 'friday-top10-hype' }, topTenHype: hype, nowPlaying: null };
  publish();
  radio = { serverTime: now, activeShow: { id: 'normal-rotation' } };
  publish();
  assert.equal(ids['top-ten-tab'].getAttribute('aria-expanded'), 'true', 'preserve a panel the listener had already opened');
  radio.nowPlaying = { trackId: 'devert:2', title: 'Live Advert', isDevert: true, adVotes: { up: 3, down: 1, net: 2 } };
  publish();
  const advert = panel.querySelector('.is-live-advert');
  assert.ok(advert);
  assert.equal(advert.querySelector('.top-ten-live-badge').textContent, 'ADVERT · LIVE NOW');
  assert.equal(advert.querySelector('.top-ten-net-votes').textContent, '+2');
  assert.equal(advert.querySelector('.top-ten-playlist-add'), null);
  radio.nowPlaying.adVotes = { up: 3, down: 2, net: 1 };
  doc.dispatchEvent(new CustomEvent('dbusk-radio-vote-recorded'));
  await settle();
  assert.equal(panel.querySelector('.is-live-advert').querySelector('.top-ten-net-votes').textContent, '+1');
  radio.nowPlaying = { trackId: 'b', title: 'B' };
  publish();
  assert.equal(panel.querySelector('.is-live-advert'), null, 'advert row disappears immediately on song handoff');
  for (const vote of [1, -1]) {
    const click = new Event('click');
    Object.defineProperty(click, 'target', { value: { closest: selector => selector === '[data-radio-vote]' ? {} : null } });
    doc.dispatchEvent(click);
    assert.equal(ids['top-ten-tab'].getAttribute('aria-expanded'), 'true', 'voting does not fold the ordinary weekly chart');
    tracks[1].votes += vote;
    doc.dispatchEvent(new CustomEvent('dbusk-radio-vote-recorded', { detail: { playId: 'play-b', vote } }));
    await settle();
    const song = panel.querySelectorAll('.top-ten-song').find(node => node.dataset.trackId === 'b');
    assert.equal(song.querySelector('.top-ten-net-votes').textContent, `+${tracks[1].votes}`, 'confirmed votes immediately refresh the chart');
  }
  doc.dispatchEvent(new Event('click'));
  assert.equal(ids['top-ten-tab'].getAttribute('aria-expanded'), 'false', 'unrelated outside clicks still close the ordinary chart');
  tracks[1].votes++;
  doc.dispatchEvent(new CustomEvent('dbusk-radio-vote-recorded'));
  await settle();
  assert.equal(ids['top-ten-tab'].getAttribute('aria-expanded'), 'false', 'a vote confirmation does not reopen a closed panel');
  requestsHang = true;
  ids['top-ten-tab'].dispatchEvent(new Event('click'));
  await settle();
  assert.equal(panel.querySelectorAll('.top-ten-song').length, 2, 'opening the tab never hides the retained chart while requests refresh');
  assert.equal(ids['top-ten-tab'].getAttribute('aria-expanded'), 'true');
  for (const timeout of [...timers.values()].filter(timer => timer.delay === 8000)) timeout.callback();
  await settle();
  await settle();
  assert.match(ids['top-ten-status'].textContent, /timed out/);
  assert.equal(panel.querySelectorAll('.top-ten-song').length, 2, 'a timed-out refresh keeps the saved chart visible');
  requestsHang = false;
  radio = { serverTime: now, activeShow: { id: 'friday-top10-hype' }, topTenHype: { ...hype, endAt: new Date(now + 2000).toISOString() } };
  publish();
  const deadline = [...timers.values()].find(timer => timer.delay === 2000);
  const originalFestival = panel.querySelector('.hype-festival');
  const wallet = '0x405Bb3Cdf23833bb27BAD6629b7cd4f01688235f';
  const policy = { bookingId: 'friday-program', mode: 'adverts', breakKind: 'lead-in', program: {
    artist: 'withinthevacuum', wallet, endsAt: now + 1500000 } };
  radio = { serverTime: now, activeShow: { type: 'live_audio_ads' }, liveAudio: { policy, status: 'OFF-AIR' } };
  publish();
  assert.equal(panel.querySelector('.hype-festival'), originalFestival, 'existing stage survives Top10 handoff');
  assert.equal(panel.querySelector('.hype-on-air').textContent, 'AD BREAK');
  assert.equal(panel.querySelector('.hype-live-artist').hidden, false);
  policy.mode = 'live'; delete policy.breakKind;
  radio.liveAudio.status = 'RECONNECTING'; publish();
  assert.equal(panel.querySelector('.hype-on-air').textContent, 'OFF AIR', 'clock alone never announces artist on-air');
  radio.liveAudio.status = 'ON-AIR'; publish();
  assert.equal(panel.querySelector('.hype-on-air').textContent, 'ON AIR');
  const card = panel.querySelector('.hype-live-artist');
  let opened;
  doc.addEventListener('open-creator-profile', event => { opened = event.detail.address; });
  card.children[1].dispatchEvent(new Event('click'));
  assert.equal(opened, wallet, 'reuses real creator songs/albums profile');
  assert.equal(card.children[2].href, `https://basescan.org/address/${wallet}`);
  assert.match(card.children[3].textContent, new RegExp(wallet));
  policy.mode = 'adverts'; policy.breakKind = 'outro'; radio.liveAudio.status = 'OFF-AIR'; publish();
  assert.equal(panel.querySelector('.hype-festival'), originalFestival);
  assert.equal(panel.querySelector('.hype-on-air').textContent, 'AD BREAK');
  radio = { serverTime: now + 1500000, activeShow: { type: 'normal_rotation' }, liveAudio: null }; publish();
  assert.equal(panel.querySelectorAll('.hype-festival').length, 0);
  radio = { serverTime: now, activeShow: { id: 'friday-top10-hype' }, topTenHype: { ...hype, endAt: new Date(now + 2000).toISOString() } };
  publish();
  deadline.callback();
  assert.equal(panel.querySelectorAll('.hype-festival').length, 0, 'known deadline cleans up even without another server response');
});
