// Assembles a DVert from a studio timeline with ffmpeg. The ad is a list of beats; each beat has a sound mode
// (birds, bed under the voice, musical finale, outro birds), an optional narration take placed at its start,
// and the scenes and posters shown during it. Under the narration the song plays quietly and flows on into its
// climax, which lands once the last spoken line has finished. Pure planning lets the mix be checked without ffmpeg.
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { DEVERT_MAX_AD_SECONDS } from '../js/devert-scheduler.mjs';
import { backdropStretch } from '../js/ad-motion-plan.mjs';

export const FINAL_SIZE = { width: 1280, height: 720 };
export const PREVIEW_SIZE = { width: 640, height: 360 };
export const VOICE_LEAD = 0.6;
const VOICE_TAIL = 0.6;
const FPS = 30;
const RATE = 44100;
const FADE = 1;
const RAMP = 1.5;
/** Bird-loop level per beat; the voice also ducks everything underneath it while it speaks. */
export const BIRD_LEVELS = { birds: 1, bed: 0.5, finale: 0.45, outro: 0.8 };
const SONG_LEVEL = 0.95;
/** The song under the narration: gentle, and ducked further while the voice speaks. */
const SONG_BED = 0.3;
/** Seconds of song a voiced finale keeps after its last word. */
export const FINALE_SONG = 10;
const HOOK_GAP = 0.4;
const LOOP_SEAM = 1;
/** A separated bed is a whole recording, so its loop uses a longer crossfade than a chosen song window. */
const BED_SEAM = 2;
/** Seconds before a kept original ends that the continuation's bed starts rising under its fade. */
const BED_HANDOFF = 2;
const ORIGINAL_BLEND = 0.06;
/** Changes when the renderer's look or mix changes, so earlier cuts show as needing a re-render. */
export const RENDER_STYLE = 5;
// The Canopy tutorial was captured with Playwright's action captions in its top band. Its local-demo label sits
// in the bottom-left corner (about 1–29 % across, 94–98 % down) and stays fully opaque.
const DEMO_CAPTION_BAND = 0.065;
const DEMO_LABEL = { w: 0.33, h: 0.1 };
/** Gray level below which the tutorial's page background counts as dark and starts letting the forest through. */
const DARK_UI = 60;
const FFMPEG = () => process.env.FFMPEG_PATH || 'ffmpeg';
export const CREDIT_FONT = fileURLToPath(new URL('./assets/poster-fonts/WorkSans.ttf', import.meta.url));
const CREDIT_DISPLAY_FONT = fileURLToPath(new URL('./assets/poster-fonts/Shrikhand-Regular.ttf', import.meta.url));
const CREDIT_VINE_FONT = fileURLToPath(new URL('./assets/poster-fonts/HennyPenny-Regular.ttf', import.meta.url));
/**
 * Credit lettering per style: the font, how far it sways (px at 720p) and whether the scene's own light fills the letters.
 * Optional: `name`/`role`/`gap` sizes as a share of the height, `drift` (px of side-to-side wander), `hue` (seconds per
 * colour cycle), `glow` (halo colour and strength instead of a dark outline), `split` (px of colour fringing) and `opacity`.
 */
const CREDIT_LOOKS = {
  readable: { font: CREDIT_FONT, sway: 0, lit: false, wide: 0.56 },
  flourish: { font: CREDIT_DISPLAY_FONT, sway: 3, lit: true, wide: 0.6 },
  wild: { font: CREDIT_VINE_FONT, sway: 5, lit: true, wide: 0.56 },
  untamed: { font: CREDIT_VINE_FONT, sway: 8, lit: true, wide: 0.56 },
  cosmic: { font: CREDIT_VINE_FONT, sway: 6, lit: true, wide: 0.56, name: 0.05, role: 0.032, gap: 0.042, drift: 14, hue: 9,
    glow: { color: '0x5b2bd6', strength: 0.5 }, split: 3, opacity: 0.85 },
};
const CREDIT_HOLD = { min: 2, max: 5 };
const CREDIT_LOGOS = Object.fromEntries(['elevenlabs', 'runway'].map(name =>
  [name, fileURLToPath(new URL(`../img/ad-credits/${name}.png`, import.meta.url))]));
const GATEWAYS = ['https://gateway.pinata.cloud/ipfs/', 'https://ipfs.io/ipfs/', 'https://dweb.link/ipfs/'];
const GATEWAY_RETRY_MS = 4000;
let ownGateways = [];
/** The account's dedicated Pinata gateway is tried first; public gateways rate-limit shared hosting IPs. */
export function setAdIpfsGateways(gateways) {
  ownGateways = [gateways].flat().filter(value => typeof value === 'string' && value);
}
const gatewayUrl = (gateway, cid) => {
  const [base, query = ''] = gateway.split('?');
  return `${base.replace(/\/?$/, '/')}${cid}${query ? `?${query}` : ''}`;
};
const MAX_SOURCE_BYTES = 250 * 1024 * 1024;
const CACHE_DIR = join(tmpdir(), 'dvert-cache');
const CACHE_FILES = 16;
// Floating project art is cached apart from the sources, so many small images never evict a render's own footage.
const ART_CACHE_DIR = join(tmpdir(), 'dvert-art');
const ART_CACHE_FILES = 64;
const MAX_ART_BYTES = 30 * 1024 * 1024;
const ART_BOX = { width: 0.22, height: 0.3 };
const ART_PER_BEAT = 2;
const ART_OPACITY = 0.92;

const n = value => Number(Number(value).toFixed(3));
const filterPath = path => `'${String(path).replace(/\\/g, '/').replace(/'/g, "\\'").replace(/:/g, '\\:')}'`;

/** Splits the credits line into title cards: "role: name" entries keep the role above the name; long text wraps. */
export function creditCards(text, width = 38) {
  const cards = [];
  for (const entry of String(text || '').split(/\s*[•\n]\s*/).map(part => part.trim()).filter(Boolean)) {
    const pair = entry.match(/^([^:]{1,60}):\s+(.+)$/);
    let line = '';
    const lines = [];
    for (const word of (pair ? pair[2] : entry).split(/\s+/)) {
      if (line && line.length + 1 + word.length > width) { lines.push(line); line = word; } else line = line ? `${line} ${word}` : word;
    }
    lines.push(line);
    lines.forEach((name, i) => cards.push({ role: pair && i === 0 ? pair[1].trim() : '', name }));
  }
  return cards;
}

const CREDIT_ROBOT = /^(elevenlabs|runway)\b/i;

/**
 * Gives every card its own moment between `from` and `to`, outside the `blocked` stretches (screen recordings).
 * `spans` say whose work is on screen when ({ start, end, by, art }): a person's card shows over their own work, and an
 * AI tool's card keeps off work a person made (their pictures first of all: `art`), so it never reads as the maker
 * of someone's art. When the open time
 * is too short for a readable hold, the cards run over the recordings instead of being cut off.
 */
