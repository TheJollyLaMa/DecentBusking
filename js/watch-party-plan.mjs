// Shared by the calendar, the worker and the website: a video watch party (YouTube or Internet Archive) that takes the radio aside.
// Order on air: the current song finishes → one commercial → the video (radio quiet) → one commercial → radio.
// Parties of 10 minutes or less skip both commercials: the video follows the song, and the radio follows the video.
import { announcementLeadMinutes } from './radio-calendar.mjs?v=20261201-cal-announce';

export const WATCH_PARTY_TYPE = 'watch_party';
export const WATCH_PARTY_MAX_VIDEO_SECONDS = 4 * 60 * 60 - 15 * 60;
export const WATCH_PARTY_SLACK_MS = 15 * 60_000;
// How long a phase waits for a commercial before moving on without one.
export const WATCH_PARTY_AD_WAIT_MS = 45_000;
export const WATCH_PARTY_AD_MIN_SECONDS = 10 * 60;
export const WATCH_PARTY_MAX_UNIT_PRICE = 0xffffffff;
export const validWatchPartyRate = units => Number.isInteger(units) && units > 0 && units <= WATCH_PARTY_MAX_UNIT_PRICE;
export const watchPartyHasAds = event => Number(event?.videoSeconds) > WATCH_PARTY_AD_MIN_SECONDS;
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

export function youtubeVideoId(input) {
  const text = String(input || '').trim();
  if (YOUTUBE_ID.test(text)) return text;
  let url;
  try { url = new URL(text); } catch { return null; }
  const host = url.hostname.replace(/^(www\.|m\.|music\.)/, '');
  let id = null;
  if (host === 'youtu.be') id = url.pathname.split('/')[1];
  else if (['youtube.com', 'youtube-nocookie.com'].includes(host)) {
    id = url.pathname === '/watch' ? url.searchParams.get('v')
      : url.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/?#]+)/)?.[1];
  }
  return YOUTUBE_ID.test(id || '') ? id : null;
}

