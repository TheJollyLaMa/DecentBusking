const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { verifiedRecording } = require('./helpers/verified-recording');

const storeModule = pathToFileURL(path.join(__dirname, '..', 'discord-bot', 'playlist-store.js')).href;
const reportModule = pathToFileURL(path.join(__dirname, '..', 'discord-bot', 'weekly-play-report.js')).href;

test('weekly ledger counts only completed 30-second audible plays once by UTC week', async (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'jukeloop-weekly-'));
  process.env.JUKELOOP_PLAYLIST_PATH = path.join(temp, 'playlist.json');
  t.after(() => { delete process.env.JUKELOOP_PLAYLIST_PATH; fs.rmSync(temp, { recursive: true, force: true }); });
  const storeUrl = new URL(storeModule);
  storeUrl.searchParams.set('weekly-test', String(Date.now()));
  const store = await import(storeUrl.href);
  store.loadPlaylist([
    { trackId: 'song-a', title: 'Song A', uploader: 'artist-a', mintRecipient: '0xartist-a', addedAt: '2026-10-01T00:00:00Z', likes: 0, dislikes: 0, plays: 0 },
    { trackId: 'song-b', title: 'Song B', uploader: 'artist-a', mintRecipient: '0xartist-a', addedAt: '2026-10-01T00:00:00Z', likes: 0, dislikes: 0, plays: 0 },
    { trackId: 'song-c', title: 'Song C', uploader: 'artist-b', mintRecipient: '0xartist-b', addedAt: '2026-09-01T00:00:00Z', likes: 0, dislikes: 0, plays: 0 },
  ]);
  const event = (trackId, playId, endedAt, audibleMs = 60_000) => store.recordAudiblePlay(trackId, {
    playId, startedAt: Date.parse(endedAt) - audibleMs, endedAt: Date.parse(endedAt), audibleMs,
  });
  assert.equal(event('song-a', 'short', '2026-10-04T23:59:00Z', 29_999).reason, 'under-30-seconds');
  assert.equal(event('song-a', 'sunday', '2026-10-04T23:59:30Z').week, '2026-W40');
  assert.equal(event('song-a', 'sunday', '2026-10-04T23:59:30Z').reason, 'duplicate');
  assert.equal(event('song-b', 'monday', '2026-10-05T00:00:30Z').week, '2026-W41');
  assert.equal(store.getWeeklyPlayReport('2026-W40').totalPlays, 1);
  const report = store.getWeeklyPlayReport('2026-W41');
  assert.equal(report.totalPlays, 1);
  assert.deepEqual(report.artists.map((artist) => [artist.artist, artist.plays, artist.wallet]), [['artist-a', 1, '0xartist-a']]);
  store.applySiteVote('song-b', 1);
  store.applySiteVote('song-b', 1);
  store.applySiteVote('song-b', -1);
  const votedReport = store.getWeeklyPlayReport('2026-W41', { wallet: '0xARTIST-A' });
  assert.equal(votedReport.tracks[0].likes, 2);
  assert.equal(votedReport.tracks[0].dislikes, 1);
  assert.equal(votedReport.artists[0].likes, 2);
  assert.equal(votedReport.artists[0].dislikes, 1);
  assert.equal(votedReport.totalPlays, 1);
  assert.equal(store.getPlaylist().find((track) => track.trackId === 'song-a').plays, 1);
  assert.deepEqual(store.getWeeklyPlayHistory({ weeks: 12, wallet: '0xARTIST-A', now: Date.parse('2026-10-05T12:00:00Z') })
    .at(-1).tracks.map((track) => track.trackId), ['song-b']);
  assert.deepEqual(store.getWeeklyPlayHistory({ weeks: 2, now: Date.parse('2026-10-05T12:00:00Z') }).map(week => week.week), ['2026-W40', '2026-W41']);
});

