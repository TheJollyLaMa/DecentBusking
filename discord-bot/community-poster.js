import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { utcToNewYorkInput, newYorkInputToUtc } from '../js/radio-calendar.mjs';
import { moveCredits } from '../js/ad-motion-plan.mjs';

const RUNWAY_API = 'https://api.dev.runwayml.com/v1';
const RUNWAY_VERSION = '2024-11-06';
const asset = path => fileURLToPath(new URL(path, import.meta.url));
export const POSTER_SUBJECTS = ['busking', 'agency', 'custom'];
export const POSTER_WIDTH = 1200;
export const POSTER_HEIGHT = 1500;
const DAY = 86_400_000;

export function buildPosterAdminMessage({ address, origin, issuedAt }) {
  return ['DecentBusking weekly poster inbox', `Wallet: ${address.toLowerCase()}`,
    `Origin: ${origin}`, `Issued At: ${issuedAt}`].join('\n');
}

const nyDate = ms => utcToNewYorkInput(new Date(ms).toISOString()).slice(0, 10);
const addDays = (date, days) => new Date(Date.parse(`${date}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** The Monday whose 09:00 ET post the next poster is for, and when its draft should be generated. */
export function posterWeek(now = Date.now()) {
  const local = nyDate(now);
  const day = new Date(`${local}T12:00:00Z`).getUTCDay();
  let monday = addDays(local, -((day + 6) % 7));
  // Once this Monday's 10:00 delivery window closes, inboxes work on next week's poster.
  if (now >= Date.parse(newYorkInputToUtc(`${monday}T10:00`))) monday = addDays(monday, 7);
  return { date: monday, draftAt: Date.parse(newYorkInputToUtc(`${addDays(monday, -2)}T12:00`)),
    postAt: Date.parse(newYorkInputToUtc(`${monday}T09:00`)) };
}

const clean = (value, max) => String(value ?? '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const shortDate = ms => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' }).format(ms);
const showTime = ms => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(ms);

/** Facts only — copy never invents campaigns or shows. */
export async function collectPosterDigest({ date, subject = 'busking', getPromotions, getLiveBookings,
  fetchImpl = fetch, githubToken = '', now = Date.now(), hidden = [], strict = false }) {
  const weekStart = Date.parse(newYorkInputToUtc(`${date}T00:00`));
  const weekEnd = weekStart + 7 * DAY;
  const settle = async promise => {
    if (strict) return promise;
    try { return await promise; } catch { return null; }
  };
  const [promotions, bookings] = await Promise.all([settle(getPromotions?.()), settle(getLiveBookings?.())]);
  const eligible = (promotions?.campaigns || [])
    .filter(c => c.status === 'published' && Date.parse(c.endsAt) > now && !/\btest\b/i.test(c.title || ''))
    .sort((a, b) => Date.parse(a.endsAt) - Date.parse(b.endsAt))
    .map(c => ({ title: clean(c.title, 60), endsAt: c.endsAt, ends: shortDate(Date.parse(c.endsAt)),
      kind: clean(c.template, 40), asset: clean(c.asset, 12), supporterToken: !!(c.supporterToken || c.supporterRewards),
      terms: clean(c.terms, 240) }));
  const hide = new Set(hidden);
  const campaigns = eligible.filter(c => !hide.has(c.title)).slice(0, 4);
  const live = (bookings?.bookings || [])
    .filter(b => ['paid', 'confirmed', 'scheduled'].includes(b.status) &&
      Date.parse(b.startUtc) >= Math.min(now, weekStart) && Date.parse(b.startUtc) < weekEnd)
    .sort((a, b) => Date.parse(a.startUtc) - Date.parse(b.startUtc)).slice(0, 3)
    .map(b => ({ performer: clean(b.displayName, 40), title: clean(b.title, 60), when: showTime(Date.parse(b.startUtc)) }));
  const since = addDays(date, -7);
  const query = subject === 'agency' ? `is:pr is:merged user:TheJollyLaMa merged:>=${since}`
    : `is:pr is:merged repo:TheJollyLaMa/DecentBusking merged:>=${since}`;
  const search = await settle(fetchImpl(`https://api.github.com/search/issues?per_page=50&q=${encodeURIComponent(query)}`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'decentbusking-poster',
      ...(githubToken ? { authorization: `Bearer ${githubToken}` } : {}) }, signal: AbortSignal.timeout(15_000),
  }).then(r => {
    if (r.ok) return r.json();
    if (strict) throw new Error(`GitHub weekly update lookup failed (${r.status})`);
    return null;
  }));
  const work = (search?.items || []).map(item => ({ title: clean(item.title, 90),
    repo: String(item.repository_url || '').split('/').pop() || 'DecentBusking' }));
  const repos = Object.entries(work.reduce((acc, item) => ({ ...acc, [item.repo]: (acc[item.repo] || 0) + 1 }), {}))
    .sort((a, b) => b[1] - a[1]).map(([name, merged]) => ({ name, merged }));
  return { date, subject, campaigns, campaignOptions: eligible.map(c => c.title).slice(0, 12), live,
    work: work.slice(0, 25), repos: repos.slice(0, 5) };
}

const copySchema = {
  type: 'object', additionalProperties: false,
  required: ['headline', 'tagline', 'highlights', 'artPrompt'],
  properties: {
    headline: { type: 'string' }, tagline: { type: 'string' },
    highlights: { type: 'array', items: { type: 'string' } }, artPrompt: { type: 'string' },
  },
};