export function planCredits({ cards, from, to, blocked = [], spans = [] }) {
  if (!cards.length || to <= from) return [];
  const cut = (windows, holes) => {
    let out = windows;
    for (const [a, b] of holes) out = out.flatMap(([start, end]) => b <= start || a >= end ? [[start, end]] : [[start, a], [b, end]]);
    return out.filter(([start, end]) => end - start >= CREDIT_HOLD.min);
  };
  // Cards are spread over the open time; one never stays longer than CREDIT_HOLD.max, so long finales get pauses between them.
  const place = (list, windows, slot) => {
    const out = [];
    for (const [start, end] of windows) {
      for (let t = start; out.length < list.length && end - t >= Math.min(slot, CREDIT_HOLD.max) - 0.001; t += slot) {
        out.push({ ...list[out.length], start: n(t), seconds: n(Math.min(slot, CREDIT_HOLD.max)) });
      }
    }
    return out;
  };
  const fill = (list, windows) => {
    const open = windows.reduce((sum, [start, end]) => sum + end - start, 0);
    for (let slot = open / list.length; slot >= CREDIT_HOLD.min; slot *= 0.95) {
      const placed = place(list, windows, slot);
      if (placed.length === list.length) return placed;
    }
    return null;
  };
  const open = cut([[from, to]], blocked);
  const placed = [];
  const put = (list, ...choices) => {
    for (const windows of choices) {
      const out = fill(list, cut(windows, placed.map(card => [card.start, card.start + card.seconds])));
      if (out) return placed.push(...out);
    }
    return 0;
  };
  const within = holes => open.flatMap(([start, end]) => holes.map(([a, b]) => [Math.max(start, a), Math.min(end, b)]));
  const owned = spans.filter(span => span.by && !CREDIT_ROBOT.test(span.by));
  const rest = [], groups = new Map();
  for (const card of cards) {
    const maker = !CREDIT_ROBOT.test(card.name) && owned.find(span => card.name.toLowerCase().includes(span.by.toLowerCase()))?.by;
    if (maker) groups.set(maker, [...groups.get(maker) || [], card]);
    else rest.push(card);
  }
  let ok = true;
  for (const [maker, list] of groups) {
    if (!put(list, within(owned.filter(span => span.by === maker).map(span => [span.start, span.end])))) rest.push(...list);
  }
  const others = cut(open, owned.map(span => [span.start, span.end]));
  const offArt = cut(open, owned.filter(span => span.art).map(span => [span.start, span.end]));
  const robots = rest.filter(card => CREDIT_ROBOT.test(card.name)), people = rest.filter(card => !CREDIT_ROBOT.test(card.name));
  if (robots.length) ok &&= !!put(robots, others, offArt, open);
  if (people.length) ok &&= !!put(people, others, offArt, open);
  if (ok) return placed.sort((a, b) => a.start - b.start);
  const start = Math.max(0, Math.min(from, to - cards.length * CREDIT_HOLD.min));
  return place(cards, [[start, to]], (to - start) / cards.length);
}

/** Piecewise-linear level over time as an ffmpeg expression: [[t, level], ...] sorted by t. */
export function envelope(points) {
  let expr = String(n(points.at(-1)[1]));
  for (let i = points.length - 2; i >= 0; i--) {
    const [t0, v0] = points[i], [t1, v1] = points[i + 1];
    if (t1 <= t0) continue;
    const seg = v0 === v1 ? String(n(v0)) : `${n(v0)}+${n(v1 - v0)}*(t-${n(t0)})/${n(t1 - t0)}`;
    expr = `if(lt(t,${n(t1)}),${seg},${expr})`;
  }
  return expr;
}

/** The slowest a recording plays (as a multiple of its length) while a beat waits for its narration. */
const MAX_PACE = 1.6;

/**
 * Lays the beats end to end. A beat stretches to fit its narration take (a voiced finale also keeps
 * FINALE_SONG seconds for the song); a beat with no scenes continues the previous picture; a recording
 * assigned to consecutive beats keeps playing from where it left off. A recording on a stretched beat slows
 * down (up to MAX_PACE) so it still shows only that beat's part, and the next line starts on its own step.
 * `originals` maps a beat id to the length of a kept original's own soundtrack: it plays from the beat's first
 * frame, with no lead-in or tail, so it stays in step with the video it came with.
 */
export function planTimeline({ beats, scenes, takeSeconds = {}, originals = {}, posterSeconds = 5.5, fallbackScene = null }) {
  if (!beats.length) throw new Error('Add at least one beat');
  let t = 0;
  const planned = beats.map(beat => {
    const voice = takeSeconds[beat.id];
    const original = originals[beat.id];
    const room = original || (voice ? voice + VOICE_LEAD + (beat.music === 'finale' ? HOOK_GAP + FINALE_SONG : VOICE_TAIL) : 0);
    const seconds = n(original || Math.max(beat.seconds, room));
    const row = { id: beat.id, music: beat.music, start: n(t), seconds, stretched: n(seconds - beat.seconds), ...(original ? { own: true } : {}) };
    t += seconds;
    return row;
  });
  const D = n(t);
  if (D > DEVERT_MAX_AD_SECONDS) throw new Error(`The timeline runs ${D} s; DVerts can be at most ${DEVERT_MAX_AD_SECONDS} s`);
  const clips = [];
  const posters = [];
  const cursor = new Map();
  for (const beat of planned) {
    let own = scenes.filter(s => s.beat === beat.id && s.role !== 'poster');
    if (own.some(s => s.protectedDemo)) own = own.filter(s => s.protectedDemo);
    const planned = beat.seconds - beat.stretched;
    if (own.length) for (const scene of own) {
      const last = clips.at(-1);
      // Speaker boundaries are not picture edits. Read a continuous source only once.
      if (own.length === 1 && last?.scene.key === scene.key && (scene.kind === 'backdrop' ||
          scene.hold && last.scene.hold && !beat.stretched && last.span === last.seconds &&
          n(last.scene.from + last.seconds) === n(scene.from))) {
        last.seconds += beat.seconds;
        last.span += planned;
      } else clips.push({ scene, seconds: beat.seconds / own.length, span: planned / own.length });
    }
    else if (clips.length) { clips.at(-1).seconds += beat.seconds; clips.at(-1).span += planned; }
    else if (fallbackScene) clips.push({ scene: fallbackScene, seconds: beat.seconds, span: planned });
    else throw new Error('Give the first beat a scene');
    scenes.filter(s => s.beat === beat.id && s.role === 'poster').forEach((scene, i) => {
      const start = n(beat.start + 0.5 + i * posterSeconds);
      if (start < D - 2) posters.push({ scene, start, hold: posterSeconds });
    });
  }
  for (const clip of clips) {
    clip.seconds = n(clip.seconds);
    const { span } = clip;
    delete clip.span;
    if (clip.scene.kind !== 'video') continue;
    const key = clip.scene.key;
    // A set "starts at" jumps to that moment; 0 keeps playing on from where the same video last stopped.
    clip.from = n(clip.scene.from > 0 ? clip.scene.from : cursor.get(key) ?? 0);
    const pace = span > 0 ? Math.min(MAX_PACE, clip.seconds / span) : 1;
    if (pace > 1.02) clip.pace = n(pace);
    cursor.set(key, n(clip.from + clip.seconds / (clip.pace ? pace : 1)));
  }
  const voices = planned.filter(b => b.own || takeSeconds[b.id]).map(b => b.own
    ? { beat: b.id, at: b.start, seconds: originals[b.id], own: true, from: beats.find(beat => beat.id === b.id).take?.from || 0 }
    : { beat: b.id, at: n(b.start + VOICE_LEAD), seconds: takeSeconds[b.id] });
  return { D, beats: planned, clips, posters, voices };
}

/**
 * Project art drifts through each new beat like slow snowflakes: up to two pieces per beat, one in each outer third so
 * the centre stays clear, the second a little later, each lingering just past its beat to hand over to the next.
 * `art` is `{ beat, key }` per piece; kept original beats stay as they were made.
 */
export function planFloatingArt({ beats, art, D }) {
  const drifts = [];
  beats.forEach((beat, b) => {
    if (beat.own) return;
    const keys = [...new Set(art.filter(piece => piece.beat === beat.id).map(piece => piece.key))].slice(0, ART_PER_BEAT);
    keys.forEach((key, k) => {
      const start = n(beat.start + (k ? Math.min(2.5, beat.seconds * 0.3) : 0.3));
      const seconds = n(Math.min(beat.start + beat.seconds + 0.6, D) - start);
      if (seconds >= 1.5) drifts.push({ key, start, seconds, side: (b + k) % 2 ? 1 : -1 });
    });
  });
  return drifts;
}

/**
 * A tutorial recording set into the rainforest frame. Playwright's caption band is cropped, the edges feather into
 * the forest and later steps (depth 0 → 1) sink further in, a little greener and more see-through, while the
 * local-demo label stays fully opaque. A vision (the finale's last look at the map) also loses the label band,
 * because it shows no transaction, and dissolves into the forest. Any other project's `plain` recording keeps its
 * whole picture: it has no caption band or demo label to protect.
 */
