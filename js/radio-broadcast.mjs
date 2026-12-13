// Portable subset of the main radio's buffered broadcast player; never joins a live-room seat.
export function broadcastProgramAt(history, at) {
  if (!Number.isFinite(at)) return null;
  return history?.findLast(entry => Number.isFinite(entry.at) && entry.at <= at) || null;
}

export function catchUpAtBroadcastGap({ hls, audio, program, history, at, latencyLimitSeconds = 8 }) {
  if (!hls || !audio || !String(program?.playId || '').startsWith('gap:')) return false;
  const end = history?.find(entry => Number.isFinite(entry.at) && entry.at > program.at)?.at;
  // Unknown gap ends are not permission to jump into music. Allow for timestamp rounding.
  if (!Number.isFinite(at) || !Number.isFinite(end) || at < program.at + 250 || at >= end) return false;
  const latency = Number(hls.latency);
  const livePosition = Number(hls.liveSyncPosition);
  if (!Number.isFinite(latency) || !Number.isFinite(livePosition) ||
      latency <= latencyLimitSeconds || !Number.isFinite(audio.currentTime) ||
      livePosition <= audio.currentTime) return false;
  const target = Math.min(livePosition, audio.currentTime + (end - at - 250) / 1000);
  if (target <= audio.currentTime + 0.25) return false;
  audio.currentTime = target;
  return true;
}

const sdkLoads = new WeakMap();
export function loadRadioHls(serviceUrl, window) {
  if (window.Hls) return Promise.resolve(window.Hls);
  const url = `${serviceUrl}/api/radio/hls-client.js`;
  let loads = sdkLoads.get(window);
  if (!loads) { loads = new Map(); sdkLoads.set(window, loads); }
  if (!loads.has(url)) {
    loads.set(url, new Promise((resolve, reject) => {
      const script = window.document.createElement('script');
      const timeout = setTimeout(failed, 15000);
      function failed() {
        clearTimeout(timeout); script.remove(); loads.delete(url);
        reject(new Error('Broadcast player could not load'));
      }
      script.src = url;
      script.onload = () => {
        if (!window.Hls) { failed(); return; }
        clearTimeout(timeout); resolve(window.Hls);
      };
      script.onerror = failed;
      window.document.head.append(script);
    }));
  }
  return loads.get(url);
}

export function createRadioBroadcast({ audio, serviceUrl, window = audio.ownerDocument.defaultView,
  onStatus, onProgram, sdkLoader = () => loadRadioHls(serviceUrl, window), now = Date.now }) {
  let state, hls, url = null, generation = 0, timer, stateAt = 0, currentProgram = null;
  let opening = false, stopped = true, failed = false, recoveryAttempts = 0;
  let lastMediaTime = -1, lastProgressAt = now();
  const report = reason => onStatus?.({ failed, reason,
    playing: !audio.paused && audio.readyState >= 2 && !failed });
  function stop() {
    generation++; opening = false; stopped = true; clearInterval(timer); timer = null;
    failed = false; recoveryAttempts = 0;
    hls?.destroy(); hls = null; url = null; currentProgram = null;
    audio.pause(); audio.removeAttribute('src'); audio.load();
  }
  function fail(reason) { stop(); failed = true; report(reason); }
  function tick() {
    if (stopped) return;
    if (now() - stateAt > 60000) { fail('Radio control connection lost; press Play to retry'); return; }
    if (audio.paused || audio.currentTime !== lastMediaTime) {
      lastMediaTime = audio.currentTime; lastProgressAt = now();
    }
    if (!audio.paused && now() - lastProgressAt > 12000) {
      if (now() - lastProgressAt > 120000) fail('Broadcast stalled; press Play to retry');
      else report('Broadcast stalled; waiting without skipping music');
      return;
    }
    const at = hls?.playingDate?.getTime?.() ??
      (typeof audio.getStartDate === 'function' ? audio.getStartDate().getTime() + audio.currentTime * 1000 : NaN);
    const program = broadcastProgramAt(state?.programHistory, at);
    if (program && catchUpAtBroadcastGap({ hls, audio, program, history: state.programHistory, at })) {
      currentProgram = null; onProgram?.(null); return;
    }
    if (currentProgram?.playId !== program?.playId) {
      currentProgram = program; onProgram?.(program);
    }
    report('');
  }
  async function connect() {
    if (opening || url || state?.status !== 'ready' || failed) return;
    opening = true; stopped = false;
    const current = ++generation, nextUrl = state.url;
    try {
      const parsed = new URL(nextUrl);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash ||
          !/^\/hls\/[a-f0-9]{32}\/index\.m3u8$/.test(parsed.pathname)) throw new Error('Invalid public broadcast address');
      if (audio.canPlayType?.('application/vnd.apple.mpegurl') && typeof audio.getStartDate === 'function') {
        audio.src = nextUrl;
      } else {
        const Hls = await sdkLoader();
        if (current !== generation) return;
        if (!Hls.isSupported()) throw new Error('This browser does not support the broadcast player');
        hls = new Hls({ liveSyncDurationCount: 5, liveMaxLatencyDurationCount: Infinity,
          maxLiveSyncPlaybackRate: 1, maxBufferLength: 30, backBufferLength: 10 });
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (current !== generation) return;
          if (!data.fatal) { report('Broadcast interrupted; reconnecting without skipping music'); return; }
          if (data.details === 'bufferAddCodecError') { fail('This browser cannot decode the broadcast; try current Safari or Chrome'); return; }
          if (++recoveryAttempts > 3) { fail('Broadcast unavailable; press Play to retry'); return; }
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
          else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
          else fail('Broadcast playback failed; press Play to retry');
        });
        hls.loadSource(nextUrl); hls.attachMedia(audio);
      }
      if (current !== generation) return;
      url = nextUrl; timer = setInterval(tick, 1000); timer.unref?.();
      lastMediaTime = -1; lastProgressAt = now();
      await audio.play();
      if (current === generation) tick();
    } catch (error) {
      if (current === generation) fail(error.name === 'NotAllowedError'
        ? 'Autoplay blocked; press Play to listen' : error.message);
    } finally { if (current === generation) opening = false; }
  }
  return {
    update(next) {
      const changed = state?.url !== next?.url;
      state = next; stateAt = now();
      if (changed) { if (!stopped) stop(); failed = false; recoveryAttempts = 0; }
      if (!next?.selected) { if (!stopped) stop(); return; }
      if (next.status === 'unavailable') { if (!failed) fail('Public broadcast unavailable; press Play to retry'); return; }
      if (!url && !failed) void connect();
      if (next.status !== 'ready') report('The public broadcast is buffering');
      else if (!stopped) tick();
    },
    stop,
  };
}
