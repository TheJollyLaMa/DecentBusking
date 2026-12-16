const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFile, access } = require('node:fs/promises');
const { join } = require('node:path');
const { createRequire } = require('node:module');

const root = join(__dirname, '..');
let chromium;
try {
  chromium = createRequire(join(root, 'discord-bot/package.json'))('playwright-core').chromium;
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND') throw error;
}
const chrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome');

async function browserFixture(t) {
  if (!chromium || !await access(chrome).then(() => true, () => false)) {
    t.skip('Playwright and a Chromium executable are needed for this browser test');
    return null;
  }
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/') {
      const index = await readFile(join(root, 'index.html'), 'utf8');
      const importMap = index.match(/<script type="importmap">[\s\S]*?<\/script>/)?.[0];
      if (!importMap) { res.writeHead(500); return res.end('Production import map not found'); }
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end(`<!doctype html>${importMap}<link rel="stylesheet" href="/css/radio-programming.css"><main id="calendar"></main>`);
    }
    if (!/^\/(?:js|css)\/[\w.-]+$/.test(path)) { res.writeHead(404); return res.end(); }
    try {
      const content = await readFile(join(root, path));
      res.writeHead(200, { 'Content-Type': path.endsWith('.css') ? 'text/css' : 'text/javascript' });
      res.end(content);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  return { page, errors };
}

test('mixed referral editor offers one completion basket and resumes partial escrow without duplicate deposits', async t => {
  const fixture = await browserFixture(t);
  if (!fixture) return;
  const { page, errors } = fixture;
  const ethersPath = join(require.resolve('../discord-bot/node_modules/ethers'), '../..', 'dist/ethers.umd.min.js');
  await page.addScriptTag({ content: await readFile(ethersPath, 'utf8') });
  await page.route('**/supporter-inventory.mjs*', route => route.fulfill({
    contentType: 'text/javascript',
    body: `export async function loadSupporterInventory() { return [75,79].map(id => ({
      chainId:8453,contract:'0xe63ec9f8228720baac2fd528c0a6d06b3dc5439b',tokenId:String(id),
      name:id===75?'DecentBusking Supporter':'Canopy Supporter',balance:'3'})); }`,
  }));
  await page.evaluate(async () => {
    const owner = '0x807061df657a7697c04045da7d16d941861caabc';
    const real = window.ethers;
    window.commands = []; window.deposits = []; window.failSecond = true; window.failActivation = true;
    window.locked = {}; window.holdQuote = true;
    window.mockState = { revision: 1, campaigns: [], claims: [],
      features: { nftEscrow: 'reward-nft-escrow-v1', referralSettlementVersions: [] } };
    window.DecentConfig = { ipfsUploadServiceUrl: 'http://worker.test' };
    const provider = { getNetwork: async () => ({ chainId: 8453 }), getBalance: async () => 10n ** 18n };
    window._wallet = { address: owner, signer: { provider, signMessage: async () => 'fake-signature' } };
    const transfer = async (_from, _to, tokenId, amount, data) => {
      if (String(tokenId) === '79' && window.failSecond) throw new Error('Second escrow declined');
      window.deposits.push(String(tokenId));
      window.locked[String(tokenId)] = (window.locked[String(tokenId)] || 0n) + amount;
      window.deadline = Number(real.AbiCoder.defaultAbiCoder().decode(['bytes32','uint64'], data)[1]);
      return { hash: '0x' + '11'.repeat(32), wait: async () => ({ status: 1 }) };
    };
    transfer.staticCall = async () => {};
    window.ethers = { ...real, Contract: function () { return {
      held: async (_id, _token, tokenId) => window.locked[String(tokenId)] || 0n,
      escrows: async () => ({ depositor: owner, claimDeadline: window.deadline || 0 }),
      tokenKind: async () => 1,
      balanceOf: async () => 3n,
      safeTransferFrom: transfer,
      funds: async () => ({ exists: true, active: true }),
      fundBalances: async () => 10n ** 25n,
      paused: async () => Boolean(window.routerPaused),
      approvedAssets: async () => true,
      decimals: async () => 6,
    }; } };
    const originalFetch = window.fetch;
    window.fetch = async (url, options) => {
      if (String(url).includes('api.coinbase.com')) {
        if (window.holdQuote) await new Promise(resolve => { window.releaseQuote = resolve; });
        return Response.json({ data: { amount: '4000' } });
      }
      if (!String(url).includes('worker.test/api/promotions')) return originalFetch(url, options);
      if (options?.method === 'POST') {
        const { command } = JSON.parse(options.body); window.commands.push(command);
        if (command.action === 'save') {
          window.mockState.campaigns = [{ ...command.campaign, id: 'saved-referral', status: 'draft' }];
        } else if (command.action === 'status') {
          if (window.locked['75'] !== 2n || window.locked['79'] !== 2n) throw new Error('Publish before full escrow');
          if (window.failActivation) return Response.json({ error: 'Activation was not confirmed' }, { status: 409 });
          window.mockState.campaigns[0].status = command.status;
        }
        window.mockState.revision++;
      }
      return Response.json(structuredClone(window.mockState));
    };
    const { openReferralCampaignEditor } = await import('/js/referral-campaign-editor.mjs');
    openReferralCampaignEditor();
  });
  const dialog = page.locator('dialog[open]');
  assert.equal(await dialog.locator('.rc-row').count(), 8, 'new campaigns keep the compact row panel');
  await dialog.getByRole('button', { name: 'Gifts', exact: true }).click();
  assert.equal(await dialog.getByRole('checkbox', { name: 'Gift Supporters when the campaign succeeds', exact: true }).count(), 1);
  await dialog.locator('.rc-supporter-dropdown summary').click();
  assert.equal(await dialog.getByRole('checkbox', { name: 'Gift DecentBusking Supporter #75', exact: true }).isChecked(), true);
  await dialog.getByRole('checkbox', { name: 'Gift Canopy Supporter #79', exact: true }).check();
  await dialog.getByRole('button', { name: 'Budget', exact: true }).click();
  for (const role of ['Top10 match', 'Playback match']) {
    const select = dialog.getByRole('combobox', { name: `${role} currency`, exact: true });
    assert.equal(await select.locator('option').count(), 1);
    assert.equal(await select.inputValue(), 'usdc');
  }
  await dialog.getByRole('combobox', { name: 'Referrer currency', exact: true }).selectOption('eth');
  await page.waitForFunction(() => typeof window.releaseQuote === 'function');
  assert.equal(await dialog.getByRole('button', { name: 'Fund, escrow and activate campaign' }).isDisabled(), true);
  await page.evaluate(() => { window.holdQuote = false; window.releaseQuote(); });
  await dialog.getByRole('combobox', { name: 'New musician currency', exact: true }).selectOption('eth');
  await page.waitForFunction(() => document.querySelector('.rc-math').textContent === '8 conversions · Ξ0.03 + $80 total');
  await dialog.getByRole('button', { name: 'Referrers', exact: true }).click();
  for (const wallet of ['0x1111111111111111111111111111111111111111','0x2222222222222222222222222222222222222222']) {
    await dialog.getByRole('textbox', { name: 'Add referrer', exact: true }).fill(wallet);
    await dialog.getByRole('button', { name: 'Add referrer', exact: true }).click();
  }
  await dialog.getByRole('button', { name: 'Fund, escrow and activate campaign' }).click();
  await page.waitForFunction(() => document.querySelector('.rc-status').textContent.includes('backend update required'));
  assert.equal(await page.evaluate(() => window.commands.length), 0);
  await page.evaluate(() => {
    window.mockState.features.referralSettlementVersions = ['mixed-asset-v2'];
    window.routerPaused = true;
  });
  await dialog.getByRole('button', { name: 'Fund, escrow and activate campaign' }).click();
  await page.waitForFunction(() => document.querySelector('.rc-status').textContent.includes('router is paused'));
  assert.deepEqual(await page.evaluate(() => [window.commands, window.deposits]), [[], []]);
  await page.evaluate(() => { window.routerPaused = false; });
  await dialog.getByRole('button', { name: 'Fund, escrow and activate campaign' }).click();
  await page.waitForFunction(() => document.querySelector('.rc-status').textContent.includes('Second escrow declined'));
  assert.deepEqual(await page.evaluate(() => window.deposits), ['75']);
  assert.equal(await page.evaluate(() => window.commands.some(c => c.action === 'status')), false);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await dialog.evaluate(el => el.scrollWidth - el.clientWidth) <= 2);
  await page.evaluate(() => { window.failSecond = false; });
  await dialog.getByRole('button', { name: 'Fund, escrow and activate campaign' }).click();
  await page.waitForFunction(() => document.querySelector('.rc-status').textContent.includes('Activation was not confirmed'));
  const beforeRetry = await page.evaluate(() => ({ commands: window.commands.length, deposits: [...window.deposits] }));
  await page.evaluate(() => { window.failActivation = false; });
  await dialog.getByRole('button', { name: 'Fund, escrow and activate campaign' }).click();
  await page.waitForSelector('dialog[open]', { state: 'detached' });
  const result = await page.evaluate(() => ({ commands: window.commands, deposits: window.deposits }));
  assert.deepEqual(result.deposits, ['75', '79']);
  assert.deepEqual(result.deposits, beforeRetry.deposits);
  assert.deepEqual(result.commands.slice(beforeRetry.commands).map(c => c.action), ['status']);
  // The unchanged saved draft resumes without a second save signature.
  assert.deepEqual(result.commands.filter(c => c.action === 'save').map(c => c.campaignId || ''), ['']);
  const campaign = result.commands[0].campaign;
  assert.equal(campaign.budgetUnits, '8');
  assert.equal(campaign.requiredVotes, 10);
  assert.deepEqual(campaign.legAssets, { referrer: 'eth', musician: 'eth', 'dbusk-top10': 'usdc', 'dbusk-playback': 'usdc' });
  assert.deepEqual(campaign.gifts, []);
  assert.deepEqual(errors, []);
});

