import { setWatchPartyHold, getRadioStateSnapshot } from './radio-sync.js?v=20261030-ad-cutoff';

// Driven by the radio state: the worker decides when the song, commercials and video happen for everyone.
const OPACITY_KEY = 'dbusk-watch-party-opacity';
const DEFAULT_OPACITY = 85;

export function watchPartyView(state, receivedAt = Date.now()) {
  const party = state?.activeShow?.watchParty;
  if (party?.phase === 'video' && Number.isFinite(party.videoStartedAt)) {
    // The worker's clock decides the shared position; correct for this device's clock.
    const skew = Number.isFinite(state.serverTime) ? state.serverTime - receivedAt : 0;
    return { phase: 'video', party, offsetSeconds: Math.max(0, Math.floor((receivedAt + skew - party.videoStartedAt) / 1000)) };
  }
  if (party?.phase === 'lead-in') return { phase: 'lead-in', party };
  const upcoming = state?.watchPartyUpcoming;
  if (!party && upcoming?.youtubeId) return { phase: 'soon', party: upcoming };
  return { phase: 'none', party: null };
}

export function watchPartyEmbedUrl(youtubeId, offsetSeconds = 0) {
  const params = new URLSearchParams({ autoplay: '1', start: String(Math.max(0, offsetSeconds)), playsinline: '1', rel: '0', modestbranding: '1' });
  return `https://www.youtube-nocookie.com/embed/${youtubeId}?${params}`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function mountWatchParty({ hold = setWatchPartyHold, now = () => Date.now(), storage = globalThis.localStorage,
  session = globalThis.sessionStorage, anchor = () => document.getElementById('artist-filter-bar'), initialState = null } = {}) {
  let view = { phase: 'none', party: null };
  let shownKey = null;
  let held = false;
  let collapsed = false;
  let left = null;
  const card = el('section', 'watch-party');
  card.hidden = true;
  card.setAttribute('aria-label', 'Watch party');
  const heading = el('header', 'watch-party-heading');
  const label = el('strong', 'watch-party-label');
  const opacityLabel = el('label', 'watch-party-opacity');
  opacityLabel.title = 'Video see-through';
  const opacity = el('input');
  opacity.type = 'range'; opacity.min = '30'; opacity.max = '100'; opacity.step = '5';
  opacity.setAttribute('aria-label', 'Video opacity');
  opacityLabel.append(el('span', undefined, '◐'), opacity);
  const collapse = el('button', 'watch-party-button watch-party-collapse', '▴');
  collapse.type = 'button';
  const close = el('button', 'watch-party-button watch-party-close', '✕');
  close.type = 'button';
  close.setAttribute('aria-label', 'Leave the watch party and return to the radio');
  heading.append(label, opacityLabel, collapse, close);
  const body = el('div', 'watch-party-body');
  const frameBox = el('div', 'watch-party-frame');
  const note = el('p', 'watch-party-note');
  body.append(frameBox, note);
  card.append(heading, body);
  document.body.append(card);

  const read = (store, key) => { try { return store?.getItem(key); } catch { return null; } };
  const write = (store, key, value) => { try { store?.setItem(key, value); } catch { /* Private mode. */ } };
  const setOpacity = value => {
    const percent = Math.min(100, Math.max(30, Number(value) || DEFAULT_OPACITY));
    opacity.value = String(percent);
    card.style.setProperty('--watch-party-opacity', String(percent / 100));
  };
  setOpacity(read(storage, OPACITY_KEY) ?? DEFAULT_OPACITY);
  opacity.addEventListener('input', () => { setOpacity(opacity.value); write(storage, OPACITY_KEY, opacity.value); });

  const setCollapsed = value => {
    collapsed = value;
    card.classList.toggle('is-collapsed', collapsed);
    collapse.textContent = collapsed ? '▾' : '▴';
    collapse.setAttribute('aria-label', collapsed ? 'Expand the watch party' : 'Collapse to the title bar');
    collapse.setAttribute('aria-expanded', String(!collapsed));
  };
  setCollapsed(false);
  collapse.addEventListener('click', () => setCollapsed(!collapsed));

  const place = () => {
    const bar = anchor()?.getBoundingClientRect?.();
    card.style.top = `${bar && bar.bottom > 0 ? Math.round(bar.bottom) : 72}px`;
    if (left === null) { card.style.left = ''; card.style.transform = ''; return; }
    const width = card.offsetWidth || 0;
    left = Math.min(Math.max(0, left), Math.max(0, window.innerWidth - width));
    card.style.left = `${left}px`;
    card.style.transform = 'none';
  };
  // Slide left or right by the title bar; it stays attached under the subheader.
  heading.addEventListener('pointerdown', event => {
    if (event.target.closest('button, input, label')) return;
    const startX = event.clientX;
    const origin = card.getBoundingClientRect().left;
    heading.setPointerCapture?.(event.pointerId);
    card.classList.add('is-dragging');
    const move = moveEvent => { left = origin + moveEvent.clientX - startX; place(); };
    const end = () => {
      card.classList.remove('is-dragging');
      heading.removeEventListener('pointermove', move);
      heading.removeEventListener('pointerup', end);
      heading.removeEventListener('pointercancel', end);
    };
    heading.addEventListener('pointermove', move);
    heading.addEventListener('pointerup', end);
    heading.addEventListener('pointercancel', end);
  });
  window.addEventListener('resize', place);

  const dismissedKey = (party, phase) => `dbusk-watch-party-dismissed:${party.eventId}:${phase === 'soon' ? 'soon' : 'party'}`;
  const setHold = on => { if (held !== on) { held = on; hold(on); } };
  const clearFrame = () => { frameBox.replaceChildren(); shownKey = null; };

  const render = () => {
    const { party } = view;
    const phase = party && read(session, dismissedKey(party, view.phase)) === '1' ? 'none' : view.phase;
    card.dataset.phase = phase;
    card.hidden = phase === 'none';
    if (phase !== 'video') { clearFrame(); setHold(false); }
    if (phase === 'none') return;
    if (phase === 'soon') {
      const minutes = Math.max(1, Math.ceil((Date.parse(party.startUtc) - now()) / 60_000));
      label.textContent = `📺 Watch party in ${minutes} min · ${party.videoTitle}`;
      note.textContent = 'The radio steps aside after the current song and a commercial, then comes back when the video ends.';
    } else if (phase === 'lead-in') {
      label.textContent = `📺 Up next · ${party.videoTitle}`;
      note.textContent = 'Getting the video ready. It starts for everyone after this song and one commercial.';
      if (shownKey !== `thumb:${party.youtubeId}`) {
        const thumb = el('img', 'watch-party-thumb');
        thumb.src = `https://i.ytimg.com/vi/${party.youtubeId}/hqdefault.jpg`;
        thumb.alt = '';
        frameBox.replaceChildren(thumb);
        shownKey = `thumb:${party.youtubeId}`;
      }
    } else {
      label.textContent = `📺 Watch party · ${party.videoTitle}`;
      note.textContent = 'The radio is quiet while everyone watches. A commercial, then the radio returns when it ends. ✕ leaves the party.';
      const key = `video:${party.eventId}:${party.videoStartedAt}`;
      if (shownKey !== key) {
        const frame = el('iframe');
        frame.src = watchPartyEmbedUrl(party.youtubeId, view.offsetSeconds);
        frame.title = party.videoTitle;
        frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
        frame.allowFullscreen = true;
        frame.referrerPolicy = 'strict-origin-when-cross-origin';
        frameBox.replaceChildren(frame);
        shownKey = key;
      }
      setHold(true);
    }
    place();
  };

  close.addEventListener('click', () => {
    if (view.party) write(session, dismissedKey(view.party, view.phase), '1');
    render();
  });
  const update = state => {
    const next = watchPartyView(state, now());
    // A dropped feed (worker restart or deploy) carries no show; keep the video going until its own end.
    const videoEnd = view.phase === 'video' ? view.party.videoStartedAt + view.party.videoSeconds * 1000 - (view.skew || 0) : 0;
    if (!state?.activeShow && view.phase === 'video' && now() < videoEnd) return;
    view = next;
    if (view.phase === 'video') view.skew = Number.isFinite(state?.serverTime) ? state.serverTime - now() : 0;
    render();
  };
  const onState = event => update(event.detail);
  document.addEventListener('dbusk-radio-state', onState);
  if (initialState) update(initialState);
  return {
    update,
    destroy() {
      document.removeEventListener('dbusk-radio-state', onState);
      window.removeEventListener('resize', place);
      setHold(false); card.remove();
    },
  };
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  const start = () => mountWatchParty({ initialState: getRadioStateSnapshot() });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}
