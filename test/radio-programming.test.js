const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { verifiedRecording } = require('./helpers/verified-recording');
const NOW = Date.parse('2026-10-26T16:00:00Z');
const WEEK = 'NY-2026-10-26';
const PREVIOUS = 'NY-2026-10-19';
const track = (id, current, previous, plays = 1) => verifiedRecording({ trackId: id, title: id, likes: 0, dislikes: 0,
  payrollVotes: { [WEEK]: current, [PREVIOUS]: previous }, payrollPlays: { [WEEK]: plays } });
const program = extra => ({ id: 'program-test', title: 'Our hour', playlistId: 'rising-stars',
  weekday: 2, startMinuteLocal: 630, startDateLocal: '2026-11-03', announce: true, ...extra });

function programmingPanelFixture() {
  const { load } = require('../discord-bot/node_modules/cheerio');
  const html = load(readFileSync(require.resolve('../index.html'), 'utf8'));
  const elements = new Map(), listeners = new Map(), requests = [];
  let mounted = 0, calendarOptions, allowRole = true, roleCheck = Promise.resolve(), promotionsCheck = Promise.resolve();
  let escrowOwner, watchPartyRate = 1_000_000n;
  const rateUpdates = [];
  const element = classes => {
    const names = new Set((classes || '').split(/\s+/));
    return { open: false, textContent: '', events: {}, children: [],
      classList: { add: name => names.add(name), remove: name => names.delete(name),
        contains: name => names.has(name), toggle: (name, enabled) => enabled ? names.add(name) : names.delete(name) },
      addEventListener(name, handler) { this.events[name] = handler; },
      setAttribute() {}, removeAttribute() {}, querySelectorAll: () => [], querySelector: () => null,
      append(child) { this.children.push(child); }, replaceChildren() { this.children = []; },
      showModal() { this.open = true; }, close() { this.open = false; } };
  };
  html('[id]').each((_i, node) => elements.set(node.attribs.id, element(node.attribs.class)));
  const owner = '0x' + '12'.repeat(20);
  const context = {
    document: { getElementById: id => elements.get(id), createElement: () => element(),
      addEventListener: (name, handler) => listeners.set(name, handler) },
    window: { _wallet: { address: owner, chainId: 8453, signer: {} },
      DecentConfig: { ipfsUploadServiceUrl: 'https://worker.test' } },
    ethers: { ...require('../discord-bot/node_modules/ethers').ethers, Contract: function (address) { return {
      DEFAULT_ADMIN_ROLE: async () => { await roleCheck; return 'admin'; }, hasRole: async () => allowRole,
      owner: async () => escrowOwner || owner, pricingVersion: async () => 2n, unitPrice: async () => watchPartyRate,
      setUnitPrice: async rate => {
        rateUpdates.push({ address, rate });
        return { wait: async () => { watchPartyRate = rate; return { status: 1, blockNumber: 10 }; } };
      },
    }; } },
    WATCH_PARTY_V2_ESCROW_ABI: [],
    validWatchPartyRate: rate => Number.isInteger(rate) && rate > 0 && rate <= 0xffffffff,
    ensureBaseNetwork: async () => {},
    PRODUCT_BATCH_ABI: [], clearMintQueueAuthorization() {}, mountAdminPromotions() {}, mountPublicPromotion() {},
    isAdminWallet: address => (address || context.window._wallet?.address) === owner,
    renderWallet: (node, address) => { if (node) node.textContent = address; },
    renderPlaylistShowPreview() {}, defaultRadioSchedule: () => [], renderAdminRadioAnnouncements() {},
    mountRadioProgrammingCalendar: (_root, options) => { mounted++; calendarOptions = options; return { destroy() {}, refresh() {} }; },
    fetch: async url => {
      requests.push(url);
      if (url.endsWith('/api/promotions')) await promotionsCheck;
      if (url.endsWith('/api/watch-party/bookings')) return { ok: true, json: async () => ({
        pricingVersion: 2, escrowAddress: context.window.DecentConfig.watchPartyEscrowAddress,
      }) };
      return { ok: true, json: async () => ({ ready: true, events: [], campaigns: [], entries: [] }) };
    },
  };
  const source = readFileSync(require.resolve('../js/admin.js'), 'utf8').replace(/^import .*;\n/gm, '');
  require('node:vm').runInNewContext(source, context);
  listeners.get('DOMContentLoaded')();
  return { html, elements, requests, context, mounted: () => mounted, calendar: () => calendarOptions,
    dispatch: (name, detail) => listeners.get(name)({ detail }),
    role: value => { allowRole = value; }, waitForRole: promise => { roleCheck = promise; },
    rateUpdates, escrowOwner: value => { escrowOwner = value; },
    waitForPromotions: promise => { promotionsCheck = promise; } };
}

