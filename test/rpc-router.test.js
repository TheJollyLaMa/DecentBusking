const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const moduleUrl = pathToFileURL(path.join(__dirname, '..', 'discord-bot', 'rpc-router.js')).href;
const PAID = 'https://base-mainnet.g.alchemy.com/v2/SECRETKEY';
const PUBLIC = 'https://mainnet.base.org';

function mockFetch(handlers) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, method: body.method, params: body.params });
    const reply = await handlers[url](body);
    if (reply.status) return { ok: false, status: reply.status, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: body.id, ...reply }) };
  };
  return { fetchImpl, calls };
}

test('env endpoints: Alchemy overrides become the paid tier and public URLs stay as fallback', async () => {
  const { baseRpcEndpointsFromEnv } = await import(moduleUrl);
  const assets = { rpcUrl: 'https://base-rpc.publicnode.com', rpcFallbackUrls: ['https://mainnet.base.org'] };
  const { publicUrls, paidUrls } = baseRpcEndpointsFromEnv({ BASE_RPC_URL: PAID, BASE_LOGS_RPC_URL: PAID, PAYROLL_ARCHIVE_RPC_URL: PUBLIC }, assets);
  assert.deepEqual(paidUrls, [PAID]);
  assert.deepEqual(publicUrls, ['https://base-rpc.publicnode.com', 'https://mainnet.base.org', 'https://base.gateway.tenderly.co',
    'https://base-mainnet.public.blastapi.io', 'https://base.drpc.org']);
  assert.deepEqual(baseRpcEndpointsFromEnv({ BASE_PUBLIC_RPC_URLS: 'https://a.example, https://b.example' }).publicUrls,
    ['https://a.example', 'https://b.example']);
});

test('reads go public-first, fail over to paid on rate limits, and trip the breaker', async () => {
  const { createRpcRouter } = await import(moduleUrl);
  let time = 1_000_000;
  const { fetchImpl, calls } = mockFetch({
    [PUBLIC]: () => ({ error: { code: -32011, message: 'request limit reached' } }),
    [PAID]: () => ({ result: '0x2a' }),
  });
  const router = createRpcRouter({ publicUrls: [PUBLIC], paidUrls: [PAID], fetchImpl, now: () => time });
  assert.deepEqual(await router.request('read', 'eth_call', [{ to: '0x1' }, 'latest']), { result: '0x2a' });
  assert.deepEqual(calls.map(call => call.url), [PUBLIC, PAID]);
  calls.length = 0;
  await router.request('read', 'eth_call', [{ to: '0x2' }, 'latest']);
  assert.deepEqual(calls.map(call => call.url), [PAID, PUBLIC].slice(0, 1), 'open breaker skips the rate-limited public endpoint');
  time += 31_000;
  calls.length = 0;
  await router.request('read', 'eth_call', [{ to: '0x3' }, 'latest']);
  assert.equal(calls[0].url, PUBLIC, 'breaker closes after the cooldown');
  const health = router.health();
  assert.equal(JSON.stringify(health).includes('SECRETKEY'), false);
  assert.equal(health.endpoints.find(endpoint => endpoint.tier === 'public').rateLimited, 2);
});

test('public endpoint rate-limit wording is classified as a limit before unsupported-provider wording', async () => {
  const { classifyRpcError } = await import(moduleUrl);
  assert.equal(classifyRpcError({
    code: -32011,
    message: 'You reached Public endpoint rate limit, please upgrade to paid plan',
  }), 'limit');
});

test('logs and critical calls go paid-first; paid outages fall back to public', async () => {
  const { createRpcRouter } = await import(moduleUrl);
  const { fetchImpl, calls } = mockFetch({ [PUBLIC]: () => ({ result: [] }), [PAID]: () => ({ status: 503 }) });
  const router = createRpcRouter({ publicUrls: [PUBLIC], paidUrls: [PAID], fetchImpl });
  assert.deepEqual(await router.request('read', 'eth_getLogs', [{ fromBlock: '0x0', toBlock: '0x7d0' }]), { result: [] });
  assert.deepEqual(calls.map(call => call.url), [PAID, PUBLIC]);
  const small = mockFetch({ [PUBLIC]: () => ({ result: [] }), [PAID]: () => ({ result: [] }) });
  const smallRouter = createRpcRouter({ publicUrls: [PUBLIC], paidUrls: [PAID], fetchImpl: small.fetchImpl });
  await smallRouter.request('logs', 'eth_getLogs', [{ fromBlock: '0x0', toBlock: '0x10' }]);
  assert.equal(small.calls[0].url, PUBLIC, 'small tail scans try public first');
  await smallRouter.request('read', 'eth_estimateGas', [{}]);
  assert.equal(small.calls.at(-1).url, PAID, 'estimateGas is critical');
});

