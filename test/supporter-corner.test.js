const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { join, resolve, extname } = require('node:path');
const { chromium } = require('../discord-bot/node_modules/playwright-core');

const root = resolve(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.mp4': 'video/mp4' };

test('the holiday poster fills the basket, and the curbside TV borrows the sound from the radio', async t => {
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome');
  if (!await fs.access(executablePath).then(() => true, () => false)) return t.skip('A Chromium executable is needed for this browser test');
  const browser = await chromium.launch({ executablePath, headless: true, channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce' }); // Swaying ornaments never hold still for a click.
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => { await browser.close(); assert.deepEqual(errors, []); });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://localhost:8043') return route.abort();
    // The app's side of the frame: a basket stand-in, and an ear for the radio hold.
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset="utf-8"><style>body{margin:0}iframe{border:0;width:1280px;height:720px}</style>
      <script>
        window.holds = []; document.addEventListener('dbusk:radio-hold', event => holds.push(event.detail.on));
        const shelf = new Map([[72, { price: '$10', unitPrice: 10000000n, available: 99 }], [75, { price: '$100', unitPrice: 100000000n, available: 77 }]]);
        for (const id of [85, 250]) shelf.set(id, { price: '$10', unitPrice: 10000000n, available: 8 });
        const names = { 72: 'DJuke', 75: 'DecentBusking', 85: 'W8W Mandala', 250: 'Into Decent Canopy' }, picked = new Map(); let listener; window.paid = 0;
        const state = () => { const lines = [...picked].map(([id, quantity]) => ({ id, name: names[id], quantity, ...shelf.get(id) }));
          const total = lines.reduce((sum, line) => sum + line.unitPrice * BigInt(line.quantity), 0n);
          return { loaded: true, phase: 'idle', message: '', receipt: null, shelf, lines, count: lines.length, total, totalLabel: '$' + total / 1000000n }; };
        window.DecentSupporterBasket = { load: async () => {}, checkout: async () => { paid++; }, subscribe(fn) { listener = fn; fn(state()); },
          toggle(id) { picked.has(id) ? picked.delete(id) : picked.set(id, 1); listener(state()); }, setQuantity(id, n) { n ? picked.set(id, n) : picked.delete(id); listener(state()); } };
      </script><iframe src="/hype/2026-11-28/scene.html?embed=1"></iframe>` });
    const file = join(root, decodeURIComponent(url.pathname));
    return route.fulfill({ path: file, contentType: TYPES[extname(file)] || 'application/octet-stream' });
  });
  await page.goto('http://localhost:8043/');
  const square = page.frame({ url: /scene\.html/ });
  await square.waitForSelector('.orn[data-supporter="250"]');
  const arrive = poster => square.evaluate(name => document.dispatchEvent(new CustomEvent('dbusk:square-view', { detail: { poster: name } })), poster);

  await arrive('supporters');
  await square.waitForSelector('.basket.is-placed');
  await square.locator('.orn[data-supporter="72"] image').click();
  await square.locator('.orn[data-supporter="75"] image').click();
  assert.equal(await square.locator('.pay').innerText(), 'Pay $110');
  await square.locator('[data-more="72"]').click();
  await square.locator('.orn[data-supporter="75"] image').click();
  assert.equal(await square.locator('.pay').innerText(), 'Pay $20');
  await square.locator('.orn[data-supporter="85"] image').click();
  await square.locator('.orn[data-supporter="250"] image').click();
  assert.equal(await square.locator('.pay').innerText(), 'Pay $40');
  assert.match(await square.locator('.body').innerText(), /withinthevacuum/);
  await square.locator('.pay').click();
  assert.equal(await page.evaluate(() => paid), 1);
  assert.equal(await square.locator('.orn[data-supporter="80"].is-out').count(), 1, 'an edition that is not on sale is dimmed');

  await page.evaluate(() => { holds.length = 0; });
  await square.locator('.tv-glass').click();
  assert.deepEqual(await page.evaluate(() => holds), [true]);
  await square.evaluate(() => document.dispatchEvent(new CustomEvent('dbusk:square-leave')));
  assert.deepEqual(await page.evaluate(() => holds), [true, false], 'the radio comes back when the visitor leaves');
  assert.equal(await square.evaluate(() => document.querySelector('.tv-glass video').paused), true);

  await arrive('psyche');
  await square.waitForFunction(() => townSquare.box[2] === 316);
  await arrive(null);
  await square.waitForFunction(() => townSquare.box[2] === 1880);
  await square.locator('#walk-right').click();
  await square.waitForFunction(() => townSquare.box[0] === 1020);
});
