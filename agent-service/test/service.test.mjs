import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Wallet } from 'ethers';
import { SiweMessage } from 'siwe';
import { createAgentServer, loadSettings } from '../server.mjs';
import { directory, readHandoff, isApproved } from '../handoff.mjs';
import { askModel, retrieveSources, modelContext, ModelFailure } from '../model.mjs';
import { DatabaseSync } from 'node:sqlite';

async function fixture(t, options = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'dbusker-test-'));
  const wallet = Wallet.createRandom(), other = Wallet.createRandom();
  const settings = { ...loadSettings({
    DBUSKER_SITE_URL: 'http://localhost:8080', DBUSKER_ENABLED: 'true', OPENAI_API_KEY: 'test-not-a-key',
    DBUSKER_STATE_FILE: path.join(dir, 'state.sqlite'), DBUSKER_ACCESS_FILE: path.join(dir, 'access.json'),
    DBUSKER_APPROVAL_FILE: path.join(dir, 'approval.json'),
  }), ...options.settings };
  writeFileSync(settings.accessFile, JSON.stringify({ enabled: true, wallets: [wallet.address, other.address] }));
  writeFileSync(settings.approvalFile, JSON.stringify({ digest: readHandoff().digest,
    reviewer: 'offline test only', approvedAt: new Date().toISOString() }));
  const calls = [];
  const logs = [];
  const modelCall = options.modelCall || (async input => {
    calls.push(input);
    return { answer: `Answer to ${input.messages.at(-1).content}`, abstained: false, review: 'ready',
      sources: [{ id: input.sources[0].id, file: input.sources[0].file, line: input.sources[0].line, url: input.sources[0].url }] };
  });
  let time = Date.now();
  const server = createAgentServer(settings, { modelCall, ...(options.chainRead ? { chainRead: options.chainRead } : {}),
    profileIdentity: options.profileIdentity, identityFetch: options.identityFetch,
    ...(options.billingFetch ? { billingFetch: options.billingFetch } : {}),
    ...(options.musicRead ? { musicRead: options.musicRead } : {}),
    opportunitiesRead: options.opportunitiesRead || (async () => ({
      id: 'live-opportunities-test', kind: 'live-opportunities', file: 'Live earning opportunities',
      line: 1, url: 'https://decentbusking.onrender.com/api/promotions', text: '{"status":"available"}',
    })),
    now: () => time, logger: { error: message => logs.push(message) } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });
  async function request(route, data, credential, method = 'POST', origin = settings.origin) {
    const response = await fetch(`${base}${route}`, {
      method, headers: { Origin: origin, 'Content-Type': 'application/json',
        ...(credential ? { Authorization: `Bearer ${credential}` } : {}) },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    return { status: response.status, body: await response.json() };
  }
  async function login(who = wallet) {
    const challenge = await request('/challenge', { address: who.address, chainId: 8453 });
    assert.equal(challenge.status, 200);
    const message = challenge.body.message;
    const signature = await who.signMessage(message);
    const response = await request('/session', { message, signature });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return { ...response.body, message, signature };
  }
  return { dir, settings, server, base, wallet, other, calls, logs, request, login,
    advance: ms => { time += ms; },
    access: value => writeFileSync(settings.accessFile, JSON.stringify(value)) };
}

test('pilot fails closed when disabled or handoff is not approved', async t => {
  const f = await fixture(t, { settings: { enabled: false } });
  assert.equal((await f.request('/challenge', { address: f.wallet.address, chainId: 8453 })).status, 503);
  f.settings.enabled = true;
  writeFileSync(f.settings.approvalFile, '{"digest":"outdated"}');
  assert.equal((await f.request('/challenge', { address: f.wallet.address, chainId: 8453 })).status, 503);
  assert.equal(f.calls.length, 0);
});

test('a forwarded private invitation accepts only the current signer and revokes existing sessions and challenges', async t => {
  let link;
  const f = await fixture(t, { profileIdentity: wallet => link?.wallets.includes(wallet)
    ? link : { originWallet: wallet, currentWallet: wallet, wallets: [wallet] } });
  const old = f.wallet.address.toLowerCase(), fresh = f.other.address.toLowerCase();
  f.access({ enabled: true, wallets: [old] });
  const signed = await f.login();
  const outstanding = await f.request('/challenge', { address: old, chainId: 8453 });
  const oldSignature = await f.wallet.signMessage(outstanding.body.message);
  link = { originWallet: old, currentWallet: fresh, wallets: [old, fresh] };
  assert.equal((await f.request('/invitation', { address: old, chainId: 8453 })).body.invited, false);
  assert.equal((await f.request('/challenge', { address: old, chainId: 8453 })).status, 403);
  assert.equal((await f.request('/session', { message: outstanding.body.message, signature: oldSignature })).status, 403);
  assert.equal((await f.request('/usage', null, signed.token, 'GET')).status, 403);
  const migrated = await f.login(f.other);
  assert.equal(migrated.wallet, fresh);
  assert.equal((await f.request('/reviews', null, migrated.token, 'GET')).status, 200);
  f.access({ enabled: true, wallets: [] });
  assert.equal((await f.request('/usage', null, migrated.token, 'GET')).status, 403);
});

test('configured identity service failure never falls back to a raw invitation', async t => {
  let response = Response.json({ error: 'restoring' }, { status: 503 });
  const f = await fixture(t, { settings: { profileIdentityUrl: 'https://worker.example/api/wallet-migration/identity' },
    identityFetch: async (url, options) => {
      assert.equal(url.origin, 'https://worker.example');
      assert.equal(options.cache, 'no-store');
      assert.equal(options.redirect, 'error');
      return response;
    } });
  const body = { address: f.wallet.address, chainId: 8453 };
  assert.equal((await f.request('/challenge', body)).status, 503);
  response = Response.json({ currentWallet: f.wallet.address, wallets: [] });
  assert.equal((await f.request('/invitation', body)).status, 503);
});

test('address-only sessions do not expose or capture private review records', async t => {
  const f = await fixture(t);
  const signed = await f.login();
  const previous = await f.request('/chat', { message: f.wallet.address.slice(2), consent: true }, signed.token);
  assert.ok(previous.body.captured?.id);

  f.settings.accessMode = 'address-only';
  const challenge = await f.request('/challenge', { address: f.wallet.address, chainId: 8453 });
  assert.equal(challenge.body.accessMode, 'address-only');
  const session = await f.request('/session', { message: challenge.body.message });
  assert.equal(session.status, 200);
  assert.equal(session.body.capabilities.reviews, false);
  assert.equal(session.body.usage, undefined);
  assert.equal((await f.request('/session', { message: challenge.body.message })).status, 401);
  assert.equal((await f.request('/reviews', null, session.body.token, 'GET')).status, 403);
  assert.equal((await f.request('/usage', null, session.body.token, 'GET')).status, 403);
  assert.equal((await f.request(`/review/${previous.body.captured.id}`, null, session.body.token, 'DELETE')).status, 403);
  const unknown = await f.request('/chat', { message: f.other.address.slice(2) }, session.body.token);
  assert.equal(unknown.status, 200);
  assert.equal(unknown.body.captured, undefined);
  assert.doesNotMatch(unknown.body.answer, /noted|saved/i);

  const db = new DatabaseSync(f.settings.stateFile, { readOnly: true });
  assert.equal(db.prepare('SELECT count(*) AS count FROM shared_reviews').get().count, 1);
  db.close();
  f.access({ enabled: true, wallets: [f.other.address] });
  assert.equal((await f.request('/chat', { message: 'Explain playlists' }, session.body.token)).status, 403);
});

test('budget endpoint requires a session and returns only configured project totals', async t => {
  const f = await fixture(t, { settings: { billingKey: 'test-key', billingProject: 'proj_test', monthlyBudget: 50 },
    billingFetch: async (url, init) => {
      assert.equal(new URL(url).searchParams.get('project_ids[]'), 'proj_test');
      assert.equal(init.headers.Authorization, 'Bearer test-key');
      return Response.json({ data: [{ results: [{ project_id: 'proj_test', amount: { currency: 'usd', value: 2 } }] }],
        has_more: false, next_page: null });
    } });
  assert.equal((await f.request('/budget', null, null, 'GET')).status, 401);
  const session = await f.login();
  const response = await f.request('/budget', null, session.token, 'GET');
  assert.equal(response.status, 200);
  assert.equal(response.body.spent, 2);
  assert.equal(response.body.monthlyBudget, 50);
  assert.equal(JSON.stringify(response.body).includes('test-key'), false);
});

test('wallet accounting counts both Balanced passes, exposes only self totals and retains no exchanges automatically', async t => {
  let count = 0;
  const f = await fixture(t, { modelCall: async input => {
    count++;
    return { ...candidate(input, count === 1 ? 'needs_deeper_review' : 'ready'),
      usage: { inputTokens: 100, outputTokens: 20 } };
  } });
  const session = await f.login(), other = await f.login(f.other);
  assert.equal(session.usage.calls, 0);
  assert.equal((await f.request('/usage', null, null, 'GET')).status, 401);
  const answer = await f.request('/chat', { message: 'Explain playlist payments', consent: true }, session.token);
  assert.equal(answer.status, 200);
  assert.equal(answer.body.exchangeId.length, 64);
  const usage = (await f.request('/usage', null, session.token, 'GET')).body;
  assert.equal(usage.calls, 2);
  assert.equal(usage.inputTokens, 200);
  assert.equal(usage.outputTokens, 40);
  assert.equal(usage.usageMissing, 0);
  assert.equal((await f.request('/usage', null, other.token, 'GET')).body.calls, 0);
  assert.deepEqual((await f.request('/reviews', null, session.token, 'GET')).body.reviews, []);
  const db = new DatabaseSync(f.settings.stateFile, { readOnly: true });
  try { assert.equal(db.prepare('SELECT count(*) AS n FROM shared_reviews').get().n, 0); }
  finally { db.close(); }
});

test('only an explicitly approved server-held exchange is shared, owner-deleted and expired', async t => {
  const f = await fixture(t), session = await f.login(), other = await f.login(f.other);
  const answer = await f.request('/chat', { message: 'Explain playlists', consent: true }, session.token);
  const exchangeId = answer.body.exchangeId;
  assert.equal((await f.request('/review', { exchangeId }, session.token)).status, 400);
  assert.equal((await f.request('/review', { exchangeId, consent: true }, other.token)).status, 409);
  assert.equal((await f.request('/review', { exchangeId, consent: true, answer: 'FORGED' }, session.token)).status, 200);
  const db = new DatabaseSync(f.settings.stateFile, { readOnly: true });
  try {
    const stored = JSON.parse(db.prepare('SELECT exchange FROM shared_reviews').get().exchange);
    assert.equal(stored.answer, answer.body.answer);
    assert.equal(stored.question, 'Explain playlists');
    assert.equal(stored.messages, undefined);
  } finally { db.close(); }
  assert.equal((await f.request(`/review/${exchangeId}`, null, other.token, 'DELETE')).status, 404);
  assert.equal((await f.request(`/review/${exchangeId}`, null, session.token, 'DELETE')).status, 200);
  await f.request('/review', { exchangeId, consent: true }, session.token);
  f.advance(30 * 24 * 60 * 60 * 1000);
  const fresh = await f.login();
  assert.deepEqual((await f.request('/reviews', null, fresh.token, 'GET')).body.reviews, []);
});

test('questions DBusker cannot answer are captured for steward review, owner-visible and deletable', async t => {
  const f = await fixture(t, { modelCall: async input => ({ answer: "I don't know that one yet; I've flagged it for the steward.",
    abstained: true, review: 'insufficient_evidence', sources: [], usage: { inputTokens: 10, outputTokens: 5 } }) });
  const session = await f.login(), other = await f.login(f.other);
  const answer = await f.request('/chat', { message: 'Explain playlist payments', consent: true }, session.token);
  assert.equal(answer.status, 200);
  assert.equal(answer.body.abstained, true);
  assert.equal(answer.body.captured.id, answer.body.exchangeId);
  const none = await f.request('/chat', { message: Wallet.createRandom().address.slice(2), consent: true }, (await f.login()).token);
  assert.equal(none.body.routing.attempts, 0);
  assert.match(none.body.answer, /I don't know that one yet/);
  assert.ok(none.body.captured);
  const reviews = (await f.request('/reviews', null, session.token, 'GET')).body.reviews;
  assert.deepEqual(reviews.map(review => review.kind), ['unknown', 'unknown']);
  assert.deepEqual((await f.request('/reviews', null, other.token, 'GET')).body.reviews, []);
  const db = new DatabaseSync(f.settings.stateFile, { readOnly: true });
  try {
    const stored = db.prepare('SELECT exchange FROM shared_reviews').all().map(row => JSON.parse(row.exchange));
    assert.deepEqual(stored.map(row => row.capture), ['unknown', 'unknown']);
    assert.ok(stored.some(row => row.question === 'Explain playlist payments'));
    assert.ok(stored.every(row => row.messages === undefined));
  } finally { db.close(); }
  assert.equal((await f.request(`/review/${answer.body.exchangeId}`, null, session.token, 'DELETE')).status, 200);
  assert.equal((await f.request('/reviews', null, session.token, 'GET')).body.reviews.length, 1);
});

test('failed provider calls count once for the signed-in wallet including known usage', async t => {
  const f = await fixture(t, { modelCall: async () => {
    throw new ModelFailure('output_limit', undefined, { inputTokens: 123, outputTokens: 800 });
  } });
  const session = await f.login();
  await f.request('/chat', { message: 'Explain playlists', consent: true }, session.token);
  const usage = (await f.request('/usage', null, session.token, 'GET')).body;
  assert.equal(usage.calls, 1);
  assert.equal(usage.failed, 1);
  assert.equal(usage.inputTokens, 123);
  assert.equal(usage.outputTokens, 800);
  assert.equal(usage.usageMissing, 0);
});

test('chain evidence is opt-in configuration, authenticated, cancellable and precedes model evidence', async t => {
  const reads = [];
  const f = await fixture(t, { settings: { chainEnabled: true }, chainRead: async (intent, { signal }) => {
    assert.ok(signal instanceof AbortSignal);
    reads.push(intent);
    return { id: 'chain-offline', kind: 'chain', file: 'Base wallet earnings evidence', line: 1,
      url: `https://basescan.org/address/${intent.address}`, text: '{"scope":"verified subset"}' };
  } });
  const session = await f.login();
  assert.equal((await f.request('/chat', { message: 'When was I last paid?', consent: false }, session.token)).status, 400);
  assert.equal(reads.length, 0);
  const result = await f.request('/chat', { message: 'When was I last paid?', consent: true }, session.token);
  assert.equal(result.status, 200);
  assert.deepEqual(reads[0], { kind: 'wallet', address: f.wallet.address.toLowerCase() });
  assert.equal(f.calls[0].sources[0].kind, 'chain');
  assert.ok(result.body.sources.some(source => source.id === 'chain-offline' && !Object.hasOwn(source, 'text')));
  assert.match(f.calls[0].instructions, /latest verified indexed payment/);
  assert.ok(!JSON.stringify(readState(f.settings.stateFile)).includes(f.wallet.address.toLowerCase()));
  const named = await f.request('/chat', { message: 'When was José last paid?', consent: true }, session.token);
  assert.match(named.body.answer, /Names alone/);
  assert.equal(reads.length, 1, 'No wallet identity guessed from a name');
  f.settings.chainEnabled = false;
  await f.request('/chat', { message: 'How much have I been paid?', consent: true }, session.token);
  assert.equal(reads.length, 1);
});

test('chain lookup failure is not sent to model as zero income and consumes no provider budget', async t => {
  const f = await fixture(t, { settings: { chainEnabled: true }, chainRead: async () => {
    throw Object.assign(new Error('Public chain evidence is unavailable.'), { status: 503 });
  } });
  const session = await f.login();
  const result = await f.request('/chat', { message: 'How much have I earned?', consent: true }, session.token);
  assert.equal(result.status, 503);
  assert.match(result.body.error, /unavailable/);
  assert.equal(f.calls.length, 0);
  assert.equal(readState(f.settings.stateFile).calls, 0);
});

test('only invited Base wallets with valid one-time signatures get sessions', async t => {
  const f = await fixture(t);
  const stranger = Wallet.createRandom();
  assert.equal((await f.request('/challenge', { address: stranger.address, chainId: 8453 })).status, 403);
  assert.equal((await f.request('/challenge', { address: f.wallet.address, chainId: 1 })).status, 400);
  assert.equal((await f.request('/challenge', { address: 'invalid', chainId: 8453 })).status, 400);
  const signed = await f.login();
  assert.equal((await f.request('/session', { message: signed.message, signature: signed.signature })).status, 401);
  const challenge = await f.request('/challenge', { address: f.wallet.address, chainId: 8453 });
  const badSignature = await f.other.signMessage(challenge.body.message);
  assert.equal((await f.request('/session', { message: challenge.body.message, signature: badSignature })).status, 401);
});

test('invitation visibility check returns no roster or credentials and does not authorize chat', async t => {
  const f = await fixture(t);
  const address = f.wallet.address;
  const invited = await f.request('/invitation', { address, chainId: 8453 });
  assert.equal(invited.status, 200);
  assert.deepEqual(invited.body, { invited: true, accessMode: 'signed' });
  assert.deepEqual((await f.request('/invitation', { address: Wallet.createRandom().address, chainId: 8453 })).body,
    { invited: false, accessMode: 'signed' });
  assert.deepEqual((await f.request('/invitation', { address, chainId: 1 })).body, { invited: false, accessMode: 'signed' });
  assert.equal((await f.request('/invitation', { address: 'invalid', chainId: 8453 })).status, 400);
  assert.equal((await f.request('/invitation', { address, chainId: 8453 }, null, 'POST', 'https://evil.example')).status, 403);
  assert.equal((await f.request('/chat', { message: 'Hello', consent: true })).status, 401);
  f.access({ enabled: true, wallets: [] });
  assert.deepEqual((await f.request('/invitation', { address, chainId: 8453 })).body, { invited: false, accessMode: 'signed' });
  f.access({ enabled: false, wallets: [address] });
  assert.equal((await f.request('/invitation', { address, chainId: 8453 })).status, 503);
  assert.equal(f.calls.length, 0);
});

test('wrong domain, expired challenges, and expired sessions are rejected', async t => {
  const f = await fixture(t);
  const session = await f.login();
  const challenge = await f.request('/challenge', { address: f.wallet.address, chainId: 8453 });
  const wrong = new SiweMessage(challenge.body.message);
  wrong.domain = 'evil.example';
  const message = wrong.prepareMessage();
  assert.equal((await f.request('/session', { message, signature: await f.wallet.signMessage(message) })).status, 401);
  const expired = await f.request('/challenge', { address: f.wallet.address, chainId: 8453 });
  f.advance(5 * 60_000 + 1);
  assert.equal((await f.request('/session', { message: expired.body.message,
    signature: await f.wallet.signMessage(expired.body.message) })).status, 401);
  f.advance(10 * 60_000);
  assert.equal((await f.request('/chat', { message: 'Hello', consent: true }, session.token)).status, 401);
});

test('direct API access requires origin, session and explicit consent', async t => {
  const f = await fixture(t);
  const session = await f.login();
  assert.equal((await f.request('/chat', { message: 'hello', consent: true })).status, 401);
  assert.equal((await f.request('/chat', { message: 'hello', consent: true }, session.token, 'POST', 'https://evil.example')).status, 403);
  assert.equal((await f.request('/chat', { message: 'hello' }, session.token)).status, 400);
  assert.equal((await f.request('/chat', { message: 'x'.repeat(2001), consent: true }, session.token)).status, 400);
  assert.equal(f.calls.length, 0);
});

test('music questions use live public evidence; ordinary questions do not', async t => {
  let musicReads = 0;
  const f = await fixture(t, {
    musicRead: async () => {
      musicReads++;
      return [
        { id: 'live-music-test', kind: 'live-music', file: 'Live DecentBusking music catalog',
          line: 1, url: 'https://decentbusking.onrender.com/api/nfts?offset=0&limit=25',
          text: '{"newestTracks":[{"title":"Truckin"}]}' },
        { id: 'live-radio-test', kind: 'live-music', file: 'Live DecentBusking radio now-playing',
          line: 1, url: 'https://decentbusking.onrender.com/api/radio',
          text: '{"nowPlaying":{"title":"China Cat Rider"}}' },
      ];
    },
    modelCall: async input => {
      const liveSources = input.sources.filter(item => item.kind === 'live-music');
      const citations = input.messages.at(-1).content.includes('latest songs') ? liveSources : [input.sources[0]];
      if (input.messages.at(-1).content.includes('latest songs')) assert.equal(citations.length, 2);
      return { answer: 'The current catalog and radio data are available.', abstained: false, review: 'ready',
        sources: citations.map(source => ({ id: source.id, file: source.file, line: source.line, url: source.url })) };
    },
  });
  const session = await f.login();
  const response = await f.request('/chat', {
    message: 'What are the latest songs and albums on the radio?', consent: true,
  }, session.token);
  assert.equal(response.status, 200);
  assert.equal(response.body.sources[0].file, 'Live DecentBusking music catalog');
  assert.equal(response.body.sources[1].file, 'Live DecentBusking radio now-playing');
  assert.equal(musicReads, 1);

  const other = await f.login(f.other);
  const ordinary = await f.request('/chat', { message: 'How do payroll funds work?', consent: true }, other.token);
  assert.equal(ordinary.status, 200);
  assert.equal(musicReads, 1);
});

test('Supporter and earning questions and follow-ups use fresh opportunities, not the personal payment-history reader', async t => {
  const reads = [];
  let chainReads = 0;
  const f = await fixture(t, { settings: { chainEnabled: true },
    chainRead: async () => { chainReads++; throw new Error('Not a payment-history question'); },
    opportunitiesRead: async options => {
      reads.push(options);
      return { id: 'opportunities', kind: 'live-opportunities', file: 'Current earning opportunities',
        line: 1, url: 'https://decentbusking.onrender.com/api/promotions', text: '{"observedAt":"fresh"}' };
    } });
  const session = await f.login();
  for (const message of ['How can I get a Supporter dNFT on DecentBusking?',
    'Where can I earn some money this week?', 'Which one should I join?']) {
    const response = await f.request('/chat', { message, consent: true }, session.token);
    assert.equal(response.status, 200);
    assert.equal(f.calls.at(-1).sources[0].kind, 'live-opportunities');
    assert.match(f.calls.at(-1).instructions, /Upcoming campaigns are preparation opportunities/);
  }
  assert.equal(reads.length, 3);
  assert.equal(reads[0].wallet, f.wallet.address.toLowerCase());
  assert.equal(reads[0].verified, true);
  assert.equal(chainReads, 0);
  await f.request('/chat', { message: 'How do I change my avatar?', consent: true }, session.token);
  assert.equal(reads.length, 3);
  assert.doesNotMatch(f.calls.at(-1).instructions, /Upcoming campaigns are preparation opportunities/);
});

test('unavailable live earning evidence makes no model call or fabricated current recommendation', async t => {
  const f = await fixture(t, { opportunitiesRead: async () => {
    throw Object.assign(new Error('Live earning opportunities are temporarily unavailable'), { status: 503 });
  } });
  const session = await f.login();
  const response = await f.request('/chat', { message: 'Where can I earn today?', consent: true }, session.token);
  assert.equal(response.status, 503);
  assert.match(response.body.error, /temporarily unavailable/);
  assert.equal(f.calls.length, 0);
});

test('music questions fail closed when live services are unavailable', async t => {
  let modelCalls = 0;
  const f = await fixture(t, { musicRead: async () => { throw new Error('private upstream details'); },
    modelCall: async () => { modelCalls++; throw new Error('must not run'); } });
  const session = await f.login();
  const response = await f.request('/chat', { message: 'What is playing now?', consent: true }, session.token);
  assert.equal(response.status, 503);
  assert.match(response.body.error, /Live music details are temporarily unavailable/);
  assert.equal(modelCalls, 0);
  assert.doesNotMatch(f.logs.join('\n'), /private upstream details/);
});

test('conversations stay isolated and clearing a session destroys its history', async t => {
  const f = await fixture(t);
  const a = await f.login(), b = await f.login(f.other);
  assert.equal((await f.request('/chat', { message: 'my private question about playlists', consent: true }, a.token)).status, 200);
  assert.equal((await f.request('/chat', { message: 'another visitor asks about playlists', consent: true }, b.token)).status, 200);
  assert.equal(f.calls[1].messages.length, 1);
  assert.ok(!JSON.stringify(f.calls[1].messages).includes('my private question'));
  await f.request('/chat', { message: 'follow up', consent: true }, a.token);
  assert.equal(f.calls[2].messages.length, 3);
  assert.equal((await f.request('/session', null, a.token, 'DELETE')).status, 200);
  assert.equal((await f.request('/chat', { message: 'again', consent: true }, a.token)).status, 401);
  assert.ok(!f.logs.join('\n').includes('my private question'));
});

test('revocation and kill switch deny existing sessions immediately', async t => {
  const f = await fixture(t);
  const a = await f.login();
  f.access({ enabled: true, wallets: [] });
  assert.equal((await f.request('/chat', { message: 'hello', consent: true }, a.token)).status, 403);
  f.access({ enabled: false, wallets: [f.wallet.address] });
  assert.equal((await f.request('/challenge', { address: f.wallet.address, chainId: 8453 })).status, 503);
  assert.equal(f.calls.length, 0);
});

const openWindow = (extra = {}) => ({ openUntil: Date.now() + 600_000, openWalletCalls: 2, openTotalCalls: 3, ...extra });

test('an open window admits any current Base wallet with a capped allowance, then closes itself', async t => {
  const f = await fixture(t, { settings: openWindow() });
  const [a, b] = [await f.login(Wallet.createRandom()), await f.login(Wallet.createRandom())];
  const stranger = Wallet.createRandom().address;
  const visible = await f.request('/invitation', { address: stranger, chainId: 8453 });
  assert.equal(visible.body.invited, true);
  assert.equal(visible.body.openUntil, new Date(f.settings.openUntil).toISOString());
  assert.equal((await f.request('/invitation', { address: stranger, chainId: 1 })).body.invited, false);
  const ask = (session, question) => f.request('/chat', { message: question, consent: true }, session.token);
  assert.equal((await ask(a, 'first playlist question')).status, 200);
  assert.equal((await ask(a, 'second playlist question')).status, 200);
  const personal = await ask(a, 'third playlist question');
  assert.equal(personal.status, 429);
  assert.match(personal.body.error, /open period/);
  assert.equal((await ask(b, 'first playlist question')).status, 200);
  const shared = await ask(b, 'second playlist question');
  assert.equal(shared.status, 429);
  assert.match(shared.body.error, /shared DBusker allowance/);
  assert.equal(f.calls.length, 3);
  f.advance(600_001);
  assert.equal((await ask(b, 'late playlist question')).status, 403);
  assert.equal((await f.request('/challenge', { address: stranger, chainId: 8453 })).status, 403);
  assert.equal((await f.request('/invitation', { address: stranger, chainId: 8453 })).body.invited, false);
});

test('open-window caps do not limit invited wallets, and the global budget still applies to everyone', async t => {
  const f = await fixture(t, { settings: openWindow({ maxCalls: 4 }) });
  const invited = await f.login();
  for (const question of ['one', 'two', 'three']) {
    assert.equal((await f.request('/chat', { message: `${question} playlist question`, consent: true }, invited.token)).status, 200);
  }
  const stranger = await f.login(Wallet.createRandom());
  assert.equal((await f.request('/chat', { message: 'four playlist question', consent: true }, stranger.token)).status, 200);
  assert.equal((await f.request('/chat', { message: 'five playlist question', consent: true }, stranger.token)).status, 429);
});

test('an open window never bypasses the pause or the current-wallet rule', async t => {
  let link;
  const f = await fixture(t, { settings: openWindow(), profileIdentity: wallet => link?.wallets.includes(wallet)
    ? link : { originWallet: wallet, currentWallet: wallet, wallets: [wallet] } });
  const stranger = Wallet.createRandom(), fresh = Wallet.createRandom();
  const session = await f.login(stranger);
  const old = stranger.address.toLowerCase(), current = fresh.address.toLowerCase();
  link = { originWallet: old, currentWallet: current, wallets: [old, current] };
  assert.equal((await f.request('/challenge', { address: old, chainId: 8453 })).status, 403);
  assert.equal((await f.request('/usage', null, session.token, 'GET')).status, 403);
  assert.equal((await f.login(fresh)).wallet, current);
  f.access({ enabled: false, wallets: [] });
  assert.equal((await f.request('/challenge', { address: current, chainId: 8453 })).status, 503);
  assert.equal(f.calls.length, 0);
});

test('an open window still fails closed when the identity service is unavailable or inconsistent', async t => {
  let response = Response.json({ error: 'restoring' }, { status: 503 });
  const f = await fixture(t, { settings: openWindow({ profileIdentityUrl: 'https://worker.example/api/wallet-migration/identity' }),
    identityFetch: async () => response });
  const stranger = Wallet.createRandom().address;
  assert.equal((await f.request('/challenge', { address: stranger, chainId: 8453 })).status, 503);
  response = Response.json({ currentWallet: stranger, wallets: [] });
  assert.equal((await f.request('/invitation', { address: stranger, chainId: 8453 })).status, 503);
  response = Response.json({ originWallet: stranger, currentWallet: stranger, wallets: [stranger] });
  assert.equal((await f.request('/invitation', { address: stranger, chainId: 8453 })).body.invited, true);
});

test('open window settings are explicit, zoned, short and bounded', () => {
  const soon = new Date(Date.now() + 86_400_000).toISOString();
  assert.equal(loadSettings({}).openUntil, 0);
  assert.equal(loadSettings({ DBUSKER_OPEN_ACCESS_UNTIL: soon }).openUntil, Date.parse(soon));
  for (const value of ['2099-01-01T00:00:00Z', '2030-01-01', 'next week']) {
    assert.throws(() => loadSettings({ DBUSKER_OPEN_ACCESS_UNTIL: value }), /OPEN_ACCESS_UNTIL/);
  }
  assert.throws(() => loadSettings({ DBUSKER_OPEN_WALLET_CALLS: '0' }), /OPEN_WALLET_CALLS/);
  assert.throws(() => loadSettings({ DBUSKER_OPEN_TOTAL_CALLS: '99999' }), /OPEN_TOTAL_CALLS/);
});

test('language checks answer locally, then a short issue question inherits French and uses evidence', async t => {
  const f = await fixture(t);
  const session = await f.login();
  const ask = message => f.request('/chat', { message, consent: true }, session.token);
  for (const [message, expected] of [['¿Hablas español?', /hablo español/], ['parle vous francaise?', /je parle français/]]) {
    const { status, body } = await ask(message);
    assert.equal(status, 200);
    assert.match(body.answer, expected);
    assert.equal(body.abstained, false);
    assert.equal(body.routing.attempts, 0);
    assert.equal(body.routing.review, 'ready');
    assert.deepEqual(body.sources, []);
    assert.equal(body.captured, undefined);
  }
  assert.equal(f.calls.length, 0);
  assert.equal(readState(f.settings.stateFile).calls, 0);
  const followup = await ask('Une issue GitHub ?');
  assert.equal(followup.status, 200);
  assert.match(f.calls[0].instructions, /The visitor is writing in French/);
  assert.ok(f.calls[0].sources.some(source => source.file === 'docs/PAYROLL.md'));
  const mixed = await ask('Parlez-vous français ? Comment proposer une idée sur GitHub ?');
  assert.equal(mixed.body.routing.attempts, 1);
  assert.match(f.calls[1].instructions, /The visitor is writing in French/);
});

test('French and Spanish questions reach the English evidence, get a visitor-language hint and abstain in their language', async t => {
  const f = await fixture(t);
  const session = await f.login();
  const french = await f.request('/chat', { message: "Bonjour, comment puis-je déposer une demande sur GitHub pour proposer une idée ?", consent: true }, session.token);
  assert.equal(french.status, 200);
  assert.ok(f.calls.at(-1).sources.length > 0);
  assert.match(f.calls.at(-1).instructions, /The visitor is writing in French/);
  const spanish = await f.request('/chat', { message: 'Hola, ¿cómo puedo abrir un issue en GitHub para proponer mi idea?', consent: true }, session.token);
  assert.equal(spanish.status, 200);
  assert.match(f.calls.at(-1).instructions, /The visitor is writing in Spanish/);
  await f.request('/chat', { message: 'How do I file an issue on GitHub?', consent: true }, session.token);
  assert.doesNotMatch(f.calls.at(-1).instructions, /The visitor is writing in/);
  const before = f.calls.length;
  const unknownFrench = await f.request('/chat', { message: 'Je voudrais savoir comment fonctionne la tarte aux pommes', consent: true }, session.token);
  assert.equal(unknownFrench.body.routing.attempts, 0);
  assert.match(unknownFrench.body.answer, /Je ne connais pas encore la réponse/);
  const unknownSpanish = await f.request('/chat', { message: '¿Quieres explicarme cómo funciona la tarta de manzana?', consent: true }, session.token);
  assert.match(unknownSpanish.body.answer, /Todavía no sé la respuesta/);
  assert.equal(f.calls.length, before);
});

test('project cards appear once after grounded answers and never after an abstention', async t => {
  const f = await fixture(t);
  const session = await f.login();
  const first = await f.request('/chat', {
    message: 'I want to make a playlist for the radio.', consent: true,
  }, session.token);
  assert.equal(first.body.projectRecommendation.id, 'djuke');
  assert.equal(first.body.projectRecommendation.url, 'https://a-decent-agency.github.io/DecentJukebox/');

  const later = await f.request('/chat', {
    message: 'What other projects are being built?', consent: true,
  }, session.token);
  assert.equal(later.body.projectRecommendation, null);

  const french = await fixture(t);
  const frenchSession = await french.login();
  const localized = await french.request('/chat', {
    message: 'Je veux créer une liste de lecture.', consent: true,
  }, frenchSession.token);
  assert.equal(localized.body.projectRecommendation.id, 'djuke');
  assert.match(localized.body.projectRecommendation.reason, /Puisque vous parlez/);

  const abstaining = await fixture(t, { modelCall: async () => ({
    answer: 'I cannot verify that.', abstained: true, review: 'insufficient_evidence', sources: [],
  }) });
  const abstainingSession = await abstaining.login();
  const answer = await abstaining.request('/chat', {
    message: 'I want to make a playlist for the radio.', consent: true,
  }, abstainingSession.token);
  assert.equal(answer.body.projectRecommendation, null);
});

test('long conversations trim old context while preserving the byte ceiling and latest question', async t => {
  const inputs = [];
  const f = await fixture(t, { modelCall: async input => {
    inputs.push(input);
    return { answer: 'a'.repeat(8000), abstained: false, sources: [], review: 'ready' };
  } });
  const session = await f.login();
  for (const message of ['Explain listening', 'What is running on the live server right this second?', 'Follow up']) {
    assert.equal((await f.request('/chat', { message, consent: true }, session.token)).status, 200);
  }
  for (const input of inputs) {
    assert.ok(Buffer.byteLength(JSON.stringify(modelContext(input))) <= 28000);
  }
  assert.equal(inputs.at(-1).messages.at(-1).content, 'Follow up');
});

test('malformed JSON shapes and provider failures are explicit and consume no extra retries', async t => {
  const f = await fixture(t, { modelCall: async () => { throw new Error('test provider outage'); } });
  const session = await f.login();
  const malformed = await fetch(`${f.base}/chat`, { method: 'POST',
    headers: { Origin: f.settings.origin, 'Content-Type': 'application/json' }, body: 'null' });
  assert.equal(malformed.status, 401);
  const nullBody = await fetch(`${f.base}/chat`, { method: 'POST',
    headers: { Origin: f.settings.origin, 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` }, body: 'null' });
  assert.equal(nullBody.status, 400);
  const response = await f.request('/chat', { message: 'A playlist question', consent: true }, session.token);
  assert.equal(response.status, 503);
  assert.match(response.body.error, /unavailable/);
  assert.equal(JSON.stringify(response.body).includes('test provider outage'), false);
});

test('active model request is aborted on revocation', async t => {
  let started;
  const waiting = new Promise(resolve => { started = resolve; });
  const f = await fixture(t, { modelCall: ({ signal }) => new Promise((_resolve, reject) => {
    started();
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }) });
  const a = await f.login();
  const response = f.request('/chat', { message: 'hello playlists', consent: true }, a.token);
  await waiting;
  assert.equal((await f.request('/chat', { message: 'duplicate', consent: true }, a.token)).status, 409);
  f.access({ enabled: true, wallets: [] });
  assert.equal((await response).status, 403);
});

test('durable global call ceiling survives a fresh server instance', async t => {
  const f = await fixture(t, { settings: { maxCalls: 1 } });
  const a = await f.login();
  assert.equal((await f.request('/chat', { message: 'first playlist question', consent: true }, a.token)).status, 200);
  assert.equal((await f.request('/chat', { message: 'second playlist question', consent: true }, a.token)).status, 429);
  const fresh = createAgentServer(f.settings, { logger: { error() {} } });
  await new Promise(resolve => fresh.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { fresh.closeAllConnections(); fresh.close(resolve); }));
  const origin = f.settings.origin;
  const post = async (route, data, credential) => {
    const response = await fetch(`http://127.0.0.1:${fresh.address().port}${route}`, { method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', ...(credential ? { Authorization: `Bearer ${credential}` } : {}) },
      body: JSON.stringify(data) });
    return { status: response.status, body: await response.json() };
  };
  const challenge = await post('/challenge', { address: f.wallet.address, chainId: 8453 });
  const session = await post('/session', { message: challenge.body.message,
    signature: await f.wallet.signMessage(challenge.body.message) });
  assert.equal((await post('/chat', { message: 'third playlist question', consent: true }, session.body.token)).status, 429);
});

test('handoff changes invalidate human approval', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dbusker-handoff-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(path.join(directory, 'handoff'), path.join(dir, 'handoff'), { recursive: true });
  const pack = readHandoff(dir), approval = path.join(dir, 'approval.json');
  writeFileSync(approval, JSON.stringify({ digest: pack.digest, reviewer: 'test', approvedAt: new Date().toISOString() }));
  assert.equal(isApproved(pack, approval), true);
  writeFileSync(path.join(dir, 'handoff/voice.md'), 'A changed voice needs another review.');
  assert.equal(isApproved(readHandoff(dir), approval), false);
});

test('Responses request has no tools/storage and validates returned source IDs', async () => {
  const pack = readHandoff(), sources = retrieveSources(pack.sources, 'listen wallet');
  let sent;
  const args = { apiKey: 'not-a-key', model: 'test', instructions: pack.instructions, sources,
    messages: [{ role: 'user', content: 'Can I listen?' }],
    fetchImpl: async (url, init) => {
      assert.equal(url, 'https://api.openai.com/v1/responses');
      sent = JSON.parse(init.body);
      return Response.json({ status: 'completed', output: [{ type: 'message', content: [{
        type: 'output_text', text: JSON.stringify({ answer: 'Yes', sourceIds: [sources[0].id], abstained: false, review: 'ready' }),
      }] }] });
    } };
  const answer = await askModel(args);
  assert.equal(sent.store, false);
  assert.equal(sent.tools, undefined);
  assert.equal(sent.max_output_tokens, 800);
  assert.equal(answer.sources[0].id, sources[0].id);
  assert.equal(answer.sources[0].text, undefined);
  args.fetchImpl = async () => Response.json({ status: 'completed', output: [{ type: 'message', content: [{
    type: 'output_text', text: '{"answer":"invented","sourceIds":["not-real"],"abstained":false,"review":"ready"}',
  }] }] });
  await assert.rejects(askModel(args), /evidence validation/);
  args.fetchImpl = async () => Response.json({ status: 'incomplete', output: [] });
  await assert.rejects(askModel(args), /did not complete/);
  args.fetchImpl = async () => new Response('unavailable', { status: 429 });
  await assert.rejects(askModel(args), /HTTP 429/);
});

test('configuration rejects remote HTTP and invalid usage ceilings', () => {
  assert.throws(() => loadSettings({ DBUSKER_SITE_URL: 'http://example.com' }), /HTTPS/);
  assert.throws(() => loadSettings({ DBUSKER_MAX_CALLS: 'NaN' }), /MAX_CALLS/);
  assert.throws(() => loadSettings({ DBUSKER_MODEL: 'unreviewed-model' }), /routing.json/);
});

test('model failures classify safe diagnostics without leaking provider bodies or retrying', async () => {
  const args = { apiKey: 'not-a-key', model: 'offline', instructions: '', sources: [],
    messages: [{ role: 'user', content: 'public question' }] };
  for (const [code, response] of [
    ['provider_http', () => new Response('PRIVATE provider billing detail', { status: 429 })],
    ['provider_json', () => new Response('PRIVATE non-JSON body')],
    ['provider_json', () => Response.json(null)],
    ['output_limit', () => Response.json({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } })],
    ['incomplete', () => Response.json({ status: 'failed' })],
    ['refusal', () => Response.json({ status: 'completed', output: [{ type: 'message',
      content: [{ type: 'refusal', refusal: 'PRIVATE refusal text' }] }] })],
    ['answer_json', () => Response.json({ status: 'completed', output: [] })],
    ['answer_json', () => Response.json({ status: 'completed', output: 'PRIVATE malformed output' })],
    ['evidence_validation', () => Response.json({ status: 'completed', output: [{ type: 'message',
      content: [{ type: 'output_text', text: 'null' }] }] })],
    ['transport', () => { throw new Error('PRIVATE network detail'); }],
  ]) {
    let calls = 0;
    await assert.rejects(askModel({ ...args, fetchImpl: async () => { calls++; return response(); } }),
      error => error instanceof ModelFailure && error.status === 503 && error.code === code &&
        error.message.includes(`[model:${code}]`) && !error.message.includes('PRIVATE'), code);
    assert.equal(calls, 1, code);
  }
  const controller = new AbortController();
  const reason = new Error('visitor cancelled');
  controller.abort(reason);
  await assert.rejects(askModel({ ...args, signal: controller.signal,
    fetchImpl: async () => { throw reason; } }), error => error === reason);
});