test('getLogs ranges that are too large are split and merged', async () => {
  const { createRpcRouter } = await import(moduleUrl);
  const { fetchImpl, calls } = mockFetch({
    [PAID]: ({ params: [filter] }) => {
      const from = Number.parseInt(filter.fromBlock, 16);
      const to = Number.parseInt(filter.toBlock, 16);
      if (to - from + 1 > 500) return { error: { code: -32600, message: 'eth_getLogs is limited to a 500 block range' } };
      return { result: [{ blockNumber: filter.fromBlock }] };
    },
  });
  const router = createRpcRouter({ paidUrls: [PAID], fetchImpl });
  const outcome = await router.request('logs', 'eth_getLogs', [{ fromBlock: '0x0', toBlock: '0x7cf' }]);
  assert.equal(outcome.result.length, 4);
  assert.deepEqual(outcome.result.map(log => log.blockNumber), ['0x0', '0x1f4', '0x3e8', '0x5dc']);
  assert.equal(router.health().endpoints[0].breaker.open, false, 'range errors do not trip the breaker');
  assert.ok(calls.length >= 5);
});

test('reverts are returned as-is without failover', async () => {
  const { createRpcRouter } = await import(moduleUrl);
  const { fetchImpl, calls } = mockFetch({ [PUBLIC]: () => ({ error: { code: 3, message: 'execution reverted', data: '0x' } }), [PAID]: () => ({ result: '0x' }) });
  const router = createRpcRouter({ publicUrls: [PUBLIC], paidUrls: [PAID], fetchImpl });
  assert.equal((await router.request('read', 'eth_call', [{}, 'latest'])).error.message, 'execution reverted');
  assert.equal(calls.length, 1);
});

test('internal server errors fail over and trip the faulting endpoint; reverts with that code stay final', async () => {
  const { createRpcRouter, classifyRpcError } = await import(moduleUrl);
  const { fetchImpl, calls } = mockFetch({
    [PUBLIC]: () => ({ error: { code: -32603, message: 'Internal server error' } }),
    [PAID]: () => ({ result: '0x2a' }),
  });
  const router = createRpcRouter({ publicUrls: [PUBLIC], paidUrls: [PAID], fetchImpl });
  assert.equal((await router.request('read', 'eth_blockNumber')).result, '0x2a');
  assert.deepEqual(calls.map(call => call.url), [PUBLIC, PAID]);
  assert.equal(router.health().endpoints.find(entry => entry.tier === 'public').breaker.open, true);
  assert.equal(classifyRpcError({ code: -32603, message: 'execution reverted: paused' }), 'final');
});

test('getLogs skips a node behind the chain head without splitting the range', async () => {
  const { createRpcRouter } = await import(moduleUrl);
  const { fetchImpl, calls } = mockFetch({
    [PUBLIC]: () => ({ error: { code: -32603, message: 'block range extends beyond current head block: requested 67707636, head 67703925' } }),
    [PAID]: () => ({ result: [{ blockNumber: '0x40922eb' }] }),
  });
  const router = createRpcRouter({ publicUrls: [PUBLIC], paidUrls: [PAID], fetchImpl });
  const outcome = await router.request('logs', 'eth_getLogs', [{ fromBlock: '0x40922eb', toBlock: '0x4092311' }]);
  assert.equal(outcome.result.length, 1);
  assert.equal(calls.length, 2, 'stale-head errors are not treated as an oversized range');
  assert.equal(router.health().endpoints.find(entry => entry.tier === 'public').breaker.open, true);
});

test('a resent transaction reported as already known resolves to its hash', async () => {
  const { createRpcRouter } = await import(moduleUrl);
  const { keccak256 } = require(path.join(__dirname, '..', 'discord-bot', 'node_modules', 'ethers'));
  const raw = '0x02f86a';
  const { fetchImpl } = mockFetch({
    [PAID]: () => { throw new Error('socket hang up'); },
    [PUBLIC]: () => ({ error: { code: -32000, message: 'already known' } }),
  });
  const router = createRpcRouter({ publicUrls: [PUBLIC], paidUrls: [PAID], fetchImpl });
  assert.deepEqual(await router.request('critical', 'eth_sendRawTransaction', [raw]), { result: keccak256(raw) });
});

test('identical in-flight reads are coalesced and blockNumber is cached briefly', async () => {
  const { createRpcRouter } = await import(moduleUrl);
  let time = 0;
  const { fetchImpl, calls } = mockFetch({ [PUBLIC]: async () => ({ result: '0x10' }) });
  const router = createRpcRouter({ publicUrls: [PUBLIC], fetchImpl, now: () => time });
  await Promise.all([router.request('read', 'eth_call', [{ to: '0x1' }]), router.request('read', 'eth_call', [{ to: '0x1' }])]);
  assert.equal(calls.length, 1);
  await router.request('read', 'eth_blockNumber', []);
  await router.request('read', 'eth_blockNumber', []);
  assert.equal(calls.length, 2);
  time += 2500;
  await router.request('read', 'eth_blockNumber', []);
  assert.equal(calls.length, 3);
});