export function fallbackPosterCopy(digest) {
  const top = digest.subject === 'agency' && digest.repos[0] ? digest.repos[0].name : 'DecentBusking';
  return {
    headline: digest.subject === 'agency' ? `${top} Week` : 'Busk From Home',
    tagline: 'The world is your village. Play, pin, tip and earn on Base.',
    highlights: digest.work.slice(0, 3).map(item => item.title),
    artPrompt: '',
  };
}

const ART_STYLE = 'Psychedelic 1960s festival concert poster artwork, swirling liquid light show, saturated magenta, ' +
  'turquoise, saffron and violet, ornate art-nouveau borders, glowing sacred geometry, an ankh, a radiant all-seeing eye sun.';
const DEFAULT_SCENE = 'Vinyl records and sound waves blooming like flowers, a glowing phone booth on a cobblestone busking ' +
  'corner between tall stone buildings, crowd silhouettes dancing.';
const ART_LAYOUT = 'Leave a calm darker band across the top quarter and the bottom third for lettering. ' +
  'Absolutely no text, letters, words, numbers, logos or watermarks.';

export const POSTER_DIRECTION_MAX = 600;

/**
 * The admin's direction replaces both the default busking-corner scene and the model's paraphrase,
 * and fits whole inside Runway's 1000-character prompt so no part of it is silently dropped.
 */
export function posterArtPrompt(copy, digest, tweak = '') {
  const direction = clean(tweak, POSTER_DIRECTION_MAX);
  if (direction) return clean(`${ART_STYLE} Scene (follow closely): ${direction}. ${ART_LAYOUT}`, 1000);
  const theme = clean(copy.artPrompt, 300) || (digest.subject === 'agency'
    ? `celebrating a week of building across ${digest.repos.map(r => r.name).slice(0, 3).join(', ') || 'the Decent Agency'}`
    : 'celebrating street musicians broadcasting live to a joyful village radio');
  return clean(`${ART_STYLE} ${DEFAULT_SCENE} Theme: ${theme}. ${ART_LAYOUT}`, 1000);
}

export async function writePosterCopy({ digest, tweak = '', apiKey, model = 'gpt-5.4-mini', fetchImpl = fetch }) {
  const fallback = fallbackPosterCopy(digest);
  if (!apiKey) return { ...fallback, source: 'template' };
  try {
    const response = await fetchImpl('https://api.openai.com/v1/responses', {
      method: 'POST', signal: AbortSignal.timeout(45_000),
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model, store: false, max_output_tokens: 700, reasoning: { effort: 'none' },
        instructions: 'You write copy for a weekly psychedelic festival-style poster for DecentBusking, a Base-chain ' +
          'busking radio and music dapp by A Decent Agency. Be joyful, short and inviting. headline: max 4 words. ' +
          'tagline: max 14 words, invites people to come play, listen, pin and earn. highlights: exactly 3 items, max ' +
          '8 words each, each a plain-language benefit drawn only from the merged work list (no PR jargon, no numbers ' +
          'you were not given). artPrompt: one vivid visual theme sentence for the background art, no text in the art. ' +
          'Never invent campaigns, shows, prices or dates. When adminDirection is given it overrides the default theme: ' +
          'headline, tagline, highlights and artPrompt must all express it, and highlights may describe the listed ' +
          'campaigns (what people do and what they earn) instead of merged work.',
        input: JSON.stringify({ subject: digest.subject, adminDirection: clean(tweak, POSTER_DIRECTION_MAX), repos: digest.repos,
          campaigns: digest.campaigns.map(({ title, ends, kind, asset, supporterToken, terms }) =>
            ({ title, ends, kind, payout: asset, supporterToken, terms })),
          liveShows: digest.live.length, mergedWork: digest.work.map(item => `${item.repo}: ${item.title}`) }),
        text: { format: { type: 'json_schema', name: 'poster_copy', strict: true, schema: copySchema } },
      }),
    });
    if (!response.ok) throw new Error(`OpenAI ${response.status}`);
    const result = await response.json();
    const text = (result.output || []).flatMap(item => item?.content || [])
      .filter(item => item?.type === 'output_text').map(item => item.text).join('');
    const copy = JSON.parse(text);
    const highlights = (Array.isArray(copy.highlights) ? copy.highlights : []).map(h => clean(h, 60)).filter(Boolean).slice(0, 3);
    if (!clean(copy.headline, 40)) throw new Error('empty headline');
    return { headline: clean(copy.headline, 40), tagline: clean(copy.tagline, 110) || fallback.tagline,
      highlights: highlights.length ? highlights : fallback.highlights, artPrompt: clean(copy.artPrompt, 300), source: model,
      tokens: Number(result.usage?.total_tokens) || 0 };
  } catch (error) {
    return { ...fallback, source: 'template', copyError: error.message };
  }
}

/** gen4_image at 1080p; the real spend is measured from the balance before and after. */
export const RUNWAY_CREDITS_PER_ART = 8;
export const RUNWAY_USD_PER_CREDIT = 0.01;

export async function readRunwayBalance({ apiKey, fetchImpl = fetch }) {
  const org = await fetchImpl(`${RUNWAY_API}/organization`, { signal: AbortSignal.timeout(20_000),
    headers: { authorization: `Bearer ${apiKey}`, 'x-runway-version': RUNWAY_VERSION } });
  if (!org.ok) throw new Error(`Runway balance check failed (${org.status})`);
  const balance = Number((await org.json()).creditBalance);
  if (!Number.isFinite(balance)) throw new Error('Runway returned no credit balance');
  return balance;
}

/** Runway usage tags for a poster week, so Runway's own ledger attributes the spend wherever the call ran. */
export const posterRunwayTags = date => ['app:decentbusking', `poster:${date}`];