test('safe model errors reach the visitor and logs while the failed Efficient call stays budgeted', async t => {
  const f = await fixture(t, { modelCall: async () => { throw new ModelFailure('output_limit'); } });
  const session = await f.login();
  const result = await f.request('/chat', { message: 'DVert campaigns', consent: true, mode: 'efficient' }, session.token);
  assert.equal(result.status, 503);
  assert.match(result.body.error, /\[model:output_limit\]/);
  assert.match(f.logs.at(-1), /\[model:output_limit\]/);
  const state = readState(f.settings.stateFile);
  assert.equal(state.calls, 1);
  assert.equal(state.rows.length, 1);
  assert.equal(state.rows[0].mode, 'efficient');
  assert.equal(state.rows[0].outcome, 'error');
});

function candidate(input, review = 'ready') {
  const { text: _text, ...source } = input.sources[0];
  return { answer: review === 'needs_deeper_review' ? 'PRIVATE UNCHECKED DRAFT' : 'Checked playlist guidance',
    abstained: review === 'insufficient_evidence', review, sources: [source],
    usage: { inputTokens: 25, outputTokens: 15 } };
}

function readState(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return { calls: db.prepare('SELECT calls FROM budget WHERE id=1').get().calls,
      rows: db.prepare('SELECT * FROM route_totals').all() };
  } finally { db.close(); }
}