test('published mixed referral calendar opens Manage and adds a referrer with consent and retry-safe escrow', async t => {
  const fixture = await browserFixture(t);
  if (!fixture) return;
  const { page, errors } = fixture;
  await page.route('**/contributor-accounts.json', route => route.fulfill({ json: {
    invitedParticipants: [{ displayName: 'Bobdub', walletAddress: '0xde21D925ee48fFAeD8939AE8B75dD6E82310f8Ea' }],
  } }));
  const ethersPath = join(require.resolve('../discord-bot/node_modules/ethers'), '../..', 'dist/ethers.umd.min.js');
  await page.addScriptTag({ content: await readFile(ethersPath, 'utf8') });
  await page.evaluate(async () => {
    const owner = '0x807061df657a7697c04045da7d16d941861caabc';
    const real = window.ethers;
    const campaign = {
      id: 'published-mixed-referral', title: 'Referral Campaign', template: 'musician-referral',
      status: 'published', settlementVersion: 'mixed-asset-v2', asset: 'mixed', fund: 'dbusk-referrals',
      startsAt: new Date(Date.now() - 3600000).toISOString(),
      endsAt: new Date(Date.now() + 14 * 86400000).toISOString(),
      claimDeadline: new Date(Date.now() + 17 * 86400000).toISOString(),
      maxAwards: 8, remainingAwards: 8, budgetUnits: '8', rewardUnits: '1', requiredVotes: 10,
      legAmounts: { referrer: '6222000000000000', musician: '3111000000000000', 'dbusk-top10': '1000000', 'dbusk-playback': '1000000' },
      legAssets: { referrer: 'eth', musician: 'eth', 'dbusk-top10': 'usdc', 'dbusk-playback': 'usdc' },
      curatedReferrers: [owner, '0x1111111111111111111111111111111111111111', '0x2222222222222222222222222222222222222222'],
      supporterRewards: [{ chainId: 8453, contract: '0xe63ec9f8228720baac2fd528c0a6d06b3dc5439b', tokenId: '77', quantity: 1 }],
      gifts: [], criteria: 'Minted music and ten campaign votes', terms: 'Published terms remain fixed',
      assetTotals: { eth: { paidUnits: '0' }, usdc: { paidUnits: '0' } },
    };
    window.originalCampaign = structuredClone(campaign);
    window.mockState = { revision: 1, campaigns: [campaign], members: [], claims: [],
      features: { nftEscrow: 'reward-nft-escrow-v1', referralSettlementVersions: ['mixed-asset-v2'], campaignManagement: 'campaign-management-v1' } };
    window.commands = []; window.deposits = []; window.confirmations = []; window.signatures = 0;
    window.held = 3n; window.allowDeposit = false; window.failCuration = true;
    window.confirm = message => { window.confirmations.push(message); return window.allowDeposit; };
    window.DecentConfig = { ipfsUploadServiceUrl: 'http://worker.test' };
    const provider = { getNetwork: async () => ({ chainId: 8453 }) };
    window._wallet = { address: owner, signer: { provider, signMessage: async () => {
      window.signatures++;
      if (window.failCuration) throw new Error('Curation signature declined');
      return 'fake-signature';
    } } };
    const transfer = async (from, to, tokenId, quantity, data) => {
      window.deposits.push({ from, to, tokenId: String(tokenId), quantity: String(quantity),
        escrowId: real.AbiCoder.defaultAbiCoder().decode(['bytes32', 'uint64'], data)[0] });
      window.held += quantity;
      return { hash: '0x' + '11'.repeat(32), wait: async () => ({ status: 1 }) };
    };
    transfer.staticCall = async () => {};
    window.ethers = { ...real, Contract: function () { return {
      held: async () => {
        if (window.failEscrowRead) throw new Error('Escrow read unavailable');
        return window.held;
      },
      escrows: async () => ({ depositor: owner, claimDeadline: Math.ceil(Date.parse(campaign.claimDeadline) / 1000) }),
      tokenKind: async () => 1, balanceOf: async () => 5n, safeTransferFrom: transfer,
    }; } };
    const originalFetch = window.fetch;
    window.fetch = async (url, options) => {
      if (String(url).includes('api.coinbase.com')) return Response.json({ data: { amount: '4000' } });
      if (!String(url).includes('worker.test/api/promotions')) return originalFetch(url, options);
      if (options?.method === 'POST') {
        const { command } = JSON.parse(options.body);
        if (command.action !== 'curate-referrer' || command.campaignId !== campaign.id) throw new Error('Wrong campaign action');
        if (window.held < 4n) throw new Error('Curation before full NFT coverage');
        window.commands.push(command);
        window.mockState.campaigns[0].curatedReferrers.push(command.referrer);
        if (command.name) window.mockState.campaigns[0].curatedReferrerNames = { [command.referrer]: command.name };
        window.mockState.revision++;
      }
      return Response.json(structuredClone(window.mockState));
    };
    const { mountRadioProgrammingCalendar } = await import('/js/radio-programming-calendar.mjs');
    window.calendar = mountRadioProgrammingCalendar(document.querySelector('#calendar'), {
      getSchedule: () => ({ ready: true, events: [], weeklySchedule: {}, promotionEvents: [{
        id: campaign.id, title: campaign.title, status: campaign.status, campaign,
        startUtc: campaign.startsAt, endUtc: campaign.endsAt, remainingAwards: 8,
      }] }),
    });
  });
  await page.locator('.radio-calendar-campaign-bar[data-campaign-id="published-mixed-referral"]').click();
  await page.getByRole('button', { name: 'Add referrers, extend dates or manage announcements', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Promotion details', exact: true });
  const curate = dialog.getByRole('button', { name: 'Record curated referrer', exact: true });
  await curate.waitFor();
  assert.deepEqual(await page.evaluate(() => [window.commands.length, window.deposits.length, window.signatures]), [0, 0, 0]);
  assert.equal(await dialog.locator('[data-promo-topup]').count(), 0, 'fixed mixed slots do not offer the legacy USDC top-up');
  assert.equal(await dialog.locator('[data-promo-unlock]').isVisible(), false);
  assert.equal(await dialog.locator('[data-promo-funding]').isVisible(), false);
  assert.equal(await dialog.getByText('Create or edit a draft', { exact: true }).isVisible(), false);
  assert.equal(await dialog.locator('[data-promo-status]').textContent(), '');
  assert.ok(await dialog.locator('hr').count() >= 5);
  const info = dialog.getByRole('button', { name: 'About adding referrers', exact: true });
  assert.equal(await info.getAttribute('aria-expanded'), 'false');
  await info.click();
  assert.equal(await info.getAttribute('aria-expanded'), 'true');
  assert.equal(await dialog.getByText(/Adding a referrer checks Supporter escrow first/).isVisible(), true);
  await info.click();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await dialog.evaluate(el => el.scrollWidth - el.clientWidth) <= 2, 'management fits a phone');
  const fields = await dialog.locator('[aria-label="Add referrer"] input').evaluateAll(inputs => inputs.map(input => {
    const style = getComputedStyle(input), rect = input.getBoundingClientRect();
    return { background: style.backgroundColor, radius: parseFloat(style.borderRadius), top: rect.top, bottom: rect.bottom };
  }));
  assert.ok(fields.every(field => field.background !== 'rgb(255, 255, 255)' && field.radius >= 12));
  assert.ok(fields.every((field, i) => !i || field.top > fields[i - 1].bottom), 'one input per line');
  await dialog.getByRole('combobox', { name: 'Referrer name, wallet or ENS', exact: true }).fill('Bobdub');
  await dialog.getByRole('textbox', { name: 'Reason', exact: true }).fill('Invite Bobdub to help grow the campaign');
  await page.evaluate(() => { window._wallet.address = '0x3333333333333333333333333333333333333333'; });
  await curate.click();
  await dialog.getByText('Connect the admin wallet', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => [window.confirmations.length, window.deposits.length, window.signatures]), [0, 0, 0]);
  await page.evaluate(() => {
    window._wallet.address = '0x807061df657a7697c04045da7d16d941861caabc';
    window.failEscrowRead = true;
  });
  await curate.click();
  await dialog.getByText('Escrow read unavailable', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => [window.confirmations.length, window.deposits.length, window.signatures]), [0, 0, 0]);
  await page.evaluate(() => { window.failEscrowRead = false; });
  await curate.click();
  await dialog.getByText('Referrer addition cancelled; no NFT transfer or curation was requested', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => [window.commands.length, window.deposits.length, window.signatures]), [0, 0, 0]);
  assert.match(await page.evaluate(() => window.confirmations[0]), /1 × Supporter #77/);
  await page.evaluate(() => { window.allowDeposit = true; });
  await curate.click();
  await dialog.getByText(/Supporter escrow deposit confirmed, but the referrer addition was not confirmed/).waitFor();
  assert.deepEqual(await page.evaluate(() => [window.commands.length, window.deposits.length, window.signatures]), [0, 1, 1]);
  await page.evaluate(() => { window.failCuration = false; });
  await curate.click();
  await dialog.getByText('Referrer added. Existing reward amounts, conversion slots and dates are unchanged.', { exact: true }).waitFor();
  const result = await page.evaluate(() => ({
    commands: window.commands, deposits: window.deposits, confirmations: window.confirmations.length,
    campaign: window.mockState.campaigns[0], original: window.originalCampaign,
    escrowId: window.ethers.id('decentbusking:campaign:published-mixed-referral'),
  }));
  assert.equal(result.deposits.length, 1, 'retry does not transfer another copy');
  assert.equal(result.deposits[0].quantity, '1');
  assert.equal(result.deposits[0].tokenId, '77');
  assert.equal(result.deposits[0].escrowId, result.escrowId);
  assert.equal(result.confirmations, 2, 'retry with sufficient coverage needs no additional transfer consent');
  assert.deepEqual(result.commands.map(c => c.action), ['curate-referrer']);
  assert.equal(result.commands[0].referrer, '0xde21d925ee48ffaed8939ae8b75dd6e82310f8ea');
  assert.equal(result.commands[0].name, 'Bobdub');
  assert.deepEqual(result.campaign, { ...result.original,
    curatedReferrerNames: { [result.commands[0].referrer]: 'Bobdub' },
    curatedReferrers: [...result.original.curatedReferrers, result.commands[0].referrer] });
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await page.locator('.radio-calendar-campaign-bar[data-campaign-id="published-mixed-referral"]').click();
  await page.getByRole('button', { name: 'Add referrers, extend dates or manage announcements', exact: true }).click();
  await curate.waitFor();
  assert.equal(await page.evaluate(() => window.commands.length), 1, 'reopening on a phone is read-only');
  assert.deepEqual(errors, []);
});