test('weekly votes reset at UTC Monday while lifetime totals and historic weeks survive', async (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'jukeloop-weekly-votes-'));
  process.env.JUKELOOP_PLAYLIST_PATH = path.join(temp, 'playlist.json');
  t.after(() => { delete process.env.JUKELOOP_PLAYLIST_PATH; fs.rmSync(temp, { recursive: true, force: true }); });
  const store = await import(`${storeModule}?votes=${Date.now()}`);
  store.loadPlaylist([{ trackId: 'song', title: 'Song', uploader: 'Artist', likes: 10, dislikes: 2, plays: 100 }]);
  store.applySiteVote('song', 1, { now: Date.parse('2026-10-04T23:59:00Z') });
  store.applyRating('song', 2, 0, 'message', { now: Date.parse('2026-10-04T23:59:30Z') });
  store.applyRating('song', 2, 0, 'message', { now: Date.parse('2026-10-05T00:00:30Z') });
  assert.equal(store.getWeeklyPlayReport('2026-W40').tracks[0].votes, 3);
  assert.equal(store.getWeeklyPlayReport('2026-W41').tracks.length, 0);
  store.applySiteVote('song', 1, { now: Date.parse('2026-10-05T00:01:00Z') });
  store.applySiteVote('song', -1, { now: Date.parse('2026-10-05T00:02:00Z') });
  store.applySiteVote('song', 1, { now: Date.parse('2026-10-05T00:03:00Z') });
  assert.equal(store.getWeeklyPlayReport('2026-W41').tracks[0].votes, 1);
  assert.equal(store.getWeeklyPlayReport('2026-W40').tracks[0].votes, 3);
  assert.equal(store.getAllTimePlayReport().tracks[0].likes, 15);
  assert.equal(store.getAllTimePlayReport().totalPlays, 100);
  store.reconcileRatings([{ trackId: 'song', messageId: 'historical', likes: 5, dislikes: 0 }]);
  assert.equal(store.getWeeklyPlayReport('2026-W41').tracks[0].votes, 1);
  const saved = structuredClone(store.getPlaylist());
  store.loadPlaylist(saved);
  assert.equal(store.getWeeklyPlayReport('2026-W40').tracks[0].votes, 3);
});

test('New York payout buckets roll four hours after UTC midnight without deleting either history or totals', async (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'jukeloop-ny-payroll-'));
  process.env.JUKELOOP_PLAYLIST_PATH = path.join(temp, 'playlist.json');
  t.after(() => { delete process.env.JUKELOOP_PLAYLIST_PATH; fs.rmSync(temp, { recursive: true, force: true }); });
  const store = await import(`${storeModule}?ny=${Date.now()}`);
  store.loadPlaylist([{ trackId: 'song', title: 'Song', uploader: 'Artist', plays: 100, likes: 10, dislikes: 0 }]);
  for (const [playId, endedAt] of [['sunday', '2026-10-12T03:59:00Z'], ['monday', '2026-10-12T04:01:00Z']]) {
    store.recordAudiblePlay('song', { playId, startedAt: Date.parse(endedAt) - 60000, endedAt: Date.parse(endedAt), audibleMs: 60000 });
    store.applySiteVote('song', 1, { now: Date.parse(endedAt) });
  }
  const reports = store.getWeeklyPlayHistory({ weeks: 2, calendar: 'new-york', now: Date.parse('2026-10-12T05:00:00Z') });
  assert.deepEqual(reports.map(report => [report.week, report.totalPlays, report.tracks[0].votes]), [['NY-2026-10-05', 1, 1], ['NY-2026-10-12', 1, 1]]);
  assert.equal(store.getAllTimePlayReport().totalPlays, 102);
  assert.equal(store.getAllTimePlayReport().tracks[0].likes, 12);
  assert.equal(store.getWeeklyPlayReport('2026-W42').totalPlays, 2);
  store.loadPlaylist([{ ...store.getPlaylist()[0], mintRecipient: '0xOLD' }]);
  const personal = store.getWeeklyPlayHistory({ weeks: 2, calendar: 'new-york', now: Date.parse('2026-10-12T05:00:00Z'),
    wallet: '0xnew', linked: ['0xold'], includeAllTime: true });
  assert.deepEqual(personal.map(row => [row.totalPlays, row.tracks[0].wallet]), [[1, '0xOLD'], [1, '0xOLD'], [102, '0xOLD']]);
});

