import { watchPartyVideo } from './watch-party-plan.mjs';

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

const ARCHIVE_PLAYABLE = /\.(?:mp4|m4v|webm|ogv)$/i;
const archiveSeconds = length => {
  const text = String(length || '');
  return text.includes(':') ? parseVideoLength(text.split('.')[0]) : Math.round(Number(text)) || null;
};

/** Title, length and a browser-playable file for an Internet Archive item, read straight from archive.org. */
export async function archiveVideoInfo(archiveId, { fetchImpl = (...args) => fetch(...args) } = {}) {
  try {
    const response = await fetchImpl(`https://archive.org/metadata/${encodeURIComponent(archiveId)}`);
    const item = response.ok ? await response.json() : null;
    if (!item?.metadata || item.is_dark) return null;
    const files = (item.files || []).filter(file => ARCHIVE_PLAYABLE.test(file.name || '') && archiveSeconds(file.length))
      .sort((a, b) => Number(/\.mp4$/i.test(b.name)) - Number(/\.mp4$/i.test(a.name)) || Number(b.size || 0) - Number(a.size || 0));
    const title = [item.metadata.title].flat()[0];
    return { archiveId, title: String(title || archiveId).trim(), lengthSeconds: files[0] ? archiveSeconds(files[0].length) : null,
      archiveFile: files[0]?.name || null, embeddable: Boolean(files[0]), licenseUrl: item.metadata.licenseurl || '' };
  } catch {
    return null;
  }
}

export const archiveVideoUrl = (archiveId, archiveFile) =>
  `https://archive.org/download/${encodeURIComponent(archiveId)}/${archiveFile.split('/').map(encodeURIComponent).join('/')}`;

/** A still for the video card: YouTube's thumbnail or the Archive item image. */
export const watchPartyThumbnail = video => (video?.archiveId
  ? `https://archive.org/services/img/${encodeURIComponent(video.archiveId)}`
  : `https://i.ytimg.com/vi/${video?.youtubeId}/mqdefault.jpg`);

/** The link to show or drag for a video. */
export const watchPartyVideoLink = video => (video?.archiveId
  ? `https://archive.org/details/${encodeURIComponent(video.archiveId)}` : `https://youtu.be/${video?.youtubeId || ''}`);

// A video link dragged in from another tab arrives as text/uri-list or plain text.
export function droppedYoutubeLink(dataTransfer) {
  for (const kind of ['text/uri-list', 'text/plain']) {
    const value = String(dataTransfer?.getData?.(kind) || '').split(/\r?\n/).find(line => line && !line.startsWith('#'));
    if (value && watchPartyVideo(value)) return value.trim();
  }
  return null;
}
