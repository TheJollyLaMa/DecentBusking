const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { Wallet } = require('../discord-bot/node_modules/ethers');

const ORIGIN = 'https://example.org';
const owner = Wallet.createRandom();
const stranger = Wallet.createRandom();
const json = body => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

async function studio(t, { voice = { voice_id: 'clonedvoice01', name: 'Jolly', category: 'cloned' }, quota = 10_000 } = {}) {
  const { createAdStudio } = await import('../discord-bot/ad-studio.js');
  const dir = await mkdtemp(join(tmpdir(), 'ad-studio-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).includes('openai.com')) {
      const input = JSON.parse(JSON.parse(init.body).input);
      return json({ usage: { total_tokens: 321 }, output: [{ content: [{ type: 'output_text',
        text: JSON.stringify({ title: 'Step Into the Canopy', script: `Hear ${input.backgroundSong.name}. Join Decent Canopy.` }) }] }] });
    }
    if (String(url).endsWith('/voices')) return json({ voices: [voice, { voice_id: 'premadevoice1', name: 'Stock', category: 'premade' }] });
    if (String(url).includes('/voices/')) return json(voice);
    if (String(url).endsWith('/user/subscription')) return json({ character_limit: quota, character_count: 0 });
    if (String(url).includes('/text-to-speech/')) return new Response(Buffer.from('ID3fake-mp3'), { headers: { 'content-type': 'audio/mpeg' } });
    throw new Error(`unexpected ${url}`);
  };
  const s = createAdStudio({ dir, openaiApiKey: 'sk-test', elevenLabsApiKey: 'el-test', fetchImpl });
  return { s, calls, dir, createAdStudio, fetchImpl };
}

test('the first ad starts from the Wonderful collaboration brief and DBusker drafts a script from it', async t => {
  const { s, calls } = await studio(t);
  const draft = await s.command({ action: 'new' });
  assert.equal(draft.music.name, 'Wonderful');
  assert.deepEqual(draft.collaborators.map(c => c.name), ['TheJollyLaMa', 'withinthevacuum']);
  assert.equal(draft.seeds.length, 3);
  const { adScriptWordLimit } = await import('../discord-bot/ad-studio.js');
  assert.match(draft.script, /here in the Decent Canopy/);
  assert.equal(draft.production.durationSeconds, 60);
  assert.ok(draft.script.trim().split(/\s+/).length <= adScriptWordLimit(draft.production));
  const scripted = await s.command({ action: 'script', id: draft.id,
    draft: { brief: 'Invite listeners into Decent Canopy.', seeds: [{ cid: draft.seeds[1].cid, images: true, audio: true }] } });
  assert.match(scripted.script, /Wonderful/);
  assert.equal(scripted.title, 'Step Into the Canopy');
  assert.equal(scripted.spend.scriptTokens, 321);
  assert.deepEqual(scripted.seeds.map(seed => [seed.images, seed.audio]), [[false, false], [true, true], [false, false]]);
  assert.equal(JSON.parse(JSON.parse(calls[0].init.body).input).brief, 'Invite listeners into Decent Canopy.');
});

test('narration uses only an owned cloned voice, checks quota, survives restarts and is cleared by a new script', async t => {
  const { s, dir, createAdStudio, fetchImpl } = await studio(t);
  assert.deepEqual((await s.voices()).map(v => v.voiceId), ['clonedvoice01']);
  const draft = await s.command({ action: 'new' });
  await s.command({ action: 'save', id: draft.id, draft: { script: '' } });
  await assert.rejects(s.command({ action: 'voice', id: draft.id, voiceId: 'clonedvoice01' }), /script first/);
  await s.command({ action: 'script', id: draft.id });
  const voiced = await s.command({ action: 'voice', id: draft.id, voiceId: 'clonedvoice01' });
  assert.match(voiced.voice.url, /^\/api\/ad-studio\/audio\/[0-9a-f]{12}-[0-9a-f]{8}\.mp3$/);
  assert.equal(String(await s.audio(voiced.voice.file)), 'ID3fake-mp3');
  const reopened = createAdStudio({ dir, fetchImpl, elevenLabsApiKey: 'el-test' });
  assert.equal((await reopened.inbox()).drafts[0].voice.file, voiced.voice.file);
  const edited = await s.command({ action: 'save', id: draft.id, draft: { script: 'A new line.' } });
  assert.equal(edited.voice, null);

  const premade = await studio(t, { voice: { voice_id: 'premadevoice1', name: 'Stock', category: 'premade' } });
  const other = await premade.s.command({ action: 'new' });
  await premade.s.command({ action: 'script', id: other.id });
  await assert.rejects(premade.s.command({ action: 'voice', id: other.id, voiceId: 'premadevoice1' }), /own verified cloned voice/);
  const broke = await studio(t, { quota: 3 });
  const third = await broke.s.command({ action: 'new' });
  await broke.s.command({ action: 'script', id: third.id });
  await assert.rejects(broke.s.command({ action: 'voice', id: third.id, voiceId: 'clonedvoice01' }), /Not enough ElevenLabs/);
});

