const test = require('node:test');
const assert = require('node:assert/strict');

test('network summary counts actual registrations and recent successes, never a fictional swarm', async () => {
  const { pinnerHealth, pinnerNetworkSummary } = await import('../js/pinner-network-view.mjs');
  const now = Date.parse('2026-11-26T10:00:00Z');
  const active = { status: 'active', lastVerifiedAt: new Date(now - 60000).toISOString(), qualified: true, lastCheck: { ok: true } };
  assert.deepEqual(pinnerNetworkSummary({ participants: [] }, now), { enrolled: 0, approved: 0, verified: 0, qualified: 0 });
  const stale = { ...active, lastVerifiedAt: '2026-11-20T10:00:00Z', qualified: false };
  const degraded = { ...active, lastCheck: { ok: false }, qualified: false };
  assert.equal(pinnerHealth(stale, now), 'unverified');
  assert.equal(pinnerHealth(degraded, now), 'degraded');
  assert.equal(pinnerHealth({ ...active, lastVerifiedAt: new Date(now + 60000).toISOString() }, now), 'unverified');
  assert.deepEqual(pinnerNetworkSummary({ participants: [active, stale, degraded, { status: 'pending' }, { status: 'suspended' }] }, now),
    { enrolled: 5, approved: 3, verified: 1, qualified: 1 });
});

test('weekly standing explains collecting, low, stale and qualified nodes instead of a bare 100% / 90%', async () => {
  const { pinnerQualification } = await import('../js/pinner-qualification.mjs');
  const now = Date.parse('2026-11-30T14:00:00Z');
  const close = Date.parse('2026-12-07T05:00:00Z');
  const node = { status: 'active', successfulChecks: 1, failedChecks: 0, qualified: false,
    lastVerifiedAt: '2026-11-30T13:26:00Z', nextCheckAt: '2026-11-30T14:30:00Z' };
  const first = pinnerQualification(node, { now, closeAt: close });
  assert.equal(first.state, 'collecting');
  assert.equal(first.headline, '1 of 20 checks this week');
  assert.deepEqual([first.checksLeft, first.meter], [19, { value: 1, max: 20 }]);
  assert.equal(first.detail, '19 more checks to go, about one an hour. At 20 checks, up to 2 may fail (90% must pass).');
  assert.ok(!/100(\.0)?%/.test(first.headline + first.detail));
  assert.match(pinnerQualification({ ...node, successfulChecks: 3, failedChecks: 1 }, { now, closeAt: close }).detail, /16 more checks to go, about one an hour; 1 failed so far\./);
  assert.equal(first.reachableThisWeek, true);
  assert.equal(pinnerQualification(node, { now: close - 3600000, closeAt: close }).reachableThisWeek, false);
  assert.match(pinnerQualification(node, { now: close - 3600000, closeAt: close }).detail, /next full week is the first that can pay/);
  assert.equal(pinnerQualification({ ...node, successfulChecks: 15, failedChecks: 6 }, { now, closeAt: close }).state, 'low');
  assert.equal(pinnerQualification({ ...node, successfulChecks: 21, lastVerifiedAt: '2026-11-29T13:00:00Z' }, { now, closeAt: close }).state, 'stale');
  assert.equal(pinnerQualification({ ...node, successfulChecks: 21, qualified: true }, { now, closeAt: close }).headline, 'Qualified · 21 checks · 100% passing');
  assert.equal(pinnerQualification({ ...node, status: 'suspended' }, { now }).state, 'paused');
});

test('cost estimate uses incremental electricity plus hosting and rejects invalid hours or costs', async () => {
  const { monthlyPinnerCost } = await import('../js/pinner-network-view.mjs');
  assert.ok(Math.abs(monthlyPinnerCost({ watts: 10, hoursPerDay: 24, pricePerKwh: 0.15, hosting: 0 }) - 1.08) < 0.00001);
  assert.equal(monthlyPinnerCost({ watts: '0', hoursPerDay: '24', pricePerKwh: '0.2', hosting: '5' }), 5);
  for (const changes of [{ watts: -1 }, { hoursPerDay: 25 }, { pricePerKwh: '' }, { hosting: 'NaN' }]) {
    assert.throws(() => monthlyPinnerCost({ watts: 10, hoursPerDay: 24, pricePerKwh: 0.15, hosting: 0, ...changes }), /nonnegative/);
  }
});