test('Balanced revisits its own draft exactly once and publishes only the checked final answer', async t => {
  const inputs = [];
  const f = await fixture(t, { modelCall: async input => {
    inputs.push(input);
    return candidate(input, inputs.length === 1 ? 'needs_deeper_review' : 'ready');
  } });
  const session = await f.login();
  const response = await f.request('/chat', { message: 'Where is the playlist tutorial?', consent: true, mode: 'balanced' }, session.token);
  assert.equal(response.status, 200);
  assert.deepEqual(inputs.map(input => input.model), [readHandoff().routing.models.light, readHandoff().routing.models.standard]);
  assert.equal(inputs[0].draft, undefined);
  assert.equal(inputs[1].draft.answer, 'PRIVATE UNCHECKED DRAFT');
  assert.equal(response.body.answer, 'Checked playlist guidance');
  assert.equal(response.body.routing.attempts, 2);
  assert.equal(response.body.routing.escalation, 'used');
  assert.equal(response.body.usage, undefined);
  const state = readState(f.settings.stateFile);
  assert.equal(state.calls, 2);
  assert.equal(state.rows.reduce((sum, row) => sum + row.input_tokens, 0), 50);
  assert.ok(!JSON.stringify(state).includes('PRIVATE UNCHECKED DRAFT'));
  assert.ok(!JSON.stringify(state).includes('playlist tutorial'));
  assert.ok(!JSON.stringify(state).toLowerCase().includes(f.wallet.address.toLowerCase()));
  await f.request('/chat', { message: 'How does that work?', consent: true }, session.token);
  assert.ok(!JSON.stringify(inputs[2].messages).includes('PRIVATE UNCHECKED DRAFT'));
});

