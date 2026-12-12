// Assembles a DVert from a studio draft with ffmpeg: rainforest scenes (Canopy art, screen recordings,
// Runway stills) under a bird-loop bed, the narration, a louder musical finale and optional rolling credits.
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

export const RENDER_WIDTH = 1280;
export const RENDER_HEIGHT = 720;
const FPS = 30;
const RATE = 44100;
const FADE = 1;
const BED_UNDER_VOICE = 0.22;
const BED_IN_FINALE = 0.85;
const FFMPEG = () => process.env.FFMPEG_PATH || 'ffmpeg';
export const CREDIT_FONT = fileURLToPath(new URL('./assets/poster-fonts/WorkSans.ttf', import.meta.url));
const GATEWAYS = ['https://gateway.pinata.cloud/ipfs/', 'https://ipfs.io/ipfs/'];
const MAX_SOURCE_BYTES = 250 * 1024 * 1024;

const n = value => Number(value.toFixed(3));
const filterPath = path => `'${String(path).replace(/\\/g, '/').replace(/'/g, "\\'").replace(/:/g, '\\:')}'`;

/** Resolves the saved cue points; unset loop/finale cues fall back to the track's own opening and natural flow. */
export function renderCues(production) {
  const D = production.durationSeconds, I = production.introSeconds, O = production.outroSeconds;
  const birdStart = production.birdStart ?? 0;
  const birdEnd = production.birdEnd ?? birdStart + Math.max(8, I);
  const finaleStart = production.finaleStart ?? birdStart + D - O;
  return { D, I, O, birdStart, birdEnd, finaleStart, narrationWindow: D - I - O };
}