test('CU budget guard moves large log scans to public once the soft limit is hit', async () => {
  const { createRpcRouter } = await import(moduleUrl);
  const { fetchImpl, calls } = mockFetch({ [PUBLIC]: () => ({ result: [] }), [PAID]: () => ({ result: [] }) });
  const router = createRpcRouter({ publicUrls: [PUBLIC], paidUrls: [PAID], fetchImpl, dailyCuSoftLimit: 100 });
  await router.request('logs', 'eth_getLogs', [{ fromBlock: '0x0', toBlock: '0x7d0' }]);
  await router.request('logs', 'eth_getLogs', [{ fromBlock: '0x7d1', toBlock: '0xfa0' }]);
  assert.deepEqual(calls.map(call => call.url), [PAID, PAID]);
  await router.request('logs', 'eth_getLogs', [{ fromBlock: '0xfa1', toBlock: '0x1770' }]);
  assert.equal(calls.at(-1).url, PUBLIC);
  assert.equal(router.health().computeUnits.overBudget, false);
  await router.request('critical', 'eth_call', [{ to: '0x9' }, 'latest']);
  assert.equal(calls.at(-1).url, PUBLIC, 'critical-tier reads also go public once over budget');
  await router.request('critical', 'eth_sendRawTransaction', ['0x01']);
  assert.equal(calls.at(-1).url, PAID, 'critical calls are never throttled');
});

test('router providers work as ethers providers', async () => {
  const { createRpcRouter } = await import(moduleUrl);
  const { fetchImpl } = mockFetch({ [PUBLIC]: ({ method }) => ({ result: method === 'eth_blockNumber' ? '0x64' : '0x' }) });
  const router = createRpcRouter({ publicUrls: [PUBLIC], fetchImpl });
  const provider = router.provider('read', 'test-consumer');
  assert.equal(await provider.getBlockNumber(), 100);
  assert.equal(router.provider('read', 'test-consumer'), provider);
  assert.notEqual(router.provider('read', 'another-consumer'), provider);
  assert.match(router.describe(), /test-consumer=read/);
});

test('range errors delivered with non-200 HTTP status still trigger splitting', async () => {
  const { createRpcRouter } = await import(moduleUrl);
  const fetchImpl = async (url, init) => {
    const { id, params: [filter] } = JSON.parse(init.body);
    const span = Number.parseInt(filter.toBlock, 16) - Number.parseInt(filter.fromBlock, 16) + 1;
    if (span > 10000) return { ok: false, status: 400, json: async () => ({ id, error: { code: 35, message: 'ranges over 10000 blocks are not supported on free plan' } }) };
    return { ok: true, status: 200, json: async () => ({ id, result: [filter.fromBlock] }) };
  };
  const router = createRpcRouter({ publicUrls: [PUBLIC], fetchImpl });
  const outcome = await router.request('logs', 'eth_getLogs', [{ fromBlock: '0x0', toBlock: '0x4e1f' }]);
  assert.equal(outcome.result.length, 2);
});

test('monthly budget paces spending: conserve when ahead of pace, critical-only after the spendable share', async () => {
  const { createRpcRouter, BUDGET_MODES } = await import(moduleUrl);
  const time = Date.UTC(2026, 9, 24, 12); // Oct 24 — the last week of the month
  const { fetchImpl, calls } = mockFetch({ [PUBLIC]: () => ({ result: [] }), [PAID]: () => ({ result: '0x1' }) });
  const modes = [];
  const make = monthCu => createRpcRouter({ publicUrls: [PUBLIC], paidUrls: [PAID], fetchImpl, now: () => time,
    monthlyCuBudget: 1_000_000, initialUsage: { month: '2026-10', monthCu }, onModeChange: (mode, previous) => modes.push([previous, mode]) });

  assert.equal(make(500_000).mode(), BUDGET_MODES.normal);
  const conserving = make(800_000);
  assert.equal(conserving.mode(), BUDGET_MODES.conserve);
  await conserving.request('logs', 'eth_getLogs', [{ fromBlock: '0x0', toBlock: '0x7d0' }]);
  assert.equal(calls.at(-1).url, PUBLIC, 'backfills go public-first while conserving');
  await conserving.request('critical', 'eth_sendRawTransaction', ['0x01']);
  assert.equal(calls.at(-1).url, PAID, 'transactions stay on the paid tier');

  const reserved = make(950_000);
  assert.equal(reserved.mode(), BUDGET_MODES.criticalOnly);
  calls.length = 0;
  const publicDown = mockFetch({ [PUBLIC]: () => ({ status: 429 }), [PAID]: () => ({ result: '0x1' }) });
  const reservedDown = createRpcRouter({ publicUrls: [PUBLIC], paidUrls: [PAID], fetchImpl: publicDown.fetchImpl, now: () => time,
    monthlyCuBudget: 1_000_000, initialUsage: { month: '2026-10', monthCu: 950_000 } });
  await assert.rejects(reservedDown.request('read', 'eth_call', [{ to: '0x1' }, 'latest']), /HTTP 429/);
  assert.deepEqual(publicDown.calls.map(call => call.url), [PUBLIC], 'reads never touch the reserve');
  assert.deepEqual(await reservedDown.request('critical', 'eth_sendRawTransaction', ['0x02']), { result: '0x1' });

  assert.equal(make(1_000_000).mode(), BUDGET_MODES.exhausted);
  const health = make(800_000).health().budget;
  assert.equal(health.mode, BUDGET_MODES.conserve);
  assert.equal(health.reserve, 100_000);
  assert.ok(health.projectedMonthCu > 1_000_000);
});