test('recursion stops after two passes even when both ask for deeper review', async t => {
  let count = 0;
  const f = await fixture(t, { modelCall: async input => { count++; return candidate(input, 'needs_deeper_review'); } });
  const session = await f.login();
  const response = await f.request('/chat', { message: 'How do playlists work?', consent: true }, session.token);
  assert.equal(response.status, 200);
  assert.equal(count, 2);
  assert.equal(response.body.abstained, true);
  assert.ok(!response.body.answer.includes('PRIVATE UNCHECKED DRAFT'));
  assert.deepEqual(response.body.sources, []);
});

test('Efficient and Deep dive make only one pass and do not silently escalate', async t => {
  const inputs = [];
  const f = await fixture(t, { modelCall: async input => { inputs.push(input); return candidate(input, 'needs_deeper_review'); } });
  const session = await f.login();
  for (const mode of ['efficient', 'deep']) {
    const response = await f.request('/chat', { message: 'How do playlists work?', consent: true, mode }, session.token);
    assert.equal(response.status, 200);
    assert.equal(response.body.routing.attempts, 1);
    assert.equal(response.body.routing.escalation, 'mode_limit');
    assert.equal(response.body.abstained, true);
  }
  assert.deepEqual(inputs.map(input => input.model), [readHandoff().routing.models.light, readHandoff().routing.models.deep]);
});