test('collaborators, source files and credit-strip choice can be edited or removed without changing royalty shares', async t => {
  const { s, createAdStudio, dir } = await studio(t);
  const { normalizeAdCredits, rollingAdCreditText } = await import('../js/ad-credits.mjs');
  const draft = await s.command({ action: 'new' });
  const people = [{ name: 'Visual artist', ens: 'artist.eth', role: 'Rainforest visuals',
    fileUri: draft.collaborators[1].fileUri }];
  const edited = await s.command({ action: 'save', id: draft.id, draft: { collaborators: people, rollingCredits: false } });
  assert.deepEqual(edited.collaborators, normalizeAdCredits({ collaborators: people, rolling: false }).collaborators);
  assert.equal(edited.rollingCredits, false);
  assert.equal(edited.creatorSplits, undefined);
  assert.equal(rollingAdCreditText({ collaborators: people }), 'Rainforest visuals: Visual artist (artist.eth)');
  const reopened = createAdStudio({ dir });
  assert.deepEqual((await reopened.inbox()).drafts[0].collaborators, edited.collaborators);
  await assert.rejects(s.command({ action: 'save', id: draft.id, draft: {
    title: 'Do not keep this failed edit', collaborators: [{ ...people[0], wallet: '0x123' }] } }), /complete collaborator wallet/);
  assert.equal((await s.inbox()).drafts[0].title, edited.title);
  const removed = await s.command({ action: 'save', id: draft.id, draft: { collaborators: [] } });
  assert.deepEqual(removed.collaborators, []);
  const loaded = await s.command({ action: 'starter', id: draft.id });
  assert.equal(loaded.collaborators.length, 2);
  assert.equal(loaded.production.birdEnd, null, 'source cue points are not guessed');
});

test('production timings are validated and narration uses current unsaved words', async t => {
  const { s, calls } = await studio(t);
  const draft = await s.command({ action: 'new' });
  const production = { ...draft.production, birdEnd: 3, finaleStart: 90 };
  await s.command({ action: 'voice', id: draft.id, voiceId: 'clonedvoice01',
    draft: { script: 'Listen to the birds. Welcome to our Canopy.', production } });
  const request = calls.find(call => call.url.includes('/text-to-speech/'));
  assert.equal(JSON.parse(request.init.body).text, 'Listen to the birds. Welcome to our Canopy.');
  assert.equal((await s.inbox()).drafts[0].production.finaleStart, 90);
  await assert.rejects(s.command({ action: 'save', id: draft.id,
    draft: { production: { ...production, introSeconds: 50, outroSeconds: 20 } } }), /Invalid production timings/);
  await assert.rejects(s.command({ action: 'save', id: draft.id,
    draft: { production: { ...production, birdEnd: 0 } } }), /Invalid production timings/);
  const changed = await s.command({ action: 'save', id: draft.id,
    draft: { music: { name: 'Next weekly song', artist: 'Another artist',
      cid: 'bafybeiafj7ws74dbx5qvoci6tfyaxopzi5bgsqo6i2qwp3el3bpommsdim' }, production } });
  assert.equal(changed.music.name, 'Next weekly song');
  assert.equal(changed.music.tokenId, undefined);
  assert.equal(changed.production.birdEnd, null);
  assert.equal(changed.production.finaleStart, null, 'cue points from Wonderful must not trim a different source');
});

