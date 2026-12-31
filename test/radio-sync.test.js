const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('cached radio importers resolve to one cache-busted live-audio controller', () => {
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  const match = html.match(/<script type="importmap">\s*([\s\S]*?)<\/script>/);
  assert.ok(match);
  assert.ok(match.index < html.indexOf('<script type="module"'));
  const base = 'https://radio.example/index.html';
  const imports = new Map(Object.entries(JSON.parse(match[1]).imports).map(([key, value]) =>
    [new URL(key, base).href, new URL(value, base).href]));
  for (const file of ['stage.js', 'nft-card.js', 'devert-site.mjs', 'djuke.mjs', 'listens.mjs']) {
    const source = fs.readFileSync(path.join(__dirname, '../js', file), 'utf8');
    const references = [...source.matchAll(/['"](\.\/radio-sync\.js[^'"]*)['"]/g)];
    assert.ok(references.length, file);
    for (const [, reference] of references) {
      const url = new URL(reference, `https://radio.example/js/${file}`).href;
      assert.equal(imports.get(url) || url, 'https://radio.example/js/radio-sync.js?v=20261231-video-preload');
    }
  }
});

function radioSyncSource() {
  const formatter = fs.readFileSync(path.join(__dirname, '../js/usdc-format.mjs'), 'utf8')
    .replace('export function formatUsdcUnits', 'function _formatUsdcUnits');
  const source = fs.readFileSync(path.join(__dirname, '../js/radio-sync.js'), 'utf8')
    .replace(/^import[^\n]*\n/gm, '')
    .replace(/export /g, '');
  const shared = fs.readFileSync(path.join(__dirname, '../js/radio-client.mjs'), 'utf8')
    .replace(/export /g, '').replace('function sendRadioVote(', 'function sharedRadioVote(');
  return `const DEVERT_MAX_AD_SECONDS = 120;
    const LONG_FORM_SLOT_SECONDS = 1200, LONG_FORM_FADE_SECONDS = 15;
    const createLivePublisherPresence = () => ({ isPublishing() { return false; }, watch() { return () => {}; } });
    const createLiveAudioListener = () => ({ update() {}, disconnect() { return Promise.resolve(); }, play() {} });
    const createLiveAudioFaultSlate = () => ({ play() {}, stop() {} });
    const createPublicBroadcastListener = () => ({ update() {}, stop() {}, play() {} });
    const getAudibleBroadcast = () => globalThis.audibleBroadcast || null;
    \n${formatter}\n${shared}\n${source}`;
}

test('public radio follows same-run CDN state and rediscovers origin after a failed or invalid snapshot', async () => {
  const origin = 'https://api.example/api/radio', run = 'a'.repeat(32);
  const stateUrl = `https://edge.example/hls/${run}/state.json`;
  const requests = [], warnings = [];
  let at = 0;
  const readyState = { nowPlaying: null, serverTime: 1000, liveAudio: {}, publicBroadcast: {
    selected: true, status: 'ready', url: `https://edge.example/hls/${run}/index.m3u8`, stateUrl,
  } };
  let response = readyState;
  const context = vm.createContext({
    URL, console: { warn: (...args) => warnings.push(args) },
    performance: { now: () => at },
    clearTimeout() {}, setTimeout() { return 1; },
    fetch: async url => {
      requests.push(url);
      if (response instanceof Error) throw response;
      return { ok: true, json: async () => response };
    },
  });
  vm.runInContext(`${radioSyncSource()}
    _radioUrl = () => ${JSON.stringify(origin)};
    _setRadioState = state => { _radioState = state; };
    _applyPublicBroadcastState = () => true;
    _syncRadio = () => {}; _maybePreload = () => {}; _renderVoting = () => {};
    _setActivity = () => {}; _refreshVoteNet = async () => {};
    globalThis.poll = _poll;
  `, context);
  await context.poll();
  await context.poll();
  response = new Error('CDN unavailable');
  await context.poll();
  response = { nowPlaying: null, liveAudio: {}, publicBroadcast: {
    selected: true, url: `https://edge.example/hls/${run}/index.m3u8`,
    stateUrl: 'https://unapproved.example/state.json',
  } };
  await context.poll();
  response = readyState;
  await context.poll();
  at = 13000;
  await context.poll();
  response = { nowPlaying: null, liveAudio: {}, publicBroadcast: { selected: false } };
  await context.poll();
  assert.deepEqual(requests, [origin, stateUrl, stateUrl, origin, origin, stateUrl, origin]);
  assert.equal(warnings.length, 3);
});

test('live audio handoff stops the current website recording and invalidates preloads/takeovers before attaching', () => {
  const audio = { paused: false, muted: false, volume: 0.1, pause() { this.paused = true; }, removeAttribute() {}, load() {} };
  const context = vm.createContext({ console, audio, performance: { now: () => 0 }, clearTimeout() {}, setTimeout() { return 1; } });
  vm.runInContext(`${radioSyncSource()}
    _audio = audio; _audioPlayer = audio; _radioMuted = false; _radioVolume = 0.1;
    _radio = { playId: 'old-recording' }; _loadedPlayId = 'old-recording';
    _mode = 'takeover'; _takeoverQueue.push({ trackId: 'new-upload' });
    _broadcastNowPlayingStopped = () => {}; _notifyRadioSourceMode = () => {};
    _renderSponsorTag = () => {}; _renderVoting = () => {}; _setTrack = () => {}; _setActivity = () => {};
    _liveAudioListener = { update() { globalThis.updated = true; }, disconnect() { return Promise.resolve(); } };
    _radioState = { liveAudio: { bookingId: 'booked', phase: 'live', armed: true,
      policy: { mode: 'live', bookingId: 'booked', title: 'Real live audio' } } };
    _syncRadio();
    globalThis.result = { active: _liveAudioActive, mode: _mode, queue: _takeoverQueue.length,
      loaded: _loadedPlayId, token: _switchToken, radio: _radio };
  `, context);
  assert.equal(audio.paused, true);
  assert.equal(context.updated, true);
  assert.equal(context.result.active, true);
  assert.equal(context.result.mode, 'radio');
  assert.equal(context.result.queue, 0);
  assert.equal(context.result.loaded, null);
  assert.equal(context.result.radio, null);
  assert.ok(context.result.token > 0);
});

test('on-air transition suppresses the local performer return, including Play, while other listeners still connect', async () => {
  const audio = { paused: false, volume: 0.1, pause() { this.paused = true; }, removeAttribute() {}, load() {} };
  const context = vm.createContext({ console, audio, performance: { now: () => 0 }, clearTimeout() {}, setTimeout() { return 1; } });
  vm.runInContext(`${radioSyncSource()}
    let publishing = true;
    _audio = audio; _audioPlayer = audio; _radioMuted = false; _radioVolume = 0.1;
    _mode = 'radio'; _broadcastNowPlayingStopped = () => {}; _notifyRadioSourceMode = () => {};
    _renderSponsorTag = () => {}; _renderVoting = () => {}; _setTrack = () => {};
    _setLabel = value => { globalThis.label = value; }; _setActivity = value => { globalThis.activity = value; };
    globalThis.connects = 0; globalThis.disconnects = 0; globalThis.plays = 0;
    _publisherPresence = { isPublishing: bookingId => publishing && bookingId === 'show' };
    _liveAudioListener = { update() { connects++; }, disconnect() { disconnects++; return Promise.resolve(); }, play() { plays++; } };
    const live = { bookingId: 'show', phase: 'live', armed: true, policy: { mode: 'live', title: 'Show' } };
    globalThis.sync = () => _applyLiveAudioState(live);
    globalThis.setPublishing = value => { publishing = value; };
    globalThis.unlock = _unlock;
    sync();
  `, context);
  assert.equal(context.connects, 0, 'The delayed public feed must not auto-start in the publishing browser');
  assert.equal(context.disconnects, 1);
  assert.match(context.label, /Your return is muted/);
  assert.match(context.activity, /other listeners still hear you/);
  await context.unlock();
  assert.equal(context.plays, 0, 'Play cannot accidentally reopen the feedback path');
  context.setPublishing(false); context.sync();
  assert.equal(context.connects, 1, 'Ordinary listeners and a stopped publisher can receive the live feed');
  context.setPublishing(true); context.sync();
  assert.equal(context.connects, 1, 'Starting publication while already listening suppresses the return');
  assert.equal(audio.paused, true);
});

test('self-return protection preserves archive, faults, outro and the next performer, and displays storage failures', () => {
  const audio = { paused: false, pause() { this.paused = true; }, removeAttribute() {}, load() {} };
  const context = vm.createContext({ console, audio, performance: { now: () => 0 }, clearTimeout() {}, setTimeout() { return 1; } });
  vm.runInContext(`${radioSyncSource()}
    _audio = audio; _audioPlayer = audio; _mode = 'radio';
    _broadcastNowPlayingStopped = () => {}; _notifyRadioSourceMode = () => {};
    _renderSponsorTag = () => {}; _renderVoting = () => {}; _setTrack = () => {};
    _setLabel = () => {}; _setActivity = value => { globalThis.activity = value; };
    globalThis.connects = 0; globalThis.slates = 0;
    _publisherPresence = { isPublishing: id => id === 'show' };
    _liveAudioListener = { update() { connects++; }, disconnect() { return Promise.resolve(); } };
    _liveFaultSlate = { play() { slates++; }, stop() {} };
    const live = { bookingId: 'show', phase: 'live', armed: true, policy: { mode: 'live' } };
    _mode = 'archive';
    globalThis.archiveActive = _applyLiveAudioState(live);
    _mode = 'radio';
    _applyLiveAudioState(live);
    globalThis.suppressed = _liveReturnSuppressed;
    _applyLiveAudioState({ ...live, bookingId: 'next-show' });
    globalThis.nextSuppressed = _liveReturnSuppressed;
    _applyLiveAudioState({ ...live, policy: { mode: 'fault', cancelledAt: 1 } });
    globalThis.faultSuppressed = _liveReturnSuppressed;
    globalThis.outroActive = _applyLiveAudioState({ ...live, policy: { mode: 'adverts', breakKind: 'outro' } });
    _publisherPresence.isPublishing = () => { throw Error('Storage denied'); };
    _applyLiveAudioState(live);
  `, context);
  assert.equal(context.archiveActive, false);
  assert.equal(context.suppressed, true);
  assert.equal(context.nextSuppressed, false);
  assert.equal(context.slates, 1);
  assert.equal(context.faultSuppressed, false);
  assert.equal(context.outroActive, false);
  assert.equal(context.connects, 2, 'Only the next performer and the explicitly warned storage-failure listener connect');
  assert.match(context.activity, /protection is unavailable.*mute this radio manually/);
});

function adClockHarness() {
  let time = 0;
  const timers = new Map();
  let timerId = 0;
  const audio = { currentTime: 0, paused: false, pause() { this.paused = true; } };
  const context = vm.createContext({
    console, audio, performance: { now: () => time },
    setTimeout: (callback, delay) => { timers.set(++timerId, { callback, at: time + delay }); return timerId; },
    clearTimeout: id => timers.delete(id),
    window: { DecentConfig: {} },
  });
  vm.runInContext(`${radioSyncSource()}
    _audio = audio; _audioPlayer = audio;
    _loadedPlayId = 'ad-play'; _radio = { playId: 'ad-play', isDevert: true };
    globalThis.transitions = 0;
    _playAdTransition = () => { transitions++; return Promise.resolve(); };
    _broadcastNowPlayingStopped = () => {};
    _setActivity = () => {};
    _renderVoting = () => {};
    _renderSponsorTag = () => {};
    _poll = () => {};
    globalThis.arm = offset => _armRadioAd({ playId: 'ad-play', isDevert: true }, offset);
    globalThis.check = _checkRadioAdLimit;
  `, context);
  return { context, audio, timers, tick(next) {
    time = next;
    for (const [id, timer] of [...timers]) {
      if (timer.at <= time) { timers.delete(id); timer.callback(); }
    }
  } };
}