test('missing evidence costs no provider call; invalid modes cannot select arbitrary models', async t => {
  const f = await fixture(t);
  const session = await f.login();
  const response = await f.request('/chat', { message: Wallet.createRandom().address.slice(2), consent: true }, session.token);
  assert.equal(response.status, 200);
  assert.equal(response.body.abstained, true);
  assert.equal(response.body.routing.attempts, 0);
  for (const mode of [null, 'unlimited', { model: 'anything' }]) {
    assert.equal((await f.request('/chat', { message: 'How do playlists work?', consent: true, mode }, session.token)).status, 400);
  }
  assert.equal(f.calls.length, 0);
  assert.equal(readState(f.settings.stateFile).calls, 0);
});

test('insufficient evidence verdicts do not buy a second model pass', async t => {
  let count = 0;
  const f = await fixture(t, { modelCall: async input => { count++; return candidate(input, 'insufficient_evidence'); } });
  const session = await f.login();
  const response = await f.request('/chat', { message: 'How do playlists work?', consent: true }, session.token);
  assert.equal(response.status, 200);
  assert.equal(count, 1);
  assert.equal(response.body.abstained, true);
});

test('the real request path includes reviewed founder guidance for aliases and follow-ups, with valid public evidence', async t => {
  const inputs = [];
  const f = await fixture(t, { modelCall: async input => {
    inputs.push(input);
    return candidate(input);
  } });
  const session = await f.login();
  for (const message of ['Who is jollyEast?', 'And what still depends on him?']) {
    const response = await f.request('/chat', { message, consent: true }, session.token);
    assert.equal(response.status, 200);
  }
  for (const input of inputs) {
    assert.ok(input.instructions.includes(readHandoff().stewardship));
    assert.ok(input.sources.some(source => source.file === 'NOTICE'));
    assert.ok(input.sources.some(source => source.file === 'docs/PAYROLL.md'));
    assert.ok(Buffer.byteLength(JSON.stringify(modelContext(input))) <= 28000);
  }
});

