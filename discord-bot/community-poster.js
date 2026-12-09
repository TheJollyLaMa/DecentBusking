import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { utcToNewYorkInput, newYorkInputToUtc } from '../js/radio-calendar.mjs';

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
  fetchImpl = fetch, githubToken = '', now = Date.now() }) {
  const weekStart = Date.parse(newYorkInputToUtc(`${date}T00:00`));
  const weekEnd = weekStart + 7 * DAY;
  const settle = async promise => { try { return await promise; } catch { return null; } };
  const [promotions, bookings] = await Promise.all([settle(getPromotions?.()), settle(getLiveBookings?.())]);
  const campaigns = (promotions?.campaigns || [])
    .filter(c => c.status === 'published' && Date.parse(c.endsAt) > now && !/\btest\b/i.test(c.title || ''))
    .sort((a, b) => Date.parse(a.endsAt) - Date.parse(b.endsAt)).slice(0, 4)
    .map(c => ({ title: clean(c.title, 60), endsAt: c.endsAt, ends: shortDate(Date.parse(c.endsAt)) }));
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
  }).then(r => r.ok ? r.json() : null));
  const work = (search?.items || []).map(item => ({ title: clean(item.title, 90),
    repo: String(item.repository_url || '').split('/').pop() || 'DecentBusking' }));
  const repos = Object.entries(work.reduce((acc, item) => ({ ...acc, [item.repo]: (acc[item.repo] || 0) + 1 }), {}))
    .sort((a, b) => b[1] - a[1]).map(([name, merged]) => ({ name, merged }));
  return { date, subject, campaigns, live, work: work.slice(0, 25), repos: repos.slice(0, 5) };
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
  'turquoise, saffron and violet, ornate art-nouveau borders, glowing sacred geometry, an ankh, a radiant all-seeing ' +
  'eye sun, vinyl records and sound waves blooming like flowers, a glowing phone booth on a cobblestone busking ' +
  'corner between tall stone buildings, crowd silhouettes dancing. Leave a calm darker band across the top quarter ' +
  'and the bottom third for lettering. Absolutely no text, letters, words, numbers, logos or watermarks.';

export function posterArtPrompt(copy, digest, tweak = '') {
  const theme = clean(copy.artPrompt, 300) || (digest.subject === 'agency'
    ? `celebrating a week of building across ${digest.repos.map(r => r.name).slice(0, 3).join(', ') || 'the Decent Agency'}`
    : 'celebrating street musicians broadcasting live to a joyful village radio');
  return clean(`${ART_STYLE} Theme: ${theme}. ${tweak ? `Art direction: ${clean(tweak, 300)}.` : ''}`, 990);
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
          'Never invent campaigns, shows, prices or dates. Follow the admin direction when given.',
        input: JSON.stringify({ subject: digest.subject, adminDirection: clean(tweak, 400), repos: digest.repos,
          mergedWork: digest.work.map(item => `${item.repo}: ${item.title}`) }),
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
      highlights: highlights.length ? highlights : fallback.highlights, artPrompt: clean(copy.artPrompt, 300), source: model };
  } catch (error) {
    return { ...fallback, source: 'template', copyError: error.message };
  }
}

