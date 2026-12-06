const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFile, access } = require('node:fs/promises');
const { join } = require('node:path');
const { createRequire } = require('node:module');

const root = join(__dirname, '..');
const chrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

async function fixture(t, { reduced = false } = {}) {
  let chromium;
  try { chromium = createRequire(join(root, 'discord-bot/package.json'))('playwright-core').chromium; }
  catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
  if (!chromium || !await access(chrome).then(() => true, () => false)) {
    t.skip('Playwright and Chrome are required');
    return null;
  }
  const index = await readFile(join(root, 'index.html'), 'utf8');
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/') {
      res.setHeader('Content-Type', 'text/html');
      res.end(`<!doctype html><meta name="viewport" content="width=device-width">
        ${index.match(/<script type="importmap">[\s\S]*?<\/script>/)[0]}
        <link rel="stylesheet" href="/css/styles.css"><link rel="stylesheet" href="/css/fund-tour.css">
        <div id="artist-filter-bar"><button id="dbusk-top10-button">Top10</button></div>
        <dialog id="fund-breakdown-dialog"><button id="fund-us-button">Fund Us</button></dialog>
        ${index.match(/<dialog id="fund-contribution-dialog"[\s\S]*?<\/dialog>/)[0]}
        <footer id="radio-footer" style="position:fixed;bottom:0;width:100%;height:158px">Radio player</footer>`);
      return;
    }
    if (!/^\/(?:js|css)\/[\w./-]+\.(?:js|mjs|css)$/.test(path) || path.includes('..')) {
      res.writeHead(404); res.end(); return;
    }
    try {
      res.setHeader('Content-Type', path.endsWith('.css') ? 'text/css' : 'text/javascript');
      res.end(await readFile(join(root, path)));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      res.writeHead(404); res.end();
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const browser = await chromium.launch({ executablePath: chrome, headless: true,
    args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: reduced ? 'reduce' : 'no-preference' });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.addScriptTag({ content: await readFile(join(require.resolve('../discord-bot/node_modules/ethers'), '../..', 'dist/ethers.umd.min.js'), 'utf8') });
  await page.evaluate(async () => {
    const real = window.ethers;
    const address = '0x' + '22'.repeat(20);
    const routerAddress = '0x8ecca903e2a6Daa8CCbB933700e4F2C58C44A4B5';
    const usdc = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
    const iface = new real.Interface([
      'event FundFunded(bytes32 indexed fundId,address indexed asset,address indexed funder,uint256 amount)',
      'event Transfer(address indexed from,address indexed to,uint256 value)',
      'event Approval(address indexed owner,address indexed spender,uint256 value)',
    ]);
    const log = (name, args, emitter) => ({ address: emitter, ...iface.encodeEventLog(name, args) });
    const receipts = new Map();
    let sequence = 0, allowance = 0n;
    window.sends = [];
    window.homeReturns = 0;
    document.addEventListener('fund-contribution-home', () => { window.homeReturns++; });
    const transaction = (stage, asset, fundId, amount) => {
      if (asset === 'eth' && window.rejectNative) throw Object.assign(new Error('ETH contribution declined'), { code: 4001 });
      const hash = '0x' + (++sequence).toString(16).padStart(64, '0');
      window.sends.push({ stage, asset, fundId, amount: String(amount) });
      const logs = stage === 'approval' ? [log('Approval', [address, routerAddress, amount], usdc)] : [
        log('FundFunded', [fundId, asset === 'eth' ? real.ZeroAddress : usdc, address, amount], routerAddress),
        ...(asset === 'eth' ? [] : [log('Transfer', [address, routerAddress, amount], usdc)]),
      ];
      const receipt = { status: 1, logs };
      return { hash, wait: () => new Promise(resolve => {
        window.releaseTransaction = (valid = true) => {
          receipts.set(hash, valid ? receipt : { status: 1, logs: [] });
          window.repairReceipt = () => receipts.set(hash, receipt);
          if (stage === 'approval') allowance = amount;
          window.releaseTransaction = null;
          resolve(receipt);
        };
      }) };
    };
    const provider = { getNetwork: async () => ({ chainId: 8453 }), getCode: async () => '0x123',
      getBalance: async () => 10n ** 20n, getTransactionReceipt: async hash => receipts.get(hash),
      getSigner: async () => signer };
    const signer = { provider, getAddress: async () => address };
    const fundToken = async (fundId, _asset, amount) => transaction('deposit', 'usdc', fundId, amount);
    fundToken.staticCall = async () => {};
    const fundNative = async (fundId, { value }) => transaction('deposit', 'eth', fundId, value);
    fundNative.staticCall = async () => {};
    const router = { target: routerAddress, paused: async () => false, funds: async () => ({ exists: true, active: true }),
      approvedAssets: async () => true, fundToken, fundNative };
    const token = { target: usdc, decimals: async () => 6, balanceOf: async () => 100000000n,
      allowance: async () => allowance, approve: async (_spender, amount) => transaction('approval', 'usdc', '', amount) };
    window.ethereum = {};
    window._wallet = { address, signer };
    window.ethers = { ...real, BrowserProvider: function () { return provider; },
      Contract: function (target) { return target === usdc ? token : router; } };
    const { initFundContributions, openFundContributions } = await import('/js/fund-contribution.mjs');
    initFundContributions({ loadFunds: async () => [
      { slug: 'dbusk-top10', label: 'Top10', balanceUnits: '7000000', nativeBalanceUnits: '0' },
      { slug: 'dbusk-referrals', label: 'Referrals', balanceUnits: '16000000', nativeBalanceUnits: '74000000000000000' },
    ] });
    document.getElementById('fund-breakdown-dialog').showModal();
    openFundContributions();
  });
  await page.locator('#fund-contribution-slug option[value="dbusk-top10"]').waitFor({ state: 'attached' });
  return { page, errors };
}

