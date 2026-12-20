const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { Wallet } = require('../discord-bot/node_modules/ethers');

const ORIGIN = 'https://example.org';
const owner = Wallet.createRandom();
const stranger = Wallet.createRandom();
const json = body => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

const MP3 = Buffer.from('ID3fake-mp3');

async function studio(t, { voice = { voice_id: 'clonedvoice01', name: 'Jolly', category: 'cloned' }, quota = 10_000, openai = null, ...options } = {}) {
  const { createAdStudio } = await import('../discord-bot/ad-studio.js');
  const dir = await mkdtemp(join(tmpdir(), 'ad-studio-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).includes('openai.com')) {
      const body = JSON.parse(init.body);
      const input = JSON.parse(body.input);
      const out = openai ? openai(input, body) : body.text.format.name === 'dvert_lines'
        ? { lines: input.beats.map((b, i) => (i === 1 ? 'Slower now... [pause 1] look.' : b.line)) }
        : { title: 'Step Into the Canopy', beats: [
          { label: 'Birds', seconds: 5, music: 'birds', line: '', visual: 'mist' },
          { label: 'Hello', seconds: 10, music: 'bed', line: `Hear ${input.song}.`, visual: 'canopy' },
          { label: 'Go', seconds: 8, music: 'finale', line: 'Join us.', visual: 'forest' }] };
      return json({ usage: { total_tokens: 321 }, output: [{ content: [{ type: 'output_text', text: JSON.stringify(out) }] }] });
    }
    if (String(url).endsWith('/voices')) return json({ voices: [voice, { voice_id: 'premadevoice1', name: 'Stock', category: 'premade' }] });
    if (String(url).includes('/voices/')) return json(voice);
    if (String(url).endsWith('/user/subscription')) return json({ character_limit: quota, character_count: 0 });
    if (String(url).includes('/text-to-speech/')) return new Response(MP3, { headers: { 'content-type': 'audio/mpeg' } });
    throw new Error(`unexpected ${url}`);
  };
  const make = (extra = {}) => createAdStudio({ dir, openaiApiKey: 'sk-test', elevenLabsApiKey: 'el-test', fetchImpl,
    measure: async () => 4.2, ...options, ...extra });
  const s = make();
  await s.ready;
  return { s, make, calls, dir, createAdStudio, fetchImpl };
}

test('the Canopy example is a storyboard DBusker can redraft whole or redirect line by line', async t => {
  const { s, calls } = await studio(t);
  const blank = await s.command({ action: 'new', template: 'blank' });
  assert.equal(blank.music, null);
  let draft = await s.command({ action: 'new', template: 'canopy' });
  assert.equal(draft.music.by, 'withinthevacuum');
  assert.equal(draft.collaborators[1].files[0].uri, `ipfs://${draft.music.cid}`);
  assert.equal(draft.collaborators[1].files[1].role, 'Mandala artwork');
  assert.deepEqual(draft.beats.map(b => b.music), ['birds', 'bed', 'bed', 'bed', 'bed', 'bed', 'bed', 'bed', 'finale', 'outro']);
  assert.equal(draft.beats.reduce((total, beat) => total + beat.seconds, 0), 102);
  const screen = draft.scenes.filter(scene => scene.kind === 'video');
  assert.deepEqual(screen.map(scene => [draft.beats.findIndex(b => b.id === scene.beat), scene.from]),
    [[2, 0], [3, 11], [4, 24], [5, 37], [6, 47], [7, 53]], 'each screen beat starts at its chapter and skips the publishing spinner');
  assert.ok(screen.every((scene, i) => scene.from + draft.beats[i + 2].seconds <= 62.5), 'no beat runs past the 63.6 s recording');
  assert.match(draft.prompt, /never claim a live payout/);
  assert.ok(draft.beats.every(b => b.words <= b.budget), 'every starter line fits its beat at the starter pace');
  assert.equal(draft.scenes[0].beat, draft.beats[0].id);
  const ids = draft.beats.map(b => b.id);

  draft = await s.command({ action: 'script', id: draft.id, draft: { prompt: 'Invite listeners into Decent Canopy.' } });
  assert.deepEqual(draft.beats.map(b => b.id), ids.slice(0, 3), 'beats keep their ids by position');
  assert.equal(draft.beats[1].line, 'Hear Wonderful by withinthevacuum.');
  assert.equal(draft.title, 'Step Into the Canopy');
  assert.equal(draft.scenes[0].beat, ids[0], 'pictures stay on their beat');
  const sent = JSON.parse(JSON.parse(calls.at(-1).init.body).input);
  assert.equal(sent.prompt, 'Invite listeners into Decent Canopy.');
  assert.deepEqual(sent.beats[0].onScreen, ['DecentCanopy ENS banner']);

  draft = await s.command({ action: 'voice', id: draft.id, beatId: 'all', voiceId: 'clonedvoice01' });
  const kept = draft.beats[2].take.file;
  draft = await s.command({ action: 'script', id: draft.id, mode: 'lines', draft: { note: 'slower, react to the screen' } });
  assert.equal(draft.beats[1].line, 'Slower now... [pause 1] look.');
  assert.equal(draft.beats[1].take, null, 'a reworded line needs a fresh read');
  assert.equal(draft.beats[2].take.file, kept, 'unchanged lines keep their take');
  assert.equal(JSON.parse(JSON.parse(calls.at(-1).init.body).input).redirect, 'slower, react to the screen');
  assert.equal(draft.spend.scriptTokens, 642);
});

test('DBusker drafts a weekly prompt from the admin note and bounded public facts', async t => {
  const facts = {
    date: '2026-12-14',
    work: [{ repo: 'DecentBusking', title: 'Add beat-based DVert studio' }],
    campaigns: [{ title: 'Data Pinning', ends: 'Dec 20', asset: 'usdc', terms: 'Pin eligible tracks.' }],
    live: [{ performer: 'withinthevacuum', title: 'Wonderful live', when: 'Fri 8 PM' }],
  };
  const { s, calls } = await studio(t, {
    getWeeklyFacts: async () => facts,
    openai: (input, body) => {
      assert.equal(body.text.format.name, 'weekly_dvert_brief');
      assert.equal(input.adminNote, 'Focus on the new studio and invite listeners to pin.');
      assert.equal(input.evidence.mergedWork[0].title, facts.work[0].title);
      return { title: 'A Canopy in Motion', prompt: 'A one-minute invitation to explore the new studio and pin eligible tracks.',
        highlights: ['DVert beat studio', 'Data Pinning campaign'] };
    },
  });
  const blank = await s.command({ action: 'new', template: 'blank' });
  const draft = await s.command({ action: 'weekly-brief', id: blank.id,
    draft: { weeklyNote: 'Focus on the new studio and invite listeners to pin.' } });
  assert.equal(draft.title, 'A Canopy in Motion');
  assert.equal(draft.prompt, 'A one-minute invitation to explore the new studio and pin eligible tracks.');
  assert.equal(draft.weeklyFacts.week, facts.date);
  assert.deepEqual(draft.weeklyHighlights, ['DVert beat studio', 'Data Pinning campaign']);
  assert.equal(draft.spend.scriptTokens, 321);
  assert.match(JSON.parse(calls.find(call => call.url.includes('openai.com')).init.body).instructions, /never imitate a real person/);
});

test('weekly brief does not quietly fall back when its public activity source fails', async t => {
  const { s } = await studio(t, { getWeeklyFacts: async () => { throw new Error('GitHub unavailable'); } });
  const blank = await s.command({ action: 'new', template: 'blank' });
  await assert.rejects(s.command({ action: 'weekly-brief', id: blank.id }), /GitHub unavailable/);
});

test('each line is voiced alone with pace, pauses and neighbours, and an own recording can replace it', async t => {
  const { s, make, calls } = await studio(t);
  let draft = await s.command({ action: 'new', template: 'canopy' });
  const beat = draft.beats[1];
  const production = { ...draft.production, voice: { voiceId: 'clonedvoice01', speed: 0.85, stability: 0.8 } };
  draft = await s.command({ action: 'voice', id: draft.id, beatId: beat.id, draft: { production } });
  const request = JSON.parse(calls.find(c => c.url.includes('/text-to-speech/')).init.body);
  assert.equal(request.text, 'Listen... <break time="1s" /> Deep in the Decent Canopy, a new kind of forest is taking root.');
  assert.equal(request.voice_settings.speed, 0.85);
  assert.match(request.next_text, /^Ahh\.\.\. a newcomer/);
  assert.equal(request.previous_text, undefined);
  const take = draft.beats[1].take;
  assert.equal(take.seconds, 4.2);
  assert.equal(take.by, 'TheJollyLaMa');
  assert.equal(String((await s.media(take.file)).bytes), 'ID3fake-mp3');
  assert.equal(draft.spend.voiceCharacters, request.text.length);
  assert.equal((await make().inbox()).drafts[0].beats[1].take.file, take.file, 'takes survive a restart');

  const own = 'ipfs://bafybeiafj7ws74dbx5qvoci6tfyaxopzi5bgsqo6i2qwp3el3bpommsdim';
  const beats = draft.beats.map(b => (b.id === beat.id ? { ...b, take: { uri: own } } : b));
  draft = await s.command({ action: 'save', id: draft.id, draft: { beats } });
  assert.equal(draft.beats[1].take.uri, own);
  assert.equal(draft.beats[1].take.by, 'TheJollyLaMa');
  assert.equal(draft.beats[1].take.contributor.wallet, draft.collaborators[0].wallet);
  assert.equal(await s.media(take.file), null, 'the replaced voice clip is deleted');
  draft = await s.command({ action: 'save', id: draft.id, draft: { beats: draft.beats.map(b => ({ ...b, line: `${b.line} Edited.`, take: undefined })) } });
  assert.equal(draft.beats[1].take.uri, own, 'an own recording survives rewording');

  const premade = await studio(t, { voice: { voice_id: 'premadevoice1', name: 'Stock', category: 'premade' } });
  const other = await premade.s.command({ action: 'new', template: 'canopy' });
  await assert.rejects(premade.s.command({ action: 'voice', id: other.id, beatId: 'all', voiceId: 'premadevoice1' }), /own verified cloned voice/);
  const designed = await studio(t, { voice: { voice_id: 'designedvoice1', name: 'Narrator Owl', category: 'generated' } });
  assert.deepEqual((await designed.s.voices()).map(v => v.voiceId), ['designedvoice1'], 'Voice Design voices are listed; stock ones are not');
  const fourth = await designed.s.command({ action: 'new', template: 'canopy' });
  const voiced = await designed.s.command({ action: 'voice', id: fourth.id, beatId: 'all', voiceId: 'designedvoice1' });
  assert.ok(voiced.beats.some(b => b.take?.voiceId === 'designedvoice1'), 'a designed voice voices beats like a clone');
  const broke = await studio(t, { quota: 30 });
  const third = await broke.s.command({ action: 'new', template: 'canopy' });
  await assert.rejects(broke.s.command({ action: 'voice', id: third.id, beatId: 'all', voiceId: 'clonedvoice01' }), /Not enough ElevenLabs/);
  await assert.rejects(s.command({ action: 'save', id: draft.id, draft: { production: { ...production, voice: { ...production.voice, speed: 2 } } } }),
    /Invalid sound cues/);
  await assert.rejects(s.command({ action: 'save', id: draft.id, draft: { beats: draft.beats.map(b => ({ ...b, seconds: 30, take: undefined })) } }),
    /at most 120 s/);
});

