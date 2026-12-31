// js/radio-sync.js?v=20261108-live-audio-pilot — DecentBusking
// Mirrors the Discord JukeLoop voice channel in the Now Playing banner. New
// Discord uploads briefly take over the site radio for their first play, and
// archive selections mute the radio until the listener returns to it.

import { workerEnsProvider } from './ens-client.mjs?v=20261016-ens-worker';
import { resolveCreatorENS } from './creator-profile-data.mjs?v=20261030-ad-cutoff';
import { formatUsdcUnits as _formatUsdcUnits } from './usdc-format.mjs?v=20261017-mercury-release';
import { sendRadioVote as sharedRadioVote, radioListenerId, radioMediaUrl, readRadioState, readRadioMediaBlob } from './radio-client.mjs?v=20261123-wallet-votes';
import { createRadioAdTransition } from './radio-ad-transition.mjs?v=20261030-ad-cutoff';
import { DEVERT_MAX_AD_SECONDS } from './devert-scheduler.mjs';
import { createLiveAudioListener, createLiveAudioFaultSlate } from './live-audio-client.mjs';
import { createLivePublisherPresence } from './live-publisher-presence.mjs?v=20261114-monitor-mix';
import { createPublicBroadcastListener, getAudibleBroadcast } from './public-broadcast-client.mjs?v=20261125-song-tail';
import { createPublicRadioVideo } from './public-radio-video.mjs?v=20261231-video-preload';
import { renderWalletAddress } from './fund-display.mjs?v=20261024-djuke-labels';
import { LONG_FORM_SLOT_SECONDS, LONG_FORM_FADE_SECONDS } from './djuke-longform.mjs';

const POLL_MS = 8_000;
const FADE_IN_MS = 600;
const PREVIEW_MS = 30_000;
const DRIFT_TOLERANCE_S = 8;
const LOAD_TIMEOUT_MS = 20_000;
const GATEWAY_RETRY_TIMEOUT_MS = 5_000;
const RADIO_LOAD_MAX_ATTEMPTS = 3;
const RADIO_LOAD_RETRY_MS = 15_000;
let _liveAudioListener = null, _liveAudioActive = false, _liveAudioPolicy = null;
let _publisherPresence = null, _stopPublisherWatch = null, _liveReturnSuppressed = false, _liveReturnProtectionError = '';
const SELF_RETURN_MESSAGE = 'Your public live return is muted while you publish from this browser. Use your headphone/direct monitor; other listeners still hear you.';
let _liveFaultSlate = null, _lastLiveFault = null;
let _publicBroadcastListener = null, _publicBroadcastActive = false;
let _publicBroadcastStateUrl = null;
let _publicBroadcastStateStamp = 0, _publicBroadcastStateProgressAt = 0;
// After a song ends, poll quickly so the next one starts right after the JukeLoop changeover gap.
const HANDOFF_POLL_MS = 750;
const HANDOFF_WINDOW_MS = 30_000;
// While the server is still between songs, a finished listener keeps waiting to start the next one from 0:00.
const HANDOFF_IDLE_WINDOW_MS = 5 * 60_000;
// Continuous listeners start each new song from 0:00 unless they have fallen this far behind.
const CONTINUOUS_START_MAX_S = 45;
// One upcoming file is buffered in memory; larger files stream normally.
const PRELOAD_MAX_BYTES = 80 * 1024 * 1024;
const PRELOAD_WAIT_MS = 10_000;
// A broadcast video waits this long for its almost-finished download before streaming instead.
const PUBLIC_VIDEO_PRELOAD_WAIT_MS = 3_000;

let _audio, _labelEl, _sponsorEl, _titleEl, _artistEl, _activityEl, _adCountdownEl, _playBtn, _radioBtn;
let _audioPlayer, _videoPlayer, _videoStage, _videoToggle;
let _publicRadioVideo, _publicRadioVideoActive = false;
let _videoHidden = false;
const _sponsorEnsCache = new Map();
const _sponsorEnsPending = new Map();
let _artistGeneration = 0;

function _notifyRadioSourceMode() {
  if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent('radio-source-mode-change', { detail: _mode }));
}

// Mute state for archive listens (previews and purchased plays), separate from the radio mute.
let _archiveMuted = false;

function _notifyArchiveMute() {
  if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent('dbusk-archive-mute', { detail: { muted: _archiveMuted } }));
}

export function setArchiveMuted(muted) {
  _archiveMuted = Boolean(muted);
  _applyRadioVolume();
  _notifyArchiveMute();
}

/** Silences the website radio while something else on the page has the sound; the stream stays connected at the
 *  live edge. Each source holds on its own, so one letting go never talks over another. */
export function setRadioHold(source, on) {
  if (on) _radioHolds.add(source); else _radioHolds.delete(source);
  _applyRadioVolume();
}
export function setWatchPartyHold(on) {
  setRadioHold('watch-party', on);
}

export function archiveMuted() {
  return _archiveMuted;
}

function _shortAddress(address) {
  const value = String(address || '');
  return value.length > 10 ? `${value.slice(0, 6)}…${value.slice(-4)}` : value;
}

export function formatRadioSponsor(sponsor, ensName = '') {
  if (!sponsor) return null;
  const name = ensName || _shortAddress(sponsor.wallet);
  if (sponsor.kind === 'djuke') {
    return {
      text: `💸 DJuke · bumped by ${name} · ${_formatUsdcUnits(sponsor.amountUnits)} USDC`,
      title: `Paid by ${sponsor.wallet}`,
    };
  }
  if (sponsor.kind === 'devert') {
    return {
      text: `📣 DeVert ad · sponsored by ${name}`,
      title: `Sponsored by ${sponsor.wallet}`,
    };
  }
  return null;
}

async function _resolveSponsorName(wallet) {
  const key = String(wallet || '').toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(key)) return null;
  if (_sponsorEnsCache.has(key)) return _sponsorEnsCache.get(key);
  if (_sponsorEnsPending.has(key)) return _sponsorEnsPending.get(key);
  const provider = workerEnsProvider;
  const task = (async () => {
    try {
      const profile = await resolveCreatorENS(wallet, provider);
      const name = profile?.name || null;
      if (name) _sponsorEnsCache.set(key, name);
      return name;
    } catch {
      return null;
    } finally {
      provider.destroy?.();
    }
  })().finally(() => _sponsorEnsPending.delete(key));
  _sponsorEnsPending.set(key, task);
  return task;
}

function _renderSponsorTag(sponsor) {
  if (!_sponsorEl) return;
  if (!sponsor) {
    _sponsorEl.hidden = true;
    _sponsorEl.removeAttribute('data-creator');
    _sponsorEl.removeAttribute('title');
    _sponsorEl.textContent = '';
    return;
  }
  const key = String(sponsor.wallet || '').toLowerCase();
  const sponsorText = formatRadioSponsor(sponsor, _sponsorEnsCache.get(key) || '');
  if (!sponsorText) return _renderSponsorTag(null);
  _sponsorEl.hidden = false;
  _sponsorEl.classList.remove('hidden');
  _sponsorEl.dataset.creator = sponsor.wallet;
  _sponsorEl.textContent = sponsorText.text;
  _sponsorEl.title = sponsorText.title;
  void _resolveSponsorName(sponsor.wallet).then((name) => {
    if (name && _sponsorEl?.dataset?.creator === sponsor.wallet) _renderSponsorTag(sponsor);
  });
}

function _renderVideo() {
  const videoActive = _videoPlayer && (_audio === _videoPlayer || _publicRadioVideoActive);
  if (_videoStage) _videoStage.hidden = !videoActive || _videoHidden;
  if (_videoToggle) {
    _videoToggle.classList.toggle('hidden', !videoActive);
    _videoToggle.setAttribute('aria-pressed', String(videoActive && !_videoHidden));
    _videoToggle.setAttribute('aria-label', _videoHidden ? 'Show video' : 'Hide video');
    _videoToggle.title = _videoHidden ? 'Show video' : 'Hide video';
  }
}

function _onPause(event) {
  if (_liveAudioActive) return;
  if (_publicBroadcastActive && event?.target === _videoPlayer) return;
  if (_suppressPauseStop) {
    _suppressPauseStop = false;
    return;
  }
  if (event?.target && event.target !== _audio && event?.target !== _videoPlayer) return;
  if (!_audio?.paused && !_videoPlayer?.paused) return;
  _broadcastNowPlayingStopped('paused');
}

/** @type {'radio'|'takeover'|'archive'} */
let _mode = 'radio';
let _archiveSession = null;
let _radio = null;
let _activeShowId = null;
let _radioReachable = true;
let _loadedPlayId = null;
let _radioLoadFailure = null;
let _seen = null;
let _seenSince = 0;
const _takeoverQueue = [];
let _takeover = null;
let _burst = false;
let _blocked = false;
let _switchToken = 0;
let _pollTimer = null;
let _listenerId = null;
let _voteButtons = [];
let _voteStatusEl;
let _voteNetEl;
let _voteNet = null;
let _voteNetPlayId = null;
let _voteNetRequest = 0;
let _voteNetRendered = null;
let _voteNetRenderedPlayId = null;
let _votePending = false;
let _votingPlayId = null;
const _votedPlays = new Map();
let _radioVolume = 1;
let _radioMuted = false;
let _devertListenMode = 'radio';
let _fadeLevel = 0;
let _fadeNextRadioSwitch = false;
let _muteBtn, _volumeInput, _volumeDial;
let _nowPlayingBroadcastKey = null;
let _nowPlayingBroadcastDetail = null;
let _suppressPauseStop = false;
let _radioState = null;
let _upNext = null;
/** Set when a radio song played to its end, so the next song starts from its beginning. */
let _radioHandoff = null;
/** The single in-memory preload of the published next radio item. */
let _preload = null;
/** The audible broadcast video waiting for its preload to finish: { cid, since }. */
let _publicVideoWait = null;
let _activeBlobUrl = null;
const _transitionLog = [];
let _radioAd = null;
let _longFormFade = 1;
let _endedRadioAdPlayId = null;
let _adTransition = null;
let _adExitTransition = null;

const _radioHolds = new Set();

