const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const start = Date.parse('2026-12-20T02:00:00Z');
const party = { id: 'wp-1', type: 'watch_party', title: 'Movie night', youtubeId: '7SYeW3I9psY',
  videoTitle: 'Jimi Hendrix - 1969 - Live in Stockholm', videoSeconds: 660, announce: true, announceLeadMinutes: 30,
  startUtc: new Date(start).toISOString(), endUtc: new Date(start + 660_000 + 15 * 60_000).toISOString() };

test('watch party waits for the song, airs a commercial, holds the radio for the video, then a commercial', async () => {
  const { advanceWatchParty, applyWatchPartyShow } = await import('../js/watch-party-plan.mjs');
  const rotation = { id: 'normal-rotation', type: 'normal_rotation' };
  const step = (state, at, extra = {}) => advanceWatchParty(state, { events: [party], baseShowType: 'normal_rotation', now: at, ...extra });
  let state = step(null, start + 1000, { playing: true });
  assert.equal(state.phase, 'lead-in');
  assert.equal(applyWatchPartyShow(rotation, state).type, 'live_audio_ads');
  state = step(state, start + 200_000, { playing: true });
  assert.equal(state.phase, 'lead-in', 'the song keeps playing to its end');
  state = step(state, start + 230_000, { adEnded: true });
  assert.equal(state.phase, 'video');
  assert.equal(state.videoStartedAt, start + 230_000);
  const show = applyWatchPartyShow(rotation, state);
  assert.equal(show.type, 'watch_party');
  assert.deepEqual([show.watchParty.youtubeId, show.watchParty.videoStartedAt], ['7SYeW3I9psY', start + 230_000]);
  state = step(state, start + 230_000 + 660_000);
  assert.equal(state.phase, 'outro');
  state = step(state, start + 230_000 + 710_000, { adEnded: true });
  assert.equal(state.phase, 'done');
  assert.equal(applyWatchPartyShow(rotation, state), rotation);
  assert.equal(step(state, Date.parse(party.endUtc)), null);
});

test('watch party skips a missing commercial, stops when removed, and yields to live shows', async () => {
  const { advanceWatchParty, applyWatchPartyShow, upcomingWatchParty, youtubeVideoId } = await import('../js/watch-party-plan.mjs');
  let state = advanceWatchParty(null, { events: [party], baseShowType: 'normal_rotation', now: start });
  state = advanceWatchParty(state, { events: [party], baseShowType: 'normal_rotation', now: start + 44_000 });
  assert.equal(state.phase, 'lead-in');
  state = advanceWatchParty(state, { events: [party], baseShowType: 'normal_rotation', now: start + 45_000 });
  assert.equal(state.phase, 'video', 'no commercial within 45 s starts the video anyway');
  assert.equal(advanceWatchParty(state, { events: [], baseShowType: 'normal_rotation', now: start + 50_000 }), null);
  assert.equal(advanceWatchParty(null, { events: [party], baseShowType: 'live_performance', now: start }), null);
  const live = { id: 'live', type: 'live_performance' };
  assert.equal(applyWatchPartyShow(live, state), live);
  assert.equal(upcomingWatchParty([party], start - 31 * 60_000), null);
  assert.equal(upcomingWatchParty([party], start - 29 * 60_000).videoTitle, party.videoTitle);
  assert.equal(upcomingWatchParty([{ ...party, announce: false }], start - 60_000), null);
  for (const link of ['https://youtu.be/7SYeW3I9psY?si=x', 'https://www.youtube.com/watch?v=7SYeW3I9psY&t=3',
    'https://m.youtube.com/shorts/7SYeW3I9psY', '7SYeW3I9psY']) assert.equal(youtubeVideoId(link), '7SYeW3I9psY');
  assert.equal(youtubeVideoId('https://example.com/watch?v=7SYeW3I9psY'), null);
});