test('signed collaborator credits survive submission, the admin queue and both minted metadata paths', async t => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const { createWorkerRequestHandler } = await import('../discord-bot/ipfs-worker.js');
  const { buildSubmissionAuthorizationMessage } = await import('../js/mint-submission.js');
  const serverMessage = (await import('../discord-bot/media.js')).buildSubmissionAuthorizationMessage;
  const { STARTER_AD } = await import('../discord-bot/ad-studio.js');
  const { normalizeAdCredits } = await import('../js/ad-credits.mjs');
  const { buildTrackMetadata } = await import('../discord-bot/mint-queue.js');
  const dir = await mkdtemp(join(tmpdir(), 'ad-credit-submission-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const previous = process.env.JUKELOOP_PLAYLIST_PATH;
  process.env.JUKELOOP_PLAYLIST_PATH = join(dir, 'playlist.json');
  const store = await import('../discord-bot/playlist-store.js?ad-credit-submission');
  t.after(() => { if (previous === undefined) delete process.env.JUKELOOP_PLAYLIST_PATH; else process.env.JUKELOOP_PLAYLIST_PATH = previous; });
  store.loadPlaylist([]);
  const server = http.createServer(createWorkerRequestHandler({ ownerWallet: owner.address, allowedOrigins: [ORIGIN],
    onMediaSubmission: input => store.submitMediaTrack(input) }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const adCredits = normalizeAdCredits({ collaborators: STARTER_AD.collaborators, rolling: true });
  const payload = { address: owner.address, origin: ORIGIN, issuedAt: new Date().toISOString(), title: 'Canopy in the wild',
    artist: 'Jolly & withinthevacuum', ipfsCid: STARTER_AD.music.cid, mediaType: 'video/mp4', filename: 'canopy.mp4',
    recipient: owner.address, isDevertAd: true, adCredits };
  assert.equal(buildSubmissionAuthorizationMessage(payload), serverMessage(payload));
  const signature = await owner.signMessage(buildSubmissionAuthorizationMessage(payload));
  const send = body => fetch(`http://127.0.0.1:${server.address().port}/api/media/submit`, {
    method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const tampered = await send({ ...payload, signature, adCredits: { ...adCredits, rolling: false } });
  assert.notEqual(tampered.status, 200);
  assert.equal(store.getMintRequests().length, 0);
  assert.equal((await send({ ...payload, signature })).status, 200);
  const record = store.getMintRequests()[0];
  assert.deepEqual(record.adCredits, adCredits);
  assert.throws(() => store.submitMediaTrack({ ...payload, adCredits: { ...adCredits, rolling: false } }), /different collaborator credits/);
  const worker = fs.readFileSync(join(__dirname, '../discord-bot/index.js'), 'utf8');
  const start = worker.indexOf('      const mintRequests = (await getVerifiedMintRequests())');
  const mapping = worker.slice(start, worker.indexOf('      return mintRequests.concat(', start));
  const queue = await vm.runInNewContext(`(async () => { ${mapping} return mintRequests; })()`, {
    getVerifiedMintRequests: async () => [record], mediaTypeFor: () => 'video/mp4' });
  assert.deepEqual(JSON.parse(JSON.stringify(queue[0].adCredits)), adCredits);
  assert.deepEqual(buildTrackMetadata(queue[0], owner.address).adCredits, adCredits);
  const admin = fs.readFileSync(join(__dirname, '../js/admin.js'), 'utf8');
  const metadataStart = admin.indexOf('    const metadata = {');
  const metadataCode = admin.slice(metadataStart, admin.indexOf('    const metadataFile', metadataStart));
  const browserMetadata = vm.runInNewContext(`${metadataCode}\nmetadata`, { track: queue[0], image: null, _adminAddress: owner.address });
  assert.deepEqual(JSON.parse(JSON.stringify(browserMetadata.adCredits)), adCredits);
  assert.deepEqual(JSON.parse(JSON.stringify(browserMetadata.creatorSplits)), [{ wallet: owner.address, shareBps: 10000 }],
    'crediting collaborators preserves the existing sole-recipient payment default');
});

test('only the owner wallet can open the ad studio', async t => {
  const { createWorkerRequestHandler } = await import('../discord-bot/ipfs-worker.js');
  const { buildAdStudioAdminMessage } = await import('../discord-bot/ad-studio.js');
  const { s } = await studio(t);
  const server = http.createServer(createWorkerRequestHandler({ ownerWallet: owner.address, allowedOrigins: [ORIGIN], adStudio: s }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/api/ad-studio`;
  const send = body => fetch(url, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const signed = async wallet => {
    const issuedAt = new Date().toISOString();
    return { address: wallet.address, issuedAt,
      signature: await wallet.signMessage(buildAdStudioAdminMessage({ address: wallet.address, origin: ORIGIN, issuedAt })) };
  };
  assert.equal((await send({ action: 'inbox' })).status, 401);
  const denied = await send({ action: 'inbox', ...await signed(stranger) });
  assert.notEqual(denied.status, 200);
  const opened = await (await send({ action: 'new', ...await signed(owner) })).json();
  assert.equal(opened.draft.music.name, 'Wonderful');
  const again = await (await send({ action: 'inbox', session: opened.session })).json();
  assert.equal(again.inbox.drafts.length, 1);
});

test('the render plan loops the birds under the voice, swells the finale and burns in rolling credits only when asked', async () => {
  const { buildAdRenderArgs, renderCues } = await import('../discord-bot/ad-render.js');
  const { STARTER_AD } = await import('../discord-bot/ad-studio.js');
  const production = STARTER_AD.production;
  assert.deepEqual(renderCues(production), { D: 60, I: 4, O: 12, birdStart: 0, birdEnd: 8, finaleStart: 48, narrationWindow: 44 });
  const scenes = [{ kind: 'image', path: '/a.png' }, { kind: 'video', path: '/b.mp4' }, { kind: 'image', path: '/c.png' }];
  const graph = args => args[args.indexOf('-filter_complex') + 1];
  const plain = buildAdRenderArgs({ production, musicPath: '/m', narrationPath: '/v.mp3', scenes, out: '/o.mp4' });
  assert.doesNotMatch(graph(plain), /drawtext/);
  assert.match(graph(plain), /xfade=transition=fade:duration=1:offset=19\.667/);
  assert.match(graph(plain), /aloop=loop=-1:size=352800/);
  assert.match(graph(plain), /if\(lt\(t,4\),1,if\(lt\(t,48\),0\.22,0\.85\)\)/);
  assert.match(graph(plain), /\[m2\]atrim=start=48:end=60.*adelay=48000/);
  assert.match(graph(plain), /\[1:a\].*adelay=4000/);
  assert.deepEqual(plain.slice(plain.indexOf('-t') + 1, plain.indexOf('-t') + 2), ['21.167']);
  const credited = buildAdRenderArgs({ production: { ...production, birdStart: 2, birdEnd: 6.5, finaleStart: 95 },
    musicPath: '/m', narrationPath: '/v.mp3', scenes, out: '/o.mp4', creditsTextPath: '/tmp/credits.txt', creditChars: 60 });
  assert.match(graph(credited), /drawtext=fontfile='[^']+WorkSans\.ttf':textfile='\/tmp\/credits\.txt'.*x='w-mod\(t\*\d+,w\+tw\)'/);
  assert.match(graph(credited), /atrim=start=2:end=6\.5.*size=198450/);
  assert.match(graph(credited), /\[m2\]atrim=start=95:end=107/);
});

test('ffmpeg renders a playable cut with credits from the plan', async t => {
  const { spawnSync } = require('node:child_process');
  const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
  if (spawnSync(ffmpeg, ['-version']).status !== 0) { t.skip('ffmpeg is not installed'); return; }
  const { renderAdVideo, canBurnCredits } = await import('../discord-bot/ad-render.js');
  const dir = await mkdtemp(join(tmpdir(), 'ad-render-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const make = (...args) => assert.equal(spawnSync(ffmpeg, ['-loglevel', 'error', '-y', ...args]).status, 0);
  make('-f', 'lavfi', '-i', 'sine=f=440:d=40', '-ac', '2', join(dir, 'music.wav'));
  make('-f', 'lavfi', '-i', 'sine=f=220:d=10', join(dir, 'voice.wav'));
  make('-f', 'lavfi', '-i', 'color=c=green:s=320x180', '-frames:v', '1', join(dir, 'art.png'));
  make('-f', 'lavfi', '-i', 'testsrc=s=320x180:r=30:d=2', '-pix_fmt', 'yuv420p', join(dir, 'clip.mp4'));
  const credits = await canBurnCredits();
  const out = join(dir, 'cut.mp4');
  const musicBytes = require('node:fs').readFileSync(join(dir, 'music.wav'));
  const result = await renderAdVideo({ production: { durationSeconds: 30, introSeconds: 3, outroSeconds: 8,
    birdStart: 0, birdEnd: null, finaleStart: null }, musicCid: 'bafytest', narrationPath: join(dir, 'voice.wav'),
    scenes: [{ kind: 'image', path: join(dir, 'art.png') }, { kind: 'video', path: join(dir, 'clip.mp4') }],
    creditsText: credits ? 'music: withinthevacuum' : '', out, fetchImpl: async () => new Response(musicBytes) });
  assert.equal(result.voiceSeconds, 10);
  assert.ok(result.bytes > 10_000);
  const probe = spawnSync(ffmpeg, ['-i', out, '-f', 'null', '-'], { encoding: 'utf8' });
  assert.match(probe.stderr, /Video: h264.*1280x720/);
  assert.match(probe.stderr, /Audio: aac/);
  assert.match(probe.stderr, /Duration: 00:00:30\.0/);
});

test('the studio paints Runway scenes from the Canopy art, renders the cut and flags edits since the render', async t => {
  const { createAdStudio, STARTER_AD } = await import('../discord-bot/ad-studio.js');
  const { fetchImpl, dir } = await studio(t);
  const painted = [];
  const rendered = [];
  const s = createAdStudio({ dir, elevenLabsApiKey: 'el-test', runwayApiKey: 'rw-test', fetchImpl,
    generateArt: async options => { painted.push(options); return { bytes: Buffer.from('png'), type: 'image/png', creditsSpent: 8 }; },
    render: async options => { rendered.push(options); await require('node:fs/promises').writeFile(options.out, 'mp4');
      return { bytes: 3, voiceSeconds: 41.2 }; },
    burnCredits: async () => true });
  let draft = await s.command({ action: 'new' });
  assert.deepEqual(draft.scenes.map(x => x.label), ['DecentCanopy art']);
  await assert.rejects(s.command({ action: 'render', id: draft.id }), /Narrate the script first/);
  draft = await s.command({ action: 'scene', id: draft.id, sceneNote: '' });
  assert.equal(draft.spend.runwayCredits, 8);
  assert.match(painted[0].promptText, /Entering the rainforest/);
  assert.deepEqual(painted[0].referenceImages, [{ uri: `https://gateway.pinata.cloud/ipfs/${STARTER_AD.scenes[0].uri.slice(7)}`, tag: 'canopy' }]);
  const runway = draft.scenes[1];
  assert.match(runway.url, /^\/api\/ad-studio\/media\/[0-9a-f]{12}-[0-9a-f]{8}\.png$/);
  assert.equal((await s.media(runway.file)).type, 'image/png');
  await assert.rejects(s.command({ action: 'save', id: draft.id, draft: { scenes: [{ file: '000000000000-00000000.png', kind: 'image' }] } }),
    /Unknown studio scene/);
  draft = await s.command({ action: 'voice', id: draft.id, voiceId: 'clonedvoice01' });
  draft = await s.command({ action: 'render', id: draft.id });
  assert.equal(rendered[0].creditsText, 'narration: TheJollyLaMa  •  music: withinthevacuum');
  assert.deepEqual(rendered[0].scenes.map(x => x.cid || x.path.endsWith(runway.file)),
    ['bafkreidnftk6k43uhi6cjlmjukgpqdswpuqpoj633g6ax4d6cmukp57lxq', true]);
  assert.equal(rendered[0].musicCid, STARTER_AD.music.cid);
  assert.equal(draft.render.stale, false);
  assert.equal((await s.media(draft.render.file)).type, 'video/mp4');
  draft = await s.command({ action: 'save', id: draft.id, draft: { scenes: [draft.scenes[1], draft.scenes[0]] } });
  assert.equal(draft.render.stale, true);
  draft = await s.command({ action: 'save', id: draft.id, draft: { scenes: [draft.scenes[1]] } });
  assert.equal(await s.media(runway.file), null, 'a removed Runway still is deleted from disk');
});