async function screenshot(page, name) {
  if (process.env.FUND_UI_SCREENSHOTS) await page.screenshot({ path: join(process.env.FUND_UI_SCREENSHOTS, `${name}.png`) });
}

async function confirmPlan(page, mixed = true) {
  await page.locator('#fund-contribution-slug').selectOption(mixed ? '__split__' : 'dbusk-top10');
  await page.locator('#fund-contribution-amount').fill('7');
  if (mixed) {
    await page.locator('[data-fund-split="dbusk-top10"][data-asset="usdc"]').fill('100');
    await page.locator('#fund-contribution-eth').fill('0.001');
    await page.locator('[data-fund-split="dbusk-referrals"][data-asset="eth"]').fill('100');
  }
  await page.locator('#fund-contribution-form button[type="submit"]').click();
  await page.locator('#fund-contribution-confirm').click();
}

async function release(page, valid = true) {
  await page.waitForFunction(() => typeof window.releaseTransaction === 'function');
  await page.evaluate(value => window.releaseTransaction(value), valid);
}

test('Fund Us waits through approval and every exact receipt before flying home to the funded destinations', async t => {
  const result = await fixture(t);
  if (!result) return;
  const { page, errors } = result;
  await confirmPlan(page);
  await page.locator('.fund-payment-wait').waitFor();
  await screenshot(page, 'fund-wait-390');
  assert.equal(await page.evaluate(() => window.homeReturns), 0);
  await release(page);
  await page.waitForFunction(() => window.sends.length === 2);
  assert.equal(await page.locator('#payment-celebration-root').isVisible(), false, 'an approval never celebrates');
  await release(page);
  await page.waitForFunction(() => window.sends.length === 3);
  assert.equal(await page.evaluate(() => window.homeReturns), 0, 'a partial series stays in the receipt panel');
  assert.equal(await page.locator('#payment-celebration-root').isVisible(), false);
  await release(page);
  await page.locator('.fund-arrival').waitFor();
  assert.equal(await page.evaluate(() => window.homeReturns), 1);
  assert.equal(await page.locator('#fund-contribution-dialog').isVisible(), false);
  assert.equal(await page.locator('#fund-breakdown-dialog').isVisible(), false);
  assert.equal(await page.locator('#payment-celebration-root').getAttribute('data-source'), 'fund-us');
  assert.deepEqual(await page.locator('[data-funded-slug] a').allTextContents(), ['+7 USDC ✓', '+0.001 ETH ✓']);
  assert.equal(await page.locator('.fund-arrival .celebrate-particle').count(), 16);
  assert.equal(await page.locator('#dbusk-top10-button').evaluate(el => el.classList.contains('fund-arrival-lit')), true);
  assert.ok(await page.locator('[data-funded-slug="dbusk-referrals"]').evaluate(el => el.getBoundingClientRect().right <= innerWidth));
  assert.deepEqual(errors, []);
  await screenshot(page, 'fund-arrival-390');
  const fits = () => page.evaluate(() => {
    const shell = document.querySelector('#payment-celebration-root .payment-celebration-shell').getBoundingClientRect();
    const footer = document.getElementById('radio-footer').getBoundingClientRect();
    const destinations = document.querySelector('.fund-arrival-destinations').getBoundingClientRect();
    return shell.bottom <= footer.top - 12 && shell.top >= destinations.bottom + 15;
  });
  assert.equal(await fits(), true, 'receipt card clears the radio footer and donation destinations');
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.waitForTimeout(100);
  assert.equal(await fits(), true, 'short/resized viewports keep the receipt card accessible without overlap');
  await screenshot(page, 'fund-arrival-1280-short');
});