/**
 * Runway's credit ledger for a date range, split by poster week. Runway reports whole UTC days,
 * so today's spend only appears once the day closes.
 */
export async function readRunwayUsage({ apiKey, startDate, beforeDate, fetchImpl = fetch }) {
  const response = await fetchImpl(`${RUNWAY_API}/organization/usage`, { method: 'POST', signal: AbortSignal.timeout(20_000),
    headers: { authorization: `Bearer ${apiKey}`, 'x-runway-version': RUNWAY_VERSION, 'content-type': 'application/json' },
    body: JSON.stringify({ startDate, beforeDate, groupBy: 'tag:poster' }) });
  if (!response.ok) throw new Error(`Runway usage check failed (${response.status})`);
  const data = await response.json();
  const sum = list => (list || []).reduce((total, item) => total + (Number(item?.amount) || 0), 0);
  const days = Array.isArray(data.results) ? data.results : [];
  const byPoster = {};
  for (const day of data.resultsByTag || []) {
    for (const { tag, amount } of day.usedCredits || []) {
      const week = typeof tag === 'string' && tag.startsWith('poster:') ? tag.slice(7) : null;
      if (week) byPoster[week] = (byPoster[week] || 0) + (Number(amount) || 0);
    }
  }
  return { through: days.at(-1)?.date || null, total: days.reduce((total, day) => total + sum(day.usedCredits), 0), byPoster };
}

export async function generateRunwayArt({ apiKey, promptText, ratio = '1080:1440', fetchImpl = fetch, tags = [],
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), timeoutMs = 240_000, reserve = 150, onTask = () => {},
  onProgress = () => {}, resumeTaskId = '', balanceBefore: savedBalance = null, referenceImages = [] }) {
  const headers = { authorization: `Bearer ${apiKey}`, 'x-runway-version': RUNWAY_VERSION, 'content-type': 'application/json' };
  const startHeaders = tags.length ? { ...headers, 'x-runway-tags': tags.join(',') } : headers;
  let balance = Number.isFinite(savedBalance) ? savedBalance : null;
  let id = resumeTaskId;
  if (!id) {
    balance = await readRunwayBalance({ apiKey, fetchImpl });
    if (balance < reserve + RUNWAY_CREDITS_PER_ART) throw new Error(`Runway credits (${balance}) are at the ${reserve}-credit reserve`);
    const start = await fetchImpl(`${RUNWAY_API}/text_to_image`, { method: 'POST', headers: startHeaders, signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({ model: 'gen4_image', promptText, ratio, ...(referenceImages.length ? { referenceImages } : {}) }) });
    if (!start.ok) throw new Error(`Runway rejected the poster art (${start.status}): ${clean(await start.text(), 200)}`);
    ({ id } = await start.json());
    if (!id) throw new Error('Runway did not return a task id');
    await onTask({ taskId: id, balanceBefore: balance });
  }
  if (!id) throw new Error('Runway task id is required to resume art generation');
  for (const deadline = Date.now() + timeoutMs; Date.now() < deadline;) {
    await sleep(4000);
    const poll = await fetchImpl(`${RUNWAY_API}/tasks/${encodeURIComponent(id)}`, { headers, signal: AbortSignal.timeout(20_000) });
    if (!poll.ok) continue;
    const task = await poll.json();
    await onProgress({ taskId: id, status: task.status, progress: Number(task.progress) || 0 });
    if (task.status === 'SUCCEEDED') {
      const image = await fetchImpl(task.output?.[0], { signal: AbortSignal.timeout(60_000) });
      if (!image.ok) throw new Error('Runway art download failed');
      const bytes = Buffer.from(await image.arrayBuffer());
      const balanceAfter = await readRunwayBalance({ apiKey, fetchImpl }).catch(() => null);
      return { taskId: id, balanceBefore: balance, balanceAfter, bytes, type: image.headers.get('content-type') || 'image/png',
        creditsSpent: balanceAfter == null || balance == null ? RUNWAY_CREDITS_PER_ART : Math.max(0, balance - balanceAfter) };
    }
    if (['FAILED', 'CANCELLED'].includes(task.status)) throw new Error(`Runway task ${task.status}: ${clean(task.failure, 160)}`);
  }
  throw new Error(`Runway task ${id} timed out`);
}

/** gen4_turbo image-to-video: 5 credits per second, 2–10 s, 1280×720. */
export const RUNWAY_CREDITS_PER_VIDEO_SECOND = 5;
/** Kling 3.0 Standard without audio moves from a first to a last keyframe: 9 credits per second, 3–15 s, 1280×720. */
export const RUNWAY_MOTION_MODEL = 'kling3.0_standard';
export const RUNWAY_CREDITS_PER_MOTION_SECOND = 9;
/**
 * Kling 4.0 makes the same first-to-last keyframe move but also studies reference images, so project art can take shape
 * inside the motion: 15.7 credits per second at 720p, each move rounded up to a whole credit. It always adds sound, which
 * the backdrop stitch drops. (Kling O3 refuses an end frame once references are added.)
 */
export const RUNWAY_ART_MOTION_MODEL = 'kling_4';
export const RUNWAY_CREDITS_PER_ART_MOTION_SECOND = 15.7;
export const RUNWAY_MAX_MOTION_REFERENCES = 5;

/** A task as Runway reports it; finished tasks carry `cost.credits` (0 when a failed task was refunded). */
export async function readRunwayTask({ apiKey, taskId, fetchImpl = fetch }) {
  const response = await fetchImpl(`${RUNWAY_API}/tasks/${encodeURIComponent(taskId)}`, { signal: AbortSignal.timeout(20_000),
    headers: { authorization: `Bearer ${apiKey}`, 'x-runway-version': RUNWAY_VERSION } });
  if (!response.ok) throw new Error(`Runway task lookup failed (${response.status})`);
  return response.json();
}