function _applyRadioVolume() {
  const radioSilent = _radioMuted || _radioHolds.size > 0;
  if (radioSilent) _liveFaultSlate?.stop();
  _adTransition?.setVolume(_mode === 'radio' && !radioSilent ? _radioVolume : 0);
  if (!_audio) return;
  _audio.muted = _mode === 'archive' ? _archiveMuted : radioSilent;
  _audio.volume = _fadeLevel * (_mode === 'archive' ? 1 : _radioVolume * _longFormFade);
}

function _broadcastNowPlaying(detail) {
  if (typeof document === 'undefined' || !document?.dispatchEvent) return;
  const key = [
   detail?.playId || '',
   detail?.trackId || '',
   detail?.audioUrl || '',
   detail?.title || '',
   detail?.artist || '',
   detail?.ipfsCid || '',
   detail?.source || '',
  ].join('|');
  if (key === _nowPlayingBroadcastKey) return;
  const CustomEventCtor = globalThis.CustomEvent || document.defaultView?.CustomEvent;
  if (!CustomEventCtor) return;
  _nowPlayingBroadcastKey = key;
  _nowPlayingBroadcastDetail = detail ? { ...detail } : null;
  document.dispatchEvent(new CustomEventCtor('dbusk-now-playing', {
   detail,
  }));
  _renderSponsorTag(detail?.source === 'radio' ? detail.sponsor || null : null);
}

function _broadcastNowPlayingStopped(reason = 'stopped') {
  if (typeof document === 'undefined' || !document?.dispatchEvent) return;
  const CustomEventCtor = globalThis.CustomEvent || document.defaultView?.CustomEvent;
  if (!CustomEventCtor) return;
  const detail = _nowPlayingBroadcastDetail ? { ..._nowPlayingBroadcastDetail, reason } : null;
  _nowPlayingBroadcastKey = null;
  _nowPlayingBroadcastDetail = null;
  _renderSponsorTag(null);
  document.dispatchEvent(new CustomEventCtor('dbusk-now-playing-stopped', { detail }));
}

function _cloneRadioState(state) {
  if (!state) return null;
  const countdown = state.mainRadioAdCountdown;
  return {
    ...state,
    mainRadioAdCountdown: countdown ? { ...countdown,
      paidQueue: countdown.paidQueue ? { ...countdown.paidQueue } : countdown.paidQueue,
      activeShow: countdown.activeShow ? { ...countdown.activeShow } : countdown.activeShow } : null,
  };
}

function _broadcastRadioState() {
  if (typeof document === 'undefined' || !document?.dispatchEvent) return;
  const CustomEventCtor = globalThis.CustomEvent || document.defaultView?.CustomEvent;
  if (!CustomEventCtor) return;
  document.dispatchEvent(new CustomEventCtor('dbusk-radio-state', { detail: getRadioStateSnapshot() }));
}

function _setRadioState(state) {
  _radioState = _cloneRadioState(state);
  _broadcastRadioState();
  _renderMainRadioAdCountdown();
}

export function getRadioStateSnapshot() {
  const state = _cloneRadioState(_radioState);
  if (state?.publicBroadcast?.selected) {
    const audible = getAudibleBroadcast();
    state.publicBroadcast = { ...state.publicBroadcast, audible };
    if (!audible?.program.live || audible.program.bookingId !== state.liveAudio?.bookingId) {
      state.liveAudio = { configured: true, phase: 'unavailable', status: 'BUFFERED',
        reason: 'Listener signals pause while buffered audio differs from the current studio act' };
    }
  }
  return state;
}

export function formatMainRadioAdCountdown(countdown, { disconnected = false, compact = false } = {}) {
  if (disconnected) return 'Main radio ad: disconnected';
  if (!countdown) return 'Main radio ad: scheduling unavailable';
  const paid = countdown.paidQueue;
  const protectedShow = ['weekly_top10', 'live_performance', 'watch_party'].includes(countdown.activeShow?.type);
  if (countdown.status !== 'playing' && paid?.pendingCount > 0) {
    const queued = `${paid.pendingCount} paid ad${paid.pendingCount === 1 ? '' : 's'} queued`;
    if (protectedShow) return `${queued} · deferred during ${countdown.activeShow.label || 'this show'}`;
    if (paid.playbackReady === false) return `${queued} · delayed: ${paid.reason || 'paid playback unavailable'}`;
    if (paid.immediateCount > 0) return `${queued} · next ad after this song`;
    const timing = formatMainRadioAdCountdown({ ...countdown, paidQueue: null }, { compact });
    return `${queued} · ${timing}`;
  }
  if (paid?.unavailable && countdown.status !== 'playing') return `Paid ad queue unavailable · ${paid.reason}`;
  if (countdown.status === 'countdown' && Number.isSafeInteger(countdown.remainingSongs)) {
    const songs = countdown.remainingSongs;
    if (compact) {
      const afterCurrent = Math.max(0, songs - (countdown.includesCurrentSong ? 1 : 0));
      if (afterCurrent === 0) return 'next ad after this song';
      if (afterCurrent === 1) return 'next ad after next song';
      return `next ad after ${afterCurrent} more songs`;
    }
    return `Main radio ad: Next advert after ${songs} more song${songs === 1 ? '' : 's'}${countdown.includesCurrentSong ? ' (current song counted)' : ' (current song not counted)'}`;
  }
  if (countdown.status === 'up_next') return compact ? 'next ad after this song' : 'Main radio ad: Advert up next';
  if (countdown.status === 'playing') return compact ? 'ad playing now' : 'Main radio ad: Advert playing now';
  if (countdown.status === 'paused') return `Main radio ad: Deferred during ${countdown.activeShow?.label || countdown.reason || 'this show'}`;
  if (countdown.status === 'none') return 'Main radio ad: No eligible campaign available';
  if (countdown.status === 'unavailable' && countdown.reason === 'disconnected') return 'Main radio ad: disconnected';
  if (countdown.status === 'unavailable' && /worker gas/i.test(countdown.reason || '')) return 'Ad reporting paused – worker gas low';
  if (countdown.status === 'unavailable') return `Main radio ad: unavailable${countdown.reason ? ` (${countdown.reason})` : ''}`;
  return 'Main radio ad: scheduling unavailable';
}

function _renderMainRadioAdCountdown() {
  if (!_adCountdownEl) return;
  if (_radioState?.publicBroadcast?.selected && _mode === 'radio') {
    _adCountdownEl.textContent = '';
    return;
  }
  const disconnected = _radioState?.mainRadioAdCountdown?.reason === 'disconnected';
  const text = formatMainRadioAdCountdown(_radioState?.mainRadioAdCountdown, { disconnected, compact: true });
  if (_adCountdownEl.textContent !== text) _adCountdownEl.textContent = text;
}

function _pauseAudio() {
  if (!_audio) return;
  _suppressPauseStop = true;
  _audio.pause();
  setTimeout(() => { if (_suppressPauseStop) _suppressPauseStop = false; }, 0);
}

function _renderAudioControls() {
  if (_muteBtn) {
    const silent = _radioMuted || _radioVolume === 0;
    _muteBtn.setAttribute('aria-pressed', String(silent));
    _muteBtn.setAttribute('aria-label', silent ? 'Unmute DBusk radio' : 'Mute DBusk radio');
    _muteBtn.title = silent ? 'Unmute DBusk radio' : 'Mute DBusk radio';
    _muteBtn.querySelector('[data-volume-on]').hidden = silent;
    _muteBtn.querySelector('[data-volume-off]').hidden = !silent;
  }
  if (_volumeInput) {
    _volumeInput.value = String(Math.round(_radioVolume * 100));
    _volumeInput.setAttribute('aria-valuetext', `${_volumeInput.value}%`);
  }
  if (_volumeDial) {
    _volumeDial.style.setProperty('--volume-angle', `${-135 + _radioVolume * 270}deg`);
    _volumeDial.title = `DBusk radio volume: ${Math.round(_radioVolume * 100)}%`;
  }
}

function _saveAudioPreferences() {
  try {
    localStorage.setItem('decentbusking:radio-audio:v1', JSON.stringify({
      volume: _radioVolume, muted: _radioMuted,
    }));
  } catch {}
  _applyRadioVolume();
  _renderAudioControls();
}

function _setRadioVolume(value) {
  if (!Number.isFinite(value)) return;
  _radioVolume = Math.max(0, Math.min(1, value));
  if (_radioVolume > 0) _radioMuted = false;
  _saveAudioPreferences();
}

function _initAudioControls() {
  try {
    const saved = JSON.parse(localStorage.getItem('decentbusking:radio-audio:v1') || 'null');
    if (saved && Number.isFinite(saved.volume)) _radioVolume = Math.max(0, Math.min(1, saved.volume));
    _radioMuted = saved?.muted === true;
  } catch {}
  _muteBtn = document.getElementById('radio-mute');
  _volumeInput = document.getElementById('radio-volume');
  _volumeDial = document.getElementById('radio-volume-dial');
  _muteBtn?.addEventListener('click', () => {
    if (_radioMuted || _radioVolume === 0) {
      _radioMuted = false;
      if (_radioVolume === 0) _radioVolume = 0.5;
    } else _radioMuted = true;
    _saveAudioPreferences();
  });
  _volumeInput?.addEventListener('input', () => _setRadioVolume(Number(_volumeInput.value) / 100));
  let drag;
  _volumeDial?.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    drag = { pointerId: event.pointerId, y: event.clientY, volume: _radioVolume };
    _volumeDial.setPointerCapture(event.pointerId);
    _volumeInput.focus();
    event.preventDefault();
  });
  _volumeDial?.addEventListener('pointermove', (event) => {
    if (drag?.pointerId === event.pointerId) _setRadioVolume(drag.volume + (drag.y - event.clientY) / 120);
  });
  _volumeDial?.addEventListener('lostpointercapture', () => { drag = null; });
  _renderAudioControls();
  _applyRadioVolume();
}

export async function sendRadioVote({ radioUrl, playId, voterId, vote, pass = null, fetchImpl = fetch }) {
  return sharedRadioVote({ radioUrl, playId, voterId, vote, pass, fetchImpl });
}

