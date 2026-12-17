import { createServer } from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { readFileSync, chmodSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { getAddress } from 'ethers';
import { SiweMessage } from 'siwe';
import { directory, readHandoff, isApproved, questionInstructions } from './handoff.mjs';
import { askModel } from './model.mjs';
import { createRetriever, matchTopics } from './knowledge.mjs';
import { MODES, selectRoute, deeperRoute, fitContext, finalAnswer } from './routing.mjs';
import { createMetrics, monthReport } from './metrics.mjs';
import { createUnanswered, month as monthOf } from './unanswered.mjs';
import { verifyOwnerCommand } from './admin-auth.mjs';
import { chainIntent, createChainReader } from './chain.mjs';
import { createAccounting, validUsage } from './accounting.mjs';
import { createBilling } from './billing.mjs';
import { fetchLiveMusicEvidence } from './live-music.mjs';
import { fetchLiveOpportunities, opportunityIntent } from './live-opportunities.mjs';
import { fetchProfileIdentity, identityEndpoint, invitationGrant, OPEN_ACCESS } from './invitation-access.mjs';
import { conversationLanguage, languageOpener, unknownAnswer } from './language.mjs';
import { recommendProject } from './project-pathways.mjs';

const SESSION_MS = 15 * 60 * 1000;
const NONCE_MS = 5 * 60 * 1000;
const hash = value => createHash('sha256').update(value).digest('hex');
const problem = (status, message) => Object.assign(new Error(message), { status });
const token = () => randomBytes(32).toString('hex');

const DAY_MS = 24 * 60 * 60 * 1000;
// An optional, explicit end time for letting every Base wallet in. It can never be open-ended: a value more than
// 45 days ahead is rejected as a typo, and a value in the past simply means the window is closed.
function openAccessSettings(env) {
  const raw = env.DBUSKER_OPEN_ACCESS_UNTIL || '';
  const walletCalls = Number(env.DBUSKER_OPEN_WALLET_CALLS || 20);
  const totalCalls = Number(env.DBUSKER_OPEN_TOTAL_CALLS || 300);
  if (!Number.isSafeInteger(walletCalls) || walletCalls < 1 || walletCalls > 200) throw new Error('Invalid DBUSKER_OPEN_WALLET_CALLS');
  if (!Number.isSafeInteger(totalCalls) || totalCalls < 1 || totalCalls > 10000) throw new Error('Invalid DBUSKER_OPEN_TOTAL_CALLS');
  if (!raw) return { openUntil: 0, openWalletCalls: walletCalls, openTotalCalls: totalCalls };
  const openUntil = Date.parse(raw);
  if (!/(?:Z|[+-]\d\d:\d\d)$/.test(raw) || !Number.isFinite(openUntil) || openUntil > Date.now() + 45 * DAY_MS) {
    throw new Error('DBUSKER_OPEN_ACCESS_UNTIL must be an ISO time with a zone, at most 45 days ahead');
  }
  return { openUntil, openWalletCalls: walletCalls, openTotalCalls: totalCalls };
}

export function loadSettings(env = process.env) {
  const site = new URL(env.DBUSKER_SITE_URL || 'http://localhost:8080');
  if (site.username || site.password || site.search || site.hash) throw new Error('Site URL must not contain credentials, query or fragment');
  if (site.protocol !== 'https:' && !(site.protocol === 'http:' &&
      ['localhost', '127.0.0.1'].includes(site.hostname))) throw new Error('Site URL requires HTTPS outside localhost');
  const maxCalls = Number(env.DBUSKER_MAX_CALLS || 100);
  if (!Number.isSafeInteger(maxCalls) || maxCalls < 1 || maxCalls > 10000) throw new Error('Invalid DBUSKER_MAX_CALLS');
  const accessMode = env.DBUSKER_ACCESS_MODE || 'signed';
  if (!['signed', 'address-only'].includes(accessMode)) throw new Error('Invalid DBUSKER_ACCESS_MODE');
  const openWindow = openAccessSettings(env);
  if (env.DBUSKER_MODEL) throw new Error('DBUSKER_MODEL has been replaced by reviewed handoff/routing.json; remove the environment override.');
  return {
    enabled: env.DBUSKER_ENABLED === 'true', siteUrl: site.href, origin: site.origin,
    domain: site.host, apiKey: env.OPENAI_API_KEY || '',
    accessFile: path.resolve(env.DBUSKER_ACCESS_FILE || path.join(directory, 'access.json')),
    approvalFile: path.resolve(env.DBUSKER_APPROVAL_FILE || path.join(directory, 'approval.json')),
    stateFile: path.resolve(env.DBUSKER_STATE_FILE || path.join(directory, 'state.sqlite')), maxCalls,
    chainEnabled: env.DBUSKER_CHAIN_ENABLED === 'true', accessMode, ...openWindow,
    profileIdentityUrl: identityEndpoint(env.DBUSKER_PROFILE_IDENTITY_URL),
    billingKey: env.DBUSKER_BILLING_KEY || '', billingProject: env.DBUSKER_BILLING_PROJECT_ID || '',
    monthlyBudget: Number(env.DBUSKER_MONTHLY_BUDGET_USD || 0),
    owner: env.DBUSKER_OWNER_ADDRESS ? getAddress(env.DBUSKER_OWNER_ADDRESS) : '',
  };
}

export function createAgentServer(settings, { modelCall = askModel, chainRead = createChainReader(), now = Date.now, logger = console,
  billingFetch = fetch, musicRead = fetchLiveMusicEvidence, opportunitiesRead = fetchLiveOpportunities, profileIdentity, identityFetch = fetch } = {}) {
  const pack = readHandoff();
  const retrieve = createRetriever(pack.sources, pack.topics);
  const db = new DatabaseSync(settings.stateFile);
  chmodSync(settings.stateFile, 0o600);
  db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS budget (id INTEGER PRIMARY KEY CHECK(id=1), calls INTEGER NOT NULL); INSERT OR IGNORE INTO budget VALUES (1,0)');
  const metrics = createMetrics(db, now);
  const unanswered = createUnanswered(db, now);
  const accounting = createAccounting(db, now);
  const billing = createBilling({ apiKey: settings.billingKey, projectId: settings.billingProject,
    monthlyBudget: settings.monthlyBudget, now, fetchImpl: billingFetch });
  const challenges = new Map(), sessions = new Map(), rates = new Map(), active = new Map();
  let closed = false;
  const openNow = () => settings.openUntil > now();
  const openLimit = {
    wallet: 'You have used your DBusker answers for this open period. Thanks for trying it!',
    total: "This open period's shared DBusker allowance is used up. Please contact the steward.",
    budget: 'The pilot usage budget is exhausted. Please contact the steward.',
  };
  function access() {
    const value = JSON.parse(readFileSync(settings.accessFile, 'utf8'));
    if (typeof value.enabled !== 'boolean' || !Array.isArray(value.wallets) ||
        value.wallets.some(wallet => typeof wallet !== 'string')) throw new Error('Invalid access file');
    return { enabled: value.enabled, wallets: new Set(value.wallets.map(wallet => getAddress(wallet).toLowerCase())) };
  }
  function ready() {
    if (!settings.enabled) throw problem(503, 'DBusker is disabled pending steward review.');
    if (!settings.apiKey) throw problem(503, 'DBusker model credentials are not configured.');
    if (!isApproved(pack, settings.approvalFile) || readHandoff().digest !== pack.digest) {
      throw problem(503, 'DBusker handoff needs review and service restart.');
    }
    if (!access().enabled) throw problem(503, 'DBusker has been paused by the steward.');
  }
  function limit(key, ceiling) {
    const time = now();
    let entry = rates.get(key);
    if (!entry || entry.expires <= time) {
      if (rates.size >= 10000) throw problem(503, 'Sign-in capacity reached. Try later.');
      entry = { count: 0, expires: time + 60_000 };
      rates.set(key, entry);
    }
    if (++entry.count > ceiling) throw problem(429, 'Please wait a minute before trying again.');
  }
  async function grant(wallet) {
    const resolve = profileIdentity || (settings.profileIdentityUrl
      ? (() => fetchProfileIdentity(settings.profileIdentityUrl, wallet, identityFetch))
      : () => ({ originWallet: wallet, currentWallet: wallet, wallets: [wallet] }));
    const identity = await resolve(wallet);
    const live = access();
    return live.enabled && invitationGrant(wallet, live.wallets, () => identity, { open: openNow() });
  }
  function credentialSession(request) {
    const credential = request.headers.authorization;
    if (!/^Bearer [a-f0-9]{64}$/.test(credential || '')) throw problem(401, 'Please sign in to DBusker.');
    const key = hash(credential.slice(7));
    const session = sessions.get(key);
    if (!session || session.expires <= now()) throw problem(401, 'Your chat sign-in has expired.');
    return { key, session };
  }
  async function authorized(request) {
    const { key, session } = credentialSession(request);
    if (!await grant(session.wallet) || sessions.get(key) !== session || session.expires <= now()) {
      sessions.delete(key);
      throw problem(403, 'This wallet no longer has DBusker access.');
    }
    return { key, session };
  }
  function privateSession(session) {
    if (!session.verified) throw problem(403, 'Private usage and review records are unavailable in address-only mode.');
  }
  async function body(request) {
    if (request.headers['content-type'] !== 'application/json') throw problem(415, 'Expected application/json.');
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > 16000) throw problem(413, 'Request is too large.');
      chunks.push(chunk);
    }
    let result;
    try { result = JSON.parse(Buffer.concat(chunks).toString()); }
    catch { throw problem(400, 'Invalid JSON request.'); }
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw problem(400, 'Expected a JSON object.');
    return result;
  }
  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    const send = (status, value) => {
      if (!response.destroyed && !response.writableEnded) {
        response.writeHead(status, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify(value));
      }
    };
    try {
      if (request.url === '/health' && request.method === 'GET') return send(200, {
        status: 'running', enabled: settings.enabled, profileIdentityAuthority: settings.profileIdentityUrl ? hash(settings.profileIdentityUrl) : null });
      if (request.headers.origin !== settings.origin) throw problem(403, 'Site origin is not allowed.');
      response.setHeader('Access-Control-Allow-Origin', settings.origin);
      response.setHeader('Vary', 'Origin');
      if (request.method === 'OPTIONS') {
        response.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
        response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
        response.writeHead(204); response.end(); return;
      }
      if (request.method === 'DELETE' && request.url === '/session') {
        const { key } = await authorized(request);
        active.get(key)?.abort(problem(401, 'Signed out.'));
        sessions.delete(key);
        return send(200, { cleared: true });
      }
      if (request.url === '/steward' && request.method === 'POST') {
        limit(`steward:${request.socket.remoteAddress}`, 30);
        const command = verifyOwnerCommand(await body(request), { owner: settings.owner, origin: settings.origin, now });
        if (command.action === 'mark') {
          return send(200, { updated: unanswered.mark(command.ids, command.status, pack.digest) });
        }
        if (command.action !== 'dashboard') throw problem(400, 'Unknown steward action.');
        const period = command.month ?? monthOf(now());
        const questions = unanswered.list(period);
        let spend;
        try { spend = { available: true, ...await billing() }; }
        catch (error) { spend = { available: false, reason: error.status ? error.message : 'Billing provider is unavailable right now.' }; }
        let approved = false;
        try { approved = isApproved(pack, settings.approvalFile); } catch { approved = false; }
        return send(200, { month: period, months: [...new Set([monthOf(now()), ...unanswered.months()])],
          stats: monthReport(db, period), billing: spend,
          credits: { used: db.prepare('SELECT calls FROM budget WHERE id=1').get().calls, limit: settings.maxCalls },
          service: { enabled: settings.enabled, approved, digest: pack.digest, commit: pack.commit, indexedAt: pack.indexedAt },
          unanswered: questions });
      }
      ready();
      if (request.url === '/budget' && request.method === 'GET') {
        await authorized(request);
        limit(`billing:${request.socket.remoteAddress}`, 30);
        return send(200, await billing());
      }
      if (request.url === '/usage' && request.method === 'GET') {
        const { session } = await authorized(request);
        privateSession(session);
        return send(200, accounting.usage(session.wallet));
      }
      if (request.url === '/reviews' && request.method === 'GET') {
        const { session } = await authorized(request);
        privateSession(session);
        return send(200, { reviews: accounting.reviews(session.wallet) });
      }
      if (request.url === '/review' && request.method === 'POST') {
        credentialSession(request);
        const { exchangeId, consent } = await body(request);
        const { key, session } = await authorized(request);
        privateSession(session);
        limit(`review:${session.wallet}`, 6);
        if (consent !== true) throw problem(400, 'Preview and explicitly consent before sharing this exchange.');
        if (active.has(key)) throw problem(409, 'Wait for your current answer before sharing.');
        if (!session.exchange || session.exchange.id !== exchangeId) throw problem(409, 'This exchange is no longer available. Ask again before sharing.');
        return send(200, accounting.share(session.wallet, session.exchange));
      }
      if (/^\/review\/[a-f0-9]{64}$/.test(request.url) && request.method === 'DELETE') {
        const { session } = await authorized(request);
        privateSession(session);
        accounting.remove(session.wallet, request.url.slice('/review/'.length));
        return send(200, { deleted: true });
      }
      if (request.url === '/invitation' && request.method === 'POST') {
        limit(`ip:${request.socket.remoteAddress}`, 30);
        const { address, chainId } = await body(request);
        let wallet;
        try { wallet = getAddress(address); } catch { throw problem(400, 'Invalid wallet address.'); }
        const invited = chainId === 8453 && !!await grant(wallet.toLowerCase());
        return send(200, { invited, accessMode: settings.accessMode,
          ...(invited && openNow() ? { openUntil: new Date(settings.openUntil).toISOString() } : {}) });
      }
      if (request.url === '/challenge' && request.method === 'POST') {
        limit(`ip:${request.socket.remoteAddress}`, 15);
        const { address, chainId } = await body(request);
        let wallet;
        try { wallet = getAddress(address); } catch { throw problem(400, 'Invalid wallet address.'); }
        if (chainId !== 8453) throw problem(400, 'Connect your wallet to Base before signing in.');
        if (!await grant(wallet.toLowerCase())) throw problem(403, 'This wallet is not invited to DBusker yet.');
        if (challenges.size >= 1000 || sessions.size >= 1000) throw problem(503, 'Sign-in capacity reached.');
        const nonce = token();
        const message = new SiweMessage({
          domain: settings.domain, address: wallet,
          statement: 'Sign in to DBusker chat. No transaction, payment or token approval.',
          uri: settings.siteUrl, version: '1', chainId: 8453, nonce,
          issuedAt: new Date(now()).toISOString(), expirationTime: new Date(now() + NONCE_MS).toISOString(),
        }).prepareMessage();
        challenges.set(nonce, { wallet: wallet.toLowerCase(), message, expires: now() + NONCE_MS });
        return send(200, { message, accessMode: settings.accessMode });
      }
      if (request.url === '/session' && request.method === 'POST') {
        limit(`ip:${request.socket.remoteAddress}`, 15);
        const payload = await body(request);
        let parsed;
        try { parsed = new SiweMessage(payload.message); } catch { throw problem(400, 'Invalid sign-in message.'); }
        const challenge = challenges.get(parsed.nonce);
        challenges.delete(parsed.nonce);
        if (!challenge || challenge.expires <= now() || challenge.message !== payload.message) throw problem(401, 'Sign-in challenge expired or already used.');
        const verified = settings.accessMode !== 'address-only';
        if (verified) {
          try {
            await parsed.verify({ signature: payload.signature, domain: settings.domain, nonce: parsed.nonce,
              time: new Date(now()).toISOString() });
          } catch { throw problem(401, 'Wallet signature could not be verified.'); }
        }
        ready();
        const invitedBy = await grant(challenge.wallet);
        if (!invitedBy) throw problem(403, 'This wallet is not invited to DBusker.');
        const credential = token(), expires = now() + SESSION_MS;
        sessions.set(hash(credential), {
          wallet: challenge.wallet, invitedBy, expires, messages: [], calls: 0, verified,
          projectRecommendationShown: false,
        });
        return send(200, { token: credential, expiresAt: expires, wallet: challenge.wallet,
          capabilities: { chain: settings.chainEnabled === true, reviews: verified },
          ...(verified ? { usage: accounting.usage(challenge.wallet) } : {}),
          handoff: { digest: pack.digest, commit: pack.commit, indexedAt: pack.indexedAt } });
      }
      if (request.url === '/chat' && request.method === 'POST') {
        credentialSession(request);
        const { message, consent, mode = 'balanced' } = await body(request);
        const { key, session } = await authorized(request);
        limit(`wallet:${session.wallet}`, 6);
        if (active.has(key)) throw problem(409, 'Wait for your current answer.');
        if (active.size >= 3) throw problem(429, 'DBusker is busy. Please try shortly.');
        if (session.calls >= 20) throw problem(429, 'This session has reached its pilot limit.');
        if (session.verified && consent !== true) throw problem(400, 'Consent to send messages to the model provider is required.');
        if (typeof message !== 'string' || !message.trim() || message.length > 2000) throw problem(400, 'Enter a question of 1-2000 characters.');
        if (!MODES.includes(mode)) throw problem(400, 'Choose Efficient, Balanced or Deep dive.');
        session.exchange = null;
        if (active.has(key)) throw problem(409, 'Wait for your current answer.');
        if (active.size >= 3) throw problem(429, 'DBusker is busy. Please try shortly.');
        const needsOpportunities = opportunityIntent(message, session.opportunities);
        const intent = settings.chainEnabled && (!needsOpportunities || /0x[0-9a-f]{40,64}\b/i.test(message))
          ? chainIntent(message, session.wallet, session.chainIntent) : null;
        if (!intent) session.chainIntent = null;
        if (intent?.clarification) metrics.question('clarified');
        if (intent?.clarification) return send(200, { answer: intent.clarification, abstained: true, sources: [],
          handoffDigest: pack.digest, routing: { mode, task: 'sensitive', models: [], tiers: [], attempts: 0,
            review: 'insufficient_evidence', escalation: 'missing_evidence' } });
        const messages = [...session.messages, { role: 'user', content: message.trim() }].slice(-7);
        const opener = languageOpener(message);
        if (opener) {
          session.messages = [...messages, { role: 'assistant', content: opener.answer }].slice(-6);
          metrics.question('answered');
          return send(200, { answer: opener.answer, abstained: false, sources: [], handoffDigest: pack.digest,
            routing: { mode, task: 'guidance', models: [], tiers: [], attempts: 0, review: 'ready', escalation: 'not_needed' } });
        }
        const language = conversationLanguage(message, session.messages);
        const sources = retrieve(message, session.messages);
        const topicMatches = matchTopics(message, session.messages, pack.topics);
        const needsMusic = topicMatches.some(({ topic }) => topic.id === 'music-catalog');
        const projectRecommendation = recommendProject(pack.projectPathways, topicMatches,
          session.projectRecommendationShown, language);
        const instructions = [questionInstructions(pack, message, session.messages, { opportunities: needsOpportunities }), ...(intent ? [pack.chain] : []),
          ...(!session.verified ? ['Private review and unanswered-question capture are disabled in this session. Do not claim that a question or answer was saved or shared with the steward.'] : [])].join('\n\n');
        let route = selectRoute(pack.routing, mode, message, session.task);
        if (!sources.length && !intent && !needsOpportunities) {
          const answer = unknownAnswer(language, session.verified);
          session.messages = [...messages, { role: 'assistant', content: answer }].slice(-6);
          session.task = route.task;
          const result = { answer, abstained: true, sources: [], handoffDigest: pack.digest,
            routing: { mode, task: route.task, models: [], tiers: [], attempts: 0, review: 'insufficient_evidence', escalation: 'missing_evidence' } };
          session.exchange = { id: token(), question: message.trim(), answer, sources: [], routing: result.routing, handoffDigest: pack.digest };
          metrics.question('unanswered');
          if (session.verified) unanswered.record({ question: message, outcome: 'missing_evidence', task: route.task, digest: pack.digest });
          return send(200, { ...result, ...(session.verified
            ? { exchangeId: session.exchange.id, captured: accounting.capture(session.wallet, session.exchange) } : {}) });
        }
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(problem(504, 'DBusker took too long. Please try again.')), 45000);
        const disconnect = () => { if (!response.writableEnded) controller.abort(problem(499, 'Visitor disconnected.')); };
        response.on('close', disconnect);
        active.set(key, controller);
        let counted = false;
        try {
          if (needsMusic) {
            sources.splice(6);
            // Live evidence goes first so context trimming drops static sources before it.
            try { sources.unshift(...await musicRead({ signal: controller.signal })); }
            catch (error) {
              if (controller.signal.aborted) throw controller.signal.reason;
              throw problem(503, 'Live music details are temporarily unavailable; no current music answer was generated.');
            }
            controller.signal.throwIfAborted();
          }
          if (needsOpportunities) {
            sources.unshift(await opportunitiesRead({ now: now(), signal: controller.signal,
              wallet: session.wallet, verified: session.verified }));
            session.opportunities = true;
            controller.signal.throwIfAborted();
          } else session.opportunities = false;
          let chainSource;
          if (intent) {
            const evidence = await chainRead(intent, { signal: controller.signal });
            controller.signal.throwIfAborted();
            ready();
            await authorized(request);
            sources.unshift(evidence);
            const { text: _text, ...reference } = evidence;
            chainSource = reference;
            session.chainIntent = intent;
          }
          let candidate, context, draft;
          const used = [];
          for (let attempt = 1; attempt <= 2; attempt++) {
            controller.signal.throwIfAborted();
            ready();
            await authorized(request);
            context = fitContext({ instructions, sources, messages, draft });
            if (needsOpportunities && !context.sources.some(source => source.kind === 'live-opportunities')) {
              throw problem(413, 'Ask about earning opportunities separately from the transaction; the live evidence will not fit together.');
            }
            if (session.calls >= 20) throw problem(429, 'This session has reached its pilot provider-call limit.');
            if (session.invitedBy === OPEN_ACCESS) {
              const reserved = accounting.reserveOpen(session.wallet, settings.maxCalls, { period: new Date(settings.openUntil).toISOString(),
                walletCalls: settings.openWalletCalls, totalCalls: settings.openTotalCalls });
              if (!reserved.ok) throw problem(429, openLimit[reserved.reason]);
            } else if (!accounting.reserve(session.wallet, settings.maxCalls)) throw problem(429, openLimit.budget);
            session.calls++;
            used.push(route);
            const started = performance.now();
            let outcome = 'error', usage = null;
            try {
              candidate = await modelCall({ ...context, apiKey: settings.apiKey, model: route.model, signal: controller.signal });
              usage = validUsage(candidate.usage);
              controller.signal.throwIfAborted();
              outcome = candidate.review;
            } catch (error) {
              usage = usage || validUsage(error.usage);
              if (controller.signal.aborted) outcome = 'cancelled';
              throw controller.signal.aborted ? controller.signal.reason : error;
            } finally {
              accounting.finish(session.wallet, outcome, usage);
              metrics.record({ digest: pack.digest, route, attempt, outcome, usage, latencyMs: performance.now() - started });
            }
            const next = deeperRoute(pack.routing, route, candidate.review, attempt);
            if (!next) break;
            draft = { answer: candidate.answer, review: candidate.review, sourceIds: candidate.sources.map(source => source.id) };
            route = next;
          }
          controller.signal.throwIfAborted();
          ready();
          await authorized(request);
          const answer = finalAnswer(candidate);
          const projectCard = !answer.abstained ? projectRecommendation : null;
          if (projectCard) session.projectRecommendationShown = true;
          session.messages = [...context.messages, { role: 'assistant', content: answer.answer }].slice(-6);
          session.task = route.task;
          const result = { answer: answer.answer,
            sources: chainSource ? [chainSource, ...answer.sources.filter(source => source.id !== chainSource.id)] : answer.sources,
            projectRecommendation: projectCard,
            abstained: answer.abstained,
            handoffDigest: pack.digest, routing: {
              mode, task: route.task, models: used.map(item => item.model), tiers: used.map(item => item.tier),
              attempts: used.length, review: answer.review,
              escalation: used.length > 1 ? 'used' : answer.review === 'needs_deeper_review'
                ? (mode === 'balanced' ? 'tier_limit' : 'mode_limit') : 'not_needed',
            } };
          session.exchange = { id: token(), question: message.trim(), answer: result.answer,
            sources: result.sources, routing: result.routing, handoffDigest: pack.digest };
          counted = true;
          metrics.question(result.abstained ? 'unanswered' : 'answered', { escalated: used.length > 1 });
          if (result.abstained && session.verified) {
            unanswered.record({ question: message, outcome: answer.review, task: route.task, digest: pack.digest });
          }
          return send(200, { ...result, ...(session.verified ? { exchangeId: session.exchange.id,
            captured: result.abstained ? accounting.capture(session.wallet, session.exchange) : null } : {}) });
        } catch (error) {
          if (!counted) metrics.question(controller.signal.aborted ? 'cancelled' : 'errors');
          throw error;
        } finally {
          clearTimeout(timeout);
          response.off('close', disconnect);
          active.delete(key);
        }
      }
      throw problem(404, 'Unknown DBusker endpoint.');
    } catch (error) {
      const status = error.status || 503;
      // Do not log prompts, signatures, tokens, addresses, or provider response bodies.
      logger.error(`[dbusker] request failed (${status}): ${error.status ? error.message : 'service dependency failure'}`);
      send(status, { error: error.status ? error.message : 'DBusker is unavailable. Please try later or contact the steward.' });
    }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  const sweep = setInterval(() => {
    accounting.purge();
    for (const [key, challenge] of challenges) if (challenge.expires <= now()) challenges.delete(key);
    for (const [key, entry] of rates) if (entry.expires <= now()) rates.delete(key);
    for (const [key, session] of sessions) if (session.expires <= now()) sessions.delete(key);
    for (const [key, controller] of active) {
      try {
        ready();
        const session = sessions.get(key);
        if (!session || (session.invitedBy === OPEN_ACCESS ? !openNow() : !access().wallets.has(session.invitedBy))) {
          throw problem(403, 'DBusker access has ended.');
        }
      } catch {
        controller.abort(problem(403, 'DBusker access ended or the service was paused.'));
      }
    }
  }, 1000).unref();
  server.on('close', () => {
    clearInterval(sweep);
    for (const controller of active.values()) controller.abort(problem(503, 'DBusker is shutting down.'));
    if (!closed) { db.close(); closed = true; }
  });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const settings = loadSettings();
  const server = createAgentServer(settings);
  server.listen(Number(process.env.DBUSKER_PORT || 8788), process.env.DBUSKER_HOST || '127.0.0.1', () => {
    console.log(`[dbusker] listening; live chat ${settings.enabled ? 'enabled subject to approval/access checks' : 'disabled'}` +
      (settings.openUntil > Date.now() ? `; open to every Base wallet until ${new Date(settings.openUntil).toISOString()}` : ''));
  });
  for (const event of ['SIGINT', 'SIGTERM']) process.on(event, () => server.close());
}