/** ffmpeg arguments for one render. Pure, so the mix and credit overlay can be checked without running ffmpeg. */
export function buildAdRenderArgs({ production, musicPath, narrationPath, scenes, creditsTextPath = null, out,
  fontPath = CREDIT_FONT, creditChars = 0 }) {
  if (!scenes.length) throw new Error('Add at least one scene');
  const { D, I, O, birdStart, birdEnd, finaleStart } = renderCues(production);
  const count = scenes.length;
  const fade = count > 1 ? FADE : 0;
  const seg = (D + (count - 1) * fade) / count;
  const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', musicPath, '-i', narrationPath];
  for (const scene of scenes) {
    args.push(...(scene.kind === 'video' ? ['-stream_loop', '-1'] : ['-loop', '1', '-framerate', String(FPS)]),
      '-t', String(n(seg + 0.5)), '-i', scene.path);
  }
  const frames = Math.ceil(seg * FPS);
  const graph = [];
  scenes.forEach((scene, i) => {
    const fit = `scale=${RENDER_WIDTH * 1.25}:${RENDER_HEIGHT * 1.25}:force_original_aspect_ratio=increase,` +
      `crop=${RENDER_WIDTH * 1.25}:${RENDER_HEIGHT * 1.25},setsar=1`;
    // Stills drift slowly in or out so the forest keeps breathing; recordings keep their own motion.
    const zoom = i % 2 ? `1.12-0.12*on/${frames}` : `1+0.12*on/${frames}`;
    const move = scene.kind === 'video' ? `scale=${RENDER_WIDTH}:${RENDER_HEIGHT},fps=${FPS}`
      : `zoompan=z='${zoom}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${RENDER_WIDTH}x${RENDER_HEIGHT}:fps=${FPS}`;
    graph.push(`[${i + 2}:v]${fit},${move},format=yuv420p,trim=duration=${n(seg)},setpts=PTS-STARTPTS,settb=1/${FPS},fps=${FPS}[s${i}]`);
  });
  let video = 's0';
  for (let i = 1; i < count; i++) {
    graph.push(`[${video}][s${i}]xfade=transition=fade:duration=${fade}:offset=${n(i * (seg - fade))}[x${i}]`);
    video = `x${i}`;
  }
  if (creditsTextPath) {
    const speed = Math.max(80, Math.round((RENDER_WIDTH + creditChars * 17) / (D / 2)));
    graph.push(`[${video}]drawbox=x=0:y=ih-64:w=iw:h=64:color=black@0.5:t=fill,` +
      `drawtext=fontfile=${filterPath(fontPath)}:textfile=${filterPath(creditsTextPath)}:fontsize=30:fontcolor=white:` +
      `x='w-mod(t*${speed},w+tw)':y=h-47[credits]`);
    video = 'credits';
  }
  graph.push(`[${video}]trim=duration=${D},setpts=PTS-STARTPTS[v]`);
  const audio = `aresample=${RATE},aformat=sample_fmts=fltp:channel_layouts=stereo`;
  graph.push(`[0:a]${audio},asplit=2[m1][m2]`);
  graph.push(`[m1]atrim=start=${n(birdStart)}:end=${n(birdEnd)},asetpts=N/SR/TB,` +
    `aloop=loop=-1:size=${Math.round((birdEnd - birdStart) * RATE)},atrim=end=${D},asetpts=N/SR/TB,` +
    `volume='if(lt(t,${I}),1,if(lt(t,${D - O}),${BED_UNDER_VOICE},${BED_IN_FINALE}))':eval=frame,` +
    `afade=t=out:st=${Math.max(0, D - 3)}:d=3[bed]`);
  graph.push(`[m2]atrim=start=${n(finaleStart)}:end=${n(finaleStart + O)},asetpts=N/SR/TB,afade=t=in:d=2,` +
    `afade=t=out:st=${Math.max(0, O - 3)}:d=3,adelay=${Math.round((D - O) * 1000)}:all=1[finale]`);
  graph.push(`[1:a]${audio},adelay=${Math.round(I * 1000)}:all=1[voice]`);
  graph.push(`[bed][finale][voice]amix=inputs=3:duration=longest:normalize=0,atrim=end=${D},alimiter=limit=0.95[a]`);
  args.push('-filter_complex', graph.join(';'), '-map', '[v]', '-map', '[a]', '-t', String(D),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p', '-r', String(FPS), '-threads', '2',
    '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out);
  return args;
}

function run(args, { timeoutMs = 15 * 60_000, spawnImpl = spawn } = {}) {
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
  if (!bytes) throw new Error('The narration has no audio');
  return bytes / (48000 * 2);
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

async function download(cid, path, fetchImpl) {
  let lastError;
  for (const gateway of GATEWAYS) {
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
      await pipeline(Readable.fromWeb(response.body), limit, createWriteStream(path));
      return;
    } catch (error) { lastError = error; }
  }
  throw new Error(`Could not fetch ipfs://${cid.slice(0, 12)}… (${lastError?.message || 'unknown'})`);
}

/**
 * Renders the draft to `out`. Scenes are `{ kind, cid }` (IPFS) or `{ kind, path }` (studio files).
 * Returns the narration length so the UI can show how the voice fits the cut.
 */
export async function renderAdVideo({ production, musicCid, narrationPath, scenes, creditsText = '', out,
  fetchImpl = fetch, spawnImpl = spawn }) {
  const work = await mkdtemp(join(tmpdir(), 'dvert-render-'));
  try {
    const { narrationWindow, O } = renderCues(production);
    const voiceSeconds = await audioSeconds(narrationPath, { spawnImpl });
    if (voiceSeconds > narrationWindow + Math.min(4, O / 2)) {
      throw new Error(`The narration runs ${voiceSeconds.toFixed(1)} s but the cut leaves ${narrationWindow} s; ` +
        'shorten the script or the opening/finale and narrate again');
    }
    const musicPath = join(work, 'music');
    await download(musicCid, musicPath, fetchImpl);
    const local = [];
    for (const [i, scene] of scenes.entries()) {
      if (scene.path) { local.push(scene); continue; }
      const path = join(work, `scene-${i}`);
      await download(scene.cid, path, fetchImpl);
      local.push({ kind: scene.kind, path });
    }
    let creditsTextPath = null;
    if (creditsText) {
      creditsTextPath = join(work, 'credits.txt');
      await writeFile(creditsTextPath, creditsText);
    }
    await run(buildAdRenderArgs({ production, musicPath, narrationPath, scenes: local, creditsTextPath, out,
      creditChars: creditsText.length }), { spawnImpl });
    const { size } = await stat(out);
    return { voiceSeconds: Number(voiceSeconds.toFixed(1)), bytes: size };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
