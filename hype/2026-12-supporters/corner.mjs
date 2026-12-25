// The holiday corner of Decent Town Square: the Supporter poster you can shop from, a DMTv on the curb
// playing the Agency's two newest DVerts, and the basket. The square owns the camera; this file only
// places its three pieces and talks to the app's basket (js/supporter-basket.mjs) when embedded.
import { mountPoster, POSTER } from './poster.mjs';
import { SUPPORTER_TOKENS, supporterArtUrl, editionLabel } from '../../js/supporter-tokens.mjs';

const BOARD = Object.freeze({ x: 1916, y: 152, w: 660 });
const CURB = Object.freeze({ x: 2606, bottom: 618, w: 216 });
const TV = Object.freeze({ w: 550, h: 575 });
const RATIO = POSTER.width / POSTER.height;
// Small copies of minted DVerts #251 and #250 start at once; the originals on IPFS stand in if one is missing.
const ADS = Object.freeze([
  { title: 'All Art Is Subversive · remix', file: './dvert-art-is-subversive.mp4', cid: 'bafybeifsuimzx7up2g6jtoctkgwzkxx2juaqbqhefyevwihsgflicsfnya' },
  { title: 'Into Decent Canopy · “Wonderful”', file: './dvert-into-decent-canopy.mp4', cid: 'bafybeihbxexv42rbpbrq7pqh4ilvgrtifl2qz6bpfc437qbesz6k576eoy' },
]);
const sources = ad => [new URL(ad.file, import.meta.url).href, `https://gateway.pinata.cloud/ipfs/${ad.cid}`];
const APP = '../../?ispy=2026-11-28&poster=supporters';