test('radio adverts stop at exactly 120 seconds even while the original video continues', () => {
  const { context, audio, tick } = adClockHarness();
  context.arm(0);
  tick(119999);
  assert.equal(audio.paused, false);
  assert.equal(context.transitions, 0);
  tick(120000);
  assert.equal(audio.paused, true);
  assert.equal(context.transitions, 1);
  assert.equal(vm.runInContext('_radioHandoff.afterAd', context), true);
  context.check();
  assert.equal(context.transitions, 1, 'a stale worker ad cannot replay its transition');
  vm.runInContext('_syncRadio();', context);
  assert.equal(audio.paused, true, 'the same worker play must not restart after its cap');
  vm.runInContext(`_onEnded(); _loadedPlayId = null; _syncRadio();`, context);
  assert.equal(context.transitions, 1, 'a duplicate ended event or stale snapshot cannot replay an expired ad');
});

test('late ad joins get only the remaining slot and media position also enforces the cap', () => {
  const late = adClockHarness();
  late.audio.currentTime = 90;
  late.context.arm(90);
  late.tick(29999);
  assert.equal(late.audio.paused, false);
  late.tick(30000);
  assert.equal(late.audio.paused, true);
  const media = adClockHarness();
  media.context.arm(0);
  media.audio.currentTime = 119.999;
  media.context.check();
  assert.equal(media.audio.paused, false);
  media.audio.currentTime = 120;
  media.context.check();
  assert.equal(media.audio.paused, true);
});

test('paid long-form fades over the final 15 seconds and stops at exactly 20 minutes, including late joins', () => {
  const { context, audio, tick } = adClockHarness();
  vm.runInContext(`_radio = { playId: 'ad-play', longFormSlot: true };
    _applyRadioVolume = () => { globalThis.level = _longFormFade; };
    _armRadioAd(_radio, 0);`, context);
  audio.currentTime = 1185;
  context.check();
  assert.equal(context.level, 1);
  audio.currentTime = 1192.5;
  context.check();
  assert.equal(context.level, 0.5);
  audio.currentTime = 1199.999;
  context.check();
  assert.ok(context.level > 0 && context.level < 0.001);
  assert.equal(audio.paused, false);
  tick(1200000);
  assert.equal(audio.paused, true);
  assert.equal(context.transitions, 1);
  context.check();
  assert.equal(context.transitions, 1);
  const late = adClockHarness();
  late.audio.currentTime = 1190;
  vm.runInContext(`_applyRadioVolume = () => {};
    _radio = { playId: 'ad-play', longFormSlot: true }; _armRadioAd(_radio, 1190);`, late.context);
  late.tick(9999);
  assert.equal(late.audio.paused, false);
  late.tick(10000);
  assert.equal(late.audio.paused, true);
  const personal = adClockHarness();
  vm.runInContext(`_mode = 'archive'; _armRadioAd({ playId: 'personal', longFormSlot: true }, 0);`, personal.context);
  personal.tick(2400000);
  assert.equal(personal.audio.paused, false, 'personal full playback is not a capped radio slot');
});

test('short adverts transition early and the next radio song starts at zero rather than live offset', () => {
  const { context, audio } = adClockHarness();
  context.arm(0);
  audio.currentTime = 20;
  vm.runInContext(`_onEnded();
    globalThis.nextStarts = [];
    _switchTo = options => nextStarts.push(options);
    _radio = { playId: 'song-after-ad', title: 'Next song', ipfsCid: 'bafy-next', positionMs: 65000, receivedAt: performance.now() };
    _syncRadio();`, context);
  assert.equal(context.transitions, 1);
  assert.equal(context.nextStarts.length, 1);
  assert.equal(context.nextStarts[0].offset(), 0);
  assert.equal(vm.runInContext('_radioAd', context), null);
});

test('stopping radio cancels ad timers and transitions without cutting later archive playback', () => {
  const { context, audio, tick } = adClockHarness();
  context.arm(0);
  vm.runInContext(`globalThis.stops = 0;
    _adTransition = { stop() { stops++; }, setVolume() {} };
    _stopAudio(); _mode = 'archive';`, context);
  audio.paused = false;
  tick(120000);
  assert.equal(audio.paused, false);
  assert.equal(context.stops, 1);
  assert.equal(context.transitions, 0);
});

test('ad intro finishes before content starts and cancelled switches never start the ad', async () => {
  let finishIntro;
  const intro = new Promise(resolve => { finishIntro = resolve; });
  const audio = { paused: true, currentTime: 0, pause() { this.paused = true; },
    removeAttribute() {}, querySelectorAll: () => [], load() {}, play: async function () { this.paused = false; } };
  const context = vm.createContext({ audio, intro, console, performance, setTimeout, clearTimeout });
  vm.runInContext(`${radioSyncSource()}
    _audio = audio; _audioPlayer = audio;
    _playAdTransition = () => intro;
    _waitForMetadata = async () => ({ loaded: true });
    _broadcastNowPlaying = () => {};
    _broadcastNowPlayingStopped = () => {};
    _recordTransition = () => {};
    _fadeIn = async () => {};
    _renderVideo = () => {};
    globalThis.start = () => _switchTo({ title: 'Ad', url: 'https://example.test/ad.mp4',
      nowPlaying: { source: 'radio', playId: 'ad-play', isDevert: true } });
  `, context);
  const pending = context.start();
  assert.equal(audio.paused, true);
  assert.equal(vm.runInContext('_radioAd', context), null, 'snow does not consume any of the ad content limit');
  finishIntro();
  await pending;
  assert.equal(audio.paused, false);
  assert.ok(vm.runInContext('_radioAd', context));
  vm.runInContext('_clearRadioAd();', context);

  let finishCanceled;
  context.intro = new Promise(resolve => { finishCanceled = resolve; });
  const canceled = context.start();
  vm.runInContext('_stopAudio();', context);
  finishCanceled();
  await canceled;
  assert.equal(audio.paused, true);
  assert.equal(vm.runInContext('_radioAd', context), null);

  let finishOutro;
  context.outro = new Promise(resolve => { finishOutro = resolve; });
  vm.runInContext('_adExitTransition = outro;', context);
  const music = vm.runInContext(`_switchTo({ title: 'Next song', url: 'https://example.test/song.mp3',
    nowPlaying: { source: 'radio', playId: 'next-song' } })`, context);
  assert.equal(audio.paused, true, 'the next song waits for the outro snow to finish');
  finishOutro();
  await music;
  assert.equal(audio.paused, false);
  assert.equal(audio.currentTime, 0);
});

test('next-ad notices identify paid priority, ordinary bumps, protected shows and playback outages', async () => {
  const { buildMainRadioAdCountdown } = await import('../discord-bot/jukeloop.js');
  const context = vm.createContext({ console });
  vm.runInContext(radioSyncSource(), context);
  const paidQueue = { pendingCount: 1, playbackReady: true, paused: false,
    requests: [{ tier: 1 }], playbackReason: null };
  const countdown = await buildMainRadioAdCountdown({
    session: { _musicSinceAd: 2, devertPlayback: {} }, paidQueue,
  });
  assert.equal(countdown.paidQueue.pendingCount, 1);
  assert.equal(countdown.paidQueue.immediateCount, 1);
  const format = value => context.formatMainRadioAdCountdown(value, { compact: true });
  assert.equal(format(countdown), '1 paid ad queued · next ad after this song');
  assert.match(format({ ...countdown, paidQueue: { ...countdown.paidQueue, immediateCount: 0 } }), /1 paid ad queued · next ad after 8 more songs/);
  assert.match(format({ ...countdown, activeShow: { type: 'weekly_top10', label: 'Top 10' } }), /deferred during Top 10/);
  assert.match(format({ ...countdown, paidQueue: { ...countdown.paidQueue, playbackReady: false,
    reason: 'Local checkpoint mirror is offline' } }), /paid ad queued · delayed: Local checkpoint mirror is offline/);
  assert.equal(format({ ...countdown, status: 'playing' }), 'ad playing now');
  assert.match(format({ ...countdown, paidQueue: { unavailable: true, reason: 'Could not verify' } }), /Paid ad queue unavailable/);
});

test('radio footer places Saved after votes and video before audio mute without changing control IDs', () => {
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  const footer = html.slice(html.indexOf('<footer id="radio-footer">'), html.indexOf('</decent-foot>'));
  const media = footer.slice(footer.indexOf('class="radio-media-controls"'), footer.indexOf('class="radio-title-window"'));
  const votes = footer.slice(footer.indexOf('class="radio-voting-controls"'), footer.indexOf('class="radio-status-row"'));
  assert.ok(media.indexOf('id="radio-video-toggle"') < media.indexOf('id="radio-mute"'));
  assert.match(media, /id="radio-video-toggle"/);
  assert.match(media, /id="radio-mute"/);
  assert.match(votes, /id="now-playing-watchlist-btn"/);
  assert.ok(votes.indexOf('id="radio-vote-net"') < votes.indexOf('id="now-playing-watchlist-btn"'));
  for (const id of ['radio-video-toggle', 'radio-mute', 'now-playing-watchlist-btn']) {
    assert.equal((html.match(new RegExp(`id="${id}"`, 'g')) || []).length, 1);
  }
});