// Wallet-tagged votes: one free signature per 7 days; declining keeps the vote anonymous.
async function _walletVotePass(voterId) {
  const wallet = globalThis.window?._wallet;
  if (!wallet?.address || !wallet?.signer) return null;
  try {
    const { ensureVotePass } = await import('./vote-pass.mjs?v=20261123-wallet-votes');
    return await ensureVotePass({ wallet: wallet.address, signer: wallet.signer, listener: voterId,
      origin: location.origin, storage: localStorage, session: sessionStorage,
      onSign: () => { if (_voteStatusEl) _voteStatusEl.textContent = '✍️ One free signature tags your votes for 7 days'; } });
  } catch {
    return null;
  }
}

function _anonymousListenerId() {
  if (_listenerId) return _listenerId;
  let storage;
  try { storage = localStorage; } catch {}
  _listenerId = radioListenerId(storage);
  return _listenerId;
}

function _restoreVotes() {
  try {
    const votes = JSON.parse(localStorage.getItem(`decentbusking:votes:v1:${_radioUrl()}`) || '[]');
    if (!Array.isArray(votes)) return;
    for (const entry of votes.slice(-100)) {
      if (Array.isArray(entry) && typeof entry[0] === 'string' && (entry[1] === 1 || entry[1] === -1)) {
        _votedPlays.set(entry[0], entry[1]);
      }
    }
  } catch {}
}