const CSS = `
.corner-piece{position:absolute;left:0;top:0;transform-origin:0 0}
.corner-zoom{position:absolute;inset:0;width:100%;height:100%;border:0;background:none;cursor:zoom-in}
body[data-view=supporters] .corner-zoom{display:none}
.curb-tv{z-index:2;width:${TV.w}px;height:${TV.h}px}
.curb-tv>img{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;filter:drop-shadow(0 14px 12px #0009)}
.tv-glass{position:absolute;left:11.1%;top:42.8%;width:66.3%;height:49%;border:0;padding:0;border-radius:9%/13%;overflow:hidden;background:#07110f;cursor:pointer;color:#fff}
.tv-glass video{position:absolute;left:-6%;top:0;width:112%;height:100%;object-fit:contain}
.tv-glass::after{content:"";position:absolute;inset:0;border-radius:inherit;box-shadow:inset 0 0 38px 8px #000b;background:linear-gradient(115deg,#fff3 0,#fff0 26%),repeating-linear-gradient(#0000 0 3px,#0003 3px 4px);pointer-events:none}
.tv-snow{position:absolute;inset:-60%;opacity:0;transition:opacity .25s;background:repeating-radial-gradient(#fff 0 .0001%,#0b1512 0 .0002%) 50% 0/2500px 2500px,repeating-conic-gradient(#d9fff5 0 .0001%,#07110f 0 .0002%) 60% 60%/2500px 2500px;background-blend-mode:difference;animation:tv-snow .3s infinite alternate}
@keyframes tv-snow{to{background-position:50% 0,60% 50%}}
.curb-tv.is-tuning .tv-snow{opacity:.6}
.tv-sound{position:absolute;left:50%;bottom:9%;z-index:1;transform:translateX(-50%);padding:7px 17px;border-radius:99px;background:#141038e6;font:700 27px/1.2 ui-sans-serif,system-ui,sans-serif;white-space:nowrap}
.curb-tv.has-sound .tv-sound{opacity:0;transition:opacity .4s 1.2s}
.tv-glass:is(:hover,:focus-visible) .tv-sound{opacity:1!important;transition:none}
.tv-glass:focus-visible{outline:5px solid #ffd34d}
.tv-dial{position:absolute;left:81.5%;top:65.5%;width:13%;height:15%;border:0;border-radius:50%;background:none;cursor:pointer}
.tv-dial:is(:hover,:focus-visible){box-shadow:0 0 0 5px #ffd34d}
.tv-now{position:absolute;left:50%;top:99%;transform:translateX(-50%);margin:0;padding:4px 14px;border-radius:9px;background:#141038d9;color:#fdf1d3;font:25px "Tis Season Lettering","Trebuchet MS",sans-serif;white-space:nowrap}
.basket{position:absolute;display:grid;grid-template-rows:auto minmax(0,1fr) auto;gap:8px;padding:12px 14px;border:3px solid #141038;border-radius:18px;background:#fdf1d3;color:#141038;box-shadow:0 0 0 3px #ffca78,0 18px 40px #000a;font:14px/1.35 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;opacity:0;visibility:hidden;transition:opacity .3s,visibility .3s}
body[data-view=supporters] .basket.is-placed{opacity:1;visibility:visible}
.basket h2{display:flex;align-items:center;gap:8px;margin:0;font:27px/1 "Tis Season Lettering","Trebuchet MS",sans-serif}
.basket h2 span{flex:1}
.basket button{font:inherit;color:inherit;cursor:pointer}
.basket .why{width:28px;height:28px;padding:0;border:2px solid #141038;border-radius:50%;background:none;font:italic 700 16px/1 Georgia,serif}
.basket .body{overflow:auto;padding:2px 3px;margin:0 -3px;overscroll-behavior:contain;scrollbar-width:thin}
.basket .hint{margin:0;height:100%;min-height:104px;display:grid;place-content:center;justify-items:center;gap:6px;color:#5b4d6e;font-size:15px;text-align:center}
.basket .hint b{font-size:32px}
.basket .row{display:grid;grid-template-columns:38px 1fr auto;align-items:center;gap:10px;padding:5px 0}
.basket .row+.row{border-top:1.5px dashed #1410382e}
.basket .row img{width:38px;height:38px;border-radius:50%;box-shadow:0 0 0 2px #141038}
.basket .row strong{display:block;font:19px/1.1 "Tis Season Lettering","Trebuchet MS",sans-serif}
.basket .row small{color:#a30f56;font-weight:700}
.basket .step{display:flex;align-items:center;gap:3px}
.basket .step b{min-width:20px;text-align:center}
.basket .step button{width:28px;height:28px;padding:0;border:0;border-radius:50%;background:#1410381a;font-size:18px;line-height:1}
.basket .tray{display:grid;grid-auto-flow:column;grid-template-rows:repeat(var(--tray-rows,1),var(--tray-size,62px));grid-auto-columns:var(--tray-size,62px);gap:4px;overflow-x:auto;scrollbar-width:none}
.basket:not(.is-compact) .tray{display:none}
.basket .tray button{padding:0;border:0;background:none;font-size:12px;line-height:14px;font-weight:700}
.basket .tray :is([data-pick="85"],[data-pick="250"]){order:-1}
.basket .tray img{display:block;width:calc(var(--tray-size,62px) - 19px);aspect-ratio:1;margin:2px auto;border-radius:50%;box-shadow:0 0 0 2px #141038}
.basket .tray button[aria-pressed=true] img{box-shadow:0 0 0 2px #141038,0 0 0 6px #1fae6b}
.basket .tray button:disabled{opacity:.35}
.basket .pay{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;min-height:50px;padding:8px 14px;border:3px solid #141038;border-radius:14px;background:linear-gradient(90deg,#ffb52e,#ff5f8f);font:25px/1 "Tis Season Lettering","Trebuchet MS",sans-serif}
.basket .pay img{width:28px;height:28px}
.basket .pay:disabled{filter:grayscale(.75);opacity:.6;cursor:default}
.basket .status{min-height:19px;margin:7px 0 0;color:#5b4d6e;font-size:13px;text-align:center}
.basket :is(a,a:visited){color:#0b6e6a;font-weight:700;text-decoration:none;border-bottom:2px solid #19c5c0}
.basket :focus-visible{outline:3px solid #19c5c0;outline-offset:2px}
.basket .about{display:grid;gap:9px;margin:0;padding:0;list-style:none}
.basket .about li{display:grid;grid-template-columns:26px 1fr;gap:8px}
.basket .cheer{display:grid;justify-items:center;align-content:center;gap:7px;height:100%;text-align:center}
.basket .cheer b{font:27px/1 "Tis Season Lettering","Trebuchet MS",sans-serif}
.basket.is-compact .head{padding-left:var(--tv-room)}
.basket.is-compact{grid-template-rows:30px max(74px,calc(var(--tv-tall) - 38px)) minmax(0,1fr);gap:4px;padding:8px 12px}
.basket.is-compact .pay{min-height:46px}
.basket.is-compact .status{margin-top:4px}
.basket.is-compact .foot{order:1;padding-left:var(--tv-room);align-self:center}
.basket.is-compact .body{order:2}
@media (prefers-reduced-motion:reduce){.tv-snow{animation:none}.basket{transition:none}}
`;