function screenInForest({ i, W, H, depth, vision, length, plain = false, pace = 1 }) {
  const even = x => Math.max(2, Math.floor(x / 2) * 2);
  const scale = vision ? 0.9 : 0.94 - 0.08 * depth;
  const side = vision ? 0.14 : 0.035 + 0.035 * depth;
  const edge = vision ? 0.12 : 0.025;
  const alpha = Math.round(255 * (vision ? 0.8 : 1 - 0.1 * depth));
  // The tutorial's dark page background lets the forest through; text, cards and buttons stay solid.
  const floor = Math.round(255 * (vision ? 0.35 : 0.75 - 0.3 * depth));
  const tint = vision ? 1.4 : depth;
  const band = plain ? 0 : DEMO_CAPTION_BAND;
  const keep = 1 - band - (vision && !plain ? DEMO_LABEL.h : 0);
  const labelled = !vision && !plain;
  const screen = [...(pace > 1 ? [`setpts=${pace}*(PTS-STARTPTS)`] : []), ...(keep < 1 ? [`crop=iw:ih*${n(keep)}:0:ih*${band}`] : []),
    `scale=${even(W * scale)}:${even(H * scale)}:force_original_aspect_ratio=decrease:force_divisible_by=2`, 'setsar=1', `fps=${FPS}`];
  if (tint) screen.push(`colorbalance=rs=${n(-0.015 * tint)}:gs=${n(0.02 * tint)}:bs=${n(-0.01 * tint)}:` +
    `rm=${n(-0.02 * tint)}:gm=${n(0.03 * tint)}:rh=${n(0.04 * tint)}:gh=${n(0.03 * tint)}:bh=${n(-0.05 * tint)}`);
  // Pin colour before the split; otherwise the gray mask branches can make FFmpeg negotiate gray for the picture too.
  screen.push('format=yuv420p');
  const label = `drawbox=x=0:y=ih*${n(1 - DEMO_LABEL.h)}:w=iw*${DEMO_LABEL.w}:h=ih*${DEMO_LABEL.h}:color=white:t=fill`;
  const frame = ['lut=c0=0', `drawbox=x=iw*${n(side)}:y=ih*${edge}:w=iw*${n(1 - 2 * side)}:h=ih*${n(1 - 2 * edge)}:color=white:t=fill`,
    `lut=c0='if(gt(val,127),${alpha},0)'`];
  if (labelled) frame.push(label);
  frame.push(`gblur=sigma=${n(W * scale * side / 2.2)}:sigmaV=${n(H * scale * edge / 2.2)}`);
  const dissolve = vision ? `,fade=t=out:st=${n(length * 0.3)}:d=${n(length * 0.55)}:alpha=1` : '';
  return `${screen.join(',')},split=3[scr${i}][lum${i}][box${i}];` +
    `[lum${i}]format=gray,lut=c0='if(lt(val,${DARK_UI}),${floor}+(255-${floor})*val/${DARK_UI},255)'${labelled ? `,${label}` : ''}[key${i}];` +
    `[box${i}]format=gray,${frame.join(',')}[edge${i}];[key${i}][edge${i}]blend=all_mode=multiply[mask${i}];` +
    `[scr${i}][mask${i}]alphamerge${dissolve}[sa${i}];[forest${i}][sa${i}]overlay=(W-w)/2:(H-h)/2:shortest=1`;
}