export async function generateRunwayVideo({ apiKey, promptImage, lastImage = '', promptText, seconds = 5, fetchImpl = fetch, tags = [],
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), timeoutMs = 480_000, reserve = 150,
  onTask = () => {}, onProgress = () => {}, resumeTaskId = '', resumeMotion = false, references = [] }) {
  const motion = !!lastImage || (resumeTaskId && resumeMotion);
  const art = motion && references.length > 0;
  if (references.length > RUNWAY_MAX_MOTION_REFERENCES) throw new Error(`Up to ${RUNWAY_MAX_MOTION_REFERENCES} reference images per move`);
  const duration = motion ? Math.min(15, Math.max(3, Math.round(seconds))) : Math.min(10, Math.max(2, Math.round(seconds)));
  const rate = art ? RUNWAY_CREDITS_PER_ART_MOTION_SECOND : motion ? RUNWAY_CREDITS_PER_MOTION_SECOND : RUNWAY_CREDITS_PER_VIDEO_SECOND;
  const headers = { authorization: `Bearer ${apiKey}`, 'x-runway-version': RUNWAY_VERSION, 'content-type': 'application/json' };
  let id = resumeTaskId;
  if (!id) {
    const balance = await readRunwayBalance({ apiKey, fetchImpl });
    if (balance < reserve + moveCredits(duration, rate)) throw new Error(`Runway credits (${balance}) would dip under the ${reserve}-credit reserve`);
    const frames = [{ uri: promptImage, position: 'first' }, { uri: lastImage, position: 'last' }];
    const request = art
      ? { model: RUNWAY_ART_MOTION_MODEL, promptImage: frames, references: references.map(uri => ({ uri })),
        promptText: clean(promptText, 2000), ratio: 'auto_720p', duration }
      : lastImage
        ? { model: RUNWAY_MOTION_MODEL, promptImage: frames, promptText: clean(promptText, 1000), ratio: '1280:720', duration, audio: false }
        : { model: 'gen4_turbo', promptImage, promptText: clean(promptText, 1000), ratio: '1280:720', duration };
    const start = await fetchImpl(`${RUNWAY_API}/image_to_video`, { method: 'POST', signal: AbortSignal.timeout(60_000),
      headers: tags.length ? { ...headers, 'x-runway-tags': tags.join(',') } : headers, body: JSON.stringify(request) });
    if (!start.ok) throw new Error(`Runway rejected the animation (${start.status}): ${clean(await start.text(), 200)}`);
    ({ id } = await start.json());
    if (!id) throw new Error('Runway did not return a task id');
    await onTask({ taskId: id });
  }
  for (const deadline = Date.now() + timeoutMs; Date.now() < deadline;) {
    await sleep(5000);
    const poll = await fetchImpl(`${RUNWAY_API}/tasks/${encodeURIComponent(id)}`, { headers, signal: AbortSignal.timeout(20_000) });
    if (!poll.ok) continue;
    const task = await poll.json();
    await onProgress({ taskId: id, status: task.status, progress: Number(task.progress) || 0 });
    if (task.status === 'SUCCEEDED') {
      if (!task.output?.[0]) throw new Error(`Runway task ${id} has no downloadable video yet`);
      const video = await fetchImpl(task.output?.[0], { signal: AbortSignal.timeout(120_000) });
      if (!video.ok) throw new Error('Runway video download failed');
      const bytes = Buffer.from(await video.arrayBuffer());
      // `creditsBilled` is Runway's own figure; a resumed task does not know its references, so the estimate may not be.
      const billed = Number.isFinite(task.cost?.credits) ? task.cost.credits : undefined;
      return { taskId: id, bytes, seconds: duration, creditsSpent: billed ?? moveCredits(duration, rate), creditsBilled: billed };
    }
    if (['FAILED', 'CANCELLED'].includes(task.status)) {
      const error = new Error(`Runway task ${task.status}: ${clean(task.failure, 160)}`);
      if (Number.isFinite(task.cost?.credits)) error.creditsBilled = task.cost.credits;
      throw error;
    }
  }
  throw new Error(`Runway task ${id} timed out`);
}

let fontCss;
async function posterFonts() {
  fontCss ||= (async () => {
    const [display, body] = await Promise.all([readFile(asset('./assets/poster-fonts/Shrikhand-Regular.ttf')),
      readFile(asset('./assets/poster-fonts/WorkSans.ttf'))]);
    return `@font-face{font-family:Display;src:url(data:font/ttf;base64,${display.toString('base64')})}` +
      `@font-face{font-family:Body;font-weight:100 900;src:url(data:font/ttf;base64,${body.toString('base64')})}`;
  })();
  return fontCss;
}

const dataUri = (bytes, type) => `data:${type};base64,${Buffer.from(bytes).toString('base64')}`;

