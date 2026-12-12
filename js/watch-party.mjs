import { setWatchPartyHold } from './radio-sync.js?v=20261030-ad-cutoff';

const SCHEDULE_URL = 'data/watch-party.json';
const POLL_MS = 60_000;
const HEADS_UP_MS = 30 * 60_000;
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

export function normalizeWatchParty(raw) {
  const startAt = Date.parse(raw?.startAt);
  const endAt = Date.parse(raw?.endAt);
  if (!YOUTUBE_ID.test(raw?.youtubeId || '') || !Number.isFinite(startAt) || !(endAt > startAt)) return null;
  return { id: String(raw.id || `${raw.youtubeId}:${raw.startAt}`), youtubeId: raw.youtubeId,
    title: String(raw.title || 'Watch party'), note: String(raw.note || ''), startAt, endAt };
}

export function watchPartyPhase(party, now) {
  if (!party || now >= party.endAt) return 'none';
  if (now >= party.startAt) return 'live';
  return party.startAt - now <= HEADS_UP_MS ? 'soon' : 'none';
}

export function watchPartyEmbedUrl(party, now) {
  const start = Math.max(0, Math.floor((now - party.startAt) / 1000));
  const params = new URLSearchParams({ autoplay: '1', start: String(start), playsinline: '1', rel: '0', modestbranding: '1' });
  return `https://www.youtube-nocookie.com/embed/${party.youtubeId}?${params}`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function mountWatchParty({ fetchSchedule, hold = setWatchPartyHold, now = () => Date.now(),
  storage = globalThis.sessionStorage } = {}) {
  let party = null;
  let shownId = null;
  let held = false;
  let tickTimer = 0;
  const card = el('section', 'watch-party');
  card.hidden = true;
  card.setAttribute('aria-label', 'Watch party');
  const heading = el('header', 'watch-party-heading');
  const label = el('strong', 'watch-party-label');
  const close = el('button', 'watch-party-close', '✕');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close the video and return to the radio');
  heading.append(label, close);
  const frameBox = el('div', 'watch-party-frame');
  const note = el('p', 'watch-party-note');
  card.append(heading, frameBox, note);
  document.body.append(card);

  const dismissedKey = id => `dbusk-watch-party-dismissed:${id}`;
  const dismissed = id => { try { return storage?.getItem(dismissedKey(id)) === '1'; } catch { return false; } };
  const setHold = on => { if (held !== on) { held = on; hold(on); } };
  const clearFrame = () => { frameBox.replaceChildren(); shownId = null; };

  const render = () => {
    const at = now();
    const phase = dismissed(party?.id) ? 'none' : watchPartyPhase(party, at);
    card.dataset.phase = phase;
    card.hidden = phase === 'none';
    if (phase !== 'live') { clearFrame(); setHold(false); }
    if (phase === 'soon') {
      const minutes = Math.max(1, Math.ceil((party.startAt - at) / 60_000));
      label.textContent = `📺 Watch party in ${minutes} min · ${party.title}`;
      note.textContent = 'The website radio will pause for the video and come back when it ends.';
    } else if (phase === 'live') {
      label.textContent = `📺 Watch party · ${party.title}`;
      note.textContent = party.note || 'Radio paused here while the video plays. Discord keeps the radio on.';
      if (shownId !== party.id) {
        const frame = el('iframe');
        frame.src = watchPartyEmbedUrl(party, at);
        frame.title = party.title;
        frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
        frame.allowFullscreen = true;
        frame.referrerPolicy = 'strict-origin-when-cross-origin';
        frameBox.replaceChildren(frame);
        shownId = party.id;
      }
      setHold(true);
    }
    clearTimeout(tickTimer);
    if (phase !== 'none') tickTimer = setTimeout(render, phase === 'live' ? Math.min(30_000, Math.max(250, party.endAt - at)) : 30_000);
  };

  close.addEventListener('click', () => {
    if (party) { try { storage?.setItem(dismissedKey(party.id), '1'); } catch {} }
    render();
  });

  const refresh = async () => {
    try {
      party = normalizeWatchParty(await fetchSchedule());
    } catch (error) {
      console.warn('[watch-party] Schedule unavailable:', error.message);
    }
    render();
  };
  refresh();
  const poll = setInterval(refresh, POLL_MS);
  return {
    refresh,
    destroy() { clearInterval(poll); clearTimeout(tickTimer); setHold(false); card.remove(); },
  };
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  const start = () => mountWatchParty({
    fetchSchedule: async () => {
      const response = await fetch(`${SCHEDULE_URL}?t=${Math.floor(Date.now() / POLL_MS)}`, { cache: 'no-store' });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    },
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}