test('people carry several files, music changes reset cues and old one-script drafts migrate onto beats', async t => {
  const { normalizeAdCredits } = await import('../js/ad-credits.mjs');
  const uri = 'ipfs://bafybeiafj7ws74dbx5qvoci6tfyaxopzi5bgsqo6i2qwp3el3bpommsdim';
  assert.deepEqual(normalizeAdCredits({ rolling: true, collaborators: [{ name: 'A', role: 'visuals',
    files: [{ uri, role: 'loop' }, { uri, role: 'still' }] }] }).collaborators[0].files.map(f => f.role), ['loop', 'still']);
  assert.equal(normalizeAdCredits({ rolling: true, collaborators: [{ name: 'A', role: 'x', files: [] }] }).collaborators[0].files, undefined);
  assert.throws(() => normalizeAdCredits({ rolling: true, collaborators: [{ name: 'A', role: 'x', files: [{ uri: 'https://x', role: '' }] }] }), /ipfs:\/\/CID/);
  const many = count => Array.from({ length: count }, (_, i) => ({ uri, role: `source ${i}` }));
  assert.equal(normalizeAdCredits({ rolling: true, collaborators: [{ name: 'A', role: 'x', files: many(40) }] }).collaborators[0].files.length, 40,
    'a remix credits dozens of takes, painted stills and art references to one person');
  assert.throws(() => normalizeAdCredits({ rolling: true, collaborators: [{ name: 'A', role: 'x', files: many(65) }] }), /Up to 64 files per collaborator/);
  assert.throws(() => normalizeAdCredits({ rolling: true, collaborators: ['A', 'B'].map(name => ({ name, role: 'x', files: many(50) })) }),
    /Up to 96 source files per ad/, 'the whole ad stays inside the signed submission limit');

  const { s, dir, make } = await studio(t);
  let draft = await s.command({ action: 'new', template: 'canopy' });
  draft = await s.command({ action: 'save', id: draft.id, draft: { production: { ...draft.production, birdEnd: 6, finaleStart: 90 } } });
  draft = await s.command({ action: 'save', id: draft.id, draft: { music: { name: 'Next', artist: 'Someone', by: 'Someone', cid: uri } } });
  assert.equal(draft.music.tokenId, undefined);
  assert.deepEqual([draft.production.birdEnd, draft.production.finaleStart], [null, null]);

  const fs = require('node:fs/promises');
  await fs.writeFile(join(dir, 'state.json'), JSON.stringify({ schemaVersion: 1, drafts: { aaaaaaaaaaaa: {
    id: 'aaaaaaaaaaaa', title: 'Old', brief: 'Old brief', script: 'Old words.', updatedAt: '2026-01-01T00:00:00.000Z',
    voice: { voiceId: 'clonedvoice01', name: 'Jolly', file: 'aaaaaaaaaaaa-00000000.mp3', characters: 10 },
    collaborators: [{ name: 'J', role: 'voice', wallet: '', ens: '', fileUri: uri }], rollingCredits: false,
    production: { durationSeconds: 30, introSeconds: 4, outroSeconds: 8, birdStart: 0, birdEnd: null, finaleStart: null,
      narrationStyle: 'calm', visualDirection: '', visualSeedUri: '' }, scenes: [], spend: { scriptTokens: 0, voiceCharacters: 0, runwayCredits: 0 } } } }));
  const old = (await make().inbox()).drafts.find(d => d.id === 'aaaaaaaaaaaa');
  assert.deepEqual(old.beats.map(b => [b.seconds, b.music]), [[4, 'birds'], [18, 'bed'], [8, 'finale']]);
  assert.equal(old.beats[1].line, 'Old words.');
  assert.equal(old.beats[1].take.file, 'aaaaaaaaaaaa-00000000.mp3');
  assert.equal(old.prompt, 'Old brief');
  assert.deepEqual(old.collaborators[0].files, [{ uri, role: 'voice' }]);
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
  const grant = { speaker: 'Test speaker', grantor: 'Fixture rights holder', kind: 'written', scope: 'ad',
    date: '2025-11-01', document: 'https://example.org/permission' };
  const adCredits = normalizeAdCredits({ collaborators: STARTER_AD.collaborators, rolling: true, voiceGrants: [grant] });
  const adLinks = STARTER_AD.adLinks;
  const payload = { address: owner.address, origin: ORIGIN, issuedAt: new Date().toISOString(), title: 'Canopy in the wild',
    artist: 'Jolly & withinthevacuum', ipfsCid: STARTER_AD.music.cid, mediaType: 'video/mp4', filename: 'canopy.mp4',
    recipient: owner.address, isDevertAd: true, adCredits, adLinks };
  assert.equal(buildSubmissionAuthorizationMessage(payload), serverMessage(payload));
  const signature = await owner.signMessage(buildSubmissionAuthorizationMessage(payload));
  const send = body => fetch(`http://127.0.0.1:${server.address().port}/api/media/submit`, {
    method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const tampered = await send({ ...payload, signature, adCredits: { ...adCredits, rolling: false } });
  assert.notEqual(tampered.status, 200);
  assert.notEqual((await send({ ...payload, signature, adCredits: { ...adCredits,
    voiceGrants: [{ ...grant, scope: 'series' }] } })).status, 200, 'the signed permission cannot be broadened');
  assert.equal(store.getMintRequests().length, 0);
  assert.notEqual((await send({ ...payload, signature, adLinks: [{ url: 'https://example.org/wrong', label: 'Changed' }] })).status, 200);
  assert.equal((await send({ ...payload, signature })).status, 200);
  const record = store.getMintRequests()[0];
  assert.deepEqual(record.adCredits, adCredits);
  assert.deepEqual(record.adLinks, adLinks);
  // A collaborator's site added before the owner mints replaces the queued buttons; after minting they are fixed.
  const withSite = [...adLinks, { url: 'https://withinthevacuum.example/', label: 'withinthevacuum' }];
  store.submitMediaTrack({ ...payload, adLinks: withSite });
  assert.deepEqual(record.adLinks.map(link => link.url), withSite.map(link => link.url));
  store.submitMediaTrack({ ...payload, adLinks });
  record.mintStatus = 'minted';
  assert.throws(() => store.submitMediaTrack({ ...payload, adLinks: [] }), /already minted; its playback buttons/);
  record.mintStatus = 'requested';
  // Sale figures are signed with the submission and shares may only go to credited collaborator wallets.
  const people = adCredits.collaborators.filter(person => person.wallet);
  const adSale = { supply: 8888, pool: 4444, priceUsdc: '10', shares: people.map(person => ({ name: person.name, wallet: person.wallet, bps: 10000 / people.length })) };
  const salePayload = { ...payload, issuedAt: new Date(Date.now() + 1000).toISOString(), ipfsCid: 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi', adSale };
  assert.equal(buildSubmissionAuthorizationMessage(salePayload), serverMessage(salePayload));
  const saleSignature = await owner.signMessage(buildSubmissionAuthorizationMessage(salePayload));
  assert.notEqual((await send({ ...salePayload, signature: saleSignature, adSale: { ...adSale, priceUsdc: '1' } })).status, 200, 'changed figures break the signature');
  const stranger = { ...salePayload, adSale: { ...adSale, shares: [{ name: 'Stranger', wallet: `0x${'9'.repeat(40)}`, bps: 10000 }] } };
  const refused = await send({ ...stranger, signature: await owner.signMessage(buildSubmissionAuthorizationMessage(stranger)) });
  assert.match((await refused.json()).error, /credited collaborator wallet/);
  assert.equal((await send({ ...salePayload, signature: saleSignature })).status, 200);
  const saleRecord = store.getMintRequests().find(track => track.adSale);
  assert.deepEqual(saleRecord.adSale, adSale);
  assert.throws(() => store.submitMediaTrack({ ...payload, adCredits: { ...adCredits, rolling: false } }), /different collaborator credits/);
  const worker = fs.readFileSync(join(__dirname, '../discord-bot/index.js'), 'utf8');
  const start = worker.indexOf('      const mintRequests = (await getVerifiedMintRequests())');
  const mapping = worker.slice(start, worker.indexOf('      return mintRequests.concat(', start));
  const queue = await vm.runInNewContext(`(async () => { ${mapping} return mintRequests; })()`, {
    getVerifiedMintRequests: async () => [record], mediaTypeFor: () => 'video/mp4' });
  assert.deepEqual(JSON.parse(JSON.stringify(queue[0].adCredits)), adCredits);
  assert.deepEqual(buildTrackMetadata(queue[0], owner.address).adCredits, adCredits);
  assert.deepEqual(buildTrackMetadata(queue[0], owner.address).adLinks, adLinks);
  const saleQueue = await vm.runInNewContext(`(async () => { ${mapping} return mintRequests; })()`, {
    getVerifiedMintRequests: async () => [saleRecord], mediaTypeFor: () => 'video/mp4' });
  assert.deepEqual(JSON.parse(JSON.stringify(saleQueue[0].adSale)), adSale, 'the owner mint queue receives the figures');
  const admin = fs.readFileSync(join(__dirname, '../js/admin.js'), 'utf8');
  const metadataStart = admin.indexOf('    const metadata = {');
  const metadataCode = admin.slice(metadataStart, admin.indexOf('    const metadataFile', metadataStart));
  const browserMetadata = vm.runInNewContext(`${metadataCode}\nmetadata`, { track: queue[0], image: null, _adminAddress: owner.address,
    extra: { adSale: { split: '0xSplit' } } });
  assert.equal(browserMetadata.adSale.split, '0xSplit', 'a pooled mint records its sale and collaboration wallet in the metadata');
  assert.deepEqual(JSON.parse(JSON.stringify(browserMetadata.adCredits)), adCredits);
  assert.deepEqual(JSON.parse(JSON.stringify(browserMetadata.adLinks)), adLinks);
  assert.deepEqual(JSON.parse(JSON.stringify(browserMetadata.creatorSplits)), [{ wallet: owner.address, shareBps: 10000 }],
    'crediting collaborators preserves the existing sole-recipient payment default');
});

test('ad website destinations are validated, persisted and matched to the exact playing token', async t => {
  const { normalizeAdLinks } = await import('../js/ad-links.mjs');
  const { playingAdNft } = await import('../js/ad-playback-links.mjs');
  const { s, make } = await studio(t);
  const link = { url: 'https://example.org/project', label: 'Project', icon: 'https://example.org/icon.svg' };
  for (const invalid of [
    [{ url: 'javascript:alert(1)' }], [{ url: 'https://name:password@example.org' }],
    [{ url: 'http://example.org' }], [{ url: 123 }], [{ ...link, icon: 'data:text/html,hi' }],
    [link, link], [{ ...link, label: '<b>Project</b>' }],
  ]) assert.throws(() => normalizeAdLinks(invalid));
  const draft = await s.command({ action: 'new' });
  await s.command({ action: 'save', id: draft.id, draft: { adLinks: [link] } });
  assert.deepEqual((await make().inbox()).drafts.find(d => d.id === draft.id).adLinks, [link]);
  const nft = { nftId: 'ad', isDevertAd: true, videoUrl: 'ipfs://sample-cid', adLinks: [link] };
  assert.equal(playingAdNft({ isDevert: true, ipfsCid: 'sample-cid' }, [nft]), nft);
  assert.equal(playingAdNft({ videoUrl: 'https://gateway.example/ipfs/sample-cid?x=1', isDevert: true }, [nft]), nft);
  assert.equal(playingAdNft({ isDevert: true, ipfsCid: 'different-cid' }, [nft]), null);
  assert.throws(() => playingAdNft({ isDevert: true, ipfsCid: 'sample-cid' }, [nft, { ...nft, nftId: 'other' }]), /more than one/);
  assert.equal(playingAdNft({ nftId: 'ad', isDevert: true }, [nft, { ...nft, nftId: 'other' }]), nft);
  assert.equal(playingAdNft(null, [nft]), null);
});

test('only an owner session can send a mic reading, re-voice one beat and lock a voice for the rest', { timeout: 20000 }, async t => {
  const { createWorkerRequestHandler } = await import('../discord-bot/ipfs-worker.js');
  const { buildAdStudioAdminMessage } = await import('../discord-bot/ad-studio.js');
  const { s: initial, make, fetchImpl, calls, dir } = await studio(t);
  await initial.ready;
  const recorded = Buffer.from('OggSprivate-mic-sample');
  const lockedId = 'recordedvoice01';
  let verified = false, locks = 0, conversions = 0;
  const s = make({ fetchImpl: async (url, init) => {
    if (url.endsWith('/voices/add')) {
      locks++;
      assert.deepEqual(Buffer.from(await init.body.get('files').arrayBuffer()), recorded);
      return json({ voice_id: lockedId, requires_verification: true });
    }
    if (url.endsWith(`/voices/${lockedId}`)) return json({ voice_id: lockedId, name: 'Locked voice', category: 'cloned',
      voice_verification: { requires_verification: true, is_verified: verified } });
    if (url.includes('/voice-changer/')) {
      conversions++;
      assert.deepEqual(Buffer.from(await init.body.get('audio').arrayBuffer()), recorded);
      return new Response(MP3, { headers: { 'character-cost': '25' } });
    }
    return fetchImpl(url, init);
  } });
  const server = http.createServer(createWorkerRequestHandler({ ownerWallet: owner.address, allowedOrigins: [ORIGIN], adStudio: s }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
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
  const opened = await (await send({ action: 'new', template: 'canopy', ...await signed(owner) })).json();
  assert.equal(opened.draft.music.name, 'Wonderful');
  const again = await (await send({ action: 'inbox', session: opened.session })).json();
  assert.equal(again.inbox.drafts.length, 1);
  const { id, beats } = opened.draft;
  await s.command({ action: 'save', id, draft: { production: { ...opened.draft.production,
    voice: { ...opened.draft.production.voice, voiceId: 'clonedvoice01' } } } });
  const requestId = 'a0b0c0d0-0101-4101-8101-010101010101';
  const mic = (action, session = opened.session, body = recorded) => fetch(`${url}/reading/${id}/${beats[1].id}/${action}/${requestId}`, {
    method: 'POST', headers: { origin: ORIGIN, authorization: `Bearer ${session}`, 'content-type': 'audio/ogg' }, body });
  assert.equal((await mic('revoice-reading', 'invalid')).status, 401);
  assert.notEqual((await mic('lock-reading', opened.session, Buffer.from('not audio'))).status, 200);
  assert.equal(locks + conversions, 0);
  const voiced = await (await mic('revoice-reading')).json();
  assert.equal(voiced.draft.beats[1].take.fromReading, true);
  assert.equal(voiced.draft.beats[1].take.contributor.name, 'TheJollyLaMa');
  assert.equal(voiced.draft.spend.voiceCharacters, 25);
  assert.equal(voiced.draft.beats.filter(b => b.take).length, 1);
  assert.equal((await mic('revoice-reading')).status, 200);
  const locked = await (await mic('lock-reading')).json();
  assert.equal(locked.draft.readingVoice.verificationPending, true);
  assert.equal(locked.draft.production.voice.voiceId, lockedId);
  assert.equal((await mic('lock-reading')).status, 200);
  assert.deepEqual([locks, conversions], [1, 1], 'retry does not buy a second take or create another clone');
  await assert.rejects(s.command({ action: 'voice', id, beatId: 'all' }), /verification is pending/);
  verified = true;
  const done = await s.command({ action: 'voice', id, beatId: 'all' });
  assert.equal(done.beats[1].take.file, voiced.draft.beats[1].take.file);
  assert.ok(calls.filter(c => c.url.includes('/text-to-speech/')).every(c => c.url.includes(lockedId)));
  assert.ok(done.beats.filter(b => b.line && b.id !== beats[1].id).every(b => b.take.voiceId === lockedId));
  const fs = require('node:fs/promises');
  for (const name of await fs.readdir(dir)) assert.equal((await fs.readFile(join(dir, name))).includes(recorded), false);
  assert.equal((await make().inbox()).drafts[0].production.voice.voiceId, lockedId);
});

test('the timeline stretches beats to their takes, continues recordings and places posters to melt', async () => {
  const { planTimeline, buildAdRenderArgs } = await import('../discord-bot/ad-render.js');
  const beats = [{ id: 'a', seconds: 4, music: 'birds' }, { id: 'b', seconds: 6, music: 'bed' },
    { id: 'c', seconds: 5, music: 'bed' }, { id: 'd', seconds: 12, music: 'finale' }, { id: 'e', seconds: 4, music: 'outro' }];
  const scenes = [{ key: 'art', kind: 'image', beat: 'a' }, { key: 'rec', kind: 'video', beat: 'b', from: 2 },
    { key: 'rec', kind: 'video', beat: 'c' }, { key: 'p1', kind: 'image', role: 'poster', beat: 'd' },
    { key: 'p2', kind: 'image', role: 'poster', beat: 'd' }];
  const plan = planTimeline({ beats, scenes, takeSeconds: { b: 7 }, posterSeconds: 5 });
  assert.deepEqual(plan.beats.map(b => [b.start, b.seconds]), [[0, 4], [4, 8.2], [12.2, 5], [17.2, 12], [29.2, 4]]);
  assert.equal(plan.D, 33.2);
  assert.deepEqual(plan.clips.map(c => [c.scene.key, c.seconds, c.from ?? null, c.pace ?? null]),
    [['art', 4, null, null], ['rec', 8.2, 2, 1.367], ['rec', 21, 8, null]],
    'a recording slows over a stretched beat, so the next line starts on its own step instead of a step behind');
  assert.deepEqual(plan.posters.map(p => p.start), [17.7, 22.7]);
  assert.deepEqual(plan.voices, [{ beat: 'b', at: 4.6, seconds: 7 }]);
  assert.throws(() => planTimeline({ beats, scenes: [] }), /first beat a scene/);
  const jump = planTimeline({ beats, scenes: [...scenes.slice(0, 2), { ...scenes[2], from: 30 }] });
  assert.deepEqual(jump.clips.map(c => c.from ?? null), [null, 2, 30], 'a set start time skips ahead instead of playing on');

  const graph = args => args[args.indexOf('-filter_complex') + 1];
  const scenePaths = { art: '/a.png', rec: '/r.mp4', p1: '/p1.png', p2: '/p2.png' };
  const production = { birdStart: 2, birdEnd: 6.5, finaleStart: 95 };
  const args = buildAdRenderArgs({ plan, production, musicPath: '/m', voicePaths: { b: '/v.mp3' }, scenePaths, out: '/o.mp4', stemOut: '/s.m4a' });
  assert.match(graph(args), /xfade=transition=fade:duration=1:offset=4\[x1\].*offset=12\.2\[x2\]/);
  assert.match(graph(args), /atrim=start_sample=88200:end_sample=286650.*afade=t=out:ns=44100:curve=qsin.*concat=n=2:v=0:a=1,aloop=loop=-1:size=154350/,
    'the bird loop crossfades its tail into its head, so it repeats without a skip');
  assert.match(graph(args), /\[m2\]atrim=start=81\.8:end=110.*adelay=4000.*volume='if\(lt\(t,4\),0,if\(lt\(t,8\),0\+0\.3/,
    'the song comes in quietly under the narration from the first bed beat');
  const climax = planTimeline({ beats, scenes, takeSeconds: { b: 7, d: 5 } });
  assert.deepEqual(climax.beats.map(b => b.seconds), [4, 8.2, 5, 16, 4], 'a voiced finale keeps 10 s for the song after its line');
  const credits = [{ role: 'music', name: 'Vac', rolePath: '/r0.txt', namePath: '/n0.txt' }, { role: '', name: 'Thanks', namePath: '/n1.txt' }];
  const climaxGraph = graph(buildAdRenderArgs({ plan: climax, production: { ...production, creditStyle: 'untamed' }, musicPath: '/m',
    voicePaths: { b: '/v.mp3', d: '/d.mp3' }, scenePaths, out: '/o.mp4', credits }));
  assert.match(climaxGraph, /\[m2\]atrim=start=75\.8:.*if\(lt\(t,23\.2\),0\.3,if\(lt\(t,24\.7\),0\.3\+0\.65/,
    'the finale cue lands 0.4 s after the last spoken line, then the song rises');
  assert.match(climaxGraph, /format=gray,drawtext=fontfile='[^']+HennyPenny[^']*':textfile='\/r0\.txt'[^;]*enable='between\(t,17\.2,22\.2\)'[^;]*textfile='\/n0\.txt'[^;]*textfile='\/n1\.txt'[^;]*enable='between\(t,26\.45,31\.45\)'/,
    'each credit is its own card from the finale on, so the opening title stays clear and no line is cut off');
  assert.match(climaxGraph, /crop=1280:216:0:432,[^;]*\[cfill\].*\[cfill\]\[cm1\]alphamerge/, 'the letters are cut from the scene behind them');
  assert.doesNotMatch(climaxGraph, /w-mod/, 'no wrapping ticker');
  const silent = buildAdRenderArgs({ plan, production, musicPath: null, voicePaths: { b: '/v.mp3' }, scenePaths, out: '/o.mp4' });
  assert.deepEqual(silent.slice(5, 11), ['-f', 'lavfi', '-t', String(Number((plan.D + 6.5 + 95 + 10).toFixed(3))), '-i', 'anullsrc=r=44100:cl=stereo'],
    'with no song a silent bed long enough for the loop and finale stands in for it');
  assert.ok(!silent.includes('/m') && silent.includes('/v.mp3'));
  assert.match(graph(silent), /sidechaincompress/, 'the voice still mixes and ducks the (silent) bed');
  assert.doesNotMatch(climaxGraph, /black@0\.5/);
  assert.match(graph(args), /sidechaincompress/);
  assert.match(graph(args), /colorchannelmixer=aa=0\.16,fade=t=in:st=22\.7/);
  assert.doesNotMatch(graph(args), /drawtext/);
  assert.deepEqual(args.slice(-7), ['-map', '[stem]', '-c:a', 'aac', '-b:a', '128k', '/s.m4a']);
  assert.ok(args.includes('-ss') && args[args.indexOf('-ss') + 1] === '2', 'the recording starts at its chosen point');
  assert.deepEqual(args.slice(args.indexOf('-ss') - 2, args.indexOf('-ss')), ['-threads', '2'], 'video decoding stays within the 1-CPU memory budget');
  assert.equal(args[args.indexOf('-filter_complex_threads') + 1], '2');
  const windowed = buildAdRenderArgs({ plan, production, musicPath: '/m', voicePaths: { b: '/v.mp3' }, scenePaths, out: '/o.mp4',
    window: { start: 11.2, seconds: 7 }, credits, size: { width: 640, height: 360 } });
  assert.match(graph(windowed), /drawtext=fontfile='[^']+WorkSans\.ttf':textfile='\/r0\.txt'/);
  assert.doesNotMatch(graph(windowed), /alphamerge/, 'Readable draws plain white cards');
  assert.deepEqual(windowed.slice(windowed.lastIndexOf('-ss'), windowed.lastIndexOf('-ss') + 4), ['-ss', '11.2', '-t', '7']);
  assert.ok(windowed.includes('ultrafast'));
  const { creditCards, planCredits } = await import('../discord-bot/ad-render.js');
  assert.deepEqual(creditCards('narration: Jolly (jolly.eth)  •  Made by the forest and everyone who walked through it this week'),
    [{ role: 'narration', name: 'Jolly (jolly.eth)' }, { role: '', name: 'Made by the forest and everyone who' }, { role: '', name: 'walked through it this week' }]);
  const three = [{ name: 'a' }, { name: 'b' }, { name: 'c' }];
  assert.deepEqual(planCredits({ cards: three, from: 10, to: 40, blocked: [[14, 30]] }).map(c => [c.name, c.start, c.seconds]),
    [['a', 10, 3.801], ['b', 30, 3.801], ['c', 33.801, 3.801]], 'cards wait out a screen recording');
  assert.deepEqual(planCredits({ cards: three, from: 10, to: 40, blocked: [[10, 39]] }).map(c => [c.start, c.seconds]),
    [[10, 5], [20, 5], [30, 5]], 'with no readable gap they run over the recording rather than being cut off');
  assert.deepEqual(planCredits({ cards: three, from: 36, to: 40 }).map(c => [c.start, c.seconds]), [[34, 2], [36, 2], [38, 2]],
    'a short finale starts them early enough to finish');
  const spans = [{ start: 10, end: 20, by: 'Jolly' }, { start: 20, end: 32, by: 'Vac' }, { start: 32, end: 40, by: 'Runway' }];
  const aligned = planCredits({ from: 10, to: 40, spans,
    cards: [{ role: 'visuals', name: 'Runway' }, { role: 'music & artwork', name: 'Vac (vac.eth)' }, { name: 'ElevenLabs' }, { name: 'Jolly' }] });
  assert.deepEqual(aligned.map(c => [c.name, c.start, c.seconds]),
    [['Jolly', 10, 5], ['Vac (vac.eth)', 20, 5], ['Runway', 32, 4], ['ElevenLabs', 36, 4]],
    "each person's card shows over their own work; the AI marks keep off it, so they never read as its maker");
  const tight = planCredits({ from: 10, to: 30, cards: [{ name: 'Runway' }, { name: 'Vac' }],
    spans: [{ start: 10, end: 20, by: 'Jolly' }, { start: 20, end: 30, by: 'Vac', art: true }] });
  assert.deepEqual(tight.map(c => [c.name, c.start]), [['Runway', 10], ['Vac', 20]],
    "with no neutral moment an AI mark goes over a recording rather than over someone's picture");
  const framed = planTimeline({ beats, scenes: scenes.map(s => s.key === 'rec' ? { ...s, protectedDemo: true } : s) });
  const framedArgs = buildAdRenderArgs({ plan: framed, production, musicPath: '/m', scenePaths, framePath: '/forest.webp', out: '/o.mp4' });
  const frameInputs = framedArgs.flatMap((arg, i) => arg === '-i' && framedArgs[i + 1] === '/forest.webp' ? [framedArgs.slice(i - 6, i)] : []);
  assert.deepEqual(frameInputs.map(input => input.slice(-2)), [['-t', '7.2'], ['-t', '21.2']],
    'each tutorial clip gets its own time-limited frame, so later clips do not queue full-size frames in memory');
  assert.doesNotMatch(graph(framedArgs), /\[forest\d+\][^;]*split/, 'each forest frame is used once, never split and queued');
  assert.match(graph(framedArgs), /crop=iw:ih\*0\.935:0:ih\*0\.065.*format=yuv420p,split=3.*alphamerge/,
    'the caption band is cropped, colour is pinned before the mask split, and the edges feather');
});

test('remixing keeps original windows, retries only the bed, and restores takes without trusting editable credits', async t => {
  const { zipSync } = require('node:module').createRequire(join(__dirname, '../discord-bot/ad-remix.js'))('fflate');
  const { DMTV } = await import('../discord-bot/ad-remix.js');
  const { STARTER_AD } = await import('../discord-bot/ad-studio.js');
  const { adCreditText, usedVoiceGrants } = await import('../js/ad-credits.mjs');
  const { make, fetchImpl, calls } = await studio(t);
  let transcripts = 0, stems = 0, matches = 0;
  const renders = [];
  const s = make({
    fetchIpfs: async () => 'fixture-source', probe: async () => ({ seconds: 27, hasAudio: true, hasVideo: true }),
    coverFrame: async (_, path) => writeFile(path, 'start'), lastFrame: async (_, path) => writeFile(path, 'end'),
    extractAudio: async (_, path) => writeFile(path, MP3), measure: async () => 27, burnCredits: async () => true,
    render: async job => {
      renders.push(job);
      return { bytes: 1, seconds: 93, plan: { D: 93, beats: [] }, takeSeconds: {} };
    },
    fetchImpl: async (url, init) => {
      if (url.endsWith('/speech-to-text')) {
        transcripts++;
        assert.equal(init.body.get('diarize'), 'true');
        assert.equal(init.body.get('timestamps_granularity'), 'word');
        assert.equal(init.body.get('tag_audio_events'), 'false');
        return json({ words: [
          { type: 'word', text: 'You have been programmed.', speaker_id: 'speaker_0', start: 0.2, end: 3 },
          { type: 'spacing', text: ' ' }, { type: 'audio_event', text: '(music)' },
          { type: 'word', text: 'Fixture reading.', speaker_id: 'speaker_1', start: 4, end: 26.2 },
        ] });
      }
      if (url.includes('/music/stem-separation')) {
        assert.equal(init.body.get('stem_variation_id'), 'two_stems_v1');
        return new Response(zipSync(++stems === 1 ? { 'full mix.mp3': MP3 } : { 'Source (Vocals).mp3': MP3, 'no_vocals.mp3': MP3 }));
      }
      if (url.endsWith('/voices/add')) {
        matches++;
        return json({ voice_id: 'clonedvoice01', requires_verification: false });
      }
      return fetchImpl(url, init);
    },
  });
  const original = await s.command({ action: 'new' });
  await assert.rejects(s.command({ action: 'remix', remix: { cid: DMTV, endingDraft: original.id } }), /No example lines/);
  assert.equal(transcripts, 0);
  const by = STARTER_AD.collaborators[0].name;
  const saved = await s.command({ action: 'save', id: original.id, draft: { title: 'DMTv',
    collaborators: STARTER_AD.collaborators, production: { ...original.production, narratorBy: by },
    beats: original.beats.map((b, i) => i === 0 ? { ...b, line: 'Do not read this direction' } : {
      ...b, label: ['The Reply', 'Come Home', 'Finale'][i - 1], line: `Saved ending ${i}.`, seconds: [24, 24, 18][i - 1],
      take: { uri: `ipfs://${STARTER_AD.music.cid}`, by },
    }) } });
  const command = { action: 'remix', requestId: 'same-prepare', remix: { cid: DMTV, endingDraft: saved.id } };
  let remix = await s.command(command);
  const { id } = remix;
  assert.deepEqual([remix.production.narrationStyle, remix.production.creditStyle, remix.production.voice.speed],
    ['warm', 'cosmic', 0.85], 'DMTv starts warm and unhurried with cosmic credits');
  assert.equal((await s.command(command)).id, id);
  assert.deepEqual(remix.beats.slice(0, 2).map(b => [b.line, b.take.from, b.seconds, b.take.by]), [
    ['You have been programmed.', 0, 3.5, by], ['Fixture reading.', 3.5, 23.5, 'Terence McKenna']]);
  assert.deepEqual(remix.beats.slice(-3).map(b => b.line), saved.beats.slice(1).map(b => b.line));
  assert.ok(remix.beats.slice(-3).every(b => b.keep && b.take.uri === `ipfs://${STARTER_AD.music.cid}`));
  assert.match(remix.remix.stemError, /Never loop/);
  await assert.rejects(s.command({ action: 'render', id }), /Retry background/);
  remix = await s.command({ action: 'retry-stems', id });
  assert.deepEqual([transcripts, stems, remix.remix.bedSeconds, remix.remix.whole, remix.music], [1, 2, 27, true, null]);
  await s.command({ action: 'render', id });
  assert.equal(renders[0].beats[1].take.from, 3.5);
  assert.equal(renders[0].atmosphere.seconds, 27);
  assert.ok(renders[0].scenes.slice(0, 2).every(s => s.hold && s.cid === DMTV));
  const change = (index, overrides) => s.command({ action: 'save', id, draft: {
    beats: remix.beats.map(({ id, seconds, music, line, label, visual }, i) =>
      ({ id, seconds, music, line, label, visual, ...(i === index ? overrides : {}) })),
  } });
  remix = await change(1, { line: 'Corrected transcript.', seconds: 9, original: { from: 0, file: 'other' } });
  assert.deepEqual([remix.beats[1].take.from, remix.beats[1].take.seconds], [3.5, 23.5]);
  remix = await change(2, { keep: false });
  assert.equal(remix.beats[2].take, null);
  remix = await change(2, { keep: true });
  assert.equal(remix.beats[2].take.uri, saved.beats[1].take.uri);
  const match = { id, action: 'match-speaker', beatId: remix.beats[1].id };
  await assert.rejects(s.command(match), /Record permission/);
  const me = STARTER_AD.collaborators[0];
  const permission = { confirmed: true, kind: 'self', grantor: 'Terence McKenna', date: '2025-12-01', scope: 'ad', document: '' };
  await assert.rejects(s.command({ ...match, permission, draft: { collaborators: remix.collaborators.map(p =>
    p.name === permission.grantor ? { ...p, wallet: me.wallet } : p), production: { ...remix.production, narratorBy: permission.grantor } } }),
  /Only a speaker credited/);
  assert.equal(matches, 0);
  const other = await s.command({ action: 'remix', remix: { cid: STARTER_AD.music.cid } });
  const grant = { ...permission, kind: 'written', grantor: 'Fixture rights holder', document: 'https://example.org/grant' };
  const authorize = { id: other.id, action: 'match-speaker', beatId: other.beats[0].id,
    draft: { production: { ...other.production, narratorBy: other.collaborators[0].name } } };
  await assert.rejects(s.command({ ...authorize, permission: { ...grant, document: '' } }), /Written permission/);
  const authorized = await s.command({ ...authorize, permission: grant });
  const lines = authorized.beats.map(b => b.original ? { ...b, keep: false } : { ...b, line: 'Our own words.' });
  await assert.rejects(s.command({ action: 'voice', id: other.id, beatId: 'all', draft: { beats: lines } }), /Hear one beat/);
  const sampled = await s.command({ action: 'sample', id: other.id, draft: { beats: lines } });
  assert.equal(calls.filter(c => c.url.includes('/text-to-speech/')).length, 1);
  assert.equal(usedVoiceGrants(sampled)[0].document, grant.document);
  const voiced = await s.command({ action: 'cut', id: other.id });
  assert.deepEqual(voiced.beats.map(b => b.seconds), [3.5, 23.5, 31.6], 'a new line fits its take; re-voiced originals keep their timing');
  assert.ok(voiced.beats.every(b => b.take?.grant?.grantor === grant.grantor));
  assert.match(adCreditText(voiced), /Voice used with permission of Fixture rights holder/);
  assert.equal(voiced.render.voiceGrants.length, 1);
  assert.ok(renders[1].beats.every(b => !b.take.original), 'the all-voice cut never layers the original dialogue');
  await assert.rejects(s.command({ action: 'copy', id: other.id }), /single-ad permission/);
});

test('Voice Design belongs to its maker and auditions without using a storyboard beat', async t => {
  const { CHARACTER_TRAITS } = await import('../js/ad-voice-guide.mjs');
  const { make, fetchImpl, calls } = await studio(t, { voice: { voice_id: 'designedvoice1', name: 'Beacon', category: 'generated' } });
  const maker = { wallet: owner.address.toLowerCase() }, other = { wallet: stranger.address.toLowerCase() };
  let designed = 0;
  const s = make({ fetchImpl: async (url, init) => {
    if (url.endsWith('/text-to-voice/design')) {
      designed++;
      assert.match(JSON.parse(init.body).voice_description, /original mature adult/);
      return json({ previews: [1, 2, 3].map(n => ({ generated_voice_id: `candidate${n}`,
        media_type: 'audio/mpeg', audio_base_64: MP3.toString('base64') })) });
    }
    if (url.endsWith('/text-to-voice')) {
      assert.equal(JSON.parse(init.body).generated_voice_id, 'candidate2');
      return json({ voice_id: 'designedvoice1' });
    }
    return fetchImpl(url, init);
  } });
  const blank = await s.command({ action: 'new' }, maker);
  const traits = Object.fromEntries(Object.entries(CHARACTER_TRAITS).map(([k, v]) => [k, v[0]]));
  const request = { action: 'design-voice', id: blank.id, requestId: 'design-1', design: { traits },
    draft: { collaborators: [{ name: 'Storyteller', role: 'voice', wallet: maker.wallet }],
      production: { ...blank.production, narratorBy: 'Storyteller' } } };
  await assert.rejects(s.command({ ...request, design: { traits: { ...traits, tone: 'like a real person by name' } } }, maker), /original character/);
  const previews = await s.command(request, maker);
  assert.equal(designed, 1);
  assert.equal(previews.voiceDesign.previews.length, 3);
  assert.ok(previews.voiceDesign.previews.every(p => p.url && !p.id));
  const saved = await s.command({ id: blank.id, action: 'save-voice', design: { choice: 1, name: 'Beacon' } }, maker);
  assert.equal(saved.production.voice.voiceId, 'designedvoice1');
  assert.equal(await s.media(previews.voiceDesign.previews[0].file), null);
  assert.deepEqual(await s.voices(other), []);
  assert.equal((await s.voices(maker))[0].contributor.name, 'Storyteller');
  const sample = await s.command({ id: blank.id, action: 'test-voice' }, maker);
  assert.ok(sample.testTake.url);
  assert.ok(sample.beats.every(b => !b.line && !b.take));
  await s.command({ id: blank.id, action: 'test-voice' }, maker);
  assert.equal(calls.filter(c => c.url.includes('/text-to-speech/')).length, 1);
});

test('IPFS sources come from the dedicated gateway first and a rate limit is retried once', async t => {
  const { cachedIpfs, setAdIpfsGateways } = await import('../discord-bot/ad-render.js');
  t.after(() => setAdIpfsGateways([]));
  const cid = `bafyretry${Date.now()}`, asked = [];
  let busy = 4;
  const fetchImpl = async url => { asked.push(url); return busy-- > 0 ? new Response('', { status: 429 }) : new Response('img'); };
  setAdIpfsGateways(['https://mine.mypinata.cloud/ipfs/?pinataGatewayToken=t']);
  const path = await cachedIpfs(cid, fetchImpl, { retryMs: 1 });
  t.after(() => rm(path, { force: true }));
  assert.equal(asked[0], `https://mine.mypinata.cloud/ipfs/${cid}?pinataGatewayToken=t`);
  assert.equal(asked.length, 5, 'every gateway was busy once; the second round succeeds on the dedicated gateway');
  await assert.rejects(cachedIpfs(`${cid}x`, async () => new Response('', { status: 429 }), { retryMs: 1 }),
    /gateway 429\)\. The IPFS gateways are busy; wait a minute and try again\. Nothing was charged/);
  await assert.rejects(cachedIpfs(`${cid}y`, async () => new Response('', { status: 404 }), { retryMs: 60_000 }), /gateway 404\)$/,
    'a missing file is not retried');
});

test('project art drifts through new beats only, two at most, staggered into the outer thirds above the credits', async () => {
  const { planTimeline, planFloatingArt, buildAdRenderArgs } = await import('../discord-bot/ad-render.js');
  const beats = [{ id: 'a', seconds: 5, music: 'birds', take: { original: true } }, { id: 'b', seconds: 8, music: 'bed' }, { id: 'c', seconds: 4, music: 'outro' }];
  const plan = planTimeline({ beats, scenes: [{ key: 'bg', kind: 'image', beat: 'a' }], originals: { a: 5 } });
  const art = [{ beat: 'a', key: 'kept' }, { beat: 'b', key: 'sun' }, { beat: 'b', key: 'rose' }, { beat: 'b', key: 'sun' },
    { beat: 'b', key: 'third' }, { beat: 'c', key: 'moon' }];
  const drifts = planFloatingArt({ beats: plan.beats, art, D: plan.D });
  assert.deepEqual(drifts, [{ key: 'sun', start: 5.3, seconds: 8.3, side: 1 }, { key: 'rose', start: 7.4, seconds: 6.2, side: -1 },
    { key: 'moon', start: 13.3, seconds: 3.7, side: -1 }], 'the kept original stays clean and the last piece ends with the ad');
  const args = buildAdRenderArgs({ plan, production: {}, musicPath: '/m', voicePaths: { a: '/a.mp4' }, scenePaths: { bg: '/bg.png' },
    out: '/o.mp4', art: drifts.map(d => ({ ...d, path: `/${d.key}.png` })) });
  assert.deepEqual(args.slice(args.indexOf('/sun.png') - 7, args.indexOf('/sun.png') + 1), ['-loop', '1', '-framerate', '1', '-t', '10', '-i', '/sun.png']);
  const graph = args[args.indexOf('-filter_complex') + 1];
  assert.match(graph, /rotate=a='0\.1\*sin\(2\*PI\*t\/9\+0\)':c=none.*setpts=PTS-STARTPTS\+5\.3\/TB\[art0\]/);
  assert.match(graph, /overlay=x='W\/2\+1\*W\*0\.3-w\/2[^']*':y='H\*0\.04\+H\*0\.18\*\(t-5\.3\)\/8\.3[^']*':format=auto:eof_action=pass:enable='between\(t,5\.3,13\.6\)'\[drift0\]/);
  assert.match(graph, /\[drift2\]fade=t=out/, 'the closing fade and credits draw over the art');
});

test('a motion backdrop spans the whole ad: each use reads its own stretch and plain recordings keep their full picture', async () => {
  const { planTimeline, buildAdRenderArgs } = await import('../discord-bot/ad-render.js');
  const beats = [{ id: 'a', seconds: 6, music: 'birds' }, { id: 'b', seconds: 10, music: 'bed' }, { id: 'c', seconds: 8, music: 'finale' }];
  const scenes = [{ key: 'backdrop', kind: 'backdrop', beat: 'a', role: 'scene' },
    { key: 'rec', kind: 'video', beat: 'b', protectedDemo: true, plain: true }, { key: 'backdrop', kind: 'backdrop', beat: 'c', role: 'scene' }];
  const plan = planTimeline({ beats, scenes });
  const production = { birdStart: 0, birdEnd: null, finaleStart: null };
  const args = buildAdRenderArgs({ plan, production, musicPath: '/m', scenePaths: { rec: '/r.mp4' },
    backdrop: { path: '/b.mp4', seconds: 12 }, out: '/o.mp4' });
  const uses = args.flatMap((arg, i) => arg === '-i' && args[i + 1] === '/b.mp4' ? [args.slice(i - 6, i)] : []);
  assert.deepEqual(uses, [['-threads', '2', '-ss', '0', '-t', '4.1'], ['-threads', '2', '-ss', '8', '-t', '4.6'], ['-threads', '2', '-ss', '3', '-t', '6.1']],
    'the 12 s journey runs at half speed across 24 s; the opening, the finale and the frame behind the recording each read their own stretch');
  const graph = args[args.indexOf('-filter_complex') + 1];
  assert.match(graph, /setpts=\(PTS-STARTPTS\)\*2,fps=30,.*tpad=stop_mode=clone/);
  assert.doesNotMatch(graph, /zoompan/, 'the moving backdrop replaces the still drift');
  assert.doesNotMatch(graph, /ih\*0\.065|drawbox=x=0:y=ih\*0\.9/, 'another project’s recording keeps its top band and has no demo label');
  assert.match(graph, /alphamerge/, 'its edges still feather into the backdrop');
  assert.throws(() => buildAdRenderArgs({ plan, production, musicPath: '/m', scenePaths: { rec: '/r.mp4' }, out: '/o.mp4' }),
    /motion backdrop is unavailable/);
});

test('ffmpeg renders a playable cut, a narration stem and a single-beat preview', async t => {
  const { spawnSync } = require('node:child_process');
  const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
  if (spawnSync(ffmpeg, ['-version']).status !== 0) { t.skip('ffmpeg is not installed'); return; }
  const { analyzeAudioWaveform, renderAdVideo } = await import('../discord-bot/ad-render.js');
  const dir = await mkdtemp(join(tmpdir(), 'ad-render-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const make = (...args) => assert.equal(spawnSync(ffmpeg, ['-loglevel', 'error', '-y', ...args]).status, 0);
  make('-f', 'lavfi', '-i', 'sine=f=440:d=40', '-ac', '2', join(dir, 'music.wav'));
  make('-f', 'lavfi', '-i', 'sine=f=220:d=6', join(dir, 'voice.wav'));
  make('-f', 'lavfi', '-i', 'color=c=green:s=320x180', '-frames:v', '1', join(dir, 'art.png'));
  make('-f', 'lavfi', '-i', 'testsrc=s=320x180:r=30:d=4', '-pix_fmt', 'yuv420p', join(dir, 'clip.mp4'));
  const musicBytes = require('node:fs').readFileSync(join(dir, 'music.wav'));
  const job = { production: { birdStart: 0, birdEnd: null, finaleStart: null, posterSeconds: 3 },
    musicCid: `bafytest${Date.now()}`, fetchImpl: async () => new Response(musicBytes),
    beats: [{ id: 'a', seconds: 3, music: 'birds' }, { id: 'b', seconds: 5, music: 'bed', take: { path: join(dir, 'voice.wav') } },
      { id: 'c', seconds: 6, music: 'finale' }, { id: 'd', seconds: 3, music: 'outro' }],
    scenes: [{ key: 'art', kind: 'image', beat: 'a', path: join(dir, 'art.png') }, { key: 'clip', kind: 'video', beat: 'b', path: join(dir, 'clip.mp4') },
      { key: 'p', kind: 'image', role: 'poster', beat: 'c', path: join(dir, 'art.png') }] };
  const out = join(dir, 'cut.mp4');
  const { canBurnCredits } = await import('../discord-bot/ad-render.js');
  const credits = await canBurnCredits() ? { creditsText: 'Voice: ElevenLabs. Visuals: Runway.', creditLogos: ['elevenlabs', 'runway'] } : {};
  const result = await renderAdVideo({ ...job, ...credits, out, stemOut: join(dir, 'stem.m4a') });
  assert.equal(result.takeSeconds.b, 6);
  assert.equal(result.plan.D, 19.2, 'the voiced beat grows to fit its 6 s take');
  assert.equal(result.stem, true);
  const waveform = await analyzeAudioWaveform(out);
  assert.equal(waveform.samplesPerSecond, 20);
  assert.ok(Math.abs(waveform.duration - result.plan.D) < 0.1, 'AAC padding stays within the planned cut duration');
  assert.ok(Math.abs(waveform.levels.length - Math.round(result.plan.D * waveform.samplesPerSecond)) <= 2);
  assert.ok(waveform.levels.every(level => Number.isInteger(level) && level <= 0 && level >= -720));
  const probe = file => spawnSync(ffmpeg, ['-i', file, '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  assert.match(probe(out), /Video: h264.*1280x720/);
  assert.match(probe(out), /Duration: 00:00:19\.2/);
  assert.match(probe(join(dir, 'stem.m4a')), /Audio: aac/);
  const quiet = await renderAdVideo({ ...job, musicCid: null, fetchImpl: async () => { throw new Error('no song to fetch'); }, out: join(dir, 'quiet.mp4') });
  assert.equal(quiet.plan.D, 19.2);
  assert.match(probe(join(dir, 'quiet.mp4')), /Audio: aac[\s\S]*Duration: 00:00:19\.2|Duration: 00:00:19\.2[\s\S]*Audio: aac/, 'a songless cut still has the voice track');
  const framedScenes = job.scenes.map(s => ({ ...s, protectedDemo: s.kind === 'video' }));
  framedScenes.push({ ...framedScenes[0], beat: 'b' });
  const preview = await renderAdVideo({ ...job, scenes: framedScenes, demoFrame: { path: join(dir, 'art.png') },
    out: join(dir, 'preview.mp4'), preview: true, window: { beat: 'b' } });
  assert.equal(preview.seconds, 9.2);
  assert.equal(preview.plan.clips.find(c => c.scene.protectedDemo).seconds, result.plan.clips.find(c => c.scene.kind === 'video').seconds,
    'extra artwork neither splits a protected demo beat nor changes its continuation');
  assert.match(probe(join(dir, 'preview.mp4')), /Video: h264.*640x360/);
  const frame = spawnSync(ffmpeg, ['-loglevel', 'error', '-ss', '3', '-i', join(dir, 'preview.mp4'), '-frames:v', '1',
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  assert.equal(frame.status, 0);
  const pixel = (x, y) => [...frame.stdout.subarray(3 * (y * 640 + x), 3 * (y * 640 + x) + 3)];
  const [r, g, b] = pixel(8, 160);
  assert.ok(g > r + 60 && g > b + 60, 'forest frame visible outside the recording');
  const magenta = pixel(200, 60);
  assert.ok(magenta[0] > 200 && magenta[1] < 60 && magenta[2] > 200, `the recording keeps its colours (${magenta})`);
  const dark = pixel(38, 40);
  assert.ok(dark[1] > dark[0] + 40 && dark[1] > dark[2] + 40, `the dark test bar lets the forest through (${dark})`);
  const { stitchMotion } = await import('../discord-bot/ad-render.js');
  make('-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=30:d=1.5', '-pix_fmt', 'yuv420p', join(dir, 'move1.mp4'));
  make('-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=24:d=1.5', '-pix_fmt', 'yuv420p', join(dir, 'move2.mp4'));
  await stitchMotion([join(dir, 'move1.mp4'), join(dir, 'move2.mp4')], join(dir, 'backdrop.mp4'));
  assert.match(probe(join(dir, 'backdrop.mp4')), /Video: h264.*1280x720.*30 fps[\s\S]*time=00:00:02\.9[0-9]/,
    'the moves join at one frame rate without repeating the shared keyframe');
  await renderAdVideo({ ...job, scenes: [{ key: 'backdrop', kind: 'backdrop', beat: 'a', role: 'scene' },
    { ...job.scenes[1], protectedDemo: true, plain: true }], backdrop: { path: join(dir, 'backdrop.mp4'), seconds: 3 },
  out: join(dir, 'moving.mp4'), preview: true, window: { start: 0, seconds: 8 } });
  const still = at => spawnSync(ffmpeg, ['-loglevel', 'error', '-ss', String(at), '-i', join(dir, 'moving.mp4'), '-frames:v', '1',
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']).stdout;
  const blue = (bytes, x, y) => { const [r, g, b] = bytes.subarray(3 * (y * 640 + x), 3 * (y * 640 + x) + 3); return b > r + 80 && b > g + 80; };
  assert.ok(blue(still(1), 320, 180), 'the empty opening plays the motion backdrop');
  const inside = still(6);
  assert.ok(blue(inside, 8, 180), 'the backdrop surrounds the recording');
  const bar = [...inside.subarray(3 * (40 * 640 + 200), 3 * (40 * 640 + 200) + 3)];
  assert.ok(!blue(inside, 200, 40) && bar[0] + bar[1] + bar[2] > 300, `the recording’s top rows stay visible (${bar})`);
});

test('ffmpeg floats readable project art through its beat and leaves out an unreadable piece', async t => {
  const { spawnSync } = require('node:child_process');
  const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
  if (spawnSync(ffmpeg, ['-version']).status !== 0) { t.skip('ffmpeg is not installed'); return; }
  const { renderAdVideo } = await import('../discord-bot/ad-render.js');
  const dir = await mkdtemp(join(tmpdir(), 'ad-art-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const make = (...args) => assert.equal(spawnSync(ffmpeg, ['-loglevel', 'error', '-y', ...args]).status, 0);
  make('-f', 'lavfi', '-i', 'color=c=0x101060:s=320x180', '-frames:v', '1', join(dir, 'bg.png'));
  make('-f', 'lavfi', '-i', 'color=c=yellow:s=400x400', '-frames:v', '1', join(dir, 'sun.png'));
  const out = join(dir, 'art.mp4');
  const result = await renderAdVideo({ production: { birdStart: 0, birdEnd: null, finaleStart: null }, musicCid: null,
    beats: [{ id: 'a', seconds: 3, music: 'birds' }, { id: 'b', seconds: 5, music: 'outro' }],
    scenes: [{ key: 'bg', kind: 'image', beat: 'a', path: join(dir, 'bg.png') }],
    art: [{ beat: 'b', path: join(dir, 'sun.png') }, { beat: 'b', path: join(dir, 'missing.svg'), label: 'Broken badge' }],
    out, preview: true });
  assert.equal(result.art.shown, 1);
  assert.deepEqual(result.art.skipped.map(piece => piece.label), ['Broken badge']);
  const at = (seconds, x, y) => [...spawnSync(ffmpeg, ['-loglevel', 'error', '-ss', String(seconds), '-i', out, '-frames:v', '1',
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']).stdout.subarray(3 * (y * 640 + x), 3 * (y * 640 + x) + 3)];
  const yellow = ([r, g, b]) => r > 150 && g > 150 && b < 90;
  assert.ok(!yellow(at(1.5, 512, 70)), 'nothing floats before its beat');
  assert.ok(yellow(at(5, 512, 70)), `the art floats in the right third during its beat (${at(5, 512, 70)})`);
  assert.ok(!yellow(at(5, 320, 70)), 'the centre of the picture stays clear');
});

test('ffmpeg letterboxes a wide transparent logo into a whole, square motion reference', async t => {
  const { spawnSync } = require('node:child_process');
  const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
  if (spawnSync(ffmpeg, ['-version']).status !== 0) { t.skip('ffmpeg is not installed'); return; }
  const { stillToJpeg } = await import('../discord-bot/ad-render.js');
  const dir = await mkdtemp(join(tmpdir(), 'ad-ref-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // 3:1 is outside Runway's 0.4–2.5 reference range; the transparent left half hides white pixels.
  assert.equal(spawnSync(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=white@0.0:s=300x100,format=rgba',
    '-f', 'lavfi', '-i', 'color=c=yellow:s=150x100', '-filter_complex', '[0][1]overlay=150:0', '-frames:v', '1',
    join(dir, 'banner.png')]).status, 0);
  await stillToJpeg(join(dir, 'banner.png'), join(dir, 'ref.jpg'), { fit: true });
  const pixels = spawnSync(ffmpeg, ['-loglevel', 'error', '-i', join(dir, 'ref.jpg'), '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
    { maxBuffer: 8 * 1024 * 1024 }).stdout;
  assert.equal(pixels.length, 1024 * 1024 * 3, 'a square reference');
  const at = (x, y) => [...pixels.subarray(3 * (y * 1024 + x), 3 * (y * 1024 + x) + 3)];
  const dark = ([r, g, b]) => r < 40 && g < 40 && b < 50;
  assert.ok(dark(at(512, 100)), `the letterbox is dark (${at(512, 100)})`);
  assert.ok(dark(at(200, 512)), `transparent art shows the dark background, not white (${at(200, 512)})`);
  assert.ok(at(900, 512)[0] > 180 && at(900, 512)[2] < 90, `the whole width is kept (${at(900, 512)})`);
});

test('a remix bed loops only its steady span, rises under the original, and cosmic credits wait for the new part', async () => {
  const { planTimeline, buildAdRenderArgs, steadySpan } = await import('../discord-bot/ad-render.js');
  assert.deepEqual(steadySpan([-90, -90, -90, ...Array(40).fill(-38), -60, -90]), { start: 1.5, end: 21.5 },
    'the gap where speech was removed and the closing fade stay out of the loop');
  assert.equal(steadySpan([-90, -38, -38, -38, -38, -90]), null, 'too little steady sound keeps the whole recording');
  const beats = [{ id: 'a', seconds: 6, music: 'birds' }, { id: 'b', seconds: 8, music: 'bed' }];
  const plan = planTimeline({ beats, originals: { a: 6 },
    scenes: [{ key: 'o', kind: 'video', beat: 'a', hold: true }, { key: 'j', kind: 'image', beat: 'b' }] });
  const credits = [{ role: 'Remix', name: 'Vac', rolePath: '/r0.txt', namePath: '/n0.txt' }];
  const args = buildAdRenderArgs({ plan, production: { creditStyle: 'cosmic' }, musicPath: '/bed.mp3', credits,
    atmosphere: { path: '/bed.mp3', seconds: 26.1, loop: { start: 2.5, end: 25.5 } }, scenePaths: { o: '/o.mp4', j: '/j.png' }, out: '/x.mp4' });
  const graph = args[args.indexOf('-filter_complex') + 1];
  assert.match(graph, /atrim=start_sample=110250:end_sample=1124550.*afade=t=out:ns=88200.*aloop=loop=-1:size=926100/,
    'the bed loops 2.5–25.5 s with a 2 s crossfade');
  assert.match(graph, /volume='if\(lt\(t,4\),0,if\(lt\(t,6\),0\+1\*\(t-4\)\/2,1\)\)'/, 'the bed rises over the original’s last 2 s');
  assert.match(graph, /HennyPenny[^;]*x='\(w-tw\)\/2\+14\*sin\(2\*PI\*t\/11\)'[^;]*alpha='0\.85\*[^;]*enable='between\(t,6,/,
    'drifting, translucent credits start when the original part ends, even in a short ad');
  assert.match(graph, /hue=H='2\*PI\*t\/9':s=1\.5.*color=c=0x5b2bd6.*colorchannelmixer=rr=1:gg=0:bb=1:aa=0\.45/,
    'the letters shift colour, glow violet and fringe like a prism');
});

test('FFmpeg keeps source audio at zero and the correct offset, holds its last picture and extends only the bed', async t => {
  const { spawnSync } = require('node:child_process');
  const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
  if (spawnSync(ffmpeg, ['-version']).status !== 0) return t.skip('ffmpeg is not installed');
  const { renderAdVideo, probeMedia, lastFrameToJpeg, remixAudio, audioSeconds } = await import('../discord-bot/ad-render.js');
  const dir = await mkdtemp(join(tmpdir(), 'studio-remix-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const ff = (...args) => {
    const result = spawnSync(ffmpeg, ['-loglevel', 'error', '-y', ...args]);
    assert.equal(result.status, 0, String(result.stderr));
    return result.stdout;
  };
  const source = join(dir, 'original.mp4'), bed = join(dir, 'bed.wav'), voice = join(dir, 'new.wav');
  const motion = join(dir, 'motion.mp4'), out = join(dir, 'mix.mp4'), stem = join(dir, 'stem.m4a');
  const colors = (a, b) => `color=${a}:s=160x90:r=30:d=2[a];color=${b}:s=160x90:r=30:d=2[b];[a][b]concat=n=2:v=1:a=0`;
  ff('-f', 'lavfi', '-i', colors('red', 'green'), '-f', 'lavfi', '-i',
    'sine=f=360:d=2[a];sine=f=640:d=2[b];[a][b]concat=n=2:v=0:a=1', '-c:v', 'libx264', '-c:a', 'aac', source);
  ff('-f', 'lavfi', '-i', colors('yellow', 'blue'), '-c:v', 'libx264', motion);
  ff('-f', 'lavfi', '-i', 'sine=f=160:d=4', bed);
  ff('-f', 'lavfi', '-i', 'sine=f=960:d=1', voice);
  const info = await probeMedia(source);
  assert.ok(info.hasVideo && info.hasAudio && Math.abs(info.seconds - 4) < 0.04);
  const extracted = join(dir, 'sample.mp3'), last = join(dir, 'end.jpg');
  await remixAudio(source, extracted, 2, 1);
  assert.ok(Math.abs(await audioSeconds(extracted) - 1) < 0.04);
  await lastFrameToJpeg(source, last);
  const pixel = (file, at) => [...ff(...(at ? ['-ss', String(at)] : []), '-i', file, '-frames:v', '1',
    '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1')];
  assert.ok(pixel(last, 0)[1] > 100, 'the actual final picture is green, not the red opening');
  const job = { production: {}, atmosphere: { path: bed, seconds: 4 },
    beats: [...['a', 'b'].map((id, i) => ({ id, seconds: 2, music: 'birds', take: { path: source, seconds: 2, from: 2 * i, original: true } })),
      { id: 'c', seconds: 6, music: 'bed', take: { path: voice } }],
    scenes: [...['a', 'b'].map((beat, i) => ({ key: 'original', kind: 'video', path: source, from: 2 * i, hold: true, beat })),
      { key: 'journey', kind: 'backdrop', beat: 'c' }], backdrop: { path: motion, seconds: 4, from: 4 } };
  const result = await renderAdVideo({ ...job, out, stemOut: stem });
  assert.deepEqual(result.plan.voices.map(v => v.at), [0, 2, 4.6]);
  assert.ok(Math.abs((await probeMedia(out)).seconds - 10) < 0.05);
  const decode = path => ff('-i', path, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1');
  const level = (pcm, start, hz) => {
    let x = 0, y = 0;
    for (let i = 0; i < 1600; i++) {
      const value = pcm.readInt16LE((Math.round(start * 8000) + i) * 2);
      x += value * Math.cos(2 * Math.PI * hz * i / 8000);
      y += value * Math.sin(2 * Math.PI * hz * i / 8000);
    }
    return Math.hypot(x, y) / 1600;
  };
  const mixed = decode(out), narration = decode(stem);
  assert.ok(level(mixed, 0.04, 360) > 700 && level(mixed, 2.03, 640) > 700, 'both source windows begin on time');
  assert.ok(level(mixed, 1, 160) < 10 && level(mixed, 4.1, 160) > 500 && level(mixed, 6.8, 160) > 500);
  assert.ok(level(mixed, 6.8, 360) < 10 && level(mixed, 6.8, 640) < 10, 'original speech never loops');
  assert.ok(level(narration, 0.4, 360) < 10 && level(narration, 2.1, 640) < 10 && level(narration, 4.7, 960) > 700);
  assert.ok(pixel(out, 4.03)[1] > 95 && pixel(out, 4.03)[0] < 45, 'green holds at the join without looping back to red');
  assert.ok(pixel(out, 7.35)[2] > 120, 'the second half of the continuation plays after the join');
  const full = join(dir, 'full.mp4');
  await renderAdVideo({ ...job, scenes: [{ key: 'opening', kind: 'backdrop', beat: 'a' }, job.scenes[2]],
    backdrop: { path: motion, seconds: 4, joinAt: { ad: 4, video: 2 } }, out: full, preview: true });
  assert.ok(pixel(full, 3.8)[0] > 150 && pixel(full, 5.2)[2] > 150, 'whole-picture motion reaches its second segment at the original boundary');
});

test('the studio paints, animates, imports the poster, previews and renders, and cleans up its files', async t => {
  const { STARTER_AD } = await import('../discord-bot/ad-studio.js');
  const painted = [], animated = [], rendered = [];
  const { s, calls } = await studio(t, { runwayApiKey: 'rw-test', burnCredits: async () => true,
    generateArt: async options => { painted.push(options); return { bytes: Buffer.from('png'), type: 'image/png', creditsSpent: 8 }; },
    generateVideo: async options => { animated.push(options); return { bytes: Buffer.from('mp4'), seconds: 5, creditsSpent: 25 }; },
    toJpeg: async (from, to) => writeFile(to, 'jpg'),
    latestPoster: async () => ({ date: '2026-12-14', bytes: Buffer.from('poster'), title: 'Rain Down' }),
    render: async options => { rendered.push(options); await writeFile(options.out, 'mp4');
      if (options.stemOut) await writeFile(options.stemOut, 'm4a');
      return { bytes: 3, seconds: options.preview ? 9 : 81, takeSeconds: {}, stem: !!options.stemOut,
        plan: { D: 81, beats: [{ id: 'x', stretched: 0 }] } }; } });
  let draft = await s.command({ action: 'new', template: 'canopy' });
  const finale = draft.beats.find(b => b.music === 'finale');
  draft = await s.command({ action: 'scene', id: draft.id, beatId: finale.id });
  assert.match(painted[0].promptText, /Costa Rican rainforest/);
  assert.deepEqual(painted[0].referenceImages, [{ uri: `https://gateway.pinata.cloud/ipfs/${draft.collaborators[1].files[1].uri.slice(7)}`, tag: 'seed' }]);
  const still = draft.scenes.at(-1);
  assert.equal(still.beat, finale.id);
  draft = await s.command({ action: 'animate', id: draft.id, file: still.file, seconds: 5 });
  assert.match(animated[0].promptImage, /^data:image\/jpeg;base64,/);
  const moving = draft.scenes.at(-1);
  assert.equal(moving.kind, 'video');
  assert.equal(moving.still, still.file, 'the still is kept as the cover');
  assert.equal(draft.spend.runwayCredits, 33);
  draft = await s.command({ action: 'poster', id: draft.id });
  assert.deepEqual([draft.scenes.at(-1).role, draft.scenes.at(-1).beat, draft.scenes.at(-1).label], ['poster', finale.id, 'Poster 2026-12-14 · Rain Down']);

  draft = await s.command({ action: 'preview', id: draft.id, beatId: draft.beats[2].id });
  assert.deepEqual([rendered[0].preview, rendered[0].window, rendered[0].creditsText], [true, { beat: draft.beats[2].id }, '']);
  assert.equal(draft.preview.beat, draft.beats[2].id);
  draft = await s.command({ action: 'render', id: draft.id });
  assert.equal(rendered[1].creditsText, 'narration, direction & visuals: TheJollyLaMa  •  music & artwork: withinthevacuum  •  visuals: Runway',
    'Runway is credited once it has painted a scene');
  assert.match(painted[0].promptText, /hand-lettered ribbon .*reads "narration, direction & visuals: TheJollyLaMa/, 'the starter flourishes its credits into the art');
  assert.match(animated[0].promptText, /keep any credit lettering steady and legible/);
  assert.deepEqual(rendered[1].scenes.map(x => x.role), [...Array(9).fill('scene'), 'poster']);
  assert.deepEqual(rendered[1].creditLogos, ['runway']);
  assert.equal(still.sourceBy, 'withinthevacuum');
  const { normalizeMediaCid } = await import('../discord-bot/media.js');
  assert.equal(rendered[1].fallbackScene.cid, normalizeMediaCid(STARTER_AD.production.visualSeedUri));
  assert.match(draft.render.stemUrl, /\.m4a$/);
  assert.equal((await s.media(draft.render.stem)).type, 'audio/mp4');
  assert.equal(draft.render.stale, false);
  draft = await s.command({ action: 'save', id: draft.id, draft: { music: null } });
  draft = await s.command({ action: 'render', id: draft.id });
  assert.equal(rendered.at(-1).musicCid, null, 'an ad with no song renders over silence');
  assert.equal(draft.render.stale, false);
  draft = await s.command({ action: 'save', id: draft.id, draft: { scenes: draft.scenes.slice(0, 1) } });
  assert.equal(draft.render.stale, true);
  assert.equal(await s.media(moving.file), null, 'a removed animation is deleted');
  assert.equal(await s.media(still.file), null, 'with its still');
  const providerCalls = calls.length;
  draft = await s.command({ action: 'preview', id: draft.id });
  assert.equal(calls.length, providerCalls, 'the free whole-ad timeline preview makes no provider calls');
  assert.equal(draft.preview.beat, null);
  assert.equal(draft.preview.timeline.duration, 81);
  assert.equal(draft.preview.timeline.beats[0].id, 'x');
  assert.ok(draft.preview.waveformError, 'analyzer errors are reported without losing the playable preview');
  assert.equal(draft.preview.stale, false);
  assert.equal(rendered.at(-1).creditsText, '');
  const files = [draft.render.file, draft.render.stem, draft.preview.file];
  await s.command({ action: 'delete', id: draft.id });
  for (const file of files) assert.equal(await s.media(file), null);
});

test('a timed-out Runway paint keeps its task id and resumes without starting another task', async t => {
  let requests = 0;
  const { s } = await studio(t, { runwayApiKey: 'rw-test', generateArt: async options => {
    requests++;
    if (!options.resumeTaskId) {
      await options.onTask({ taskId: 'runway-task-123', balanceBefore: 88 });
      await options.onProgress({ taskId: 'runway-task-123', status: 'RUNNING', progress: 0.7 });
      throw new Error('Runway task runway-task-123 timed out');
    }
    assert.equal(options.resumeTaskId, 'runway-task-123');
    assert.equal(options.balanceBefore, 88);
    return { bytes: Buffer.from('png'), type: 'image/png', creditsSpent: 8 };
  } });
  let draft = await s.command({ action: 'new', template: 'blank' });
  const beatId = draft.beats[0].id;
  await assert.rejects(s.command({ action: 'scene', id: draft.id, beatId }), /Runway task runway-task-123 timed out/);
  draft = (await s.inbox()).drafts.find(item => item.id === draft.id);
  assert.deepEqual([draft.sceneJobs[beatId].taskId, draft.sceneJobs[beatId].status, draft.sceneJobs[beatId].progress],
    ['runway-task-123', 'WAITING', 0.7]);
  draft = await s.command({ action: 'scene-resume', id: draft.id, beatId });
  assert.equal(requests, 2, 'resume polls the recorded task instead of creating a second paid task');
  assert.equal(draft.scenes.length, 1);
  assert.equal(draft.sceneJobs[beatId], undefined);
});

test('Runway video recovery after restart uses the recorded task and charges once even at the weekly cap', async t => {
  const { make } = await studio(t);
  const holder = { wallet: owner.address.toLowerCase() };
  const started = [];
  const build = () => make({ weeklyCapUsd: 0.33, runwayApiKey: 'fixture', runwayReserve: 0,
    fetchImpl: async url => { assert.ok(url.endsWith('/organization')); return json({ creditBalance: 1000 }); },
    generateArt: async () => ({ bytes: Buffer.from('still'), type: 'image/png' }),
    toJpeg: async (_, path) => writeFile(path, 'fixture'),
    generateVideo: async options => {
      if (options.resumeTaskId) {
        assert.equal(options.resumeTaskId, 'existing-video');
        return { bytes: Buffer.from('video') };
      }
      started.push(options.seconds);
      await options.onTask({ taskId: 'existing-video' });
      await options.onProgress({ status: 'RUNNING', progress: 0.79 });
      throw new Error('Runway video timed out');
    } });
  const s = build();
  const { id } = await s.command({ action: 'new' }, holder);
  const draft = await s.command({ id, action: 'scene' }, holder);
  const animate = { id, action: 'animate', file: draft.scenes[0].file, seconds: 5 };
  await assert.rejects(s.command({ ...animate, seconds: 6 }, holder), /remaining .* weekly AI budget/);
  await assert.rejects(s.command(animate, holder), /timed out/);
  const next = build();
  const { drafts: [waiting] } = await next.inbox(holder);
  assert.equal(waiting.videoJob.progress, 0.79);
  assert.equal(waiting.spend.runwayCredits, 33);
  const resume = { ...animate, mode: 'resume', requestId: waiting.videoJob.taskId };
  await assert.rejects(next.command({ ...resume, requestId: 'stale-task' }, holder), /no new generation/);
  await assert.rejects(next.command(resume, { wallet: stranger.address }), /Unknown ad draft/);
  const recovered = await next.command(resume, holder);
  assert.equal(recovered.scenes[0].kind, 'video');
  assert.equal(recovered.videoJob, undefined);
  assert.equal((await next.inbox(holder)).budget.spentUsd, 0.33);
  await assert.rejects(next.command(resume, holder), /no new generation/);
  assert.deepEqual(started, [5]);
});

test('a failed Runway video comes off the spend line once Runway refunds it, including one saved before refunds were read', async t => {
  const { make, dir } = await studio(t);
  const looked = [];
  let tasks = 0;
  const build = () => make({ runwayApiKey: 'fixture', runwayReserve: 0, fetchImpl: async () => json({ creditBalance: 1000 }),
    generateArt: async () => ({ bytes: Buffer.from('still'), type: 'image/png' }),
    toJpeg: async (_, path) => writeFile(path, 'fixture'),
    readTask: async ({ taskId }) => { looked.push(taskId); return { status: 'FAILED', cost: { credits: 0 } }; },
    generateVideo: async options => {
      await options.onTask({ taskId: `rejected-${++tasks}` });
      await options.onProgress({ status: 'FAILED', progress: 0 });
      throw Object.assign(new Error('Runway task FAILED: Invalid input'), { creditsBilled: 0 });
    } });
  const s = build();
  const { id } = await s.command({ action: 'new' });
  const still = await s.command({ id, action: 'scene' });
  const animate = { id, action: 'animate', file: still.scenes[0].file, seconds: 5 };
  await assert.rejects(s.command(animate), /Invalid input/);
  const failed = (await s.inbox()).drafts.find(d => d.id === id);
  assert.deepEqual([failed.spend.runwayCredits, failed.videoFailure.taskId, failed.videoFailure.refunded], [8, 'rejected-1', 25]);
  assert.deepEqual(looked, [], 'the refund came with the failure, so Runway is not asked again');

  const state = JSON.parse(await readFile(join(dir, 'state.json'), 'utf8'));
  state.drafts[id].videoFailure = { kind: 'motion', index: 0, seconds: 8, rate: 13, taskId: 'o3-end-frame', status: 'FAILED', progress: 0 };
  state.drafts[id].spend.runwayCredits += 104;
  await writeFile(join(dir, 'state.json'), JSON.stringify(state));
  const reopened = build();
  await assert.rejects(reopened.command(animate), /Invalid input/);
  assert.deepEqual(looked, ['o3-end-frame']);
  assert.equal((await reopened.inbox()).drafts.find(d => d.id === id).spend.runwayCredits, 8);
});

test('a pinned Runway keyframe keeps both its IPFS credit URI and worker render file', async t => {
  const { s } = await studio(t, { runwayApiKey: 'rw-test', burnCredits: async () => true,
    fetchImpl: async url => String(url).endsWith('/organization') ? json({ creditBalance: 500 }) : json({}),
    generateArt: async options => {
      await options.onTask({ taskId: 'pinned-keyframe-task', balanceBefore: 500 });
      return { bytes: Buffer.from('painted-still'), type: 'image/png', creditsSpent: 8 };
    } });
  let draft = await s.command({ action: 'new', template: 'blank' });
  draft = await s.command({ action: 'scene', id: draft.id, beatId: draft.beats[0].id });
  const file = draft.scenes[0].file;
  assert.ok(file);
  draft = await s.command({ action: 'save', id: draft.id, draft: { scenes: [
    { ...draft.scenes[0], uri: 'ipfs://bafkreifk5odrza2heh4jo7swcmrmqjqyx44aokh7ibvtw3lljvr4v6q5ky' },
  ] } });
  assert.deepEqual([draft.scenes[0].uri, draft.scenes[0].file],
    ['ipfs://bafkreifk5odrza2heh4jo7swcmrmqjqyx44aokh7ibvtw3lljvr4v6q5ky', file]);
  await assert.rejects(s.command({ action: 'save', id: draft.id, draft: { scenes: [
    { ...draft.scenes[0], uri: `${draft.scenes[0].uri}/directory` },
  ] } }), /A pinned scene must be one IPFS file/);
});

test('Paint missing scenes runs with a cap, keeps successful stills, and reports task failures', async t => {
  let active = 0, maxActive = 0, starts = 0, balance = 173;
  const { s } = await studio(t, { runwayApiKey: 'rw-test', fetchImpl: async url =>
    String(url).endsWith('/organization') ? json({ creditBalance: balance }) : json({}),
  generateArt: async options => {
    starts++;
    active++;
    maxActive = Math.max(maxActive, active);
    const taskId = `runway-task-${starts}`;
    await options.onTask({ taskId, balanceBefore: 500 });
    await new Promise(resolve => setTimeout(resolve, 10));
    active--;
    if (options.promptText.includes('fail this one')) {
      await options.onProgress({ taskId, status: 'FAILED', progress: 0.4 });
      throw new Error(`Runway task ${taskId} FAILED`);
    }
    return { bytes: Buffer.from('png'), type: 'image/png', creditsSpent: 8 };
  } });
  let draft = await s.command({ action: 'new', template: 'blank' });
  draft = await s.command({ action: 'save', id: draft.id, draft: { beats: [
    { ...draft.beats[0], id: 'fresh-one', label: 'One', visual: 'fail this one' },
    { ...draft.beats[0], id: 'fresh-two', label: 'Two', visual: 'a quiet valley' },
    { ...draft.beats[0], id: 'fresh-three', label: 'Three', visual: 'a bright horizon' },
  ] } });
  await assert.rejects(s.command({ action: 'scene-batch', id: draft.id }), /150-credit reserve/);
  assert.equal(starts, 0, 'preflight must cover all three stills, not just the first two');
  balance++;
  draft = await s.command({ action: 'scene-batch', id: draft.id });
  assert.equal(starts, 3);
  assert.equal(maxActive, 2, 'two Runway paints run concurrently at most');
  assert.equal(draft.scenes.length, 2, 'successful scenes survive another beat failing');
  assert.deepEqual([draft.sceneBatch.status, draft.sceneBatch.completed, draft.sceneBatch.errors.length], ['partial', 3, 1]);
  assert.equal(Object.values(draft.sceneJobs).filter(job => job.status === 'FAILED').length, 1);
});

test('a failed repaint preserves the old still until its replacement succeeds', async t => {
  let requests = 0;
  const { s } = await studio(t, { runwayApiKey: 'rw-test', generateArt: async options => {
    requests++;
    if (requests === 2) {
      await options.onTask({ taskId: 'failed-repaint', balanceBefore: 500 });
      await options.onProgress({ taskId: 'failed-repaint', status: 'FAILED', progress: 0.6 });
      throw new Error('Runway task failed');
    }
    return { bytes: Buffer.from(`still-${requests}`), type: 'image/png', creditsSpent: 8 };
  } });
  let draft = await s.command({ action: 'new', template: 'blank' });
  const beatId = draft.beats[0].id;
  draft = await s.command({ action: 'scene', id: draft.id, beatId });
  const oldFile = draft.scenes[0].file;
  await assert.rejects(s.command({ action: 'scene-repaint', id: draft.id, beatId, sceneNote: 'More indigo' }), /Runway task failed/);
  draft = (await s.inbox()).drafts.find(item => item.id === draft.id);
  assert.equal(draft.scenes[0].file, oldFile);
  assert.equal((await s.media(oldFile)).bytes.toString(), 'still-1');
  draft = await s.command({ action: 'scene-repaint', id: draft.id, beatId, sceneNote: 'More indigo' });
  assert.equal(draft.scenes.length, 1);
  assert.notEqual(draft.scenes[0].file, oldFile);
  assert.equal(draft.scenes[0].notes, 'More indigo');
  assert.equal(await s.media(oldFile), null);
});

test('motion moves between credited images one paid segment at a time, resumes, stitches and plays behind the next cuts', async t => {
  const seeds = ['bafybeiafj7ws74dbx5qvoci6tfyaxopzi5bgsqo6i2qwp3el3bpommsdim', 'bafybeid7n2d6bnznsxqzqjfi6nsurs6wynes45oaedjnajpwuu3o7vxawm',
    'QmSrWH6EcmXsPfjfTa99G3D2xCqgXWSyLK6o5B1m7Smu3A'].map(cid => `ipfs://${cid}`);
  const videos = [], stitched = [], rendered = [];
  let busy = false;
  const { s, dir } = await studio(t, { runwayApiKey: 'rw-test', burnCredits: async () => true, fetchImpl: async () => new Response('img'),
    toJpeg: async (from, to) => writeFile(to, 'jpg'),
    generateVideo: async options => {
      if (busy) throw new Error('Runway is busy');
      videos.push(options);
      return { bytes: Buffer.from(`move ${videos.length}`), creditsSpent: options.seconds * 9 };
    },
    stitch: async (paths, out) => { stitched.push(paths); await writeFile(out, 'journey'); },
    render: async options => { rendered.push(options); await writeFile(options.out, `cut ${rendered.length}`);
      return { bytes: 5, seconds: 39, takeSeconds: {}, stem: false, plan: { D: 39, beats: [] } }; } });
  let draft = await s.command({ action: 'new', template: 'blank' });
  await assert.rejects(s.command({ action: 'sample', id: draft.id }), /Write the narration lines first/);
  const motion = { seeds: seeds.slice(0, 2).map(uri => ({ uri, label: 'art' })), seconds: 8 };
  await assert.rejects(s.command({ action: 'save', id: draft.id, draft: { motion } }), /Pin each motion image/);
  const projectArt = { source: 'garden.eth', uri: '', manifest: { format: 'decent-project-art', version: 1, project: { name: 'Garden' },
    assets: seeds.map((uri, i) => ({ uri, name: 'Artist', label: `Garden ${i}` })) } };
  draft = await s.command({ action: 'save', id: draft.id, draft: { projectArt, motion, music: { name: 'Song', artist: 'Vac', cid: seeds[0] } } });
  assert.deepEqual(draft.motion.segments, [null]);
  await assert.rejects(s.command({ action: 'save', id: draft.id, draft: { motion: { ...motion, seconds: 20 } } }), /3–15 seconds/);

  draft = await s.command({ action: 'save', id: draft.id, draft: { motion: { ...motion, seeds: [...motion.seeds, { uri: seeds[2] }] } } });
  draft = await s.command({ action: 'motion', id: draft.id });
  assert.equal(videos.length, 1, 'one move per call, so progress shows and a failure loses nothing');
  assert.match(videos[0].promptImage, /^data:image\/jpeg;base64,/);
  assert.match(videos[0].lastImage, /^data:image\/jpeg;base64,/);
  assert.equal(videos[0].seconds, 8);
  assert.match(videos[0].promptText, /transforms the first image into the last.*No cuts, text/);
  assert.equal(draft.spend.runwayCredits, 72);
  busy = true;
  await assert.rejects(s.command({ action: 'motion', id: draft.id }), /Runway is busy/);
  busy = false;
  draft = await s.command({ action: 'motion', id: draft.id });
  assert.equal(videos.length, 2, 'the paid first move is kept after a failed second one');
  assert.equal(stitched.length, 1);
  assert.deepEqual(stitched[0], draft.motion.segments.map(x => join(dir, x.file)));
  assert.equal(draft.motion.length, 16);
  assert.match(draft.motion.url, /\.mp4$/);
  const journey = draft.motion.file;

  draft = await s.command({ action: 'save', id: draft.id, draft: { motion: { ...motion, seeds: [...motion.seeds, { uri: seeds[2] }, { uri: seeds[0] }] } } });
  assert.deepEqual(draft.motion.segments.map(x => !!x), [true, true, false], 'an added image only needs its own new move');
  assert.equal(await s.media(journey), null, 'the stitched journey is rebuilt');
  draft = await s.command({ action: 'motion', id: draft.id });
  assert.deepEqual([videos.length, stitched.at(-1).length, draft.motion.length], [3, 3, 23.9]);
  const redone = draft.motion.segments[1].file;
  draft = await s.command({ action: 'motion', id: draft.id, segment: 1 });
  assert.equal(videos.length, 4, 'one move can be redone alone');
  assert.equal(await s.media(redone), null);
  assert.ok(draft.motion.file);

  const recording = { uri: seeds[1], kind: 'video', beat: draft.beats[1].id, label: 'Walkthrough', screen: true };
  const picture = { uri: seeds[2], kind: 'image', beat: draft.beats[1].id, label: 'Logo', screen: true };
  draft = await s.command({ action: 'save', id: draft.id, draft: { scenes: [recording, picture] } });
  assert.deepEqual(draft.scenes.map(x => x.screen), [true, undefined], 'only a video can be a screen recording');
  for (let i = 0; i < 5; i++) {
    draft = await s.command({ action: 'render', id: draft.id, draft: { revision: `pass ${i}` } });
  }
  const job = rendered[0];
  assert.deepEqual([job.backdrop.path, job.backdrop.seconds, job.backdrop.seeds.length], [join(dir, draft.motion.file), 23.9, 4]);
  assert.deepEqual(job.scenes.filter(x => x.kind === 'backdrop').map(x => draft.beats.findIndex(b => b.id === x.beat)), [1, 0, 2, 3],
    'the empty opening, finale and outro play the journey, and so does a still whose image is on the camera path');
  assert.deepEqual(job.scenes.filter(x => x.protectedDemo).map(x => [x.key, x.plain]), [[seeds[1], true]]);
  assert.equal(draft.render.note, 'pass 4');
  assert.deepEqual(draft.cuts.map(c => c.note), ['pass 3', 'pass 2', 'pass 1'], 'three earlier cuts are kept, newest first');
  assert.ok(await s.media(draft.cuts.at(-1).file));
  assert.equal(await s.media(rendered[0].out.split('/').at(-1)), null, 'the fourth-oldest cut is let go');
  draft = await s.command({ action: 'restore-cut', id: draft.id, file: draft.cuts[1].file });
  assert.deepEqual([draft.render.note, draft.cuts.map(c => c.note)], ['pass 2', ['pass 3', 'pass 4', 'pass 1']]);
  assert.ok(draft.render.restoredAt && draft.cuts.every(c => !c.restoredAt), 'a chosen earlier cut stays submittable');

  const copy = await s.command({ action: 'copy', id: draft.id });
  assert.notEqual(copy.id, draft.id);
  assert.equal(copy.title, 'New DVert · next');
  assert.deepEqual([copy.render, copy.cuts, copy.spend.runwayCredits, copy.motion.file], [null, [], 0, draft.motion.file]);
  const original = [draft.render.file, ...draft.cuts.map(c => c.file)];
  await s.command({ action: 'delete', id: draft.id });
  for (const file of original) assert.equal(await s.media(file), null);
  assert.ok(await s.media(copy.motion.file), 'the copy keeps the shared journey');
  await s.command({ action: 'delete', id: copy.id });
  assert.equal(await s.media(copy.motion.file), null, 'and it goes with the last draft that used it');
});

test('a target length guides the storyboard and stays within DVert limits', async t => {
  const { s, calls } = await studio(t);
  let draft = await s.command({ action: 'new', template: 'blank' });
  await assert.rejects(s.command({ action: 'save', id: draft.id, draft: { production: { ...draft.production, targetSeconds: 10 } } }), /length/);
  draft = await s.command({ action: 'script', id: draft.id, draft: { prompt: 'Debut Garden.', production: { ...draft.production, targetSeconds: 45 } } });
  assert.equal(draft.production.targetSeconds, 45);
  assert.match(JSON.parse(calls.at(-1).init.body).instructions, /totalling about 45 seconds \(never more than 120\)/);
});

test('credits are editable, name the AI tools actually used, and their style decides the art and the lettering', async t => {
  const { adCreditText, creditArtPrompt } = await import('../js/ad-credits.mjs');
  const { scenePrompt } = await import('../discord-bot/ad-studio.js');
  const people = [{ name: 'Vac', role: 'music' }];
  const voiced = { beats: [{ take: { file: 'a.mp3' } }, { take: { uri: 'ipfs://own' } }], scenes: [{ by: 'Runway for Jolly' }] };
  assert.equal(adCreditText({ collaborators: people }), 'music: Vac');
  assert.equal(adCreditText({ collaborators: people, ...voiced }), 'music: Vac  •  voice: ElevenLabs  •  visuals: Runway');
  assert.equal(adCreditText({ collaborators: people, beats: [{ take: { uri: 'ipfs://own' } }] }), 'music: Vac', 'an own recording is not ElevenLabs');
  assert.equal(adCreditText({ collaborators: people, production: { creditText: ' Made by the forest ' } }), 'Made by the forest');
  const draft = style => ({ collaborators: people, rollingCredits: true, production: { creditStyle: style, visualDirection: '' } });
  assert.match(scenePrompt(draft('readable'), null), /No text, letters/);
  assert.match(scenePrompt(draft('wild'), null), /"music: Vac" grow wild .* No other text/);
  assert.equal(creditArtPrompt({ ...draft('wild'), rollingCredits: false }), '', 'credits off keeps the art text-free');

  const rendered = [];
  const { s } = await studio(t, { burnCredits: async () => true,
    render: async options => { rendered.push(options); await writeFile(options.out, 'mp4');
    return { bytes: 3, seconds: 9, takeSeconds: {}, stem: false, plan: { D: 9, beats: [] } }; } });
  let ad = await s.command({ action: 'new', template: 'canopy' });
  ad = await s.command({ action: 'save', id: ad.id, draft: { production: { ...ad.production, creditStyle: 'untamed', creditText: 'Wild thanks' } } });
  assert.deepEqual([ad.production.creditStyle, ad.production.creditText], ['untamed', 'Wild thanks']);
  await s.command({ action: 'render', id: ad.id });
  assert.equal(rendered[0].creditsText, 'Wild thanks', 'the burned-in credits show in every style, even untamed');
  await assert.rejects(s.command({ action: 'save', id: ad.id, draft: { production: { ...ad.production, creditStyle: 'chaos' } } }), /credits/);
});

test('new drafts are neutral, legacy templates and retried creates do not duplicate, and archives restore after restart', async t => {
  const { s, make } = await studio(t);
  assert.equal((await s.inbox()).drafts.length, 0, 'opening does not create an ad');
  const first = await s.command({ action: 'new', requestId: 'request-one' });
  assert.equal(first.music, null);
  assert.deepEqual(first.collaborators, []);
  assert.equal(first.production.narratorBy, '');
  assert.equal(first.production.visualSeedUri, '');
  assert.equal((await s.command({ action: 'new', requestId: 'request-one' })).id, first.id);
  const canopy = await s.command({ action: 'new', template: 'canopy' });
  assert.equal((await s.command({ action: 'new', template: 'canopy' })).id, canopy.id);
  await s.command({ action: 'archive', id: canopy.id });
  const restarted = make();
  const archived = (await restarted.inbox()).drafts.find(d => d.id === canopy.id);
  assert.equal(archived.archived, true);
  assert.deepEqual(archived.beats, canopy.beats);
  await assert.rejects(restarted.command({ action: 'save', id: canopy.id }), /Restore/);
  assert.equal((await restarted.command({ action: 'restore', id: canopy.id })).archived, false);
});

test('migration corrects only the known misattribution and retains the first ad work', async t => {
  const { s, dir, make } = await studio(t);
  const old = await s.command({ action: 'new', template: 'canopy' });
  const withinArt = old.collaborators[1].files[1].uri;
  old.production.visualSeedUri = withinArt;
  old.collaborators[1].files.pop();
  old.collaborators[1].role = 'music';
  old.scenes = old.scenes.filter(scene => scene.uri !== withinArt);
  old.scenes[0] = { ...old.scenes[0], uri: withinArt, label: 'DecentCanopy art' };
  old.beats[1].take = { file: `${old.id}-12345678.mp3`, by: 'TheJollyLaMa' };
  old.render = { file: `${old.id}-87654321.mp4`, inputs: 'old-render' };
  await writeFile(join(dir, 'state.json'), JSON.stringify({ schemaVersion: 2, drafts: { [old.id]: old } }));
  const repaired = (await make().inbox()).drafts[0];
  const art = repaired.scenes.find(scene => scene.uri === withinArt);
  assert.equal(art.by, 'withinthevacuum');
  assert.equal(art.beat, repaired.beats.find(b => b.music === 'finale').id);
  assert.notEqual(repaired.production.visualSeedUri, withinArt);
  assert.equal(repaired.beats[1].take.file, old.beats[1].take.file);
  assert.equal(repaired.render.stale, true);
  assert.ok(repaired.collaborators[1].files.some(file => file.uri === withinArt));
  assert.equal((await make().inbox()).drafts[0].scenes.length, repaired.scenes.length, 'repair persists without another copy');
});

test('only legacy Canopy defaults migrate: CIDv0/v1, custom work, signed destinations and a one-time save', async t => {
  const { s, dir, make } = await studio(t);
  const { normalizeMediaCid } = await import('../discord-bot/media.js');
  const cid = 'QmSrWH6EcmXsPfjfTa99G3D2xCqgXWSyLK6o5B1m7Smu3A';
  const fresh = await s.command({ action: 'new', template: 'canopy' });
  const banner = fresh.production.visualSeedUri, [site, supporter] = fresh.adLinks;
  assert.equal(fresh.scenes[0].uri, banner);
  assert.ok(fresh.collaborators[0].files.some(f => f.uri === banner));
  assert.match(site.icon, /bafybeid7n2d6bnznsxqzqjfi6nsurs6wynes45oaedjnajpwuu3o7vxawm$/);
  assert.ok(supporter.icon.endsWith(cid));
  const old = structuredClone(fresh), label = 'DecentCanopy Supporter artwork';
  delete old.template;
  old.adLinks = [{ url: 'https://example.org/', label: 'My site' }];
  Object.assign(old.scenes[0], { uri: `ipfs://${cid}`, label });
  Object.assign(old.collaborators[0].files[1], { uri: `ipfs://${normalizeMediaCid(cid)}`, role: label });
  old.production.visualSeedUri = old.collaborators[0].files[1].uri;
  const custom = structuredClone(old), neutral = structuredClone(old);
  custom.id = 'abcd12340001'; custom.production.visualSeedUri = custom.scenes[1].uri;
  Object.assign(custom.scenes[0], { uri: custom.scenes[1].uri, label: 'Custom opening' });
  custom.adLinks = Array.from({ length: 7 }, (_, n) => ({ url: `https://example.org/${n}`, label: `Page ${n}` }));
  neutral.id = 'abcd12340002'; neutral.title = 'Different project with the same song';
  neutral.scenes = [neutral.scenes[0]]; neutral.collaborators = [];
  await writeFile(join(dir, 'state.json'), JSON.stringify({ schemaVersion: 3, drafts: {
    [old.id]: old, [custom.id]: custom, [neutral.id]: neutral,
  } }));
  const restarted = make(), drafts = (await restarted.inbox()).drafts;
  const repaired = drafts.find(d => d.id === old.id), kept = drafts.find(d => d.id === custom.id);
  assert.equal(repaired.production.visualSeedUri, banner);
  assert.equal(repaired.scenes[0].uri, banner);
  assert.deepEqual(repaired.collaborators, fresh.collaborators);
  assert.deepEqual(repaired.scenes.slice(1), old.scenes.slice(1));
  assert.deepEqual(repaired.adLinks, [...old.adLinks, site, supporter]);
  assert.equal(kept.production.visualSeedUri, custom.production.visualSeedUri);
  assert.deepEqual(kept.scenes, custom.scenes);
  assert.deepEqual(kept.collaborators, custom.collaborators);
  assert.deepEqual(kept.adLinks, [...custom.adLinks, supporter], 'never displace a director’s existing links');
  assert.deepEqual(drafts.find(d => d.id === neutral.id), neutral);
  await restarted.command({ action: 'save', id: old.id, draft: { adLinks: [] } });
  assert.deepEqual((await make().inbox()).drafts.find(d => d.id === old.id).adLinks, [], 'intentionally removed buttons stay removed');
});

test('delivery controls affect new takes and retain their owner; blank credits and contribution terms are preserved', async t => {
  const { s, calls, make } = await studio(t);
  let ad = await s.command({ action: 'new', template: 'canopy' });
  ad = await s.command({ action: 'voice', id: ad.id, beatId: ad.beats[1].id, draft: {
    production: { ...ad.production, narrationStyle: 'playful', voice: { voiceId: 'clonedvoice01', speed: 1, stability: 0.5, style: 0.45 } },
    collaborators: ad.collaborators.map(person => ({ ...person, terms: 'Fee to agree; no payment yet' })),
  } });
  assert.equal(JSON.parse(calls.find(c => c.url.includes('/text-to-speech/')).init.body).voice_settings.style, 0.45);
  assert.equal(ad.beats[1].take.contributor.wallet, ad.collaborators[0].wallet);
  assert.equal((await make().voices())[0].contributor.name, 'TheJollyLaMa');
  const { normalizeAdCredits, adCreditText } = await import('../js/ad-credits.mjs');
  assert.equal(normalizeAdCredits({ collaborators: ad.collaborators, rolling: true }).collaborators[0].terms, 'Fee to agree; no payment yet');
  assert.equal(adCreditText({ title: 'Next week', collaborators: [], production: { creditText: '   ' } }), 'Made with DVert Ad Studio · Next week');
  const beats = ad.beats.map(b => ({ ...b, take: undefined }));
  ad = await s.command({ action: 'save', id: ad.id, draft: { production: { ...ad.production, narratorBy: 'Someone else' }, beats } });
  assert.equal(ad.beats[1].take.by, 'TheJollyLaMa', 'selecting a new narrator cannot claim an earlier take');
  await assert.rejects(s.command({ action: 'voice', id: ad.id, beatId: ad.beats[1].id }), /Add the narrator/);
});

test('public art matches Base project tags, retains attribution and fails explicitly when sources are unavailable', async () => {
  const { buildAdArtLibrary, matchAdArt, loadAdArtLibrary } = await import('../js/ad-art-library.mjs');
  const uri = 'ipfs://QmSrWH6EcmXsPfjfTa99G3D2xCqgXWSyLK6o5B1m7Smu3A';
  const token = { chainId: 8453, totalMinted: '10', image: uri, creator: owner.address, tokenId: '79',
    projects: [{ name: 'DecentCanopy', repo: 'TheJollyLaMa/DecentCanopy' }], metadataStatus: 'stale' };
  const library = buildAdArtLibrary({ tokens: [token, { ...token, chainId: 10 }], chains: { 8453: { status: 'partial' } } },
    { projects: [{ repo: 'TheJollyLaMa/DecentCanopy', tags: ['pinning', 'referrals'] }] },
    { creators: [{ record: { consent: true, wallet: owner.address, name: 'Jolly', projects: [{
      name: 'DecentCanopy', repositories: ['https://github.com/TheJollyLaMa/DecentCanopy'],
      image: 'https://thejollylama.github.io/DecentCanopy/assets/favicon.png', description: 'A forest of connected creations',
    }, {
      name: 'Untrusted image host', repositories: ['https://github.com/TheJollyLaMa/DecentCanopy'],
      image: 'http://127.0.0.1/private.png',
    }] } }] });
  assert.equal(library.assets.length, 2);
  assert.equal(library.assets[1].url, 'https://thejollylama.github.io/DecentCanopy/assets/favicon.png');
  assert.equal(matchAdArt(library.assets, 'Invite creators into DecentCanopy')[0].name, 'Jolly');
  assert.equal(matchAdArt(library.assets, 'Our new pinning campaign')[0].wallet, owner.address);
  assert.deepEqual(matchAdArt(library.assets, 'An unrelated jazz concert'), []);
  assert.match(library.warning, /partial/);
  await assert.rejects(loadAdArtLibrary(async () => new Response('', { status: 503 })), /Artwork source .* unavailable \(503\)/);
});

test('project art manifests persist with the draft and do not leak into the next production', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-art-library-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { createAdStudio } = await import('../discord-bot/ad-studio.js');
  const studio = createAdStudio({ dir });
  const ad = await studio.command({ action: 'new' });
  const projectArt = { source: 'garden.eth', uri: '', manifest: {
    format: 'decent-project-art', version: 1, project: { name: 'Garden', ens: 'garden.eth' }, style: 'Keep the logo intact.',
    assets: [{ uri: 'ipfs://QmSrWH6EcmXsPfjfTa99G3D2xCqgXWSyLK6o5B1m7Smu3A/logo.png', name: 'Artist', label: 'Logo' }],
  } };
  await studio.command({ action: 'save', id: ad.id, draft: { projectArt } });
  const restored = (await createAdStudio({ dir }).inbox()).drafts[0];
  assert.equal(restored.projectArt.manifest.assets[0].uri, projectArt.manifest.assets[0].uri);
  assert.equal((await studio.command({ action: 'new' })).projectArt, undefined);
  await assert.rejects(studio.command({ action: 'save', id: ad.id,
    draft: { projectArt: { ...projectArt, manifest: { ...projectArt.manifest, version: 99 } } } }), /Unsupported/);
});

test('Supporter holders get their own Studio: own drafts and voices, a weekly AI budget, strangers refused', { timeout: 20000 }, async t => {
  const { createWorkerRequestHandler } = await import('../discord-bot/ipfs-worker.js');
  const { buildAdStudioAdminMessage, createStudioPass, AD_STUDIO_PASS } = await import('../discord-bot/ad-studio.js');
  const holder = Wallet.createRandom();
  const { s } = await studio(t, { weeklyCapUsd: 0.001 });
  const asked = [];
  let bought = false, offline = false;
  const member = createStudioPass({ balanceOf: async (wallet, id) => {
    asked.push(id);
    if (offline) throw new Error('rpc down');
    if (bought && wallet === stranger.address.toLowerCase() && id === '73') return 1n;
    return wallet === holder.address.toLowerCase() && id === '75' ? 2n : 0n;
  } });
  assert.equal(await member(AD_STUDIO_PASS.wallets[0]), true, 'withinthevacuum is allowed by wallet');
  assert.equal(await createStudioPass({ balanceOf: async () => { throw new Error('rpc down'); } })(holder.address), false);
  const server = http.createServer(createWorkerRequestHandler({ ownerWallet: owner.address, allowedOrigins: [ORIGIN], adStudio: s,
    adStudioMember: member }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const base = `http://127.0.0.1:${server.address().port}/api/ad-studio`;
  const send = body => fetch(base, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const signed = async wallet => {
    const issuedAt = new Date().toISOString();
    return { address: wallet.address, issuedAt,
      signature: await wallet.signMessage(buildAdStudioAdminMessage({ address: wallet.address, origin: ORIGIN, issuedAt })) };
  };
  const access = async wallet => (await (await fetch(`${base}/access?wallet=${wallet.address}`)).json()).member;
  assert.deepEqual([await access(owner), await access(holder), await access(stranger)], [true, true, false]);
  assert.equal((await send({ action: 'inbox', ...await signed(stranger) })).status, 403);
  bought = true;
  assert.equal(await access(stranger), false, 'the original negative membership is cached');
  const recheck = () => fetch(`${base}/access?wallet=${stranger.address}&fresh=1`);
  offline = true;
  assert.equal((await recheck()).status, 503, 'an unavailable Base provider is not evidence of nonmembership');
  offline = false;
  assert.deepEqual(await (await recheck()).json(), { member: true, fresh: true });
  assert.equal(await access(stranger), true, 'the fresh purchase result replaced the negative cache');

  const ownerDraft = await s.command({ action: 'new', template: 'blank' });
  const mine = await (await send({ action: 'new', template: 'blank', ...await signed(holder) })).json();
  const session = mine.session;
  assert.equal(mine.draft.ownerWallet, holder.address.toLowerCase());
  assert.deepEqual(mine.inbox.drafts.map(d => d.id), [mine.draft.id], 'a holder sees only their own ads');
  assert.equal(mine.inbox.balances, null);
  assert.deepEqual(mine.inbox.budget, { capUsd: 0.001, spentUsd: 0, resetsAt: null });
  assert.match((await (await send({ action: 'save', id: ownerDraft.id, draft: { title: 'mine now' }, session })).json()).error, /Unknown ad draft/);
  assert.equal((await s.inbox()).drafts.length, 2, 'the owner sees every ad');
  assert.deepEqual((await (await send({ action: 'voices', session })).json()).voices, [], 'the owner’s cloned voices are not offered');
  await send({ action: 'save', id: mine.draft.id, draft: { production: { ...mine.draft.production,
    voice: { ...mine.draft.production.voice, voiceId: 'clonedvoice01' } } }, session });
  assert.match((await (await send({ action: 'voice', id: mine.draft.id, beatId: 'all', session })).json()).error, /your own reading/);

  await send({ action: 'save', id: mine.draft.id, draft: { prompt: 'A forest opens.' }, session });
  const scripted = await (await send({ action: 'script', id: mine.draft.id, session })).json();
  assert.ok(scripted.inbox.budget.spentUsd > 0 && scripted.inbox.budget.resetsAt);
  assert.match((await (await send({ action: 'script', id: mine.draft.id, session })).json()).error, /weekly AI budget is used up/);
  assert.equal((await send({ action: 'save', id: mine.draft.id, draft: { title: 'Still editable' }, session })).status, 200);
  assert.ok((await s.command({ action: 'script', id: ownerDraft.id, draft: { prompt: 'Owner ad.' } })).beats.length, 'the owner has no cap');
});