function usageSummary(through, limit, used, amount = '101452107.48') {
  return { data: {
    billingPeriod: { startTime: '2026-12-01T00:00:00.000Z', endTime: '2027-01-01T00:00:00.000Z' },
    freshness: { dataThrough: new Date(through).toISOString() },
    usageLimit: { unit: 'USD', limit, used },
    totals: { monthToDate: { amount, unit: 'ALCHEMY_COMPUTE_UNIT', usd: used } },
  } };
}

test('account spending holds the reserve above the local estimate and follows cap changes without exposing billing', async () => {
  const { createRpcRouter } = await import(moduleUrl);
  const time = Date.UTC(2026, 11, 16, 3, 8);
  const summary = usageSummary(time - 60_000, '48', '45.65');
  const calls = [];
  const router = createRpcRouter({ now: () => time, paidUrls: [PAID], publicUrls: [PUBLIC],
    monthlyCuBudget: 106_000_000, initialUsage: { month: '2026-12', monthCu: 85_133_596 },
    alchemyUsageToken: 'test-billing-token', alchemyUsageTeamId: 'test-team',
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (url === PUBLIC) return new Response(null, { status: 429 });
      return Response.json(summary);
    } });
  assert.equal(router.mode(), 'conserve');
  await router.refreshAccountUsage();
  assert.equal(router.mode(), 'critical-only');
  assert.equal(calls[0].url, 'https://admin-api.alchemy.com/v1/usage/summary');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer test-billing-token');
  assert.equal(calls[0].init.headers['x-alchemy-dashboard-selected-team-id'], 'test-team');
  assert.equal(calls[0].init.redirect, 'error');
  await assert.rejects(router.request('read', 'eth_call', [{}, 'latest']), /HTTP 429/);
  assert.deepEqual(calls.slice(1).map(c => c.url), [PUBLIC]);
  assert.equal(router.health().budget.source, 'alchemy');
  assert.equal(router.health().budget.dataThrough, summary.data.freshness.dataThrough);
  assert.doesNotMatch(JSON.stringify([router.health(), router.usageSnapshot()]), /test-billing-token|test-team|45\.65|101452107|usageLimit/);
  assert.equal(router.usageSnapshot().monthCu, 85_133_596);
  for (const [limit, expected] of [['45.65', 'exhausted'], ['60', 'conserve'], ['120', 'normal']]) {
    summary.data.usageLimit.limit = limit;
    await router.refreshAccountUsage();
    assert.equal(router.mode(), expected);
  }
});

test('account readings replace only completed minutes, including after a delayed local restore', async () => {
  const { createRpcRouter } = await import(moduleUrl);
  let time = Date.UTC(2026, 11, 16, 3, 1);
  let summary = usageSummary(time, '1', '0.95', '950');
  const router = createRpcRouter({ now: () => time, paidUrls: [PAID], alchemyUsageToken: 'fixture',
    fetchImpl: async (url, init) => url === PAID ? Response.json({ id: JSON.parse(init.body).id, result: '0x1' }) : Response.json(summary) });
  const charge = () => router.request('critical', 'eth_call', [{}, 'latest']);
  await charge();
  time += 60_000;
  summary = usageSummary(time, '1', '0.95', '950');
  await charge();
  await router.refreshAccountUsage();
  router.restoreUsage({ month: '2026-12', monthCu: 10000 });
  assert.equal(router.mode(), 'critical-only', 'first 26 CU already included, second 26 pending');
  await router.refreshAccountUsage();
  await charge();
  assert.equal(router.mode(), 'exhausted', 'repeated cutoff did not drop pending charges');
  time += 60_000;
  summary = usageSummary(time, '1', '0.99', '990');
  await router.refreshAccountUsage();
  assert.equal(router.mode(), 'critical-only', 'new reading superseded both prior estimates');
});

