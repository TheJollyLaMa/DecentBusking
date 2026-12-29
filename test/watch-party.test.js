const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../js/watch-party.mjs'), 'utf8')
  .replace(/^import[^\n]*\n/gm, '').replace(/export /g, '')
  .replace(/if \(typeof document !== 'undefined' && typeof window[\s\S]*$/, '');

function fakeNode(tag) {
  return { tag, children: [], dataset: {}, hidden: false, attrs: {}, listeners: {}, style: { setProperty(k, v) { this[k] = v; } },
    classList: { set: new Set(), toggle(name, on) { on ? this.set.add(name) : this.set.delete(name); }, add(n) { this.set.add(n); }, remove(n) { this.set.delete(n); } },
    setAttribute(name, value) { this.attrs[name] = value; },
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = nodes; },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    removeEventListener() {},
    remove() {} };
}

function harness() {
  const store = new Map();
  const holds = [];
  const docListeners = {};
  const context = vm.createContext({
    URLSearchParams, console, Date, Math, Number, String,
    window: { innerWidth: 1200, addEventListener() {}, removeEventListener() {} },
    document: { createElement: fakeNode, body: fakeNode('body'),
      addEventListener(type, fn) { docListeners[type] = fn; }, removeEventListener() {} },
  });
  vm.runInContext(source, context);
  const clock = { now: Date.parse('2026-12-20T02:00:00Z') };
  const memory = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  const party = context.mountWatchParty({ hold: on => holds.push(on), now: () => clock.now, storage: memory, session: memory,
    anchor: () => ({ getBoundingClientRect: () => ({ bottom: 148 }) }) });
  const card = context.document.body.children[0];
  const heading = card.children[0];
  return { context, clock, party, card, holds, store, heading, emit: state => docListeners['dbusk-radio-state']({ detail: state }),
    closeup: view => docListeners['dbusk:star-closeup']({ detail: { view } }),
    frame: () => card.children[1].children[0].children[0] };
}

const video = { eventId: 'wp-1', title: 'Movie night', youtubeId: '7SYeW3I9psY', videoTitle: 'Hendrix', videoSeconds: 3379 };

test('watch party follows the radio: coming up, lead-in, shared video with the radio held, then released', () => {
  const h = harness();
  h.emit({ serverTime: h.clock.now, watchPartyUpcoming: { ...video, startUtc: '2026-12-20T02:30:00Z' } });
  assert.equal(h.card.dataset.phase, 'soon');
  assert.match(h.heading.children[0].textContent, /in 30 min · Hendrix/);
  assert.equal(h.card.style.top, '148px', 'hangs from the bottom of the subheader');
  h.emit({ serverTime: h.clock.now, activeShow: { type: 'live_audio_ads', watchParty: { ...video, phase: 'lead-in' } } });
  assert.equal(h.card.dataset.phase, 'lead-in');
  assert.deepEqual(h.holds, []);
  const startedAt = h.clock.now - 90_000;
  h.emit({ serverTime: h.clock.now, activeShow: { type: 'watch_party', watchParty: { ...video, phase: 'video', videoStartedAt: startedAt } } });
  assert.deepEqual(h.holds, [true]);
  assert.match(h.frame().src, /youtube-nocookie\.com\/embed\/7SYeW3I9psY\?.*start=90/);
  assert.equal(h.card.style['--watch-party-opacity'], '0.85');
  h.emit({ serverTime: h.clock.now, activeShow: { type: 'live_audio_ads', watchParty: { ...video, phase: 'outro' } } });
  assert.equal(h.card.hidden, true);
  assert.deepEqual(h.holds, [true, false]);
});

for (const poster of ['supporters', 'new-year']) test(`shopping ${poster} folds the party to its title bar without stopping it`, () => {
  const h = harness();
  h.emit({ serverTime: h.clock.now, activeShow: { type: 'watch_party', watchParty: { ...video, phase: 'video', videoStartedAt: h.clock.now } } });
  const playing = h.frame();
  h.closeup('psyche');
  assert.equal(h.card.classList.set.has('is-collapsed'), false);
  h.closeup(poster);
  assert.equal(h.card.classList.set.has('is-collapsed'), true);
  assert.equal(h.frame(), playing);
  assert.deepEqual(h.holds, [true]);
});

test('watch party window collapses to its title bar and leaving returns that listener to the radio', () => {
  const h = harness();
  const live = { serverTime: h.clock.now, activeShow: { type: 'watch_party', watchParty: { ...video, phase: 'video', videoStartedAt: h.clock.now } } };
  h.emit(live);
  const [, , collapse, close] = h.heading.children;
  collapse.listeners.click();
  assert.equal(h.card.classList.set.has('is-collapsed'), true);
  collapse.listeners.click();
  assert.equal(h.card.classList.set.has('is-collapsed'), false);
  close.listeners.click();
  assert.equal(h.card.hidden, true);
  h.emit(live);
  assert.deepEqual(h.holds, [true, false]);
});

test('a dropped radio feed keeps the video playing until its own end', () => {
  const h = harness();
  h.emit({ serverTime: h.clock.now, activeShow: { type: 'watch_party', watchParty: { ...video, phase: 'video', videoStartedAt: h.clock.now } } });
  h.emit({ mainRadioAdCountdown: { status: 'unavailable', reason: 'disconnected' } });
  assert.equal(h.card.dataset.phase, 'video');
  assert.deepEqual(h.holds, [true]);
  h.clock.now += video.videoSeconds * 1000;
  h.emit({ mainRadioAdCountdown: { status: 'unavailable', reason: 'disconnected' } });
  assert.equal(h.card.hidden, true);
  assert.deepEqual(h.holds, [true, false]);
});