test('a fresh scheduled sample or same-node setup proof lights music, but approval alone does not', async () => {
  const { musicSampleVerified } = await import('../js/pinner-rewards-ui.mjs');
  const now = Date.parse('2026-11-30T13:26:00Z');
  const node = { status: 'active', wallet: 'owner', peerId: 'original' };
  const report = { ...node, at: now - 60_000, ownershipCheck: { ok: true }, contentCheck: { ok: true } };
  assert.equal(musicSampleVerified(node, undefined, now), false);
  assert.equal(musicSampleVerified({ ...node, status: 'pending' }, report, now), true);
  for (const mismatch of [{ wallet: 'other' }, { peerId: 'replacement' }, { contentCheck: null }]) {
    assert.equal(musicSampleVerified(node, { ...report, ...mismatch }, now), false);
  }
  const checked = { ...node, lastCheck: { at: new Date(now).toISOString(), ok: true } };
  assert.equal(musicSampleVerified(checked, undefined, now), true);
  assert.equal(musicSampleVerified(checked, undefined, now + 86_400_001), false);
  assert.equal(musicSampleVerified({ ...checked, lastCheck: { ...checked.lastCheck, ok: false } }, report, now), false);
  assert.equal(musicSampleVerified({ ...checked, status: 'suspended' }, report, now), false);
});

test('earnings projection splits the pot, adds hardware and internet, and finds break-even', async () => {
  const { projectPinnerEarnings } = await import('../js/pinner-network-view.mjs');
  const base = { weeklyPot: 24, pinners: 2, hardware: 260, internet: 60, internetShare: 50, watts: 0, hoursPerDay: 24, pricePerKwh: 0.15, otherMonthly: 4, months: 24 };
  const result = projectPinnerEarnings(base);
  assert.equal(result.weekly, 12);
  assert.equal(result.monthlyCost, 34);
  assert.equal(result.points.length, 25);
  assert.equal(result.points[0].net, -260);
  assert.ok(Math.abs(result.breakEvenMonth - 260 / 18) < 1e-9);
  assert.ok(Math.abs(result.final - (18 * 24 - 260)) < 1e-9);
  assert.equal(projectPinnerEarnings({ ...base, pinners: 6 }).breakEvenMonth, null);
  for (const changes of [{ pinners: 0 }, { internetShare: 101 }, { months: 1.5 }, { hardware: -1 }, { weeklyPot: '' }]) {
    assert.throws(() => projectPinnerEarnings({ ...base, ...changes }), /nonnegative/);
  }
});

test('IPFS station identity prefers ENS, falls back to Discord, and always has a readable name', async () => {
  const { stationIdentity } = await import('../js/pinner-identity.mjs');
  const wallet = '0x807061df657a7697c04045da7d16d941861caabc';
  const discord = { discord: { displayName: 'Vac', avatarURI: 'https://cdn.discordapp.com/a.png', bannerURI: 'https://cdn.discordapp.com/b.png' } };
  const withEns = stationIdentity(wallet, discord, { name: 'jolly.eth', avatarURI: 'ipfs://bafyavatar', bannerURI: '' }, 'https://gw.test/ipfs/');
  assert.equal(withEns.name, 'jolly.eth');
  assert.deepEqual(withEns.avatar, ['https://gw.test/ipfs/bafyavatar', 'https://cdn.discordapp.com/a.png']);
  assert.equal(withEns.banner, 'https://cdn.discordapp.com/b.png');
  const discordOnly = stationIdentity(wallet, discord, null);
  assert.equal(discordOnly.name, 'Vac');
  assert.deepEqual(discordOnly.avatar, ['https://cdn.discordapp.com/a.png']);
  const bare = stationIdentity(wallet, {}, null);
  assert.equal(bare.name, '0x8070…aabc');
  assert.deepEqual(bare.avatar, []);
  assert.equal(bare.banner, '');
});