test('account sync rejects invalid or late summaries, retains a stale reserve, and resets at UTC rollover', async () => {
  const { createRpcRouter } = await import(moduleUrl);
  let time = Date.UTC(2026, 11, 31, 23, 30);
  let response = () => new Response('private error', { status: 403 });
  const router = createRpcRouter({ now: () => time, paidUrls: [PAID], monthlyCuBudget: 1000,
    alchemyUsageToken: 'fixture', fetchImpl: () => response() });
  await assert.rejects(router.refreshAccountUsage(), { message: 'Alchemy usage HTTP 403' });
  assert.equal(router.health().budget.source, 'local');
  assert.equal(router.health().budget.sync, 'unavailable');
  response = () => Response.json(usageSummary(time, '1', '0.90'));
  await router.refreshAccountUsage();
  for (const bad of [usageSummary(time, '1', ''), usageSummary(time, '1', '-1'), usageSummary(time + 60000, '1', '0.1'),
    usageSummary(time - 60000, '1', '0.1'), { data: {} }]) {
    response = () => Response.json(bad);
    await assert.rejects(router.refreshAccountUsage(), /Invalid|stale/);
    assert.equal(router.mode(), 'critical-only');
  }
  time += 16 * 60_000;
  response = () => Response.json(usageSummary(time - 16 * 60_000, '10', '0.1'));
  await assert.rejects(router.refreshAccountUsage(), /stale/);
  assert.equal(router.health().budget.source, 'alchemy-stale');
  assert.equal(router.mode(), 'critical-only');
  time = Date.UTC(2027, 0, 1);
  await assert.rejects(router.refreshAccountUsage(), /Invalid/);
  assert.equal(router.health().budget.source, 'local');
  assert.equal(router.mode(), 'normal');
});

test('usage from a previous month is ignored and snapshots round-trip', async () => {
  const { createRpcRouter, BUDGET_MODES } = await import(moduleUrl);
  const time = Date.UTC(2026, 10, 1, 1);
  const { fetchImpl } = mockFetch({ [PAID]: () => ({ result: '0x1' }) });
  const router = createRpcRouter({ paidUrls: [PAID], fetchImpl, now: () => time, monthlyCuBudget: 1_000_000,
    initialUsage: { month: '2026-10', monthCu: 2_000_000 } });
  assert.equal(router.mode(), BUDGET_MODES.normal);
  await router.request('critical', 'eth_call', [{ to: '0x1' }, 'latest']);
  assert.deepEqual(router.usageSnapshot(), { month: '2026-11', monthCu: 26, day: '2026-11-01', dayCu: 26 });
});

test('an Alchemy spending-cap refusal switches to public-only until the probe window passes', async () => {
  const { createRpcRouter, BUDGET_MODES } = await import(moduleUrl);
  let time = Date.UTC(2026, 9, 27);
  let capped = true;
  const { fetchImpl, calls } = mockFetch({
    [PAID]: () => (capped ? { status: 429, error: undefined } : { result: '0xpaid' }),
    [PUBLIC]: () => ({ result: '0xpublic' }),
  });
  const paidCap = async (url, init) => {
    if (url === PAID && capped) {
      calls.push({ url });
      return { ok: false, status: 429, json: async () => ({ error: { code: 429, message: 'Monthly capacity limit exceeded. Upgrade your scaling policy.' } }) };
    }
    return fetchImpl(url, init);
  };
  const router = createRpcRouter({ publicUrls: [PUBLIC], paidUrls: [PAID], fetchImpl: paidCap, now: () => time });
  assert.deepEqual(await router.request('critical', 'eth_sendRawTransaction', ['0x03']), { result: '0xpublic' });
  assert.equal(router.mode(), BUDGET_MODES.exhausted);
  assert.equal(router.health().computeUnits.overBudget, true);
  calls.length = 0;
  await router.request('critical', 'eth_sendRawTransaction', ['0x04']);
  assert.deepEqual(calls.map(call => call.url), [PUBLIC]);
  time += 31 * 60_000;
  capped = false;
  assert.equal(router.mode(), BUDGET_MODES.normal);
  assert.equal(router.health().computeUnits.overBudget, false);
  assert.deepEqual(await router.request('critical', 'eth_sendRawTransaction', ['0x05']), { result: '0xpaid' });
});