test('opening Admin preserves the pending NFT badge until the queue changes, while disconnect clears it', async () => {
  const f = programmingPanelFixture();
  f.dispatch('mint-queue-count-updated', { count: 3 });
  const badge = f.elements.get('admin-mint-pending-badge');
  assert.equal(badge.textContent, '3');
  await f.dispatch('open-admin');
  assert.equal(badge.textContent, '3');
  assert.equal(badge.hidden, false);
  f.context.window._wallet = {};
  f.dispatch('wallet-disconnected');
  assert.equal(badge.hidden, true);
});

test('only the connected escrow owner can save a new future watch-party rate', async () => {
  const f = programmingPanelFixture();
  const address = '0x' + '34'.repeat(20);
  f.context.window.DecentConfig.watchPartyEscrowAddress = address;
  const form = f.elements.get('admin-watch-party-rate');
  const input = f.elements.get('admin-watch-party-rate-units');
  const status = f.elements.get('admin-watch-party-rate-status');
  const submit = () => form.events.submit({ preventDefault() {} });
  f.escrowOwner('0x' + '56'.repeat(20));
  await f.dispatch('open-radio-programming');
  assert.equal(input.disabled, true);
  assert.match(status.textContent, /only the escrow owner/i);
  await submit();
  assert.deepEqual(f.rateUpdates, []);
  f.escrowOwner(f.context.window._wallet.address);
  await f.dispatch('open-radio-programming');
  assert.equal(input.disabled, false);
  input.value = '1.25';
  await submit();
  assert.deepEqual(f.rateUpdates, [{ address, rate: 1_250_000n }]);
  assert.match(status.textContent, /New bookings: 1.25 USDC/);
});

test('left-ankh programming opens its own authorized calendar, not Admin or its other services', async () => {
  const f = programmingPanelFixture();
  assert.equal(f.html('#admin-modal #admin-radio-schedule').length, 0);
  assert.equal(f.html('#radio-programming-modal #admin-radio-schedule').length, 1);
  assert.equal(f.html('#admin-radio-schedule').is('details'), false);
  let verify;
  f.waitForRole(new Promise(resolve => { verify = resolve; }));
  const opening = f.dispatch('open-radio-programming');
  assert.equal(f.elements.get('radio-programming-modal').open, true);
  assert.equal(f.elements.get('admin-modal').classList.contains('hidden'), true);
  assert.equal(f.elements.get('admin-radio-schedule').classList.contains('hidden'), true);
  verify();
  await opening;
  assert.equal(f.elements.get('admin-radio-schedule').classList.contains('hidden'), false);
  assert.equal(f.mounted(), 1);
  assert.deepEqual(f.requests, ['https://worker.test/api/radio/schedule', 'https://worker.test/api/promotions']);
  f.elements.get('radio-programming-close-btn').events.click();
  assert.equal(f.elements.get('radio-programming-modal').open, false);
  await f.dispatch('open-admin');
  assert.equal(f.elements.get('admin-radio-schedule').classList.contains('hidden'), true);
  assert.equal(f.elements.get('admin-modal').classList.contains('hidden'), false);
  assert.equal(f.mounted(), 1);
});

test('programming keeps wrong-network and missing-role errors in its own window without revealing controls', async () => {
  for (const scenario of ['network', 'role']) {
    const f = programmingPanelFixture();
    if (scenario === 'network') f.context.window._wallet.chainId = 1;
    else f.role(false);
    await f.dispatch('open-radio-programming');
    assert.equal(f.elements.get('radio-programming-modal').open, true);
    assert.equal(f.elements.get('admin-radio-schedule').classList.contains('hidden'), true);
    assert.match(f.elements.get('radio-programming-status').textContent, /Switch MetaMask|does not hold DEFAULT_ADMIN_ROLE/);
    assert.equal(f.requests.length, 0);
  }
});