const ABOUT = [
  ['🎟️', 'A Supporter token is an NFT on Base that says you stand behind a project.'],
  ['💚', 'Agency tokens fund our tools. W8W backs withinthevacuum’s Mandala Algorithm. TheJollyLaMa and withinthevacuum split the Into Decent Canopy sale equally.'],
  ['🎁', 'Keep it or send it to someone you love. Only W8W can currently be relisted on DecentMarket. Other markets set their own rules.'],
  ['🔑', 'Some open doors. DVert and DecentBusking open the Ad Studio; the OutReach pair opens the OutReach studio.'],
  ['🌱', 'It’s a collectible, not an investment.'],
];

/** Everything the close-up shows, in stage pixels, for any screen shape. */
export function planCorner(width, height, { strip = 48 } = {}) {
  const gap = 12;
  const tv = (x, bottom, w) => ({ x, y: bottom - (w * TV.h) / TV.w, w });
  if (width / height > 1.2) {
    const tallest = height - gap - strip;
    const pw = Math.max(280, Math.min(width - 250 - gap * 3, tallest * RATIO));
    const ph = pw / RATIO;
    const rest = width - pw - gap * 3;
    const top = Math.max(gap, (height - strip - ph) / 2);
    const curb = top + ph + 14;
    // Room to spare: TV and basket stand side by side. Otherwise the basket hangs above the TV.
    const bw = Math.min(330, rest * 0.52);
    const tw = Math.min(rest - bw - gap, 360, (ph * 0.72 * TV.w) / TV.h);
    if (tw >= 270) {
      const left = (width - (pw + tw + bw + gap * 2)) / 2;
      return { poster: { x: left, y: top, w: pw }, tv: tv(left + pw + gap, curb, tw),
        basket: { x: left + pw + tw + gap * 2, y: top, w: bw, h: ph }, compact: pw < 600 };
    }
    const column = Math.min(rest, 380);
    const low = Math.min(column, (ph * 0.52 * TV.w) / TV.h);
    const left = (width - (pw + column + gap)) / 2;
    const set = tv(left + pw + gap + (column - low) / 2, curb, low);
    return { poster: { x: left, y: top, w: pw }, tv: set,
      basket: { x: left + pw + gap, y: top, w: column, h: set.y - top - 2 }, compact: pw < 600 };
  }
  // Upright phones: poster on top, then the TV beside the total, then every token in a tray to swipe.
  const pw = Math.min(width - gap, height * 0.42 * RATIO);
  const y = pw / RATIO + 16;
  const bw = Math.min(width - gap, 560);
  const x = (width - bw) / 2;
  const h = height - y - strip;
  const tw = Math.max(92, Math.min(((h - 96) * TV.w) / TV.h, bw * 0.4, 190));
  const tall = (tw * TV.h) / TV.w;
  const room = h - Math.max(112, tall) - 26;
  return { poster: { x: (width - pw) / 2, y: 6, w: pw }, tv: tv(x + 10, y + 8 + tall, tw), basket: { x, y, w: bw, h },
    compact: true, tvRoom: tw + 6, head: tall, trayRows: Math.max(1, Math.min(3, Math.floor(room / 66))), traySize: Math.max(46, Math.min(62, room)) };
}