test('pinner header and controls stay fixed when scrolling across the former collapse threshold', { timeout: 60000 }, async t => {
  const { createRequire } = require('node:module');
  const { readFile, access } = require('node:fs/promises');
  const { join } = require('node:path');
  const root = join(__dirname, '..');
  let chromium;
  try { ({ chromium } = createRequire(join(root, 'discord-bot/package.json'))('playwright-core')); }
  catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome');
  if (!chromium || !await access(executablePath).then(() => true, () => false)) {
    return t.skip('Playwright and a Chromium executable are needed for this browser test');
  }
  const index = await readFile(join(root, 'index.html'), 'utf8');
  const dialog = index.match(/<dialog id="community-pin-dialog"[\s\S]*?<\/dialog>/)?.[0];
  const importMap = index.match(/<script type="importmap">[\s\S]*?<\/script>/)?.[0];
  assert.ok(dialog && importMap);
  const browser = await chromium.launch({ executablePath, headless: true });
  t.after(() => browser.close());
  for (const [width, reducedMotion] of [[390, 'no-preference'], [1280, 'no-preference'], [390, 'reduce']]) {
    await t.test(`${width}px, ${reducedMotion}`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== 'https://pinner.test') return route.abort();
        if (url.pathname === '/') return route.fulfill({ contentType: 'text/html',
          body: `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">${importMap}<link rel="stylesheet" href="/css/styles.css">${dialog}` });
        if (!/^\/(?:js|css|img)\/[\w.-]+$/.test(url.pathname)) return route.fulfill({ status: 404 });
        return route.fulfill({ path: join(root, url.pathname),
          contentType: /\.(mjs|js)$/.test(url.pathname) ? 'text/javascript' : undefined });
      });
      await page.goto('https://pinner.test/');
      await page.evaluate(async () => {
        window.DecentConfig = { ipfsUploadServiceUrl: location.origin };
        window._wallet = { address: `0x${'12'.repeat(20)}`, signer: {
          signMessage: async () => 'mock-signature', provider: { getNetwork: async () => ({ chainId: 8453 }) },
        } };
        const { PINNER_FUND, PINNER_POLICY } = await import('/js/pinner-rewards.mjs');
        const { SETTLEMENT_ROUTER_ADDRESS } = await import('/js/fund-admin.mjs');
        const { initCommunityPinning } = await import('/js/community-pinning.mjs');
        initCommunityPinning({ fetchImpl: async (url, options) => {
          const path = new URL(url).pathname;
          const marker = 'bafy' + 'x'.repeat(40);
          if (path === '/api/v0/id') return Response.json({ ID: window.testPinners[0].peerId });
          if (path === '/api/v0/pin/ls') return Response.json({ Keys: { [marker]: { Type: 'recursive' } } });
          if (path === '/api/v0/swarm/addrs/autonat') return Response.json({ reachability: 'Private' });
          if (path.endsWith('/manifest')) return Response.json({ schemaVersion: 1, entries: [], entryCount: 0, rewardStatus: 'active' });
          const command = options?.body && JSON.parse(options.body);
          return Response.json({ ready: true, rewardStatus: 'active', features: { nodeDiagnostics: true }, chainId: 8453, fundSlug: PINNER_FUND, policy: PINNER_POLICY,
            routerAddress: SETTLEMENT_ROUTER_ADDRESS, nextCloseAt: new Date().toISOString(),
            participants: window.testPinners || [], receipts: [], fund: { availableUnits: '0', reservedUnits: '0' },
            ...(command?.action === 'diagnose' ? { diagnostics: { ownershipCid: marker,
              ownershipCheck: { ok: false, reason: 'Registered IPFS peer is not reachable' }, contentCheck: null } } : {}) });
        } });
        window.dispatchEvent(new CustomEvent('open-community-pinning'));
      });
      await page.locator('.pinner-network-map').waitFor();
      for (const tab of ['network', 'mine', 'cost']) {
        await page.locator(`[data-pinner-page="${tab}"]`).click();
        const measurements = await page.evaluate(async tab => {
          const dialog = document.querySelector('#community-pin-dialog');
          const panel = dialog.querySelector(`[data-pinner-panel="${tab}"]`);
          panel.style.minHeight = '1600px';
          const header = dialog.querySelector('.pinner-canopy-head');
          const button = dialog.querySelector('#community-pin-cancel');
          const measure = () => [header.getBoundingClientRect().height, header.getBoundingClientRect().top,
            button.getBoundingClientRect().top, dialog.scrollTop];
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const baseline = measure();
          const samples = [];
          for (const target of [44, 49, 80, 400, 49, 44, 0]) {
            dialog.scrollTop = target;
            const start = performance.now();
            do {
              await new Promise(requestAnimationFrame);
              samples.push({ target, actual: measure() });
            } while (performance.now() - start < 400);
          }
          return { baseline, samples };
        }, tab);
        for (const { target, actual } of measurements.samples) {
          for (let dimension = 0; dimension < 3; dimension++) {
            assert.ok(Math.abs(actual[dimension] - measurements.baseline[dimension]) <= 1,
              `${tab}: header/control geometry changed at scroll ${target}: ${actual}`);
          }
          assert.ok(Math.abs(actual[3] - target) <= 1, `${tab}: scroll jumped from ${target} to ${actual[3]}`);
        }
      }
      if (width === 390 && reducedMotion === 'reduce') {
        await page.locator('[data-pinner-page="mine"]').click();
        await page.getByRole('button', { name: 'Pin music', exact: true }).waitFor();
        await page.evaluate(() => {
          window.testPinners = [{ wallet: window._wallet.address, peerId: '12D3' + 'x'.repeat(44), status: 'active',
            successfulChecks: 1, failedChecks: 0, availabilityBps: 10000, estimatedUnits: '0',
            lastVerifiedAt: new Date().toISOString(), lastCheck: { ok: true, at: new Date().toISOString() },
            nextCheckAt: new Date(Date.now() + 60_000).toISOString() }];
        });
        await page.locator('#community-pinner-network-refresh').click();
        await page.locator('#pinner-music-step.is-verified').waitFor();
        assert.equal(await page.getByRole('button', { name: 'Pin music', exact: true }).count(), 0);
        assert.equal(await page.locator('#community-pin-start').isVisible(), false);
        assert.equal(await page.locator('.pinner-checklist .is-done').filter({ hasText: 'Music verified' }).count(), 1);
        assert.match(await page.locator('.pinner-personal').first().textContent(), /Next check due:/);
        await page.getByText('Manage pins and backups', { exact: true }).click();
        assert.equal(await page.locator('#community-pin-start').isVisible(), true);
        await page.getByText('Manage pins and backups', { exact: true }).click();
        await page.evaluate(() => {
          window.testPinners[0].failedChecks++;
          window.testPinners[0].lastCheck = { ok: false, at: new Date().toISOString(), reason: 'Registered IPFS peer is not reachable' };
        });
        await page.locator('#community-pinner-network-refresh').click();
        await page.locator('.pinner-checklist .is-waiting').filter({ hasText: 'awaiting a successful music check' }).waitFor();
        assert.match(await page.locator('.pinner-personal').first().textContent(), /After a power outage or router restart: quit and reopen IPFS Desktop/);
        assert.equal(await page.locator('#pinner-music-step.is-verified').count(), 0);
        assert.equal(await page.getByRole('button', { name: 'Pin music', exact: true }).count(), 0);
        assert.equal(await page.locator('#community-pin-start').isVisible(), false);
        await page.getByRole('button', { name: 'Check my setup' }).click();
        await page.locator('.pinner-setup-report, .pinner-status.is-error').first().waitFor({ timeout: 5000 });
        assert.ok(await page.locator('.pinner-setup-report').count(), await page.locator('.pinner-status.is-error').allTextContents());
        assert.match(await page.locator('.pinner-setup-report').textContent(), /Music was not tested.*You are still approved/s);
        assert.deepEqual(await page.locator('.pinner-outage-steps li').allTextContents(), [
          'Quit and reopen IPFS Desktop so your router maps a fresh public swarm port.',
          'Wait a minute or two until IPFS Desktop reports Public reachability.',
          'Click Check my setup. It saves your new address for scheduled checks.',
          'Keep your marker: do not replace it, re-enroll or pay. Never expose port 5001.',
        ]);
        assert.equal(await page.getByRole('button', { name: 'Pin music', exact: true }).count(), 0);
        await page.evaluate(() => {
          window.testPinners[0].lastCheck = { ok: true, at: new Date().toISOString() };
          window.dispatchEvent(new Event('online'));
        });
        await page.locator('#pinner-music-step.is-verified').waitFor();
        assert.equal(await page.locator('.pinner-setup-report').count(), 0);
        await page.evaluate(() => { window._wallet = null; document.dispatchEvent(new Event('wallet-disconnected')); });
        await page.getByRole('button', { name: 'Pin music', exact: true }).waitFor();
        assert.equal(await page.locator('#pinner-music-step.is-verified').count(), 0);
      }
      assert.deepEqual(errors, []);
      await page.close();
    });
  }
});
