// Admin AI DVert studio: brief → script → narration in the admin's cloned voice → rainforest scenes →
// an assembled MP4 (bird loop, voice, musical finale, rolling credits) → the owner mint queue.
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { normalizeAdCredits, rollingAdCreditText } from '../js/ad-credits.mjs';
import { canBurnCredits, renderAdVideo } from './ad-render.js';
import { generateRunwayArt, RUNWAY_CREDITS_PER_ART } from './community-poster.js';
import { normalizeMediaCid } from './media.js';

export function buildAdStudioAdminMessage({ address, origin, issuedAt }) {
  return ['DecentBusking DVert ad studio', `Wallet: ${address.toLowerCase()}`,
    `Origin: ${origin}`, `Issued At: ${issuedAt}`].join('\n');
}

export const SEED_ADS = [
  { cid: 'bafybeiafj7ws74dbx5qvoci6tfyaxopzi5bgsqo6i2qwp3el3bpommsdim', name: 'DecentAdvert0001' },
  { cid: 'bafybeih44q5ybakgee2gcvdexmh34tesnjjjlb5hf2f77ytlzd5h5xmvui', name: 'BushMan_BeSeen' },
  { cid: 'bafybeiazwc7dlseyqjvjhbxehcnx6uyenszhmfxduerkoqscp35bkgidxe', name: 'DMTv_Subvertisement_AllArtIsSubversive_TMc' },
];

/** The first ad: a collaboration over withinthevacuum's "Wonderful" inviting listeners into Decent Canopy. */
export const STARTER_AD = {
  title: 'Wonderful · Decent Canopy invite',
  collaborators: [
    { name: 'TheJollyLaMa', role: 'narration', wallet: '', ens: '', fileUri: '' },
    { name: 'withinthevacuum', wallet: '0x405bb3cdf23833bb27bad6629b7cd4f01688235f', role: 'music', ens: '',
      fileUri: 'ipfs://bafybeigrd7kyxqvs3gw45xpzxt2wacchm5vxkgpc7g7d53223iqrbmwqry' },
  ],
  music: { tokenId: 201, name: 'Wonderful', artist: 'withinthevacuum',
    cid: 'bafybeigrd7kyxqvs3gw45xpzxt2wacchm5vxkgpc7g7d53223iqrbmwqry' },
  rollingCredits: true,
  scenes: [{ uri: 'ipfs://bafkreidnftk6k43uhi6cjlmjukgpqdswpuqpoj633g6ax4d6cmukp57lxq', file: '', kind: 'image',
    label: 'DecentCanopy art' }],
  script: 'Listen closely... here in the Decent Canopy, ideas are taking root. The Creator Map reveals a living network: ' +
    'our projects, their repositories and contracts, and the creators and supporters helping them grow. ' +
    'In time, other agencies and DAOs may join this habitat. For now, you can nurture it: invite musicians and voters ' +
    'through our Referral Campaign, or help preserve songs through our Data Pinning Campaign. Visit Decent Canopy, ' +
    'connect your wallet, introduce yourself, and share your project. Explore the connections... find your place in the ' +
    'forest. With TheJollyLaMa and withinthevacuum... it is all Wonderful.',
  brief: 'A 60-second wildlife-documentary-style DVert for Decent Canopy and its Creator Map. Jolly narrates in his own ' +
    'cloned voice. Wonderful by withinthevacuum supplies its opening birds, a bird loop beneath narration, and a louder ' +
    'musical finale. Show projects connected through repositories, creators, supporters and contracts; other agencies ' +
    'and DAOs are future plans, not live features. Invite participation through Referral and Data Pinning Campaigns. ' +
    'Use real Canopy imagery and real screen recordings for the wallet/profile/project steps, inside a continuous ' +
    'psychedelic rainforest journey. Link: https://thejollylama.github.io/DecentCanopy/?canopy=creators',
  production: {
    durationSeconds: 60, introSeconds: 4, outroSeconds: 12, birdStart: 0, birdEnd: null, finaleStart: null,
    narrationStyle: 'documentary',
    visualSeedUri: 'ipfs://bafkreidnftk6k43uhi6cjlmjukgpqdswpuqpoj633g6ax4d6cmukp57lxq',
    visualDirection: 'Follow Jolly through one lush psychedelic rainforest, using DecentCanopy artwork as visual seeds. ' +
      'Project nodes become trees; repository and contract links become luminous vines. Keep the canopy and camera journey ' +
      'consistent between shots. Composite real Creator Map footage and real connect-wallet, profile and project steps; ' +
      'never ask Runway to invent UI text or buttons. End on a wide, joyful canopy as Wonderful swells with the birds.',
  },
};

