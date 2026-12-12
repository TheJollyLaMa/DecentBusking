// Admin AI DVert studio: brief → script → narration in the admin's cloned voice. Later steps (visuals,
// assembly, mint queue) are added as the first collaborative ad is walked through.
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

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
    { name: 'TheJollyLaMa', role: 'narration' },
    { name: 'withinthevacuum', wallet: '0x405bb3cdf23833bb27bad6629b7cd4f01688235f', role: 'music' },
  ],
  music: { tokenId: 201, name: 'Wonderful', artist: 'withinthevacuum',
    cid: 'bafybeigrd7kyxqvs3gw45xpzxt2wacchm5vxkgpc7g7d53223iqrbmwqry' },
  script: '“Wonderful” by withinthevacuum carries us forward. Together with TheJollyLaMa, we’re building new ways to play, ' +
    'listen, and support artists on DecentBusking—from DMTv watch parties and long-form DJuke sets to live performances ' +
    'in the Phone Booth. Pin songs to IPFS or bring musicians and voters through referrals, and join campaigns supporting ' +
    'artists and the platform. Then step into Decent Canopy to find a project, take part, and help it grow. Come make ' +
    'something wonderful with us.',
  brief: 'A collaborative DVert from TheJollyLaMa and withinthevacuum, with withinthevacuum\'s song "Wonderful" ' +
    'playing underneath. Share our newest progress on DecentBusking: DMTv watch parties, long-form songs on DJuke, ' +
    'live sets from the Phone Booth, and campaigns that pay USDC, ETH and supporter tokens for pinning songs to IPFS ' +
    'and bringing musicians and voters. Invite listeners to step into Decent Canopy ' +
    '(thejollylama.github.io/DecentCanopy) to find a campaign, help a project and get credited for it.',
};

export const SCRIPT_MAX_WORDS = 80;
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
      instructions: 'You write the spoken narration for a 30-second DVert, a video advert on DecentBusking, a Base-chain ' +
        `busking radio by A Decent Agency. Voice: calm, warm and inviting, spoken by the narrator. At most ${SCRIPT_MAX_WORDS} words, ` +
        'short sentences, no stage directions, no emojis, no hashtags. Credit the collaborators naturally and name the ' +
        'background song once. Use only facts from the brief; never invent prices, dates or numbers. End with one clear ' +
        'call to action. title: max 6 words.',
      input: JSON.stringify({ brief: draft.brief, collaborators: draft.collaborators, backgroundSong: draft.music,
        previousScript: draft.script || undefined, change: draft.scriptNote || undefined }),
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
  return { title: clean(out.title, 60), script, tokens: Number(result.usage?.total_tokens) || 0 };
}

export function createAdStudio({ dir = defaultAdStudioDir(), openaiApiKey = '', elevenLabsApiKey = '',
  model = 'gpt-5.4-mini', fetchImpl = fetch, now = () => Date.now() } = {}) {
  const statePath = join(dir, 'state.json');
  let state = { schemaVersion: 1, drafts: {} };
  let busy = false;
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
  const view = draft => ({ ...draft, voice: draft.voice ? { ...draft.voice, url: `/api/ad-studio/audio/${draft.voice.file}` } : null });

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
        voice_settings: { stability: 0.6, similarity_boost: 0.8, style: 0.15 } }) });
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
      capabilities: { script: !!openaiApiKey, voice: !!elevenLabsApiKey, visuals: false, assemble: false },
      drafts: Object.values(state.drafts).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(view) };
  }

  async function command({ action, id, draft: input = {}, voiceId } = {}) {
    await ready;
    if (busy) throw new Error('The studio is busy with another step');
    busy = true;
    try {
      let draft;
      if (action === 'new') {
        id = randomBytes(6).toString('hex');
        draft = state.drafts[id] = { id, ...structuredClone(STARTER_AD), seeds: SEED_ADS.map(s => ({ cid: s.cid, images: true, audio: false })),
          script: STARTER_AD.script, scriptNote: '', voice: null, status: 'draft',
          spend: { scriptTokens: 0, voiceCharacters: 0, runwayCredits: 0 },
          createdAt: new Date(now()).toISOString() };
      } else draft = draftOf(id);
      if (action === 'save' || action === 'script') {
        if (input.title !== undefined) draft.title = clean(input.title, 60);
        if (input.brief !== undefined) draft.brief = clean(input.brief, 1500);
        if (input.script !== undefined && input.script !== draft.script) { draft.script = clean(input.script, 900); draft.voice = null; }
        if (input.scriptNote !== undefined) draft.scriptNote = clean(input.scriptNote, 300);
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
      else if (action === 'delete') { delete state.drafts[draft.id]; await save(); return null; }
      else if (!['new', 'save'].includes(action)) throw new Error('Unknown studio action');
      draft.updatedAt = new Date(now()).toISOString();
      await save();
      return view(draft);
    } finally { busy = false; }
  }

  async function audio(file) {
    await ready;
    if (!/^[0-9a-f]{12}-[0-9a-f]{8}\.mp3$/.test(file)) return null;
    try { return await readFile(join(dir, file)); } catch { return null; }
  }

  return { ready, inbox, command, voices, audio };
}