/** ffmpeg arguments for a planned timeline; paths come from `files` keyed by scene key / beat id. */
export function buildAdRenderArgs({ plan, production, musicPath, atmosphere = null, voicePaths = {}, scenePaths, framePath = null, credits = [],
  creditLogos = [], out, stemOut = null, size = FINAL_SIZE, window = null, backdrop = null, art = [] }) {
  const { D, beats, clips, posters, voices } = plan;
  const { width: W, height: H } = size;
  const preview = size.width < FINAL_SIZE.width;
  // No song: a silent bed of the same shape keeps the bird loop, finale and ducking graph unchanged.
  const silence = n(D + (production.birdEnd ?? (production.birdStart ?? 0) + 8) + Math.max(0, production.finaleStart ?? 0) + 10);
  const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
    ...(atmosphere || musicPath ? ['-i', atmosphere?.path || musicPath] : ['-f', 'lavfi', '-t', String(silence), '-i', `anullsrc=r=${RATE}:cl=stereo`])];
  for (const voice of voices) {
    if (voice.own) args.push('-ss', String(voice.from), '-t', String(voice.seconds));
    args.push('-i', voicePaths[voice.beat]);
  }
  const firstClip = 1 + voices.length;
  const starts = clips.map((_, i) => n(clips.slice(0, i).reduce((sum, c) => sum + c.seconds, 0)));
  // A motion backdrop's whole journey maps onto the whole ad (slowed, or at most twice as fast), so every picture that
  // uses it reads the matching stretch and the scenery keeps moving on behind each step. Each use is its own short input.
  // With `backdrop.from` a kept original fills [0, from] and the journey begins there instead: its first picture is
  // the original's last frame, so the cut to the generated picture is invisible. Clips that start earlier wait on it.
  const from = backdrop?.from > 0 ? backdrop.from : 0;
  const joinAt = backdrop?.joinAt;
  const stretch = backdrop ? backdropStretch(D, joinAt?.ad ?? from, backdrop.seconds - (joinAt?.video || 0)) : 1;
  const speedAt = start => joinAt && start < joinAt.ad ? joinAt.ad / joinAt.video : stretch;
  const videoAt = start => joinAt && start >= joinAt.ad ? joinAt.video + (start - joinAt.ad) / stretch :
    Math.max(0, start - from) / speedAt(start);
  const lead = start => Math.max(0, from - start);
  const backdropInput = (start, length) => ['-threads', '2', '-ss', String(n(Math.min(videoAt(start), Math.max(0, backdrop.seconds - 1)))),
    '-t', String(n(Math.max(0, length - lead(start)) / speedAt(start) + 0.5)), '-i', backdrop.path];
  const backdropMove = (length, start = 0) => `setpts=(PTS-STARTPTS)*${n(speedAt(start))},fps=${FPS},scale=${W}:${H}:force_original_aspect_ratio=increase,` +
    `crop=${W}:${H},tpad=${lead(start) > 0 ? `start_mode=clone:start_duration=${n(lead(start))}:` : ''}stop_mode=clone:stop_duration=${n(length)}`;
  clips.forEach((clip, i) => {
    const length = n(clip.seconds + (i < clips.length - 1 ? FADE : 0) + 0.2);
    if (clip.scene.kind === 'backdrop') {
      if (!backdrop) throw new Error('The motion backdrop is unavailable');
      args.push(...backdropInput(starts[i], length));
      return;
    }
    // A held recording plays once and freezes on its last frame (for the crossfade) instead of looping its opening.
    args.push(...(clip.scene.kind === 'video' ? ['-threads', '2', '-ss', String(clip.from), ...(clip.scene.hold ? [] : ['-stream_loop', '-1']), '-t', String(n(length / (clip.pace || 1)))]
      : ['-loop', '1', '-framerate', String(FPS), '-t', String(length)]), '-i', scenePaths[clip.scene.key]);
  });
  const firstPoster = firstClip + clips.length;
  for (const poster of posters) args.push('-loop', '1', '-framerate', String(FPS), '-t', String(D), '-i', scenePaths[poster.scene.key]);
  const logos = credits.length ? [...new Set(creditLogos)].filter(name => CREDIT_LOGOS[name]) : [];
  const firstLogo = firstPoster + posters.length;
  for (const logo of logos) args.push('-loop', '1', '-framerate', String(FPS), '-t', String(D), '-i', CREDIT_LOGOS[logo]);

  const graph = [];
  // Each tutorial gets its own time-limited frame input. Splitting one endless input queued full-size frames for
  // every later tutorial and exhausted the worker's memory on the full cut.
  const frameInputs = new Map();
  let nextFrame = firstLogo + logos.length;
  const inForest = clip => clip.scene.protectedDemo || clip.scene.vision;
  clips.forEach((clip, i) => {
    if (!inForest(clip)) return;
    if (!framePath && !backdrop) throw new Error('The backdrop for the screen recordings is unavailable');
    const length = n(clip.seconds + (i < clips.length - 1 ? FADE : 0) + 0.2);
    args.push(...(backdrop ? backdropInput(starts[i], length) : ['-loop', '1', '-framerate', String(FPS), '-t', String(length), '-i', framePath]));
    frameInputs.set(i, nextFrame++);
  });
  // One still per second is enough input; the graph moves it at the full frame rate.
  const firstArt = nextFrame;
  for (const drift of art) args.push('-loop', '1', '-framerate', '1', '-t', String(Math.ceil(drift.seconds) + 1), '-i', drift.path);
  const demos = clips.filter(c => c.scene.protectedDemo);
  const clearIntervals = [];
  let clipStart = 0;
  const big = `${Math.round(W * 1.25 / 2) * 2}:${Math.round(H * 1.25 / 2) * 2}`;
  const drift = (i, frames) => `scale=${big}:force_original_aspect_ratio=increase,crop=${big},zoompan=z='${i % 2 ? `1.12-0.12*on/${frames}` : `1+0.12*on/${frames}`}':` +
    `x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${W}x${H}:fps=${FPS}`;
  clips.forEach((clip, i) => {
    const length = n(clip.seconds + (i < clips.length - 1 ? FADE : 0));
    const frames = Math.max(1, Math.ceil(length * FPS));
    // Stills drift slowly in or out so the forest keeps breathing; recordings and the backdrop keep their own motion.
    const paced = clip.pace ? `setpts=${clip.pace}*(PTS-STARTPTS),` : '';
    let move = clip.scene.kind === 'video' ? `${paced}scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${FPS}` +
      (clip.scene.hold ? `,tpad=stop_mode=clone:stop_duration=${n(length)}` : '')
      : clip.scene.kind === 'backdrop' ? backdropMove(length, starts[i]) : drift(i, frames);
    if (inForest(clip)) {
      const vision = !clip.scene.protectedDemo;
      const forest = backdrop ? backdropMove(length, starts[i]) : vision ? drift(i, frames) : `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}`;
      graph.push(`[${frameInputs.get(i)}:v]${forest},setsar=1[forest${i}]`);
      const depth = vision ? 1 : demos.length > 1 ? demos.indexOf(clip) / (demos.length - 1) : 0;
      move = screenInForest({ i, W, H, depth, vision, length, plain: !!clip.scene.plain, pace: clip.pace || 1 });
      if (!vision) clearIntervals.push(`between(t,${n(clipStart)},${n(clipStart + length)})`);
    }
    clipStart += clip.seconds;
    graph.push(`[${firstClip + i}:v]${move},setsar=1,format=yuv420p,trim=duration=${length},setpts=PTS-STARTPTS,settb=1/${FPS},fps=${FPS}[c${i}]`);
  });
  const notDemo = clearIntervals.length ? `not(${clearIntervals.join('+')})` : '';
  const when = (...conditions) => conditions.filter(Boolean).length ? `:enable='${conditions.filter(Boolean).join('*')}'` : '';
  const offDemo = when(notDemo);
  let video = 'c0';
  let offset = 0;
  for (let i = 1; i < clips.length; i++) {
    offset += clips[i - 1].seconds;
    graph.push(`[${video}][c${i}]xfade=transition=fade:duration=${FADE}:offset=${n(offset)}[x${i}]`);
    video = `x${i}`;
  }
  posters.forEach((poster, i) => {
    // Each poster shows for its hold, then melts into a faint ghost drifting to one side of the forest.
    const melt = n(poster.start + poster.hold);
    const side = i % 2 ? 1 : -1;
    graph.push(`[${firstPoster + i}:v]scale=${Math.round(W * 0.8)}:${Math.round(H * 0.84)}:force_original_aspect_ratio=decrease,` +
      `setsar=1,format=rgba,split[pa${i}][pb${i}]`);
    graph.push(`[pb${i}]colorchannelmixer=aa=0.16,fade=t=in:st=${melt}:d=1.6:alpha=1[ghost${i}]`);
    graph.push(`[pa${i}]fade=t=in:st=${poster.start}:d=0.8:alpha=1,fade=t=out:st=${melt}:d=1.6:alpha=1[show${i}]`);
    graph.push(`[${video}][ghost${i}]overlay=x='(W-w)/2+${side}*W*0.24':y='(H-h)/2':format=auto${offDemo}[g${i}]`);
    graph.push(`[g${i}][show${i}]overlay=x='(W-w)/2':y='(H-h)/2':format=auto${offDemo}[p${i}]`);
    video = `p${i}`;
  });
  art.forEach((drift, i) => {
    // Each piece falls gently through the upper part of an outer third, swaying and turning a little, above the credits.
    const { start, seconds, side } = drift;
    const fade = n(Math.min(1.2, seconds / 3));
    const phase = n(i * 1.3);
    graph.push(`[${firstArt + i}:v]scale=${Math.round(W * ART_BOX.width)}:${Math.round(H * ART_BOX.height)}:force_original_aspect_ratio=decrease,` +
      `format=rgba,fps=${FPS},trim=duration=${seconds},rotate=a='0.1*sin(2*PI*t/9+${phase})':c=none:ow=rotw(0.1):oh=roth(0.1),` +
      `fade=t=in:st=0:d=${fade}:alpha=1,fade=t=out:st=${n(seconds - fade)}:d=${fade}:alpha=1,` +
      `colorchannelmixer=aa=${ART_OPACITY},setpts=PTS-STARTPTS+${start}/TB[art${i}]`);
    const x = `W/2+${side}*W*0.3-w/2+W*0.02*sin(2*PI*(t-${start})/7+${phase})`;
    const y = `H*0.04+H*0.18*(t-${start})/${seconds}+H*0.01*sin(2*PI*(t-${start})/5)`;
    graph.push(`[${video}][art${i}]overlay=x='${x}':y='${y}':format=auto:eof_action=pass` +
      `${when(`between(t,${start},${n(start + seconds)})`, notDemo)}[drift${i}]`);
    video = `drift${i}`;
  });
  const finish = [];
  // Credits and tool logos wait for the finale so the opening artwork and its title stay clear. A remix with no song
  // finale keeps its original part clean and starts them on the first new beat.
  const lastOwn = beats.findLastIndex(b => b.own);
  const afterOwn = lastOwn >= 0 ? beats[lastOwn + 1] : null;
  const creditBeat = beats.find(b => b.music === 'finale') || afterOwn || beats[1] || beats[0];
  const creditFrom = n(Math.max(afterOwn?.start || 0, Math.min(creditBeat.start, Math.max(0, D - 10))));
  const fadeIn = `fade=t=in:st=${creditFrom}:d=1.5:alpha=1`;
  const shown = when(`gte(t,${creditFrom})`, notDemo);
  logos.forEach((logo, i) => {
    const height = Math.round(H * 0.055);
    graph.push(`[${firstLogo + i}:v]scale=${height}:${height},format=rgba,${fadeIn}[logo${i}]`);
    graph.push(`[${video}][logo${i}]overlay=x=${Math.round(W * 0.02) + i * (height + 12)}:y=H-${Math.round(H * 0.085)}:format=auto${shown}[brand${i}]`);
    video = `brand${i}`;
  });
  // Whose work is on screen when. The moving backdrop is Runway's between images and each image maker's around their image.
  const spans = clips.flatMap((clip, i) => {
    const start = starts[i], end = n(start + clip.seconds);
    const makers = backdrop?.seeds || [];
    if (clip.scene.kind !== 'backdrop' || makers.length < 2) return [{ start, end, by: clip.scene.by || '', art: clip.scene.kind === 'image' }];
    const move = backdrop.seconds / (makers.length - 1);
    const at = t => joinAt && t >= joinAt.video ? joinAt.ad + (t - joinAt.video) * stretch : from + t * speedAt(0);
    const edges = makers.flatMap((seed, k) => [[at((k - 0.35) * move), seed.by || ''], [at((k + 0.35) * move), 'Runway']]);
    return edges.map(([at, by], k) => ({ start: n(Math.max(start, at)), end: n(Math.min(end, edges[k + 1]?.[0] ?? end)), by, art: true }))
      .filter(span => span.end > span.start);
  });
  const cards = planCredits({ cards: credits, from: creditFrom, to: n(D - 1.5), spans,
    blocked: clearIntervals.map(text => text.match(/[\d.]+/g).map(Number)) });
  if (cards.length) {
    // Each credit is a title card in the lower third: it fades in, rises a little and sways, then makes room for the next.
    const look = CREDIT_LOOKS[production.creditStyle] || CREDIT_LOOKS.readable;
    const even = x => Math.max(2, Math.round(x / 2) * 2);
    const bandH = even(H * 0.3), bandY = even(H * 0.6);
    const fit = (text, size) => Math.round(Math.min(size, W * 0.9 / (Math.max(1, text.length) * look.wide)));
    const sway = look.sway ? `+${n(look.sway * H / 720)}*sin(2*PI*t/6)` : '';
    const drift = look.drift ? `+${n(look.drift * H / 720)}*sin(2*PI*t/11)` : '';
    const letters = cards.flatMap(card => {
      const end = n(card.start + card.seconds);
      const fade = n(Math.min(0.6, card.seconds / 4));
      const timing = `alpha='${look.opacity ? `${look.opacity}*` : ''}max(0,min(1,min((t-${card.start})/${fade},(${end}-t)/${fade})))':` +
        `enable='between(t,${card.start},${end})'`;
      const nameSize = fit(card.name, H * (look.name || 0.08)), roleSize = fit(card.role, H * (look.role || 0.042));
      const top = Math.round(bandH * 0.3) + (look.lit ? 0 : bandY);
      const line = (path, size, y) => `drawtext=fontfile=${filterPath(look.font)}:textfile=${filterPath(path)}:fontsize=${size}:fontcolor=white:expansion=none:` +
        (look.lit ? '' : `borderw=${Math.max(1, Math.round(H * 0.003))}:bordercolor=0x0b1a10@0.7:shadowcolor=0x000000@0.5:shadowx=1:shadowy=2:`) +
        `x='(w-tw)/2${drift}':y='${y}-${n(H / 240)}*(t-${card.start})${sway}':${timing}`;
      return [...(card.role ? [line(card.rolePath, roleSize, top)] : []), line(card.namePath, nameSize, top + Math.round(H * (look.gap || 0.058)))];
    });
    if (look.lit) {
      // The letters are cut from the scene itself, brightened: they carry its colours and move with it. A soft dark
      // halo of the same shape keeps them readable on any picture; a glow look trades that halo for coloured light.
      const during = `:enable='between(t,${cards[0].start},${n(cards.at(-1).start + cards.at(-1).seconds)})'`;
      const halo = look.glow ? { color: look.glow.color, sigma: H / 60, level: `min(235,val*4)*${look.glow.strength}` }
        : { color: '0x04140a', sigma: H / 80, level: 'min(235,val*4)' };
      graph.push(`[${video}]split[cmain][cband]`,
        `[cband]crop=${W}:${bandH}:0:${bandY},gblur=sigma=${n(H / 180)},eq=saturation=1.6,` +
          `${look.hue ? `hue=H='2*PI*t/${look.hue}':s=1.5,` : ''}lutyuv=y='185+val*0.27'[cfill]`,
        `color=c=black:s=${W}x${bandH}:r=${FPS}:d=${D},format=gray,${letters.join(',')},split[cm1][cm2]`,
        '[cfill][cm1]alphamerge[clit]',
        `[cm2]gblur=sigma=${n(halo.sigma)},lut=y='${halo.level}'[chm]`,
        `color=c=${halo.color}:s=${W}x${bandH}:r=${FPS}:d=${D},format=yuv420p[chc]`, '[chc][chm]alphamerge[chalo]',
        `[cmain][chalo]overlay=0:${bandY}${during}[ch]`);
      let lit = 'ch';
      if (look.split) {
        // Faint magenta and cyan copies either side fringe the letters like light through a prism.
        const shift = Math.max(1, Math.round(look.split * H / 720));
        graph.push('[clit]split=3[clit0][cmag][ccyan]',
          '[cmag]format=rgba,colorchannelmixer=rr=1:gg=0:bb=1:aa=0.45[cmagf]',
          '[ccyan]format=rgba,colorchannelmixer=rr=0:gg=1:bb=1:aa=0.45[ccyanf]',
          `[ch][cmagf]overlay=-${shift}:${bandY}${during}[chm1]`, `[chm1][ccyanf]overlay=${shift}:${bandY}${during}[chm2]`);
        lit = 'chm2';
      }
      graph.push(`[${lit}][${look.split ? 'clit0' : 'clit'}]overlay=0:${bandY}${during}[credited]`);
      video = 'credited';
    } else finish.push(...letters);
  }
  // A kept original opens as it was made; only an ad that starts fresh fades in.
  if (!beats[0].own) finish.push('fade=t=in:st=0:d=1.5');
  if (!beats.at(-1).own) finish.push(`fade=t=out:st=${n(Math.max(0, D - 2.5))}:d=2.5`);
  finish.push(`trim=duration=${D}`, 'setpts=PTS-STARTPTS');
  graph.push(`[${video}]${finish.join(',')}[v]`);

  const fmt = `aresample=${RATE},aformat=sample_fmts=fltp:channel_layouts=stereo`;
  const birdStart = atmosphere ? atmosphere.loop?.start ?? 0 : production.birdStart ?? 0;
  const birdEnd = atmosphere ? atmosphere.loop?.end ?? atmosphere.seconds : production.birdEnd ?? birdStart + 8;
  const finale = beats.filter(b => !atmosphere && !b.own && b.music === 'finale');
  // A kept original brings its own atmosphere. Never layer a second copy of its bed or dialogue.
  const birdLevel = beat => beat.own ? 0 : atmosphere ? 1 : BIRD_LEVELS[beat.music];
  const birdPoints = [[0, birdLevel(beats[0])]];
  for (let i = 1; i < beats.length; i++) {
    const before = beats[i - 1], next = beats[i];
    if (before.own && next.own) continue;
    // Leaving an original, the bed rises under its closing fade so the continuation never opens on silence.
    const start = next.own ? next.start - ORIGINAL_BLEND : before.own ? Math.max(before.start, next.start - BED_HANDOFF) : next.start;
    const end = next.own || before.own ? next.start : Math.min(next.start + RAMP, next.start + next.seconds);
    birdPoints.push([start, birdLevel(before)], [end, birdLevel(next)]);
  }
  graph.push(`[0:a]${fmt},asplit=2[m1][m2]`);
  // The loop's tail crossfades into its own head, so each repeat flows on without a skip. Built from afade + amix
  // because acrossfade fed from one asplit outputs nothing on FFmpeg 7.
  const loopFrom = Math.round(birdStart * RATE), loopTo = Math.round(birdEnd * RATE), loopLength = loopTo - loopFrom;
  const seam = Math.max(1, Math.round(Math.min(atmosphere ? BED_SEAM : LOOP_SEAM, (birdEnd - birdStart) / 4) * RATE));
  graph.push(`[m1]atrim=start_sample=${loopFrom}:end_sample=${loopTo},asetpts=N/SR/TB,asplit=3[lm][lt][lh]`,
    `[lm]atrim=start_sample=${seam}:end_sample=${loopLength - seam},asetpts=N/SR/TB[lbody]`,
    `[lt]atrim=start_sample=${loopLength - seam},asetpts=N/SR/TB,afade=t=out:ns=${seam}:curve=qsin[lout]`,
    `[lh]atrim=end_sample=${seam},afade=t=in:ns=${seam}:curve=qsin[lin]`,
    '[lout][lin]amix=inputs=2:duration=longest:normalize=0[lseam]');
  graph.push(`[lbody][lseam]concat=n=2:v=0:a=1,aloop=loop=-1:size=${loopLength - seam},` +
    `atrim=end=${D},asetpts=N/SR/TB,volume='${envelope(birdPoints)}':eval=frame[birds]`);
  let bed = 'birds';
  if (finale.length) {
    const from = finale[0].start;
    const to = n(finale.at(-1).start + finale.at(-1).seconds);
    const finaleIds = new Set(finale.map(b => b.id));
    const spoken = voices.filter(v => finaleIds.has(v.beat) && v.seconds).map(v => v.at + v.seconds);
    // The climax (the finale cue) lands just after the finale's last spoken line. Before that the song plays on
    // quietly under the narration, joined to the same timeline, so it flows straight into the climax.
    const hook = n(spoken.length ? Math.min(to, Math.max(from, Math.max(...spoken) + HOOK_GAP)) : from);
    const shift = production.finaleStart != null ? production.finaleStart - hook : birdStart;
    const bedBeat = beats.find(b => b.music === 'bed' && !b.own && b.start < hook);
    let enter = Math.max(bedBeat ? bedBeat.start : hook, -shift);
    // Never replay the stretch of song the bird loop is cut from.
    if (enter + shift < birdEnd && hook + shift > birdStart) enter = Math.max(enter, birdEnd - shift);
    enter = n(Math.min(enter, hook));
    const levels = [[0, 0], [enter, 0]];
    if (enter < hook) levels.push([Math.min(enter + 4, hook), SONG_BED], [hook, SONG_BED]);
    levels.push([Math.min(hook + (enter < hook ? RAMP : 2.5), to), SONG_LEVEL], [to, SONG_LEVEL], [to + 3, 0]);
    const rising = levels.filter((point, i) => i === 0 || point[0] > levels[i - 1][0]);
    graph.push(`[m2]atrim=start=${n(enter + shift)}:end=${n(to + shift + 3)},asetpts=N/SR/TB,adelay=${Math.round(enter * 1000)}:all=1,` +
      `volume='${envelope(rising)}':eval=frame[song]`);
    graph.push('[birds][song]amix=inputs=2:duration=first:normalize=0[bed]');
    bed = 'bed';
  } else graph.push('[m2]anullsink');
  let mix = bed;
  // Narration ducks the bed and goes into the narration stem; a kept original's soundtrack does neither.
  const talk = voices.map((voice, i) => ({ voice, i })).filter(({ voice }) => !voice.own);
  const kept = voices.map((voice, i) => ({ voice, i })).filter(({ voice }) => voice.own);
  voices.forEach((voice, i) => graph.push(`[${1 + i}:a]${fmt},${voice.own ? `atrim=duration=${voice.seconds},asetpts=N/SR/TB,` : ''}` +
    `adelay=${Math.round(voice.at * 1000)}:all=1[v${i}]`));
  if (talk.length) {
    const parts = talk.map(({ i }) => `[v${i}]`).join('');
    graph.push(`${parts}amix=inputs=${talk.length}:duration=longest:normalize=0,apad=whole_dur=${D},atrim=end=${D},` +
      `asplit=${stemOut ? 3 : 2}[vmix][vkey]${stemOut ? '[stem]' : ''}`);
    graph.push(`[${bed}][vkey]sidechaincompress=threshold=0.02:ratio=8:attack=15:release=450[ducked]`);
    graph.push('[ducked][vmix]amix=inputs=2:duration=first:normalize=0[mixed]');
    mix = 'mixed';
  }
  if (kept.length) {
    graph.push(`${kept.map(({ i }) => `[v${i}]`).join('')}amix=inputs=${kept.length}:duration=longest:normalize=0[original]`,
      `[${mix}][original]amix=inputs=2:duration=first:normalize=0[withoriginal]`);
    mix = 'withoriginal';
  }
  graph.push(`[${mix}]atrim=end=${D}${beats[0].own ? '' : ',afade=t=in:d=1.5'}` +
    `${beats.at(-1).own ? '' : `,afade=t=out:st=${n(Math.max(0, D - 3))}:d=3`},alimiter=limit=0.95[a]`);
  // Render reports the host's 16 cores to a 1-CPU, 2 GiB instance; default per-core threads added ~270 MB at peak.
  args.push('-filter_complex_threads', '2', '-filter_complex', graph.join(';'), '-map', '[v]', '-map', '[a]');
  if (window) args.push('-ss', String(n(window.start)), '-t', String(n(window.seconds)));
  else args.push('-t', String(D));
  args.push('-c:v', 'libx264', '-preset', preview ? 'ultrafast' : 'veryfast', '-crf', preview ? '30' : '22',
    '-pix_fmt', 'yuv420p', '-r', String(FPS), '-threads', '2', '-c:a', 'aac', '-b:a', preview ? '96k' : '160k',
    '-movflags', '+faststart', out);
  if (stemOut && talk.length) args.push('-map', '[stem]', '-c:a', 'aac', '-b:a', '128k', stemOut);
  return args;
}