test('radio artist joins the top badge and NFT status shares the countdown row', () => {
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  const badge = html.slice(html.indexOf('class="now-playing-badge-row"'), html.indexOf('class="radio-track-row"'));
  assert.ok(badge.indexOf('id="now-playing-label"') < badge.indexOf('id="now-playing-artist"'));
  assert.match(badge, /id="now-playing-artist"/);
  const css = fs.readFileSync(path.join(__dirname, '../css/styles.css'), 'utf8');
  assert.match(css, /\.now-playing-badge-row\s*\{[^}]*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/);
  assert.match(css, /#now-playing-label\s*\{[^}]*text-align: left/);
  assert.match(css, /\.now-playing-badge-row > #now-playing-artist\s*\{[^}]*justify-self: center/);
  const status = html.slice(html.indexOf('class="radio-status-row"'), html.indexOf('class="now-playing-actions"'));
  assert.match(status, /id="radio-ad-countdown"/);
  assert.match(status, /id="now-playing-watchlist-status"/);
  assert.ok(status.indexOf('id="radio-ad-countdown"') < status.indexOf('id="now-playing-watchlist-status"'));
  for (const id of ['now-playing-artist', 'now-playing-watchlist-status']) {
    assert.equal((html.match(new RegExp(`id="${id}"`, 'g')) || []).length, 1);
  }
});

test('mobile radio centers votes above audio and mirrors watchlist eyes opposite Discord', () => {
  const css = fs.readFileSync(path.join(__dirname, '../css/styles.css'), 'utf8');
  assert.match(css, /\.radio-title-window\s*\{[^}]*grid-column: 1 \/ -1; grid-row: 1/);
  assert.match(css, /\.radio-media-controls\s*\{[^}]*position: fixed; left: 50%; bottom: 26px; transform: translateX\(-50%\)/);
  assert.match(css, /#radio-voting\s*\{[^}]*position: fixed; left: 50%; bottom: 72px/);
  assert.match(css, /#radio-voting button\s*\{ width: 28px; height: 28px; font-size: 16px/);
  assert.match(css, /\.radio-voting-controls\s*\{[^}]*grid-column: 1 \/ -1; grid-row: 2; justify-self: center/);
  assert.match(css, /#now-playing-watchlist-btn\s*\{ position: fixed; right: 18px; bottom: 68px;/);
  assert.match(css, /\.radio-ad-countdown\s*\{[^}]*position: fixed;[^}]*text-align: center/);
  assert.doesNotMatch(css, /\.radio-audio-controls\s*\{[^}]*grid-template-columns: 36px;/);
});

test('desktop centers the player and keeps watchlist and ad status in normal flow', () => {
  const css = fs.readFileSync(path.join(__dirname, '../css/styles.css'), 'utf8');
  const desktop = css.slice(css.indexOf('@media (min-width: 601px) {', css.indexOf('@keyframes radio-title-scroll')));
  assert.match(desktop, /#busker-info\s*\{ justify-self: center; width: 100%; max-width: 680px/);
  assert.match(desktop, /\.radio-ad-countdown\s*\{ grid-column: 1 \/ -1; max-width: none; text-align: center;/);
  const watchlist = css.match(/#radio-footer #now-playing-watchlist-btn\s*\{([^}]+)\}/)[1];
  const countdown = css.match(/#radio-footer \.radio-ad-countdown\s*\{([^}]+)\}/)[1];
  assert.doesNotMatch(watchlist, /position: fixed/);
  assert.doesNotMatch(countdown, /position: fixed/);
  assert.match(css, /#footer-discord-link\s*\{[^}]*left: 120px;[^}]*bottom: calc\(max\(20px, env\(safe-area-inset-bottom\)\) \+ 30px\)/);
});

test('between-track messages use the song ticker and clear the bottom activity', () => {
  const title = { textContent: '' };
  const artist = { textContent: 'Previous artist' };
  const activity = { hidden: false, textContent: 'Previous status', classList: { remove() {}, add() {} } };
  const context = vm.createContext({ console, performance, title, artist, activity });
  vm.runInContext(`${radioSyncSource()}
    _audio = { paused: true }; _radio = null;
    _titleEl = title; _artistEl = artist; _activityEl = activity;
    _renderVoting = () => {}; _renderSponsorTag = () => {};
    _broadcastNowPlayingStopped = () => {};
    _syncRadio();
  `, context);
  assert.equal(title.textContent, '🌙 The JukeLoop is between tracks — waiting for the next song');
  assert.equal(artist.textContent, '');
  assert.equal(activity.textContent, '');
  assert.equal(activity.hidden, true);
  vm.runInContext(`_radioHandoff = {}; _upNext = { title: 'Next song' }; _syncRadio();`, context);
  assert.equal(title.textContent, '📻 Up next: Next song');
  vm.runInContext(`_setTrack('Now playing', 'Artist');`, context);
  assert.equal(title.textContent, 'Now playing');
  assert.equal(artist.textContent, 'Artist');
});

test('returning from a preview cancels a pending media load even when the radio is unavailable', () => {
  const media = { paused: false, src: 'unpaid-preview', pause() { this.paused = true; },
    removeAttribute(name) { if (name === 'src') this.src = ''; }, querySelectorAll: () => [], load() {} };
  const context = vm.createContext({ console, performance, media, clearTimeout, setTimeout });
  vm.runInContext(`${radioSyncSource()}
    _audio = media; _audioPlayer = media; _mode = 'archive'; _archiveSession = { id: 'preview' };
    _switchToken = 7; _radio = null;
    _syncRadio = () => {}; _renderVoting = () => {}; _broadcastNowPlayingStopped = () => {};
    returnToRadio();
    globalThis.result = { token: _switchToken, mode: _mode, session: _archiveSession };
  `, context);
  assert.equal(media.paused, true);
  assert.equal(media.src, '', 'a manual Play cannot restart the unpaid archive source while radio is unavailable');
  assert.equal(context.result.token, 8);
  assert.equal(context.result.mode, 'radio');
  assert.equal(context.result.session, null);
});

test('now-playing uses the standard four-icon wallet fallback, then ENS without overwriting a newer artist', async () => {
  const { renderWalletAddress } = await import('../js/fund-display.mjs');
  const artist = { textContent: '', innerHTML: '' };
  const address = `0x${'1'.repeat(40)}`;
  const resolvers = [];
  const context = vm.createContext({ console, performance, artist, renderWalletAddress,
    resolveName: () => new Promise(resolve => resolvers.push(resolve)) });
  vm.runInContext(`${radioSyncSource()}
    _artistEl = artist; _resolveSponsorName = resolveName;
    _setTrack('Personal song', '${address}');
  `, context);
  assert.equal((artist.innerHTML.match(/Ens_Eth_Breathe.png/g) || []).length, 4);
  assert.ok(artist.innerHTML.includes('0x1111') && artist.innerHTML.includes('1111'));
  assert.ok(!artist.innerHTML.includes(address));
  resolvers.shift()('artist.eth');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(artist.textContent, 'artist.eth');
  vm.runInContext(`_setTrack('Old song', '${address}'); _setTrack('New song', 'New artist');`, context);
  resolvers.shift()('old-artist.eth');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(artist.textContent, 'New artist');
});

test('radio does not describe an offline, stalled or protected stream as an ordinary song changeover', () => {
  const title = { textContent: '' };
  const artist = { textContent: '' };
  const activity = { hidden: false, textContent: '', classList: { remove() {}, add() {} } };
  const context = vm.createContext({ console, title, artist, activity });
  vm.runInContext(`${radioSyncSource()}
    _audio = { paused: true }; _radio = null;
    _titleEl = title; _artistEl = artist; _activityEl = activity;
    _renderVoting = () => {}; _renderSponsorTag = () => {};
    _broadcastNowPlayingStopped = () => {};
    _radioState = { playback: { status: 'offline', reason: 'Main radio is offline' } };
    _syncRadio();
  `, context);
  assert.match(title.textContent, /reconnecting/);
  assert.doesNotMatch(title.textContent, /between tracks/);
  vm.runInContext(`_radioState.playback = { status: 'preparing', idleMs: 31000 }; _syncRadio();`, context);
  assert.match(title.textContent, /recovery will retry automatically/);
  vm.runInContext(`_radioState.playback = { status: 'paused', reason: 'Live set' }; _syncRadio();`, context);
  assert.match(title.textContent, /Radio paused · Live set/);
  for (const [reason, expected] of [
    ['Continuing the paid playlist; waiting for its durable checkpoint or settlement', /Play Live is continuing/],
    ['Paid playlist media retry 1/3; payment stays queued.', /Play Live is retrying.*previous attempt did not finish/],
  ]) {
    context.reason = reason;
    vm.runInContext(`_radioState.playback = { status: 'preparing', reason }; _syncRadio();`, context);
    assert.match(title.textContent, expected);
    assert.match(activity.textContent, /No new payment is needed/);
    assert.doesNotMatch(title.textContent, /between tracks|recovery/);
  }
  vm.runInContext(`_radioState.playback = { status: 'preparing', idleMs: 31000,
    reason: 'Preparing the next paid playlist song; your existing payment stays queued' }; _syncRadio();`, context);
  assert.match(title.textContent, /Play Live is delayed.*still queued/);
  assert.doesNotMatch(title.textContent, /preparing the next song/);
});


test('radio stays silent until a delayed initial seek completes', async () => {
  const source = radioSyncSource();
  let seekable = false;
  let position = 0;
  const audio = {
    duration: 180,
    volume: 0,
    paused: true,
    seeking: false,
    readyState: 4,
    seekable: {
      get length() { return seekable ? 1 : 0; },
      start: () => 0,
      end: () => 180,
    },
    get currentTime() { return position; },
    set currentTime(value) {
      position = value;
      audio.seeking = true;
      setTimeout(() => { audio.seeking = false; }, 60);
    },
  };
  const context = vm.createContext({ performance, setTimeout, clearTimeout, console, audio });
  vm.runInContext(`${source}\n_audio = audio; globalThis.prepare = _prepareRadioSeek;`, context);
  let completed = false;
  const pending = context.prepare(() => 25, 0).then((result) => {
    completed = true;
    return result;
  });
  await new Promise((resolve) => setTimeout(resolve, 70));
  assert.equal(completed, false);
  assert.equal(position, 0);
  assert.equal(audio.paused, true);
  seekable = true;
  assert.equal(await pending, true);
  assert.equal(position, 25);
  assert.equal(audio.seeking, false);
  assert.equal(audio.volume, 0);
  assert.equal(audio.paused, true);
});

test('radio rejects a finished seek that landed at zero and waits for buffered sync', async () => {
  const source = radioSyncSource();
  let position = 0;
  let assignments = 0;
  const audio = {
    duration: 180, volume: 0, paused: true, seeking: false, readyState: 1,
    seekable: { length: 1, start: () => 0, end: () => 180 },
    get currentTime() { return position; },
    set currentTime(value) {
      if (++assignments > 1) position = value;
    },
  };
  const context = vm.createContext({ performance, setTimeout, clearTimeout, console, audio });
  vm.runInContext(`${source}\n_audio = audio; globalThis.prepare = _prepareRadioSeek;`, context);
  let completed = false;
  const pending = context.prepare(() => 25, 0).then((result) => { completed = true; return result; });
  await new Promise((resolve) => setTimeout(resolve, 70));
  assert.equal(completed, false);
  assert.equal(position, 0);
  audio.readyState = 4;
  assert.equal(await pending, true);
  assert.ok(assignments >= 2);
  assert.equal(position, 25);
  assert.equal(audio.volume, 0);
});

test('radio corrects a play-time position reset while silent, then starts immediately in sync', async () => {
  const source = radioSyncSource().replace('const FADE_IN_MS = 1_500;', 'const FADE_IN_MS = 1;');
  const audiblePositions = [];
  let position = 0;
  let volume = 0;
  const audio = new EventTarget();
  Object.assign(audio, {
    duration: 180, paused: true, seeking: false, readyState: 1,
    seekable: { length: 1, start: () => 0, end: () => 180 },
    pause() { this.paused = true; },
    removeAttribute() {}, querySelectorAll: () => [], appendChild() {},
    load() {
      setTimeout(() => { this.readyState = 4; this.dispatchEvent(new Event('loadedmetadata')); }, 0);
    },
    async play() { this.paused = false; position = 0; },
  });
  Object.defineProperties(audio, {
    currentTime: { get: () => position, set: (value) => { position = value; } },
    volume: { get: () => volume, set: (value) => {
      volume = value;
      if (value > 0 && !audio.paused) audiblePositions.push(position);
    } },
  });
  const context = vm.createContext({ performance, setTimeout, clearTimeout, console, audio,
    document: { createElement: () => ({}) } });
  vm.runInContext(`${source}\n_audio = audio; globalThis.switchTrack = _switchTo;`, context);
  await context.switchTrack({ title: 'Radio', artist: 'Artist', url: 'https://audio.example/song', offset: () => 25 });
  assert.ok(audiblePositions.length > 0);
  assert.ok(audiblePositions.every((seconds) => seconds === 25));
  assert.equal(position, 25);
  assert.equal(volume, 1);
});

test('radio still starts playback when the gateway cannot seek yet', async () => {
  const source = radioSyncSource();
  let position = 0;
  let volume = 0;
  const audio = new EventTarget();
  Object.assign(audio, {
    duration: 180,
    paused: true,
    seeking: false,
    readyState: 1,
    seekable: { length: 0, start: () => 0, end: () => 0 },
    pause() { this.paused = true; },
    removeAttribute() {},
    querySelectorAll: () => [],
    appendChild() {},
    load() {
      setTimeout(() => { this.readyState = 4; this.dispatchEvent(new Event('loadedmetadata')); }, 0);
    },
    async play() { this.paused = false; position = 0; },
  });
  Object.defineProperties(audio, {
    currentTime: { get: () => position, set: (value) => { position = value; } },
    volume: { get: () => volume, set: (value) => { volume = value; } },
  });
  const context = vm.createContext({ performance, setTimeout, clearTimeout, console, audio,
    document: { createElement: () => ({}) } });
  vm.runInContext(`${source}\n_audio = audio; _audioPlayer = audio; globalThis.switchTrack = _switchTo;`, context);
  await context.switchTrack({ title: 'Radio', artist: 'Artist', url: 'https://audio.example/song', offset: () => 25 });
  assert.equal(audio.paused, false);
  assert.equal(position, 0);
  assert.equal(volume, 1);
});

test('radio keeps the current song playing until it ends before switching the next track at the live offset', async () => {
  const source = radioSyncSource();
  let position = 90;
  const audio = new EventTarget();
  Object.assign(audio, {
    duration: 180,
    paused: false,
    seeking: false,
    readyState: 4,
    seekable: { length: 1, start: () => 0, end: () => 180 },
    pause() { this.paused = true; },
    removeAttribute() {},
    querySelectorAll: () => [],
    appendChild() {},
    load() {},
    async play() { this.paused = false; position = 0; },
  });
  Object.defineProperties(audio, {
    currentTime: { get: () => position, set: (value) => { position = value; } },
    volume: { get: () => 1, set: () => {} },
  });

  const context = vm.createContext({ performance, setTimeout, clearTimeout, console, audio,
    window: { DecentConfig: { ipfsGateway: 'https://gateway.example/ipfs/' } } });
  vm.runInContext(`${source}\n_audio = audio; _loadedPlayId = 'track-1'; _radio = {
    playId: 'track-2', title: 'Next', uploader: 'Artist', ipfsCid: 'bafy-next',
    filename: 'next.mp3', receivedAt: performance.now(), positionMs: 12_000,
  }; globalThis.started = []; _switchTo = options => started.push(options); _syncRadio();`, context);
  assert.equal(audio.paused, false);
  assert.equal(vm.runInContext('started.length', context), 0);

  vm.runInContext('_audio.paused = true; _syncRadio();', context);
  assert.equal(vm.runInContext('started.length', context), 1);
  assert.equal(Math.round(vm.runInContext('started[0].offset()', context)), 12);
});

test('radio sync renders the shared main-radio countdown in the footer and broadcasts state', async () => {
  const source = radioSyncSource();
  const nodes = new Map();
  const listeners = new Map();
  function element(id) {
    if (nodes.has(id)) return nodes.get(id);
    const handlers = new Map();
    const item = {
      id,
      hidden: false,
      paused: true,
      volume: 1,
      value: '100',
      textContent: '',
      style: { setProperty() {} },
      classList: { toggle() {}, add() {}, remove() {} },
      addEventListener(name, callback) { handlers.set(name, callback); },
      setAttribute() {},
      removeAttribute() {},
      querySelector(selector) {
        if (selector === '[data-volume-on]' || selector === '[data-volume-off]') return { hidden: false };
        return null;
      },
      focus() {},
      pause() {},
      play: async () => {},
      load() {},
    };
    nodes.set(id, item);
    return item;
  }
  const document = {
    readyState: 'loading',
    defaultView: { CustomEvent },
    getElementById: element,
    querySelectorAll: () => [],
    addEventListener(name, callback) {
      if (!listeners.has(name)) listeners.set(name, []);
      listeners.get(name).push(callback);
    },
    dispatchEvent(event) {
      for (const callback of listeners.get(event.type) || []) callback(event);
    },
  };
  const states = [];
  const context = vm.createContext({
    performance,
    setTimeout,
    clearTimeout,
    console,
    document,
    CustomEvent,
    states,
    fetch: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        serverTime: 100,
        nowPlaying: null,
        recent: [],
        mainRadioAdCountdown: { status: 'countdown', remainingSongs: 3, includesCurrentSong: false },
      }),
    }),
    window: { DecentConfig: { ipfsUploadServiceUrl: 'https://service.example' } },
  });
  vm.runInContext(`${source}\ndocument.readyState = 'complete';\ndocument.addEventListener('dbusk-radio-state', (event) => states.push(event.detail));\ninitRadioSync();`, context);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(element('radio-ad-countdown').textContent, 'next ad after 3 more songs');
  assert.equal(states.at(-1).mainRadioAdCountdown.remainingSongs, 3);
});

test('radio sync does not force-seek an actively playing track on poll', () => {
  const source = radioSyncSource();
  const audio = {
    paused: false,
    currentTime: 3,
  };
  const context = vm.createContext({ performance, setTimeout, clearTimeout, console, audio });
  vm.runInContext(`${source}\n_audio = audio; _loadedPlayId = 'play-1'; _radio = { playId: 'play-1', positionMs: 18_000, receivedAt: performance.now() }; var seekCalls = 0; _seekTo = () => { seekCalls += 1; return true; }; _syncRadio();`, context);
  assert.equal(vm.runInContext('seekCalls', context), 0);
  assert.equal(audio.currentTime, 3);
});

test('radio sync uses a friendly worker-gas message instead of surfacing raw balance errors', () => {
  const source = radioSyncSource();
  const context = vm.createContext({ performance, setTimeout, clearTimeout, console });
  vm.runInContext(`${source}\nglobalThis.formatStatus = formatMainRadioAdCountdown;`, context);
  assert.equal(vm.runInContext(`formatStatus({ status: 'unavailable', reason: 'worker gas low' })`, context),
    'Ad reporting paused – worker gas low');
  assert.equal(vm.runInContext(`formatStatus({ status: 'unavailable', reason: 'something else' })`, context),
    'Main radio ad: unavailable (something else)');
});

test('compact footer countdown distinguishes this song, next song and longer waits', () => {
  const context = vm.createContext({ console });
  vm.runInContext(radioSyncSource(), context);
  for (const [remainingSongs, includesCurrentSong, expected] of [
    [0, false, 'next ad after this song'], [1, false, 'next ad after next song'],
    [6, false, 'next ad after 6 more songs'], [1, true, 'next ad after this song'],
    [2, true, 'next ad after next song'], [7, true, 'next ad after 6 more songs'],
  ]) {
    const actual = vm.runInContext(`formatMainRadioAdCountdown({status:'countdown', remainingSongs:${remainingSongs},
      includesCurrentSong:${includesCurrentSong}}, {compact:true})`, context);
    assert.equal(actual, expected);
  }
  assert.equal(vm.runInContext(`formatMainRadioAdCountdown({status:'up_next'}, {compact:true})`, context), 'next ad after this song');
  assert.equal(vm.runInContext(`formatMainRadioAdCountdown({status:'playing'}, {compact:true})`, context), 'ad playing now');
});

test('radio sponsor tags format DJuke and DeVert labels with short addresses', () => {
  const source = radioSyncSource();
  const context = vm.createContext({ performance, setTimeout, clearTimeout, console });
  vm.runInContext(`${source}\nglobalThis.formatSponsor = formatRadioSponsor;`, context);
  assert.equal(vm.runInContext(`formatSponsor({ kind: 'djuke', wallet: '0x4051c7f0f9f0c7f0f9f0c7f0f9f0c7f0f9f0235f', amountUnits: '1000000', requestId: '8453:1' }, 'thejollylama.eth').text`,
    context), '💸 DJuke · bumped by thejollylama.eth · 1.00 USDC');
  assert.equal(vm.runInContext(`formatSponsor({ kind: 'devert', wallet: '0x4051c7f0f9f0c7f0f9f0c7f0f9f0c7f0f9f0235f', campaignId: '42' }).text`,
    context), '📣 DeVert ad · sponsored by 0x4051…235f');
});

test('radio sync waits for playback to start before broadcasting now-playing details', () => {
  const source = radioSyncSource();
  const events = [];
  const document = new EventTarget();
  document.addEventListener('dbusk-now-playing', (event) => events.push(event.detail));
  const audio = {
    paused: true,
    ended: false,
    readyState: 4,
    volume: 1,
    muted: false,
    pause() { this.paused = true; },
    removeAttribute() {},
    querySelectorAll: () => [],
    appendChild() {},
    load() {},
  };
  const context = vm.createContext({
    performance,
    setTimeout,
    clearTimeout,
    console,
    audio,
    document,
    CustomEvent,
    window: { DecentConfig: { ipfsGateway: 'https://gateway.example/ipfs/' } },
  });
  vm.runInContext(`${source}\n_audio = audio; _mode = 'radio'; _radio = {
    playId: 'play-42',
    trackId: 'track-42',
    title: 'Signal Fire',
    uploader: 'Synth Artist',
    ipfsCid: 'bafy-fire',
    filename: 'signal-fire.mp3',
    receivedAt: performance.now(),
    positionMs: 0,
    sponsor: { kind: 'djuke', wallet: '0x1111111111111111111111111111111111111111', amountUnits: '1000000', requestId: '8453:1' },
  }; _switchTo = () => {}; _syncRadio();`, context);
  assert.equal(events.length, 0);
});

test('radio sync resumes a reloaded listener at the live offset instead of the track start', async () => {
  const source = radioSyncSource();
  const started = [];
  const audio = {
    paused: true,
    volume: 0,
    muted: false,
    duration: 180,
    readyState: 4,
    seeking: false,
    seekable: { length: 1, start: () => 0, end: () => 180 },
    pause() { this.paused = true; },
    removeAttribute() {},
    querySelectorAll: () => [],
    appendChild() {},
    load() {},
    async play() { this.paused = false; },
  };
  const context = vm.createContext({
    performance,
    setTimeout,
    clearTimeout,
    console,
    audio,
    started,
    window: { DecentConfig: { ipfsGateway: 'https://gateway.example/ipfs/' } },
  });
  vm.runInContext(`${source}\n_audio = audio; _audioPlayer = audio; _radio = {
    playId: 'play-live',
    title: 'Live Now',
    uploader: 'Synth Artist',
    ipfsCid: 'bafy-live',
    receivedAt: performance.now() - 90_000,
    positionMs: 12_000,
  }; _switchTo = options => started.push(options); _syncRadio();`, context);
  assert.equal(started.length, 1);
  assert.equal(Math.round(started[0].offset()), 102);
});

test('radio gateway URLs normalize the configured base and prefer worker media when configured', () => {
  const context = vm.createContext({
    performance,
    setTimeout,
    clearTimeout,
    console,
    window: { DecentConfig: { ipfsGateway: 'https://gateway.example/ipfs/' } },
  });
  vm.runInContext(`${radioSyncSource()}\nglobalThis.gatewayUrls = _gatewayUrls('bafy-song');`, context);
  assert.deepEqual(Array.from(context.gatewayUrls), [
    'https://gateway.example/ipfs/bafy-song',
  ]);

  vm.runInContext("window.DecentConfig.ipfsGateway = 'https://gateway.example'; gatewayUrls = _gatewayUrls('bafy-song');", context);
  assert.equal(context.gatewayUrls[0], 'https://gateway.example/ipfs/bafy-song');
  vm.runInContext("window.DecentConfig.ipfsUploadServiceUrl = 'https://worker.example/'; gatewayUrls = _gatewayUrls('bafy-song');", context);
  assert.deepEqual(Array.from(context.gatewayUrls), [
    'https://worker.example/api/radio/media?cid=bafy-song',
    'https://gateway.example/ipfs/bafy-song',
  ]);
});

test('radio retries alternate IPFS gateways when the configured gateway fails', async () => {
  const source = radioSyncSource();
  const sources = [];
  const events = [];
  const document = new EventTarget();
  document.addEventListener('dbusk-now-playing', (event) => events.push(event.detail));
  const audio = new EventTarget();
  Object.assign(audio, {
    duration: 180,
    paused: true,
    seeking: false,
    readyState: 1,
    volume: 0,
    seekable: { length: 1, start: () => 0, end: () => 180 },
    pause() { this.paused = true; },
    removeAttribute() {},
    querySelectorAll: () => [],
    appendChild() {},
    load() {
      sources.push(this.src);
      const eventName = sources.at(-1).startsWith('https://primary.example/')
        ? 'error'
        : 'loadedmetadata';
      setTimeout(() => {
        this.readyState = 4;
        this.dispatchEvent(new Event(eventName));
      }, 0);
    },
    async play() { this.paused = false; },
  });
  const context = vm.createContext({ performance, setTimeout, clearTimeout, console, audio, document, CustomEvent });
  document.createElement = () => ({});
  vm.runInContext(`${source}
    _audio = audio; _audioPlayer = audio; _mode = 'radio'; _loadedPlayId = 'play-1';
    _radio = { playId: 'play-1', receivedAt: performance.now(), positionMs: 0 };
    _radioLoadFailure = { playId: 'play-1', attempts: 1, retryAt: 0 };
    globalThis.switchTrack = _switchTo;`, context);

  await context.switchTrack({
    title: 'Signal Fire',
    artist: 'Synth Artist',
    url: 'https://primary.example/ipfs/bafy-fire',
    fallbackUrls: ['https://dweb.link/ipfs/bafy-fire'],
    mime: 'audio/mpeg',
    nowPlaying: {
      source: 'radio',
      playId: 'play-1',
      audioUrl: 'https://primary.example/ipfs/bafy-fire',
      ipfsCid: 'bafy-fire',
    },
  });

  assert.deepEqual(sources, [
    'https://primary.example/ipfs/bafy-fire',
    'https://dweb.link/ipfs/bafy-fire',
  ]);
  assert.equal(events[0].audioUrl, 'https://dweb.link/ipfs/bafy-fire');
  assert.equal(audio.paused, false);
  assert.equal(vm.runInContext('_radioLoadFailure', context), null);
});

test('failed radio gateway attempts schedule a bounded retry for the same play', async () => {
  const source = radioSyncSource();
  const audio = new EventTarget();
  Object.assign(audio, {
    paused: true,
    volume: 0,
    pause() { this.paused = true; },
    removeAttribute() {},
    querySelectorAll: () => [],
    appendChild() {},
    load() { setTimeout(() => this.dispatchEvent(new Event('error')), 0); },
  });
  const activity = {
    hidden: true,
    textContent: '',
    classList: { remove() {}, add() {} },
  };
  const context = vm.createContext({
    performance,
    setTimeout,
    clearTimeout,
    console,
    audio,
    activity,
    document: { createElement: () => ({}) },
  });
  vm.runInContext(`${source}
    _audio = audio; _audioPlayer = audio; _mode = 'radio'; _loadedPlayId = 'play-1';
    _radio = { playId: 'play-1' }; _activityEl = activity;
    globalThis.switchTrack = _switchTo;`, context);

  await context.switchTrack({
    title: 'Unavailable',
    artist: 'Synth Artist',
    url: 'https://primary.example/ipfs/bafy-fire',
    fallbackUrls: ['https://dweb.link/ipfs/bafy-fire'],
    mime: 'audio/mpeg',
    nowPlaying: { playId: 'play-1' },
  });

  assert.equal(vm.runInContext('_loadedPlayId', context), null);
  assert.match(activity.textContent, /media gateways — retrying shortly/);
  assert.equal(vm.runInContext('_radioLoadFailure.attempts', context), 1);
});

test('metadata distinguishes explicit decoder failures from HTTP errors and timeouts', async () => {
  const player = new EventTarget();
  const context = vm.createContext({ player, performance, setTimeout, clearTimeout, console });
  vm.runInContext(`${radioSyncSource()}\n_audio = player; globalThis.wait = _waitForMetadata;`, context);
  for (const [error, reason] of [
    [{ code: 4, message: 'PipelineStatus::DEMUXER_ERROR_NO_SUPPORTED_STREAMS' }, 'unsupported'],
    [{ code: 3, message: 'decode failed' }, 'unsupported'],
    [{ code: 4, message: 'HTTP response code failure' }, 'network'],
    [{ code: 2, message: 'network error' }, 'network'],
    [null, 'network'],
  ]) {
    const pending = context.wait(100);
    player.error = error;
    player.dispatchEvent(new Event('error'));
    assert.equal((await pending).reason, reason);
  }
  const timeout = context.wait(5);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal((await timeout).reason, 'timeout');
});

test('decoder failures skip alternate copies and stop automatic retries for this play', async () => {
  const audio = new EventTarget();
  let loads = 0;
  Object.assign(audio, {
    paused: true, volume: 0, pause() {}, removeAttribute() {}, querySelectorAll: () => [],
    load() {
      loads++;
      this.error = { code: 4, message: 'DEMUXER_ERROR_NO_SUPPORTED_STREAMS' };
      setTimeout(() => this.dispatchEvent(new Event('error')), 0);
    },
  });
  const activity = { hidden: true, textContent: '', classList: { add() {}, remove() {} } };
  const context = vm.createContext({ audio, activity, performance, setTimeout, clearTimeout, console, window: {} });
  vm.runInContext(`${radioSyncSource()}
    _audio = audio; _audioPlayer = audio; _activityEl = activity;
    _radio = { playId: 'bad-play' }; _loadedPlayId = 'bad-play';
    _renderVoting = () => {};
  `, context);
  await vm.runInContext(`_switchTo({ title: 'AAC recording', url: 'https://worker.example/audio',
    fallbackUrls: ['https://gateway.example/audio'], nowPlaying: { playId: 'bad-play' } })`, context);
  assert.equal(loads, 1);
  assert.equal(activity.textContent, '');
  assert.equal(activity.hidden, true);
  vm.runInContext('for (let i = 0; i < 10; i++) _syncRadio();', context);
  assert.equal(loads, 1);
  assert.equal(vm.runInContext('_blocked', context), false);
  vm.runInContext(`globalThis.started = []; _switchTo = options => started.push(options);
    _radio = { playId: 'next-play', title: 'Next', ipfsCid: 'bafy-next', receivedAt: performance.now(), positionMs: 0 };
    _syncRadio();`, context);
  assert.equal(context.started.length, 1);
  assert.equal(vm.runInContext('_radioLoadFailure', context), null);
});

test('network retries wait 15 then 30 seconds and stop after three failed attempts', () => {
  let time = 0;
  const activity = { hidden: true, textContent: '', classList: { add() {}, remove() {} } };
  const context = vm.createContext({ performance: { now: () => time }, activity, console, window: {} });
  vm.runInContext(`${radioSyncSource()}
    _audio = { paused: true }; _activityEl = activity;
    _radio = { playId: 'play', title: 'Song', ipfsCid: 'bafy-song' };
    _renderVoting = () => {}; _renderSponsorTag = () => {};
    globalThis.started = []; _switchTo = options => started.push(options);
    _reportLoadFailure('network', { playId: 'play' });
    _syncRadio();
  `, context);
  assert.equal(context.started.length, 0);
  time = 14_999;
  vm.runInContext('_syncRadio();', context);
  assert.equal(context.started.length, 0);
  time = 15_000;
  vm.runInContext('_syncRadio();', context);
  assert.equal(context.started.length, 1);
  vm.runInContext(`_reportLoadFailure('network', { playId: 'play' });`, context);
  time = 44_999;
  vm.runInContext('_syncRadio();', context);
  assert.equal(context.started.length, 1);
  time = 45_000;
  vm.runInContext(`_syncRadio(); _reportLoadFailure('network', { playId: 'play' });`, context);
  assert.equal(context.started.length, 2);
  time = 1_000_000;
  vm.runInContext('_syncRadio();', context);
  assert.equal(context.started.length, 2);
  assert.match(activity.textContent, /after several attempts/);
});

test('play rejection is not mistaken for autoplay blocking and preserves the retry limit', async () => {
  for (const name of ['NotSupportedError', 'NetworkError']) {
    const audio = new EventTarget();
    Object.assign(audio, {
      paused: true, volume: 0, pause() {}, removeAttribute() {}, querySelectorAll: () => [],
      load() { setTimeout(() => this.dispatchEvent(new Event('loadedmetadata')), 0); },
      async play() { throw Object.assign(new Error('play failed'), { name }); },
    });
    const activity = { hidden: true, textContent: '', classList: { add() {}, remove() {} } };
    const context = vm.createContext({ audio, activity, performance, console, setTimeout, clearTimeout });
    vm.runInContext(`${radioSyncSource()}
      _audio = audio; _audioPlayer = audio; _activityEl = activity;
      _radio = { playId: 'play' }; _loadedPlayId = 'play';
      _radioLoadFailure = { playId: 'play', attempts: 2, retryAt: 0 };
    `, context);
    await vm.runInContext(`_switchTo({ title: 'Song', url: 'https://worker.example/song', nowPlaying: { playId: 'play' } })`, context);
    assert.equal(vm.runInContext('_blocked', context), false);
    assert.equal(vm.runInContext('_radioLoadFailure.retryAt', context), Infinity);
    if (name === 'NotSupportedError') {
      assert.equal(activity.textContent, '');
      assert.equal(activity.hidden, true);
    } else {
      assert.match(activity.textContent, /after several attempts/);
    }
  }
});

test('switchTo broadcasts now-playing after the site audio begins and stops on pause', async () => {
  const source = radioSyncSource();
  const events = [];
  const stopped = [];
  const document = new EventTarget();
  document.addEventListener('dbusk-now-playing', (event) => events.push(event.detail));
  document.addEventListener('dbusk-now-playing-stopped', (event) => stopped.push(event.detail));
  let position = 0;
  const audio = new EventTarget();
  Object.assign(audio, {
    duration: 180,
    paused: true,
    seeking: false,
    readyState: 1,
    seekable: { length: 1, start: () => 0, end: () => 180 },
    pause() { this.paused = true; this.dispatchEvent(new Event('pause')); },
    removeAttribute() {},
    querySelectorAll: () => [],
    appendChild() {},
    load() {
      setTimeout(() => { this.readyState = 4; this.dispatchEvent(new Event('loadedmetadata')); }, 0);
    },
    async play() { this.paused = false; position = 0; },
  });
  Object.defineProperties(audio, {
    currentTime: { get: () => position, set: (value) => { position = value; } },
    volume: { get: () => 0, set: () => {} },
  });
  const context = vm.createContext({
    performance,
    setTimeout,
    clearTimeout,
    console,
    audio,
    document,
    CustomEvent,
    window: { DecentConfig: { ipfsGateway: 'https://gateway.example/ipfs/' } },
  });
  document.createElement = () => ({ });
  vm.runInContext(`${source}\n_audio = audio; _audioPlayer = audio; globalThis.switchTrack = _switchTo;`, context);
  await context.switchTrack({
    title: 'Signal Fire',
    artist: 'Synth Artist',
    url: 'https://audio.example/song',
    mime: 'audio/mpeg',
    nowPlaying: {
      source: 'radio',
      playId: 'play-42',
      trackId: 'track-42',
      title: 'Signal Fire',
      artist: 'Synth Artist',
      audioUrl: 'https://gateway.example/ipfs/bafy-fire',
      mediaType: 'audio/mpeg',
      ipfsCid: 'bafy-fire',
      nft: null,
      sponsor: { kind: 'djuke', wallet: '0x1111111111111111111111111111111111111111', amountUnits: '1000000', requestId: '8453:1' },
    },
  });
  assert.equal(events.length, 1);
  assert.equal(events[0].source, 'radio');
  assert.equal(events[0].playId, 'play-42');
  assert.equal(events[0].trackId, 'track-42');
  assert.equal(events[0].title, 'Signal Fire');
  assert.equal(events[0].artist, 'Synth Artist');
  assert.equal(events[0].audioUrl, 'https://gateway.example/ipfs/bafy-fire');
  assert.equal(events[0].mediaType, 'audio/mpeg');
  assert.equal(events[0].ipfsCid, 'bafy-fire');
  assert.equal(events[0].nft, null);
  assert.deepEqual(events[0].sponsor, { kind: 'djuke', wallet: '0x1111111111111111111111111111111111111111', amountUnits: '1000000', requestId: '8453:1' });
  audio.pause();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(stopped.length > 0, true);
});

test('switchTo reveals now-playing before tune-in when autoplay is blocked', async () => {
  const source = radioSyncSource();
  const events = [];
  const document = new EventTarget();
  document.addEventListener('dbusk-now-playing', (event) => events.push(event.detail));
  const audio = new EventTarget();
  let position = 0;
  Object.assign(audio, {
    duration: 180,
    paused: true,
    seeking: false,
    readyState: 1,
    seekable: { length: 1, start: () => 0, end: () => 180 },
    pause() { this.paused = true; this.dispatchEvent(new Event('pause')); },
    removeAttribute() {},
    querySelectorAll: () => [],
    appendChild() {},
    load() {
      setTimeout(() => { this.readyState = 4; this.dispatchEvent(new Event('loadedmetadata')); }, 0);
    },
    async play() { throw Object.assign(new Error('blocked'), { name: 'NotAllowedError' }); },
  });
  Object.defineProperties(audio, {
    currentTime: { get: () => position, set: (value) => { position = value; } },
    volume: { get: () => 0, set: () => {} },
  });
  document.createElement = () => ({ });
  const context = vm.createContext({
    performance,
    setTimeout,
    clearTimeout,
    console,
    audio,
    document,
    CustomEvent,
    window: { DecentConfig: { ipfsGateway: 'https://gateway.example/ipfs/' } },
  });
  vm.runInContext(`${source}\n_audio = audio; _audioPlayer = audio; globalThis.switchTrack = _switchTo;`, context);
  await context.switchTrack({
    title: 'Signal Fire',
    artist: 'Synth Artist',
    url: 'https://audio.example/song',
    mime: 'audio/mpeg',
    nowPlaying: {
      source: 'radio',
      playId: 'play-42',
      trackId: 'track-42',
      title: 'Signal Fire',
      artist: 'Synth Artist',
      audioUrl: 'https://gateway.example/ipfs/bafy-fire',
      mediaType: 'audio/mpeg',
      ipfsCid: 'bafy-fire',
      nft: null,
    },
  });
  assert.equal(events.length, 1);
  assert.equal(events[0].playId, 'play-42');
  assert.equal(events[0].title, 'Signal Fire');
  assert.equal(audio.paused, true);
});

test('site votes post only the current play and anonymous browser ID, with no wallet', async () => {
  const source = radioSyncSource();
  const context = vm.createContext({ AbortSignal, console });
  vm.runInContext(source, context);
  const result = await context.sendRadioVote({ radioUrl: 'https://worker.example/api/radio', playId: 'track:1',
    voterId: 'anonymous-browser-123', vote: 1,
    fetchImpl: async (url, options) => {
      assert.equal(url, 'https://worker.example/api/radio/vote');
      assert.equal(options.method, 'POST');
      assert.deepEqual(JSON.parse(options.body), { playId: 'track:1', voterId: 'anonymous-browser-123', vote: 1 });
      return new Response(JSON.stringify({ playId: 'track:1', vote: 1, duplicate: false }));
    },
  });
  assert.equal(result.vote, 1);
  await assert.rejects(context.sendRadioVote({ radioUrl: 'https://worker.example/api/radio',
    fetchImpl: async () => new Response(JSON.stringify({ error: 'This play has ended' }), { status: 400 }) }), /ended/);
});

test('confirmed radio votes notify the chart, but failed votes do not', async () => {
  const events = [];
  const status = { textContent: '' };
  const context = vm.createContext({ AbortSignal, console, CustomEvent,
    status,
    document: { dispatchEvent: event => events.push(event) },
    localStorage: { getItem: () => 'anonymous-browser-123', setItem() {} },
    window: { DecentConfig: { radioUrl: 'https://worker.example/api/radio' } },
  });
  vm.runInContext(radioSyncSource(), context);
  vm.runInContext(`_mode = 'radio'; _radio = { playId: 'play-1' };
    _voteStatusEl = status; status.textContent = 'Signing…';
    _anonymousListenerId = () => 'anonymous-browser-123';
    sendRadioVote = async ({playId, vote}) => ({playId, vote, wallet: '0x807061df657a7697c04045da7d16d941861caabc',
      campaigns: [{ progress: 1, required: 1 }]});
    _renderVoting = () => {};`, context);
  await vm.runInContext('_castRadioVote(1)', context);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'dbusk-radio-vote-recorded');
  assert.equal(events[0].detail.vote, 1);
  assert.equal(status.textContent, '', 'successful votes do not add wallet or campaign clutter');
  vm.runInContext(`_radio = { playId: 'play-2' }; sendRadioVote = async () => { throw new Error('offline'); };`, context);
  await vm.runInContext('_castRadioVote(-1)', context);
  assert.equal(events.length, 1);
  assert.equal(status.textContent, 'offline', 'failed votes still explain what went wrong');
});

test('footer net votes refresh from weekly totals, handle errors and distinguish advert plays', async () => {
  const counter = { textContent: '', setAttribute(name, value) { this[name] = value; } };
  let votes = 3;
  let fail = false;
  let finish;
  const context = vm.createContext({ URL, AbortSignal, console: { warn() {} }, counter,
    window: { DecentConfig: { ipfsUploadServiceUrl: 'https://worker.example' } },
    fetch: async url => {
      assert.equal(url, 'https://worker.example/api/radio/history?weeks=1&calendar=new-york');
      if (fail) throw new Error('offline');
      return { ok: true, json: async () => ({ weeks: [{ current: true, tracks: [{ trackId: 'song', votes }] }] }) };
    },
  });
  vm.runInContext(`${radioSyncSource()}\n_voteNetEl = counter; _mode = 'radio'; _radioReachable = true;
    _radio = { playId: 'play-1', trackId: 'song' };`, context);
  await vm.runInContext('_refreshVoteNet()', context);
  assert.equal(counter.textContent, '+3');
  assert.match(counter['aria-label'], /3 net votes this week/);
  votes = -2;
  await vm.runInContext('_refreshVoteNet()', context);
  assert.equal(counter.textContent, '-2');
  votes = 0;
  await vm.runInContext('_refreshVoteNet()', context);
  assert.equal(counter.textContent, '0');
  fail = true;
  await vm.runInContext('_refreshVoteNet()', context);
  assert.equal(counter.textContent, '—', 'failed refresh does not present stale totals as live');
  context.fetch = () => new Promise(resolve => { finish = resolve; });
  const pending = vm.runInContext('_refreshVoteNet()', context);
  vm.runInContext("_radio = { playId: 'ad-1', isDevert: true, adVotes: { up: 4, down: 1, net: 3 } };", context);
  await vm.runInContext('_refreshVoteNet()', context);
  finish({ ok: true, json: async () => ({ weeks: [{ current: true, tracks: [{ trackId: 'song', votes: 99 }] }] }) });
  await pending;
  assert.equal(counter.textContent, '+3', 'late song response cannot overwrite advert votes');
  assert.match(counter['aria-label'], /this advert play/);
  vm.runInContext("_radio = { playId: 'ad-2', isDevert: true, adVotes: { up: 0, down: 0, net: 0, campaign: { campaignId: '7', up: 6, down: 1, net: 5, plays: 3 } } };", context);
  await vm.runInContext('_refreshVoteNet()', context);
  assert.equal(counter.textContent, '+5', 'advert shows its running tally rather than resetting each play');
  assert.match(counter['aria-label'], /across all plays of this advert/);
  vm.runInContext("_mode = 'archive'; _renderVoting();", context);
  assert.equal(counter.textContent, '—');
});

test('vote counter animates real changes only, with notes up, a hole down and reduced motion support', () => {
  const animations = [];
  const particles = [];
  let reduced = false;
  const number = { textContent: '', animate: (...args) => animations.push(args) };
  const effects = { ownerDocument: { createElement: () => ({ style: { setProperty() {} } }) },
    replaceChildren() { particles.length = 0; }, appendChild: node => particles.push(node) };
  const counter = { dataset: {}, querySelector: selector => selector === '[data-vote-number]' ? number : effects };
  const context = vm.createContext({ counter, window: { matchMedia: () => ({ matches: reduced }) } });
  vm.runInContext(`${radioSyncSource()}\n_voteNetEl = counter; _renderVoteNetValue(2, 'play-1');`, context);
  assert.equal(number.textContent, '+2');
  assert.equal(animations.length, 0, 'initial total does not pretend to be a vote');
  vm.runInContext("_renderVoteNetValue(3, 'play-1')", context);
  assert.equal(counter.dataset.trend, 'up');
  assert.equal(particles.length, 4);
  assert.equal(animations.length, 1);
  vm.runInContext("_renderVoteNetValue(3, 'play-1')", context);
  assert.equal(animations.length, 1, 'unchanged polls do not replay the celebration');
  vm.runInContext("_renderVoteNetValue(1, 'play-1')", context);
  assert.equal(counter.dataset.trend, 'down');
  assert.equal(particles.length, 1);
  assert.equal(particles[0].textContent, '🕳️');
  assert.equal(animations.length, 2);
  vm.runInContext("_renderVoteNetValue(20, 'play-2')", context);
  assert.equal(animations.length, 2, 'track changes are not vote gains');
  reduced = true;
  vm.runInContext("_renderVoteNetValue(21, 'play-2')", context);
  assert.equal(number.textContent, '+21');
  assert.equal(animations.length, 2);
  assert.equal(particles.length, 0);
});

test('confirmed footer votes refresh the server total rather than guessing a local increment', async () => {
  const context = vm.createContext({ AbortSignal, console, CustomEvent,
    document: { dispatchEvent() {} }, localStorage: { setItem() {} } });
  vm.runInContext(`${radioSyncSource()}\n_mode = 'radio'; _radio = { playId: 'song-play' };
    _anonymousListenerId = () => 'listener'; _radioUrl = () => 'https://worker.example/api/radio';
    sendRadioVote = async ({playId, vote}) => ({playId, vote});
    globalThis.refreshes = 0; _refreshVoteNet = async () => { refreshes++; };`, context);
  await vm.runInContext('_castRadioVote(-1)', context);
  assert.equal(context.refreshes, 1);
});

test('DeVert main-radio ads allow live-program votes while non-radio previews remain disabled', () => {
  const source = radioSyncSource();
  const button = { dataset: { radioVote: '1' }, disabled: false, setAttribute() {} };
  const context = vm.createContext({ performance, setTimeout, clearTimeout, console, button });
  vm.runInContext(`${source}\n_voteButtons = [button]; _mode = 'radio'; _radioReachable = true;\n` +
    `_radio = { playId: 'devert:1:play', ipfsCid: 'bafy-ad', isDevert: true }; _renderVoting();`,
    context);
  assert.equal(button.disabled, false);
  vm.runInContext("_devertListenMode = 'ads-only'; _renderVoting();", context);
  assert.equal(button.disabled, true);
});

test('MP4 playback uses one video stream and returns cleanly to audio with radio preferences intact', async () => {
  const source = radioSyncSource();
  const makePlayer = () => {
    const player = new EventTarget();
    Object.assign(player, { volume: 0, muted: false, duration: 180, currentTime: 0, paused: true,
      readyState: 4, seeking: false, seekable: { length: 1, start: () => 0, end: () => 180 },
      pause() { this.paused = true; }, removeAttribute() {}, querySelectorAll: () => [], appendChild() {},
      load() { setTimeout(() => this.dispatchEvent(new Event('loadedmetadata')), 0); },
      async play() { this.paused = false; } });
    return player;
  };
  const audio = makePlayer();
  const video = makePlayer();
  const stage = { hidden: true };
  const context = vm.createContext({ performance, setTimeout, clearTimeout, console, audio, video, stage,
    document: { createElement: () => ({}) } });
  vm.runInContext(`${source}\n_audio = audio; _audioPlayer = audio; _videoPlayer = video; _videoStage = stage;
    _radioMuted = true; _radioVolume = 0.4; globalThis.switchTrack = _switchTo;`, context);
  await context.switchTrack({ title: 'Video', artist: 'Artist', url: 'https://media.example/movie', mime: 'video/mp4', offset: () => 25 });
  assert.equal(audio.paused, true);
  assert.equal(video.paused, false);
  assert.equal(video.currentTime, 25);
  assert.equal(video.muted, true);
  assert.equal(video.volume, 0.4);
  assert.equal(stage.hidden, false);
  await context.switchTrack({ title: 'Audio', artist: 'Artist', url: 'https://media.example/song.mp3' });
  assert.equal(video.paused, true);
  assert.equal(audio.paused, false);
  assert.equal(audio.muted, true);
  assert.equal(audio.volume, 0.4);
  assert.equal(stage.hidden, true);
});

test('radio sync promotes a video stream when the state preserves an IPFS video source', async () => {
  const source = radioSyncSource();
  const started = [];
  const audio = { paused: true, volume: 0, muted: false };
  const context = vm.createContext({
    performance,
    setTimeout,
    clearTimeout,
    console,
    audio,
    started,
    window: { DecentConfig: { ipfsGateway: 'https://gateway.example/ipfs/' } },
  });
  vm.runInContext(`${source}\n_audio = audio; _audioPlayer = audio; _radio = {
    playId: 'play-video',
    title: 'Video Ad',
    uploader: 'Advertiser',
    ipfsCid: 'bafy-video',
    videoUrl: 'ipfs://bafy-video',
    mediaType: '',
    filename: '',
    receivedAt: performance.now(),
    positionMs: 0,
  }; _switchTo = options => started.push(options); _syncRadio();`, context);
  assert.equal(started.length, 1);
  assert.equal(started[0].mime, 'video/mp4');
  assert.equal(started[0].nowPlaying.videoUrl, 'ipfs://bafy-video');
});

test('radio sync prefers the visible video player when a main-radio ad exposes video metadata over an audio filename', async () => {
  const source = radioSyncSource();
  const started = [];
  const audio = { paused: true, volume: 0, muted: false };
  const context = vm.createContext({
    performance,
    setTimeout,
    clearTimeout,
    console,
    audio,
    started,
    window: { DecentConfig: { ipfsGateway: 'https://gateway.example/ipfs/' } },
  });
  vm.runInContext(`${source}\n_audio = audio; _audioPlayer = audio; _videoPlayer = { paused: true, volume: 0, muted: false, duration: 180,
    currentTime: 0, seekable: { length: 1, start: () => 0, end: () => 180 }, readyState: 4, seeking: false, play() { this.paused = false; },
    pause() { this.paused = true; }, removeAttribute() {}, querySelectorAll: () => [], appendChild() {}, load() {} };
    _videoStage = { hidden: true }; _radio = {
      playId: 'play-video',
      title: 'Video Ad',
      uploader: 'Advertiser',
      ipfsCid: 'bafy-video',
      videoUrl: 'ipfs://bafy-video',
      mediaType: '',
      filename: 'ad.mp3',
      receivedAt: performance.now(),
      positionMs: 0,
    }; _switchTo = options => started.push(options); _syncRadio();`, context);
  assert.equal(started.length, 1);
  assert.equal(started[0].mime, 'video/mp4');
  assert.equal(started[0].nowPlaying.videoUrl, 'ipfs://bafy-video');
});

test('radio volume survives fades and mute does not affect archive playback', async () => {
  const source = radioSyncSource();
  const audio = { volume: 0, muted: false };
  const saved = new Map();
  const context = vm.createContext({ performance, setTimeout, console, audio,
    localStorage: { setItem: (key, value) => saved.set(key, value) } });
  vm.runInContext(`${source}\n_audio = audio; _setRadioVolume(0.3); globalThis.fade = () => _fadeIn(0, 1);`, context);
  await context.fade();
  assert.equal(audio.volume, 0.3);
  vm.runInContext('_radioMuted = true; _saveAudioPreferences();', context);
  await context.fade();
  assert.equal(audio.muted, true);
  assert.equal(audio.volume, 0.3);
  assert.deepEqual(JSON.parse(saved.get('decentbusking:radio-audio:v1')),
    { volume: 0.3, muted: true });
  vm.runInContext("_mode = 'archive';", context);
  await context.fade();
  assert.equal(audio.muted, false);
  assert.equal(audio.volume, 1);
  vm.runInContext("_mode = 'radio';", context);
  await context.fade();
  assert.equal(audio.muted, true);
  assert.equal(audio.volume, 0.3);
  vm.runInContext('_setRadioVolume(0.65);', context);
  assert.equal(audio.muted, false);
  assert.equal(audio.volume, 0.65);
});

test('DVert audio toggle fades out main radio and can return without hijacking archive playback', async () => {
  const source = radioSyncSource();
  const audio = { paused: false, pause() { this.paused = true; } };
  const context = vm.createContext({ performance, setTimeout, clearTimeout, console, audio });
  vm.runInContext(`${source}\n_audio = audio; _mode = 'radio'; globalThis.setListenMode = setDevertListenMode;\n` +
    `globalThis.canSwitchListenMode = canSetDevertListenMode;`, context);
  assert.equal(context.canSwitchListenMode(), true);
  assert.equal(context.setListenMode('ads-only'), true);
  assert.equal(audio.paused, false);
  assert.equal(vm.runInContext('_devertListenMode', context), 'ads-only');
  await new Promise(resolve => setTimeout(resolve, 650));
  assert.equal(audio.paused, true);
  vm.runInContext("_mode = 'archive';", context);
  assert.equal(context.setListenMode('ads-only'), false);
  assert.equal(context.setListenMode('radio'), true);
  assert.equal(vm.runInContext('_devertListenMode', context), 'radio');
});

test('legacy sponsored-ad mute preference does not skip a main-radio ad', () => {
  const source = radioSyncSource();
  const context = vm.createContext({ performance, setTimeout, clearTimeout, console,
    window: { DecentConfig: { ipfsGateway: 'https://gateway.example/ipfs/' } } });
  vm.runInContext(`${source}\n_radio = { playId: 'ad-play', title: 'Campaign', uploader: 'Advertiser',
    ipfsCid: 'bafy-ad', isDevert: true, receivedAt: performance.now(), positionMs: 0 };\n` +
    `globalThis.started = []; _switchTo = options => started.push(options); _syncRadio();`, context);
  assert.equal(vm.runInContext('started.length', context), 1);
  assert.equal(vm.runInContext('started[0].title', context), 'Campaign');
  assert.equal(vm.runInContext("typeof _devertAdsMuted", context), 'undefined');
});

test('recorded browser votes survive reload and reset only for another radio play', () => {
  const source = radioSyncSource();
  const buttons = [1, -1].map((vote) => ({ dataset: { radioVote: String(vote) }, attributes: {},
    setAttribute(name, value) { this.attributes[name] = value; } }));
  const context = vm.createContext({ buttons, window: { DecentConfig: { ipfsUploadServiceUrl: 'https://worker.example' } },
    localStorage: { getItem: () => JSON.stringify([['play-1', 1]]) } });
  vm.runInContext(`${source}\n_voteButtons = buttons; _radio = { playId: 'play-1', ipfsCid: 'audio' }; _restoreVotes(); _renderVoting();`, context);
  assert.ok(buttons.every((button) => button.disabled));
  assert.equal(buttons[0].attributes['aria-pressed'], 'true');
  vm.runInContext("_radio.playId = 'play-2'; _renderVoting();", context);
  assert.ok(buttons.every((button) => !button.disabled));
  vm.runInContext("_mode = 'archive'; _renderVoting();", context);
  assert.ok(buttons.every((button) => button.disabled));
});
function preloadHarness({ bytes = 4, contentLength = null, extra = {} } = {}) {
  const source = radioSyncSource();
  const fetches = [];
  const revoked = [];
  let created = 0;
  const fetchImpl = async (url, { signal } = {}) => {
    fetches.push({ url, signal });
    const data = new Uint8Array(bytes);
    let sent = false;
    return {
      ok: true,
      status: 200,
      headers: { get: name => (name === 'content-length' ? String(contentLength ?? bytes) : 'audio/mp4') },
      body: { getReader: () => ({
        read: async () => {
          if (signal?.aborted) throw new Error('aborted');
          if (sent) return { done: true };
          sent = true;
          return { done: false, value: data };
        },
        cancel: async () => {},
      }) },
    };
  };
  const context = vm.createContext({
    performance, setTimeout, clearTimeout, console: { ...console, info() {}, warn() {} }, Blob, AbortController,
    fetch: fetchImpl,
    URL: { createObjectURL: () => `blob:preload-${++created}`, revokeObjectURL: url => revoked.push(url) },
    window: { DecentConfig: { ipfsGateway: 'https://gateway.example/ipfs/' } },
    ...extra,
  });
  vm.runInContext(source, context);
  return { context, fetches, revoked };
}

test('radio starts the next song from 0:00 after the previous song played to its end', () => {
  const source = radioSyncSource();
  const context = vm.createContext({ performance, setTimeout, clearTimeout, console,
    window: { DecentConfig: { ipfsGateway: 'https://gateway.example/ipfs/' } } });
  vm.runInContext(`${source}\n_audio = { paused: true }; _mode = 'radio'; _loadedPlayId = 'song-1';
    globalThis.started = []; _switchTo = options => started.push(options); _poll = () => {};
    _onEnded();
    globalThis.fastPoll = _handoffActive();
    _radio = { playId: 'song-2', title: 'Next', uploader: 'Artist', ipfsCid: 'bafy-2', receivedAt: performance.now(), positionMs: 3_000 };
    _syncRadio();`, context);
  assert.equal(vm.runInContext('fastPoll', context), true, 'polls quickly while waiting for the next song');
  assert.equal(vm.runInContext('started.length', context), 1);
  assert.equal(vm.runInContext('started[0].offset()', context), 0);
  assert.equal(vm.runInContext('started[0].preloadCid', context), 'bafy-2');
  assert.equal(vm.runInContext('_radioHandoff', context), null);
});

test('radio handoff survives the JukeLoop changeover gap and still starts the next song from 0:00', () => {
  const source = radioSyncSource();
  const context = vm.createContext({ performance, setTimeout, clearTimeout, console,
    window: { DecentConfig: { ipfsGateway: 'https://gateway.example/ipfs/' } } });
  vm.runInContext(`${source}\n_audio = { paused: true }; _mode = 'radio'; _loadedPlayId = 'song-1';
    _upNext = { title: 'Next Song', ipfsCid: 'bafy-2' };
    globalThis.started = []; _switchTo = options => started.push(options); _poll = () => {};
    _onEnded(); _radio = null; _syncRadio();
    _radio = { playId: 'song-2', title: 'Next', ipfsCid: 'bafy-2', receivedAt: performance.now(), positionMs: 1_200 };
    _syncRadio();`, context);
  assert.equal(vm.runInContext('started[0].offset()', context), 0);
});

test('radio handoff outlasts a long paid-playlist selection gap so the next song still starts at 0:00', () => {
  const source = radioSyncSource();
  let now = 1_000;
  const context = vm.createContext({ performance: { now: () => now }, setTimeout, clearTimeout, console,
    window: { DecentConfig: { ipfsGateway: 'https://gateway.example/ipfs/' } } });
  vm.runInContext(`${source}\n_audio = { paused: true }; _mode = 'radio'; _loadedPlayId = 'song-1';
    globalThis.started = []; _switchTo = options => started.push(options); _poll = () => {};
    _onEnded(); _radio = null;`, context);
  now += 79_000;
  assert.equal(vm.runInContext('_handoffActive()', context), true, 'keeps fast polling while the server is still between songs');
  vm.runInContext(`_radio = { playId: 'song-2', title: 'Next', ipfsCid: 'bafy-2', receivedAt: performance.now(), positionMs: 900 };
    _syncRadio();`, context);
  assert.equal(vm.runInContext('started[0].offset()', context), 0);
  vm.runInContext(`_loadedPlayId = 'song-2'; _onEnded(); _radio = { playId: 'song-3', receivedAt: performance.now(), positionMs: 0 };`, context);
  now += 31_000;
  assert.equal(vm.runInContext('_handoffActive()', context), false, 'a started next song still uses the short window');
});

test('radio still syncs to the live position when a continuous listener has fallen far behind', () => {
  const source = radioSyncSource();
  const context = vm.createContext({ performance, setTimeout, clearTimeout, console,
    window: { DecentConfig: { ipfsGateway: 'https://gateway.example/ipfs/' } } });
  vm.runInContext(`${source}\n_audio = { paused: true }; _mode = 'radio'; _loadedPlayId = 'song-1';
    globalThis.started = []; _switchTo = options => started.push(options); _poll = () => {};
    _onEnded();
    _radio = { playId: 'song-2', title: 'Next', ipfsCid: 'bafy-2', receivedAt: performance.now(), positionMs: 60_000 };
    _syncRadio();`, context);
  assert.equal(Math.round(vm.runInContext('started[0].offset()', context)), 60);
});

test('radio preloads the published next item once and hands the in-memory copy to the player', async () => {
  const { context, fetches } = preloadHarness();
  vm.runInContext(`_mode = 'radio'; _upNext = { trackId: 'next', title: 'Next', ipfsCid: 'bafy-next', filename: 'next.m4a' };
    _maybePreload(); _maybePreload();`, context);
  assert.equal(fetches.length, 1, 'one bounded download per upcoming item');
  assert.equal(fetches[0].url, 'https://gateway.example/ipfs/bafy-next');
  await vm.runInContext('_preload.done', context);
  assert.equal(vm.runInContext('_preload.status', context), 'ready');

  assert.equal(await vm.runInContext(`_takePreload('bafy-other')`, context), null);
  const entry = await vm.runInContext(`_takePreload('bafy-next')`, context);
  assert.equal(entry.blobUrl, 'blob:preload-1');
  assert.equal(vm.runInContext('_preload', context), null);
});

test('radio switchTo plays a ready preload from memory and releases the previous blob', async () => {
  const { context, revoked } = preloadHarness();
  const player = new EventTarget();
  const sources = [];
  Object.assign(player, { volume: 0, muted: false, duration: 180, currentTime: 0, paused: true, readyState: 4, seeking: false,
    seekable: { length: 1, start: () => 0, end: () => 180 }, pause() { this.paused = true; }, removeAttribute() {},
    querySelectorAll: () => [], appendChild() {},
    load() { sources.push(this.src); setTimeout(() => this.dispatchEvent(new Event('loadedmetadata')), 0); }, async play() { this.paused = false; } });
  context.player = player;
  context.document = { createElement: () => ({}) };
  vm.runInContext(`_audio = player; _audioPlayer = player; _mode = 'radio'; _activeBlobUrl = 'blob:old-song';
    _upNext = { trackId: 'next', title: 'Next', ipfsCid: 'bafy-next', filename: 'next.m4a' }; _maybePreload();`, context);
  await vm.runInContext('_preload.done', context);
  await vm.runInContext(`_switchTo({ title: 'Next', artist: 'Artist', url: 'https://gateway.example/ipfs/bafy-next', mime: 'audio/mp4', preloadCid: 'bafy-next' })`, context);
  assert.deepEqual(sources, ['blob:preload-1']);
  assert.deepEqual(revoked, ['blob:old-song']);
  assert.equal(player.paused, false);
  const diagnostics = vm.runInContext('getRadioTransitionDiagnostics()', context);
  assert.equal(diagnostics.transitions.at(-1).media, 'preload');
  assert.equal(diagnostics.transitions.at(-1).startedAtS, 0);
});

test('radio drops a stale preload when the next item changes and skips files over the preload limit', async () => {
  const { context, fetches, revoked } = preloadHarness();
  vm.runInContext(`_mode = 'radio'; _upNext = { title: 'First pick', ipfsCid: 'bafy-a' }; _maybePreload();`, context);
  await vm.runInContext('_preload.done', context);
  vm.runInContext(`_upNext = { title: 'Replacement', ipfsCid: 'bafy-b' }; _maybePreload();`, context);
  assert.deepEqual(revoked, ['blob:preload-1']);
  assert.equal(fetches.length, 2);
  assert.equal(fetches[0].signal.aborted, true);

  const big = preloadHarness({ contentLength: 200 * 1024 * 1024 });
  vm.runInContext(`_mode = 'radio'; _upNext = { title: 'Huge video', ipfsCid: 'bafy-huge' }; _maybePreload();`, big.context);
  await vm.runInContext('_preload.done', big.context);
  assert.equal(vm.runInContext('_preload.status', big.context), 'failed');
  assert.equal(await vm.runInContext(`_takePreload('bafy-huge')`, big.context), null, 'oversized media streams normally');
});

test('radio does not preload for blocked, ads-only, archive or data-saver listeners', () => {
  for (const setup of [`_blocked = true`, `_devertListenMode = 'ads-only'`, `_mode = 'archive'`, `navigator.connection.saveData = true`]) {
    const { context, fetches } = preloadHarness({ extra: { navigator: { connection: {} } } });
    vm.runInContext(`_mode = 'radio'; ${setup}; _upNext = { title: 'Next', ipfsCid: 'bafy-next' }; _maybePreload();`, context);
    assert.equal(fetches.length, 0, setup);
  }
});

test('radio keeps the live item preloaded while this browser is still finishing the previous song', async () => {
  const { context, fetches, revoked } = preloadHarness();
  vm.runInContext(`_mode = 'radio'; _loadedPlayId = 'play-a';
    _radio = { playId: 'play-a', ipfsCid: 'bafy-a' }; _upNext = { title: 'B', ipfsCid: 'bafy-b' }; _maybePreload();`, context);
  await vm.runInContext('_preload.done', context);
  vm.runInContext(`_radio = { playId: 'play-b', title: 'B', ipfsCid: 'bafy-b' }; _upNext = { title: 'C', ipfsCid: 'bafy-c' }; _maybePreload();`, context);
  assert.equal(vm.runInContext('_preload.cid', context), 'bafy-b', 'B stays ready until this browser starts it');
  assert.deepEqual(revoked, []);
  assert.equal(fetches.length, 1);

  const entry = await vm.runInContext(`_takePreload('bafy-b')`, context);
  assert.equal(entry.blobUrl, 'blob:preload-1');
  vm.runInContext(`_loadedPlayId = 'play-b'; _maybePreload();`, context);
  assert.equal(vm.runInContext('_preload.cid', context), 'bafy-c');
});

test('broadcast listeners preload the next video ahead of their delay and play it from memory', async () => {
  const { context, fetches, revoked } = preloadHarness();
  context.audibleBroadcast = { at: 100_000, program: { playId: 'song-1', at: 40_000 } };
  vm.runInContext(`_mode = 'radio'; _publicBroadcastActive = true;
    _radioState = { publicBroadcast: { programHistory: [
      { playId: 'song-1', at: 40_000, live: false, ipfsCid: 'bafysongaaaaaaaaaaaaaaaaaaaa' },
      { playId: 'song-2', at: 110_000, live: false, ipfsCid: 'bafysongbbbbbbbbbbbbbbbbbbbb' },
      { playId: 'ad-1', at: 125_000, live: false, mediaType: 'video/mp4', ipfsCid: 'bafyadvertaaaaaaaaaaaaaaaaaa' },
    ] } };
    _upNext = { title: 'Later video', mediaType: 'video/mp4', ipfsCid: 'bafylatervideoaaaaaaaaaaaaaa' };
    _maybePreload();`, context);
  assert.equal(fetches.length, 1, 'audio arrives by HLS; only the upcoming video is fetched');
  assert.match(fetches[0].url, /bafyadvertaaaaaaaaaaaaaaaaaa$/);
  assert.equal(vm.runInContext(`_publicVideoUrl('bafyadvertaaaaaaaaaaaaaaaaaa')`, context), null,
    'the video waits briefly for its nearly finished download');
  await vm.runInContext('_preload.done', context);
  assert.equal(vm.runInContext(`_publicVideoUrl('bafyadvertaaaaaaaaaaaaaaaaaa')`, context), 'blob:preload-1');
  assert.equal(vm.runInContext('_preload', context), null, 'the video element now owns the blob');

  context.audibleBroadcast = { at: 130_000, program: { playId: 'ad-1', at: 125_000 } };
  vm.runInContext('_maybePreload()', context);
  assert.match(fetches[1].url, /bafylatervideoaaaaaaaaaaaaaa$/, 'then the published next video');
  vm.runInContext('_publicVideoWait = { cid: _preload.cid, since: performance.now() - 3_001 }', context);
  assert.match(vm.runInContext(`_publicVideoUrl('bafylatervideoaaaaaaaaaaaaaa')`, context), /^https:\/\/gateway\.example\/ipfs\/bafylatervideo/,
    'a download that is still not ready after the short wait gives way to streaming');
  assert.equal(fetches[1].signal.aborted, true);
  assert.deepEqual(revoked, [], 'the blob handed to the video is released by the video, not the preloader');
});

test('radio cancels an in-flight preload when the listener stops being eligible', () => {
  for (const change of [`_blocked = true`, `setDevertListenMode('ads-only')`, `navigator.connection.saveData = true; _maybePreload()`]) {
    const { context, fetches } = preloadHarness({ extra: { navigator: { connection: {} } } });
    vm.runInContext(`_mode = 'radio'; _upNext = { title: 'Next', ipfsCid: 'bafy-next' }; _maybePreload();
      _setLabel = () => {}; _fadeMainRadioOut = () => {}; _setTrack = () => {}; _setActivity = () => {}; _renderVoting = () => {};
      ${change}; _maybePreload();`, context);
    assert.equal(fetches[0].signal.aborted, true, change);
    assert.equal(vm.runInContext('_preload', context), null, change);
  }
});

test('watch party hold silences the website radio and restores the listener mute choice afterwards', () => {
  const context = vm.createContext({ URL, console, setTimeout() { return 1; }, clearTimeout() {}, performance: { now: () => 0 } });
  vm.runInContext(radioSyncSource(), context);
  vm.runInContext(`globalThis.adVolume = null;
    _audio = { muted: false, volume: 1 }; _mode = 'radio'; _radioVolume = 0.8; _fadeLevel = 1;
    _adTransition = { setVolume(value) { globalThis.adVolume = value; } };`, context);
  const read = () => vm.runInContext('({ muted: _audio.muted, ad: globalThis.adVolume })', context);
  context.setWatchPartyHold(true);
  assert.deepEqual({ ...read() }, { muted: true, ad: 0 });
  context.setWatchPartyHold(false);
  assert.deepEqual({ ...read() }, { muted: false, ad: 0.8 });
  context.setRadioHold('curb-tv', true);
  context.setWatchPartyHold(true);
  context.setRadioHold('curb-tv', false);
  assert.equal(read().muted, true, 'the watch party still has the sound');
  context.setWatchPartyHold(false);
  assert.equal(read().muted, false);
  vm.runInContext('_radioMuted = true;', context);
  context.setWatchPartyHold(true);
  context.setWatchPartyHold(false);
  assert.equal(read().muted, true);
});