export async function buildPosterHtml({ copy, digest, art, siteHost = 'thejollylama.github.io/DecentBusking' }) {
  const [fonts, breathe, busker, fallbackArt] = await Promise.all([posterFonts(),
    readFile(asset('../img/Ens_Eth_Breathe.png')), readFile(asset('../img/D_Busker.jpeg')),
    art ? null : readFile(asset('../img/DBusker_in_Town_Square.jpeg'))]);
  const background = art ? dataUri(art.bytes, art.type) : dataUri(fallbackArt, 'image/jpeg');
  const list = (items, render) => items.map(item => `<li>${render(item)}</li>`).join('');
  const earn = digest.campaigns.length
    ? list(digest.campaigns, c => `<b>${escapeHtml(c.title)}</b><span>ends ${escapeHtml(c.ends)}</span>`)
    : '<li><b>Pin, play &amp; refer</b><span>new campaigns land on the calendar</span></li>';
  // The live board only appears when a set is actually booked; otherwise campaigns get the full width.
  const live = digest.live.length
    ? `<div class="board live"><h2>Live at the Corner</h2><ul>${list(digest.live, b =>
      `<b>${escapeHtml(b.performer || b.title)}</b><span>${escapeHtml(b.when)} ET</span>`)}</ul></div>` : '';
  const highlights = copy.highlights.length
    ? `<ul class="glow">${list(copy.highlights, h => escapeHtml(h))}</ul>` : '';
  return `<!doctype html><html><head><meta charset="utf-8"><style>${fonts}
*{box-sizing:border-box;margin:0;padding:0}
body{width:${POSTER_WIDTH}px;height:${POSTER_HEIGHT}px;overflow:hidden;background:#12051f;font-family:Body,sans-serif;color:#fff8e7}
.art{position:absolute;inset:0;background:url(${background}) center/cover no-repeat}
.veil{position:absolute;inset:0;background:linear-gradient(180deg,rgba(18,5,31,.82) 0%,rgba(18,5,31,.15) 24%,rgba(18,5,31,0) 42%,rgba(18,5,31,.55) 60%,rgba(18,5,31,.93) 78%)}
.frame{position:absolute;inset:22px;border:5px solid #ffd23f;border-radius:34px;box-shadow:0 0 0 4px #ff3ea5,inset 0 0 0 4px #2de2e6,0 0 46px #ff3ea5}
header{position:absolute;top:62px;left:70px;right:70px;text-align:center}
.kicker{font-weight:800;letter-spacing:.32em;font-size:22px;color:#2de2e6;text-transform:uppercase}
h1{font-family:Display,serif;font-size:118px;line-height:1.02;margin-top:12px;color:#ffd23f;
 text-shadow:0 5px 0 #ff3ea5,0 10px 0 #6a2bd9,0 0 40px rgba(255,62,165,.85)}
.tag{margin:22px auto 0;max-width:900px;font-size:31px;font-weight:600;text-shadow:0 2px 12px #12051f}
.glow{position:absolute;top:500px;left:90px;right:90px;list-style:none;display:flex;gap:16px;justify-content:center;flex-wrap:wrap}
.glow li{background:rgba(18,5,31,.72);border:2px solid #2de2e6;border-radius:999px;padding:10px 24px;font-size:23px;font-weight:700}
.boards{position:absolute;left:62px;right:62px;bottom:178px;display:grid;grid-template-columns:1fr 1fr;gap:28px}
.boards.solo{grid-template-columns:1fr}.boards.solo ul{grid-template-columns:1fr 1fr;gap:18px 40px;align-items:start}
.board{background:rgba(18,5,31,.8);border-radius:28px;padding:26px 30px;border:3px solid #ffd23f}
.board.live{border-color:#ff3ea5}
.board h2{font-family:Display,serif;font-size:44px;color:#ffd23f;margin-bottom:12px}
.board.live h2{color:#ff7ccb}
.board ul{list-style:none;display:grid;gap:12px}
.board li{display:grid;gap:2px}
.board b{font-size:27px;font-weight:800}.board span{font-size:21px;color:#9ff6f7;font-weight:600}
footer{position:absolute;left:62px;right:62px;bottom:56px;height:96px;display:flex;align-items:center;gap:22px}
footer img{width:92px;height:92px;border-radius:50%;border:4px solid #ffd23f;object-fit:cover}
footer .site{font-family:Display,serif;font-size:48px;line-height:1;color:#fff8e7;text-shadow:0 3px 0 #6a2bd9}
footer .site small{display:block;margin-top:8px;font-family:Body,sans-serif;font-size:21px;font-weight:700;color:#ffd23f;text-shadow:none}
footer .base{margin-left:auto;text-align:right;font-size:21px;font-weight:700;color:#9ff6f7;line-height:1.35}
</style></head><body><div class="art"></div><div class="veil"></div><div class="frame"></div>
<header><div class="kicker">A Decent Agency · Week of ${escapeHtml(shortDate(Date.parse(`${digest.date}T16:00:00Z`)))}</div>
<h1>${escapeHtml(copy.headline)}</h1><p class="tag">${escapeHtml(copy.tagline)}</p></header>${highlights}
<section class="boards${live ? '' : ' solo'}"><div class="board"><h2>Earn this week</h2><ul>${earn}</ul></div>${live}</section>
<footer><img src="${dataUri(busker, 'image/jpeg')}" alt=""><img src="${dataUri(breathe, 'image/png')}" alt="">
<div class="site">DecentBusking<small>${escapeHtml(siteHost)}</small></div><div class="base">Tips, pins &amp; payroll<br>settle on Base</div></footer>
</body></html>`;
}

export async function renderPosterPng(html) {
  const { chromium } = await import('playwright-core');
  let launch;
  try {
    const { readVerifierChrome } = await import('./dmtv-verifier-chrome.js');
    const { executablePath, libraryPath } = await readVerifierChrome();
    launch = { executablePath, env: { ...Object.fromEntries(['HOME', 'PATH', 'TMPDIR', 'LANG']
      .filter(name => process.env[name] != null).map(name => [name, process.env[name]])), LD_LIBRARY_PATH: libraryPath } };
  } catch {
    launch = { channel: 'chrome' };
  }
  const browser = await chromium.launch({ ...launch, timeout: 30_000, args: ['--disable-dev-shm-usage'] });
  try {
    const page = await browser.newPage({ viewport: { width: POSTER_WIDTH, height: POSTER_HEIGHT } });
    await page.setContent(html, { waitUntil: 'load', timeout: 30_000 });
    await page.evaluate(() => document.fonts.ready);
    return await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: POSTER_WIDTH, height: POSTER_HEIGHT } });
  } finally {
    await browser.close();
  }
}