test('a declined partial contribution retains recovery and resumes without duplicate deposits in reduced-motion mode', async t => {
  const result = await fixture(t, { reduced: true });
  if (!result) return;
  const { page, errors } = result;
  await page.evaluate(() => { window.rejectNative = true; });
  await confirmPlan(page);
  await release(page);
  await release(page);
  await page.locator('#fund-contribution-status').filter({ hasText: 'ETH contribution declined' }).waitFor();
  assert.equal(await page.locator('.fund-payment-wait').isVisible(), false);
  assert.equal(await page.evaluate(() => window.homeReturns), 0);
  assert.equal(await page.locator('#payment-celebration-root').isVisible(), false);
  await page.evaluate(() => { window.rejectNative = false; });
  await page.locator('#fund-contribution-resume').click();
  await release(page);
  await page.locator('.fund-arrival').waitFor();
  assert.deepEqual(await page.evaluate(() => window.sends.map(s => s.stage + ':' + s.asset)),
    ['approval:usdc', 'deposit:usdc', 'deposit:eth']);
  assert.equal(await page.locator('.fund-arrival .celebrate-particle').count(), 0);
  assert.equal(await page.locator('#payment-celebration-root').getAttribute('data-phase'), 'reduced');
  assert.deepEqual(errors, []);
});

test('a mismatched receipt stays locked and never announces success; a later verified recovery may finish the saved series', async t => {
  const result = await fixture(t);
  if (!result) return;
  const { page, errors } = result;
  await confirmPlan(page, false);
  await release(page);
  await release(page, false);
  await page.locator('#fund-contribution-status').filter({ hasText: 'Receipt does not prove' }).waitFor();
  assert.equal(await page.evaluate(() => window.homeReturns), 0);
  assert.equal(await page.locator('.fund-arrival').count(), 0);
  assert.equal(await page.locator('#payment-celebration-root').isVisible(), false);
  await page.evaluate(() => window.repairReceipt());
  await page.locator('#fund-contribution-check').click();
  await page.locator('#fund-contribution-status').filter({ hasText: 'Contribution confirmed on Base' }).waitFor();
  assert.equal(await page.evaluate(() => window.homeReturns), 0, 'verifying a leg does not silently abandon a saved split');
  await page.locator('#fund-contribution-resume').click();
  await page.locator('.fund-arrival').waitFor();
  assert.equal(await page.evaluate(() => window.sends.length), 2, 'recovery sent no second deposit');
  assert.deepEqual(errors, []);
});