test('the local cap limits critical paid fallbacks to one probe per cooldown window', async () => {
  const { createRpcRouter, BUDGET_MODES } = await import(moduleUrl);
  let time = Date.UTC(2026, 9, 27);
  const { fetchImpl, calls } = mockFetch({
    [PUBLIC]: () => ({ status: 503 }),
    [PAID]: () => ({ result: '0xpaid' }),
  });
  const router = createRpcRouter({
    publicUrls: [PUBLIC], paidUrls: [PAID], fetchImpl, now: () => time,
    monthlyCuBudget: 100, initialUsage: { month: '2026-10', monthCu: 100 },
    exhaustedProbeMs: 30 * 60_000,
  });
  assert.equal(router.mode(), BUDGET_MODES.exhausted);
  await router.request('critical', 'eth_call', [{ to: '0x1' }, 'latest']);
  assert.deepEqual(calls.map(call => call.url), [PUBLIC, PAID]);

  calls.length = 0;
  await assert.rejects(router.request('critical', 'eth_call', [{ to: '0x2' }, 'latest']), /HTTP 503/);
  assert.deepEqual(calls.map(call => call.url), [PUBLIC], 'requests share the already-claimed probe window');

  time += 30 * 60_000;
  calls.length = 0;
  await router.request('critical', 'eth_call', [{ to: '0x3' }, 'latest']);
  assert.deepEqual(calls.map(call => call.url), [PUBLIC, PAID], 'a new probe is allowed after cooldown');
});

test('successful public calls do not consume the exhausted paid probe', async () => {
  const { createRpcRouter } = await import(moduleUrl);
  let publicUp = true;
  const { fetchImpl, calls } = mockFetch({
    [PUBLIC]: () => publicUp ? { result: '0xpublic' } : { status: 503 },
    [PAID]: () => ({ result: '0xpaid' }),
  });
  const router = createRpcRouter({
    publicUrls: [PUBLIC], paidUrls: [PAID], fetchImpl, now: () => Date.UTC(2026, 9, 27),
    monthlyCuBudget: 100, initialUsage: { month: '2026-10', monthCu: 100 },
  });
  await router.request('critical', 'eth_sendRawTransaction', ['0x01']);
  publicUp = false;
  assert.deepEqual(await router.request('critical', 'eth_sendRawTransaction', ['0x02']), { result: '0xpaid' });
  assert.deepEqual(calls.map(call => call.url), [PUBLIC, PUBLIC, PAID]);
});

test('concurrent exhausted requests share one actual paid attempt, including across paid endpoints', async () => {
  const { createRpcRouter } = await import(moduleUrl);
  const otherPaid = 'https://other.example/rpc';
  const { fetchImpl, calls } = mockFetch({
    [PUBLIC]: () => ({ status: 503 }),
    [PAID]: () => ({ status: 503 }),
    [otherPaid]: () => ({ result: '0xpaid' }),
  });
  const router = createRpcRouter({
    publicUrls: [PUBLIC], paidUrls: [PAID, otherPaid], fetchImpl, now: () => Date.UTC(2026, 9, 27),
    monthlyCuBudget: 100, initialUsage: { month: '2026-10', monthCu: 100 },
  });
  const outcomes = await Promise.allSettled([
    router.request('critical', 'eth_sendRawTransaction', ['0x01']),
    router.request('critical', 'eth_sendRawTransaction', ['0x02']),
  ]);
  assert.ok(outcomes.every(outcome => outcome.status === 'rejected'));
  assert.equal(calls.filter(call => call.url === PAID || call.url === otherPaid).length, 1);
});

test('free-tier "archive" refusals skip the endpoint without tripping its breaker', async () => {
  const { createRpcRouter } = await import(moduleUrl);
  const OTHER = 'https://base.gateway.tenderly.co';
  const fetchImpl = async (url, init) => {
    const { id } = JSON.parse(init.body);
    if (url === PUBLIC) return { ok: false, status: 403, json: async () => ({ id, error: { code: -32602, message: 'Archive requests require a personal token.' } }) };
    return { ok: true, status: 200, json: async () => ({ id, result: [] }) };
  };
  const router = createRpcRouter({ publicUrls: [PUBLIC, OTHER], fetchImpl });
  await router.request('logs', 'eth_getLogs', [{ fromBlock: '0x0', toBlock: '0x10' }]);
  const endpoint = router.health().endpoints.find(entry => entry.label.includes('mainnet.base.org'));
  assert.equal(endpoint.breaker.open, false);
  assert.equal(endpoint.rateLimited, 0);
});

test('read-tier eth_call results are cached briefly, longer while conserving', async () => {
  const { createRpcRouter } = await import(moduleUrl);
  let time = Date.UTC(2026, 9, 2);
  const { fetchImpl, calls } = mockFetch({ [PUBLIC]: () => ({ result: '0x1' }) });
  const router = createRpcRouter({ publicUrls: [PUBLIC], fetchImpl, now: () => time });
  await router.request('read', 'eth_call', [{ to: '0x1' }, 'latest']);
  await router.request('read', 'eth_call', [{ to: '0x1' }, 'latest']);
  assert.equal(calls.length, 1);
  await router.request('critical', 'eth_call', [{ to: '0x1' }, 'latest']);
  assert.equal(calls.length, 2, 'critical reads are never served from cache');
  time += 11_000;
  await router.request('read', 'eth_call', [{ to: '0x1' }, 'latest']);
  assert.equal(calls.length, 3);
});