test('published referral view names every referrer and lists name plus ENS or wallet in a hover/tap popout', async t => {
  const fixture = await browserFixture(t);
  if (!fixture) return;
  const { page, errors } = fixture;
  const jolly = '0x807061df657a7697c04045da7d16d941861caabc';
  const vacuum = '0x405bb3cdf23833bb27bad6629b7cd4f01688235f';
  const bobdub = '0xde21d925ee48ffaed8939ae8b75dd6e82310f8ea';
  const unknown = '0x1111111111111111111111111111111111111111';
  let releaseNames;
  const namesReady = new Promise(resolve => { releaseNames = resolve; });
  await page.route('**/contributor-accounts.json', async route => {
    await namesReady;
    return route.fulfill({ json: {
    contributors: [{ displayName: 'TheJollyLaMa', walletAddress: '0x807061DF657A7697c04045dA7d16D941861cAABc' },
      { displayName: 'withinthevacuum', walletAddress: '0x405Bb3Cdf23833bb27BAD6629b7cd4f01688235f' }],
    invitedParticipants: [{ displayName: 'bobdub', walletAddress: '0xde21D925ee48fFAeD8939AE8B75dD6E82310f8Ea' }],
    } });
  });
  await page.route('http://worker.test/api/ens/lookup*', route => route.fulfill({ json: { results: { [jolly]: 'thejollylama.eth' } } }));
  await page.evaluate(async ([referrers, bobdub]) => {
    window.DecentConfig = { ipfsUploadServiceUrl: 'http://worker.test' };
    const { openReferralCampaignEditor } = await import('/js/referral-campaign-editor.mjs');
    openReferralCampaignEditor({ campaign: {
      id: 'published-mixed-referral', title: 'Referral Campaign', template: 'musician-referral',
      status: 'published', settlementVersion: 'mixed-asset-v2', asset: 'mixed', fund: 'dbusk-referrals',
      startsAt: new Date(Date.now() - 3600000).toISOString(), endsAt: new Date(Date.now() + 14 * 86400000).toISOString(),
      claimDeadline: new Date(Date.now() + 17 * 86400000).toISOString(),
      maxAwards: 8, remainingAwards: 8, budgetUnits: '8', requiredVotes: 10,
      legAmounts: { referrer: '6222000000000000', musician: '3111000000000000', 'dbusk-top10': '1000000', 'dbusk-playback': '1000000' },
      legAssets: { referrer: 'eth', musician: 'eth', 'dbusk-top10': 'usdc', 'dbusk-playback': 'usdc' },
      curatedReferrers: referrers, curatedReferrerNames: { [bobdub]: 'Bobdub' },
      supporterRewards: [{ chainId: 8453, contract: '0xe63ec9f8228720baac2fd528c0a6d06b3dc5439b', tokenId: '77', quantity: 1 }], gifts: [],
    } });
  }, [[jolly, vacuum, unknown, bobdub], bobdub]);
  const dialog = page.getByRole('dialog', { name: 'Referral Campaign', exact: true });
  const people = dialog.getByRole('button', { name: 'Referrers', exact: true });
  await people.click();
  const pop = page.locator(`#${await people.getAttribute('aria-controls')}`);
  await pop.waitFor();
  releaseNames();
  await dialog.getByText('TheJollyLaMa, withinthevacuum, 0x1111…1111 +1', { exact: true }).waitFor();
  await pop.getByText('TheJollyLaMa', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.mouse.move(5, 5);
  assert.equal(await people.isEnabled(), true, 'the read-only referrer summary stays interactive');
  assert.equal(await people.getAttribute('aria-expanded'), 'false');
  await people.hover();
  await pop.waitFor();
  await pop.getByText('thejollylama.eth · 0x8070…aabc', { exact: true }).waitFor();
  const entries = await pop.locator('.rc-person').evaluateAll(items => items.map(item => ({
    name: item.querySelector('strong').textContent, id: item.querySelector('a').textContent, href: item.querySelector('a').href })));
  assert.deepEqual(entries.map(entry => entry.name), ['TheJollyLaMa', 'withinthevacuum', 'No display name', 'Bobdub']);
  assert.deepEqual(entries.slice(1).map(entry => entry.id), [vacuum, unknown, bobdub]);
  assert.equal(entries[3].href, `https://basescan.org/address/${bobdub}`);
  await page.mouse.move(5, 5);
  assert.equal(await pop.isVisible(), false, 'hover popout closes when the pointer leaves');
  await people.click();
  await page.mouse.move(5, 5);
  assert.equal(await pop.isVisible(), true, 'tapping pins the popout');
  assert.equal(await people.getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('Escape');
  assert.equal(await pop.isVisible(), false);
  assert.equal(await dialog.isVisible(), true, 'Escape closes only the popout');
  await page.setViewportSize({ width: 390, height: 844 });
  await people.click();
  await pop.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
  const visible = await pop.evaluate(el => {
    const bounds = el.getBoundingClientRect();
    const clip = el.closest('.rc-rows').getBoundingClientRect();
    const last = el.lastElementChild.getBoundingClientRect();
    return bounds.left >= clip.left && bounds.right <= clip.right &&
      bounds.top >= clip.top && bounds.bottom <= clip.bottom + 1 && last.bottom <= bounds.bottom;
  });
  assert.equal(visible, true, 'the final wallet and popout border fit above the phone footer');
  assert.deepEqual(errors, []);
});

test('management renames and expands the same campaign with exact funding, NFT deadline extension and a safe retry', async t => {
  const fixture = await browserFixture(t);
  if (!fixture) return;
  const { page, errors } = fixture;
  const ethersPath = join(require.resolve('../discord-bot/node_modules/ethers'), '../..', 'dist/ethers.umd.min.js');
  await page.addScriptTag({ content: await readFile(ethersPath, 'utf8') });
  await page.evaluate(async () => {
    const real = window.ethers, owner = '0x807061df657a7697c04045da7d16d941861caabc';
    const { CAMPAIGN_ASSETS, PROMOTIONS_ROUTER_ABI } = await import('/js/promotions.mjs');
    const { SETTLEMENT_ROUTER_ADDRESS: routerAddress } = await import('/js/fund-contribution.mjs');
    const nft = { chainId: 8453, contract: '0xe63ec9f8228720baac2fd528c0a6d06b3dc5439b', tokenId: '77', quantity: 1 };
    const campaign = { id: 'growing-campaign', template: 'musician-referral', title: 'Referral Campaign', status: 'published',
      settlementVersion: 'mixed-asset-v2', asset: 'mixed', fund: 'dbusk-referrals', rewardUnits: '1', budgetUnits: '8',
      maxAwards: 8, remainingAwards: 8, requiredVotes: 10, curatedReferrers: [owner], supporterRewards: [nft],
      legAssets: { referrer: 'eth', musician: 'eth', 'dbusk-top10': 'usdc', 'dbusk-playback': 'usdc' },
      legAmounts: { referrer: '6222000000000000', musician: '3111000000000000', 'dbusk-top10': '1000000', 'dbusk-playback': '1000000' },
      startsAt: new Date(Date.now() - 3600000).toISOString(), endsAt: new Date(Date.now() + 86400000).toISOString(),
      claimDeadline: new Date(Math.floor(Date.now() / 1000) * 1000 + 4 * 86400000).toISOString(),
      terms: 'Fixed reward rates', criteria: 'Mint and vote', gifts: [],
      assetTotals: { eth: { paidUnits: '0' }, usdc: { paidUnits: '0' } } };
    window.growthState = { revision: 1, campaigns: [campaign], members: [], claims: [],
      features: { campaignManagement: 'campaign-management-v1', nftEscrow: 'reward-nft-escrow-v1' } };
    window.DecentConfig = { ipfsUploadServiceUrl: 'http://worker.test' };
    window.growthCommands = []; window.growthTransfers = []; window.growthConfirmations = [];
    window.allowGrowth = false; window.declineAmendment = true;
    const balances = { eth: 74664000000000000n, usdc: 16000000n }, receipts = new Map();
    let deadline = Date.parse(campaign.claimDeadline) / 1000, allowance = 0n;
    const events = new real.Interface([...PROMOTIONS_ROUTER_ABI,
      'event FundFunded(bytes32 indexed fundId,address indexed asset,address indexed funder,uint256 amount)',
      'event Transfer(address indexed from,address indexed to,uint256 value)',
      'event Approval(address indexed owner,address indexed spender,uint256 value)']);
    const transaction = (kind, amount, logs = []) => {
      const hash = '0x' + String(window.growthTransfers.length + 1).padStart(64, '0');
      window.growthTransfers.push({ kind, amount: String(amount) });
      const receipt = { status: 1, logs };
      receipts.set(hash, receipt);
      return { hash, wait: async () => receipt };
    };
    const log = (address, name, args) => ({ address, ...events.encodeEventLog(name, args) });
    const deposit = (asset, amount) => {
      balances[asset] += amount;
      return transaction(asset, amount, [log(routerAddress, 'FundFunded',
        [real.id(campaign.fund), CAMPAIGN_ASSETS[asset].address, owner, amount]),
        ...(asset === 'usdc' ? [log(CAMPAIGN_ASSETS.usdc.address, 'Transfer', [owner, routerAddress, amount])] : [])]);
    };
    const native = async (_fund, { value }) => deposit('eth', value); native.staticCall = async () => {};
    const token = async (_fund, _asset, amount) => deposit('usdc', amount); token.staticCall = async () => {};
    const extend = async (_id, next) => { deadline = next; return transaction('deadline', next); }; extend.staticCall = async () => {};
    const provider = { getNetwork: async () => ({ chainId: 8453 }), getCode: async () => '0x1234',
      getTransactionReceipt: async hash => receipts.get(hash) };
    window._wallet = { address: owner, signer: { provider, getAddress: async () => owner, signMessage: async message => {
      if (window.declineAmendment && message.includes('"amend"')) throw new Error('Amendment signature declined');
      return 'fake-signature';
    } } };
    window.ethers = { ...real, Contract: function (address) { return {
      target: address, paused: async () => false, funds: async () => ({ exists: true, active: true }),
      approvedAssets: async () => true,
      fundBalances: async (_fund, asset) => balances[asset === CAMPAIGN_ASSETS.eth.address ? 'eth' : 'usdc'],
      held: async () => 1n, escrows: async () => ({ depositor: owner, claimDeadline: deadline }), tokenKind: async () => 1,
      decimals: async () => 6, balanceOf: async () => 1000000000n, allowance: async () => allowance,
      approve: async (_spender, amount) => {
        allowance = amount;
        return transaction('approval', amount, [log(CAMPAIGN_ASSETS.usdc.address, 'Approval', [owner, routerAddress, amount])]);
      }, fundNative: native, fundToken: token, extendClaimDeadline: extend,
    }; } };
    window.confirm = message => { window.growthConfirmations.push(message); return window.allowGrowth; };
    const fetchOriginal = window.fetch;
    window.fetch = async (url, options) => {
      if (!String(url).includes('worker.test/api/promotions')) return fetchOriginal(url, options);
      if (options?.method === 'POST') {
        const { command } = JSON.parse(options.body); window.growthCommands.push(command);
        if (command.action === 'rename-campaign') campaign.title = command.title;
        else if (command.action === 'amend') {
          Object.assign(campaign, { maxAwards: command.maxAwards, budgetUnits: String(command.maxAwards),
            endsAt: command.endsAt, claimDeadline: command.claimDeadline });
        } else throw new Error('Unexpected management command');
        window.growthState.revision++;
      }
      return Response.json(structuredClone(window.growthState));
    };
    const { openPromotionCalendarEditor } = await import('/js/promotions-ui.mjs');
    openPromotionCalendarEditor({ campaignId: campaign.id, compact: true });
  });
  const dialog = page.getByRole('dialog', { name: 'Promotion details', exact: true });
  await dialog.getByRole('button', { name: 'Edit name', exact: false }).click();
  await dialog.getByRole('textbox', { name: 'Campaign name', exact: true }).fill('More voices');
  await dialog.getByRole('button', { name: 'Save name', exact: true }).click();
  await dialog.getByRole('heading', { name: 'More voices', exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.growthCommands.map(c => c.action)), ['rename-campaign']);
  await dialog.getByRole('spinbutton', { name: 'Total conversion slots', exact: true }).fill('10');
  const { utcToNewYorkInput } = await import('../js/radio-calendar.mjs');
  await dialog.locator('[name="amendedClaim"]').fill(utcToNewYorkInput(new Date(Date.now() + 7 * 86400000).toISOString()));
  await dialog.getByRole('textbox', { name: 'Reason for expansion or extension', exact: true }).fill('Welcome two more musicians');
  const expand = dialog.getByRole('button', { name: 'Review funding & expand', exact: true });
  await expand.click();
  await dialog.getByText('Expansion cancelled; no transactions or amendment requested.', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.growthTransfers.length), 0);
  await page.evaluate(() => { window.allowGrowth = true; });
  await expand.click();
  await dialog.getByText(/Expansion not confirmed: Amendment signature declined/).waitFor();
  assert.deepEqual(await page.evaluate(() => window.growthTransfers.map(tx => [tx.kind, tx.amount])),
    [['eth', '18666000000000000'], ['approval', '4000000'], ['usdc', '4000000'],
      ['deadline', await page.evaluate(() => window.growthTransfers.at(-1).amount)]]);
  await page.evaluate(() => { window.declineAmendment = false; });
  await expand.click();
  await dialog.getByText('Campaign expanded. Existing reward rates, earned gifts and payment records are preserved.', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.growthTransfers.length), 4, 'retry does not repeat deposits or the deadline transaction');
  assert.deepEqual(await page.evaluate(() => window.growthCommands.map(c => c.action)), ['rename-campaign', 'amend']);
  assert.equal(await dialog.getByRole('spinbutton', { name: 'Total conversion slots', exact: true }).inputValue(), '10');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await dialog.evaluate(el => el.scrollWidth - el.clientWidth) <= 2);
  assert.deepEqual(errors, []);
});

