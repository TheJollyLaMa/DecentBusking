// discord-bot/playlist-store.js
// Persistent playlist store for JukeLoop.
//
// Tracks are sourced from the #DecentJukebox text channel. Each entry stores
// the Discord message ID and channel ID so that the attachment URL can always
// be re-fetched (Discord CDN URLs carry expiring tokens).
//
// Ratings accumulate from 👍 / 👎 reactions collected after each play and are
// used to compute a weight for the weighted-random shuffle so popular tracks
// play more often.

import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { randomUUID } from 'node:crypto';
import { isEligibleRadioMusic } from '../js/radio-playlists.mjs';
import { normalizeAdCredits } from '../js/ad-credits.mjs';
import { normalizeAdLinks } from '../js/ad-links.mjs';
import { normalizeAdSale } from '../js/ad-sale.mjs';
import { recordingDurationProof, recordingSampleRangeProof, recordingMediaIdentity, recordingDurationReason,
  expectedRecordingMs, radioCompletionDiagnostics } from '../js/radio-duration.mjs';
import { currentPayrollPeriod, newYorkDay, payrollPeriodFromKey, payrollPeriods } from '../js/payroll-week.mjs';
import { airplayScope, countDatedAirplay, seedDatedAirplay } from './airplay-calendar.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const STORE_PATH = process.env.JUKELOOP_PLAYLIST_PATH || join(__dirname, 'jukeloop-playlist.json');
const MIN_WEEKLY_PLAY_MS = 30_000;
const NEW_TRACK_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export function getUtcWeekKey(date = new Date()) {
  const day = new Date(date);
  day.setUTCHours(0, 0, 0, 0);
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
  const year = day.getUTCFullYear();
  const yearStart = new Date(Date.UTC(year, 0, 1));
  const week = Math.ceil((((day - yearStart) / 86400000) + 1) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/**
 * @typedef {Object} TrackEntry
 * @property {string} trackId    - Stable playlist identity (Discord attachment ID when available)
 * @property {string} messageId  - Discord message ID of the original upload
 * @property {string} [attachmentId] - Discord attachment ID
 * @property {string} channelId  - Discord channel ID where the file was posted
 * @property {string} filename   - Original attachment filename (e.g. "song.mp3")
 * @property {string} title      - Human-readable title (filename without extension)
 * @property {string} uploader   - Discord username/tag of the uploader
 * @property {string} uploaderId - Discord user ID of the uploader
 * @property {'pending'|'pinned'|'failed'|'disabled'|'untracked'} pinStatus
 * @property {string} [ipfsCid]  - Raw audio CID after a successful pin
 * @property {string} [pinError] - Last IPFS pin error, when pinStatus is failed
 * @property {'unminted'|'requested'|'minted'} mintStatus
 * @property {string} [mintRecipient] - Artist wallet requested as the mint and royalty recipient
 * @property {string} [mintRequestedAt] - ISO-8601 request timestamp
 * @property {string} [artworkCid] - Artist-supplied NFT artwork CID
 * @property {string} [tokenId] - On-chain token ID after owner approval
 * @property {string} [mintTxHash] - Product mint transaction hash
 * @property {number} likes      - Cumulative 👍 reactions counted across all plays
 * @property {number} dislikes   - Cumulative 👎 reactions counted across all plays
 * @property {number} plays      - Total number of times the track has been played
 * @property {string[]} [ratedMessageIds] - Discord announcements already included in totals
 * @property {string} addedAt    - ISO-8601 timestamp when the track was first added
 */

/** @type {TrackEntry[]} */
let _playlist = [];
let _contentOverlay = track => track;

export function configureContentOverlay(overlay) {
  _contentOverlay = overlay;
}

export function getPlaybackPlaylist() {
  return _playlist.map(_contentOverlay);
}

// Catalog metadata is sent once per dashboard request, not repeated in every payroll week.
export function buildRadioHistoryCatalog(playlist, { wallet, linked } = {}) {
  const matches = airplayScope(wallet, linked);
  return playlist.filter(track => isEligibleRadioMusic(track) && matches(track)).map(track => {
    const legacy = (track.albums || []).filter(name => typeof name === 'string')
      .map(name => name.trim().replace(/^Jones(?:Drive|Dr)Sessions_([A-Z]{2})$/, 'Jones Dr Sessions $1'));
    const names = [...(track.releaseAlbums || []).map(entry => entry?.album), ...legacy, track.albumTitle]
      .filter(name => typeof name === 'string' && name.trim())
      .map(name => name.trim());
    return { trackId: track.trackId, title: track.title, artist: track.uploader, wallet: track.mintRecipient || null,
      albums: [...new Set(names)] };
  });
}
let _remoteSaver = null;
let _remoteScheduler = null;
let _remoteFlusher = null;
let _pendingHistoryEvents = [];
let _remoteSaveQueue = Promise.resolve();
const _pendingRadioReleases = new Set();

// ── Persistence ───────────────────────────────────────────────────────────────

function _normalizePlaylist(playlist) {
  return playlist.map((track) => ({
    ...track,
    trackId: track.trackId || getTrackId(track),
    pinStatus: track.pinStatus || (track.ipfsCid ? 'pinned' : 'untracked'),
    mintStatus: track.mintStatus || 'unminted',
    payrollTrackingStartedAt: track.payrollTrackingStartedAt || new Date().toISOString(),
  }));
}

/** Load the playlist from a restored snapshot or the local runtime cache. */
export function loadPlaylist(restoredPlaylist = null, { journal = [], now = Date.now() } = {}) {
  _pendingRadioReleases.clear();
  _pendingHistoryEvents = [];
  const trackingStart = new Date(now).toISOString();
  function load(tracks, events) {
    _playlist = _normalizePlaylist(tracks);
    if (events?.length) seedDatedAirplay(_playlist, events);
    for (const track of _playlist) track.airplayTrackingSince ||= trackingStart;
  }
  if (Array.isArray(restoredPlaylist)) {
    load(restoredPlaylist, journal);
    console.log(`[playlist-store] Restored ${_playlist.length} track(s) from IPFS`);
    try {
      writeFileSync(STORE_PATH, JSON.stringify(_playlist, null, 2), 'utf8');
    } catch (err) {
      console.warn('[playlist-store] Could not refresh local playlist cache:', err.message);
    }
  } else if (existsSync(STORE_PATH)) {
    try {
      const raw = readFileSync(STORE_PATH, 'utf8');
      load(JSON.parse(raw));
      console.log(`[playlist-store] Loaded ${_playlist.length} track(s) from ${STORE_PATH}`);
    } catch (err) {
      console.error('[playlist-store] Failed to parse playlist file, starting empty:', err.message);
      _playlist = [];
    }
  } else {
    _playlist = [];
  }
  return _playlist;
}

/** Configure the durable snapshot writer used after every mutation. */
export function configureRemotePersistence(saveSnapshot, { schedule, flush } = {}) {
  _remoteSaver = saveSnapshot;
  _remoteScheduler = schedule;
  _remoteFlusher = flush;
  _remoteSaveQueue = Promise.resolve();
}

/** Wait until all queued remote snapshots have completed. */
export function waitForRemotePersistence() {
  return _remoteSaveQueue.then(() => _remoteFlusher?.());
}

function _save({ routine = false, events = [] } = {}) {
  events = [..._pendingHistoryEvents, ...events];
  _pendingHistoryEvents = [];
  const timestamp = new Date().toISOString();
  for (const track of _playlist) {
    track.payrollTrackingStartedAt ||= timestamp;
    track.airplayTrackingSince ||= timestamp;
  }
  try {
    writeFileSync(STORE_PATH, JSON.stringify(_playlist, null, 2), 'utf8');
  } catch (err) {
    console.error('[playlist-store] Failed to save playlist:', err.message);
  }
  if (_remoteSaver) {
    const snapshot = structuredClone(_playlist);
    _remoteSaveQueue = _remoteSaveQueue.catch(() => {})
      .then(() => routine && _remoteScheduler ? _remoteScheduler(snapshot, { events }) : _remoteSaver(snapshot, { events }));
    _remoteSaveQueue.catch(err => console.error('[playlist-store] Failed to checkpoint playlist to IPFS:', err.message));
  }
}

// ── Mutations ─────────────────────────────────────────────────────────────────

/**
 * Return the stable identity for a playlist entry.
 * New Discord uploads use the attachment snowflake; legacy entries fall back
 * to message ID + filename so multiple attachments from one message survive.
 *
 * @param {{ attachmentId?: string, messageId: string, filename: string }} track
 * @returns {string}
 */
export function getTrackId(track) {
  return track.attachmentId || `${track.messageId}:${track.filename}`;
}

/**
 * Add a track to the playlist (idempotent — keyed on attachment identity).
 *
 * @param {Omit<TrackEntry, 'likes'|'dislikes'|'plays'|'addedAt'>} track
 * @returns {boolean} true if the track was newly added, false if already present
 */
export function addTrack(track) {
  const trackId = getTrackId(track);
  if (_playlist.some((existing) => existing.trackId === trackId)) return false;
  _playlist.push({
    ...track,
    trackId,
    mintStatus: track.mintStatus || 'unminted',
    likes:    0,
    dislikes: 0,
    plays:    0,
    addedAt:  new Date().toISOString(),
  });
  const added = _playlist.at(-1);
  _save({ events: [{ id: `submission:${trackId}`, type: 'submission', observedAt: added.addedAt,
    occurredAt: added.addedAt, trackId, source: added.source || 'discord',
    title: added.title || added.filename, ipfsCid: added.ipfsCid || null,
    mediaType: added.mediaType || null, isDevertAd: added.isDevertAd === true }] });
  return true;
}

export async function submitReleaseBatch(tracks, actor) {
  const { planRelease } = await import('./release-batch.js');
  const { updates, results } = planRelease(_playlist, tracks, actor);
  const events = [];
  for (const { existing, track } of updates) {
    if (existing) Object.assign(existing, track);
    else {
      _playlist.push(track);
      events.push({ id: `submission:${track.trackId}`, type: 'submission', occurredAt: track.addedAt,
        observedAt: track.addedAt, trackId: track.trackId, source: track.source, title: track.title,
        mediaType: track.mediaType, ipfsCid: track.ipfsCid, isDevertAd: false });
    }
  }
  _save({ events });
  await waitForRemotePersistence();
  return results;
}

export function submitMediaTrack({ address, title, artist, ipfsCid, mediaType, filename, recipient, artworkCid, tipWallet, parentTokenId, isDevertAd = false, creatorSplits, adCredits, adLinks, adSale }) {
  if (adSale !== undefined) {
    if (!isDevertAd) throw new Error('A pooled sale requires a DVert submission');
    adSale = normalizeAdSale(adSale);
  }
  if (adLinks !== undefined) {
    if (!isDevertAd) throw new Error('Ad website links require a DVert submission');
    adLinks = normalizeAdLinks(adLinks);
  }
  if (adCredits !== undefined) {
    if (!isDevertAd) throw new Error('Collaborative ad credits require a DVert submission');
    adCredits = normalizeAdCredits(adCredits);
  }
  const trackId = `site:${address.toLowerCase()}:${ipfsCid}`;
  const existing = _playlist.find(track => track.trackId === trackId);
  if (existing) {
    if (JSON.stringify(existing.adLinks || []) !== JSON.stringify(adLinks || [])) {
      if (existing.mintStatus !== 'requested') {
        throw new Error('This advert is already minted; its playback buttons cannot change here.');
      }
      // Until the owner mints, the latest signed playback buttons stand.
      if (adLinks?.length) existing.adLinks = adLinks; else delete existing.adLinks;
      savePlaylist();
    }
    if (JSON.stringify(existing.adSale || null) !== JSON.stringify(adSale || null)) {
      if (existing.mintStatus !== 'requested') throw new Error('This advert is already minted; its sale figures cannot change here.');
      // Until the owner mints, the latest submitted figures stand.
      if (adSale) existing.adSale = adSale; else delete existing.adSale;
      savePlaylist();
    }
    // A cover image can be added while the request is still waiting for the owner.
    if (artworkCid && existing.mintStatus === 'requested' && existing.artworkCid !== artworkCid) {
      existing.artworkCid = artworkCid;
      savePlaylist();
    }
    if (adCredits && JSON.stringify(existing.adCredits) !== JSON.stringify(adCredits)) {
      throw new Error('This advert already has different collaborator credits. Ask the owner to review it; existing credits were not changed.');
    }
    if ((existing.isDevertAd === true) !== (isDevertAd === true) ||
      (creatorSplits && JSON.stringify(existing.creatorSplits || [{ wallet: existing.mintRecipient, shareBps: 10000 }]) !== JSON.stringify(creatorSplits))) {
      throw new Error('This recording was already submitted with a different advert classification or DJuke split. Contact the owner to review it; existing payout settings were not changed.');
    }

    return existing;
  }
  const videoUrl = mediaType === 'video/mp4' ? `ipfs://${ipfsCid}` : '';
  addTrack({ attachmentId: trackId, source: 'site', uploaderId: `wallet:${address.toLowerCase()}`,
    uploader: artist, title, ipfsCid, mediaType, filename, pinStatus: 'pinned', artworkCid, videoUrl,
    tipWallet: tipWallet || recipient, parentTokenId, isDevertAd, ...(creatorSplits ? { creatorSplits } : {}),
    ...(adCredits ? { adCredits } : {}),
    ...(adLinks ? { adLinks } : {}),
    ...(adSale ? { adSale } : {}),
    mintStatus: 'requested', mintRecipient: recipient, mintRequestedAt: new Date().toISOString() });
  return _playlist.find(track => track.trackId === trackId);
}

export async function submitLiveRecordingRelease({ booking, release, source, consent, incomplete }) {
  const wallet = booking?.wallet;
  const walletLower = wallet?.toLowerCase();
  if (!booking?.id || !/^0x[0-9a-f]{40}$/i.test(wallet || '') ||
      consent?.enabled !== true || !consent.signature || !source || !/^[a-zA-Z0-9]{20,120}$/.test(source.cid || '') ||
      !Array.isArray(source.segments) || source.segments.length < 1 || source.segments.length > 500 ||
      !Number.isSafeInteger(source.durationSamples) || source.durationSamples <= 0 ||
      source.sampleRate !== 48000 || !release || !/^[a-f0-9]{64}$/.test(release.releaseId || '') ||
      !['full', 'split'].includes(release.choice) || !/^[a-zA-Z0-9]{20,120}$/.test(release.cid || '') ||
      !/^[a-zA-Z0-9]{20,120}$/.test(release.sourceCid || '') || release.sourceCid !== source.cid ||
      !Number.isSafeInteger(release.startSample) || !Number.isSafeInteger(release.endSample) ||
      release.startSample < 0 || release.endSample <= release.startSample ||
      release.durationSamples !== release.endSample - release.startSample ||
      !Number.isSafeInteger(release.trackNumber) || release.trackNumber < 1 ||
      typeof release.approvalSignature !== 'string' || release.approvalSignature.length > 1000 ||
      !/^[a-f0-9]{64}$/.test(release.approvalMessageHash || '') ||
      !Number.isSafeInteger(release.approvedAt) || typeof incomplete !== 'boolean') {
    throw Error('Invalid performer-approved live recording release');
  }
  const trackId = `live:${booking.id}:${release.releaseId}`;
  const existing = _playlist.find(track => track.trackId === trackId);
  if (existing) {
    if (existing.ipfsCid !== release.cid || existing.mintRecipient?.toLowerCase() !== walletLower ||
        existing.liveRecording?.sourceCid !== source.cid ||
        existing.liveRecording?.startSample !== release.startSample ||
        existing.liveRecording?.endSample !== release.endSample) {
      throw Error('This recording release ID already refers to different immutable media');
    }
    _save();
    await waitForRemotePersistence();
    return existing;
  }
  const track = {
    attachmentId: trackId, source: 'live-recording', uploaderId: `wallet:${walletLower}`,
    uploader: booking.displayName || wallet, title: release.title, artist: booking.displayName || wallet,
    ipfsCid: release.cid, mediaType: 'audio/mpeg', filename: `live-${release.releaseId.slice(0, 20)}.mp3`,
    pinStatus: 'pinned', artworkCid: booking.artworkCid || undefined, mintStatus: 'requested',
    mintRecipient: wallet, mintRequestedAt: new Date().toISOString(), tipWallet: wallet,
    durationSamples: release.durationSamples, durationSeconds: release.durationSamples / source.sampleRate,
    sampleRate: source.sampleRate, albumId: booking.id, albumTitle: release.albumTitle,
    trackNumber: release.trackNumber,
    liveRecording: {
      bookingId: booking.id, releaseId: release.releaseId, choice: release.choice,
      sourceCid: source.cid, sourceDurationSamples: source.durationSamples, sourceSampleRate: source.sampleRate,
      sourceSegments: source.segments.map(segment => ({ cid: segment.cid, bytes: segment.bytes })),
      outputCid: release.cid, startSample: release.startSample, endSample: release.endSample,
      durationSamples: release.durationSamples, consentVersion: consent.version,
      consentIssuedAt: consent.issuedAt, performerApproval: { signature: release.approvalSignature,
        messageHash: release.approvalMessageHash, issuedAt: release.approvedAt },
      incomplete, derivativeOf: release.parentReleaseId || source.cid,
      replayAfter: booking.broadcast?.outroEndsAt ?? Date.parse(booking.endUtc) + 300000,
      replayStatus: release.choice === 'full' ? 'pending' : 'not-requested',
    },
  };
  track.durationVerification = recordingDurationProof(track, track.durationSeconds, 'live-capture');
  addTrack(track);
  await waitForRemotePersistence();
  return _playlist.find(entry => entry.trackId === trackId);
}

export async function submitCatalogRecordingRelease({ booking, release, source, catalogSource }) {
  const wallet = catalogSource?.artistWallet;
  const walletLower = wallet?.toLowerCase();
  const sourceIdentity = catalogSource?.nftId;
  if (!booking?.id || !/^0x[0-9a-f]{40}$/i.test(wallet || '') ||
      walletLower !== booking.wallet?.toLowerCase() ||
      !/^8453:0x[0-9a-f]{40}:\d{1,20}$/i.test(sourceIdentity || '') ||
      !/^0x[0-9a-f]{40}$/i.test(catalogSource?.contractAddress || '') ||
      !Number.isSafeInteger(catalogSource?.tokenId) || catalogSource.tokenId < 0 ||
      sourceIdentity !== `8453:${catalogSource.contractAddress.toLowerCase()}:${catalogSource.tokenId}` ||
      !/^[a-zA-Z0-9]{20,120}$/.test(catalogSource.sourceCid || '') ||
      !Array.isArray(source?.segments) || source.segments.length < 1 || source.segments.length > 500 ||
      source.cid !== catalogSource.sourceCid || source.sampleRate !== 48000 ||
      !Number.isSafeInteger(source.durationSamples) || source.durationSamples <= 0 ||
      !release || !/^[a-f0-9]{64}$/.test(release.releaseId || '') ||
      !['full', 'split'].includes(release.choice) || !/^[a-zA-Z0-9]{20,120}$/.test(release.cid || '') ||
      release.sourceCid !== catalogSource.sourceCid ||
      !Number.isSafeInteger(release.startSample) || !Number.isSafeInteger(release.endSample) ||
      release.startSample < 0 || release.endSample > source.durationSamples ||
      release.durationSamples !== release.endSample - release.startSample ||
      !Number.isSafeInteger(release.trackNumber) || release.trackNumber < 1 ||
      typeof release.approvalSignature !== 'string' || release.approvalSignature.length > 1000 ||
      !/^[a-f0-9]{64}$/.test(release.approvalMessageHash || '') ||
      !Number.isSafeInteger(release.approvedAt) || release.incomplete === true ||
      release.parentReleaseId !== undefined && !/^[a-f0-9]{64}$/.test(release.parentReleaseId)) {
    throw Error('Invalid artist-approved catalog recording release');
  }
  const trackId = `catalog:${sourceIdentity}:${release.releaseId}`;
  const mediaType = release.choice === 'full' ? catalogSource.mediaType : 'audio/mpeg';
  const extension = ({ 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/wav': 'wav',
    'audio/ogg': 'ogg', 'audio/flac': 'flac', 'audio/aac': 'aac', 'audio/webm': 'weba' })[mediaType];
  if (!extension) throw Error('Unsupported catalog recording release media type');
  const existing = _playlist.find(track => track.trackId === trackId);
  if (existing) {
    if (existing.ipfsCid !== release.cid || existing.mintRecipient?.toLowerCase() !== walletLower ||
        existing.catalogRecording?.sourceNftId !== sourceIdentity ||
        existing.catalogRecording?.sourceCid !== source.cid ||
        existing.catalogRecording?.startSample !== release.startSample ||
        existing.catalogRecording?.endSample !== release.endSample ||
        existing.catalogRecording?.parentReleaseId !== release.parentReleaseId) {
      throw Error('This catalog release ID already refers to different immutable media');
    }
    _save();
    await waitForRemotePersistence();
    return existing;
  }
  const track = {
    attachmentId: trackId, source: 'catalog-recording', uploaderId: `wallet:${walletLower}`,
    uploader: catalogSource.artistName || wallet, title: release.title, artist: wallet,
    ipfsCid: release.cid, mediaType, filename: `catalog-${release.releaseId.slice(0, 20)}.${extension}`,
    pinStatus: 'pinned', artworkCid: catalogSource.artworkCid || undefined, mintStatus: 'requested',
    mintRecipient: wallet, mintRequestedAt: new Date().toISOString(), tipWallet: wallet,
    durationSamples: release.durationSamples, durationSeconds: release.durationSamples / source.sampleRate,
    sampleRate: source.sampleRate, albumId: `catalog:${sourceIdentity}`, albumTitle: release.albumTitle,
    trackNumber: release.trackNumber,
    catalogRecording: {
      sourceNftId: sourceIdentity, sourceChainId: catalogSource.chainId,
      sourceContractAddress: catalogSource.contractAddress, sourceTokenId: catalogSource.tokenId,
      sourceCid: source.cid, sourceDurationSamples: source.durationSamples, sourceSampleRate: source.sampleRate,
      outputCid: release.cid, startSample: release.startSample, endSample: release.endSample,
      durationSamples: release.durationSamples,
      ...(release.parentReleaseId ? { parentReleaseId: release.parentReleaseId } : {}),
      artistApproval: { signature: release.approvalSignature, messageHash: release.approvalMessageHash,
        issuedAt: release.approvedAt },
    },
  };
  track.durationVerification = recordingSampleRangeProof(track, {
    sourceCid: source.cid, startSample: release.startSample, endSample: release.endSample,
    sampleRate: source.sampleRate,
  });
  addTrack(track);
  await waitForRemotePersistence();
  return _playlist.find(entry => entry.trackId === trackId);
}

export function getTrackById(trackId) {
  return _playlist.find(track => track.trackId === trackId) || null;
}

export function pendingLiveRecordingReplay(now = Date.now()) {
  return getPlaybackPlaylist().find(track => track.liveRecording?.replayStatus === 'pending' &&
    track.liveRecording.replayAfter <= now && track.mintStatus === 'minted' &&
    isEligibleRadioMusic(track) && !recordingDurationReason(track));
}

export function liveRecordingReleaseState(bookingId, nowPlaying = null) {
  const releases = getPlaybackPlaylist().filter(track => track.liveRecording?.bookingId === bookingId &&
    track.mintStatus === 'minted' && /^\d+$/.test(String(track.tokenId)) && isEligibleRadioMusic(track))
    .map(track => {
      const recording = track.liveRecording, play = recording.radioRelease;
      const reference = track.nftReferences?.find(ref => ref.chainId === 8453 &&
        /^0x[0-9a-f]{40}$/i.test(ref.contractAddress || '') && String(ref.tokenId) === String(track.tokenId));
      const playbackKnown = !_pendingRadioReleases.has(track.trackId);
      const airing = playbackKnown && play && nowPlaying?.audible === true &&
        nowPlaying.trackId === track.trackId && nowPlaying.playId === play.playId;
      const state = !play || !playbackKnown ? 'minted' : airing ? 'airing' : play.finished === true ? 'aired'
        : recording.replayStatus === 'pending' ? 'retrying' : 'interrupted';
      return { known: true, state, trackId: track.trackId, title: track.title, tokenId: String(track.tokenId),
        ...(reference ? { contractAddress: reference.contractAddress, chainId: 8453 } : {}),
        partial: recording.incomplete === true, replayAfter: recording.replayAfter,
        replayRequested: recording.replayStatus !== 'not-requested', playbackKnown,
        ...(play && playbackKnown ? { firstPlayId: play.firstPlayId, firstStartedAt: play.firstStartedAt,
          playId: play.playId, startedAt: play.startedAt, endedAt: play.endedAt ?? null } : {}) };
    });
  const featured = releases.find(r => r.state === 'airing') || releases.find(r => r.firstPlayId) || releases[0];
  return featured ? { ...featured, releases } : { known: false };
}

export async function startLiveRecordingReplay(trackId, play) {
  const track = _playlist.find(t => t.trackId === trackId);
  if (!track?.liveRecording || track.mintStatus !== 'minted' || play?.audible !== true ||
      play.trackId !== trackId || typeof play.playId !== 'string' || !play.playId ||
      !Number.isSafeInteger(play.startedAt) || play.startedAt <= 0) return;
  const previous = track.liveRecording.radioRelease;
  if (previous?.playId === play.playId && !_pendingRadioReleases.has(trackId)) return;
  if (!_remoteSaver) throw new Error('Durable radio-release storage is unavailable');
  const started = track.liveRecording.radioRelease = { firstPlayId: previous?.firstPlayId || play.playId,
    firstStartedAt: previous?.firstStartedAt || play.startedAt, playId: play.playId, startedAt: play.startedAt };
  _pendingRadioReleases.add(trackId);
  _save();
  await waitForRemotePersistence();
  if (track.liveRecording.radioRelease === started) _pendingRadioReleases.delete(trackId);
}

export function updateTrackDuration(trackId, result) {
  const track = _playlist.find(entry => entry.trackId === trackId);
  if (!track) throw new Error('Duration probe recording no longer exists');
  if (recordingMediaIdentity(track) !== result.identity) throw new Error('Recording media changed during duration probing');
  if (result.status === 'verified') {
    track.durationVerification = recordingDurationProof(track, result.seconds, 'ffmpeg-decode');
    track.durationSeconds = result.seconds;
    if (track.durationMs !== undefined) track.durationMs = result.seconds * 1000;
  }
  track.durationProbe = { status: result.status, attempts: result.attempts,
    ...(result.nextAttemptAt ? { nextAttemptAt: result.nextAttemptAt } : {}),
    ...(result.error ? { error: result.error } : {}) };
  _save({ routine: true });
}

export async function completeLiveRecordingReplay(trackId, play) {
  const track = _playlist.find(t => t.trackId === trackId);
  if (!track?.liveRecording || play?.trackId !== trackId || !play.playId) return;
  const recording = track.liveRecording, previous = recording.radioRelease;
  const expectedMs = play.expectedMs === undefined ? expectedRecordingMs(track) : play.expectedMs;
  const completed = play.finished === true && Number.isFinite(expectedMs) &&
    play.audibleMs >= Math.max(1000, expectedMs - 2000);
  if (previous?.playId === play.playId && Number.isSafeInteger(play.endedAt)) {
    recording.radioRelease = { ...previous, endedAt: play.endedAt, finished: completed };
    _pendingRadioReleases.add(trackId);
  }
  if (completed) {
    recording.replayStatus = 'played';
    recording.replayPlayId = play.playId;
  } else if (!previous) return;
  const saved = recording.radioRelease;
  _save(); await waitForRemotePersistence();
  if (recording.radioRelease === saved) _pendingRadioReleases.delete(trackId);
}

/**
 * Persist the outcome of an IPFS pin attempt.
 * @param {string} trackId
 * @param {{ status: 'pending'|'pinned'|'failed'|'disabled'|'untracked', ipfsCid?: string, error?: string }} result
 * @param {{ save?: boolean }} [options] - Pass save:false when batching, then call savePlaylist()
 * @returns {TrackEntry|null}
 */
export function updateTrackPin(trackId, result, { save = true } = {}) {
  const track = _playlist.find((entry) => entry.trackId === trackId);
  if (!track) return null;

  track.pinStatus = result.status;
  if (result.ipfsCid) track.ipfsCid = result.ipfsCid;
  if (result.error) track.pinError = result.error;
  else delete track.pinError;
  if (save) _save();
  return track;
}

/** Persist batched mutations locally and to the remote checkpoint. */
export function savePlaylist() {
  _save();
}

export function hasPayrollHistoryRecovery(snapshotCid) {
  return _playlist.some(track => track.payrollRecoveryCids?.includes(`v2:${snapshotCid}`));
}

export function seedPlaylistFromPayrollSnapshot(archivedPlaylist, snapshotCid, snapshotSavedAt) {
  if (_playlist.length) throw new Error('Payroll recovery can seed only an empty playlist');
  if (!Array.isArray(archivedPlaylist) || !/^[a-zA-Z0-9]{20,120}$/.test(snapshotCid || '')) {
    throw new Error('A valid archived playlist and snapshot CID are required');
  }
  const savedAt = Date.parse(snapshotSavedAt || '');
  if (!Number.isFinite(savedAt)) throw new Error('Archived playlist snapshot timestamp is required');
  _playlist = _normalizePlaylist(archivedPlaylist);
  const recoveredAt = new Date().toISOString();
  for (const track of _playlist) {
    track.payrollLiveTrackingStartedAt = recoveredAt;
    track.payrollRecoverySnapshotAt = new Date(savedAt).toISOString();
    track.payrollRecoveryCids = [...new Set([...(track.payrollRecoveryCids || []), snapshotCid, `v2:${snapshotCid}`])].slice(-32);
  }
  _save();
  return _playlist.length;
}

export function mergePayrollHistorySnapshot(archivedPlaylist, snapshotCid, { snapshotSavedAt } = {}) {
  if (!Array.isArray(archivedPlaylist) || !/^[a-zA-Z0-9]{20,120}$/.test(snapshotCid || '')) {
    throw new Error('A valid archived playlist and snapshot CID are required');
  }
  const archivedAt = Date.parse(snapshotSavedAt || '');
  const currentById = new Map(_playlist.map(track => [track.trackId, track]));
  let mergedTracks = 0;
  let addedPlays = 0;
  let addedVotes = 0;
  let correctedPlays = 0;
  let correctedVotes = 0;
  for (const archived of archivedPlaylist) {
    const current = currentById.get(archived.trackId);
    const recoveryKey = `v2:${snapshotCid}`;
    if (!current || current.payrollRecoveryCids?.includes(recoveryKey)) continue;
    const alreadyMergedByEarlierCode = current.payrollRecoveryCids?.includes(snapshotCid) === true;
    current.payrollLiveTrackingStartedAt ||= current.payrollRecoverySnapshotAt || current.payrollTrackingStartedAt || new Date().toISOString();
    const liveTrackingStartedAt = Date.parse(current.payrollLiveTrackingStartedAt);
    const previousRecoveryAt = Date.parse(current.payrollRecoverySnapshotAt || '');
    const isNewerRecoverySnapshot = Number.isFinite(archivedAt) &&
      (!Number.isFinite(previousRecoveryAt) || archivedAt > previousRecoveryAt);
    const currentStartedAfterSnapshot = isNewerRecoverySnapshot && Number.isFinite(liveTrackingStartedAt) && liveTrackingStartedAt > archivedAt;
    for (const field of ['payrollPlays', 'payrollVotes']) {
      const source = archived[field];
      if (!source || typeof source !== 'object' || Array.isArray(source)) continue;
      current[field] ||= {};
      for (const [week, rawValue] of Object.entries(source)) {
        const value = Number(rawValue);
        if (!Number.isSafeInteger(value) || value < 0) throw new Error(`Invalid ${field} value in archived playlist`);
        const existing = Number(current[field][week] || 0);
        if (!Number.isSafeInteger(existing) || existing < 0) throw new Error(`Invalid current ${field} value`);
        const periodClosedAtLiveStart = /^NY-\d{4}-\d{2}-\d{2}$/.test(week) &&
          Date.parse(payrollPeriodFromKey(week).endAt) <= liveTrackingStartedAt;
        const shouldAdd = !alreadyMergedByEarlierCode && currentStartedAfterSnapshot && !periodClosedAtLiveStart;
        const merged = alreadyMergedByEarlierCode && periodClosedAtLiveStart ? value
          : shouldAdd ? existing + value : Math.max(existing, value);
        if (!Number.isSafeInteger(merged)) throw new Error(`Merged ${field} exceeds safe accounting precision`);
        current[field][week] = merged;
        const delta = merged - existing;
        if (field === 'payrollPlays') {
          if (delta >= 0) addedPlays += delta;
          else correctedPlays -= delta;
        } else if (delta >= 0) addedVotes += delta;
        else correctedVotes -= delta;
      }
    }
    if (Number.isFinite(archivedAt)) current.payrollRecoverySnapshotAt = new Date(Math.max(
      Number.isFinite(previousRecoveryAt) ? previousRecoveryAt : 0, archivedAt,
    )).toISOString();
    if (archived.payrollTrackingStartedAt && (!current.payrollTrackingStartedAt ||
        Date.parse(archived.payrollTrackingStartedAt) < Date.parse(current.payrollTrackingStartedAt))) {
      current.payrollTrackingStartedAt = archived.payrollTrackingStartedAt;
    }
    current.payrollRecoveryCids = [...new Set([...(current.payrollRecoveryCids || []), snapshotCid, recoveryKey])].slice(-32);
    mergedTracks++;
  }
  if (mergedTracks) _save();
  return { mergedTracks, addedPlays, addedVotes, correctedPlays, correctedVotes };
}

/**
 * Mark tracks minted from on-chain DecentNFT records (audio CID → token ID),
 * so lost local state can never re-queue an existing NFT. Checkpoints once.
 * @param {Map<string, string>} tokenIdByAudioCid
 * @returns {number} Tracks newly marked minted
 */
export function applyOnChainMints(tokenIdByAudioCid, {
  artistWalletByAudioCid = new Map(), tokenReferencesByAudioCid = new Map(),
} = {}) {
  let changed = 0;
  for (const track of _playlist) {
    const tokenId = track.ipfsCid && tokenIdByAudioCid.get(track.ipfsCid);
    if (!tokenId) continue;
    let updated = false;
    if (track.mintStatus !== 'minted') {
      track.mintStatus = 'minted';
      track.tokenId = tokenId;
      track.mintedAt ??= new Date().toISOString();
      updated = true;
    }
    const references = tokenReferencesByAudioCid.get(track.ipfsCid);
    if (references && JSON.stringify(track.nftReferences) !== JSON.stringify(references)) {
      track.nftReferences = references.map(reference => ({ ...reference }));
      updated = true;
    }
    const artistWallet = artistWalletByAudioCid.get(track.ipfsCid);
    if (!track.mintRecipient && /^0x[0-9a-fA-F]{40}$/.test(artistWallet || '')) {
      track.mintRecipient = artistWallet;
      updated = true;
    }
    if (updated) changed++;
  }
  if (changed) _save();
  return changed;
}

/** Apply corrected display titles in one checkpoint; returns how many changed. */
export function restoreTrackTitles(updates) {
  let changed = 0;
  for (const { trackId, legacyTrackId, title } of updates) {
    const track = _playlist.find((entry) => entry.trackId === trackId || entry.trackId === legacyTrackId);
    if (!track || !title || track.title === title) continue;
    track.title = title;
    changed++;
  }
  if (changed) _save();
  return changed;
}

/** Queue a pinned track for manual owner-wallet mint approval. */
export function requestTrackMint(trackId, uploaderId, recipient, artworkCid) {
  const track = _playlist.find((entry) => entry.trackId === trackId);
  if (!track || track.uploaderId !== uploaderId) return null;
  if (track.pinStatus !== 'pinned' || !track.ipfsCid || track.mintStatus === 'minted') return null;

  track.mintStatus = 'requested';
  track.mintRecipient = recipient;
  track.mintRequestedAt = new Date().toISOString();
  if (artworkCid) track.artworkCid = artworkCid;
  _save();
  return track;
}

/**
 * Queue every pinned, unminted, not-yet-requested upload by one Discord user,
 * oldest first, for owner-wallet minting to `recipient`. Checkpoints once.
 * `artworkCid` becomes the default image for queued and already-requested tracks without artwork.
 * @returns {{ queued: TrackEntry[], skipped: number }} skipped = uploads not on IPFS yet
 */
export function queueUploaderMints(uploaderId, recipient, { artworkCid, now = Date.now() } = {}) {
  const uploads = _playlist
    .filter((track) => track.uploaderId === uploaderId && track.mintStatus === 'unminted')
    .sort((first, second) => Date.parse(first.addedAt) - Date.parse(second.addedAt));
  const ready = uploads.filter((track) => track.pinStatus === 'pinned' && track.ipfsCid);
  ready.forEach((track, index) => {
    track.mintStatus = 'requested';
    track.mintRecipient = recipient;
    // Offset by index so the queue keeps posting order.
    track.mintRequestedAt = new Date(now + index).toISOString();
  });
  let artworkAdded = 0;
  if (artworkCid) {
    for (const track of _playlist) {
      if (track.uploaderId !== uploaderId || track.mintStatus !== 'requested' || track.artworkCid) continue;
      track.artworkCid = artworkCid;
      artworkAdded++;
    }
  }
  if (ready.length || artworkAdded) _save();
  return { queued: ready, skipped: uploads.length - ready.length };
}

/** Record a manually approved owner-wallet mint. */
export function completeTrackMint(trackId, { tokenId, txHash, contractAddress }) {
  const track = _playlist.find((entry) => entry.trackId === trackId);
  if (!track) return null;
  if (track.mintStatus === 'minted') return String(track.tokenId) === String(tokenId) ? track : null;
  if (track.mintStatus !== 'requested') return null;

  track.mintStatus = 'minted';
  track.tokenId = String(tokenId);
  track.mintTxHash = txHash;
  if (contractAddress) track.nftReferences = [{ chainId: 8453, contractAddress, tokenId: String(tokenId) }];
  track.mintedAt = new Date().toISOString();
  _save();
  return track;
}

/**
 * Remove a track by its Discord upload message ID.
 * @param {string} messageId
 * @returns {TrackEntry|null} The removed entry, or null if not found.
 */
export function removeTrack(trackId) {
  const idx = _playlist.findIndex((track) => track.trackId === trackId);
  if (idx === -1) return null;
  const [removed] = _playlist.splice(idx, 1);
  _save();
  return removed;
}

/**
 * Merge a Discord message's current reaction counts into the master vote totals.
 * Repeated snapshots apply only their delta; this never increments play counts.
 *
 * @param {string} trackId
 * @param {number} newLikes    - Current human 👍 count for this message
 * @param {number} newDislikes - Current human 👎 count for this message
 * @param {string} messageId
 */
export function applyRating(trackId, newLikes, newDislikes, messageId, { initialCounts, save = true, weekly = true, now = Date.now() } = {}) {
  const track = _playlist.find((entry) => entry.trackId === trackId);
  if (!track) return null;
  const likes = Math.max(0, Number(newLikes) || 0);
  const dislikes = Math.max(0, Number(newDislikes) || 0);
  if (likes > 0 || dislikes > 0 || track.likes > 0 || track.dislikes > 0) track.everHumanVoted = true;
  track.discordRatings ||= {};
  const previous = messageId && Object.hasOwn(track.discordRatings, messageId) ? track.discordRatings[messageId] : initialCounts;
  const legacy = messageId && track.ratedMessageIds?.includes(messageId) && !previous;
  const delta = legacy ? 0 : likes - (previous?.likes || 0) - dislikes + (previous?.dislikes || 0);
  if (weekly && delta) {
    const week = getUtcWeekKey(new Date(now));
    track.weeklyVotes ||= {};
    track.weeklyVotes[week] = (track.weeklyVotes[week] || 0) + delta;
    const payrollWeek = currentPayrollPeriod(now).week;
    track.payrollVotes ||= {};
    track.payrollVotes[payrollWeek] = (track.payrollVotes[payrollWeek] || 0) + delta;
    countDatedAirplay(track, newYorkDay(now), 'votes', delta);
  }
  track.likes = Math.max(0, (track.likes || 0) + (legacy ? 0 : likes - (previous?.likes || 0)));
  track.dislikes = Math.max(0, (track.dislikes || 0) + (legacy ? 0 : dislikes - (previous?.dislikes || 0)));
  if (messageId) track.discordRatings[messageId] = { likes, dislikes };
  if (messageId && !track.ratedMessageIds?.includes(messageId)) track.ratedMessageIds = [...(track.ratedMessageIds || []), messageId].slice(-500);
  const changed = !legacy && (likes !== (previous?.likes || 0) || dislikes !== (previous?.dislikes || 0));
  if (changed) _pendingHistoryEvents.push({
    id: randomUUID(), type: weekly ? 'vote' : 'vote-reconciliation', source: 'discord', trackId, messageId: messageId || null,
    observedAt: new Date(now).toISOString(), occurredAt: null, likes, dislikes,
    likesDelta: likes - (previous?.likes || 0), dislikesDelta: dislikes - (previous?.dislikes || 0),
  });
  if (save) _save({ routine: true });
  return track;
}

export function applySiteVote(trackId, vote, { now = Date.now() } = {}) {
  if (vote !== 1 && vote !== -1) throw new Error('Invalid vote');
  const track = _playlist.find((entry) => entry.trackId === trackId);
  if (!track) throw new Error('Track is no longer in the playlist');
  track.everHumanVoted = true;
  if (vote === 1) track.likes += 1;
  else track.dislikes += 1;
  const week = getUtcWeekKey(new Date(now));
  track.weeklyVotes ||= {};
  track.weeklyVotes[week] = (track.weeklyVotes[week] || 0) + vote;
  const payrollWeek = currentPayrollPeriod(now).week;
  track.payrollVotes ||= {};
  track.payrollVotes[payrollWeek] = (track.payrollVotes[payrollWeek] || 0) + vote;
  countDatedAirplay(track, newYorkDay(now), 'votes', vote);
  _save({ routine: true, events: [{ id: randomUUID(), type: 'vote', source: 'site', trackId, vote,
    observedAt: new Date(now).toISOString(), occurredAt: new Date(now).toISOString() }] });
  return track;
}

/** Reconcile many Discord announcements atomically and checkpoint once. */
export function reconcileRatings(events) {
  let reconciled = 0;
  const floors = new Map();
  const observed = new Map();
  const recoveredTracks = new Set();
  for (const { trackId, likes, dislikes } of events) {
    const counts = observed.get(trackId) || { likes: 0, dislikes: 0 };
    counts.likes += Math.max(0, Number(likes) || 0);
    counts.dislikes += Math.max(0, Number(dislikes) || 0);
    observed.set(trackId, counts);
  }
  for (const { trackId, legacyTotals } of events) {
    if (!legacyTotals) continue;
    const floor = floors.get(trackId) || { likes: 0, dislikes: 0, plays: 0 };
    for (const field of ['likes', 'dislikes', 'plays']) floor[field] = Math.max(floor[field], Number(legacyTotals[field]) || 0);
    floors.set(trackId, floor);
  }
  for (const track of _playlist) {
    const floor = floors.get(track.trackId);
    if (!floor || track.discordLegacyTotalsRecovered) continue;
    floor.likes = Math.max(floor.likes, observed.get(track.trackId)?.likes || 0);
    floor.dislikes = Math.max(floor.dislikes, observed.get(track.trackId)?.dislikes || 0);
    for (const field of ['likes', 'dislikes', 'plays']) track[field] = Math.max(track[field] || 0, floor[field]);
    track.discordLegacyTotalsRecovered = true;
    recoveredTracks.add(track.trackId);
    reconciled++;
  }
  for (const { trackId, likes, dislikes, messageId, playId, legacyTotals } of events) {
    const track = _playlist.find((entry) => entry.trackId === trackId);
    if (!track || !messageId) continue;
    const alreadyRated = track.ratedMessageIds?.includes(messageId) || Object.hasOwn(track.discordRatings || {}, messageId);
    const before = JSON.stringify([track.likes, track.dislikes, track.discordRatings?.[messageId]]);
    applyRating(trackId, likes, dislikes, messageId, { save: false, weekly: false,
      initialCounts: legacyTotals || recoveredTracks.has(trackId) ? { likes, dislikes } : undefined });
    if (!alreadyRated && !playId && !legacyTotals && !track.audibleMessageIds?.includes(messageId)) track.plays = (track.plays || 0) + 1;
    if (!alreadyRated || before !== JSON.stringify([track.likes, track.dislikes, track.discordRatings?.[messageId]])) reconciled++;
  }
  if (reconciled > 0) _save({ routine: true });
  return reconciled;
}

/** Count one completed, audible play in its UTC week; retries are idempotent by playId. */
export function recordAudiblePlay(trackId, { playId, startedAt, endedAt, audibleMs, expectedMs,
  firstWeekBonus = false, announcementId } = {}) {
  if (!playId || !Number.isFinite(startedAt) || !Number.isFinite(endedAt)) return { counted: false, reason: 'invalid-event' };
  if (!Number.isFinite(audibleMs) || audibleMs < 0) return { counted: false, reason: 'under-30-seconds' };
  const track = _playlist.find((entry) => entry.trackId === trackId);
  if (!track) return { counted: false, reason: 'track-not-found' };
  const event = { id: `play:${playId}`, type: 'play', trackId, playId,
    observedAt: new Date().toISOString(), occurredAt: new Date(endedAt).toISOString(),
    startedAt: new Date(startedAt).toISOString(), endedAt: new Date(endedAt).toISOString(), audibleMs,
    ...radioCompletionDiagnostics(audibleMs, expectedMs === undefined ? expectedRecordingMs(track) : expectedMs),
    qualified: audibleMs >= MIN_WEEKLY_PLAY_MS, announcementId: announcementId || null };
  if (audibleMs < MIN_WEEKLY_PLAY_MS) {
    _save({ routine: true, events: [event] });
    return { counted: false, reason: 'under-30-seconds' };
  }
  const week = getUtcWeekKey(new Date(endedAt));
  track.weeklyPlayIds ||= {};
  track.weeklyPlayIds[week] ||= [];
  if (track.weeklyPlayIds[week].includes(playId)) return { counted: false, reason: 'duplicate' };
  track.recordedPlayIds ||= [];
  if (track.recordedPlayIds.includes(playId)) return { counted: false, reason: 'duplicate' };
  track.weeklyPlays ||= {};
  track.weeklyPlays[week] = (track.weeklyPlays[week] || 0) + 1;
  const payrollWeek = currentPayrollPeriod(endedAt).week;
  track.payrollPlays ||= {};
  track.payrollPlays[payrollWeek] = (track.payrollPlays[payrollWeek] || 0) + 1;
  countDatedAirplay(track, newYorkDay(endedAt), 'plays', 1);
  track.plays = (track.plays || 0) + 1;
  if (announcementId) track.audibleMessageIds = [...new Set([...(track.audibleMessageIds || []), announcementId])].slice(-5000);
  track.weeklyPlayIds[week].push(playId);
  track.weeklyPlayIds[week] = track.weeklyPlayIds[week].slice(-5000);
  if (firstWeekBonus) track.firstWeekBonusUsed = true;
  track.recordedPlayIds.push(playId);
  track.recordedPlayIds = track.recordedPlayIds.slice(-5000);
  _save({ routine: true, events: [event] });
  return { counted: true, week, weeklyPlays: track.weeklyPlays[week] };
}

export function getWeeklyPlayReport(week, { wallet } = {}) {
  return buildPlayReport(week, wallet);
}

export function getAllTimePlayReport({ wallet, linked } = {}) {
  return buildPlayReport(null, wallet, linked);
}

function buildPlayReport(week, wallet, linked) {
  const allTime = week === null;
  const matches = airplayScope(wallet, linked);
  const tracks = _playlist
    .filter((track) => allTime ? (track.plays || track.likes || track.dislikes || 0) > 0 : (track.weeklyPlays?.[week] || 0) > 0 || Boolean(track.weeklyVotes?.[week]))
    .filter(matches)
    .map((track) => ({
      trackId: track.trackId,
      title: track.title,
      artist: track.uploader,
      wallet: track.mintRecipient || null,
      uploadedAt: track.addedAt || null,
      plays: allTime ? track.plays || 0 : track.weeklyPlays?.[week] || 0,
      votes: allTime ? (track.likes || 0) - (track.dislikes || 0) : track.weeklyVotes?.[week] || 0,
      likes: track.likes || 0,
      dislikes: track.dislikes || 0,
    }))
    .sort((first, second) => second.plays - first.plays || first.title.localeCompare(second.title));
  const artists = new Map();
  for (const track of tracks) {
    const artist = artists.get(track.artist) || { artist: track.artist, wallet: track.wallet, plays: 0, tracks: 0, likes: 0, dislikes: 0 };
    artist.plays += track.plays;
    artist.likes += track.likes;
    artist.dislikes += track.dislikes;
    artist.tracks++;
    artists.set(track.artist, artist);
  }
  return {
    week: allTime ? 'all-time' : week,
    qualification: allTime ? 'All-time recorded plays, including legacy Discord announcement counts. Votes are all-time.'
      : 'Completed Discord playback with at least 30 audible seconds; one event per play ID.',
    totalPlays: tracks.reduce((total, track) => total + track.plays, 0),
    trackCount: tracks.length,
    artists: [...artists.values()].sort((first, second) => second.plays - first.plays),
    tracks,
  };
}

export function getWeeklyPlayWeeks() {
  return [...new Set(_playlist.flatMap((track) => [...Object.keys(track.weeklyPlays || {}), ...Object.keys(track.weeklyVotes || {})]))].sort();
}

function payrollSplitSnapshot(track) {
  const splits = Array.isArray(track.creatorSplits) ? track.creatorSplits : [];
  return splits.length > 1 ? { splits: splits.map(entry => ({ wallet: entry.wallet, shareBps: entry.shareBps })) } : {};
}

export function getWeeklyPlayHistory({ weeks = 12, now = Date.now(), wallet, linked, includeAllTime = false, calendar } = {}) {
  if (calendar === 'new-york') {
    const current = currentPayrollPeriod(now);
    const matches = airplayScope(wallet, linked);
    const history = payrollPeriods(weeks, now).map(period => {
      const tracks = _playlist.filter(matches)
        .filter(track => (track.payrollPlays?.[period.week] || 0) > 0 || Boolean(track.payrollVotes?.[period.week]))
        .map(track => ({ trackId: track.trackId, title: track.title, artist: track.uploader, wallet: track.mintRecipient || null,
          ipfsCid: track.ipfsCid || null, ...payrollSplitSnapshot(track),
          uploadedAt: track.addedAt || null, plays: track.payrollPlays?.[period.week] || 0, votes: track.payrollVotes?.[period.week] || 0,
          likes: track.likes || 0, dislikes: track.dislikes || 0 }));
      const startedAt = _playlist.map(track => track.payrollTrackingStartedAt).filter(Boolean).sort()[0] || new Date(now).toISOString();
      return { ...period, current: period.week === current.week, tracks, artists: [], accountingStartedAt: startedAt,
        ...(wallet && linked?.length ? { historyWallets: [wallet, ...linked] } : {}),
        partial: Date.parse(startedAt) > Date.parse(period.startAt), totalPlays: tracks.reduce((sum, track) => sum + track.plays, 0), trackCount: tracks.length };
    });
    if (includeAllTime) history.push(getAllTimePlayReport({ wallet, linked }));
    return history;
  }
  const current = getUtcWeekKey(new Date(now));
  const [year, weekNumber] = current.split('-W').map(Number);
  const monday = new Date(Date.UTC(year, 0, 4 + (weekNumber - 1) * 7));
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  const history = [];
  for (let offset = Math.max(1, Math.min(52, Number(weeks) || 12)) - 1; offset >= 0; offset--) {
    const start = new Date(monday);
    start.setUTCDate(start.getUTCDate() - offset * 7);
    const week = getUtcWeekKey(start);
    history.push({ ...getWeeklyPlayReport(week, { wallet }), current: week === current });
  }
  if (includeAllTime) history.push(getAllTimePlayReport({ wallet }));
  return history;
}

// ── Read helpers ──────────────────────────────────────────────────────────────

/** Return a shallow copy of the raw (unsorted) playlist. */
export function getPlaylist() {
  return [..._playlist];
}

/** Return unminted uploads belonging to one Discord user, newest first. */
export function getMintBacklog(uploaderId) {
  return _playlist
    .filter((track) => track.uploaderId === uploaderId && track.mintStatus !== 'minted')
    .sort((first, second) => Date.parse(second.addedAt) - Date.parse(first.addedAt));
}

/** Return owner-wallet mint requests, oldest first. */
export function getMintRequests() {
  return _playlist
    .filter((track) => track.mintStatus === 'requested')
    .sort((first, second) => Date.parse(first.mintRequestedAt) - Date.parse(second.mintRequestedAt));
}

export function getDevertAdsForWallet(address, campaigns = [], now = Date.now()) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address || '')) throw new Error('Invalid advertiser wallet');
  const owner = address.toLowerCase();
  return getPlaybackPlaylist().filter(track => track.isDevertAd === true && track.mintRecipient?.toLowerCase() === owner)
    .map(track => {
      const campaign = campaigns.find(item => item.advertiser?.toLowerCase() === owner &&
        item.audioURI === `ipfs://${track.ipfsCid}` && Date.parse(item.startedAt) <= now && now < Date.parse(item.expiresAt));
      const minted = track.mintStatus === 'minted' && track.tokenId != null;
      return {
        trackId: track.trackId,
        title: track.title,
        ipfsCid: track.ipfsCid,
        image: track.artworkCid || '',
        artworkCid: track.artworkCid || '',
        mediaType: track.mediaType || (track.videoUrl ? 'video/mp4' : ''),
        videoUrl: track.videoUrl || (track.mediaType === 'video/mp4' ? `ipfs://${track.ipfsCid}` : ''),
        filename: track.filename || '',
        mintStatus: minted ? 'minted' : 'pending',
        contentReview: track.contentReview,
        tokenId: minted ? String(track.tokenId) : null,
        state: campaign ? 'active' : minted ? 'ready' : 'pending',
        campaignId: campaign?.campaignId || null,
        expiresAt: campaign?.expiresAt || null,
        secondsRemaining: campaign ? Math.max(0, Math.ceil((Date.parse(campaign.expiresAt) - now) / 1000)) : 0,
      };
    }).sort((first, second) => first.title.localeCompare(second.title));
}