function run(args, { timeoutMs = 20 * 60_000, spawnImpl = spawn, keep = false } = {}) {
  return new Promise((resolve, reject) => {
    // Low priority: the same instance streams the radio, which must not stutter while an ad renders.
    const child = process.platform === 'win32' ? spawnImpl(FFMPEG(), args) : spawnImpl('nice', ['-n', '15', FFMPEG(), ...args]);
    let stderr = '', stdout = 0;
    const chunks = [];
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stderr?.on('data', chunk => { stderr = (stderr + chunk).slice(-2000); });
    child.stdout?.on('data', chunk => { stdout += chunk.length; if (keep) chunks.push(chunk); });
    child.once('error', error => { clearTimeout(timer); reject(new Error(`ffmpeg unavailable (${error.code || error.message})`)); });
    child.once('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve(keep ? Buffer.concat(chunks) : stdout);
      else reject(new Error(`ffmpeg failed (${code}): ${stderr.trim().split('\n').pop() || 'no detail'}`));
    });
  });
}

/**
 * The steady stretch of a bed, from its loudness in `step`-second windows (dB). A separated stem can open on a gap
 * where speech was removed and close on a fade; looping those would drop to silence on every repeat. The loop keeps
 * the span from the first to the last 2 seconds that stay within 12 dB of the median, or null when that is too short.
 */