test('restoreUsage adds pre-restart spend to post-boot spend for the current month only', async () => {
  const { createRpcRouter } = await import(moduleUrl);
  const time = Date.UTC(2026, 9, 20, 6);
  const { fetchImpl } = mockFetch({ [PAID]: () => ({ result: '0x1' }) });
  const router = createRpcRouter({ paidUrls: [PAID], fetchImpl, now: () => time, monthlyCuBudget: 1_000_000 });
  await router.request('critical', 'eth_call', [{ to: '0x1' }, 'latest']);
  assert.equal(router.restoreUsage({ month: '2026-09', monthCu: 999_999 }), false);
  assert.equal(router.restoreUsage({ month: '2026-10', monthCu: 700_000, day: '2026-10-20', dayCu: 40_000 }), true);
  assert.deepEqual(router.usageSnapshot(), { month: '2026-10', monthCu: 700_026, day: '2026-10-20', dayCu: 40_026 });
});

test('pacing dead band is stable, recovers on headroom, and never delays reserve or exhaustion', async () => {
  const { createRpcRouter } = await import(moduleUrl);
  let time = Date.UTC(2026, 9, 16);
  const { fetchImpl } = mockFetch({ [PAID]: () => ({ result: '0x1' }) });
  const changes = [];
  const router = createRpcRouter({ paidUrls: [PAID], fetchImpl, now: () => time, monthlyCuBudget: 1_000_000,
    onModeChange: (mode, previous) => changes.push([previous, mode]) });
  const target = router.health().budget.pacedTarget;
  router.restoreUsage({ month: '2026-10', monthCu: target - 1 });
  assert.equal(router.mode(), 'normal');
  await router.request('critical', 'eth_call', [{ to: '0x1' }, 'latest']);
  assert.equal(router.mode(), 'conserve');
  for (let second = 0; second < 3600; second += 5) {
    time += 5000;
    assert.equal(router.mode(), 'conserve');
  }
  assert.deepEqual(changes, [['normal', 'conserve']], 'virtual hour is not a staging soak');
  time += 7 * 60 * 60_000;
  assert.equal(router.mode(), 'normal');
  router.restoreUsage({ month: '2026-10', monthCu: 900_000 - router.health().budget.monthCu });
  assert.equal(router.mode(), 'critical-only');
  router.restoreUsage({ month: '2026-10', monthCu: 100_000 });
  assert.equal(router.mode(), 'exhausted');
  assert.equal(router.health().computeUnits.overBudget, true);
  time = Date.UTC(2026, 10, 1);
  assert.equal(router.mode(), 'normal');
  assert.equal(router.health().budget.monthCu, 0);
  assert.equal(router.health().computeUnits.overBudget, false);
});

test('pacing thresholds are exact and the dead band does not carry into a new month', async () => {
  const { createRpcRouter } = await import(moduleUrl);
  let time = Date.UTC(2026, 9, 16);
  const { fetchImpl } = mockFetch({ [PAID]: () => ({ result: '0x1' }) });
  const router = createRpcRouter({ paidUrls: [PAID], fetchImpl, now: () => time, monthlyCuBudget: 3_100_000,
    initialUsage: { month: '2026-10', monthCu: 1_440_000 } });
  assert.equal(router.mode(), 'normal', 'exact pace line is normal');
  await router.request('critical', 'eth_call', [{}, 'latest']);
  assert.equal(router.mode(), 'conserve');
  time += 6 * 60 * 60_000 + 24_959;
  assert.equal(router.mode(), 'conserve', 'one millisecond before recovery');
  time += 1;
  assert.equal(router.mode(), 'normal', 'exact recovery line');

  const second = createRpcRouter({ paidUrls: [PAID], fetchImpl, now: () => time, monthlyCuBudget: 3_100_000,
    initialUsage: { month: '2026-10', monthCu: 1_500_000 } });
  assert.equal(second.mode(), 'conserve');
  time = Date.UTC(2026, 10, 1);
  assert.equal(second.mode(), 'normal');
});

