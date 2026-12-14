// Assembles a DVert from a studio timeline with ffmpeg. The ad is a list of beats; each beat has a sound mode
// (birds, bed under the voice, musical finale, outro birds), an optional narration take placed at its start,
// and the scenes and posters shown during it. Pure planning lets the mix be checked without running ffmpeg.
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { DEVERT_MAX_AD_SECONDS } from '../js/devert-scheduler.mjs';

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
const FFMPEG = () => process.env.FFMPEG_PATH || 'ffmpeg';
export const CREDIT_FONT = fileURLToPath(new URL('./assets/poster-fonts/WorkSans.ttf', import.meta.url));
const CREDIT_LOGOS = Object.fromEntries(['elevenlabs', 'runway'].map(name =>
  [name, fileURLToPath(new URL(`../img/ad-credits/${name}.png`, import.meta.url))]));
const GATEWAYS = ['https://gateway.pinata.cloud/ipfs/', 'https://ipfs.io/ipfs/'];
const MAX_SOURCE_BYTES = 250 * 1024 * 1024;
const CACHE_DIR = join(tmpdir(), 'dvert-cache');
const CACHE_FILES = 16;

const n = value => Number(Number(value).toFixed(3));
const filterPath = path => `'${String(path).replace(/\\/g, '/').replace(/'/g, "\\'").replace(/:/g, '\\:')}'`;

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

/**
 * Lays the beats end to end. A beat stretches to fit its narration take; a beat with no scenes continues the
 * previous picture; a recording assigned to consecutive beats keeps playing from where it left off.
 */