/** Story beats for Runway stills, in order: Jolly walks into the canopy and out onto the wide finale. */
export const SCENE_BEATS = [
  'Entering the rainforest at dawn, a small llama explorer on a mossy path, birds in the mist',
  'Deep canopy where giant trees are glowing project nodes joined by luminous vines',
  'A sunlit clearing where creators and supporters gather around a glowing seed being planted',
  'Wide joyful canopy panorama at golden hour, birds rising, everything in bloom',
];
export const MAX_SCENES = 8;
const SCENE_FILE = /^[0-9a-f]{12}-[0-9a-f]{8}\.(png|jpg)$/;
const MEDIA_TYPES = { mp3: 'audio/mpeg', png: 'image/png', jpg: 'image/jpeg', mp4: 'video/mp4' };

export function scenePrompt(draft, nudge = '') {
  const index = (draft.scenes || []).filter(s => s.file).length;
  const beat = clean(nudge, 300) || SCENE_BEATS[index % SCENE_BEATS.length];
  const tail = ` Scene: ${beat}. Cinematic 16:9 still, lush psychedelic rainforest in the colours and motifs of @canopy. ` +
    'No text, letters, logos, user interface or screens.';
  return `${clean(draft.production?.visualDirection, 1000 - tail.length)}${tail}`.slice(0, 1000);
}

export const SCRIPT_MAX_WORDS = 80;
export const adScriptWordLimit = production => Math.floor(
  (production.durationSeconds - production.introSeconds - production.outroSeconds) * 2.4);
const VOICE_MODEL = 'eleven_multilingual_v2';
const MAX_AUDIO_BYTES = 4 * 1024 * 1024;
const clean = (value, max) => String(value ?? '').replace(/[\u0000-\u0009\u000b-\u001f<>]/g, ' ').replace(/[ \t]+/g, ' ').trim().slice(0, max);
const ID = /^[0-9a-f]{12}$/;

export function defaultAdStudioDir(env = process.env) {
  if (env.AD_STUDIO_DIR) return env.AD_STUDIO_DIR;
  if (env.PROMOTIONS_STORAGE_PATH) return join(dirname(env.PROMOTIONS_STORAGE_PATH), 'ad-studio');
  return new URL('./.ad-studio', import.meta.url).pathname;
}

const scriptSchema = { type: 'object', additionalProperties: false, required: ['title', 'script'],
  properties: { title: { type: 'string' }, script: { type: 'string' } } };

