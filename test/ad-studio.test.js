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
  assert.match(draft.script, /“Wonderful” by withinthevacuum/);
  assert.ok(draft.script.trim().split(/\s+/).length <= 80);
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