test('late schedule data cannot restore a disconnected wallet and queued close events cannot close a reopened window', async () => {
  const f = programmingPanelFixture();
  let finishPromotions;
  f.waitForPromotions(new Promise(resolve => { finishPromotions = resolve; }));
  const opening = f.dispatch('open-radio-programming');
  await new Promise(resolve => setImmediate(resolve));
  f.context.window._wallet = null;
  f.dispatch('wallet-disconnected');
  finishPromotions();
  await opening;
  assert.equal(f.mounted(), 0);
  assert.equal(f.elements.get('admin-radio-schedule').classList.contains('hidden'), true);
  assert.match(f.elements.get('radio-programming-status').textContent, /Connect your wallet/);
  f.context.window._wallet = { address: '0x' + '12'.repeat(20), chainId: 8453, signer: {} };
  await f.dispatch('open-radio-programming');
  f.elements.get('radio-programming-modal').events.close();
  assert.equal(f.elements.get('radio-programming-modal').open, true);
  let stopped = false;
  f.elements.get('radio-programming-modal').events.keydown({
    key: 'Escape', preventDefault() {}, stopPropagation() { stopped = true; },
  });
  assert.equal(stopped, true);
  f.dispatch('wallet-connected');
  assert.equal(f.elements.get('radio-programming-modal').open, false);
});

test('saving calendar announcement settings keeps the loaded campaign bars', async () => {
  const f = programmingPanelFixture();
  const campaign = { id: 'campaign', title: 'Pinned', status: 'published',
    startsAt: '2026-10-26T17:00:00Z', endsAt: '2026-11-02T17:00:00Z' };
  f.context.window.location = { origin: 'https://busking.example' };
  f.context.window._wallet.signer.signMessage = async () => 'signature';
  f.context.validateWeeklyScheduleOverrides = value => value;
  f.context.buildRadioScheduleAuthorizationMessage = () => 'authorization';
  f.context.document.dispatchEvent = () => {};
  f.context.CustomEvent = class { constructor(type) { this.type = type; } };
  f.context.fetch = async (url, options) => ({ ok: true, json: async () => url.endsWith('/api/promotions')
    ? { campaigns: [campaign] }
    : { ready: true, events: [], schedule: [], weeklySchedule: options?.method === 'POST'
      ? JSON.parse(options.body).weeklySchedule : {} } });
  await f.dispatch('open-radio-programming');
  assert.equal(f.calendar().getSchedule().promotionEvents[0].id, campaign.id);
  await f.calendar().save([], { campaignReminders: { campaign: 15 } });
  assert.equal(f.calendar().getSchedule().promotionEvents[0].id, campaign.id);
  assert.equal(f.calendar().getSchedule().weeklySchedule.campaignReminders.campaign, 15);
});