test('multisig self-review starts deep, retains the server-signature blocker and exposes no execution tools', async t => {
  const inputs = [];
  const f = await fixture(t, { modelCall: async input => {
    inputs.push(input);
    return candidate(input, inputs.length === 1 ? 'needs_deeper_review' : 'ready');
  } });
  const session = await f.login();
  const response = await f.request('/chat', {
    message: 'Can we multisig the whole thing so it no longer depends on Jolly?', consent: true,
  }, session.token);
  assert.equal(response.status, 200);
  assert.equal(inputs.length, 1, 'Sensitive task starts at the deepest tier; no recursive call above the ceiling');
  assert.equal(response.body.abstained, true);
  assert.equal(response.body.routing.task, 'sensitive');
  assert.ok(inputs[0].instructions.includes('not a checkbox'));
  assert.ok(inputs[0].sources.some(source => source.text.includes('Admin authorization is not from the mint owner')));
  assert.equal(inputs[0].tools, undefined);
});

test('every recursive pass reserves the durable budget and cannot return an unchecked draft on exhaustion', async t => {
  let count = 0;
  const f = await fixture(t, { settings: { maxCalls: 1 }, modelCall: async input => { count++; return candidate(input, 'needs_deeper_review'); } });
  const session = await f.login();
  const response = await f.request('/chat', { message: 'How do playlists work?', consent: true }, session.token);
  assert.equal(response.status, 429);
  assert.equal(count, 1);
  assert.match(response.body.error, /budget/);
  assert.equal(response.body.answer, undefined);
  assert.equal(readState(f.settings.stateFile).calls, 1);
});