test('calendar campaign popouts preserve preset terms and use the public unsigned snapshot', async t => {
  const fixture = await browserFixture(t);
  if (!fixture) return;
  const { page, errors } = fixture;
  await page.evaluate(async () => {
    const start = Date.now() + 2 * 86400000;
    const source = { id: 'existing-referral', template: 'referral', title: 'Saved rush',
      criteria: 'Bring qualified referrals', terms: 'Reviewed terms', rewardUnits: '12000000',
      budgetUnits: '72000000', maxAwards: 6, fund: 'dbusk-promotionals',
      requiredReferrals: 4, activityWindow: 'offer-window', curatedReferrers: ['0x1234567890123456789012345678901234567890'],
      startsAt: new Date(start).toISOString(), endsAt: new Date(start + 38 * 86400000).toISOString(),
      claimDeadline: new Date(start + 45 * 86400000).toISOString(), status: 'draft', remainingAwards: 6,
      remainingUnits: '72000000', committedUnits: '0', approvedUnits: '0', paymentPendingUnits: '0',
      paidUnits: '0', applications: 0, awaitingReview: 0 };
    window.commands = [];
    window.mockState = { revision: 1, campaigns: [source], members: [], claims: [],
      funds: [{ slug: 'dbusk-promotionals', balanceUnits: '1000000000' }],
      features: { pinnerCampaign: 'pinner-eth-v2', pinnerCampaignAssets: ['eth', 'usdc'], pinnerExtraRewards: ['eth', 'usdc', 'ommm'] } };
    window.DecentConfig = { ipfsUploadServiceUrl: 'http://worker.test' };
    window._wallet = { address: '0x807061DF657A7697c04045dA7d16D941861cAABc',
      signer: { signMessage: async () => 'signature', provider: { getNetwork: async () => ({ chainId: 8453 }) } } };
    window.confirm = () => true;
    const originalFetch = window.fetch;
    window.fetch = async (url, options) => {
      if (String(url).includes('api.coinbase.com')) return Response.json({ data: { amount: '3000' } });
      if (!String(url).includes('worker.test/api/promotions')) return originalFetch(url, options);
      if (options?.method === 'POST') {
        const { command } = JSON.parse(options.body);
        window.commands.push(command);
        if (command.action === 'save') {
          const item = { ...command.campaign, id: command.campaignId || `saved-${window.commands.length}`,
            status: 'draft', remainingAwards: command.campaign.maxAwards, remainingUnits: command.campaign.budgetUnits,
            committedUnits: '0', approvedUnits: '0', paymentPendingUnits: '0', paidUnits: '0', applications: 0, awaitingReview: 0 };
          window.mockState.campaigns = window.mockState.campaigns.filter(c => c.id !== item.id).concat(item);
        } else if (command.action === 'status') {
          window.mockState.campaigns.find(c => c.id === command.campaignId).status = command.status;
        }
        window.mockState.revision++;
      }
      const response = structuredClone(window.mockState);
      if (!options?.method) delete response.funds;
      return Response.json(response);
    };
    const { mountRadioProgrammingCalendar } = await import('/js/radio-programming-calendar.mjs');
    const event = { id: source.id, title: source.title, status: source.status, startUtc: source.startsAt,
      endUtc: source.endsAt, remainingAwards: 6, campaign: source };
    window.calendarData = { ready: true, features: { calendarAnnouncements: 'event-announcements-v1' },
      events: [], weeklySchedule: {}, promotionEvents: [event] };
    window.calendar = mountRadioProgrammingCalendar(document.querySelector('#calendar'), {
      getSchedule: () => window.calendarData,
      save: async (events, weeklySchedule) => { window.calendarData = { ...window.calendarData, events, weeklySchedule }; },
      announceNow: event => { window.announcedEvent = event; },
    });

  });
  await page.getByRole('button', { name: 'Next week' }).click();
  const drop = async label => {
    await page.locator('summary[aria-label^="Campaign preset:"]').click();
    await page.getByRole('button', { name: label, exact: true }).click();
    await page.evaluate(() => {
      const dataTransfer = new DataTransfer();
      document.querySelector('summary[aria-label^="Campaign preset:"]').dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer }));
      document.querySelector('.radio-calendar-slot[data-minute="600"]').dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer }));
    });
    await page.waitForSelector('dialog[open]');
  };
  const close = async () => {
    await page.locator('dialog[open] [aria-label="Close"]').first().click();
    await page.waitForSelector('dialog[open]', { state: 'detached' });
  };
  for (const [label, template, field] of [
    ['Bring your album', 'album', 'minOriginalTracks'], ['Referral rush', 'referral', 'requiredReferrals'],
    ['Sponsor scout', 'sponsor', 'minPurchase'], ['Bring a band buddy', 'buddy', null],
    ['First sponsor match', 'sponsor-match', 'matchTargetFund'], ['Village listening session', 'session', null],
  ]) {
    await drop(label);
    const dialog = page.locator('dialog[open]');
    assert.ok(await dialog.evaluate(el => el.classList.contains('promotion-blob')));
    await dialog.getByText('Ready · changes require a signature.').waitFor();
    assert.match(await dialog.locator('[data-promo-funding]').textContent(), /Balance unavailable/);
    assert.equal(await dialog.locator('[name=template]').inputValue(), template);
    assert.ok((await dialog.locator('[name=startsAt]').inputValue()).endsWith('T10:00'));
    if (field) assert.equal(await dialog.locator(`[name=${field}]`).isEnabled(), true);
    await dialog.locator('form button:not([type])').first().click();
    await page.waitForFunction(value => window.commands.some(c => c.action === 'save' && c.campaign.template === value), template);
    if (template === 'sponsor-match') {
      await dialog.getByText('Draft only · fund-to-fund delivery is not available.').waitFor();
      assert.equal(await dialog.locator('[data-promo-state=published]').count(), 0);
    } else await dialog.locator('[data-promo-state=published]').waitFor();
    const saved = await page.evaluate(value => window.commands.find(c => c.action === 'save' && c.campaign.template === value), template);
    if (template === 'referral') assert.equal(saved.campaign.requiredReferrals, 2);
    await close();
  }
  await drop('Pin Reward Campaign');
  const pinner = page.locator('dialog[open]');
  assert.ok(await pinner.evaluate(el => el.classList.contains('referral-blob') && el.classList.contains('pinner-blob')));
  assert.equal(await pinner.locator('[data-promo-template], [name=template]').count(), 0, 'no verbose custom form');
  assert.match(await pinner.getByRole('button', { name: 'Pinning requirements' }).textContent(), /^📌\s*6 of 6 full days pinned/);
  assert.doesNotMatch(await pinner.getByRole('button', { name: 'The gift' }).textContent(), /days/);
  await pinner.getByRole('button', { name: 'Pinning requirements' }).click();
  await pinner.getByLabel('Required qualifying days').fill('3');
  await pinner.getByRole('button', { name: 'Use the suggested 90% of full days' }).click();
  assert.equal(await pinner.getByLabel('Required qualifying days').inputValue(), '6');
  await pinner.getByRole('button', { name: 'The gift' }).click();
  await pinner.getByRole('button', { name: 'Include a USDC bonus' }).click();
  await pinner.getByRole('button', { name: 'Include a ETH bonus' }).click();
  await pinner.getByLabel('Bonus per finisher (USDC)').fill('4');
  assert.equal(await pinner.locator('.rc-advanced').count(), 0, 'no advanced section');
  assert.deepEqual(await pinner.locator('.rc-summary').evaluateAll(rows => rows.slice(1, 4).map(r => r.getAttribute('aria-label'))),
    ['Start', 'End', 'Claims close'], 'claims close sits right under the dates');
  const box = await pinner.boundingBox();
  const chips = await pinner.getByRole('group', { name: 'Supporter NFT gift' }).boundingBox();
  assert.ok(chips.x >= box.x && chips.x + chips.width <= box.x + box.width + 1, 'Supporter picker stays inside the popout');
  await pinner.getByRole('button', { name: 'Include a Ommm bonus' }).click();
  await pinner.getByLabel('Bonus per finisher (Ommm)').fill('250');
  await pinner.getByRole('button', { name: 'Include a Ommm bonus' }).click();
  await pinner.getByRole('button', { name: 'Save this draft without activating' }).click();
  await page.waitForFunction(() => window.commands.some(c => c.action === 'save' && c.campaign.template === 'pinner'));
  await pinner.getByLabel('Bonus per finisher (USDC)').fill('5');
  await pinner.getByRole('button', { name: 'Save this draft without activating' }).click();
  await page.waitForFunction(() => window.commands.filter(c => c.action === 'save' && c.campaign.template === 'pinner').length === 2);
  const pinnerSaves = await page.evaluate(() => window.commands.filter(c => c.action === 'save' && c.campaign.template === 'pinner'));
  assert.equal(pinnerSaves[0].campaignId, undefined);
  assert.ok(pinnerSaves[1].campaignId, 'the second save updates the same draft instead of creating another');
  assert.deepEqual(pinnerSaves.map(c => [c.campaign.asset, c.campaign.rewardUnits, c.campaign.qualifyingDays, c.campaign.fund]),
    [['usdc', '4000000', 6, 'dbusk-pinner-campaigns'], ['usdc', '5000000', 6, 'dbusk-pinner-campaigns']]);
  assert.equal(await page.evaluate(() => window.mockState.campaigns.filter(c => c.template === 'pinner').length), 1);
  await pinner.getByRole('button', { name: 'Archive this draft so it leaves the calendar' }).click();
  await page.waitForFunction(() => window.commands.some(c => c.action === 'status' && c.status === 'archived'));
  await page.waitForSelector('dialog.pinner-blob', { state: 'detached' });
  await drop('↻ Saved rush');
  assert.equal(await page.locator('dialog[open] [name=requiredReferrals]').inputValue(), '4');
  assert.equal(await page.locator('dialog[open] [name=activityWindow]').inputValue(), 'offer-window');
  await close();
  await page.getByRole('button', { name: /Saved rush.*DRAFT/ }).click();
  await page.waitForSelector('dialog[open] [data-promo-edit]');
  await page.locator('dialog[open] [data-promo-edit]').click();
  await page.locator('dialog[open] form button:not([type])').first().click();
  await page.waitForFunction(() => window.commands.some(c => c.action === 'save' && c.campaignId === 'existing-referral'));
  const edited = await page.evaluate(() => window.commands.find(c => c.action === 'save' && c.campaignId === 'existing-referral'));
  assert.deepEqual(edited.campaign.curatedReferrers, ['0x1234567890123456789012345678901234567890']);
  await close();
  await drop('Referral Campaign');
  assert.ok(await page.locator('dialog[open]').evaluate(el => el.classList.contains('referral-blob')));
  await close();
  await drop('Custom');
  assert.ok(await page.locator('dialog[open]').evaluate(el => el.classList.contains('promotion-calendar-editor-dialog')));
  assert.equal(await page.locator('dialog[open] [name=template]').inputValue(), 'custom');
  assert.equal(await page.locator('dialog[open] [name=template]').isVisible(), false);
  assert.equal(await page.locator('dialog[open] [data-promo-campaigns]').isVisible(), false);
  for (const [name, value] of Object.entries({ title: 'Custom event', criteria: 'Participate',
    terms: 'Reviewed terms', reward: '10', budget: '50' })) {
    await page.locator(`dialog[open] [name=${name}]`).fill(value);
  }
  await page.locator('dialog[open] form button:not([type])').first().click();
  await page.waitForFunction(() => window.commands.some(c => c.action === 'save' && c.campaign.template === 'custom'));
  await page.locator('dialog[open]').getByText('Draft saved. Select its calendar bar to review and publish it.').waitFor();
  await close();
  await page.evaluate(async () => {
    const source = window.mockState.campaigns.find(c => c.id === 'existing-referral');
    window.mockState.campaigns.push({ ...source, id: 'existing-musician', title: 'Referral Campaign',
      template: 'musician-referral', fund: 'dbusk-referrals', asset: 'eth',
      rewardUnits: '1000000000000000', budgetUnits: '6000000000000000', baseBudgetUnits: '6000000000000000',
      legAmounts: { referrer: '400000000000000', musician: '200000000000000',
        'dbusk-top10': '200000000000000', 'dbusk-playback': '200000000000000' },
      requiredVotes: 10, gifts: [], settlementVersion: 'eth-usdc-match-v1',
      supporterRewards: [{ chainId: 8453, contract: '0xe63ec9f8228720baac2fd528c0a6d06b3dc5439b', tokenId: '75', quantity: 1 }],
      fundMatchQuote: { ethUsdMicros: '3000000000', quotedAt: new Date().toISOString() },
      curatedReferrerNames: { '0x1234567890123456789012345678901234567890': 'Tester' } });
    const { openPromotionCalendarEditor } = await import('/js/promotions-ui.mjs?v=20261201-cal-announce');
    openPromotionCalendarEditor({ campaignId: 'existing-musician', template: 'musician-referral', compact: true });
  });
  await page.waitForSelector('dialog[open] [data-promo-edit]');
  await page.locator('dialog[open] [data-promo-edit]').click();
  assert.equal(await page.locator('dialog[open] [name=reward]').inputValue(), '0.001');
  await page.locator('dialog[open] form button:not([type])').first().click();
  await page.waitForFunction(() => window.commands.some(c => c.action === 'save' && c.campaignId === 'existing-musician'));
  const musician = await page.evaluate(() => window.commands.find(c => c.action === 'save' && c.campaignId === 'existing-musician').campaign);
  assert.equal(musician.rewardUnits, '1000000000000000');
  assert.equal(musician.budgetUnits, '6000000000000000');
  assert.equal(musician.settlementVersion, 'eth-usdc-match-v1');
  assert.equal(musician.requiredVotes, 10);
  assert.equal(musician.supporterRewards[0].tokenId, '75');
  assert.equal(musician.curatedReferrerNames['0x1234567890123456789012345678901234567890'], 'Tester');
  await close();
  await page.evaluate(async () => {
    window.mockState.features.ommm = { id: 'ommm', chainId: 8453, address: `0x${'56'.repeat(20)}`,
      decimals: 18, symbol: 'Ommm', version: 'ommm-v1' };
    const { openPromotionCalendarEditor } = await import('/js/promotions-ui.mjs?v=20261201-cal-announce');
    openPromotionCalendarEditor({ template: 'custom' });
  });
  await page.locator('dialog[open]').getByText('Campaigns loaded. Only protected changes require an admin signature.').waitFor();
  await page.locator('dialog[open] [name=asset]').selectOption('ommm');
  for (const [name, value] of Object.entries({ title: 'Ommm reward', criteria: 'Participate', terms: 'Reviewed terms',
    reward: '0.100000000000000001', budget: '1.00000000000000001', participationGift: '0.000000000000000001' })) {
    await page.locator(`dialog[open] [name=${name}]`).fill(value);
  }
  await page.locator('dialog[open] form button:not([type])').first().click();
  await page.waitForFunction(() => window.commands.some(c => c.action === 'save' && c.campaign.asset === 'ommm'));
  const ommm = await page.evaluate(() => window.commands.find(c => c.action === 'save' && c.campaign.asset === 'ommm').campaign);
  assert.equal(ommm.rewardUnits, '100000000000000001');
  assert.equal(ommm.budgetUnits, '1000000000000000010');
  assert.deepEqual(ommm.gifts, [{ trigger: 'participation', amountUnits: '1', supporter: false }]);
  assert.equal(ommm.ommm.address, `0x${'56'.repeat(20)}`);
  await close();
  await page.evaluate(async () => {
    const [{ programmingWeek }, { newYorkInputToUtc }] = await Promise.all([
      import('/js/radio-programming-calendar.mjs?v=20261201-cal-announce'),
      import('/js/radio-calendar.mjs?v=20261201-cal-announce'),
    ]);
    const week = programmingWeek(Date.now(), 1);
    window.testWeek = week;
    const startsAt = newYorkInputToUtc(`${week[0]}T12:00`);
    const endsAt = newYorkInputToUtc(`${week[6]}T23:59`);
    const campaign = { id: 'active-campaign', title: 'Active campaign', template: 'custom',
      status: 'published', startsAt, endsAt };
    window.mockState.campaigns.push(campaign);
    window.calendarData.promotionEvents.push({ id: campaign.id, title: campaign.title, status: campaign.status,
      startUtc: startsAt, endUtc: endsAt, campaign });
    const canopy = { ...campaign, id: 'canopy-campaign', title: 'Canopy only', application: 'decentcanopy' };
    window.calendarData.promotionEvents.push({ id: canopy.id, title: canopy.title, status: canopy.status,
      startUtc: startsAt, endUtc: endsAt, campaign: canopy });
    const later = { id: 'later-campaign', title: 'Later campaign', template: 'custom', status: 'published',
      startsAt: newYorkInputToUtc(`${week[4]}T12:00`), endsAt, announcement: { status: 'sent' } };
    window.calendarData.promotionEvents.push({ id: later.id, title: later.title, status: later.status,
      startUtc: later.startsAt, endUtc: later.endsAt, campaign: later });
    window.calendarData.events.push({ id: 'live-test', title: 'Pilot live', type: 'live_performance',
      startUtc: newYorkInputToUtc(`${week[0]}T17:00`), endUtc: newYorkInputToUtc(`${week[0]}T18:00`) });
    window.calendar.refresh();
  });
  const campaignBar = page.getByRole('button', { name: /Active campaign/ }).first();
  assert.equal(await campaignBar.evaluate(el => getComputedStyle(el).height), '22px');
  const headingBox = await page.locator('.radio-calendar-day-heading').first().boundingBox();
  const barBox = await campaignBar.boundingBox();
  assert.ok(barBox.y + barBox.height <= headingBox.y, 'campaigns appear above the weekday headings');
  assert.equal(await page.locator('[data-campaign-id="canopy-campaign"]').count(), 0);
  assert.doesNotMatch(await page.locator('#calendar').textContent(), /Canopy only|Community Radio Calendar and Schedule of Events|Automatic @everyone reminders/);
  assert.match(await page.locator('.radio-calendar-title').textContent(), /^Mon, .* – Sun, .* · New York time$/);
  assert.equal(await page.evaluate(() => window.calendarData.promotionEvents.some(e => e.id === 'canopy-campaign')), true);
  await page.locator('summary[aria-label^="Campaign preset:"]').click();
  assert.equal(await page.getByRole('button', { name: '↻ Canopy only', exact: true }).count(), 0);
  await page.locator('summary[aria-label^="Campaign preset:"]').click();
  const laterBar = page.locator('.radio-calendar-campaign-bar').filter({ hasText: 'Later campaign' });
  assert.equal(await laterBar.isVisible(), true, 'desktop shows campaigns on later days of the week');
  const laterRow = page.locator('.radio-calendar-campaign-row').filter({ has: laterBar });
  assert.equal(await laterRow.getByRole('button', { name: 'Announce Later campaign in Discord now' }).isEnabled(), true);
  const campaignRow = page.locator('.radio-calendar-campaign-row').filter({ has: campaignBar });
  await page.evaluate(() => { window.calendarData.features = {}; window.calendar.refresh(); });
  assert.equal(await campaignRow.locator('.radio-calendar-campaign-reminder').isDisabled(), true);
  assert.equal(await campaignRow.locator('.radio-calendar-campaign-announce').isDisabled(), true);
  await page.getByRole('button', { name: /Edit Pilot live/ }).click();
  assert.equal(await page.locator('dialog[open]').getByLabel('Announcement timing').isDisabled(), true);
  await page.locator('dialog[open]').getByRole('button', { name: 'Close', exact: true }).click();
  await page.evaluate(() => {
    window.calendarData.features = { calendarAnnouncements: 'event-announcements-v1' };
    window.calendar.refresh();
  });
  await campaignRow.getByRole('button', { name: 'Choose whether and when to announce this campaign in Discord' }).click();
  const reminderDialog = page.locator('dialog[open]');
  await reminderDialog.getByLabel('Announce in Discord').check();
  await reminderDialog.locator('select').selectOption('15');
  await reminderDialog.getByRole('button', { name: 'Save announcement setting' }).click();
  await page.waitForFunction(() => window.calendarData.weeklySchedule.campaignReminders['active-campaign'] === 15);
  await campaignRow.getByRole('button', { name: 'Announce Active campaign in Discord now' }).click();
  assert.equal(await page.evaluate(() => window.announcedEvent.id), 'promotion:active-campaign');
  await page.evaluate(async () => {
    const anchor = document.createElement('div');
    document.body.append(anchor);
    const { renderAdminRadioAnnouncements } = await import('/js/admin-radio-announcements.mjs?v=20261201-cal-announce');
    window.announcementCalls = [];
    const open = renderAdminRadioAnnouncements({ anchor, schedule: window.calendarData, isCurrent: () => true,
      request: async (action, payload) => {
        window.announcementCalls.push({ action, payload });
        if (action === 'options') return { channelName: 'community', channelId: '123', roles: [],
          defaultMentions: { everyone: false, roles: [] }, deliveries: {} };
        if (action === 'preview') return { channelName: 'community', content: `Active campaign\n${payload.reason}`,
          draft: { ...payload, channelId: '123', requestId: 'test-request' } };
        return { delivery: { announcedAt: new Date().toISOString(), messageUrl: 'https://discord.com/channels/1/2/3' } };
      } });
    open(window.announcedEvent);
  });
  const announcement = page.getByRole('dialog', { name: 'Announce this event in Discord' });
  await announcement.getByLabel('Message').fill('Extra details for the community');
  assert.deepEqual(await page.evaluate(() => window.announcementCalls.map(call => call.action)), ['options']);
  await announcement.getByRole('button', { name: 'Preview announcement' }).click();
  assert.match(await announcement.locator('pre').textContent(), /Active campaign\nExtra details/);
  assert.deepEqual(await page.evaluate(() => window.announcementCalls.map(call => call.action)), ['options', 'preview']);
  await announcement.getByRole('button', { name: 'Confirm — send to Discord' }).click();
  await announcement.getByText('Announcement sent successfully.').waitFor();
  assert.deepEqual(await page.evaluate(() => window.announcementCalls.map(call => call.action)), ['options', 'preview', 'send']);
  await announcement.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: /Edit Pilot live/ }).click();
  const liveDialog = page.locator('dialog[open]');
  assert.equal(await liveDialog.getByLabel('Show name').isDisabled(), true);
  await liveDialog.getByLabel('Announcement timing').selectOption('180');
  await liveDialog.getByRole('button', { name: 'Save announcement setting' }).click();
  await page.waitForFunction(() => window.calendarData.events.find(event => event.id === 'live-test')?.announceLeadMinutes === 180);
  assert.equal(await page.evaluate(() => window.calendarData.events.find(event => event.id === 'live-test').title), 'Pilot live');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await laterBar.isVisible(), false, 'mobile hides campaigns outside the selected day');
  await page.getByLabel('Day to view').selectOption(await page.evaluate(() => window.testWeek[4]));
  assert.equal(await laterBar.isVisible(), true, 'mobile shows campaigns for the selected day');
  const mobileBarBox = await laterBar.boundingBox();
  const mobileHeadingBox = await page.locator('.radio-calendar-day-heading.is-selected').boundingBox();
  assert.ok(mobileBarBox.y + mobileBarBox.height <= mobileHeadingBox.y, 'mobile campaign bars stay above the weekday');
  await drop('Pin Reward Campaign');
  const bounds = await page.locator('dialog[open]').boundingBox();
  assert.ok(bounds.width <= 390 && bounds.height <= 844);
  await close();
  await page.evaluate(async () => {
    const inviter = '0x807061df657a7697c04045da7d16d941861caabc';
    const musician = '0x405bb3cdf23833bb27bad6629b7cd4f01688235f';
    window._wallet.address = musician;
    window.mockState.inviters = [];
    history.replaceState(null, '', '?pinning=1');
    const previousFetch = window.fetch;
    window.fetch = async (url, options) => {
      if (String(url).includes('contributor-accounts.json')) return Response.json({ contributors: [
        { walletAddress: musician, displayName: 'withinthevacuum', referredBy: inviter, referredByName: 'thejollylama.eth' },
      ], invitedParticipants: [{ walletAddress: '0xde21D925ee48fFAeD8939AE8B75dD6E82310f8Ea', displayName: 'bobdub' }] });
      if (String(url).includes('/api/ens/lookup')) return Response.json({ results: { [inviter]: 'thejollylama.eth' } });
      if (String(url).includes('/api/ens/resolve')) return Response.json({ address: inviter });
      if (String(url).includes('/api/ens/records') || String(url).includes('/api/creator/profile')) return Response.json({});
      if (options?.body) {
        const { command } = JSON.parse(options.body);
        if (command.action === 'set-inviter') window.mockState.inviters.push({ wallet: musician, referrer: command.referrer });
      }
      return previousFetch(url, options);
    };
    const { initTutorial } = await import('/js/tutorial.js?v=20261123-split-admin-pies');
    initTutorial();
    const { watchInviterLink } = await import('/js/inviter-prompt.mjs');
    history.replaceState(null, '', '?inviter=1');
    watchInviterLink({ search: '?inviter=1' });
  });
  const inviterDialog = page.locator('dialog.inviter-prompt[open]');
  await inviterDialog.waitFor();
  await page.waitForFunction(() => document.querySelector('.inviter-prompt [name="other"]').value === 'thejollylama.eth');
  assert.equal(await inviterDialog.getByRole('radio', { name: /bobdub/ }).count(), 1);
  const commandsBeforeGuide = await page.evaluate(() => window.commands.length);
  await inviterDialog.getByRole('button', { name: /Show me the referral steps/ }).click();
  await page.getByRole('heading', { name: 'Bring a musician. Grow the village.' }).waitFor();
  assert.equal(await page.locator('dialog.inviter-prompt').count(), 0, 'prompt closes before the tutorial opens');
  assert.equal(await page.evaluate(() => window.commands.length), commandsBeforeGuide, 'guide never signs or records an inviter');
  await page.getByRole('button', { name: 'Leave tour', exact: true }).click();
  await inviterDialog.waitFor();
  await inviterDialog.getByRole('button', { name: 'Not yet' }).click();
  await page.waitForSelector('dialog.inviter-prompt', { state: 'detached' });
  await page.getByRole('button', { name: '🐇 Referral steps / confirm inviter', exact: true }).click();
  await inviterDialog.waitFor();
  await page.waitForFunction(() => document.querySelector('.inviter-prompt [name="other"]').value === 'thejollylama.eth');
  await inviterDialog.getByRole('button', { name: 'That’s them' }).click();
  await page.waitForFunction(() => window.commands.some(command => command.action === 'set-inviter'));
  const inviterCommand = await page.evaluate(() => window.commands.find(command => command.action === 'set-inviter'));
  assert.equal(inviterCommand.referrer, '0x807061df657a7697c04045da7d16d941861caabc');
  await page.waitForSelector('dialog.inviter-prompt', { state: 'detached' });
  await page.evaluate(async () => {
    const { watchInviterLink } = await import('/js/inviter-prompt.mjs');
    watchInviterLink({ search: '?inviter=1' });
    await new Promise(resolve => setTimeout(resolve, 50));
  });
  assert.equal(await page.locator('dialog.inviter-prompt').count(), 0, 'a journaled inviter is not requested again');
  assert.deepEqual(errors, []);
});