test('dated airplay survives restore, counts finishes across midnight and both DST hours, never backdates legacy votes', async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'jukeloop-calendar-'));
  process.env.JUKELOOP_PLAYLIST_PATH = path.join(temp, 'playlist.json');
  t.after(() => { delete process.env.JUKELOOP_PLAYLIST_PATH; fs.rmSync(temp, { recursive: true, force: true }); });
  const store = await import(`${storeModule}?calendar`);
  const { buildAirplayCalendar } = await import('../discord-bot/airplay-calendar.js');
  const ended = '2026-10-31T23:59:50-04:00', cutover = Date.parse('2026-11-01T00:00:05-04:00');
  const saved = { id: 'play:prior', playId: 'prior', type: 'play', trackId: 'song', qualified: true, audibleMs: 30_000, endedAt: ended };
  const journal = [saved, { ...saved, id: 'repeat' }, { ...saved, playId: 'short', audibleMs: 29999 }];
  store.loadPlaylist([{ trackId: 'song', title: 'Song', plays: 500, likes: 3, dislikes: 0 },
    { trackId: 'other', title: 'Other', mintRecipient: 'another', plays: 0 }], { now: cutover, journal });
  const play = (id, end, duration = 30000) => store.recordAudiblePlay('song', {
    playId: id, endedAt: Date.parse(end), startedAt: Date.parse(end) - duration, audibleMs: duration,
  });
  play('midnight', '2026-11-01T00:00:10-04:00');
  play('first-hour', '2026-11-01T01:30:00-04:00');
  play('second-hour', '2026-11-01T01:30:00-05:00');
  play('short', '2026-11-01T01:31:00-05:00', 29999);
  play('second-hour', '2026-11-01T01:30:00-05:00');
  const voteAt = { now: Date.parse('2026-11-02T00:01:00-05:00') };
  store.applySiteVote('song', -1, voteAt);
  store.applyRating('song', 0, 2, 'reaction', voteAt);
  store.applyRating('song', 0, 2, 'reaction', voteAt);
  store.applyRating('song', 5, 0, 'reconciled', { ...voteAt, weekly: false });
  store.loadPlaylist(JSON.parse(fs.readFileSync(process.env.JUKELOOP_PLAYLIST_PATH)), { journal, now: cutover });
  const now = Date.parse('2026-11-04T12:00:00-05:00');
  const { daily, monthly } = buildAirplayCalendar(store.getPlaylist(), { now });
  const day = date => daily.find(bucket => bucket.date === date);
  assert.deepEqual(day('2026-10-31').tracks, [{ trackId: 'song', plays: 1 }]);
  assert.deepEqual(day('2026-10-31').coverage, { plays: 'partial', votes: 'missing' });
  assert.deepEqual(day('2026-11-01').tracks, [{ trackId: 'song', plays: 3 }]);
  assert.equal(day('2026-11-02').tracks[0].votes, -3);
  assert.equal(day('2026-11-02').coverage.plays, 'tracked'); // no plays on an observed voting day
  assert.equal(day('2026-11-03').coverage.plays, 'missing');
  assert.equal(day('2026-11-04').current, true);
  assert.equal(monthly.at(-2).tracks[0].plays, 1);
  assert.equal(monthly.at(-1).tracks[0].plays, 3);
  assert.equal(store.getAllTimePlayReport().totalPlays, 503);
});

