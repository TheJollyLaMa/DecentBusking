const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../js/watch-party.mjs'), 'utf8')
  .replace(/^import[^\n]*\n/gm, '').replace(/export /g, '')
  .replace(/if \(typeof document !== 'undefined' && typeof window[\s\S]*$/, '');

function fakeNode(tag) {
  return { tag, children: [], dataset: {}, hidden: false, attrs: {}, listeners: {},
    setAttribute(name, value) { this.attrs[name] = value; },
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = nodes; },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    remove() {} };
}

function harness(schedule) {
  const timers = [];
  const store = new Map();
  const holds = [];
  const context = vm.createContext({
    URLSearchParams, console, Date,
    setTimeout(fn, ms) { timers.push({ fn, ms }); return timers.length; }, clearTimeout() {},
    setInterval() { return 0; }, clearInterval() {},
    document: { createElement: fakeNode, body: fakeNode('body') },
  });
  vm.runInContext(source, context);
  const clock = { now: Date.parse('2026-12-12T02:09:00Z') };
  const party = context.mountWatchParty({ fetchSchedule: async () => schedule, hold: on => holds.push(on), now: () => clock.now,
    storage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) } });
  const card = context.document.body.children[0];
  return { context, clock, party, card, holds, frame: () => card.children[1].children[0] };
}

const schedule = { id: 'hendrix', youtubeId: '7SYeW3I9psY', title: 'Hendrix',
  startAt: '2026-12-12T02:10:00Z', endAt: '2026-12-12T03:06:29Z' };

test('watch party announces, holds the radio at the shared offset, then releases it when the video ends', async () => {
  const h = harness(schedule);
  await h.party.refresh();
  assert.equal(h.card.dataset.phase, 'soon');
  assert.deepEqual(h.holds, []);
  h.clock.now = Date.parse('2026-12-12T02:15:30Z');
  await h.party.refresh();
  assert.equal(h.card.dataset.phase, 'live');
  assert.deepEqual(h.holds, [true]);
  assert.match(h.frame().src, /youtube-nocookie\.com\/embed\/7SYeW3I9psY\?.*start=330/);
  h.clock.now = Date.parse('2026-12-12T03:06:29Z');
  await h.party.refresh();
  assert.equal(h.card.hidden, true);
  assert.deepEqual(h.holds, [true, false]);
});

test('closing the watch party returns that listener to the radio and rejects malformed schedules', async () => {
  const h = harness(schedule);
  h.clock.now = Date.parse('2026-12-12T02:20:00Z');
  await h.party.refresh();
  h.card.children[0].children[1].listeners.click();
  assert.equal(h.card.hidden, true);
  assert.deepEqual(h.holds, [true, false]);
  await h.party.refresh();
  assert.deepEqual(h.holds, [true, false]);
  assert.equal(h.context.normalizeWatchParty({ ...schedule, youtubeId: 'x"><script>' }), null);
  assert.equal(h.context.normalizeWatchParty({ ...schedule, endAt: schedule.startAt }), null);
});