test('calendar accepts a watch party only with a valid video and no overlapping show', async () => {
  const { upsertLivePerformanceEvent, validateRadioProgrammingConflicts } = await import('../js/radio-schedule.mjs');
  const now = start - 86_400_000;
  const [saved] = upsertLivePerformanceEvent([], party, { now });
  assert.deepEqual([saved.type, saved.youtubeId, saved.videoSeconds], ['watch_party', '7SYeW3I9psY', 660]);
  assert.throws(() => upsertLivePerformanceEvent([], { ...party, youtubeId: 'nope' }, { now }), /watch party video/);
  const show = { id: 'hour', type: 'playlist_show', playlistId: 'songs-awaiting-your-vote', title: 'Hour',
    startUtc: party.startUtc, endUtc: new Date(start + 3_600_000).toISOString() };
  assert.throws(() => validateRadioProgrammingConflicts([saved, show], {}, { now }), /overlaps/);
});

test('Discord reminder names the watch party video', async () => {
  const { announcementContent } = await import('../js/radio-announcement.mjs');
  const text = announcementContent({ event: party, reason: 'Come watch.', mentions: { everyone: false, roles: [] }, voiceUrl: 'v' });
  assert.match(text, /📺 \*\*Movie night\*\*/);
  assert.match(text, /Now showing: Jimi Hendrix - 1969 - Live in Stockholm/);
});

test('a party of 10 minutes or less skips both commercials', async () => {
  const { advanceWatchParty, applyWatchPartyShow, restoreWatchParty } = await import('../js/watch-party-plan.mjs');
  const short = { ...party, videoSeconds: 600 };
  const step = (state, at, extra = {}) => advanceWatchParty(state, { events: [short], baseShowType: 'normal_rotation', now: at, ...extra });
  let state = step(null, start + 1000, { playing: true });
  assert.equal(state.phase, 'lead-in', 'the song on air still finishes');
  assert.equal(applyWatchPartyShow({ type: 'normal_rotation' }, state).label, 'Watch party after this song');
  state = step(state, start + 90_000, { playing: true, trackEnded: true });
  assert.equal(state.phase, 'video', 'the video follows the song without a commercial');
  assert.equal(state.videoStartedAt, start + 90_000);
  assert.equal(step(state, start + 90_000 + 600_000).phase, 'done', 'the radio follows the video without a commercial');
  assert.equal(step(null, start + 1000).phase, 'video', 'an idle radio hands over at once');
  assert.equal(restoreWatchParty({ schemaVersion: 1, eventId: short.id, phase: 'video', videoStartedAt: start },
    { events: [short], now: start + 601_000 }).phase, 'done');
});

test('jukeloop keeps the radio quiet during the video and publishes the shared start', async t => {
  const { JukeLoopSession, buildRadioState } = await import('../discord-bot/jukeloop.js');
  const player = new EventEmitter();
  player.state = { status: 'idle' }; player.stop = () => {};
  const played = [];
  const session = new JukeLoopSession({ schedule: [], audioPlayer: player, client: {}, onWatchPartyPlayed: report => played.push(report) });
  t.after(() => session.destroy());
  session.livePerformanceEvents = [party];
  session._sendPlaybackNotice = () => {};
  session._advanceWatchParty({ now: start + 1000 });
  assert.equal(session._resolveShow(start + 1000).type, 'live_audio_ads');
  session._advanceWatchParty({ now: start + 2000, adEnded: true });
  const shown = session.getShowState(start + 3000);
  assert.equal(shown.activeShow.type, 'watch_party');
  assert.equal(session.getPlaybackStatus(start + 3000).status, 'paused');
  assert.equal(await session._prepareNextPlayback(), undefined, 'no song or commercial is selected during the video');
  const state = buildRadioState({ playlist: [], ...shown });
  assert.equal(state.activeShow.watchParty.videoStartedAt, start + 2000);
  session.livePerformanceEvents = [];
  session._advanceWatchParty({ now: start + 302_000 });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(played, [{ eventId: 'wp-1', playedSeconds: 300 }], 'a party cut short is charged for what aired');
});