export function steadySpan(levels, step = 0.5) {
  const sorted = levels.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const floor = sorted[Math.floor(sorted.length / 2)] - 12;
  const hold = Math.max(1, Math.round(2 / step));
  const steady = i => i >= 0 && i + hold <= levels.length && levels.slice(i, i + hold).every(level => level >= floor);
  let first = 0, last = levels.length - hold;
  while (first <= last && !steady(first)) first++;
  while (last >= first && !steady(last)) last--;
  if (first > last || (last + hold - first) * step < Math.max(4, levels.length * step / 2)) return null;
  return { start: n(first * step), end: n((last + hold) * step) };
}

/** Loop points for a separated bed, measured from the file; null keeps the whole recording. */
export async function bedLoop(path, options) {
  const rate = 8000, step = 0.5, size = rate * step;
  const pcm = await run(['-nostdin', '-hide_banner', '-loglevel', 'error', '-i', path, '-map', '0:a:0', '-vn',
    '-ac', '1', '-ar', String(rate), '-f', 's16le', 'pipe:1'], { timeoutMs: 120_000, ...options, keep: true });
  const levels = [];
  for (let at = 0; at + size * 2 <= pcm.length; at += size * 2) {
    let sum = 0;
    for (let i = 0; i < size; i++) sum += (pcm.readInt16LE(at + i * 2) / 32768) ** 2;
    levels.push(10 * Math.log10(sum / size || 1e-12));
  }
  return steadySpan(levels, step);
}

/** Seconds of decoded audio in a local file. */
export async function audioSeconds(path, options) {
  const bytes = await run(['-nostdin', '-hide_banner', '-loglevel', 'error', '-i', path, '-map', '0:a:0', '-vn',
    '-ac', '1', '-ar', '48000', '-f', 's16le', 'pipe:1'], { timeoutMs: 120_000, ...options });
  if (!bytes) throw new Error('The recording has no audio');
  return Number((bytes / (48000 * 2)).toFixed(2));
}

