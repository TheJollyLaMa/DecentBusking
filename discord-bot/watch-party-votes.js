// Community thumbs for watch-party videos: one vote per listener per airing, with a running all-time tally per video.
const VOTE_WINDOW_AFTER_MS = 30 * 60_000;
const VOTER_DETAIL_MS = 14 * 24 * 60 * 60_000;
const SAVE_DELAY_MS = 15_000;
const VOTER = /^[a-zA-Z0-9_-]{16,128}$/;

const badRequest = message => Object.assign(new Error(message), { statusCode: 400 });

/** Stable key for a party's video, so the tally follows the link across every airing. */
export function watchPartyVideoKeyForEvent(event) {
  if (event?.youtubeId) return `youtube:${event.youtubeId}`;
  if (event?.archiveId) return `archive:${event.archiveId}`;
  return null;
}

export function createWatchPartyVotes({ restore = async () => null, save, getEvents, now = Date.now, log = console,
  saveDelayMs = SAVE_DELAY_MS } = {}) {
  let state = { schemaVersion: 1, videos: {}, plays: {} };
  let initialized;
  let saveTimer = null;
  let saving = Promise.resolve();
  const initialize = () => initialized ||= restore().then(value => { if (value?.schemaVersion === 1) state = value; })
    .catch(error => { initialized = null; throw error; });

  // Votes arrive in bursts; checkpoint shortly after the last one instead of on every tap.
  function scheduleSave() {
    if (!save || saveTimer) return;
    saveTimer = setTimeout(() => { saveTimer = null; void flush(); }, saveDelayMs);
    saveTimer.unref?.();
  }
  function flush() {
    if (!save) return Promise.resolve();
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    prune();
    const snapshot = JSON.parse(JSON.stringify(state));
    saving = saving.then(() => save(snapshot)).catch(error => log.warn?.('[watch-party-votes] Checkpoint deferred:', error.message));
    return saving;
  }
  // Old airings keep their totals but forget who voted, so the file stays small.
  function prune() {
    for (const play of Object.values(state.plays)) {
      if (play.voters && now() - Date.parse(play.endUtc) > VOTER_DETAIL_MS) delete play.voters;
    }
  }

  const videoSummary = key => {
    const video = state.videos[key];
    return video ? { up: video.up, down: video.down, plays: video.plays } : { up: 0, down: 0, plays: 0 };
  };

  function tallyFor(event) {
    const key = watchPartyVideoKeyForEvent(event);
    const play = state.plays[event.id];
    const thisTime = play ? { up: play.up, down: play.down } : { up: 0, down: 0 };
    const allTime = videoSummary(key);
    return { eventId: event.id, videoKey: key, thisTime, allTime,
      before: { up: allTime.up - thisTime.up, down: allTime.down - thisTime.down, plays: Math.max(0, allTime.plays - (play ? 1 : 0)) } };
  }

  function openEvent(eventId) {
    const event = (getEvents() || []).find(item => item.id === eventId && item.type === 'watch_party' && item.status !== 'cancelled');
    if (!event || !watchPartyVideoKeyForEvent(event)) throw badRequest('That watch party is not on the calendar.');
    const at = now();
    if (at < Date.parse(event.startUtc) || at > Date.parse(event.endUtc) + VOTE_WINDOW_AFTER_MS) {
      throw badRequest('Voting opens when the watch party starts.');
    }
    return event;
  }

  // One play record per calendar airing; the video's play count rises once however many votes it gets.
  function airing(event, key) {
    const video = state.videos[key] ||= { title: event.videoTitle || '', up: 0, down: 0, plays: 0 };
    video.title = event.videoTitle || video.title;
    let play = state.plays[event.id];
    if (!play) {
      play = state.plays[event.id] = { videoKey: key, startUtc: event.startUtc, endUtc: event.endUtc, up: 0, down: 0, voters: {} };
      video.plays += 1;
    }
    return { video, play };
  }

  /** Count an airing even when nobody voted, so the history shows how often a video has been shown. */
  async function recordAiring(eventId) {
    await initialize();
    const event = (getEvents() || []).find(item => item.id === eventId && item.type === 'watch_party');
    const key = watchPartyVideoKeyForEvent(event);
    if (!key || state.plays[event.id]) return;
    airing(event, key);
    scheduleSave();
  }

  async function vote({ eventId, voterId, vote: value }) {
    if (typeof eventId !== 'string' || !VOTER.test(voterId || '') || ![1, -1, 0].includes(value)) throw badRequest('Invalid vote');
    await initialize();
    const event = openEvent(eventId);
    const key = watchPartyVideoKeyForEvent(event);
    const { video, play } = airing(event, key);
    play.voters ||= {};
    const previous = play.voters[voterId] || 0;
    if (previous !== value) {
      const field = v => (v === 1 ? 'up' : 'down');
      if (previous) { play[field(previous)] -= 1; video[field(previous)] -= 1; }
      if (value) { play[field(value)] += 1; video[field(value)] += 1; play.voters[voterId] = value; } else delete play.voters[voterId];
      video.lastVotedAt = new Date(now()).toISOString();
      scheduleSave();
    }
    return { ...tallyFor(event), yourVote: value };
  }

  async function tally({ eventId, videoKey, voterId }) {
    await initialize();
    if (eventId) {
      const event = (getEvents() || []).find(item => item.id === eventId);
      if (!event) throw badRequest('That watch party is not on the calendar.');
      const result = tallyFor(event);
      return { ...result, ...(VOTER.test(voterId || '') ? { yourVote: state.plays[eventId]?.voters?.[voterId] || 0 } : {}) };
    }
    if (typeof videoKey !== 'string' || !/^(youtube|archive):[\w.-]{1,120}$/.test(videoKey)) throw badRequest('Invalid video');
    return { videoKey, allTime: videoSummary(videoKey) };
  }

  /** Every video ever voted on, best-loved first, for deciding what to show again or bar. */
  async function leaderboard() {
    await initialize();
    return Object.entries(state.videos).map(([videoKey, video]) => ({ videoKey, title: video.title, up: video.up,
      down: video.down, plays: video.plays, score: video.up - video.down })).sort((a, b) => b.score - a.score || b.up - a.up);
  }

  return { vote, tally, leaderboard, recordAiring, flush };
}