export function planTimeline({ beats, scenes, takeSeconds = {}, posterSeconds = 5.5, fallbackScene = null }) {
  if (!beats.length) throw new Error('Add at least one beat');
  let t = 0;
  const planned = beats.map(beat => {
    const voice = takeSeconds[beat.id];
    const seconds = n(Math.max(beat.seconds, voice ? voice + VOICE_LEAD + VOICE_TAIL : 0));
    const row = { id: beat.id, music: beat.music, start: n(t), seconds, stretched: n(seconds - beat.seconds) };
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
    if (own.length) for (const scene of own) clips.push({ scene, seconds: beat.seconds / own.length });
    else if (clips.length) clips.at(-1).seconds += beat.seconds;
    else if (fallbackScene) clips.push({ scene: fallbackScene, seconds: beat.seconds });
    else throw new Error('Give the first beat a scene');
    scenes.filter(s => s.beat === beat.id && s.role === 'poster').forEach((scene, i) => {
      const start = n(beat.start + 0.5 + i * posterSeconds);
      if (start < D - 2) posters.push({ scene, start, hold: posterSeconds });
    });
  }
  for (const clip of clips) {
    clip.seconds = n(clip.seconds);
    if (clip.scene.kind !== 'video') continue;
    const key = clip.scene.key;
    // A set "starts at" jumps to that moment; 0 keeps playing on from where the same video last stopped.
    clip.from = n(clip.scene.from > 0 ? clip.scene.from : cursor.get(key) ?? 0);
    cursor.set(key, clip.from + clip.seconds);
  }
  const voices = planned.filter(b => takeSeconds[b.id]).map(b => ({ beat: b.id, at: n(b.start + VOICE_LEAD) }));
  return { D, beats: planned, clips, posters, voices };
}

/** ffmpeg arguments for a planned timeline; paths come from `files` keyed by scene key / beat id. */
export function buildAdRenderArgs({ plan, production, musicPath, voicePaths = {}, scenePaths, framePath = null, creditsTextPath = null,
  creditChars = 0, creditLogos = [], out, stemOut = null, size = FINAL_SIZE, window = null, fontPath = CREDIT_FONT }) {
  const { D, beats, clips, posters, voices } = plan;
  const { width: W, height: H } = size;
  const preview = size.width < FINAL_SIZE.width;
  const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', musicPath];
  for (const voice of voices) args.push('-i', voicePaths[voice.beat]);
  const firstClip = 1 + voices.length;
  clips.forEach((clip, i) => {
    const length = n(clip.seconds + (i < clips.length - 1 ? FADE : 0) + 0.2);
    args.push(...(clip.scene.kind === 'video' ? ['-ss', String(clip.from), '-stream_loop', '-1']
      : ['-loop', '1', '-framerate', String(FPS)]), '-t', String(length), '-i', scenePaths[clip.scene.key]);
  });
  const firstPoster = firstClip + clips.length;
  for (const poster of posters) args.push('-loop', '1', '-framerate', String(FPS), '-t', String(D), '-i', scenePaths[poster.scene.key]);
  const logos = creditsTextPath ? [...new Set(creditLogos)].filter(name => CREDIT_LOGOS[name]) : [];
  const firstLogo = firstPoster + posters.length;
  for (const logo of logos) args.push('-loop', '1', '-framerate', String(FPS), '-t', String(D), '-i', CREDIT_LOGOS[logo]);

  const graph = [];
  // Each tutorial gets its own time-limited frame input. Splitting one endless input queued full-size frames for
  // every later tutorial and exhausted the worker's memory on the full cut.
  const frameInputs = new Map();
  let nextFrame = firstLogo + logos.length;
  clips.forEach((clip, i) => {
    if (!clip.scene.protectedDemo) return;
    if (!framePath) throw new Error('Canopy frame artwork is unavailable');
    args.push('-loop', '1', '-framerate', String(FPS), '-t', String(n(clip.seconds + (i < clips.length - 1 ? FADE : 0) + 0.2)), '-i', framePath);
    frameInputs.set(i, nextFrame++);
  });
  const clearIntervals = [];
  let clipStart = 0;
  const big = `${Math.round(W * 1.25 / 2) * 2}:${Math.round(H * 1.25 / 2) * 2}`;
  clips.forEach((clip, i) => {
    const length = n(clip.seconds + (i < clips.length - 1 ? FADE : 0));
    const frames = Math.max(1, Math.ceil(length * FPS));
    // Stills drift slowly in or out so the forest keeps breathing; recordings keep their own motion.
    const zoom = i % 2 ? `1.12-0.12*on/${frames}` : `1+0.12*on/${frames}`;
    let move = clip.scene.kind === 'video' ? `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${FPS}`
      : `scale=${big}:force_original_aspect_ratio=increase,crop=${big},zoompan=z='${zoom}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${W}x${H}:fps=${FPS}`;
    if (clip.scene.protectedDemo) {
      const even = x => Math.floor(x / 2) * 2;
      graph.push(`[${frameInputs.get(i)}:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1[forest${i}]`);
      move = `scale=${even(W * .92)}:${even(H * .92)}:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,fps=${FPS}[screen${i}];` +
        `[forest${i}][screen${i}]overlay=(W-w)/2:(H-h)/2:shortest=1`;
      clearIntervals.push(`between(t,${n(clipStart)},${n(clipStart + length)})`);
    }
    clipStart += clip.seconds;
    graph.push(`[${firstClip + i}:v]${move},setsar=1,format=yuv420p,trim=duration=${length},setpts=PTS-STARTPTS,settb=1/${FPS},fps=${FPS}[c${i}]`);
  });
  const offDemo = clearIntervals.length ? `:enable='not(${clearIntervals.join('+')})'` : '';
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
  const finish = [];
  logos.forEach((logo, i) => {
    const height = Math.round(H * 0.055);
    graph.push(`[${firstLogo + i}:v]scale=${height}:${height},format=rgba[logo${i}]`);
    graph.push(`[${video}][logo${i}]overlay=x=${Math.round(W * 0.02) + i * (height + 12)}:y=H-${Math.round(H * 0.16)}:format=auto${offDemo}[brand${i}]`);
    video = `brand${i}`;
  });
  if (creditsTextPath) {
    const bar = Math.round(H * 0.09);
    const speed = Math.max(Math.round(W / 16), Math.round((W + creditChars * H * 0.024) / Math.max(10, D / 2)));
    finish.push(`drawbox=x=0:y=ih-${bar}:w=iw:h=${bar}:color=black@0.5:t=fill${offDemo}`,
      `drawtext=fontfile=${filterPath(fontPath)}:textfile=${filterPath(creditsTextPath)}:fontsize=${Math.round(H * 0.042)}:` +
      `fontcolor=white:x='w-mod(t*${speed},w+tw)':y=h-${Math.round(bar * 0.73)}${offDemo}`);
  }
  finish.push('fade=t=in:st=0:d=1.5', `fade=t=out:st=${n(Math.max(0, D - 2.5))}:d=2.5`, `trim=duration=${D}`, 'setpts=PTS-STARTPTS');
  graph.push(`[${video}]${finish.join(',')}[v]`);

  const fmt = `aresample=${RATE},aformat=sample_fmts=fltp:channel_layouts=stereo`;
  const birdStart = production.birdStart ?? 0;
  const birdEnd = production.birdEnd ?? birdStart + 8;
  const finale = beats.filter(b => b.music === 'finale');
  const birdPoints = [[0, BIRD_LEVELS[beats[0].music]]];
  for (let i = 1; i < beats.length; i++) {
    birdPoints.push([beats[i].start, BIRD_LEVELS[beats[i - 1].music]],
      [Math.min(beats[i].start + RAMP, beats[i].start + beats[i].seconds), BIRD_LEVELS[beats[i].music]]);
  }
  graph.push(`[0:a]${fmt},asplit=2[m1][m2]`);
  graph.push(`[m1]atrim=start=${n(birdStart)}:end=${n(birdEnd)},asetpts=N/SR/TB,` +
    `aloop=loop=-1:size=${Math.round((birdEnd - birdStart) * RATE)},atrim=end=${D},asetpts=N/SR/TB,` +
    `volume='${envelope(birdPoints)}':eval=frame[birds]`);
  let bed = 'birds';
  if (finale.length) {
    const from = finale[0].start;
    const to = n(finale.at(-1).start + finale.at(-1).seconds);
    const cue = production.finaleStart ?? birdStart + from;
    graph.push(`[m2]atrim=start=${n(cue)}:end=${n(cue + to - from + 3)},asetpts=N/SR/TB,volume=${SONG_LEVEL},afade=t=in:d=2.5,` +
      `afade=t=out:st=${n(to - from)}:d=3,adelay=${Math.round(from * 1000)}:all=1[song]`);
    graph.push('[birds][song]amix=inputs=2:duration=first:normalize=0[bed]');
    bed = 'bed';
  } else graph.push('[m2]anullsink');
  let mix = bed;
  if (voices.length) {
    voices.forEach((voice, i) => graph.push(`[${1 + i}:a]${fmt},adelay=${Math.round(voice.at * 1000)}:all=1[v${i}]`));
    const parts = voices.map((_, i) => `[v${i}]`).join('');
    graph.push(`${parts}amix=inputs=${voices.length}:duration=longest:normalize=0,apad=whole_dur=${D},atrim=end=${D},` +
      `asplit=${stemOut ? 3 : 2}[vmix][vkey]${stemOut ? '[stem]' : ''}`);
    graph.push(`[${bed}][vkey]sidechaincompress=threshold=0.02:ratio=8:attack=15:release=450[ducked]`);
    graph.push('[ducked][vmix]amix=inputs=2:duration=first:normalize=0[mixed]');
    mix = 'mixed';
  }
  graph.push(`[${mix}]atrim=end=${D},afade=t=in:d=1.5,afade=t=out:st=${n(Math.max(0, D - 3))}:d=3,alimiter=limit=0.95[a]`);
  args.push('-filter_complex', graph.join(';'), '-map', '[v]', '-map', '[a]');
  if (window) args.push('-ss', String(n(window.start)), '-t', String(n(window.seconds)));
  else args.push('-t', String(D));
  args.push('-c:v', 'libx264', '-preset', preview ? 'ultrafast' : 'veryfast', '-crf', preview ? '30' : '22',
    '-pix_fmt', 'yuv420p', '-r', String(FPS), '-threads', '2', '-c:a', 'aac', '-b:a', preview ? '96k' : '160k',
    '-movflags', '+faststart', out);
  if (stemOut && voices.length) args.push('-map', '[stem]', '-c:a', 'aac', '-b:a', '128k', stemOut);
  return args;
}

function run(args, { timeoutMs = 20 * 60_000, spawnImpl = spawn } = {}) {
  return new Promise((resolve, reject) => {
    // Low priority: the same instance streams the radio, which must not stutter while an ad renders.
    const child = process.platform === 'win32' ? spawnImpl(FFMPEG(), args) : spawnImpl('nice', ['-n', '15', FFMPEG(), ...args]);
    let stderr = '', stdout = 0;
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stderr?.on('data', chunk => { stderr = (stderr + chunk).slice(-2000); });
    child.stdout?.on('data', chunk => { stdout += chunk.length; });
    child.once('error', error => { clearTimeout(timer); reject(new Error(`ffmpeg unavailable (${error.code || error.message})`)); });
    child.once('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout);
      else reject(new Error(`ffmpeg failed (${code}): ${stderr.trim().split('\n').pop() || 'no detail'}`));
    });
  });
}