async function _refreshVoteNet() {
  if (!_voteNetEl) return;
  const request = ++_voteNetRequest;
  const playId = _radio?.playId;
  if (_voteNetPlayId !== playId) _voteNet = null;
  _voteNetPlayId = playId;
  if (!playId || !_radioReachable) {
    _voteNet = null;
    _renderVoting();
    return;
  }
  if (_radio.isDevert) {
    const valid = tally => Number.isSafeInteger(tally?.up) && tally.up >= 0 &&
      Number.isSafeInteger(tally?.down) && tally.down >= 0 && tally.net === tally.up - tally.down;
    const tally = valid(_radio.adVotes?.campaign) ? _radio.adVotes.campaign : _radio.adVotes;
    _voteNet = valid(tally) ? tally.net : null;
    _renderVoting();
    return;
  }
  const trackId = _radio.trackId;
  _renderVoting();
  try {
    const url = new URL(_radioUrl());
    url.pathname = '/api/radio/history';
    url.search = '?weeks=1&calendar=new-york';
    const response = await fetch(url.href, { cache: 'no-store', signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const history = await response.json();
    const report = history.weeks?.find(entry => entry.current);
    if (!Array.isArray(report?.tracks) || !trackId) throw new Error('Weekly vote totals unavailable');
    const track = report.tracks.find(entry => entry.trackId === trackId);
    const net = track ? track.votes : 0;
    if (!Number.isSafeInteger(net)) throw new Error('Invalid net vote total');
    if (request === _voteNetRequest && _radio?.playId === playId) _voteNet = net;
  } catch (error) {
    if (request === _voteNetRequest && _radio?.playId === playId) {
      _voteNet = null;
      console.warn('[radio] Could not refresh net votes:', error.message);
    }
  }
  _renderVoting();
}

function _renderVoteNetValue(net, playId) {
  const number = _voteNetEl.querySelector?.('[data-vote-number]') || _voteNetEl;
  const effects = _voteNetEl.querySelector?.('[data-vote-effects]');
  const changed = net !== _voteNetRendered || playId !== _voteNetRenderedPlayId;
  if (!changed) return;
  const previous = _voteNetRendered;
  const samePlay = playId === _voteNetRenderedPlayId;
  number.textContent = net === null ? '—' : net > 0 ? `+${net}` : String(net);
  effects?.replaceChildren();
  const trend = samePlay && net !== null && previous !== null ? Math.sign(net - previous) : 0;
  if (_voteNetEl.dataset) _voteNetEl.dataset.trend = trend > 0 ? 'up' : trend < 0 ? 'down' : '';
  if (trend && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    if (effects) {
      const symbols = trend > 0 ? ['♪', '♫', '🎵', '♪'] : ['🕳️'];
      symbols.forEach((symbol, index) => {
        const particle = effects.ownerDocument.createElement('span');
        particle.textContent = symbol;
        particle.style.setProperty('--note-x', `${(index - 1.5) * 20}px`);
        particle.style.setProperty('--note-delay', `${index * 70}ms`);
        effects.appendChild(particle);
      });
    }
    number.getAnimations?.().forEach(animation => animation.cancel());
    number.animate?.(trend > 0
      ? [{ transform: 'translateY(0)' }, { transform: 'translateY(-10px) scale(1.18)' }, { transform: 'translateY(0)' }]
      : [{ transform: 'translateY(0)', opacity: 1 }, { transform: 'translateY(15px) scale(.45)', opacity: 0, offset: .55 },
        { transform: 'translateY(-5px) scale(.8)', opacity: 0, offset: .56 }, { transform: 'translateY(0)', opacity: 1 }],
    { duration: trend > 0 ? 850 : 1100, easing: 'ease-out' });
  }
  _voteNetRendered = net;
  _voteNetRenderedPlayId = playId;
}

function _renderVoting() {
  if (_voteNetEl) {
    const available = _mode === 'radio' && _devertListenMode === 'radio' && _radioReachable &&
      _voteNetPlayId === _radio?.playId && Number.isSafeInteger(_voteNet);
    _renderVoteNetValue(available ? _voteNet : null, _radio?.playId);
    const scope = !_radio?.isDevert ? 'this week' : _radio.adVotes?.campaign ? 'across all plays of this advert' : 'this advert play';
    _voteNetEl.setAttribute('aria-label', available ? `${_voteNet} net votes ${scope}` : 'Net votes unavailable');
    _voteNetEl.title = available ? `Net votes ${scope} (upvotes minus downvotes)` : 'Live net votes unavailable';
  }
  if (!_voteButtons.length) return;
  const playId = _radio?.playId || null;
  const active = _mode === 'radio' && _devertListenMode === 'radio' && _radioReachable && playId && _radio?.ipfsCid;
  const choice = _votedPlays.get(playId);
  if (_votingPlayId !== playId) {
    _votingPlayId = playId;
    if (_voteStatusEl) _voteStatusEl.textContent = '';
  }
  for (const button of _voteButtons) {
    button.disabled = !active || _votePending || choice !== undefined;
    button.setAttribute('aria-pressed', String(choice === Number(button.dataset.radioVote)));
  }
}

async function _castRadioVote(vote) {
  const playId = _radio?.playId;
  if (_mode !== 'radio' || !playId || _votePending || _votedPlays.has(playId)) return;
  _votePending = true;
  _renderVoting();
  try {
    const voterId = _anonymousListenerId();
    const pass = await _walletVotePass(voterId);
    const result = await sendRadioVote({ radioUrl: _radioUrl(), playId, voterId, vote, pass });
    if (result.playId !== playId || (result.vote !== 1 && result.vote !== -1)) throw new Error('Invalid vote response');
    if (result.passError && globalThis.window?._wallet?.address) {
      void import('./vote-pass.mjs?v=20261123-wallet-votes').then(m => m.forgetVotePass(window._wallet.address, localStorage)).catch(() => {});
    }
    _votedPlays.set(playId, result.vote);
    while (_votedPlays.size > 100) _votedPlays.delete(_votedPlays.keys().next().value);
    try { localStorage.setItem(`decentbusking:votes:v1:${_radioUrl()}`, JSON.stringify([..._votedPlays])); } catch {}
    if (_radio?.playId === playId && _voteStatusEl) _voteStatusEl.textContent = '';
    document.dispatchEvent(new CustomEvent('dbusk-radio-vote-recorded', { detail: { playId, vote: result.vote, wallet: result.wallet || '' } }));
    void import('./inviter-prompt.mjs?v=20261125-inviter').then(m => m.maybePromptInviter({ source: 'vote' })).catch(() => {});
    if (_radio?.playId === playId) {
      if (_radio.isDevert) {
        // Advert totals arrive with the radio snapshot, not the weekly music chart.
        await _poll();
      } else {
        await _refreshVoteNet();
      }
    }
  } catch (error) {
    if (_radio?.playId === playId && _voteStatusEl) _voteStatusEl.textContent = error.message;
  } finally {
    _votePending = false;
    _renderVoting();
  }
}

/** Active archive listen session id, or null while the radio or a takeover is playing. */
export function archiveSessionId() {
  return _mode === 'archive' ? _archiveSession?.id ?? null : null;
}

export function archiveMedia() {
  return _mode === 'archive' ? _audio : null;
}

export function initRadioSync() {
  _audio = document.getElementById('audio-player');
  _audioPlayer = _audio;
  _videoPlayer = document.getElementById('radio-video-player');
  _videoStage = document.getElementById('radio-video-stage');
  _videoToggle = document.getElementById('radio-video-toggle');
  _labelEl = document.getElementById('now-playing-label');
  _sponsorEl = document.getElementById('now-playing-sponsor');
  _titleEl = document.getElementById('now-playing-title');
  _artistEl = document.getElementById('now-playing-artist');
  _adCountdownEl = document.getElementById('radio-ad-countdown');
  _activityEl = document.getElementById('radio-activity');
  _playBtn = document.getElementById('now-playing-play-btn');
  _radioBtn = document.getElementById('now-playing-radio-btn');
  if (!_audio || !_radioUrl()) return;
  let publicVideoNotice = '';
  if (_videoPlayer) {
    _publicRadioVideo = createPublicRadioVideo({
      video: _videoPlayer, mediaUrl: _publicVideoUrl,
      releaseMediaUrl: url => { if (url.startsWith('blob:')) URL.revokeObjectURL(url); },
      onActive: active => {
        _publicRadioVideoActive = active;
        if (active) publicVideoNotice = '';
        _renderVideo();
      },
      onError: message => { publicVideoNotice = message; },
    });
  }
  _publisherPresence = createLivePublisherPresence({ serviceUrl: _radioUrl().replace(/\/api\/radio$/, '') });
  _stopPublisherWatch?.();
  _stopPublisherWatch = _publisherPresence.watch(() => {
    if (_applyPublicBroadcastState()) return;
    if (_radioState?.liveAudio) _applyLiveAudioState(_radioState.liveAudio);
  });
  _publicBroadcastListener = createPublicBroadcastListener({
    audio: _audioPlayer, serviceUrl: _radioUrl().replace(/\/api\/radio$/, ''),
    onStatus: ({ blocked, failed, playing, reason }) => {
      if (!_publicBroadcastActive) return;
      const audible = playing && !blocked && !failed ? getAudibleBroadcast() : null;
      if (!audible || audible.program.mediaType !== 'video/mp4') publicVideoNotice = '';
      _publicRadioVideo?.update(audible);
      _setActivity(publicVideoNotice || reason || '');
      _playBtn?.classList.toggle('hidden', !blocked && !failed);
    },
    onProgram: program => {
      if (!_publicBroadcastActive) return;
      publicVideoNotice = '';
      _radio = program.live ? null : { ...program, uploader: program.artist };
      _setLabel(program.live ? '🔴 Live broadcast · buffered' : '📻 Radio broadcast · buffered');
      _setTrack(program.title, program.artist);
      _renderSponsorTag(null);
      _renderVoting();
      _broadcastNowPlaying({ ...program, source: 'radio',
        audioUrl: _radioState?.publicBroadcast?.url || '', mediaType: 'application/vnd.apple.mpegurl' });
      _broadcastRadioState();
    },
  });
  _liveAudioListener = createLiveAudioListener({
    audio: _audioPlayer, serviceUrl: _radioUrl().replace(/\/api\/radio$/, ''),
    onStatus: ({ status, blocked, reason }) => {
      if (!_liveAudioActive || _liveAudioPolicy?.mode !== 'live' || _liveReturnSuppressed) return;
      _setLabel(`${status === 'ON-AIR' ? '🔴' : '⏳'} ${status} · Live audio`);
      _setActivity(_liveReturnProtectionError || reason || (status === 'ON-AIR' ? 'Live audio through the website radio'
        : 'Retrying the live feed. The server recovery deadline applies (15 seconds by default, plus any explicit producer hold).'));
      _playBtn?.classList.toggle('hidden', !blocked);
    },
  });
  _initAudioControls();
  _voteButtons = [...document.querySelectorAll('[data-radio-vote]')];
  _voteStatusEl = document.getElementById('radio-vote-status');
  _voteNetEl = document.getElementById('radio-vote-net');
  _restoreVotes();
  _voteButtons.forEach((button) => button.addEventListener('click', () => _castRadioVote(Number(button.dataset.radioVote))));
  _renderVoting();

  _audio.addEventListener('ended', _onEnded);
  _audio.addEventListener('pause', _onPause);
  _videoPlayer?.addEventListener('pause', _onPause);
  _videoPlayer?.addEventListener('ended', _onEnded);
  _audio.addEventListener('timeupdate', _checkRadioAdLimit);
  _videoPlayer?.addEventListener('timeupdate', _checkRadioAdLimit);
  document.addEventListener('visibilitychange', _checkRadioAdLimit);
  document.addEventListener('dbusk:radio-hold', event => setRadioHold(String(event.detail.source), event.detail.on === true));
  _videoToggle?.addEventListener('click', () => { _videoHidden = !_videoHidden; _renderVideo(); });
  _playBtn?.addEventListener('click', _unlock);
  _radioBtn?.addEventListener('click', returnToRadio);
  _renderSponsorTag(null);

  _setLabel('📻 Live on JukeLoop');
  _setActivity('⏳ Tuning in to the Discord JukeLoop…');
  _renderMainRadioAdCountdown();
  _poll();
}

function _mediaTypeForTrack(track = {}) {
  return (track.videoUrl || track.mediaType === 'video/mp4')
    ? 'video/mp4'
    : track.mediaType || _mimeType(track.filename || '') || '';
}

export function canSetDevertListenMode() {
  return _mode === 'radio';
}

export function setDevertListenMode(mode) {
  if (_liveAudioActive && mode === 'ads-only') return false;
  if (!['radio', 'ads-only'].includes(mode)) return false;
  if (mode === 'ads-only' && _mode !== 'radio') return false;
  if (_devertListenMode === mode) return true;
  const returningToRadio = mode === 'radio' && _devertListenMode === 'ads-only';
  _devertListenMode = mode;
  _radioHandoff = null;
  _maybePreload();
  if (_mode !== 'radio') return mode === 'radio';
  _loadedPlayId = null;
  if (mode === 'ads-only') {
    if (_publicBroadcastActive) {
      _publicRadioVideo?.stop();
      _publicBroadcastListener?.stop(); _publicBroadcastActive = false;
    }
    _setLabel('🎟️ DVert Ads Only');
    _fadeMainRadioOut();
    _setTrack('Ads Only', '');
    _setActivity('Listening to VertLoop');
  } else if (_takeoverQueue.length) {
    _fadeNextRadioSwitch = returningToRadio;
    _startNextTakeover();
  } else {
    _fadeNextRadioSwitch = returningToRadio;
    _syncRadio('📻 Back in sync with the Discord JukeLoop');
  }
  _renderVoting();
  return true;
}

/** Play a user-selected archive track; the radio stays muted until returnToRadio(). */
export function playArchiveTrack({ title, artist, audioUrl, mediaType, nft = null, sessionId = null, onEnded = null }) {
  if (!_audio) return;
  if (_publicBroadcastActive) {
    _publicRadioVideo?.stop();
    _publicBroadcastListener?.stop(); _publicBroadcastActive = false;
  }
  if (_liveAudioActive) {
    _liveAudioActive = false; void _liveAudioListener?.disconnect(); _liveFaultSlate?.stop();
  }
  _archiveSession = { id: sessionId, onEnded };
  _radioHandoff = null;
  if (_takeover) _takeoverQueue.unshift(_takeover.track);
  _clearTakeover();
  _burst = _takeoverQueue.length > 1;
  _mode = 'archive';
  _maybePreload();
  if (_archiveMuted) setArchiveMuted(false);
  _notifyRadioSourceMode();
  _renderVoting();
  _loadedPlayId = null;
  _setLabel('🎧 From the Archive');
  _radioBtn?.classList.remove('hidden');
  _setActivity('🎧 Playing from the archive — the radio is muted here');
  _switchTo({
    title,
    artist,
    url: audioUrl,
    mime: mediaType || _mimeType(audioUrl),
    nowPlaying: {
      source: 'archive',
      nft,
      title,
      artist,
      audioUrl,
      mediaType: mediaType || _mimeType(audioUrl),
      videoUrl: nft?.videoUrl || (mediaType === 'video/mp4' ? audioUrl : ''),
    },
  });
}

export function returnToRadio() {
  if (_mode !== 'archive') return;
  _stopAudio();
  _audio.removeAttribute('src');
  _audio.querySelectorAll('source').forEach(source => source.remove());
  _audio.load();
  _archiveSession = null;
  _radioBtn?.classList.add('hidden');
  _mode = 'radio';
  _notifyRadioSourceMode();
  _loadedPlayId = null;
  if (_takeoverQueue.length) _startNextTakeover();
  else _syncRadio('📻 Back in sync with the Discord JukeLoop');
  _renderVoting();
}

// ── Polling ───────────────────────────────────────────────────────────────

function _radioUrl() {
  const cfg = window.DecentConfig || {};
  const base = (cfg.ipfsUploadServiceUrl || '').replace(/\/$/, '');
  return base ? `${base}/api/radio` : '';
}

async function _poll() {
  clearTimeout(_pollTimer);
  try {
    const fromCdn = !!_publicBroadcastStateUrl;
    const state = await readRadioState({ radioUrl: _publicBroadcastStateUrl || _radioUrl() });
    const broadcast = state.publicBroadcast;
    _publicBroadcastStateUrl = null;
    if (broadcast?.selected && broadcast.stateUrl) {
      const stateUrl = new URL(broadcast.stateUrl), mediaUrl = new URL(broadcast.url);
      if (stateUrl.protocol !== 'https:' || stateUrl.origin !== mediaUrl.origin ||
          stateUrl.pathname !== mediaUrl.pathname.replace(/index\.m3u8$/, 'state.json') ||
          stateUrl.search || stateUrl.hash || stateUrl.username || stateUrl.password) {
        throw new Error('Invalid public broadcast state address');
      }
      if (!Number.isFinite(state.serverTime)) throw new Error('Public broadcast state has no verified clock');
      if (!fromCdn || state.serverTime > _publicBroadcastStateStamp) {
        _publicBroadcastStateStamp = state.serverTime;
        _publicBroadcastStateProgressAt = performance.now();
      } else if (performance.now() - _publicBroadcastStateProgressAt > 12000) {
        throw new Error('Public broadcast state stopped updating');
      }
      _publicBroadcastStateUrl = stateUrl.href;
    }
    _radioReachable = true;
    _setRadioState(state);
    _activeShowId = state.activeShow?.id || null;
    if (!state.publicBroadcast?.selected) _radio = state.nowPlaying ? { ...state.nowPlaying, receivedAt: performance.now() } : null;
    _upNext = state.upNext && typeof state.upNext === 'object' ? state.upNext : null;
    if (!_applyPublicBroadcastState()) _applyLiveAudioState(state.liveAudio);
    if (!state.publicBroadcast?.selected && (!_liveAudioPolicy || _liveAudioPolicy.mode === 'radio')) {
      _detectNewUploads(Array.isArray(state.recent) ? state.recent : [], state.serverTime);
    }
    if (_mode === 'radio') _syncRadio();
    _maybePreload();
  } catch (err) {
    _publicBroadcastStateUrl = null;
    console.warn('[radio] Could not reach the JukeLoop radio:', err.message);
    _setRadioState({
      mainRadioAdCountdown: { status: 'unavailable', reason: 'disconnected' },
    });
    if (_radioReachable && _mode === 'radio') {
      _setActivity('📴 Can’t reach the JukeLoop radio right now — retrying…');
    }
    _radioReachable = false;
  }
  _renderVoting();
  _pollTimer = setTimeout(_poll, _liveAudioPolicy || _radioState?.liveAudio ? 2000 : _handoffActive() ? HANDOFF_POLL_MS : POLL_MS);
  void _refreshVoteNet();
  _pollTimer?.unref?.();
}

function _handoffActive() {
  if (_radioHandoff) {
    const waiting = !_radio || _radio.playId === _radioHandoff.previousPlayId;
    const window = waiting ? HANDOFF_IDLE_WINDOW_MS : HANDOFF_WINDOW_MS;
    if (_mode !== 'radio' || performance.now() - _radioHandoff.endedAt > window) _radioHandoff = null;
  }
  return !!_radioHandoff;
}

// Discord snowflake IDs encode their creation time.
function _postedAt(track) {
  if (/^\d{15,}$/.test(track.trackId || '')) return Number((BigInt(track.trackId) >> 22n) + 1420070400000n);
  return Date.parse(track.addedAt) || 0;
}

function _detectNewUploads(recent, serverTime) {
  if (!_seen) {
    _seen = new Set(recent.map((track) => track.trackId));
    _seenSince = serverTime || Date.now();
    return;
  }
  // A bot restart can re-list old tracks; only posts made after this page loaded count as new.
  const fresh = recent
    .filter((track) => track.ipfsCid && !_seen.has(track.trackId) && _postedAt(track) > _seenSince)
    .reverse();
  recent.forEach((track) => { if (track.ipfsCid) _seen.add(track.trackId); });
  if (!fresh.length) return;
  fresh.forEach((track) => _takeoverQueue.push(track));

  if (_mode === 'takeover') {
    _capTakeoverToPreview();
  } else if (_mode === 'archive' || _devertListenMode === 'ads-only') {
    if (_mode === 'archive') {
      const count = _takeoverQueue.length;
      _setActivity(`✨ ${count} new song${count === 1 ? '' : 's'} posted in Discord — return to the radio to hear ${count === 1 ? 'it' : 'them'}`);
    }
  } else {
    _startNextTakeover();
  }
}

// ── Radio mirroring ───────────────────────────────────────────────────────

function _applyPublicBroadcastState() {
  const broadcast = _radioState?.publicBroadcast;
  const active = broadcast?.selected && _mode !== 'archive' && _devertListenMode !== 'ads-only';
  if (!active) {
    if (_publicBroadcastActive) {
      _publicRadioVideo?.stop();
      _publicBroadcastListener?.stop(); _publicBroadcastActive = false; _loadedPlayId = null;
    }
    return false;
  }
  if (!_publicBroadcastActive) {
    _stopAudio(); void _liveAudioListener?.disconnect();
    _liveAudioActive = false; _liveFaultSlate?.stop(); _liveAudioPolicy = null;
    _clearTakeover(); _takeoverQueue.length = 0; _discardPreload();
    _publicBroadcastActive = true; _mode = 'radio'; _radio = null; _loadedPlayId = null;
    _audio = _audioPlayer || _audio; _fadeLevel = 1; _applyRadioVolume();
    _setLabel('📻 Buffered radio broadcast');
    _notifyRadioSourceMode();
  }
  const audible = getAudibleBroadcast();
  const bookingIds = [audible?.program.bookingId, _radioState?.liveAudio?.bookingId].filter(Boolean);
  let suppressed = false;
  try { suppressed = bookingIds.some(id => _publisherPresence?.isPublishing(id) === true); }
  catch { suppressed = true; }
  if (suppressed) {
    _publicRadioVideo?.stop();
    _publicBroadcastListener?.stop();
    _setLabel('Your buffered return is muted');
    _setActivity(SELF_RETURN_MESSAGE);
    _playBtn?.classList.add('hidden');
  } else _publicBroadcastListener?.update(broadcast);
  return true;
}

function _applyLiveAudioState(state) {
  _liveAudioPolicy = state?.policy || null;
  const active = ['live', 'fault'].includes(_liveAudioPolicy?.mode) && _mode !== 'archive' && _devertListenMode !== 'ads-only';
  if (!active) {
    _liveReturnSuppressed = false;
    _liveReturnProtectionError = '';
    if (_liveAudioActive) {
      _liveAudioActive = false;
      void _liveAudioListener?.disconnect();
      _liveFaultSlate?.stop();
      _loadedPlayId = null;
      _audio = _audioPlayer || _audio;
    }
    return false;
  }
  if (!_liveAudioActive) {
    _liveAudioActive = true;
    _stopAudio(); _clearTakeover(); _takeoverQueue.length = 0; _discardPreload();
    _mode = 'radio'; _radioHandoff = null; _loadedPlayId = null;
    _audio = _audioPlayer || _audio;
    _audio?.removeAttribute?.('src');
    _audio?.load?.();
    _fadeLevel = 1; _applyRadioVolume();
    _notifyRadioSourceMode();
    _broadcastNowPlayingStopped('live-audio-handoff');
  }
  _radio = null;
  _renderSponsorTag(null);
  _renderVoting();
  _liveReturnSuppressed = false;
  _liveReturnProtectionError = '';
  if (_liveAudioPolicy.mode === 'live') {
    try { _liveReturnSuppressed = _publisherPresence?.isPublishing(state.bookingId) === true; }
    catch {
      _liveReturnProtectionError = 'Automatic self-return protection is unavailable. If you are performing, mute this radio manually.';
    }
  }
  if (_liveReturnSuppressed) {
    void _liveAudioListener?.disconnect();
    _setLabel('LIVE · Your return is muted');
    _setTrack(_liveAudioPolicy.title, 'Local performer protection');
    _setActivity(SELF_RETURN_MESSAGE);
    _playBtn?.classList.add('hidden');
    return true;
  }
  if (_liveAudioPolicy.mode === 'fault') {
    void _liveAudioListener?.disconnect();
    _setLabel('OFF-AIR · Live performance cancelled');
    _setTrack(_liveAudioPolicy.title, '');
    _setActivity(state.reason || 'Live performance cancelled');
    const key = `${state.bookingId}:${_liveAudioPolicy.cancelledAt}`;
    if (_lastLiveFault !== key) {
      _lastLiveFault = key;
      _liveFaultSlate ||= createLiveAudioFaultSlate();
      _liveFaultSlate.play({ message: state.reason || 'Live performance cancelled',
        remainingMs: _liveAudioPolicy.slateEndsAt - state.serverTime,
        volume: _radioMuted || _radioHolds.size ? 0 : _radioVolume });
    }
  } else {
    _setTrack(_liveAudioPolicy.title, 'Live audio');
    if (!state.armed) {
      _setLabel('OFF-AIR · Live room not ready');
      _setActivity('The private checks did not arm this slot. Waiting for the server cancellation deadline (15 seconds by default).');
    }
    _liveAudioListener?.update(state);
    if (_liveReturnProtectionError) _setActivity(_liveReturnProtectionError);
  }
  return true;
}

function _radioPositionS() {
  return (_radio.positionMs + (performance.now() - _radio.receivedAt)) / 1000;
}

function _liveLabel() {
  if (_liveAudioPolicy?.mode === 'adverts') return _liveAudioPolicy.breakKind === 'lead-in'
    ? 'Live show starts after this advert break' : _liveAudioPolicy.breakKind === 'outro'
      ? 'Thanks for listening · Post-show adverts' : _liveAudioPolicy.breakKind === 'recovery'
        ? 'Performer recovering privately · Producer commercials' : 'OFF-AIR · DVert cancellation recovery window';
  if (_radioState?.activeShow?.type === 'playlist_show') {
    const fallback = _radio?.playlistShow?.fallback ? _radioState.playlistShow?.fallbackReason : null;
    return `📻 ${_radioState.activeShow.label} · ${fallback ? `Normal rotation (${fallback}) · ` : ''}Vote up OR down!`;
  }
  if (_activeShowId !== 'friday-top10-hype') return '📻 Live on JukeLoop';
  const hype = _radio?.hype;
  const place = hype?.encore ? ' · Encore' : Number.isInteger(hype?.openingRank) ? ` · #${hype.openingRank}` : '';
  return `🎉 Listening to Top 10 Friday Night Hype${place}`;
}

function _syncRadio(message) {
  if (_applyPublicBroadcastState()) return;
  if (_applyLiveAudioState(_radioState?.liveAudio)) return;
  _setLabel(_liveLabel());
  _renderVoting();
  if (_devertListenMode === 'ads-only') {
    _renderSponsorTag(null);
    return;
  }
  if (!_radio) {
    if (!_audio.paused) return;
    _loadedPlayId = null;
    _broadcastNowPlayingStopped('radio-empty');
    _renderSponsorTag(null);
    const playback = _radioState?.playback;
    if (playback?.status === 'empty') {
      _setTrack('📻 No playable recordings are available — waiting for radio uploads', '');
      _setActivity('');
      return;
    }
    if (playback && ['offline', 'recovering', 'paused'].includes(playback.status)) {
      _setTrack(playback.status === 'paused'
        ? `📻 Radio paused · ${playback.reason || 'scheduled live performance'}`
        : '📻 Radio is reconnecting — playback is temporarily unavailable', '');
      _setActivity(playback.reason || '');
      return;
    }
    if (playback?.status === 'preparing' && /paid playlist/i.test(playback.reason || '')) {
      _setTrack(/paid playlist media retry/i.test(playback.reason)
        ? '♫ Play Live is retrying — the previous attempt did not finish'
        : playback.idleMs >= 30_000
          ? '♫ Play Live is delayed — your paid playlist is still queued'
          : '♫ Play Live is continuing — preparing the next song', '');
      _setActivity(/no new payment/i.test(playback.reason) ? playback.reason
        : `${playback.reason.replace(/[. ]+$/, '')}. No new payment is needed.`);
      return;
    }
    if (playback?.status === 'preparing' && playback.idleMs >= 30_000) {
      _setTrack('📻 Preparing the next recording — radio recovery will retry automatically', '');
      _setActivity('The radio is taking longer than expected to load the next track.');
      return;
    }
    _setTrack(message || (_radioHandoff && _upNext?.title
      ? `📻 Up next: ${_upNext.title}`
      : '🌙 The JukeLoop is between tracks — waiting for the next song'), '');
    _setActivity('');
    return;
  }

  if (_radioLoadFailure?.playId !== _radio.playId) _radioLoadFailure = null;
  if (_radioLoadFailure && performance.now() < _radioLoadFailure.retryAt) return;

  if (_radio.playId === _loadedPlayId) {
    return;
  }
  if (_radio.isDevert && _radio.playId === _endedRadioAdPlayId) return;

  if (_radio.isDevert && _radioPositionS() >= DEVERT_MAX_AD_SECONDS) {
    _loadedPlayId = _radio.playId;
    _radioHandoff = { endedAt: performance.now(), previousPlayId: _loadedPlayId, afterAd: true };
    return;
  }

  if (_loadedPlayId && !_audio.paused) {
    _setActivity(message || '📻 Waiting for the current song to finish before switching tracks');
    return;
  }

  _loadedPlayId = _radio.playId;
  // A listener whose last song played to its end hears the next one from 0:00; joins and returns sync live.
  const continuing = !!_radioHandoff && _radio.playId !== _radioHandoff.previousPlayId &&
    (_radioHandoff.afterAd || _radioPositionS() <= CONTINUOUS_START_MAX_S);
  _radioHandoff = null;
  if (!_radio.ipfsCid) {
    _stopAudio();
    _setTrack(_radio.title, _radio.uploader);
    _setActivity('🎧 Playing in Discord — this track isn’t on IPFS yet, so it can’t stream here');
    return;
  }
  _setActivity(message || '📻 In sync with the Discord JukeLoop voice channel');
  _switchTo({
    title: _radio.title,
    artist: _radio.uploader,
    url: _gatewayUrl(_radio.ipfsCid),
    fallbackUrls: _gatewayUrls(_radio.ipfsCid).slice(1),
    mime: _mediaTypeForTrack(_radio),
    offset: continuing ? () => 0 : _radioPositionS,
    preloadCid: _radio.ipfsCid,
    nowPlaying: {
      source: 'radio',
      playId: _radio.playId || null,
      trackId: _radio.trackId || null,
      title: _radio.title || '',
      artist: _radio.uploader || '',
      audioUrl: _radio.ipfsCid ? _gatewayUrl(_radio.ipfsCid) : '',
      mediaType: _mediaTypeForTrack(_radio),
      videoUrl: _radio.videoUrl || (_mediaTypeForTrack(_radio) === 'video/mp4' ? _gatewayUrl(_radio.ipfsCid) : ''),
      ipfsCid: _radio.ipfsCid || null,
      isDevert: _radio.isDevert === true,
      longFormSlot: _radio.longFormSlot === true,
      nft: null,
    },
  });
}

// ── New-upload takeovers ──────────────────────────────────────────────────

function _startNextTakeover() {
  if (_liveAudioPolicy && _liveAudioPolicy.mode !== 'radio') return;
  _clearTakeover();
  const track = _takeoverQueue.shift();
  if (!track) {
    _burst = false;
    _mode = 'radio';
    _notifyRadioSourceMode();
    _loadedPlayId = null;
    _broadcastNowPlayingStopped('takeover-finished');
    _syncRadio('📻 Back to mirroring the Discord JukeLoop');
    return;
  }

  _mode = 'takeover';
  _radioHandoff = null;
  _maybePreload();
  _notifyRadioSourceMode();
  _renderVoting();
  if (_takeoverQueue.length > 0) _burst = true;
  const preview = _burst;
  const queued = _takeoverQueue.length;
  _takeover = { track, preview, startedAt: performance.now(), timer: null };
  _setLabel('✨ New Song');
  _setActivity(preview
    ? `✨ New song NFTs are pouring in — 30-second preview (${queued ? `${queued} more queued` : 'last one, then back to the JukeLoop'})`
    : '✨ New song posted in Discord — its first play is here, then back to the JukeLoop');
  if (preview) {
    _takeover.timer = setTimeout(_startNextTakeover, PREVIEW_MS);
    _takeover.timer?.unref?.();
  }
  _switchTo({
    title: track.title,
    artist: track.uploader,
    url: _gatewayUrl(track.ipfsCid),
    fallbackUrls: _gatewayUrls(track.ipfsCid).slice(1),
    mime: _mediaTypeForTrack(track),
    nowPlaying: {
      source: 'takeover',
      playId: track.playId || null,
      trackId: track.trackId || null,
      title: track.title || '',
      artist: track.uploader || '',
      audioUrl: track.ipfsCid ? _gatewayUrl(track.ipfsCid) : '',
      mediaType: _mediaTypeForTrack(track),
      videoUrl: track.videoUrl || (_mediaTypeForTrack(track) === 'video/mp4' ? _gatewayUrl(track.ipfsCid) : ''),
      ipfsCid: track.ipfsCid || null,
      nft: track.nft || null,
    },
  });
}

function _capTakeoverToPreview() {
  if (!_takeover) return;
  const queued = _takeoverQueue.length;
  _setActivity(`✨ More new songs arriving — 30-second previews (${queued} queued)`);
  _burst = true;
  if (_takeover.preview) return;
  _takeover.preview = true;
  const remaining = PREVIEW_MS - (performance.now() - _takeover.startedAt);
  _takeover.timer = setTimeout(_startNextTakeover, Math.max(0, remaining));
  _takeover.timer?.unref?.();
}

function _clearTakeover() {
  if (_takeover?.timer) clearTimeout(_takeover.timer);
  _takeover = null;
}

function _onEnded(event) {
  if (_publicBroadcastActive) return;
  if (_liveAudioActive) return;
  if (event?.target && event.target !== _audio) return;
  if (_mode === 'radio' && !_radioAd && _loadedPlayId && _loadedPlayId === _endedRadioAdPlayId) return;
  const afterAd = _mode === 'radio' && !!_radioAd;
  if (afterAd) {
    _endedRadioAdPlayId = _radioAd.playId;
    _fadeNextRadioSwitch = true;
    _clearRadioAd();
    _pauseAudio();
    if (_videoStage) _videoStage.hidden = true;
    const transition = _playAdTransition();
    _adExitTransition = transition;
    void transition.finally(() => {
      if (_adExitTransition === transition) _adExitTransition = null;
    });
  }
  _broadcastNowPlayingStopped('ended');
  if (_mode === 'takeover') {
    _startNextTakeover();
  } else if (_mode === 'archive') {
    const continuation = _archiveSession?.onEnded;
    _archiveSession = null;
    if (continuation?.()) return;
    _radioBtn?.classList.add('hidden');
    _mode = 'radio';
    _notifyRadioSourceMode();
    _loadedPlayId = null;
    if (_takeoverQueue.length) _startNextTakeover();
    else _syncRadio('🎧 Archive track finished — back to the JukeLoop');
  } else {
    _radioHandoff = { endedAt: performance.now(), previousPlayId: _loadedPlayId, afterAd };
    _setActivity(_upNext?.title ? `📻 Up next: ${_upNext.title}` : '📻 Waiting for the JukeLoop’s next track…');
    clearTimeout(_pollTimer);
    _pollTimer = setTimeout(_poll, HANDOFF_POLL_MS);
    _pollTimer?.unref?.();
  }
}

function _clearRadioAd() {
  clearTimeout(_radioAd?.timer);
  _radioAd = null;
  _longFormFade = 1;
}

function _playAdTransition() {
  _adTransition ||= createRadioAdTransition();
  _adTransition.setVolume(_mode === 'radio' && !_radioMuted && !_radioHolds.size ? _radioVolume : 0);
  return _adTransition.play();
}

function _checkRadioAdLimit() {
  if (!_radioAd || _mode !== 'radio') return;
  const maxSeconds = _radioAd.maxSeconds || DEVERT_MAX_AD_SECONDS;
  if (_radioAd.longForm) {
    const remaining = Math.min(maxSeconds - _audio.currentTime, (_radioAd.deadline - performance.now()) / 1000);
    _longFormFade = Math.max(0, Math.min(1, remaining / LONG_FORM_FADE_SECONDS));
    _applyRadioVolume();
  }
  if (_audio.currentTime >= maxSeconds ||
      performance.now() >= _radioAd.deadline) {
    _onEnded();
    if (_radio && _radio.playId !== _loadedPlayId) _syncRadio();
  }
}

function _scheduleRadioAdLimit() {
  if (!_radioAd) return;
  const remainingMs = _radioAd.deadline - performance.now();
  if (remainingMs <= 0) {
    _checkRadioAdLimit();
    return;
  }
  _radioAd.timer = setTimeout(_scheduleRadioAdLimit, Math.ceil(remainingMs));
  _radioAd.timer?.unref?.();
}

function _armRadioAd(nowPlaying, offset) {
  _clearRadioAd();
  if (_publicBroadcastActive) return;
  if (_mode !== 'radio' || !nowPlaying?.isDevert && !nowPlaying?.longFormSlot) return;
  const maxSeconds = nowPlaying.longFormSlot ? LONG_FORM_SLOT_SECONDS : DEVERT_MAX_AD_SECONDS;
  const remainingMs = Math.max(0, maxSeconds - Math.max(offset, _audio.currentTime || 0)) * 1000;
  _radioAd = { playId: nowPlaying.playId, maxSeconds, longForm: !!nowPlaying.longFormSlot,
    deadline: performance.now() + remainingMs, timer: null };
  _scheduleRadioAdLimit();
  _checkRadioAdLimit();
}

// ── Audio element control ─────────────────────────────────────────────────

function _buildIpfsGatewayUrl(gateway, cid) {
  const [rawBase, ...queryParts] = String(gateway).split('?');
  const base = rawBase.replace(/\/+$/, '');
  const ipfsBase = /\/ipfs$/i.test(base) ? base : `${base}/ipfs`;
  return `${ipfsBase}/${cid}${queryParts.length ? `?${queryParts.join('?')}` : ''}`;
}

function _gatewayUrls(cid) {
  const cfg = window.DecentConfig || {};
  const worker = (cfg.ipfsUploadServiceUrl || '').replace(/\/$/, '');
  return [...new Set([
    ...(worker ? [radioMediaUrl(`${worker}/api/radio`, cid, { validate: false })] : []),
    _buildIpfsGatewayUrl(cfg.ipfsGateway || 'https://gateway.pinata.cloud/ipfs/', cid),
  ])];
}

function _gatewayUrl(cid) {
  return _gatewayUrls(cid)[0];
}

async function _switchTo({ title, artist, url, fallbackUrls = [], mime = _mimeType(url), offset = () => 0, nowPlaying = null, preloadCid = null }) {
  const token = ++_switchToken;
  _clearRadioAd();
  if (nowPlaying?.source !== 'radio') _adTransition?.stop();
  if (_adExitTransition) await _adExitTransition;
  else _adTransition?.stop();
  if (token !== _switchToken) return;
  if (nowPlaying?.source === 'radio' && nowPlaying.isDevert) {
    _pauseAudio();
    await _playAdTransition();
    if (token !== _switchToken) return;
    _fadeNextRadioSwitch = true;
  }
  const switchStartedAt = performance.now();
  _setTrack(title, artist);
  const preloaded = preloadCid && _preload?.cid === preloadCid ? await _takePreload(preloadCid) : null;
  if (token !== _switchToken) {
    if (preloaded?.blobUrl) URL.revokeObjectURL(preloaded.blobUrl);
    return;
  }
  const mediaUrl = preloaded?.blobUrl || url;
  let canSeekImmediately = false;

  _broadcastNowPlayingStopped('switching');
  _pauseAudio();
  _fadeLevel = 0;
  const previous = _audio;
  _audioPlayer ||= previous;
  _audio = mime === 'video/mp4' && _videoPlayer ? _videoPlayer : _audioPlayer;
  if (previous !== _audio) {
    previous.removeAttribute('src');
    previous.querySelectorAll('source').forEach(source => source.remove());
    previous.load();
  }
  _pauseAudio();
  _renderVideo();
  _applyRadioVolume();
  if (_audio) _audio.crossOrigin = 'anonymous';
  _audio.preload = 'auto';
  _releaseActiveBlob(preloaded?.blobUrl || null);

  const candidates = [...new Set([mediaUrl, ...(preloaded ? [url] : []), ...fallbackUrls].filter(Boolean))];
  let activeUrl = mediaUrl;
  let loaded = false;
  for (const candidate of candidates) {
    if (token !== _switchToken) return;
    activeUrl = candidate;
    _audio.removeAttribute('src');
    _audio.querySelectorAll('source').forEach((source) => source.remove());
    // A direct src exposes MediaError on the player; child <source> errors can hide decoder failures.
    _audio.src = candidate;
    const metadataReady = _waitForMetadata(candidate === url ? LOAD_TIMEOUT_MS : GATEWAY_RETRY_TIMEOUT_MS);
    _audio.load();
    const result = await metadataReady;
    loaded = result.loaded;
    if (!loaded && token === _switchToken) {
      console.warn('[radio] Media load failed:', { url: candidate, mime, ...result });
      if (result.reason === 'unsupported') {
        _reportLoadFailure('unsupported', nowPlaying);
        return;
      }
    }
    if (loaded) break;
  }
  if (token !== _switchToken) return;
  if (!loaded) {
    _reportLoadFailure('network', nowPlaying);
    return;
  }
  const at = offset();
  const broadcastUrl = activeUrl === mediaUrl ? (nowPlaying?.audioUrl || activeUrl) : activeUrl;
  if (at > 0) canSeekImmediately = _seekTo(at);
  _broadcastNowPlaying(nowPlaying ? {
    ...nowPlaying,
    audioUrl: broadcastUrl,
    videoUrl: mime === 'video/mp4' && activeUrl !== mediaUrl ? activeUrl : (nowPlaying.videoUrl || ''),
  } : {
    source: _mode,
    title,
    artist,
    audioUrl: broadcastUrl,
    mediaType: mime || _mimeType(url),
    videoUrl: mime === 'video/mp4' ? broadcastUrl : '',
    nft: nowPlaying?.nft ?? null,
  });

  try {
    try {
      await _audio.play();
    } catch (error) {
      // Browsers may block audible autoplay; start archive previews muted so the
      // listener can unmute from the NFT card instead of losing the preview.
      if (_mode !== 'archive' || _archiveMuted || error?.name !== 'NotAllowedError' || token !== _switchToken) throw error;
      setArchiveMuted(true);
      await _audio.play();
    }
    _blocked = false;
    _playBtn?.classList.add('hidden');
  } catch (error) {
    if (token !== _switchToken) return;
    if (error?.name !== 'NotAllowedError') {
      console.warn('[radio] Playback failed:', error);
      _reportLoadFailure(error?.name === 'NotSupportedError' ? 'unsupported' : 'network', nowPlaying);
      return;
    }
    _blocked = true;
    _playBtn?.classList.remove('hidden');
    _maybePreload();
    return;
  }
  if (token !== _switchToken) return;
  _armRadioAd(nowPlaying, at);
  if (nowPlaying?.isDevert && _endedRadioAdPlayId === nowPlaying.playId) return;
  if (_mode === 'radio' && _radio?.playId === nowPlaying?.playId) _radioLoadFailure = null;
  _recordTransition({
    source: nowPlaying?.source || _mode,
    title,
    media: preloaded ? 'preload' : 'network',
    startupMs: Math.round(performance.now() - switchStartedAt),
    startedAtS: Math.round(at * 10) / 10,
    liveBehindS: _mode === 'radio' && _radio ? Math.round((_radioPositionS() - at) * 10) / 10 : null,
  });
  if (at > 0) {
    const seek = _prepareRadioSeek(offset, token);
    if (canSeekImmediately) {
      if (!await seek && token === _switchToken) {
        _setActivity('📻 Playing while the audio gateway catches up with this track');
      }
    } else {
      seek.then((synced) => {
        if (!synced && token === _switchToken) {
          _setActivity('📻 Playing while the audio gateway catches up with this track');
        }
      }).catch(() => {});
    }
  }
  if (_fadeNextRadioSwitch) {
    _fadeNextRadioSwitch = false;
    await _fadeIn(token);
  } else {
    _fadeLevel = 1;
    _applyRadioVolume();
  }
}

async function _prepareRadioSeek(offset, token) {
  const deadline = performance.now() + LOAD_TIMEOUT_MS;
  while (token === _switchToken && performance.now() < deadline) {
    const target = offset();
    if (Number.isFinite(_audio.duration) && target >= _audio.duration - 1) return false;
    if (!_audio.seeking && _audio.readyState >= 3 && Math.abs(_audio.currentTime - target) <= 0.75) return true;
    if (_seekTo(target)) {
      while ((_audio.seeking || _audio.readyState < 3) && token === _switchToken && performance.now() < deadline) {
        await new Promise((resolve) => { const timer = setTimeout(resolve, 40); timer.unref?.(); });
      }
      if (token !== _switchToken) return false;
      if (performance.now() >= deadline) break;
    }
    await new Promise((resolve) => { const timer = setTimeout(resolve, 40); timer.unref?.(); });
  }
  if (token === _switchToken) {
    _loadedPlayId = null;
    _setActivity('Waiting for the audio gateway to sync this track…');
  }
  return false;
}

// Gateways without HTTP range support restart from 0 on seek, so only seek inside seekable ranges.
function _seekTo(seconds) {
  if (!Number.isFinite(_audio.duration) || seconds >= _audio.duration - 1) return false;
  const ranges = _audio.seekable;
  for (let i = 0; i < ranges.length; i += 1) {
    if (seconds >= ranges.start(i) && seconds <= ranges.end(i)) {
      _audio.currentTime = seconds;
      return true;
    }
  }
  return false;
}

function _reportLoadFailure(reason, nowPlaying) {
  _blocked = false;
  _playBtn?.classList.add('hidden');
  _broadcastNowPlayingStopped('load-failed');
  const isLive = _mode === 'radio' && _radio?.playId && _radio.playId === nowPlaying?.playId;
  if (reason === 'unsupported') {
    if (isLive) {
      _loadedPlayId = null;
      _radioLoadFailure = { playId: _radio.playId, retryAt: Infinity, attempts: 1 };
      _discardPreload();
    }
    console.warn('[radio] This browser cannot decode the recording.', { playId: nowPlaying?.playId });
    _setActivity('');
    return;
  }
  if (isLive) {
    _loadedPlayId = null;
    const attempts = (_radioLoadFailure?.playId === _radio.playId ? _radioLoadFailure.attempts : 0) + 1;
    const retrying = attempts < RADIO_LOAD_MAX_ATTEMPTS;
    _radioLoadFailure = {
      playId: _radio.playId, attempts,
      retryAt: retrying ? performance.now() + RADIO_LOAD_RETRY_MS * attempts : Infinity,
    };
    _discardPreload();
    _setActivity(retrying
      ? '⚠️ Audio could not be loaded from the media gateways — retrying shortly.'
      : '⚠️ Audio is still unavailable after several attempts — waiting for the next song.');
    return;
  }
  _setActivity('⚠️ Audio could not be loaded from the media gateways — try this recording again shortly.');
}

function _waitForMetadata(timeoutMs = LOAD_TIMEOUT_MS) {
  const player = _audio;
  return new Promise((resolve) => {
    const finish = (result) => {
      clearTimeout(timer);
      player.removeEventListener('loadedmetadata', onLoaded);
      player.removeEventListener('error', onError, true);
      resolve(result);
    };
    const onLoaded = () => finish({ loaded: true });
    const onError = () => {
      const error = player.error;
      // Code 4 can also mean an HTTP error; only call it unsupported with explicit decoder evidence.
      const unsupported = error?.code === 3 ||
        /DEMUXER_ERROR_NO_SUPPORTED_STREAMS|DECODER_ERROR_NOT_SUPPORTED|unsupported codec/i.test(error?.message || '');
      finish({ loaded: false, reason: unsupported ? 'unsupported' : 'network', code: error?.code, message: error?.message });
    };
    const timer = setTimeout(() => finish({ loaded: false, reason: 'timeout' }), timeoutMs);
    timer.unref?.();
    player.addEventListener('loadedmetadata', onLoaded);
    player.addEventListener('error', onError, true);
  });
}

// ── Next-track preloading ───────────────────────────────────────────────────
// The gateway can take several seconds to send its first byte, so the published next
// item is downloaded during the current song and played from memory at the changeover.

function _preloadAllowed() {
  const connection = globalThis.navigator?.connection;
  return _mode === 'radio' && _devertListenMode === 'radio' && !_blocked &&
    typeof fetch === 'function' && typeof globalThis.URL?.createObjectURL === 'function' && typeof Blob === 'function' &&
    connection?.saveData !== true && !/(^|-)2g$/.test(connection?.effectiveType || '');
}

function _maybePreload() {
  if (_liveAudioActive) { _discardPreload(); return; }
  if (!_preloadAllowed()) {
    _discardPreload();
    return;
  }
  let target;
  if (_publicBroadcastActive) {
    // Broadcast audio arrives by HLS, so only videos need their file ahead of time.
    target = _nextPublicVideo();
    if (target === undefined) return;
  } else {
    // A live item this browser has not started yet (still finishing the previous song) is needed first.
    const pendingLive = _radio?.ipfsCid && _radio.playId !== _loadedPlayId &&
      _radioLoadFailure?.playId !== _radio.playId ? _radio : null;
    target = pendingLive || _upNext;
  }
  const cid = target?.ipfsCid || null;
  if (_preload && _preload.cid !== cid) _discardPreload();
  if (!cid || _preload) return;
  _startPreload(target);
}

function _isBroadcastVideo(program) {
  return !!program && !program.live && program.mediaType === 'video/mp4' && /^[a-z0-9]{20,120}$/i.test(program.ipfsCid || '');
}

/**
 * The next broadcast video this listener has not reached: one the server already started that is still inside
 * this listener's delay, else the published next item. Undefined while nothing is audible (keep any download).
 */
function _nextPublicVideo() {
  const audible = getAudibleBroadcast();
  if (!audible) return undefined;
  // Keep the audible video's download until its player takes it.
  if (_isBroadcastVideo(audible.program) && _preload?.cid === audible.program.ipfsCid) return audible.program;
  const history = _radioState?.publicBroadcast?.programHistory;
  const ahead = Array.isArray(history) ? history.find(program => program?.at > audible.at && _isBroadcastVideo(program)) : null;
  return ahead || (_isBroadcastVideo(_upNext) ? _upNext : null);
}

/** Source for the audible broadcast video: its preloaded file, null while that file is about to finish, else the network. */
function _publicVideoUrl(cid) {
  const entry = _preload?.cid === cid ? _preload : null;
  if (entry?.status === 'ready') {
    // The video element owns this blob now; releaseMediaUrl revokes it when the video stops.
    _preload = null;
    _publicVideoWait = null;
    return entry.blobUrl;
  }
  if (entry?.status === 'loading') {
    if (_publicVideoWait?.cid !== cid) _publicVideoWait = { cid, since: performance.now() };
    if (performance.now() - _publicVideoWait.since < PUBLIC_VIDEO_PRELOAD_WAIT_MS) return null;
    console.warn(`[radio] Preload of video "${entry.title}" was not ready in time; streaming it instead`);
  }
  _discardPreload(entry);
  _publicVideoWait = null;
  return _gatewayUrl(cid);
}

function _startPreload(track) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const entry = {
    cid: track.ipfsCid,
    title: track.title || '',
    mime: _mediaTypeForTrack(track),
    status: 'loading',
    blobUrl: null,
    bytes: 0,
    startedAt: performance.now(),
    controller,
    done: null,
  };
  _preload = entry;
  entry.done = (async () => {
    try {
      const blob = await readRadioMediaBlob({ url: _gatewayUrl(entry.cid), signal: controller?.signal,
        mime: entry.mime, maxBytes: PRELOAD_MAX_BYTES, onProgress: bytes => { entry.bytes = bytes; } });
      if (entry.discarded) return;
      entry.blobUrl = URL.createObjectURL(blob);
      entry.status = 'ready';
      console.info(`[radio] Preloaded next track "${entry.title}" (${_megabytes(entry.bytes)} MB in ${((performance.now() - entry.startedAt) / 1000).toFixed(1)}s)`);
    } catch (error) {
      if (entry.discarded) return;
      entry.status = 'failed';
      entry.error = error?.message || String(error);
      console.warn(`[radio] Could not preload "${entry.title}"; it will stream when it starts:`, entry.error);
    }
  })();
}

function _discardPreload(entry = _preload) {
  if (!entry) return;
  if (_preload === entry) _preload = null;
  entry.discarded = true;
  try { entry.controller?.abort(); } catch {}
  if (entry.blobUrl) URL.revokeObjectURL(entry.blobUrl);
}

/** Hand the preloaded file for this CID to the player, waiting briefly if it is still downloading. */
async function _takePreload(cid) {
  const entry = _preload;
  if (!entry || entry.cid !== cid) return null;
  // Detach first so a poll that publishes the following item cannot discard this one mid-handoff.
  _preload = null;
  if (entry.status === 'loading') {
    let timer;
    await Promise.race([entry.done, new Promise((resolve) => { timer = setTimeout(resolve, PRELOAD_WAIT_MS); })]);
    clearTimeout(timer);
  }
  if (entry.status !== 'ready') {
    if (entry.status === 'loading') console.warn(`[radio] Preload of "${entry.title}" was not ready in time; streaming it instead`);
    _discardPreload(entry);
    return null;
  }
  return entry;
}

function _releaseActiveBlob(nextBlobUrl) {
  if (_activeBlobUrl && _activeBlobUrl !== nextBlobUrl) URL.revokeObjectURL(_activeBlobUrl);
  _activeBlobUrl = nextBlobUrl;
}

function _megabytes(bytes) {
  return (bytes / (1024 * 1024)).toFixed(1);
}

function _recordTransition(entry) {
  const record = { at: new Date().toISOString(), ...entry };
  _transitionLog.push(record);
  if (_transitionLog.length > 20) _transitionLog.shift();
  console.info('[radio] Track started', record);
}

/** Recent track-start timings (startup delay, preload use, start position) for diagnosing playback. */
export function getRadioTransitionDiagnostics() {
  return {
    transitions: _transitionLog.map(entry => ({ ...entry })),
    preload: _preload ? { cid: _preload.cid, title: _preload.title, status: _preload.status, bytes: _preload.bytes, error: _preload.error || null } : null,
  };
}

// Silence-to-music fade on every start; time-based steps keep it finishing in throttled background tabs.
function _fadeIn(token = _switchToken, ms = FADE_IN_MS) {
  _fadeLevel = 0;
  _applyRadioVolume();
  const start = performance.now();
  return new Promise((resolve) => {
    const step = () => {
      if (token !== _switchToken) return resolve();
      const t = Math.min(1, (performance.now() - start) / ms);
      // Squared ramp sounds even to the ear; a linear ramp jumps in loudness early.
      _fadeLevel = t * t;
      _applyRadioVolume();
      if (t < 1) {
        const timer = setTimeout(step, 40);
        timer.unref?.();
      }
      else resolve();
    };
    step();
  });
}

function _fadeMainRadioOut(ms = FADE_IN_MS) {
  _clearRadioAd();
  _adTransition?.stop();
  const token = ++_switchToken;
  const initial = _fadeLevel;
  const startedAt = performance.now();
  const step = () => {
    if (token !== _switchToken || _devertListenMode !== 'ads-only') return;
    const progress = Math.min(1, (performance.now() - startedAt) / ms);
    _fadeLevel = initial * (1 - progress) ** 2;
    _applyRadioVolume();
    if (progress < 1) {
      const timer = setTimeout(step, 30);
      timer.unref?.();
    }
    else _pauseAudio();
  };
  step();
}

function _stopAudio() {
  _publicRadioVideo?.stop();
  _clearRadioAd();
  _adTransition?.stop();
  ++_switchToken;
  _broadcastNowPlayingStopped('stopped');
  _pauseAudio();
  if (_videoStage) _videoStage.hidden = true;
  _videoToggle?.classList.add('hidden');
}

async function _unlock() {
  if (_publicBroadcastActive) {
    try { await _publicBroadcastListener?.play(); }
    catch { _setActivity('The buffered broadcast could not play. Tap Play to retry.'); }
    return;
  }
  if (_liveAudioActive) {
    if (_liveReturnSuppressed) { _setActivity(SELF_RETURN_MESSAGE); return; }
    try { await _liveAudioListener?.play(); } catch { _setActivity('Tap Play again when the live audio connection is ready'); }
    return;
  }
  if (_mode === 'radio' && _loadedPlayId && _loadedPlayId === _endedRadioAdPlayId) {
    _syncRadio();
    return;
  }
  _fadeLevel = 1;
  _applyRadioVolume();
  try {
    await _audio.play();
  } catch (err) {
    console.warn('[radio] Manual play failed:', err.message);
    return;
  }
  _blocked = false;
  _armRadioAd(_nowPlayingBroadcastDetail, _mode === 'radio' && _radio ? _radioPositionS() : 0);
  _playBtn?.classList.add('hidden');
  if (_mode === 'radio' && _radio) {
    const target = _radioPositionS();
    if (target > 0) {
      const canSeekImmediately = _seekTo(target);
      const seek = _prepareRadioSeek(_radioPositionS, _switchToken);
      if (canSeekImmediately) {
        if (!await seek) {
          _setActivity('📻 Playing while the audio gateway catches up with this track');
        }
      } else {
        seek.then((synced) => {
          if (!synced) _setActivity('📻 Playing while the audio gateway catches up with this track');
        }).catch(() => {});
      }
    }
  }
}

// ── Banner text ───────────────────────────────────────────────────────────

function _setLabel(text) {
  if (_labelEl) _labelEl.textContent = text;
}

function _setTrack(title, artist) {
  const generation = ++_artistGeneration;
  if (_titleEl) _titleEl.textContent = title || '—';
  if (!_artistEl) return;
  if (!/^0x[0-9a-fA-F]{40}$/.test(artist || '')) {
    _artistEl.textContent = artist || '';
    return;
  }
  _artistEl.innerHTML = renderWalletAddress(artist);
  void _resolveSponsorName(artist).then(name => {
    if (name && generation === _artistGeneration) _artistEl.textContent = name;
  });
}

function _setActivity(text) {
  if (/in sync with|mirroring the Discord JukeLoop/i.test(text)) text = '';
  if (!_activityEl) return;
  const message = _blocked ? `${text} · tap ▶ Tune in to listen` : text;
  _activityEl.hidden = !message;
  if (_activityEl.textContent === message) return;
  _activityEl.textContent = message;
  _activityEl.title = message;
  _activityEl.classList.remove('radio-activity-flash');
  void _activityEl.offsetWidth;
  _activityEl.classList.add('radio-activity-flash');
}

function _mimeType(name) {
  const ext = name.split('?')[0].split('/').pop().split('.').slice(1).pop()?.toLowerCase() || '';
  return { mp3: 'audio/mpeg', mp4: 'video/mp4', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac', aac: 'audio/aac', opus: 'audio/ogg', weba: 'audio/webm' }[ext] || '';
}