export async function mountCorner(square = window.townSquare) {
  const { tilt } = square;
  const shop = parent !== window ? parent.DecentSupporterBasket : null;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);

  const board = document.createElement('div');
  board.className = 'corner-piece';
  const art = document.createElement('div');
  const zoom = document.createElement('button');
  zoom.className = 'corner-zoom';
  zoom.type = 'button';
  zoom.setAttribute('aria-label', 'Zoom to the holiday Supporter poster');
  board.append(art, zoom);
  const set = document.createElement('div');
  set.className = 'corner-piece curb-tv is-tuning';
  set.innerHTML = `<img src="${new URL('./dmtv.webp', import.meta.url).href}" alt="">
    <button type="button" class="tv-glass"><video playsinline muted preload="none"></video><i class="tv-snow"></i><span class="tv-sound"></span></button>
    <button type="button" class="tv-dial" aria-label="Change the channel" title="Change the channel"></button><p class="tv-now"></p>`;
  const card = document.createElement('section');
  card.className = 'basket';
  card.setAttribute('aria-label', 'Your Supporter basket');
  card.innerHTML = `<h2 class="head"><i style="font-style:normal" aria-hidden="true">🧺</i><span>Your basket</span><button type="button" class="why" aria-label="What is a Supporter token?" aria-expanded="false">i</button></h2>
    <div class="body"></div>
    <div class="foot"><button type="button" class="pay"><img src="../../img/MetaMaskFox.png" alt=""><span></span></button><p class="status" role="status"></p></div>`;
  tilt.append(board, set, card);
  zoom.addEventListener('click', () => square.show('supporters'));

  // ── Placement: the square's camera drives it all ─────────────────────────
  const stage = () => ({ width: tilt.clientWidth, height: tilt.clientHeight });
  const strip = matchMedia('(pointer: coarse)').matches ? 56 : 48;
  const plan = () => { const { width, height } = stage(); return planCorner(width, height, { strip }); };
  square.views.supporters = () => {
    const { width, height } = stage();
    const { poster: p } = plan();
    const scale = p.w / BOARD.w;
    return [BOARD.x - p.x / scale, BOARD.y - p.y / scale, width / scale, height / scale];
  };
  let poster = null;
  let visiting = !document.documentElement.classList.contains('embed');
  let atPoster = false;
  const onScreen = rect => rect.left < stage().width && rect.left + rect.width > 0;
  const put = (node, x, y, w, depth, native) => {
    const at = square.place(x, y, depth);
    node.style.transform = `translate(${at.left.toFixed(2)}px,${at.top.toFixed(2)}px) scale(${((w * at.scale) / native).toFixed(5)})`;
    return { left: at.left, width: w * at.scale };
  };
  function place() {
    const p = plan();
    const target = square.views.supporters();
    if (square.view === 'supporters') atPoster = true;
    else if (square.view !== 'square') atPoster = false;
    // How far the camera has travelled from the open square to the poster.
    const near = atPoster ? Math.max(0, Math.min(1, (square.width - square.box[2]) / (square.width - target[2]))) : 0;
    const seen = put(board, BOARD.x, BOARD.y, BOARD.w, 22, POSTER.width);
    const scale = p.poster.w / BOARD.w;
    const mix = (from, to) => from + (to - from) * near;
    const height = (CURB.w * TV.h) / TV.w;
    const tv = put(set, mix(CURB.x, target[0] + p.tv.x / scale), mix(CURB.bottom - height, target[1] + p.tv.y / scale), mix(CURB.w, p.tv.w / scale), 34, TV.w);
    Object.assign(card.style, { left: `${p.basket.x}px`, top: `${p.basket.y}px`, width: `${p.basket.w}px`, maxHeight: `${p.basket.h}px`, height: p.compact ? `${p.basket.h}px` : '' });
    card.style.setProperty('--tv-room', `${p.tvRoom || 0}px`);
    card.style.setProperty('--tv-tall', `${p.head || 0}px`);
    card.style.setProperty('--tray-rows', String(p.trayRows || 1));
    card.style.setProperty('--tray-size', `${p.traySize || 62}px`);
    card.classList.toggle('is-compact', p.compact);
    card.classList.toggle('is-placed', near > 0.97);
    art.toggleAttribute('inert', square.view !== 'supporters');
    poster?.setDetail(seen.width * devicePixelRatio);
    poster?.setPlaying(visiting && onScreen(seen));
    power(visiting && onScreen(tv));
  }

  // ── DMTv ────────────────────────────────────────────────────────────────
  const video = set.querySelector('video');
  const glass = set.querySelector('.tv-glass');
  let channel = 0;
  let source = 0;
  let powered = false;
  let started = !matchMedia('(prefers-reduced-motion: reduce)').matches; // Otherwise it waits for a tap.
  const hush = on => { if (parent !== window) parent.document.dispatchEvent(new CustomEvent('dbusk:radio-hold', { detail: { source: 'curb-tv', on } })); };
  function setSound(on) {
    if (on === !video.muted && set.dataset.sound) return;
    video.muted = !on;
    set.dataset.sound = on ? 'on' : 'off';
    set.classList.toggle('has-sound', on);
    set.querySelector('.tv-sound').textContent = on ? '🔊' : started ? '🔇 Tap for sound' : '▶ Tap to play';
    glass.setAttribute('aria-label', on ? 'Mute the DMTv' : 'Hear the DMTv; the radio waits');
    glass.setAttribute('aria-pressed', String(on));
    hush(on);
  }
  const play = () => started && video.play().catch(() => {
    if (!powered || video.muted) return;
    setSound(false);
    return video.play().catch(() => {});
  });
  function tune(next) {
    channel = (next + ADS.length) % ADS.length;
    source = 0;
    set.classList.add('is-tuning');
    set.querySelector('.tv-now').textContent = `📺 ${ADS[channel].title}`;
    video.src = sources(ADS[channel])[0];
    if (powered) void play();
  }
  function power(on) {
    if (on === powered) return;
    powered = on;
    if (!on) { video.pause(); setSound(false); return; }
    if (!video.src) tune(0); else void play();
  }
  video.volume = 0.9;
  video.addEventListener('playing', () => set.classList.remove('is-tuning'));
  video.addEventListener('waiting', () => set.classList.add('is-tuning'));
  video.addEventListener('ended', () => tune(channel + 1));
  video.addEventListener('error', () => {
    const next = sources(ADS[channel])[++source];
    if (next) { video.src = next; if (powered) void play(); }
    else setTimeout(() => { if (powered) tune(channel + 1); }, 5000);
  });
  glass.addEventListener('click', () => { started = true; setSound(video.muted); if (powered) void play(); });
  set.querySelector('.tv-dial').addEventListener('click', () => tune(channel + 1));
  setSound(false);
  // A link straight to this poster is about to land here, so warm the set up during the flight.
  const warm = () => { if (!video.src) { video.preload = 'auto'; tune(0); } };
  if (visiting || new URLSearchParams(parent.location.search).get('poster') === 'supporters') {
    if (document.readyState === 'complete') warm(); else addEventListener('load', warm, { once: true });
  }

  // ── Basket ──────────────────────────────────────────────────────────────
  const body = card.querySelector('.body');
  const payButton = card.querySelector('.pay');
  const status = card.querySelector('.status');
  const why = card.querySelector('.why');
  let state = null;
  const row = line => `<div class="row"><img src="${supporterArtUrl(SUPPORTER_TOKENS.find(entry => entry.id === line.id))}" alt="">
    <div><strong>${line.name}</strong><small>${line.price || ''}${line.id === 85 ? ' · withinthevacuum' : line.id === 250 ? ' · 50/50 collab' : ''}</small></div>
    <div class="step"><button type="button" data-less="${line.id}" aria-label="One less ${line.name}">−</button><b>${line.quantity}</b><button type="button" data-more="${line.id}" aria-label="One more ${line.name}"${line.quantity >= (line.available || 1) ? ' disabled' : ''}>+</button></div></div>`;
  const tray = () => `<div class="tray">${SUPPORTER_TOKENS.map(entry => {
    const item = state?.shelf.get(entry.id);
    const picked = state?.lines.some(line => line.id === entry.id);
    return `<button type="button" data-pick="${entry.id}" aria-pressed="${Boolean(picked)}" aria-label="${entry.name} ${editionLabel(entry)} ${item?.price || ''}"${item ? '' : ' disabled'}><img src="${supporterArtUrl(entry)}" alt="">${item?.price || '—'}</button>`;
  }).join('')}</div>`;
  function render() {
    const about = why.getAttribute('aria-expanded') === 'true';
    const lines = state?.lines || [];
    for (const entry of SUPPORTER_TOKENS) {
      if (state?.loaded) poster?.setStatus(entry.id, state.shelf.get(entry.id));
      poster?.setPicked(entry.id, lines.find(line => line.id === entry.id)?.quantity || 0);
    }
    const scroll = body.scrollTop;
    const trayScroll = body.querySelector('.tray')?.scrollLeft;
    if (about) body.innerHTML = `<ul class="about">${ABOUT.map(([icon, text]) => `<li><span aria-hidden="true">${icon}</span><span>${text}</span></li>`).join('')}</ul>`;
    else if (state?.phase === 'done' && state.receipt) {
      body.innerHTML = `<div class="cheer"><b>🎉 They’re yours!</b><span></span>${state.receipt.url ? `<a href="${state.receipt.url}" target="_blank" rel="noopener">See it on BaseScan ↗</a>` : ''}</div>`;
      body.querySelector('span').textContent = state.receipt.names.join(' · ');
    } else {
      body.innerHTML = tray() + (lines.length ? lines.map(row).join('') : card.classList.contains('is-compact') ? '' : '<p class="hint"><b aria-hidden="true">🎄</b>Tap an ornament<br>to drop it in</p>');
      if (trayScroll) body.querySelector('.tray').scrollLeft = trayScroll;
    }
    body.scrollTop = scroll;
    const busy = state?.phase === 'busy';
    const unsure = state?.phase === 'unsure';
    payButton.disabled = Boolean(shop) && (busy || !unsure && !(state?.total > 0n));
    payButton.querySelector('span').textContent = unsure ? 'Check again' : busy ? 'One moment…' : state?.total > 0n ? `Pay ${state.totalLabel}` : 'Pay';
    status.textContent = state?.message || (state?.count ? `${state.count} token${state.count > 1 ? 's' : ''} · USDC on Base` : 'USDC on Base');
  }
  why.addEventListener('click', () => { why.setAttribute('aria-expanded', String(why.getAttribute('aria-expanded') !== 'true')); render(); });
  body.addEventListener('click', event => {
    const hit = event.target.closest('button');
    if (!hit || !shop) return;
    const { pick, less, more } = hit.dataset;
    const id = Number(pick || less || more);
    if (pick) shop.toggle(id);
    else shop.setQuantity(id, (state.lines.find(line => line.id === id)?.quantity || 0) + (more ? 1 : -1));
  });
  payButton.addEventListener('click', () => { if (shop) void shop.checkout(); else top.location.href = APP; });

  // ── Notes that follow the pointer, on the same paper as the rest of the square ──
  const tip = document.getElementById('tip');
  const note = (entry, event) => {
    const item = state?.shelf.get(entry.id);
    tip.innerHTML = `<div class="k">${editionLabel(entry)}</div><b></b><span></span><div class="m"></div>`;
    tip.querySelector('b').textContent = entry.name;
    tip.querySelector('span').textContent = entry.blurb;
    tip.querySelector('.m').textContent = [`#${entry.id}`, item ? `${item.available} on sale` : 'not on sale right now', entry.opens && `🔑 ${entry.opens}`].filter(Boolean).join(' · ');
    tip.style.opacity = 1;
    tip.style.left = `${Math.min(innerWidth - 316, event.clientX + 18)}px`;
    tip.style.top = `${Math.max(8, Math.min(innerHeight - 130, event.clientY + 18))}px`;
  };
  if (matchMedia('(hover: hover)').matches) {
    art.addEventListener('pointermove', event => {
      const hit = event.target.closest?.('.orn');
      if (hit && square.view === 'supporters') note(SUPPORTER_TOKENS.find(entry => entry.id === Number(hit.dataset.supporter)), event);
      else tip.style.opacity = 0;
    });
    art.addEventListener('pointerleave', () => { tip.style.opacity = 0; });
  }

  poster = await mountPoster(art, {
    href: entry => `${APP}&basket=${entry.id}`,
    onPick(entry, event) {
      if (!shop || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      shop.toggle(entry.id);
    },
  });
  shop?.subscribe(next => { state = next; render(); });
  render();
  square.watchers.add(place);
  document.addEventListener('dbusk:square-view', () => { visiting = true; place(); void shop?.load().catch(() => {}); });
  document.addEventListener('dbusk:square-leave', () => { visiting = false; place(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) poster.setPlaying(false); else place(); });
  place();
  if (visiting) void shop?.load().catch(() => {});
}