test('a restarted worker resumes the watch party from its checkpoint instead of starting over', async t => {
  const { restoreWatchParty } = await import('../js/watch-party-plan.mjs');
  const { JukeLoopSession } = await import('../discord-bot/jukeloop.js');
  const videoStartedAt = start + 120_000;
  const record = { schemaVersion: 1, eventId: party.id, phase: 'video', videoStartedAt };
  assert.equal(restoreWatchParty(record, { events: [party], now: start + 300_000 }).videoStartedAt, videoStartedAt);
  assert.equal(restoreWatchParty(record, { events: [party], now: videoStartedAt + 661_000 }).phase, 'outro', 'video ended while down');
  assert.equal(restoreWatchParty({ ...record, phase: 'outro' }, { events: [party], now: start + 900_000 }).phase, 'done');
  assert.equal(restoreWatchParty(record, { events: [{ ...party, status: 'cancelled' }], now: start + 300_000 }), null);

  const saved = [];
  let release;
  const store = { restore: () => new Promise(resolve => { release = () => resolve(record); }), save: async value => { saved.push(value); return 'ipfs://x'; } };
  const player = new EventEmitter();
  player.state = { status: 'idle' }; player.stop = () => {};
  const session = new JukeLoopSession({ schedule: [], audioPlayer: player, client: {}, watchPartyStore: store });
  t.after(() => session.destroy());
  session.livePerformanceEvents = [party];
  session._sendPlaybackNotice = () => {};
  session._advanceWatchParty({ now: start + 300_000 });
  assert.equal(session._watchParty, null, 'no fresh lead-in before the checkpoint is read');
  const restoring = session._restoreWatchParty();
  release();
  await restoring;
  assert.equal(session.getShowState(start + 300_000).activeShow.watchParty.videoStartedAt, videoStartedAt);
  session._advanceWatchParty({ now: videoStartedAt + 660_000 });
  await session._watchPartySave;
  assert.deepEqual(saved.map(item => item.phase), ['outro']);
});

test('an Internet Archive film is a watch party video with its own vote and booking key', async () => {
  const { watchPartyVideo, normalizeWatchPartyFields } = await import('../js/watch-party-plan.mjs');
  const { watchPartyBookingEvent, watchPartyVideoKey } = await import('../js/watch-party-booking.mjs');
  assert.deepEqual(watchPartyVideo('https://archive.org/details/his_girl_friday'), { source: 'archive', id: 'his_girl_friday' });
  assert.equal(watchPartyVideo('https://ww9.123moviesfree.net/movie/the-wizard-of-oz-4621/'), null);
  const fields = { archiveId: 'his_girl_friday', archiveFile: 'his_girl_friday.mp4', videoTitle: 'His Girl Friday', videoSeconds: 5505 };
  assert.deepEqual(normalizeWatchPartyFields(fields), fields);
  assert.throws(() => normalizeWatchPartyFields({ ...fields, archiveFile: '../evil.html' }), /Invalid watch party video/);
  const event = watchPartyBookingEvent({ bookingId: `0x${'ab'.repeat(32)}`, ...fields, startUtc: party.startUtc });
  assert.equal(event.archiveId, 'his_girl_friday');
  assert.equal(watchPartyVideoKey(event), 'archive:his_girl_friday');
  assert.equal(watchPartyVideoKey(party), 'youtube:7SYeW3I9psY');
});

test('a finished party gives back its leftover slack so the next party can start', async () => {
  const { releaseWatchPartyWindow, advanceWatchParty } = await import('../js/watch-party-plan.mjs');
  const doneAt = start + 700_500;
  const other = { id: 'show', type: 'live_performance', title: 'Set', startUtc: party.endUtc, endUtc: new Date(start + 3 * 3600_000).toISOString() };
  const events = releaseWatchPartyWindow([party, other], party.id, doneAt);
  assert.equal(events[0].endUtc, new Date(start + 701_000).toISOString());
  assert.equal(events[1], other);
  assert.equal(advanceWatchParty({ event: party, phase: 'done', since: doneAt }, { events, baseShowType: 'normal_rotation', now: doneAt + 1000 }), null);
  assert.equal(releaseWatchPartyWindow(events, party.id, doneAt + 60_000), null, 'nothing left to give back');
  assert.equal(releaseWatchPartyWindow([{ ...party, status: 'cancelled', cancellationReason: 'x' }], party.id, doneAt), null);
});