test('a contribution arriving during an older fund request triggers a new balance read, not the stale pending result', async t => {
  const result = await fixture(t);
  if (!result) return;
  const { page, errors } = result;
  await page.evaluate(async () => {
    window.DecentConfig = { ipfsUploadServiceUrl: 'https://worker.example' };
    const { currentPayrollPeriod } = await import('/js/payroll-week.mjs');
    const weekly = { ready: true, currentPeriod: currentPayrollPeriod(), fundShareBps: 10000,
      funds: { top10: { reservedUnits: '0' }, playback: { reservedUnits: '0' } } };
    const state = amount => ({ ready: true, funds: {
      'dbusk-top10': { balanceUnits: amount, balanceAvailable: true },
      'dbusk-playback': { balanceUnits: '240000', balanceAvailable: true },
    } });
    window.balanceReads = 0;
    window.fetch = async url => {
      if (url.includes('/api/payroll/weekly')) return new Response(JSON.stringify(weekly));
      if (url.includes('/api/funds?view=summary')) {
        window.balanceReads++;
        if (window.balanceReads === 1) return new Promise(resolve => {
          window.releaseOldBalance = () => resolve(new Response(JSON.stringify(state('7000000'))));
        });
        return new Response(JSON.stringify(state('14000000')));
      }
      throw new Error(`Unexpected request: ${url}`);
    };
    const { initFundHeader } = await import('/js/fund-header.mjs?v=20261124-visible-payments');
    await initFundHeader();
    document.dispatchEvent(new CustomEvent('fund-contribution-confirmed'));
    window.releaseOldBalance();
  });
  await page.locator('#dbusk-top10-button').filter({ hasText: '$14.00' }).waitFor();
  assert.equal(await page.evaluate(() => window.balanceReads), 2);
  assert.deepEqual(errors, []);
});

test('real audio reaches the Top10 bars through the same Web Audio graph as the cosmic radio', async t => {
  const result = await fixture(t);
  if (!result) return;
  const { page, errors } = result;
  await page.evaluate(async () => {
    document.querySelectorAll('dialog').forEach(dialog => dialog.close());
    const audio = document.createElement('audio');
    audio.id = 'audio-player';
    const samples = 16000;
    const wav = new DataView(new ArrayBuffer(44 + samples * 2));
    const text = (offset, value) => [...value].forEach((char, index) => wav.setUint8(offset + index, char.charCodeAt(0)));
    text(0, 'RIFF'); wav.setUint32(4, 36 + samples * 2, true); text(8, 'WAVEfmt ');
    wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 1, true);
    wav.setUint32(24, 8000, true); wav.setUint32(28, 16000, true); wav.setUint16(32, 2, true);
    wav.setUint16(34, 16, true); text(36, 'data'); wav.setUint32(40, samples * 2, true);
    for (let index = 0; index < samples; index++) wav.setInt16(44 + index * 2, 20000 * Math.sin(index * 2 * Math.PI * 440 / 8000), true);
    audio.src = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
    audio.loop = true;
    document.body.append(audio);
    await audio.play();
    const radio = await import('/js/space.js?v=20261118-artist-artwork');
    const meter = await import('/js/space.js?v=20261030-ad-cutoff');
    window.sharedAudioGraph = radio.readNowPlayingSpectrum === meter.readNowPlayingSpectrum;
    radio.readNowPlayingSpectrum(new Uint8Array(128));
    const panel = document.createElement('aside');
    panel.setAttribute('aria-hidden', 'false');
    panel.innerHTML = '<button>Waveform</button><div><div class="top-ten-song is-now-playing">Playing</div></div>';
    document.body.append(panel);
    const { mountTopTenLiveMeter } = await import('/js/top-ten-live-meter.mjs');
    window.disposeMeter = mountTopTenLiveMeter({ panel, button: panel.firstChild, content: panel.lastChild,
      readSpectrum: meter.readNowPlayingSpectrum, readWaveform: meter.readNowPlayingWaveform });
  });
  assert.equal(await page.evaluate(() => window.sharedAudioGraph), true);
  await page.waitForFunction(() => [...document.querySelectorAll('.top-ten-live-meter i')]
    .some(bar => parseFloat(bar.style.transform.slice(7)) > 0.2));
  await page.evaluate(() => document.getElementById('audio-player').pause());
  await page.waitForFunction(() => !document.querySelector('.top-ten-live-meter').classList.contains('is-live'));
  await page.evaluate(() => window.disposeMeter());
  assert.deepEqual(errors, []);
});