test('calendar offers scheduling presets without a front-end rule builder', () => {
  const source = readFileSync(require.resolve('../js/radio-programming-calendar.mjs'), 'utf8');
  assert.doesNotMatch(source, /presetEditor|Rule preset|Save preset|Rule preset builder/);
  assert.match(source, /'Radio preset',/);
  assert.match(source, /button\('🎤 Live Performance'/);
  assert.match(source, /'Campaign preset',/);
  assert.doesNotMatch(source, /button\('[^']*Schedule (radio|campaign)/);
  assert.match(source, /openReferralCampaignEditor/);
  assert.match(source, /openReferralCampaignEditor\(\{ campaign: event\.campaign/);
});

test('one draggable text disclosure changes both its visible option and its drag payload', async t => {
  const { draggablePresetControl } = await import('../js/radio-programming-calendar.mjs');
  const previous = global.document;
  t.after(() => { if (previous === undefined) delete global.document; else global.document = previous; });
  const element = tag => ({ tag, children: [], attributes: {}, handlers: {}, textContent: '',
    append(...children) { this.children.push(...children); },
    addEventListener(name, handler) { this.handlers[name] = handler; },
    setAttribute(name, value) { this.attributes[name] = value; },
    querySelectorAll() { return this.children.filter(child => child.tag === 'button'); }, focus() {},
  });
  global.document = { createElement: element };
  for (const choices of [
    [['long-form-hour', 'Long-Form'], ['songs-awaiting-your-vote', '0 Votes'], ['top10-hour', 'Top10'], ['rising-stars', 'Rising Stars']],
    [['pinner', 'Pin Reward Campaign'], ['campaign:saved', 'Workshop template'], ['custom', 'Custom']],
  ]) {
    let selected, dragged;
    const control = draggablePresetControl(choices, choices[0][0], 'Preset', id => { selected = id; }, id => { dragged = id; });
    const [summary, options] = control.children;
    assert.equal(summary.textContent, choices[0][1]);
    assert.equal(summary.draggable, true);
    options.children[1].handlers.click();
    summary.handlers.dragstart({});
    assert.equal(summary.textContent, choices[1][1]);
    assert.equal(selected, choices[1][0]);
    assert.equal(dragged, choices[1][0]);
    assert.equal(control.open, false);
    assert.equal(options.children[1].attributes['aria-pressed'], 'true');
  }
});

test('calendar lifecycle distinguishes accepted/funding, phase0 earmarking, actual checks/live and unavailable or stale evidence', async () => {
  const { liveCalendarEventLifecycle } = await import('../js/live-performance-admin.mjs');
  const event = { id: 'linked-event' };
  const now = Date.parse('2026-11-27T20:00:00Z');
  const booking = { id: 'booking', eventId: event.id, mode: 'phase1', status: 'draft', stewardApproved: true, acknowledged: false };
  const ledger = { bookings: [booking], checkedAt: now };
  const state = (extra, options = {}) => liveCalendarEventLifecycle(event, {
    now, ledger: { ...ledger, bookings: [{ ...booking, ...extra }] }, ...options,
  });
  assert.equal(state({}).state, 'invitation');
  assert.equal(state({ acknowledged: true }).state, 'accepted');
  assert.equal(state({ transactions: { funding: { status: 'pending' } } }).state, 'funding');
  const funded = { acknowledged: true, transactions: { funding: { status: 'confirmed' } } };
  assert.match(state(funded).steps[2].text, /Escrow/);
  assert.match(state({ ...funded, mode: 'phase0' }).steps[2].text, /earmarked, NOT escrow/);
  assert.equal(state(funded).steps[3].state, 'unavailable');
  const audio = { bookingId: booking.id, serverTime: now, bookingVerification: { fresh: true }, configured: true,
    phase: 'live', status: 'ON-AIR', verifiedAudioAt: new Date(now - 1000).toISOString(),
    checks: { t60: new Date(now - 3600000).toISOString(), t15: new Date(now - 900000).toISOString() } };
  assert.equal(state(funded, { liveAudio: audio }).state, 'live');
  assert.equal(state(funded, { liveAudio: audio }).steps[3].state, 'confirmed');
  assert.notEqual(state(funded, { liveAudio: { ...audio, bookingId: 'other' } }).state, 'live');
  assert.notEqual(state(funded, { liveAudio: { ...audio, serverTime: now - 20000 } }).state, 'live');
  assert.equal(state(funded, { ledger: { ...ledger, checkedAt: now - 313000 } }).state, 'unavailable');
  assert.equal(state(funded, { ledger: { ...ledger, error: 'Index offline' } }).state, 'unavailable');
  assert.equal(state({ ...funded, broadcastCompletion: { known: true, pending: false, actualEndedAt: now - 1000 } }).state, 'completed');
  assert.notEqual(state({ status: 'paid' }).state, 'completed', 'paid and elapsed scheduled time are not proof a performance ended');
  assert.equal(state({ ...funded, mode: 'unknown' }).state, 'unavailable');
  assert.notEqual(state({ ...funded, broadcastCompletion: { known: true, pending: false, actualEndedAt: now + 1000 } }).state, 'completed');
  assert.match(state({ ...funded, cancelled: true }).steps.at(-1).text, /Invitation canceled · calendar status separate/);
});

test('saved active Long-Form remains public until its end; future zero-vote hour is not confused with active playback', async () => {
  const { serializeLiveSchedule, deserializeLiveSchedule, defaultRadioSchedule, resolveActiveShow } = await import('../js/radio-schedule.mjs');
  const { publicCalendarData, publicCalendarEvents, calendarRange } = await import('../js/dbusk-calendar-core.mjs');
  const weeklySchedule = { programs: [
    program({ id: 'program-long', title: 'Long-Form', playlistId: 'long-form-hour', weekday: 5, startMinuteLocal: 900, startDateLocal: '2026-11-27' }),
    program({ id: 'program-zero', title: '0 Votes', playlistId: 'songs-awaiting-your-vote', weekday: 5, startMinuteLocal: 960, startDateLocal: '2026-11-27' }),
  ] };
  const saved = deserializeLiveSchedule(serializeLiveSchedule({ events: [], weeklySchedule }));
  const payload = { ...saved, schedule: defaultRadioSchedule(saved.weeklySchedule), ready: true };
  const now = Date.parse('2026-11-27T20:44:00Z');
  const events = publicCalendarEvents(publicCalendarData(payload), calendarRange('2026-11-27'), { now });
  const long = events.find(e => e.id === 'program-long:2026-11-27');
  assert.equal(long.startUtc, '2026-11-27T20:00:00.000Z');
  assert.equal(long.endUtc, '2026-11-27T21:00:00.000Z');
  assert.ok(events.some(e => e.id === 'program-zero:2026-11-27'));
  assert.equal(resolveActiveShow({ now, schedule: payload.schedule }).playlistId, 'long-form-hour');
  assert.equal(resolveActiveShow({ now: Date.parse(long.endUtc), schedule: payload.schedule }).playlistId, 'songs-awaiting-your-vote');
  assert.equal(publicCalendarEvents(publicCalendarData(payload), calendarRange('2026-11-27'), {
    now: Date.parse(long.endUtc),
  }).some(e => e.id === long.id), false);
});

test('canceling one recurring occurrence persists its disposition, suppresses runtime, and preserves subscription cancellation without removing next week', async () => {
  const { cancelLivePerformanceEvent, defaultRadioSchedule, resolveActiveShow, serializeLiveSchedule, deserializeLiveSchedule } = await import('../js/radio-schedule.mjs');
  const { radioCalendarOccurrences, buildRadioCalendar } = await import('../js/radio-calendar.mjs');
  const { publicCalendarData, publicCalendarEvents, calendarRange } = await import('../js/dbusk-calendar-core.mjs');
  const now = Date.parse('2026-11-28T02:15:00Z');
  const schedule = defaultRadioSchedule();
  const occurrence = radioCalendarOccurrences({ schedule }, { now, days: 0 }).find(e => e.id === 'friday-live-performance:2026-11-27');
  for (const calendarHidden of [false, true]) {
    const events = cancelLivePerformanceEvent([], { ...occurrence, calendarHidden }, 'Taking this week off; regular radio continues.');
    const saved = deserializeLiveSchedule(serializeLiveSchedule({ events }));
    const payload = { ...saved, schedule };
    assert.equal(resolveActiveShow({ now, schedule, livePerformanceEvents: saved.events }).type, 'normal_rotation');
    assert.equal(publicCalendarEvents(publicCalendarData(payload), calendarRange('2026-11-27'), { now })
      .some(e => e.id === occurrence.id && e.status === 'cancelled'), !calendarHidden);
    const subscription = buildRadioCalendar(radioCalendarOccurrences(payload, { now, days: 8 }));
    assert.match(subscription, /STATUS:CANCELLED/);
    assert.match(subscription, /UID:friday-live-performance%3A2026-12-04/);
    assert.equal(saved.weeklySchedule['friday-live-performance'], undefined);
  }
});

test('current calendar date and half-hour slot follow New York time and DST', async () => {
  const { programmingNow } = await import('../js/radio-programming-calendar.mjs');
  assert.deepEqual(programmingNow(Date.parse('2026-10-24T23:15:00Z')), { date: '2026-10-24', minute: 1155, slot: 38 });
  assert.deepEqual(programmingNow(Date.parse('2026-10-26T03:59:00Z')), { date: '2026-10-25', minute: 1439, slot: 47 });
  assert.deepEqual(programmingNow(Date.parse('2026-10-26T04:00:00Z')), { date: '2026-10-26', minute: 0, slot: 0 });
  for (const value of ['2026-11-01T05:30:00Z', '2026-11-01T06:30:00Z']) {
    assert.deepEqual(programmingNow(Date.parse(value)), { date: '2026-11-01', minute: 90, slot: 3 });
  }
});

test('default Top10 and Finish Line cancel only one occurrence through API validation/serialization, public projection and ICS', async () => {
  const { defaultRadioSchedule, cancelLivePerformanceEvent, validateLivePerformanceSchedule,
    serializeLiveSchedule, deserializeLiveSchedule, resolveActiveShow } = await import('../js/radio-schedule.mjs');
  const { radioCalendarOccurrences, buildRadioCalendar } = await import('../js/radio-calendar.mjs');
  const { publicCalendarData, publicCalendarEvents, calendarRange } = await import('../js/dbusk-calendar-core.mjs');
  const schedule = defaultRadioSchedule();
  for (const [id, time] of [
    ['friday-top10-hype:2026-11-27', '2026-11-28T01:30:00Z'],
    ['weekly-top10-final-listen:2026-11-29', '2026-11-30T04:30:00Z'],
  ]) {
    const now = Date.parse(time);
    const occurrence = radioCalendarOccurrences({ schedule }, { now, days: 0 }).find(e => e.id === id);
    assert.equal(resolveActiveShow({ now, schedule }).type, 'weekly_top10');
    assert.throws(() => serializeLiveSchedule({ events: [{ ...occurrence, status: 'scheduled' }] }), /Invalid schedule event type/);
    assert.throws(() => cancelLivePerformanceEvent([], { ...occurrence, id: 'invented:2026-11-27' }, 'Off this week'), /Invalid schedule event type/);
    for (const calendarHidden of [false, true]) {
      const events = validateLivePerformanceSchedule(cancelLivePerformanceEvent([], { ...occurrence, calendarHidden }, 'Off this week'), { now });
      const saved = deserializeLiveSchedule(serializeLiveSchedule({ events }));
      assert.equal(saved.events[0].type, 'weekly_top10');
      assert.equal(saved.events[0].status, 'cancelled');
      assert.equal(resolveActiveShow({ now, schedule, livePerformanceEvents: saved.events }).type, 'normal_rotation');
      assert.equal(resolveActiveShow({ now: now + 7 * 86400000, schedule, livePerformanceEvents: saved.events }).type, 'weekly_top10');
      const payload = { ...saved, schedule };
      assert.equal(publicCalendarEvents(publicCalendarData(payload), calendarRange(id.split(':')[1]), { now })
        .some(e => e.id === id && e.status === 'cancelled'), !calendarHidden);
      const subscription = buildRadioCalendar(radioCalendarOccurrences(payload, { now, days: 8 }));
      assert.match(subscription, /STATUS:CANCELLED/);
      assert.match(subscription, new RegExp(`UID:${encodeURIComponent(id)}`));
      assert.equal(saved.weeklySchedule[id.split(':')[0]], undefined);
    }
  }
});

test('Rising Stars requires known positive net votes improving on the prior payroll week', async () => {
  const { previewRadioPlaylist } = await import('../js/radio-playlists.mjs');
  const catalog = [track('small', 2, 1), track('big', 8, 2), track('flat', 3, 3), track('falling', 2, 4),
    track('zero', 0, -1), track('unknown', 6, undefined), track('null', 6, null),
    track('negative', -1, -2), track('disabled', 9, 1)];
  catalog.at(-1).enabled = false;
  assert.deepEqual(previewRadioPlaylist('rising-stars', catalog, { now: NOW }).tracks.map(t => t.trackId), ['big', 'small']);
});

test('Top 10 ranking uses payroll score then plays, returns exactly ten, and excludes inactive tracks', async () => {
  const { previewRadioPlaylist } = await import('../js/radio-playlists.mjs');
  const catalog = Array.from({ length: 14 }, (_, i) => track(`song-${i}`, i, 0));
  catalog.push(track('tie-more-plays', 13, 0, 9), track('no-activity', 0, 0, 0));
  const preview = previewRadioPlaylist('top10-hour', catalog, { now: NOW });
  assert.equal(preview.count, 10);
  assert.deepEqual(preview.tracks.slice(0, 2).map(t => t.trackId), ['tie-more-plays', 'song-13']);
  assert.equal(preview.tracks.some(t => t.trackId === 'no-activity'), false);
});

test('structured custom rules survive normalization/checkpoints and reject executable or invalid input', async () => {
  const { validateRadioPreset, previewRadioPlaylist } = await import('../js/radio-playlists.mjs');
  const { serializeLiveSchedule, deserializeLiveSchedule } = await import('../js/radio-schedule.mjs');
  const preset = validateRadioPreset({ id: 'preset-climbers', title: 'Climbers', revision: 2,
    selector: 'weekly-growth', ranking: 'weekly-growth', limit: 1, arbitraryCode: 'ignored' });
  assert.equal(preset.arbitraryCode, undefined);
  assert.throws(() => validateRadioPreset({ ...preset, selector: 'eval' }), /Invalid/);
  assert.throws(() => validateRadioPreset({ ...preset, limit: 101 }), /Invalid/);
  const weeklySchedule = { presets: [preset], programs: [program({ playlistId: preset.id, playlistDefinition: preset })],
    reminders: { 'friday-top10-hype': false } };
  const restored = deserializeLiveSchedule(serializeLiveSchedule({ events: [], weeklySchedule }));
  assert.deepEqual(restored.weeklySchedule, weeklySchedule);
  const result = previewRadioPlaylist(preset.id, [track('a', 2, 1), track('b', 6, 1)], { now: NOW, definition: preset });
  assert.deepEqual(result.tracks.map(t => t.trackId), ['b']);
});

test('weekly programs respect their first date, minute precision, DST and live active-show resolution', async () => {
  const { defaultRadioSchedule, resolveActiveShow } = await import('../js/radio-schedule.mjs');
  const { radioCalendarOccurrences } = await import('../js/radio-calendar.mjs');
  const schedule = defaultRadioSchedule({ programs: [program()] });
  const occurrences = radioCalendarOccurrences({ schedule }, { now: NOW, days: 15 }).filter(e => e.showId === 'program-test');
  assert.equal(occurrences[0].startUtc, '2026-11-03T15:30:00.000Z');
  assert.equal(occurrences[0].endUtc, '2026-11-03T16:30:00.000Z');
  const active = resolveActiveShow({ now: Date.parse('2026-11-03T15:31:00Z'), schedule });
  assert.equal(active.type, 'playlist_show');
  assert.equal(active.playlistId, 'rising-stars');
  assert.equal(resolveActiveShow({ now: Date.parse('2026-10-27T14:31:00Z'), schedule }).type, 'normal_rotation');
});

test('conflicts are rejected against defaults, recurring hours and dated shows; adjoining hours are allowed', async () => {
  const { validateWeeklyScheduleOverrides, validateRadioProgrammingConflicts, validateLivePerformanceSchedule } = await import('../js/radio-schedule.mjs');
  assert.throws(() => validateWeeklyScheduleOverrides({ programs: [program({ announce: 'false' })] }), /announcement preference/);
  assert.throws(() => validateLivePerformanceSchedule([{ announce: 'false' }]), /Announcement preference/);
  assert.throws(() => validateWeeklyScheduleOverrides({ programs: [program({ weekday: 5, startMinuteLocal: 1230 })] }), /overlap/);
  assert.throws(() => validateWeeklyScheduleOverrides({ 'friday-top10-hype': { weekday: 5, startHourLocal: 21, endHourLocal: 22 } }), /overlap/);
  assert.throws(() => validateWeeklyScheduleOverrides({ programs: [program({ weekday: 0, startMinuteLocal: 1380 })] }), /overlap/);
  const event = { id: 'one-time', type: 'playlist_show', playlistId: 'top10-hour', title: 'Top 10',
    startUtc: '2026-11-03T16:00:00Z', endUtc: '2026-11-03T17:00:00Z' };
  const weekly = { programs: [program()] };
  assert.throws(() => validateRadioProgrammingConflicts([event], weekly, { now: NOW }), /overlaps/);
  assert.doesNotThrow(() => validateRadioProgrammingConflicts([{ ...event, startUtc: '2026-11-03T16:30:00Z' }], weekly, { now: NOW }));
  assert.doesNotThrow(() => validateRadioProgrammingConflicts([{ ...event, status: 'cancelled' }], weekly, { now: NOW }));
});

test('calendar weeks use New York civil dates through DST and year boundaries', async () => {
  const { programmingWeek } = await import('../js/radio-programming-calendar.mjs');
  assert.deepEqual(programmingWeek(Date.parse('2026-11-01T04:30:00Z')), [
    '2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01']);
  assert.equal(programmingWeek(Date.parse('2026-12-31T12:00:00Z'), 1)[0], '2027-01-04');
});

test('recurring spring-gap starts advance explicitly; autumn repeats once for sixty actual minutes', async () => {
  const { defaultRadioSchedule } = await import('../js/radio-schedule.mjs');
  const { radioCalendarOccurrences } = await import('../js/radio-calendar.mjs');
  const schedule = defaultRadioSchedule({ programs: [program({ weekday: 0, startMinuteLocal: 150, startDateLocal: '2026-03-01' })] });
  const spring = radioCalendarOccurrences({ schedule }, { now: Date.parse('2026-03-08T05:00:00Z'), days: 0 })
    .find(e => e.id === 'program-test:2026-03-08');
  assert.equal(spring.startUtc, '2026-03-08T07:30:00.000Z');
  assert.match(spring.timeAdjustment, /Moved forward/);
  assert.equal(Date.parse(spring.endUtc) - Date.parse(spring.startUtc), 3600000);
  const autumnSchedule = defaultRadioSchedule({ programs: [program({ weekday: 0, startMinuteLocal: 90, startDateLocal: '2026-10-01' })] });
  const autumn = radioCalendarOccurrences({ schedule: autumnSchedule }, { now: Date.parse('2026-11-01T04:00:00Z'), days: 0 })
    .filter(e => e.id === 'program-test:2026-11-01');
  assert.equal(autumn.length, 1);
  assert.equal(autumn[0].startUtc, '2026-11-01T05:30:00.000Z');
  assert.equal(Date.parse(autumn[0].endUtc) - Date.parse(autumn[0].startUtc), 3600000);
});

test('weekly hours can cross midnight and cannot overlap across day/week boundaries', async () => {
  const { defaultRadioSchedule, validateWeeklyScheduleOverrides } = await import('../js/radio-schedule.mjs');
  const { radioCalendarOccurrences } = await import('../js/radio-calendar.mjs');
  const { formatWeeklySlot } = await import('../js/radio-schedule-ui.mjs');
  const night = program({ weekday: 1, startMinuteLocal: 1410, startDateLocal: '2026-10-26' });
  const schedule = defaultRadioSchedule({ programs: [night] });
  const event = radioCalendarOccurrences({ schedule }, { now: NOW, days: 1 }).find(e => e.showId === night.id);
  assert.equal(event.startUtc, '2026-10-27T03:30:00.000Z');
  assert.equal(event.endUtc, '2026-10-27T04:30:00.000Z');
  assert.equal(formatWeeklySlot(schedule.find(s => s.id === night.id)), 'Monday 11:30 PM - Tuesday 12:30 AM');
  for (const weekday of [1, 6]) {
    assert.throws(() => validateWeeklyScheduleOverrides({ programs: [
      { ...night, weekday }, program({ id: 'program-next', weekday: (weekday + 1) % 7, startMinuteLocal: 0 }),
    ] }), /overlap/);
  }
});

test('weekly reminder lead times persist for built-ins and custom programs and reject unsupported values', async () => {
  const { validateWeeklyScheduleOverrides, defaultRadioSchedule } = await import('../js/radio-schedule.mjs');
  const input = {
    reminders: { 'friday-top10-hype': true },
    reminderLeadMinutes: { 'friday-top10-hype': 30, 'weekly-top10-final-listen': 0 },
    programs: [program({ announceLeadMinutes: 180 })],
  };
  const normalized = validateWeeklyScheduleOverrides(input);
  assert.deepEqual(normalized.reminderLeadMinutes, input.reminderLeadMinutes);
  assert.equal(normalized.programs[0].announceLeadMinutes, 180);
  const schedule = defaultRadioSchedule(normalized);
  assert.equal(schedule.find(show => show.id === 'friday-top10-hype').announceLeadMinutes, 30);
  assert.equal(schedule.find(show => show.id === 'weekly-top10-final-listen').announceLeadMinutes, 0);
  assert.throws(() => validateWeeklyScheduleOverrides({ reminderLeadMinutes: { 'friday-top10-hype': 17 } }), /lead times/);
  assert.throws(() => validateWeeklyScheduleOverrides({ programs: [program({ announceLeadMinutes: 17 })] }), /lead time/);
});

test('custom ranked playlist snapshot survives restart without reshuffling and carries its rule to playback', async () => {
  const { createPlaylistShow } = await import('../discord-bot/playlist-show.js');
  const { validateRadioPreset } = await import('../js/radio-playlists.mjs');
  const definition = validateRadioPreset({ id: 'preset-growth', title: 'Growth', selector: 'weekly-growth',
    ranking: 'weekly-growth', limit: 0, revision: 1 });
  const show = { instanceId: 'test-hour', type: 'playlist_show', playlistId: definition.id, playlistDefinition: definition,
    label: 'Growth', startAt: new Date(NOW).toISOString(), endAt: new Date(NOW + 3600000).toISOString() };
  let snapshot;
  const store = { restore: async () => snapshot, save: async value => { snapshot = structuredClone(value); return 'ipfs://test'; } };
  const catalog = [track('small', 2, 1), track('big', 9, 2)];
  const runner = createPlaylistShow({ store, now: () => NOW, random: () => { throw new Error('Ranked hours must not shuffle'); } });
  const first = await runner.next(show, catalog);
  assert.equal(first.trackId, 'big');
  assert.deepEqual(first.playlistDefinition, definition);
  assert.equal(first.capturedAt, new Date(NOW).toISOString());
  await runner.advance(first);
  const restored = createPlaylistShow({ store, now: () => NOW + 1000 });
  assert.equal((await restored.next(show, catalog)).trackId, 'small');
});