export async function writeAdScript({ draft, apiKey, model = 'gpt-5.4-mini', fetchImpl = fetch }) {
  if (!apiKey) throw new Error('OPENAI_API_KEY is not configured on the worker');
  const response = await fetchImpl('https://api.openai.com/v1/responses', {
    method: 'POST', signal: AbortSignal.timeout(45_000),
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model, store: false, max_output_tokens: 600, reasoning: { effort: 'none' },
      instructions: `You write the spoken narration for a ${draft.production?.durationSeconds || 30}-second DVert, ` +
        'a video advert on DecentBusking, a Base-chain busking radio by A Decent Agency. ' +
        `Voice: calm, warm and inviting, spoken by the narrator. At most ${draft.production ? adScriptWordLimit(draft.production) : SCRIPT_MAX_WORDS} words, ` +
        'short sentences, no stage directions, no emojis, no hashtags. Credit the collaborators naturally and name the ' +
        'background song once. For documentary delivery, use an observant, playful nature-narrator tone in Jolly’s own voice, ' +
        'not an imitation of any real person. Use only facts from the brief; never invent prices, dates or numbers. End with one clear ' +
        'call to action. title: max 6 words.',
      input: JSON.stringify({ brief: draft.brief, collaborators: draft.collaborators, backgroundSong: draft.music,
        production: draft.production, previousScript: draft.script || undefined, change: draft.scriptNote || undefined }),
      text: { format: { type: 'json_schema', name: 'dvert_script', strict: true, schema: scriptSchema } },
    }),
  });
  if (!response.ok) throw new Error(`OpenAI returned ${response.status}`);
  const result = await response.json();
  const text = (result.output || []).flatMap(item => item?.content || [])
    .filter(item => item?.type === 'output_text').map(item => item.text).join('');
  const out = JSON.parse(text);
  const script = clean(out.script, 900);
  if (!script) throw new Error('The script came back empty');
  if (script.split(/\s+/).length > (draft.production ? adScriptWordLimit(draft.production) : SCRIPT_MAX_WORDS)) {
    throw new Error('The drafted script is too long for the narration window; shorten the brief and retry');
  }
  return { title: clean(out.title, 60), script, tokens: Number(result.usage?.total_tokens) || 0 };
}