const ARCHIVE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const ARCHIVE_FILE = /^[^/\\?#]{1,200}\.(?:mp4|m4v|webm|ogv)$/i;

/** An Internet Archive item from its details or embed page link (or `archive:<id>`). */
export function archiveItemId(input) {
  const text = String(input || '').trim();
  const prefixed = text.match(/^archive:(.+)$/)?.[1];
  if (prefixed) return ARCHIVE_ID.test(prefixed) ? prefixed : null;
  let url;
  try { url = new URL(text); } catch { return null; }
  if (url.hostname.replace(/^www\./, '') !== 'archive.org') return null;
  const id = decodeURIComponent(url.pathname.match(/^\/(?:details|embed)\/([^/?#]+)/)?.[1] || '');
  return ARCHIVE_ID.test(id) ? id : null;
}

export const archiveVideoFile = input => (ARCHIVE_FILE.test(String(input || '')) ? String(input) : null);

/** Any supported link or event-shaped object, as `{ source, id }`. */
export function watchPartyVideo(input) {
  if (input && typeof input === 'object') {
    if (input.archiveId) {
      const id = archiveItemId(`archive:${input.archiveId}`);
      return id ? { source: 'archive', id } : null;
    }
    input = input.youtubeId;
  }
  const youtube = youtubeVideoId(input);
  if (youtube) return { source: 'youtube', id: youtube };
  const archive = archiveItemId(input);
  return archive ? { source: 'archive', id: archive } : null;
}

/** The stable key a video's votes and on-chain booking hash follow. */
export const watchPartyVideoKey = video => {
  const parsed = typeof video === 'string' ? watchPartyVideo(video) : watchPartyVideo(video?.source
    ? { [video.source === 'archive' ? 'archiveId' : 'youtubeId']: video.id } : video);
  return parsed ? `${parsed.source}:${parsed.id}` : null;
};

/** Event fields for a video: `youtubeId`, or `archiveId` plus the file that plays. */
export function watchPartyVideoFields(event) {
  const video = watchPartyVideo(event);
  if (video?.source === 'youtube') return { youtubeId: video.id };
  const archiveFile = archiveVideoFile(event?.archiveFile);
  return video && archiveFile ? { archiveId: video.id, archiveFile } : null;
}

export function watchPartyEndUtc(startUtc, videoSeconds) {
  return new Date(Date.parse(startUtc) + Number(videoSeconds) * 1000 + WATCH_PARTY_SLACK_MS).toISOString();
}

export function normalizeWatchPartyFields(event) {
  const video = watchPartyVideoFields(event);
  const videoSeconds = Number(event.videoSeconds);
  const videoTitle = String(event.videoTitle || '').trim();
  if (!video || !Number.isInteger(videoSeconds) || videoSeconds < 1 || videoSeconds > WATCH_PARTY_MAX_VIDEO_SECONDS ||
    !videoTitle || videoTitle.length > 200) throw new Error('Invalid watch party video');
  let watchPartyPayment;
  if (event.watchPartyPayment !== undefined) {
    const payment = event.watchPartyPayment;
    if (!payment || !/^0x[0-9a-f]{64}$/i.test(payment.bookingId || '') ||
        !/^0x[0-9a-f]{64}$/i.test(payment.bookingTx || '') ||
        !/^0x[0-9a-f]{40}$/i.test(payment.payer || '') ||
        !/^0x[0-9a-f]{40}$/i.test(payment.escrowAddress || '') ||
        ![1, 2].includes(payment.pricingVersion) ||
        (payment.pricingVersion === 2 && !validWatchPartyRate(payment.unitPrice)) ||
        !Number.isInteger(payment.billableSeconds) ||
        payment.billableSeconds < videoSeconds || payment.billableSeconds > WATCH_PARTY_MAX_VIDEO_SECONDS ||
        !/^[1-9][0-9]*$/.test(payment.amountUnits || '')) throw new Error('Invalid watch party payment metadata');
    const { bookingId, bookingTx, payer, escrowAddress, pricingVersion, unitPrice, billableSeconds, amountUnits } = payment;
    watchPartyPayment = { bookingId, bookingTx, payer, escrowAddress, pricingVersion,
      ...(pricingVersion === 2 ? { unitPrice } : {}), billableSeconds, amountUnits };
  }
  return { ...video, videoTitle, videoSeconds, ...(watchPartyPayment ? { watchPartyPayment } : {}) };
}

const live = event => event?.type === WATCH_PARTY_TYPE && event.status !== 'cancelled';

export function activeWatchPartyEvent(events, now = Date.now()) {
  return (Array.isArray(events) ? events : []).filter(live)
    .filter(event => Date.parse(event.startUtc) <= now && now < Date.parse(event.endUtc))
    .sort((a, b) => Date.parse(a.startUtc) - Date.parse(b.startUtc))[0] || null;
}

/**
 * A finished party gives back the rest of its slack, so the next party can be booked (and start) right away.
 * Returns the updated calendar, or null when there is nothing to release.
 */
export function releaseWatchPartyWindow(events, eventId, now = Date.now()) {
  const list = Array.isArray(events) ? events : [];
  const event = list.find(item => item.id === eventId);
  if (!live(event)) return null;
  const end = Math.max(Date.parse(event.startUtc) + 1000, Math.ceil(now / 1000) * 1000);
  if (end >= Date.parse(event.endUtc)) return null;
  return list.map(item => item.id === eventId ? { ...item, endUtc: new Date(end).toISOString() } : item);
}

// The website's "coming up" card follows the Discord reminder: only announced parties, from the same lead time.
export function upcomingWatchParty(events, now = Date.now()) {
  const event = (Array.isArray(events) ? events : []).filter(live)
    .filter(item => announcementLeadMinutes(item) !== null && Date.parse(item.startUtc) > now &&
      now >= Date.parse(item.startUtc) - announcementLeadMinutes(item) * 60_000)
    .sort((a, b) => Date.parse(a.startUtc) - Date.parse(b.startUtc))[0];
  return event ? { eventId: event.id, title: event.title, videoTitle: event.videoTitle, ...watchPartyVideoFields(event),
    videoSeconds: event.videoSeconds, startUtc: event.startUtc } : null;
}

export function watchPartyPublicState(state) {
  if (!state || !['lead-in', 'video', 'outro'].includes(state.phase)) return null;
  const { event } = state;
  return { eventId: event.id, title: event.title, videoTitle: event.videoTitle, ...watchPartyVideoFields(event),
    videoSeconds: event.videoSeconds, phase: state.phase, videoStartedAt: state.videoStartedAt || null };
}

// Song shows yield to a party; live performances and the Top 10 hours keep the air.
export function applyWatchPartyShow(show, state) {
  const party = watchPartyPublicState(state);
  if (!party || !['normal_rotation', 'playlist_show'].includes(show.type)) return show;
  const id = `watch-party:${party.eventId}`;
  if (party.phase === 'video') return { id, type: WATCH_PARTY_TYPE, label: `📺 Watch party · ${party.videoTitle}`, watchParty: party };
  return { id: `${id}:${party.phase}`, type: 'live_audio_ads',
    label: party.phase === 'outro' ? 'Watch party outro commercial'
      : watchPartyHasAds(state.event) ? 'Watch party lead-in commercial' : 'Watch party after this song', watchParty: party };
}

/**
 * Advance the server's party state from the calendar `events`. `playing` is true while a song or
 * commercial is audible; `adEnded` is true on the tick where a commercial just finished, `trackEnded` on the tick any track did.
 */
export function advanceWatchParty(state, { events, baseShowType, now = Date.now(), playing = false, adEnded = false, trackEnded = false }) {
  if (state) {
    const current = (Array.isArray(events) ? events : []).find(item => item.id === state.event.id);
    // A party removed or cancelled in the calendar stops at once; one whose window passed finishes its sequence.
    if (!live(current)) return advanceWatchParty(null, { events, baseShowType, now, playing });
    if (state.phase === 'done') return now < Date.parse(current.endUtc) ? state : null;
  } else {
    const event = activeWatchPartyEvent(events, now);
    if (!event || !['normal_rotation', 'playlist_show'].includes(baseShowType)) return null;
    state = { event, phase: 'lead-in', since: now, idleSince: playing ? null : now };
    if (watchPartyHasAds(event)) return state;
  }
  const ads = watchPartyHasAds(state.event);
  const idleSince = playing ? null : state.idleSince ?? now;
  if (state.phase === 'lead-in') {
    const ready = ads ? adEnded || (!playing && now - idleSince >= WATCH_PARTY_AD_WAIT_MS) : trackEnded || !playing;
    if (ready) {
      return { ...state, phase: 'video', since: now, videoStartedAt: now, idleSince: null };
    }
    return { ...state, idleSince };
  }
  if (state.phase === 'video') {
    return now >= state.videoStartedAt + state.event.videoSeconds * 1000
      ? ads ? { ...state, phase: 'outro', since: now, idleSince: now } : { ...state, phase: 'done', since: now } : state;
  }
  if (adEnded || (!playing && now - idleSince >= WATCH_PARTY_AD_WAIT_MS)) return { ...state, phase: 'done', since: now };
  return { ...state, idleSince };
}

/** The small record the worker checkpoints at each phase change, so a restart or deploy resumes the party. */
export function watchPartyRecord(state, now = Date.now()) {
  if (!state) return { schemaVersion: 1, eventId: null, savedAt: new Date(now).toISOString() };
  return { schemaVersion: 1, eventId: state.event.id, phase: state.phase,
    ...(Number.isFinite(state.videoStartedAt) ? { videoStartedAt: state.videoStartedAt } : {}), savedAt: new Date(now).toISOString() };
}

/** Rebuilds the party after a worker restart. The video keeps its original start so viewers are not rewound. */
export function restoreWatchParty(record, { events, now = Date.now() } = {}) {
  if (record?.schemaVersion !== 1 || !record.eventId) return null;
  const event = (Array.isArray(events) ? events : []).find(item => item.id === record.eventId);
  if (!live(event) || now >= Date.parse(event.endUtc)) return null;
  if (record.phase === 'lead-in') return { event, phase: 'lead-in', since: now, idleSince: now };
  if (record.phase === 'video' && Number.isFinite(record.videoStartedAt)) {
    return now < record.videoStartedAt + event.videoSeconds * 1000
      ? { event, phase: 'video', since: now, videoStartedAt: record.videoStartedAt, idleSince: null }
      : watchPartyHasAds(event) ? { event, phase: 'outro', since: now, idleSince: now, videoStartedAt: record.videoStartedAt }
        : { event, phase: 'done', since: now };
  }
  // The closing commercial is not repeated after a restart; the radio just carries on.
  if (['outro', 'done'].includes(record.phase)) return { event, phase: 'done', since: now };
  return null;
}