/** RMS levels from the exact rendered mix, quantized to 50 ms so a timeline can flag audible dropouts. */
export async function analyzeAudioWaveform(path, options) {
  const rate = 8000, samplesPerSecond = 20, bucket = rate / samplesPerSecond;
  const pcm = await run(['-nostdin', '-hide_banner', '-loglevel', 'error', '-i', path, '-map', '0:a:0', '-vn',
    '-ac', '1', '-ar', String(rate), '-f', 'f32le', 'pipe:1'], { timeoutMs: 120_000, ...options, keep: true });
  if (!pcm.length) throw new Error('The rendered preview contains no audio to draw.');
  if (pcm.length > rate * 120 * 4 + bucket * 4) throw new Error('The rendered preview exceeds the 120-second waveform limit.');
  const frameCount = Math.floor(pcm.length / 4);
  const levels = [];
  for (let start = 0; start < frameCount; start += bucket) {
    const end = Math.min(start + bucket, frameCount);
    let power = 0;
    for (let frame = start; frame < end; frame++) {
      const sample = pcm.readFloatLE(frame * 4);
      power += sample * sample;
    }
    const rms = Math.sqrt(power / Math.max(1, end - start));
    const db = Math.max(-72, Math.min(0, 20 * Math.log10(rms || 1e-8)));
    levels.push(Math.round(db * 10));
  }
  return { samplesPerSecond, floorDb: -72, unit: 'db10', duration: n(frameCount / rate), levels };
}

/**
 * What a media file holds, read from ffmpeg's own report (ffprobe is not installed on every worker). The picture
 * stream of an audio file's cover art is not counted as video.
 */
export async function probeMedia(path, { spawnImpl = spawn, timeoutMs = 60_000 } = {}) {
  const report = await new Promise((resolve, reject) => {
    const child = spawnImpl(FFMPEG(), ['-nostdin', '-hide_banner', '-i', path]);
    let text = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stderr?.on('data', chunk => { text = (text + chunk).slice(-20_000); });
    child.once('error', error => { clearTimeout(timer); reject(new Error(`ffmpeg unavailable (${error.code || error.message})`)); });
    // ffmpeg exits with an error here (no output file was given); the report is what matters.
    child.once('close', () => { clearTimeout(timer); resolve(text); });
  });
  const time = report.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  const video = report.split('\n').find(line => /Stream #[^\n]*Video:/.test(line) && !/attached pic/.test(line));
  const size = video?.match(/[\s,](\d{2,5})x(\d{2,5})[\s,\[]/);
  const fps = video?.match(/([\d.]+) fps/);
  if (!time) throw new Error('That file is not a video or audio recording');
  return {
    seconds: Number((Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3])).toFixed(2)),
    hasVideo: !!video, hasAudio: /Stream #[^\n]*Audio:/.test(report),
    width: size ? Number(size[1]) : 0, height: size ? Number(size[2]) : 0, fps: fps ? Number(fps[1]) : 0,
  };
}

/** The last picture of a video as a 16:9 JPEG at the backdrop's size, so a continuation can begin on exactly that frame. */
export async function lastFrameToJpeg(path, out, options) {
  await run(['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-threads', '2', '-sseof', '-1', '-i', path, '-an', '-vf',
    `scale=${FINAL_SIZE.width}:${FINAL_SIZE.height}:force_original_aspect_ratio=increase,crop=${FINAL_SIZE.width}:${FINAL_SIZE.height}`,
    '-update', '1', '-q:v', '2', out], options);
}

export async function remixAudio(path, out, from, seconds, options) {
  await run(['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-ss', String(from), '-t', String(seconds),
    '-threads', '2', '-i', path, '-map', '0:a:0', '-vn', '-ar', '44100', '-ac', '2', '-b:a', '160k', out], options);
}

/**
 * A Runway-sized 1280×720 JPEG of a still, for image-to-video prompts. With `fit`, the whole picture is letterboxed
 * onto a dark 1024² square instead: a motion reference keeps every edge of the art, transparent logos get a clean
 * background and any shape stays inside Runway's 0.4–2.5 reference aspect range.
 */
export async function stillToJpeg(path, out, { fit = false, ...options } = {}) {
  const picture = fit ? ['-filter_complex', 'color=c=0x0b0b16:s=1024x1024[bg];' +
    '[0:v]scale=1024:1024:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2:shortest=1']
    : ['-vf', 'scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720'];
  await run(['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', path, ...picture, '-q:v', '3', '-frames:v', '1', out], options);
}

/** One frame of a video at `at` seconds as a JPEG, for a token's cover image. */
export async function frameToJpeg(path, out, at = 0, options) {
  await run(['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-ss', String(at), '-i', path, '-q:v', '3', '-frames:v', '1', out], options);
}

/**
 * Joins motion segments (each ends on the keyframe the next one starts from) into one silent backdrop. The repeated
 * keyframe is dropped at each join so the journey never pauses.
 */
export async function stitchMotion(paths, out, options) {
  const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];
  for (const path of paths) args.push('-threads', '2', '-i', path);
  const parts = paths.map((_, i) => `[${i}:v]${i ? 'trim=start_frame=1,setpts=PTS-STARTPTS,' : ''}scale=1280:720:force_original_aspect_ratio=increase,` +
    `crop=1280:720,setsar=1,fps=${FPS},format=yuv420p[m${i}]`);
  args.push('-filter_complex', `${parts.join(';')};${paths.map((_, i) => `[m${i}]`).join('')}concat=n=${paths.length}:v=1:a=0[v]`,
    '-map', '[v]', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-movflags', '+faststart', out);
  await run(args, options);
}

/** Whether this worker's ffmpeg can burn text into video (needs libfreetype). */
export async function canBurnCredits({ spawnImpl = spawn } = {}) {
  return new Promise(resolve => {
    const child = spawnImpl(FFMPEG(), ['-hide_banner', '-filters']);
    let out = '';
    child.stdout?.on('data', chunk => { out += chunk; });
    child.once('error', () => resolve(false));
    child.once('close', () => resolve(/\sdrawtext\s/.test(out)));
  });
}

/** Downloads `cid` to `path` through the gateways, giving rate-limited gateways one more round after a pause. */
async function fetchIpfs(cid, path, fetchImpl, { retryMs = GATEWAY_RETRY_MS, maxBytes = MAX_SOURCE_BYTES } = {}) {
  let lastError, limited = false;
  const gateways = [...new Set([...ownGateways, ...GATEWAYS])];
  const tooBig = `source over ${Math.round(maxBytes / 1024 / 1024)} MB`;
  // A rate limit (429) usually clears within seconds, so the gateways get one more round after a pause.
  for (let round = 0; round < 2; round++) {
    if (round) {
      if (!limited) break;
      await new Promise(resolve => setTimeout(resolve, retryMs));
    }
    for (const gateway of gateways) {
      const temp = `${path}.${process.pid}.${Date.now()}.part`;
      try {
        const response = await fetchImpl(gatewayUrl(gateway, cid), { redirect: 'follow', signal: AbortSignal.timeout(180_000) });
        if (!response.ok || !response.body) throw new Error(`gateway ${response.status}`);
        if (Number(response.headers.get('content-length')) > maxBytes) throw new Error(tooBig);
        let size = 0;
        const limit = async function* (source) {
          for await (const chunk of source) {
            size += chunk.length;
            if (size > maxBytes) throw new Error(tooBig);
            yield chunk;
          }
        };
        await pipeline(Readable.fromWeb(response.body), limit, createWriteStream(temp));
        await rename(temp, path);
        return path;
      } catch (error) { lastError = error; limited ||= /gateway 429/.test(error.message); await rm(temp, { force: true }); }
    }
  }
  throw new Error(`Could not fetch ipfs://${cid.slice(0, 12)}… (${lastError?.message || 'unknown'})` +
    (limited ? '. The IPFS gateways are busy; wait a minute and try again. Nothing was charged.' : ''));
}