test('first-week track gets one extra spaced slot and consumes its bonus only after qualifying', async (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'jukeloop-boost-'));
  process.env.JUKELOOP_PLAYLIST_PATH = path.join(temp, 'playlist.json');
  t.after(() => { delete process.env.JUKELOOP_PLAYLIST_PATH; fs.rmSync(temp, { recursive: true, force: true }); });
  const url = new URL(storeModule);
  url.searchParams.set('boost-test', String(Date.now()));
  const store = await import(url.href);
  store.loadPlaylist([
    { trackId: 'new', addedAt: '2026-10-04T00:00:00Z', likes: 0, dislikes: 0, plays: 0 },
    { trackId: 'old-a', addedAt: '2026-09-01T00:00:00Z', likes: 0, dislikes: 0, plays: 0 },
    { trackId: 'old-b', addedAt: '2026-09-01T00:00:00Z', likes: 0, dislikes: 0, plays: 0 },
  ].map(track => verifiedRecording(track)));
  const originalRandom = Math.random;
  Math.random = () => 0;
  try {
    const freshPass = store.getWeightedShuffledPlaylist(Date.parse('2026-10-05T00:00:00Z'));
    assert.equal(freshPass.length, 4);
    assert.equal(freshPass.filter((track) => track.trackId === 'new').length, 2);
    const bonus = freshPass.find((track) => track.firstWeekBonus);
    store.recordAudiblePlay('new', {
      playId: 'newcomer-bonus', startedAt: 1, endedAt: 60_001, audibleMs: 60_000,
      firstWeekBonus: bonus.firstWeekBonus,
    });
    const laterPass = store.getWeightedShuffledPlaylist(Date.parse('2026-10-06T00:00:00Z'));
    assert.equal(laterPass.length, 3);
    assert.equal(laterPass.filter((track) => track.trackId === 'new').length, 1);
  } finally {
    Math.random = originalRandom;
  }
});

test('wallet all-time tally retains legacy plays and votes without inventing weekly entries', async (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'jukeloop-lifetime-'));
  process.env.JUKELOOP_PLAYLIST_PATH = path.join(temp, 'playlist.json');
  t.after(() => { delete process.env.JUKELOOP_PLAYLIST_PATH; fs.rmSync(temp, { recursive: true, force: true }); });
  const url = new URL(storeModule);
  url.searchParams.set('lifetime-test', Date.now());
  const store = await import(url.href);
  const wallet = `0x${'1'.repeat(40)}`;
  store.loadPlaylist([
    { trackId: 'legacy', title: 'Legacy', uploader: 'Artist', mintRecipient: wallet, plays: 12, likes: 3, dislikes: 1 },
    { trackId: 'votes-only', title: 'Votes', uploader: 'Artist', mintRecipient: wallet, plays: 0, likes: 2 },
    { trackId: 'other', title: 'Other', uploader: 'Other', mintRecipient: `0x${'2'.repeat(40)}`, plays: 40, likes: 10 },
  ]);
  const report = store.getAllTimePlayReport({ wallet: wallet.toUpperCase() });
  assert.equal(report.totalPlays, 12);
  assert.equal(report.trackCount, 2);
  assert.equal(report.artists[0].likes, 5);
  assert.equal(report.artists[0].dislikes, 1);
  const history = store.getWeeklyPlayHistory({ weeks: 2, wallet, includeAllTime: true, now: Date.parse('2026-10-06T00:00:00Z') });
  assert.equal(history.length, 3);
  assert.equal(history.at(-1).week, 'all-time');
  assert.equal(history.at(-1).totalPlays, 12);
  assert.equal(history[0].totalPlays, 0);
  assert.equal(history[1].totalPlays, 0);
  assert.equal(store.getWeeklyPlayHistory({ weeks: 2, wallet }).length, 2);
});

test('weekly report is explicit about UTC, 30-second eligibility, and is Discord-sized', async () => {
  const { buildWeeklyPlayReportMessage } = await import(reportModule);
  const report = { week: '2026-W41', totalPlays: 20, trackCount: 12,
    artists: [{ artist: 'artist-a', plays: 12, tracks: 5 }],
    tracks: [{ title: 'Song A', artist: 'artist-a', plays: 5 }] };
  const message = buildWeeklyPlayReportMessage(report);
  assert.match(message, /2026-W41/);
  assert.match(message, /30 audible seconds/);
  assert.match(message, /12 qualifying plays|20 qualifying plays/);
  assert.match(message, /jukeloop-weekly-report:2026-W41/);
  assert.ok(message.length < 2000);
});