export function mergeDevertAdsForWallet(submittedAds = [], ownedAds = []) {
  const byCid = new Map();
  for (const ad of submittedAds) if (ad.ipfsCid) byCid.set(ad.ipfsCid, ad);
  for (const ad of ownedAds) {
    if (!ad.ipfsCid) continue;
    const previous = byCid.get(ad.ipfsCid);
    const previousId = /^\d+$/.test(String(previous?.tokenId || '')) ? BigInt(previous.tokenId) : -1n;
    const ownedId = /^\d+$/.test(String(ad.tokenId || '')) ? BigInt(ad.tokenId) : -1n;
    if (!previous || previous.mintStatus !== 'minted' || ownedId > previousId) byCid.set(ad.ipfsCid, ad);
  }
  return [...byCid.values()].sort((first, second) => first.title.localeCompare(second.title));
}

/**
 * Compute the playback weight for a track.
 * Formula: max(0.1, 1 + likes − dislikes × 0.5)
 *
 * A brand-new track has weight 1.0.
 * Each 👍 adds 1; each 👎 removes 0.5.  Minimum weight is 0.1 so even heavily
 * down-voted tracks still occasionally appear.
 *
 * @param {TrackEntry} track
 * @returns {number}
 */
export function getWeight(track) {
  return Math.max(0.1, 1.0 + track.likes - track.dislikes * 0.5);
}