test('provider failures are recorded in aggregate without retries, error text or prompt persistence', async t => {
  let count = 0;
  const f = await fixture(t, { modelCall: async () => { count++; throw new Error('PRIVATE PROVIDER FAILURE'); } });
  const session = await f.login();
  const response = await f.request('/chat', { message: 'my PRIVATE QUESTION about playlists', consent: true }, session.token);
  assert.equal(response.status, 503);
  assert.equal(count, 1);
  const state = readState(f.settings.stateFile);
  assert.equal(state.calls, 1);
  assert.equal(state.rows[0].outcome, 'error');
  assert.equal(state.rows[0].usage_missing, 1);
  assert.ok(!JSON.stringify(state).includes('PRIVATE'));
  assert.ok(!f.logs.join('\n').includes('PRIVATE'));
});

test('a pause between recursive passes denies the next provider request', async t => {
  let f, count = 0;
  f = await fixture(t, { modelCall: async input => {
    count++;
    f.access({ enabled: false, wallets: [f.wallet.address] });
    return candidate(input, 'needs_deeper_review');
  } });
  const session = await f.login();
  const response = await f.request('/chat', { message: 'How do playlists work?', consent: true }, session.token);
  assert.equal(response.status, 503);
  assert.equal(count, 1);
});

test('the 20-call session ceiling counts both passes, not just visitor messages', async t => {
  let count = 0;
  const f = await fixture(t, { modelCall: async input => { count++; return candidate(input, 'needs_deeper_review'); } });
  const session = await f.login();
  for (let index = 0; index < 9; index++) {
    f.advance(10000);
    const response = await f.request('/chat', { message: 'How do playlists work?', consent: true }, session.token);
    assert.equal(response.status, 200);
  }
  f.advance(60000);
  assert.equal((await f.request('/chat', { message: 'How do playlists work?', consent: true, mode: 'efficient' }, session.token)).status, 200);
  const response = await f.request('/chat', { message: 'How do playlists work?', consent: true }, session.token);
  assert.equal(response.status, 429);
  assert.match(response.body.error, /session.*provider-call/i);
  assert.equal(count, 20);
  assert.equal(readState(f.settings.stateFile).calls, 20);
});