export function createAdStudio({ dir = defaultAdStudioDir(), openaiApiKey = '', elevenLabsApiKey = '',
  runwayApiKey = '', runwayReserve = 150, model = 'gpt-5.4-mini', fetchImpl = fetch, now = () => Date.now(),
  generateArt = generateRunwayArt, render = renderAdVideo, burnCredits = canBurnCredits } = {}) {
  const statePath = join(dir, 'state.json');
  let state = { schemaVersion: 1, drafts: {} };
  let busy = false;
  let creditsBurn = null;
  const ready = (async () => {
    await mkdir(dir, { recursive: true });
    try { state = JSON.parse(await readFile(statePath, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  })();
  const save = async () => {
    const temp = `${statePath}.${process.pid}.tmp`;
    await writeFile(temp, JSON.stringify(state, null, 2));
    await rename(temp, statePath);
  };
  const eleven = async (path, init = {}) => {
    if (!elevenLabsApiKey) throw new Error('ELEVENLABS_API_KEY is not configured on the worker');
    const response = await fetchImpl(`https://api.elevenlabs.io/v1/${path}`, { ...init, redirect: 'error',
      signal: AbortSignal.timeout(60_000), headers: { 'xi-api-key': elevenLabsApiKey, ...init.headers } });
    if (!response.ok) throw new Error(`ElevenLabs returned ${response.status}`);
    return response;
  };
  const draftOf = id => {
    const draft = ID.test(String(id)) && state.drafts[id];
    if (!draft) throw new Error('Unknown ad draft');
    return draft;
  };
  const mediaUrl = file => `/api/ad-studio/media/${file}`;
  const renderInputs = draft => createHash('sha256').update(JSON.stringify([draft.voice?.file, draft.music?.cid,
    draft.production, draft.scenes, draft.collaborators, draft.rollingCredits])).digest('hex').slice(0, 16);
  const view = draft => ({ ...draft,
    voice: draft.voice ? { ...draft.voice, url: `/api/ad-studio/audio/${draft.voice.file}` } : null,
    scenes: (draft.scenes || []).map(s => s.file ? { ...s, url: mediaUrl(s.file) } : s),
    render: draft.render ? { ...draft.render, url: mediaUrl(draft.render.file), stale: draft.render.inputs !== renderInputs(draft) } : null });
  const forget = async file => { if (file) await unlink(join(dir, file)).catch(() => {}); };

  async function paintScene(draft, nudge) {
    if (!runwayApiKey) throw new Error('Runway is not connected on the worker');
    if ((draft.scenes || []).length >= MAX_SCENES) throw new Error(`Up to ${MAX_SCENES} scenes per ad; remove one first`);
    const seed = draft.production?.visualSeedUri;
    const art = await generateArt({ apiKey: runwayApiKey, promptText: scenePrompt(draft, nudge), ratio: '1920:1080',
      fetchImpl, reserve: runwayReserve, tags: ['app:decentbusking', `dvert:${draft.id}`],
      referenceImages: seed ? [{ uri: `https://gateway.pinata.cloud/ipfs/${normalizeMediaCid(seed)}`, tag: 'canopy' }] : [] });
    const file = `${draft.id}-${randomBytes(4).toString('hex')}.${/jpe?g/.test(art.type) ? 'jpg' : 'png'}`;
    await writeFile(join(dir, file), art.bytes);
    const credits = Number(art.creditsSpent) || RUNWAY_CREDITS_PER_ART;
    draft.scenes = [...(draft.scenes || []), { uri: '', file, kind: 'image',
      label: clean(nudge, 60) || `Runway scene ${draft.scenes?.length + 1 || 1}`, credits }];
    draft.spend.runwayCredits += credits;
  }

  async function assemble(draft) {
    if (!draft.voice) throw new Error('Narrate the script first');
    if (!draft.music?.cid) throw new Error('Choose the music bed first');
    if (!draft.production) throw new Error('Save the sound and scene cues first');
    const scenes = (draft.scenes || []).length ? draft.scenes
      : draft.production.visualSeedUri ? [{ uri: draft.production.visualSeedUri, kind: 'image' }] : [];
    if (!scenes.length) throw new Error('Add at least one scene');
    const creditsText = draft.rollingCredits && draft.collaborators?.length ? rollingAdCreditText(draft) : '';
    if (creditsText && !await (creditsBurn ??= burnCredits())) {
      throw new Error("This worker's ffmpeg cannot draw text; turn off rolling credits or install ffmpeg with libfreetype");
    }
    const file = `${draft.id}-${randomBytes(4).toString('hex')}.mp4`;
    const out = await render({ production: draft.production, musicCid: normalizeMediaCid(draft.music.cid),
      narrationPath: join(dir, draft.voice.file), creditsText, out: join(dir, file), fetchImpl,
      scenes: scenes.map(s => s.file ? { kind: s.kind, path: join(dir, s.file) } : { kind: s.kind, cid: normalizeMediaCid(s.uri) }) });
    await forget(draft.render?.file);
    draft.render = { file, bytes: out.bytes, voiceSeconds: out.voiceSeconds, seconds: draft.production.durationSeconds,
      credits: !!creditsText, scenes: scenes.length, at: new Date(now()).toISOString(), inputs: renderInputs(draft) };
  }

  async function voices() {
    const { voices: list = [] } = await (await eleven('voices')).json();
    return list.filter(v => ['cloned', 'professional'].includes(v.category))
      .map(v => ({ voiceId: v.voice_id, name: v.name, category: v.category }));
  }

  async function narrate(draft, voiceId) {
    if (!/^[a-zA-Z0-9]{10,64}$/.test(voiceId || '')) throw new Error('Choose your cloned voice');
    if (!draft.script) throw new Error('Write the script first');
    const voice = await (await eleven(`voices/${voiceId}`)).json();
    if (voice.voice_id !== voiceId || !['cloned', 'professional'].includes(voice.category) ||
        (voice.voice_verification?.requires_verification && !voice.voice_verification?.is_verified)) {
      throw new Error('Use your own verified cloned voice');
    }
    const quota = await (await eleven('user/subscription')).json();
    if (![quota.character_limit, quota.character_count].every(Number.isFinite) ||
        quota.character_limit - quota.character_count < draft.script.length) throw new Error('Not enough ElevenLabs characters left this month');
    const response = await eleven(`text-to-speech/${voiceId}?output_format=mp3_44100_128`, { method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'audio/mpeg' },
      body: JSON.stringify({ model_id: VOICE_MODEL, text: draft.script,
        voice_settings: { stability: draft.production?.narrationStyle === 'documentary' ? 0.7 : 0.6,
          similarity_boost: 0.8, style: 0.15 } }) });
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_AUDIO_BYTES) throw new Error('ElevenLabs returned an unusable clip');
    const file = `${draft.id}-${randomBytes(4).toString('hex')}.mp3`;
    await writeFile(join(dir, file), bytes);
    draft.voice = { voiceId, name: voice.name, file, characters: draft.script.length, at: new Date(now()).toISOString(),
      quotaLeft: quota.character_limit - quota.character_count - draft.script.length };
    draft.spend.voiceCharacters += draft.script.length;
  }

  async function inbox() {
    await ready;
    return { seeds: SEED_ADS, starter: STARTER_AD, scriptMaxWords: SCRIPT_MAX_WORDS,
      capabilities: { script: !!openaiApiKey, voice: !!elevenLabsApiKey, visuals: !!runwayApiKey, assemble: true },
      runway: { creditsPerScene: RUNWAY_CREDITS_PER_ART, reserve: runwayReserve }, sceneBeats: SCENE_BEATS,
      drafts: Object.values(state.drafts).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(view) };
  }

  async function command({ action, id, draft: input = {}, voiceId, sceneNote } = {}) {
    await ready;
    if (busy) throw new Error('The studio is busy with another step');
    busy = true;
    try {
      let draft;
      if (action === 'new') {
        id = randomBytes(6).toString('hex');
        draft = { id, ...structuredClone(STARTER_AD), seeds: SEED_ADS.map(s => ({ cid: s.cid, images: true, audio: false })),
          script: STARTER_AD.script, scriptNote: '', voice: null, status: 'draft',
          spend: { scriptTokens: 0, voiceCharacters: 0, runwayCredits: 0 },
          createdAt: new Date(now()).toISOString() };
      } else draft = structuredClone(draftOf(id));
      if (action === 'starter') {
        const { scenes, ...starter } = structuredClone(STARTER_AD);
        Object.assign(draft, starter, { voice: null });
        if (!draft.scenes?.length) draft.scenes = scenes;
      }
      if (['save', 'script', 'voice', 'scene', 'render'].includes(action)) {
        let musicChanged = false;
        if (input.title !== undefined) draft.title = clean(input.title, 60);
        if (input.brief !== undefined) draft.brief = clean(input.brief, 1500);
        if (input.script !== undefined && input.script !== draft.script) { draft.script = clean(input.script, 900); draft.voice = null; }
        if (input.scriptNote !== undefined) draft.scriptNote = clean(input.scriptNote, 300);
        if (input.music !== undefined) {
          const music = input.music;
          if (!music || typeof music.name !== 'string' || !music.name.trim() || music.name.length > 120 ||
              typeof music.artist !== 'string' || !music.artist.trim() || music.artist.length > 80) throw new Error('Name the music source and artist');
          const cid = normalizeMediaCid(music.cid);
          musicChanged = draft.music?.cid !== cid;
          draft.music = { name: clean(music.name, 120), artist: clean(music.artist, 80), cid,
            ...(!musicChanged && draft.music?.tokenId ? { tokenId: draft.music.tokenId } : {}) };
        }
        if (input.collaborators !== undefined || input.rollingCredits !== undefined) {
          const credits = normalizeAdCredits({ collaborators: input.collaborators ?? draft.collaborators,
            rolling: input.rollingCredits ?? draft.rollingCredits ?? false });
          for (const person of credits.collaborators) {
            if (person.fileUri) person.fileUri = `ipfs://${normalizeMediaCid(person.fileUri)}`;
          }
          draft.collaborators = credits.collaborators;
          draft.rollingCredits = credits.rolling;
        }
        if (input.production !== undefined) {
          const p = input.production;
          if (!p || ![30, 45, 60].includes(p.durationSeconds) ||
              !['calm', 'documentary'].includes(p.narrationStyle) ||
              ![p.introSeconds, p.outroSeconds].every(n => Number.isFinite(n) && n >= 0) ||
              p.introSeconds + p.outroSeconds >= p.durationSeconds ||
              ![p.birdStart, p.birdEnd, p.finaleStart].every(n => n === null || Number.isFinite(n) && n >= 0) ||
              p.birdStart === null || p.birdEnd !== null && p.birdEnd <= p.birdStart ||
              p.visualSeedUri !== undefined && typeof p.visualSeedUri !== 'string' ||
              typeof p.visualDirection !== 'string' || p.visualDirection.length > 1500) throw new Error('Invalid production timings or direction');
          if (draft.production?.narrationStyle !== p.narrationStyle) draft.voice = null;
          draft.production = { durationSeconds: p.durationSeconds, introSeconds: p.introSeconds, outroSeconds: p.outroSeconds,
            birdStart: p.birdStart, birdEnd: p.birdEnd, finaleStart: p.finaleStart,
            narrationStyle: p.narrationStyle, visualDirection: clean(p.visualDirection, 1500),
            visualSeedUri: p.visualSeedUri ? `ipfs://${normalizeMediaCid(p.visualSeedUri)}` : '' };
        }
        if (musicChanged && draft.production) {
          Object.assign(draft.production, { birdStart: 0, birdEnd: null, finaleStart: null });
        }
        if (input.scenes !== undefined) {
          if (!Array.isArray(input.scenes) || input.scenes.length > MAX_SCENES) throw new Error(`Up to ${MAX_SCENES} scenes per ad`);
          const owned = new Map((draft.scenes || []).filter(s => s.file).map(s => [s.file, s]));
          const scenes = input.scenes.map(scene => {
            if (!scene || !['image', 'video'].includes(scene.kind)) throw new Error('Each scene is an image or a video');
            const label = clean(scene.label, 60);
            if (scene.file) {
              const mine = SCENE_FILE.test(scene.file) && owned.get(scene.file);
              if (!mine) throw new Error('Unknown studio scene');
              return { ...mine, label: label || mine.label };
            }
            return { uri: `ipfs://${normalizeMediaCid(scene.uri)}`, file: '', kind: scene.kind, label };
          });
          const kept = new Set(scenes.map(s => s.file).filter(Boolean));
          for (const file of owned.keys()) if (!kept.has(file)) await forget(file);
          draft.scenes = scenes;
        }
        if (Array.isArray(input.seeds)) draft.seeds = SEED_ADS.map(s => {
          const pick = input.seeds.find(p => p?.cid === s.cid) || {};
          return { cid: s.cid, images: !!pick.images, audio: !!pick.audio };
        });
      }
      if (action === 'script') {
        const out = await writeAdScript({ draft, apiKey: openaiApiKey, model, fetchImpl });
        draft.script = out.script;
        if (out.title && draft.title === STARTER_AD.title) draft.title = out.title;
        draft.spend.scriptTokens += out.tokens;
        draft.voice = null;
      } else if (action === 'voice') await narrate(draft, voiceId);
      else if (action === 'scene') await paintScene(draft, sceneNote);
      else if (action === 'render') await assemble(draft);
      else if (action === 'delete') {
        for (const file of [draft.voice?.file, draft.render?.file, ...(draft.scenes || []).map(s => s.file)]) await forget(file);
        delete state.drafts[draft.id]; await save(); return null;
      } else if (!['new', 'save', 'starter'].includes(action)) throw new Error('Unknown studio action');
      draft.updatedAt = new Date(now()).toISOString();
      state.drafts[id] = draft;
      await save();
      return view(draft);
    } finally { busy = false; }
  }

  async function media(file) {
    await ready;
    const match = /^[0-9a-f]{12}-[0-9a-f]{8}\.(mp3|png|jpg|mp4)$/.exec(file);
    if (!match) return null;
    try { return { bytes: await readFile(join(dir, file)), type: MEDIA_TYPES[match[1]] }; } catch { return null; }
  }
  const audio = async file => /\.mp3$/.test(file) ? (await media(file))?.bytes ?? null : null;

  return { ready, inbox, command, voices, audio, media };
}
