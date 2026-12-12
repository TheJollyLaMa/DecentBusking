import { youtubeVideoId } from './watch-party-plan.mjs';

export function formatVideoLength(seconds) {
  if (!Number.isInteger(seconds) || seconds < 1) return '';
  const h = Math.floor(seconds / 3600), m = Math.floor(seconds % 3600 / 60), sec = seconds % 60;
  return [h, m, sec].map((part, index) => index ? String(part).padStart(2, '0') : String(part)).join(':').replace(/^0:/, '');
}

export function parseVideoLength(text) {
  const parts = String(text || '').trim().split(':').map(Number);
  if (!parts.length || parts.length > 3 || parts.some(part => !Number.isInteger(part) || part < 0)) return null;
  const seconds = parts.reduce((total, part) => total * 60 + part, 0);
  return seconds > 0 ? seconds : null;
}

let youtubeApi;
// Reads a video's length in this browser through YouTube's player API, for when the worker cannot see it.
export function youtubeDurationFromPlayer(youtubeId, { timeoutMs = 12000 } = {}) {
  youtubeApi ||= new Promise((resolve, reject) => {
    if (globalThis.YT?.Player) { resolve(globalThis.YT); return; }
    const previous = globalThis.onYouTubeIframeAPIReady;
    globalThis.onYouTubeIframeAPIReady = () => { previous?.(); resolve(globalThis.YT); };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = () => { youtubeApi = null; reject(new Error('YouTube player unavailable')); };
    document.head.append(script);
  });
  return youtubeApi.then(YT => new Promise(resolve => {
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;width:1px;height:1px;left:-9999px;top:0;opacity:0;pointer-events:none';
    document.body.append(host);
    let player;
    const started = Date.now();
    const finish = seconds => { try { player?.destroy(); } catch { /* already gone */ } host.remove(); resolve(seconds > 0 ? Math.round(seconds) : null); };
    const timer = setTimeout(() => finish(null), timeoutMs);
    player = new YT.Player(host, { videoId: youtubeId, width: 1, height: 1, playerVars: { autoplay: 0, controls: 0 },
      events: { onReady: () => {
        const tick = () => {
          const seconds = player.getDuration?.() || 0;
          if (seconds > 0 || Date.now() - started > timeoutMs) { clearTimeout(timer); finish(seconds); } else setTimeout(tick, 250);
        };
        tick();
      }, onError: () => { clearTimeout(timer); finish(null); } } });
  })).catch(() => null);
}

// A YouTube link dragged in from another tab arrives as text/uri-list or plain text.
export function droppedYoutubeLink(dataTransfer) {
  for (const kind of ['text/uri-list', 'text/plain']) {
    const value = String(dataTransfer?.getData?.(kind) || '').split(/\r?\n/).find(line => line && !line.startsWith('#'));
    if (value && youtubeVideoId(value)) return value.trim();
  }
  return null;
}