test('paid attempts attribute consumers and expose restored but unitemized daily usage', async () => {
  const { createRpcRouter } = await import(moduleUrl);
  const time = Date.UTC(2026, 9, 20, 6);
  const { fetchImpl } = mockFetch({ [PAID]: () => ({ result: '0x1' }) });
  const router = createRpcRouter({ paidUrls: [PAID], fetchImpl, now: () => time,
    initialUsage: { month: '2026-10', monthCu: 900, day: '2026-10-20', dayCu: 400 } });
  await router.provider('read', 'screen-a').send('eth_getBalance', ['0x1', 'latest']);
  await router.provider('read', 'screen-b').send('eth_getBalance', ['0x2', 'latest']);
  const { budget, computeUnits } = router.health();
  assert.equal(budget.monthCu, 940);
  assert.equal(computeUnits.today, 440);
  assert.deepEqual(computeUnits.todayByMethod, { eth_getBalance: 40 });
  assert.deepEqual(computeUnits.todayByConsumer, { 'screen-a': 20, 'screen-b': 20 });
  assert.equal(computeUnits.todayUnattributed, 400);
});

test('paid CU accounting matches Alchemy-published EVM method costs', async () => {
  const { createRpcRouter } = await import(moduleUrl);
  const { fetchImpl } = mockFetch({ [PAID]: () => ({ result: '0x1' }) });
  const router = createRpcRouter({ paidUrls: [PAID], fetchImpl, now: () => Date.UTC(2026, 9, 20, 6) });
  for (const [method, params] of [
    ['eth_getLogs', [{ fromBlock: '0x1', toBlock: '0x2' }]],
    ['eth_getBalance', ['0x1', 'latest']],
    ['eth_getBlockByNumber', ['latest', false]],
    ['eth_getTransactionReceipt', ['0x1']],
    ['eth_getTransactionCount', ['0x1', 'latest']],
    ['eth_estimateGas', [{ to: '0x1' }]],
    ['eth_sendRawTransaction', ['0x01']],
    ['eth_gasPrice', []],
    ['eth_getCode', ['0x1', 'latest']],
  ]) await router.request('critical', method, params, 'cost-check');
  assert.deepEqual(router.health().computeUnits.todayByMethod, {
    eth_getLogs: 60,
    eth_getBalance: 20,
    eth_getBlockByNumber: 20,
    eth_getTransactionReceipt: 20,
    eth_getTransactionCount: 20,
    eth_estimateGas: 20,
    eth_sendRawTransaction: 40,
    eth_gasPrice: 20,
    eth_getCode: 20,
  });
  assert.equal(router.health().computeUnits.todayByConsumer['cost-check'], 240);
});

test('cached calls retain wallet and block distinctions while critical reads bypass them', async () => {
  const { createRpcRouter } = await import(moduleUrl);
  const { fetchImpl, calls } = mockFetch({ [PAID]: () => ({ result: '0x01' }) });
  const router = createRpcRouter({ paidUrls: [PAID], fetchImpl });
  const call = (from, tag, kind = 'fallback') => router.request(kind, 'eth_call', [{ to: '0x1', from }, tag]);
  await call('0xaaa', 'latest');
  await call('0xaaa', 'latest');
  await call('0xbbb', 'latest');
  await call('0xaaa', '0x1');
  await call('0xaaa', 'latest', 'read');
  await call('0xaaa', 'latest', 'critical');
  assert.equal(calls.length, 4);
});

test('browser-only screen cache respects parameters, expiration, errors and critical reads', async () => {
  const { createRpcRouter } = await import(moduleUrl);
  let time = 0;
  let failing = false;
  const { fetchImpl, calls } = mockFetch({ [PAID]: () => failing
    ? ({ error: { code: 3, message: 'execution reverted' } }) : ({ result: '0x01' }) });
  const router = createRpcRouter({ paidUrls: [PAID], fetchImpl, now: () => time });
  const code = ['0xaaa', 'finalized'];
  await router.request('fallback', 'eth_getCode', code);
  await router.request('fallback', 'eth_getCode', code);
  await router.request('fallback', 'eth_getCode', ['0xbbb', 'finalized']);
  await router.request('critical', 'eth_getCode', code);
  assert.equal(calls.length, 3);
  time += 10_000;
  failing = true;
  assert.ok((await router.request('fallback', 'eth_getCode', code)).error);
  assert.ok((await router.request('fallback', 'eth_getCode', code)).error);
  assert.equal(calls.length, 5, 'errors are never cached');
  failing = false;
  await router.request('fallback', 'eth_getBlockByNumber', ['finalized', false]);
  await router.request('fallback', 'eth_getBlockByNumber', ['finalized', false]);
  time += 2000;
  await router.request('fallback', 'eth_getBlockByNumber', ['finalized', false]);
  assert.equal(calls.length, 7);
  await router.request('fallback', 'eth_getCode', ['0xaaa', 'latest']);
  await router.request('fallback', 'eth_getCode', ['0xaaa', 'latest']);
  await router.request('fallback', 'eth_getBlockByNumber', ['latest', false]);
  await router.request('fallback', 'eth_getBlockByNumber', ['latest', false]);
  assert.equal(calls.length, 11, 'latest reads used by payment paths remain uncached');
});