export async function generateRunwayArt({ apiKey, promptText, ratio = '1080:1440', fetchImpl = fetch,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), timeoutMs = 240_000, reserve = 150, onTask = () => {} }) {
  const headers = { authorization: `Bearer ${apiKey}`, 'x-runway-version': RUNWAY_VERSION, 'content-type': 'application/json' };
  const org = await fetchImpl(`${RUNWAY_API}/organization`, { headers, signal: AbortSignal.timeout(20_000) });
  if (!org.ok) throw new Error(`Runway balance check failed (${org.status})`);
  const balance = Number((await org.json()).creditBalance);
  if (!Number.isFinite(balance) || balance < reserve + 8) throw new Error(`Runway credits (${balance}) are at the ${reserve}-credit reserve`);
  const start = await fetchImpl(`${RUNWAY_API}/text_to_image`, { method: 'POST', headers, signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({ model: 'gen4_image', promptText, ratio }) });
  if (!start.ok) throw new Error(`Runway rejected the poster art (${start.status}): ${clean(await start.text(), 200)}`);
  const { id } = await start.json();
  if (!id) throw new Error('Runway did not return a task id');
  onTask(id);
  for (const deadline = Date.now() + timeoutMs; Date.now() < deadline;) {
    await sleep(4000);
    const poll = await fetchImpl(`${RUNWAY_API}/tasks/${encodeURIComponent(id)}`, { headers, signal: AbortSignal.timeout(20_000) });
    if (!poll.ok) continue;
    const task = await poll.json();
    if (task.status === 'SUCCEEDED') {
      const image = await fetchImpl(task.output?.[0], { signal: AbortSignal.timeout(60_000) });
      if (!image.ok) throw new Error('Runway art download failed');
      return { taskId: id, balanceBefore: balance, bytes: Buffer.from(await image.arrayBuffer()),
        type: image.headers.get('content-type') || 'image/png' };
    }
    if (['FAILED', 'CANCELLED'].includes(task.status)) throw new Error(`Runway task ${task.status}: ${clean(task.failure, 160)}`);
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
  const live = digest.live.length
    ? list(digest.live, b => `<b>${escapeHtml(b.performer || b.title)}</b><span>${escapeHtml(b.when)} ET</span>`)
    : '<li><b>The Phone Booth is open</b><span>book a live set on the calendar</span></li>';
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
<section class="boards"><div class="board"><h2>Earn this week</h2><ul>${earn}</ul></div>
<div class="board live"><h2>Live at the Corner</h2><ul>${live}</ul></div></section>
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
 */
export function createCommunityPoster({ dir = defaultPosterDir(), getPromotions, getLiveBookings, siteUrl = '',
  openaiApiKey = '', runwayApiKey = '', githubToken = '', model = 'gpt-5.4-mini', weeklyArtLimit = 4,
  runwayReserve = 150, fetchImpl = fetch, render = renderPosterPng, now = () => Date.now(), log = console,
  generateArt = generateRunwayArt } = {}) {
  let state;
  let busy = null;
  let lastAutoAttempt = 0;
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
  });
  const artUsed = date => state.credits[date] || 0;

  async function generate(date, { subject, tweak } = {}) {
    await ready;
    if (busy) throw new Error('A poster is already being generated; try again in a minute');
    const poster = state.posters[date] ||= { date, status: 'draft', subject: 'busking', tweak: '', versions: [] };
    if (poster.status === 'posted') throw new Error('This week\'s poster was already posted');
    if (subject !== undefined) {
      if (!POSTER_SUBJECTS.includes(subject)) throw new Error('Unknown poster subject');
      poster.subject = subject;
    }
    if (tweak !== undefined) poster.tweak = clean(tweak, 400);
    if (poster.subject === 'custom' && !poster.tweak) throw new Error('A custom subject needs a prompt');
    busy = (async () => {
      poster.status = 'generating';
      poster.updatedAt = new Date(now()).toISOString();
      await save();
      try {
        const digest = await collectPosterDigest({ date, subject: poster.subject, getPromotions, getLiveBookings,
          fetchImpl, githubToken, now: now() });
        const copy = await writePosterCopy({ digest, tweak: poster.tweak, apiKey: openaiApiKey, model, fetchImpl });
        let art = null;
        poster.artSource = 'library';
        if (runwayApiKey && artUsed(date) < weeklyArtLimit) {
          try {
            state.credits[date] = artUsed(date) + 1;
            await save();
            art = await generateArt({ apiKey: runwayApiKey, promptText: posterArtPrompt(copy, digest, poster.tweak),
              fetchImpl, reserve: runwayReserve });
            poster.artSource = 'runway';
          } catch (error) {
            log.warn?.('[community-poster] Runway art unavailable:', error.message);
            poster.artError = error.message;
          }
        }
        const png = await render(await buildPosterHtml({ copy, digest, art, siteHost }));
        const id = `${date}-${randomBytes(6).toString('hex')}`;
        await writeFile(join(dir, `${id}.png`), png);
        if (art) await writeFile(join(dir, `${id}-art.${art.type.includes('jpeg') ? 'jpg' : 'png'}`), art.bytes);
        Object.assign(poster, { status: 'draft', copy, digest, current: id, error: null,
          updatedAt: new Date(now()).toISOString(), approvedAt: null, deniedAt: null });
        poster.versions = [...poster.versions, { id, createdAt: poster.updatedAt, art: poster.artSource }].slice(-12);
        await save();
        return view(poster);
      } catch (error) {
        Object.assign(poster, { status: poster.current ? 'draft' : 'failed', error: error.message,
          updatedAt: new Date(now()).toISOString() });
        await save();
        throw error;
      }
    })().finally(() => { busy = null; });
    return busy;
  }

  async function setStatus(date, status) {
    await ready;
    const poster = state.posters[date];
    if (!poster?.current && status === 'approved') throw new Error('Generate a poster before approving it');
    if (poster?.status === 'posted') throw new Error('This week\'s poster was already posted');
    const entry = state.posters[date] ||= { date, subject: 'busking', tweak: '', versions: [] };
    entry.status = status;
    entry.updatedAt = new Date(now()).toISOString();
    entry[status === 'approved' ? 'approvedAt' : 'deniedAt'] = entry.updatedAt;
    await save();
    return view(entry);
  }

  return {
    ready,
    async inbox() {
      await ready;
      const week = posterWeek(now());
      return { week: week.date, draftAt: new Date(week.draftAt).toISOString(), postAt: new Date(week.postAt).toISOString(),
        subjects: POSTER_SUBJECTS, artBudget: { limit: weeklyArtLimit, used: artUsed(week.date) },
        runwayConfigured: !!runwayApiKey, copyConfigured: !!openaiApiKey, generating: !!busy,
        poster: view(state.posters[week.date]) || null,
        recent: Object.values(state.posters).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6).map(view) };
    },
    async badge() {
      await ready;
      const poster = state.posters[posterWeek(now()).date];
      return { awaiting: poster?.status === 'draft' && poster.current ? 1 : 0, week: posterWeek(now()).date };
    },
    async image(id) {
      if (!/^\d{4}-\d{2}-\d{2}-[a-f0-9]{12}$/.test(id || '')) return null;
      try { return await readFile(join(dir, `${id}.png`)); } catch { return null; }
    },
    async command({ action, date, subject, tweak }) {
      const week = date || posterWeek(now()).date;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(week)) throw new Error('Invalid poster week');
      if (action === 'refresh') {
        // Runway can take a minute; return once validation passes and let the inbox poll.
        const job = generate(week, { subject, tweak });
        job.catch(() => {});
        const early = await Promise.race([job, new Promise(resolve => setTimeout(resolve, 1500, null))]);
        return early || { date: week, status: 'generating' };
      }
      if (action === 'approve') return setStatus(week, 'approved');
      if (action === 'deny') return setStatus(week, 'denied');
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
    async markPosted(date, messageId) {
      await ready;
      const poster = state.posters[date];
      if (!poster) return;
      Object.assign(poster, { status: 'posted', messageId, postedAt: new Date(now()).toISOString() });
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