export function defaultPosterDir(env = process.env) {
  if (env.COMMUNITY_POSTER_DIR) return env.COMMUNITY_POSTER_DIR;
  if (env.PROMOTIONS_STORAGE_PATH) return join(dirname(env.PROMOTIONS_STORAGE_PATH), 'community-posters');
  return asset('./.community-posters');
}

const emptyState = () => ({ schemaVersion: 1, posters: {}, credits: {} });

/**
 * Weekly poster inbox. Drafts are generated Saturday noon ET for the coming Monday and never
 * reach Discord until an admin approves them; denied or unapproved weeks simply skip.
 * The Monday poster already in Discord stays revisable for its week: approving a revision edits that message.
 */
export function createCommunityPoster({ dir = defaultPosterDir(), getPromotions, getLiveBookings, siteUrl = '',
  openaiApiKey = '', runwayApiKey = '', githubToken = '', model = 'gpt-5.4-mini', weeklyArtLimit = 4,
  runwayReserve = 150, fetchImpl = fetch, render = renderPosterPng, now = () => Date.now(), log = console,
  generateArt = generateRunwayArt, readBalance = readRunwayBalance, readUsage = readRunwayUsage,
  getPostedMessageId = async () => null, editPosted = null } = {}) {
  let state;
  let busy = null;
  let lastAutoAttempt = 0;
  let balanceCache = { at: 0, value: null, error: null };
  const usageCache = new Map();
  const statePath = join(dir, 'state.json');
  const ready = (async () => {
    await mkdir(dir, { recursive: true });
    try {
      const saved = JSON.parse(await readFile(statePath, 'utf8'));
      state = saved?.schemaVersion === 1 && saved.posters && saved.credits ? saved : emptyState();
    } catch { state = emptyState(); }
  })();
  const save = async () => {
    const temp = `${statePath}.${randomBytes(4).toString('hex')}.tmp`;
    await writeFile(temp, JSON.stringify(state, null, 2));
    await rename(temp, statePath);
  };
  const siteHost = (() => {
    try { const url = new URL(siteUrl); return `${url.host}${url.pathname}`.replace(/\/$/, ''); }
    catch { return 'thejollylama.github.io/DecentBusking'; }
  })();
  const view = poster => poster && ({
    date: poster.date, status: poster.status, subject: poster.subject, tweak: poster.tweak || '',
    copy: poster.copy, digest: poster.digest, error: poster.error || null, updatedAt: poster.updatedAt,
    approvedAt: poster.approvedAt || null, deniedAt: poster.deniedAt || null, messageId: poster.messageId || null,
    imageId: poster.current || null, versions: poster.versions.length, artSource: poster.artSource || null,
    hidden: poster.hidden || [], revision: !!poster.revision, revisedAt: poster.revisedAt || null,
    spend: poster.spend || { credits: 0, images: 0, copyTokens: 0 },
  });
  const artUsed = date => state.credits[date] || 0;

  /** Upcoming Monday, plus this week's already-posted Monday while it can still be revised. */
  async function targets() {
    const upcoming = posterWeek(now()).date;
    const list = [];
    for (const date of [upcoming, addDays(upcoming, -7)]) {
      const messageId = await Promise.resolve(getPostedMessageId(date)).catch(() => null);
      if (messageId) list.push({ date, kind: 'live', messageId });
      else if (date === upcoming) list.push({ date, kind: 'upcoming', messageId: null });
    }
    return list;
  }
  async function target(date) {
    const list = await targets();
    const found = date ? list.find(item => item.date === date) : list.find(item => item.kind === 'upcoming') || list[0];
    if (!found) throw new Error('That poster week can no longer be changed');
    return found;
  }

  async function runwayBalance() {
    if (!runwayApiKey) return { value: null, error: 'Runway is not configured' };
    if (now() - balanceCache.at < 60_000) return balanceCache;
    try { balanceCache = { at: now(), value: await readBalance({ apiKey: runwayApiKey, fetchImpl }), error: null }; }
    catch (error) { balanceCache = { at: now(), value: null, error: error.message }; }
    return balanceCache;
  }

  /** Runway's own record for the poster's week: drafts start the Saturday before, revisions run through Sunday. */
  async function ledger(date) {
    if (!runwayApiKey) return null;
    const startDate = addDays(date, -7);
    const beforeDate = [addDays(date, 7), addDays(nyDate(now()), 1)].sort()[0];
    const key = `${startDate}/${beforeDate}`;
    const cached = usageCache.get(key);
    if (cached && now() - cached.at < 10 * 60_000) return cached.value;
    let value;
    try {
      const usage = await readUsage({ apiKey: runwayApiKey, startDate, beforeDate, fetchImpl });
      value = { from: startDate, through: usage.through, poster: usage.byPoster[date] || 0, all: usage.total, error: null };
    } catch (error) {
      value = { from: startDate, through: null, poster: null, all: null, error: error.message };
    }
    usageCache.set(key, { at: now(), value });
    return value;
  }

  async function costs(date) {
    const [{ value: balance, error }, runwayLedger] = await Promise.all([runwayBalance(), ledger(date)]);
    const used = artUsed(date);
    const affordable = balance == null ? 0 : Math.max(0, Math.floor((balance - runwayReserve) / RUNWAY_CREDITS_PER_ART));
    return { usdPerCredit: RUNWAY_USD_PER_CREDIT, creditsPerArt: RUNWAY_CREDITS_PER_ART, reserve: runwayReserve,
      balance, balanceError: error, weekLimit: weeklyArtLimit, weekUsed: used,
      repaintsLeft: runwayApiKey ? Math.min(Math.max(0, weeklyArtLimit - used), affordable) : 0,
      copyModel: openaiApiKey ? model : null, textEditsFree: true, ledger: runwayLedger };
  }

  async function produce(poster, png, art, artSource) {
    const id = `${poster.date}-${randomBytes(6).toString('hex')}`;
    await writeFile(join(dir, `${id}.png`), png);
    let artFile = null;
    if (art) {
      artFile = `${id}-art.${art.type.includes('jpeg') ? 'jpg' : 'png'}`;
      await writeFile(join(dir, artFile), art.bytes);
    }
    const createdAt = new Date(now()).toISOString();
    Object.assign(poster, { status: 'draft', current: id, error: null, updatedAt: createdAt, approvedAt: null, deniedAt: null,
      artSource });
    poster.versions = [...poster.versions, { id, createdAt, art: artSource, artFile, credits: art?.creditsSpent || 0 }].slice(-12);
    await save();
    return view(poster);
  }

  function prepare(date, kind) {
    const poster = state.posters[date] ||= { date, status: 'draft', subject: 'busking', tweak: '', versions: [] };
    if (poster.status === 'posted' && kind !== 'live') throw new Error('This week\'s poster was already posted');
    poster.revision = kind === 'live';
    poster.spend ||= { credits: 0, images: 0, copyTokens: 0 };
    return poster;
  }

  async function generate(date, { subject, tweak, hidden, kind = 'upcoming' } = {}) {
    await ready;
    if (busy) throw new Error('A poster is already being generated; try again in a minute');
    const poster = prepare(date, kind);
    if (subject !== undefined) {
      if (!POSTER_SUBJECTS.includes(subject)) throw new Error('Unknown poster subject');
      poster.subject = subject;
    }
    if (tweak !== undefined) poster.tweak = clean(tweak, POSTER_DIRECTION_MAX);
    if (Array.isArray(hidden)) poster.hidden = hidden.map(title => clean(title, 60)).filter(Boolean).slice(0, 12);
    if (poster.subject === 'custom' && !poster.tweak) throw new Error('A custom subject needs a prompt');
    busy = (async () => {
      poster.status = 'generating';
      poster.updatedAt = new Date(now()).toISOString();
      await save();
      try {
        const digest = await collectPosterDigest({ date, subject: poster.subject, getPromotions, getLiveBookings,
          fetchImpl, githubToken, now: now(), hidden: poster.hidden || [] });
        const copy = await writePosterCopy({ digest, tweak: poster.tweak, apiKey: openaiApiKey, model, fetchImpl });
        poster.spend.copyTokens += copy.tokens || 0;
        let art = null;
        if (runwayApiKey && artUsed(date) < weeklyArtLimit) {
          try {
            state.credits[date] = artUsed(date) + 1;
            await save();
            art = await generateArt({ apiKey: runwayApiKey, promptText: posterArtPrompt(copy, digest, poster.tweak),
              fetchImpl, reserve: runwayReserve, tags: posterRunwayTags(date) });
            usageCache.clear();
            poster.spend.images += 1;
            poster.spend.credits += art.creditsSpent ?? RUNWAY_CREDITS_PER_ART;
            balanceCache = { at: now(), value: art.balanceAfter ?? null, error: null };
            if (art.balanceAfter == null) balanceCache.at = 0;
            poster.artError = null;
          } catch (error) {
            log.warn?.('[community-poster] Runway art unavailable:', error.message);
            poster.artError = error.message;
            balanceCache.at = 0;
          }
        } else if (runwayApiKey) poster.artError = `Weekly Runway limit (${weeklyArtLimit}) reached; using fallback art`;
        Object.assign(poster, { copy, digest });
        return await produce(poster, await render(await buildPosterHtml({ copy, digest, art, siteHost })), art,
          art ? 'runway' : 'library');
      } catch (error) {
        Object.assign(poster, { status: poster.current ? 'draft' : 'failed', error: error.message,
          updatedAt: new Date(now()).toISOString() });
        await save();
        throw error;
      }
    })().finally(() => { busy = null; });
    return busy;
  }

  /** Free final edit: new words over the current version's art, no Runway or model call. */
  async function editText(date, kind, text = {}) {
    await ready;
    if (busy) throw new Error('A poster is already being generated; try again in a minute');
    const poster = prepare(date, kind);
    if (!poster.current || !poster.copy) throw new Error('Generate a poster before editing its words');
    const headline = clean(text.headline, 40);
    if (!headline) throw new Error('The headline cannot be empty');
    const highlights = (Array.isArray(text.highlights) ? text.highlights : []).map(h => clean(h, 60)).filter(Boolean).slice(0, 3);
    const copy = { ...poster.copy, headline, tagline: clean(text.tagline, 110), highlights, source: 'admin edit' };
    const version = poster.versions.find(item => item.id === poster.current);
    let art = null;
    if (version?.artFile) {
      try {
        art = { bytes: await readFile(join(dir, version.artFile)), type: version.artFile.endsWith('.jpg') ? 'image/jpeg' : 'image/png' };
      } catch {}
    }
    busy = (async () => {
      const png = await render(await buildPosterHtml({ copy, digest: poster.digest, art, siteHost }));
      poster.copy = copy;
      const result = await produce(poster, png, null, art ? poster.artSource : 'library');
      if (art) { poster.versions.at(-1).artFile = version.artFile; await save(); }
      return result;
    })().finally(() => { busy = null; });
    return busy;
  }

  async function approve(date, kind) {
    await ready;
    const poster = state.posters[date];
    if (!poster?.current) throw new Error('Generate a poster before approving it');
    if (kind !== 'live') {
      if (poster.status === 'posted') throw new Error('This week\'s poster was already posted');
      return setStatus(poster, 'approved');
    }
    if (!editPosted) throw new Error('Editing the posted Discord message is not configured');
    if (poster.status === 'posted' && poster.revisedAt && poster.revisedFrom === poster.current) {
      throw new Error('This version is already the one in Discord');
    }
    try {
      const messageId = await editPosted(date, { file: join(dir, `${poster.current}.png`), copy: poster.copy, digest: poster.digest });
      Object.assign(poster, { status: 'posted', messageId: messageId || poster.messageId, error: null,
        revisedAt: new Date(now()).toISOString(), revisedFrom: poster.current, approvedAt: new Date(now()).toISOString() });
    } catch (error) {
      poster.error = `Discord update failed: ${error.message}`;
      await save();
      throw new Error(poster.error);
    }
    await save();
    return view(poster);
  }

  async function setStatus(poster, status) {
    poster.status = status;
    poster.updatedAt = new Date(now()).toISOString();
    poster[status === 'approved' ? 'approvedAt' : 'deniedAt'] = poster.updatedAt;
    await save();
    return view(poster);
  }

  async function inbox(date) {
    await ready;
    const list = await targets();
    const chosen = list.find(item => item.date === date) || list.find(item => item.kind === 'upcoming') || list[0];
    const week = posterWeek(now());
    return { week: chosen.date, kind: chosen.kind, targets: list, draftAt: new Date(week.draftAt).toISOString(),
      postAt: chosen.kind === 'upcoming' ? new Date(week.postAt).toISOString() : null,
      subjects: POSTER_SUBJECTS, artBudget: { limit: weeklyArtLimit, used: artUsed(chosen.date) },
      costs: await costs(chosen.date), runwayConfigured: !!runwayApiKey, copyConfigured: !!openaiApiKey, generating: !!busy,
      poster: view(state.posters[chosen.date]) || null,
      recent: Object.values(state.posters).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6).map(view) };
  }

  return {
    ready,
    inbox,
    async badge() {
      await ready;
      const awaiting = (await targets()).filter(({ date }) => {
        const poster = state.posters[date];
        return poster?.status === 'draft' && poster.current;
      }).length;
      return { awaiting, week: posterWeek(now()).date };
    },
    async image(id) {
      if (!/^\d{4}-\d{2}-\d{2}-[a-f0-9]{12}$/.test(id || '')) return null;
      try { return await readFile(join(dir, `${id}.png`)); } catch { return null; }
    },
    async command({ action, date, subject, tweak, hidden, text }) {
      if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new Error('Invalid poster week');
      const { date: week, kind } = await target(date);
      if (action === 'refresh') {
        // Runway can take a minute; return once validation passes and let the inbox poll.
        const job = generate(week, { subject, tweak, hidden, kind });
        job.catch(() => {});
        const early = await Promise.race([job, new Promise(resolve => setTimeout(resolve, 1500, null))]);
        return early || { date: week, status: 'generating' };
      }
      if (action === 'edit') return editText(week, kind, text);
      if (action === 'approve') return approve(week, kind);
      if (action === 'deny') {
        if (kind === 'live') throw new Error('The posted poster stays up; refresh and approve a revision to change it');
        await ready;
        const poster = state.posters[week] ||= { date: week, subject: 'busking', tweak: '', versions: [] };
        if (poster.status === 'posted') throw new Error('This week\'s poster was already posted');
        return setStatus(poster, 'denied');
      }
      throw new Error('Unknown poster action');
    },
    generate,
    /** Approved poster for a Monday, or null so the reminder skips. */
    async approvedFor(date) {
      await ready;
      const poster = state.posters[date];
      if (poster?.status !== 'approved' || !poster.current) return null;
      return { file: join(dir, `${poster.current}.png`), copy: poster.copy, digest: poster.digest };
    },
    /** The newest poster that was approved or went out, for DVert finales. */
    async latestImage() {
      await ready;
      for (const date of Object.keys(state.posters).sort().reverse()) {
        const poster = state.posters[date];
        const id = poster.status === 'posted' ? poster.revisedFrom || poster.current : poster.status === 'approved' ? poster.current : null;
        if (!id) continue;
        try { return { date, bytes: await readFile(join(dir, `${id}.png`)), title: poster.copy?.headline || poster.copy?.title || '' }; } catch {}
      }
      return null;
    },
    async markPosted(date, messageId) {
      await ready;
      const poster = state.posters[date];
      if (!poster) return;
      Object.assign(poster, { status: 'posted', messageId, postedAt: new Date(now()).toISOString(), revisedFrom: poster.current });
      await save();
    },
    async tick() {
      await ready;
      const week = posterWeek(now());
      const poster = state.posters[week.date];
      if (now() < week.draftAt || poster?.current || poster?.status === 'denied' || busy) return;
      if (now() - lastAutoAttempt < 60 * 60_000) return;
      lastAutoAttempt = now();
      try {
        await generate(week.date);
        log.log(`[community-poster] Draft for ${week.date} is waiting in the admin inbox.`);
      } catch (error) {
        log.error('[community-poster] Draft failed:', error.message);
      }
    },
  };
}