/**
 * Return a weighted-random shuffled copy of the playlist.
 *
 * Uses repeated weighted reservoir sampling: at each step a track is drawn
 * with probability proportional to its weight and removed from the candidate
 * pool, producing a fully-ordered sequence where higher-rated tracks appear
 * earlier (and thus play sooner in each loop pass).
 *
 * @returns {TrackEntry[]}
 */
export function getWeightedShuffledPlaylist(now = Date.now()) {
  const eligible = getPlaybackPlaylist().filter(track => isEligibleRadioMusic(track) && !recordingDurationReason(track));
  if (eligible.length === 0) return [];

  // Build mutable candidate array with weights
  const candidates = eligible.map((track) => ({ track, weight: getWeight(track) }));
  const result = [];

  while (candidates.length > 0) {
    const totalWeight = candidates.reduce((sum, c) => sum + c.weight, 0);
    let rand = Math.random() * totalWeight;
    let chosen = candidates.length - 1; // fallback
    for (let i = 0; i < candidates.length; i++) {
      rand -= candidates[i].weight;
      if (rand <= 0) {
        chosen = i;
        break;
      }
    }
    result.push(candidates[chosen].track);
    candidates.splice(chosen, 1);
  }

  const fresh = result
    .map((track, index) => ({ track, index, addedAt: Date.parse(track.addedAt || 0) }))
    .filter((entry) => !entry.track.firstWeekBonusUsed && entry.addedAt > 0 && now >= entry.addedAt && now - entry.addedAt < NEW_TRACK_WINDOW_MS);
  for (const entry of fresh.sort((first, second) => second.index - first.index)) {
    const target = (entry.index + Math.floor(result.length / 2)) % result.length;
    result.splice(target, 0, { ...entry.track, firstWeekBonus: true });
  }
  return result;
}

/**
 * Return the top N tracks sorted by net score (likes − dislikes×0.5), descending.
 * @param {number} [n=10]
 * @returns {TrackEntry[]}
 */
export function getTopTracks(n = 10) {
  return [..._playlist]
    .filter(track => !track.isDevertAd)
    .sort((a, b) => getWeight(b) - getWeight(a))
    .slice(0, n);
}

/** The message ID of the most recently added track (for incremental backfill). */
export function getLatestMessageId() {
  const discordTracks = _playlist.filter(track => /^\d+$/.test(track.messageId || ''));
  if (discordTracks.length === 0) return null;
  // Messages with larger IDs are newer (Discord snowflake IDs are monotonically
  // increasing and sortable as BigInt).
  return discordTracks.reduce((latest, t) => {
    return BigInt(t.messageId) > BigInt(latest) ? t.messageId : latest;
  }, discordTracks[0].messageId);
}