/** Seconds of decoded audio in a local file. */
export async function audioSeconds(path, options) {
  const bytes = await run(['-nostdin', '-hide_banner', '-loglevel', 'error', '-i', path, '-map', '0:a:0', '-vn',
    '-ac', '1', '-ar', '48000', '-f', 's16le', 'pipe:1'], { timeoutMs: 120_000, ...options });
  if (!bytes) throw new Error('The recording has no audio');
  return Number((bytes / (48000 * 2)).toFixed(2));
}

/** A Runway-sized JPEG of a still, for image-to-video prompts. */
export async function stillToJpeg(path, out, options) {
  await run(['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', path, '-vf',
    'scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720', '-q:v', '3', '-frames:v', '1', out], options);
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

/** Fetches an IPFS source once per worker run; spot-check previews reuse it. */
export async function cachedIpfs(cid, fetchImpl = fetch) {
  await mkdir(CACHE_DIR, { recursive: true });
  const path = join(CACHE_DIR, cid);
  try { await stat(path); const now = new Date(); await utimes(path, now, now); return path; } catch {}
  let lastError;
  for (const gateway of GATEWAYS) {
    const temp = `${path}.${process.pid}.${Date.now()}.part`;
    try {
      const response = await fetchImpl(`${gateway}${cid}`, { redirect: 'follow', signal: AbortSignal.timeout(180_000) });
      if (!response.ok || !response.body) throw new Error(`gateway ${response.status}`);
      if (Number(response.headers.get('content-length')) > MAX_SOURCE_BYTES) throw new Error('source over 250 MB');
      let size = 0;
      const limit = async function* (source) {
        for await (const chunk of source) {
          size += chunk.length;
          if (size > MAX_SOURCE_BYTES) throw new Error('source over 250 MB');
          yield chunk;
        }
      };
      await pipeline(Readable.fromWeb(response.body), limit, createWriteStream(temp));
      await rename(temp, path);
      const files = await Promise.all((await readdir(CACHE_DIR)).filter(f => !f.endsWith('.part'))
        .map(async f => ({ f, at: (await stat(join(CACHE_DIR, f))).mtimeMs })));
      for (const { f } of files.sort((a, b) => b.at - a.at).slice(CACHE_FILES)) await rm(join(CACHE_DIR, f), { force: true });
      return path;
    } catch (error) { lastError = error; await rm(temp, { force: true }); }
  }
  throw new Error(`Could not fetch ipfs://${cid.slice(0, 12)}… (${lastError?.message || 'unknown'})`);
}

/**
 * Renders a studio timeline. Scenes and takes are `{ path }` (studio files) or `{ cid }` (IPFS).
 * `window` renders only part of the ad, low-res, for spot checks.
 */
export async function renderAdVideo({ production, musicCid, beats, scenes, fallbackScene = null, demoFrame = null, creditsText = '',
  creditLogos = [], out, stemOut = null, preview = false, window = null, fetchImpl = fetch, spawnImpl = spawn, measure = audioSeconds }) {
  const local = async source => source.path || cachedIpfs(source.cid, fetchImpl);
  const takeSeconds = {};
  const voicePaths = {};
  for (const beat of beats) {
    if (!beat.take) continue;
    voicePaths[beat.id] = await local(beat.take);
    takeSeconds[beat.id] = beat.take.seconds || await measure(voicePaths[beat.id], { spawnImpl });
  }
  const plan = planTimeline({ beats, scenes, takeSeconds, posterSeconds: production.posterSeconds || 5.5, fallbackScene });
  const scenePaths = {};
  for (const scene of [...plan.clips.map(c => c.scene), ...plan.posters.map(p => p.scene)]) {
    scenePaths[scene.key] ||= await local(scene);
  }
  const musicPath = await cachedIpfs(musicCid, fetchImpl);
  const work = join(tmpdir(), `dvert-${process.pid}-${Date.now()}`);
  await mkdir(work, { recursive: true });
  try {
    let creditsTextPath = null;
    if (creditsText) {
      creditsTextPath = join(work, 'credits.txt');
      await writeFile(creditsTextPath, creditsText);
    }
    // A beat preview starts a moment early so the crossfade and the voice entry can be judged in context.
    const beat = window?.beat && plan.beats.find(b => b.id === window.beat);
    const span = beat ? { start: beat.start - 1, seconds: beat.seconds + 2 } : window;
    const clamp = span && { start: n(Math.max(0, span.start)), seconds: n(Math.min(span.seconds, plan.D - Math.max(0, span.start))) };
    const framePath = plan.clips.some(c => c.scene.protectedDemo) && demoFrame ? await local(demoFrame) : null;
    await run(buildAdRenderArgs({ plan, production, musicPath, voicePaths, scenePaths, framePath, creditsTextPath,
      creditChars: creditsText.length, creditLogos: preview ? [] : creditLogos, out, stemOut: preview ? null : stemOut, size: preview ? PREVIEW_SIZE : FINAL_SIZE,
      window: clamp }), { spawnImpl });
    const { size } = await stat(out);
    return { plan, takeSeconds, bytes: size, seconds: clamp ? clamp.seconds : plan.D, stem: !preview && !!stemOut && plan.voices.length > 0 };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