/** Keeps the `keep` most recently used finished files in `dir`. */
async function pruneCache(dir, keep) {
  const files = await Promise.all((await readdir(dir)).filter(f => !/\.(part|src|tmp\.png)$/.test(f))
    .map(async f => ({ f, at: (await stat(join(dir, f))).mtimeMs })));
  for (const { f } of files.sort((a, b) => b.at - a.at).slice(keep)) await rm(join(dir, f), { force: true });
}

const touch = async path => { await stat(path); const now = new Date(); await utimes(path, now, now); return path; };

/** Fetches an IPFS source once per worker run; spot-check previews reuse it. */
export async function cachedIpfs(cid, fetchImpl = fetch, { retryMs = GATEWAY_RETRY_MS } = {}) {
  await mkdir(CACHE_DIR, { recursive: true });
  const path = join(CACHE_DIR, cid);
  try { return await touch(path); } catch {}
  await fetchIpfs(cid, path, fetchImpl, { retryMs });
  await pruneCache(CACHE_DIR, CACHE_FILES);
  return path;
}

/**
 * One piece of project art as a small PNG for the floating layer: fitted to the final cut's art box, with its edges
 * feathered so it reads as part of the scene. IPFS art is cached by CID; a studio file is prepared in `work`.
 */
export async function floatingArtImage(source, { work, fetchImpl = fetch, spawnImpl = spawn, retryMs } = {}) {
  const box = `${Math.round(FINAL_SIZE.width * ART_BOX.width)}:${Math.round(FINAL_SIZE.height * ART_BOX.height)}`;
  const dir = source.cid ? ART_CACHE_DIR : work;
  await mkdir(dir, { recursive: true });
  const name = source.cid || source.path.replace(/\W+/g, '_').slice(-80);
  const path = join(dir, `${name}-art.png`);
  if (source.cid) try { return await touch(path); } catch {}
  // Two renders may prepare the same piece at once; each works on its own temporary files.
  const unique = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  const input = source.cid ? await fetchIpfs(source.cid, `${path}.${unique}.src`, fetchImpl, { maxBytes: MAX_ART_BYTES, retryMs }) : source.path;
  const temp = `${path}.${unique}.tmp.png`;
  try {
    const feather = "a='alpha(X,Y)*clip(min(min(X,W-1-X),min(Y,H-1-Y))/(0.12*min(W,H)),0,1)'";
    await run(['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-frames:v', '1',
      '-vf', `scale=${box}:force_original_aspect_ratio=decrease,format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':${feather}`,
      '-update', '1', temp], { timeoutMs: 60_000, spawnImpl });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
    if (source.cid) await rm(input, { force: true });
  }
  if (source.cid) await pruneCache(ART_CACHE_DIR, ART_CACHE_FILES);
  return path;
}

/**
 * Renders a studio timeline. Scenes and takes are `{ path }` (studio files) or `{ cid }` (IPFS).
 * `window` renders only part of the ad, low-res, for spot checks.
 */
export async function renderAdVideo({ production, musicCid, atmosphere = null, beats, scenes, fallbackScene = null, demoFrame = null, backdrop = null, creditsText = '',
  creditLogos = [], art = [], out, stemOut = null, preview = false, window = null, fetchImpl = fetch, spawnImpl = spawn, measure = audioSeconds }) {
  const local = async source => source.path || cachedIpfs(source.cid, fetchImpl);
  const takeSeconds = {};
  const originals = {};
  const voicePaths = {};
  for (const beat of beats) {
    if (!beat.take) continue;
    voicePaths[beat.id] = await local(beat.take);
    const seconds = beat.take.seconds || await measure(voicePaths[beat.id], { spawnImpl });
    (beat.take.original ? originals : takeSeconds)[beat.id] = seconds;
  }
  const plan = planTimeline({ beats, scenes, takeSeconds, originals, posterSeconds: production.posterSeconds || 5.5, fallbackScene });
  // A backdrop `from` is a beat id or seconds; it is read from the plan, where a stretched beat has already moved what follows.
  const startAt = backdrop?.from === undefined || backdrop.from === null ? 0
    : typeof backdrop.from === 'string' ? plan.beats.find(b => b.id === backdrop.from)?.start : backdrop.from;
  if (startAt === undefined) throw new Error('The motion backdrop starts at a beat that is no longer in the ad');
  if (startAt > 0 && startAt > plan.D - 1) throw new Error('The motion backdrop must begin before the last second of the ad');
  const scenePaths = {};
  for (const scene of [...plan.clips.map(c => c.scene), ...plan.posters.map(p => p.scene)]) {
    if (scene.kind !== 'backdrop') scenePaths[scene.key] ||= await local(scene);
  }
  const moving = backdrop && (plan.clips.some(c => c.scene.kind === 'backdrop' || c.scene.protectedDemo || c.scene.vision))
    ? { path: await local(backdrop), seconds: backdrop.seconds, seeds: backdrop.seeds, joinAt: backdrop.joinAt,
      ...(startAt > 0 ? { from: n(startAt) } : {}) } : null;
  const musicPath = musicCid ? await cachedIpfs(musicCid, fetchImpl) : null;
  const bed = atmosphere && !atmosphere.loop
    ? { ...atmosphere, loop: await bedLoop(atmosphere.path, { spawnImpl }).catch(() => null) } : atmosphere;
  const work = join(tmpdir(), `dvert-${process.pid}-${Date.now()}`);
  await mkdir(work, { recursive: true });
  try {
    const credits = [];
    for (const [i, card] of creditCards(creditsText).entries()) {
      const namePath = join(work, `credit-${i}.txt`), rolePath = join(work, `credit-${i}-role.txt`);
      await writeFile(namePath, card.name);
      if (card.role) await writeFile(rolePath, card.role);
      credits.push({ ...card, namePath, rolePath });
    }
    // A beat preview starts a moment early so the crossfade and the voice entry can be judged in context.
    const beat = window?.beat && plan.beats.find(b => b.id === window.beat);
    const span = beat ? { start: beat.start - 1, seconds: beat.seconds + 2 } : window;
    const clamp = span && { start: n(Math.max(0, span.start)), seconds: n(Math.min(span.seconds, plan.D - Math.max(0, span.start))) };
    const framePath = !moving && plan.clips.some(c => c.scene.protectedDemo) && demoFrame ? await local(demoFrame) : null;
    // Art that cannot be fetched or decoded (an SVG, say) is left out; the cut still renders and reports it.
    const keyOf = piece => piece.cid || piece.path;
    const drifts = planFloatingArt({ beats: plan.beats, art: art.map(piece => ({ beat: piece.beat, key: keyOf(piece) })), D: plan.D });
    const artPaths = new Map(), skipped = new Map();
    for (const drift of drifts) {
      if (artPaths.has(drift.key) || skipped.has(drift.key)) continue;
      const piece = art.find(p => keyOf(p) === drift.key);
      try { artPaths.set(drift.key, await floatingArtImage(piece, { work, fetchImpl, spawnImpl })); }
      catch (error) { skipped.set(drift.key, { label: piece.label || drift.key.slice(0, 16), error: error.message.slice(0, 160) }); }
    }
    const floating = drifts.filter(d => artPaths.has(d.key)).map(d => ({ ...d, path: artPaths.get(d.key) }));
    await run(buildAdRenderArgs({ plan, production, musicPath, atmosphere: bed, voicePaths, scenePaths, framePath, credits, backdrop: moving,
      creditLogos: preview ? [] : creditLogos, out, stemOut: preview ? null : stemOut, size: preview ? PREVIEW_SIZE : FINAL_SIZE,
      window: clamp, art: floating }), { spawnImpl });
    const { size } = await stat(out);
    return { plan, takeSeconds, bytes: size, seconds: clamp ? clamp.seconds : plan.D, stem: !preview && !!stemOut && plan.voices.some(v => !v.own),
      art: { shown: floating.length, skipped: [...skipped.values()] } };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