test('a campaign referral link lands on its referrer’s card under their current identity, and one press connects and saves', async t => {
  const fixture = await browserFixture(t);
  if (!fixture) return;
  const { page, errors } = fixture;
  const original = '0x29185eb8cfd22aa719529217bfbade61677e0ad2';
  const art = [];
  await page.route('https://art.test/**', route => {
    const url = route.request().url();
    art.push(url);
    if (url.endsWith('broken') || url.endsWith('bafkjukebox')) return route.fulfill({ status: 404 });
    return route.fulfill({ contentType: 'image/png',
      body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64') });
  });
  await page.evaluate(async original => {
    const current = '0xe4fa0660aa101c000afd65fec97aa7ec7a544533';
    const vacuum = '0x405bb3cdf23833bb27bad6629b7cd4f01688235f';
    const newcomer = '0x' + 'ab'.repeat(20);
    const link = { recordWallet: original, currentWallet: current };
    Object.assign(window, { commands: [], calendarOpens: [], ensLookups: [], songQueries: [] });
    window.DecentConfig = { ipfsUploadServiceUrl: 'http://worker.test', ipfsGateway: 'https://art.test/ipfs/' };
    window.mockState = { campaigns: [{ id: 'pilot', title: 'Referral Campaign', template: 'musician-referral', status: 'published',
      startsAt: '2020-01-01T00:00:00Z', endsAt: '2099-01-01T00:00:00Z', curatedReferrers: [original, vacuum],
      curatedReferrerNames: { [original]: 'Jose Cabrera', [vacuum]: 'withinthevacuum' } }], members: [], inviters: [], claims: [],
      profileLinks: { [original]: link, [current]: link } };
    window._wallet = { address: '', connect: async () => {
      Object.assign(window._wallet, { address: newcomer,
        signer: { signMessage: async () => 'signature', provider: { getNetwork: async () => ({ chainId: 8453 }) } } });
      document.dispatchEvent(new Event('wallet-connected'));
    } };
    document.addEventListener('open-radio-schedule', event => window.calendarOpens.push(event.detail.campaignId));
    window.fetch = async (url, options) => {
      const path = String(url);
      if (path.includes('contributor-accounts.json')) return Response.json({ contributors: [] });
      if (path.includes('/api/ens/lookup')) {
        window.ensLookups.push(path);
        return Response.json({ results: { [original]: 'jose.metagame.wtf', [current]: null } });
      }
      if (path.includes('/api/ens/resolve')) return Response.json({ address: original });
      if (path.includes('/api/ens/records')) return Response.json({ avatar: 'https://images.example/old-goat.png', texts: {} });
      if (path.includes('/api/creator/profile')) return Response.json(path.includes(current) ? { avatarURI: 'https://art.test/broken' } : {});
      if (path.endsWith('/decent-creators.json')) return Response.json({ creators: [
        { record: { wallet: vacuum, consent: true, avatar: 'ipfs://bafkvacuum' } },
      ] });
      if (path.includes('/api/nfts?')) {
        window.songQueries.push(new URL(path).searchParams.get('wallet'));
        return Response.json({ total: 2, nfts: [{ tokenId: 42, creator: original, image: 'ipfs://bafkalgorhythm' },
          { tokenId: 62, creator: original, image: 'ipfs://bafkjukebox' }] });
      }
      if (!path.includes('worker.test/api/promotions')) throw new Error(`Unexpected request: ${path}`);
      if (options?.method === 'POST') {
        const { command, address } = JSON.parse(options.body);
        window.commands.push(command);
        if (command.action === 'set-inviter') window.mockState.inviters.push({ wallet: address.toLowerCase(), referrer: command.referrer });
      }
      return Response.json(structuredClone(window.mockState));
    };
    history.replaceState(null, '', `?promotion=pilot&ref=${original}`);
    await import('/js/inviter-prompt.mjs');
  }, original);
  const card = page.locator('dialog.inviter-prompt[open]:not(.referral-next-steps)');
  await card.waitFor();
  await page.waitForFunction(() => document.querySelector('.inviter-chip')?.title === 'Jose Cabrera');
  const jose = card.getByRole('radio', { name: /Jose Cabrera/ });
  assert.equal(await jose.getAttribute('aria-checked'), 'true', 'the linked referrer arrives picked');
  await page.waitForFunction(() => [...document.querySelectorAll('.inviter-chip')].every(chip => chip.querySelector('img')?.naturalWidth > 0));
  assert.equal(await jose.locator('img').getAttribute('src'), 'https://art.test/ipfs/bafkalgorhythm',
    'a broken picture and unavailable first cover fall through to another of his releases');
  assert.equal(await card.getByRole('radio', { name: 'withinthevacuum' }).locator('img').getAttribute('src'),
    'https://art.test/ipfs/bafkvacuum', 'a published avatar takes priority over album art');
  assert.deepEqual(await page.evaluate(() => window.songQueries), ['0xe4fa0660aa101c000afd65fec97aa7ec7a544533']);
  assert.deepEqual(art.filter(url => !url.endsWith('bafkvacuum')),
    ['https://art.test/broken', 'https://art.test/ipfs/bafkjukebox', 'https://art.test/ipfs/bafkalgorhythm']);
  assert.equal(await card.locator('[name="other"]').inputValue(), 'Jose Cabrera');
  const confirm = card.getByRole('button', { name: 'That’s them' });
  assert.equal(await confirm.locator('img').getAttribute('src'), 'https://art.test/ipfs/bafkalgorhythm');
  await card.getByRole('radio', { name: 'withinthevacuum' }).click();
  assert.equal(await confirm.locator('img').getAttribute('src'), 'https://art.test/ipfs/bafkvacuum');
  await card.locator('[name="other"]').fill('new.eth');
  assert.equal(await confirm.locator('img').count(), 0, 'manual entry clears the previous selection’s picture');
  await jose.click();
  assert.equal(await page.evaluate(original => window.ensLookups.some(url => url.includes(original)), original), false);
  assert.equal(await page.evaluate(() => window._wallet.address), '', 'the card is the first screen, before any wallet connects');
  await confirm.click();
  await page.getByRole('heading', { name: 'You’re in! Here’s what happens next' }).waitFor();
  await page.waitForSelector('dialog.inviter-prompt:not(.referral-next-steps)', { state: 'detached' });
  assert.deepEqual(await page.evaluate(() => window.commands.map(({ action, referrer, source }) => ({ action, referrer, source }))),
    [{ action: 'set-inviter', referrer: original, source: 'link' }]);
  assert.deepEqual(await page.evaluate(() => window.calendarOpens), []);
  assert.deepEqual(errors, []);
});