import { redactQuestion, createUnanswered } from '../unanswered.mjs';
import { dbuskerAdminAuthorization } from '../admin-auth.mjs';

async function stewardRequest(f, signer, command, { issuedAt = new Date().toISOString(), origin = f.settings.origin } = {}) {
  const body = { address: signer.address, origin, issuedAt, command };
  body.signature = await signer.signMessage(dbuskerAdminAuthorization(body));
  return f.request('/steward', body);
}

test('unanswered questions are redacted, grouped by month and expire', () => {
  assert.equal(redactQuestion('Send to 0x807061DF657A7697c04045dA7d16D941861cAABc or jolly.base.eth, mail me@x.io, see https://a.b/c tx 0x' + 'a'.repeat(64)),
    'Send to [wallet] or [ens], mail [email], see [link] tx [tx]');
  assert.equal(redactQuestion('call +1 (555) 123-4567 about #12345678').includes('555'), false);
  assert.ok(redactQuestion('x'.repeat(900)).length <= 500);
  let time = Date.parse('2026-12-01T12:00:00Z');
  const db = new DatabaseSync(':memory:');
  const log = createUnanswered(db, () => time);
  log.record({ question: 'How do I renew my ENS name?', outcome: 'insufficient_evidence', task: 'general', digest: 'd1' });
  log.record({ question: 'how do i RENEW my ens name??', outcome: 'missing_evidence', task: 'general', digest: 'd1' });
  log.record({ question: 'What is a DVert?', outcome: 'missing_evidence', task: 'general', digest: 'd1' });
  const [top, next] = log.list('2026-12');
  assert.equal(top.count, 2);
  assert.equal(next.count, 1);
  assert.equal(top.firstDay, '2026-12-01');
  assert.equal(Object.keys(top).some(key => /wallet|session/i.test(key)), false);
  assert.equal(log.mark([top.id], 'trained', 'd1'), 1);
  log.record({ question: 'How do I renew my ENS name?', outcome: 'missing_evidence', task: 'general', digest: 'd1' });
  assert.equal(log.list('2026-12')[0].status, 'trained');
  log.record({ question: 'How do I renew my ENS name?', outcome: 'missing_evidence', task: 'general', digest: 'd2' });
  assert.equal(log.list('2026-12')[0].status, 'open', 'a newer handoff that still cannot answer reopens it');
  time += 121 * 86_400_000;
  assert.deepEqual(log.list('2026-12'), []);
  db.close();
});

test('steward dashboard is owner-signed and reports stats, credits and anonymous unanswered questions', async t => {
  const owner = Wallet.createRandom();
  const f = await fixture(t, { settings: { owner: owner.address }, modelCall: async input =>
    input.messages.at(-1).content.includes('zzqx')
      ? candidate(input, 'insufficient_evidence')
      : { ...candidate(input), answer: 'Payroll guidance', abstained: false, review: 'ready' } });
  const session = await f.login();
  const asked = `0x${'9'.repeat(40)}`;
  const unknown = await f.request('/chat', { message: `Can ${asked} zzqx fnord?`, consent: true }, session.token);
  assert.equal(unknown.body.abstained, true);
  assert.equal((await f.request('/chat', { message: 'How do payroll funds work?', consent: true }, session.token)).status, 200);

  assert.equal((await stewardRequest(f, f.wallet, { action: 'dashboard' })).status, 403);
  assert.equal((await stewardRequest(f, owner, { action: 'dashboard' }, { issuedAt: new Date(Date.now() - 600000).toISOString() })).status, 401);
  assert.equal((await stewardRequest(f, owner, { action: 'dashboard' }, { origin: 'https://evil.example' })).status, 403);
  const forged = { address: owner.address, origin: f.settings.origin, issuedAt: new Date().toISOString(), command: { action: 'dashboard' } };
  forged.signature = await f.wallet.signMessage(dbuskerAdminAuthorization(forged));
  assert.equal((await f.request('/steward', forged)).status, 401);

  const dashboard = await stewardRequest(f, owner, { action: 'dashboard' });
  assert.equal(dashboard.status, 200, JSON.stringify(dashboard.body));
  assert.equal(dashboard.body.stats.questions, 2);
  assert.equal(dashboard.body.stats.answered, 1);
  assert.equal(dashboard.body.stats.unanswered, 1);
  assert.equal(dashboard.body.credits.used, dashboard.body.stats.providerCalls);
  assert.equal(dashboard.body.credits.limit, f.settings.maxCalls);
  assert.equal(dashboard.body.billing.available, false);
  assert.equal(dashboard.body.unanswered.length, 1);
  assert.equal(dashboard.body.unanswered[0].question, 'Can [wallet] zzqx fnord?');
  assert.doesNotMatch(JSON.stringify(dashboard.body), new RegExp(`${f.wallet.address.slice(2)}|${asked.slice(2)}`, 'i'));

  const marked = await stewardRequest(f, owner, { action: 'mark', ids: [dashboard.body.unanswered[0].id], status: 'dismissed' });
  assert.equal(marked.body.updated, 1);
  assert.equal((await stewardRequest(f, owner, { action: 'dashboard' })).body.unanswered[0].status, 'dismissed');
});

test('steward dashboard is unavailable until an owner wallet is configured', async t => {
  const f = await fixture(t);
  assert.equal((await stewardRequest(f, f.wallet, { action: 'dashboard' })).status, 503);
});
