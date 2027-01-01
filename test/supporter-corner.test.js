const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { join, resolve, extname } = require('node:path');
const { chromium } = require('../discord-bot/node_modules/playwright-core');

const root = resolve(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.mp4': 'video/mp4' };

// Published metadata images for the Base editions.
const covers = {
  85: 'bafkreidnftk6k43uhi6cjlmjukgpqdswpuqpoj633g6ax4d6cmukp57lxq',
  86: 'bafkreiaxa5gm2enlcs2tczxwid6onhbxdhx23ow27ldvd2oaap4374cunu',
  87: 'bafkreidgq2ven4k6lg7rcfgff5inprjhdbijbbr75gphnsev7i47bt36x4',
  88: 'bafkreicbgh3g2o2tt55rrtc4difp5hfohn7nvefbns6egyjtpf2k5kp76y',
  89: 'bafkreihl7io6gy4worxn2kryda4n5my4zwxzoazbn65jwlqqze3jceanq4',
  250: 'bafkreibffrrdxnayiabej6e4jibymr2wddyvzlyev5lp3ulwhlyrusw5ji',
};

async function checkCover(board, id) {
  const link = board.locator(`[data-supporter="${id}"]`);
  const art = await link.evaluate(node => {
    const image = node.querySelector('image');
    const box = image.getBoundingClientRect();
    const obscured = [...node.querySelectorAll('.orn-tag,.orn-price,.orn-tick,.orn-gloss,.year-by')].some(badge => {
      const rect = badge.getBoundingClientRect();
      return rect.left < box.right && rect.right > box.left && rect.top < box.bottom && rect.bottom > box.top;
    });
    return { href: image.getAttribute('href'), fit: image.getAttribute('preserveAspectRatio'), clip: getComputedStyle(image).clipPath, obscured };
  });
  const gateway = id === 89 ? 'ipfs.io' : 'ipfs.filebase.io';
  assert.deepEqual(art, { href: `https://${gateway}/ipfs/${covers[id]}`, fit: 'xMidYMid meet', clip: 'none', obscured: false }, `full original for ${id}`);
}

test('Squash Hall sits between two posters sharing one basket and one curbside TV', async t => {
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome');
  if (!await fs.access(executablePath).then(() => true, () => false)) return t.skip('A Chromium executable is needed for this browser test');
  const browser = await chromium.launch({ executablePath, headless: true, channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce' }); // Swaying ornaments never hold still for a click.
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => { await browser.close(); assert.deepEqual(errors, []); });
  let offline = false;
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (['ipfs.filebase.io', 'gateway.pinata.cloud', 'ipfs.io'].includes(url.hostname) && url.pathname.startsWith('/ipfs/')) {
      if (offline || (url.hostname !== 'ipfs.io' && url.pathname.endsWith(covers[89]))) return route.abort();
      return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90"/></svg>' });
    }
    if (url.origin !== 'http://localhost:8043') return route.abort();
    // The app's side of the frame: a basket stand-in, and an ear for the radio hold.
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset="utf-8"><style>body{margin:0}iframe{display:block;border:0;width:100vw;height:100vh}</style>
      <script>
        localStorage.setItem('ispy-2026-11-21-v2', '["i441"]');
        window.holds = []; document.addEventListener('dbusk:radio-hold', event => holds.push(event.detail.on));
        const shelf = new Map([[72, { price: '$10', unitPrice: 10000000n, available: 99 }], [75, { price: '$100', unitPrice: 100000000n, available: 77 }]]);
        for (const id of [73, 79, 83, 85, 86, 88, 89, 250]) shelf.set(id, { price: '$10', unitPrice: 10000000n, available: 8 });
        shelf.set(87, { price: '$1', unitPrice: 1000000n, available: 3 });
        const names = { 72: 'DJuke', 75: 'DecentBusking', 85: 'W8W Mandala', 86: 'Impact Concerts', 87: 'Good Name Service', 88: 'growecosystems', 89: 'GreenPill Brasil', 250: 'Into Decent Canopy' };
        const picked = new Map(); let listener; window.paid = 0;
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
  const holiday = square.locator('[data-poster="supporters"]');
  const year = square.locator('[data-poster="new-year"]');
  await year.locator('.orn[data-supporter="86"]').waitFor({ state: 'attached' });
  const arrive = poster => square.evaluate(name => document.dispatchEvent(new CustomEvent('dbusk:square-view', { detail: { poster: name } })), poster);

  await arrive('supporters');
  await square.waitForSelector('.basket.is-placed');
  assert.deepEqual(await holiday.locator('.orn').evaluateAll(nodes => nodes.map(n => Number(n.dataset.supporter))),
    [...Array.from({ length: 16 }, (_, i) => 70 + i), 250], 'the holiday poster keeps its original ornaments');
  await holiday.locator('.orn[data-supporter="72"] image').click();
  await holiday.locator('.orn[data-supporter="75"] image').click();
  assert.equal(await square.locator('.pay').innerText(), 'Pay $110');
  await square.locator('[data-more="72"]').click();
  await holiday.locator('.orn[data-supporter="75"] image').click();
  assert.equal(await square.locator('.pay').innerText(), 'Pay $20');
  await holiday.locator('.orn[data-supporter="85"] image').click();
  await holiday.locator('.orn[data-supporter="250"] image').click();
  for (const id of [85, 250]) await checkCover(holiday, id);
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
  await square.locator('#b-new a[href="#b-fixes"]').first().click();
  assert.equal(await square.evaluate(() => document.activeElement.dataset.id), 'i441');
  assert.equal(await square.locator('#hall-windows [data-id="i441"].found').count(), 1, 'the old brick kept its hunt credit');
  await square.locator('#poster-toggle').click();
  assert.equal(await square.evaluate(() => townSquare.box[0]), 1870);
  await square.locator('#walk-left').click();
  await square.locator('#walk-left').click();
  await square.locator('#walk-right').click();
  await square.waitForFunction(() => townSquare.box[0] === 1020);
  await square.locator('#walk-right').click();
  const hall = square.locator('#b-fixes');
  const [left, middle, right] = await Promise.all([holiday.boundingBox(), hall.boundingBox(), year.boundingBox()]);
  assert.ok(left.x + left.width < middle.x && middle.x + middle.width < right.x && right.x + right.width <= 1280);
  await hall.getByText('SQUASH HALL', { exact: true }).click();
  assert.equal(await square.evaluate(() => townSquare.view), 'issues');
  const fixed = [530, 546, 567, 497, 422, 426, 600, 405, 507, 441, 348, 442, 445, 573, 499, 409, 711, 716];
  const windows = await hall.locator('#hall-windows a').evaluateAll(links => links.map(a => [a.dataset.id, a.getAttribute('href')]));
  assert.deepEqual(windows, fixed.map(n => [`i${n}`, `https://github.com/TheJollyLaMa/DecentBusking/issues/${n}`]));
  const hunts = await square.locator('#scene a[data-id]').evaluateAll(links => links.map(a => a.dataset.id));
  assert.equal(new Set(hunts).size, hunts.length, 'the scaffold and windows never count the same issue twice');
  await square.locator('#poster-toggle').click();
  await year.locator('.corner-zoom').click();
  assert.equal(await square.evaluate(() => townSquare.view), 'new-year');
  assert.deepEqual(await year.locator('.orn').evaluateAll(nodes => nodes.map(n => Number(n.dataset.supporter)).sort((a, b) => a - b)),
    [73, 75, 79, 83, 84, 85, 86, 87, 88, 89, 90, 250]);
  assert.match(await year.locator('[data-supporter="90"] image').getAttribute('href'), /qart-code\.webp$/);
  await year.locator('[data-supporter="90"]').press('Enter');
  assert.equal(await year.locator('[data-canopy-project]').count(), 0, 'only sale editions on the New Year poster');
  assert.equal(await year.locator('.orn.is-picked').count(), 2, 'the shared W8W and collaboration picks are already lit');
  assert.match(await year.locator('[data-supporter="86"]').getAttribute('href'), /poster=new-year&basket=86$/);
  await year.locator('[data-supporter="86"]').press('Space');
  await year.locator('[data-supporter="87"]').press('Enter');
  await year.locator('[data-supporter="84"]').press('Enter');
  for (const id of [85, 86, 87, 88, 89, 250]) await checkCover(year, id);
  assert.equal(await square.locator('.pay').innerText(), 'Pay $51', 'the unavailable edition did not join the basket');
  assert.match(await square.locator('.body').innerText(), /Joseph Goats.*bertux/s);
  for (const [id, key] of [[88, '56212490-7750-4e24-b4e2-183b2eff4541'], [89, '4e9fc44a-4d12-4149-ab78-9da01d8d7f63']]) {
    const token = year.locator(`[data-supporter="${id}"]`);
    assert.ok((await token.getAttribute('href')).endsWith(`poster=new-year&basket=${id}`));
    await token.locator('image').click();
    const credit = square.locator(`.row:has([data-less="${id}"]) a`);
    assert.match(await credit.textContent(), /Coi/);
    assert.ok(new URL(await credit.getAttribute('href')).searchParams.get('entity').endsWith(`:${key}`));
  }
  assert.equal(await square.locator('.pay').innerText(), 'Pay $71');

  const { planCorner } = await import('../hype/2026-12-supporters/corner.mjs');
  const resize = async (width, height, top, bottom) => {
    await page.setViewportSize({ width, height });
    await square.evaluate(([t, b]) => {
      document.documentElement.style.setProperty('--safe-top', `${t}px`);
      document.documentElement.style.setProperty('--safe-bottom', `${b}px`);
    }, [top, bottom]);
    const { poster } = planCorner(width, height - top - bottom);
    await square.waitForFunction(({ x, y, w }) => {
      const board = document.querySelector('[data-poster="new-year"]').getBoundingClientRect();
      return Math.abs(board.x - x) < 1 && Math.abs(board.y - y) < 1 && Math.abs(board.width - w) < 1;
    }, { ...poster, y: top + poster.y });
    const [card, title] = await Promise.all([square.locator('.basket').boundingBox(), square.locator('.basket .head span').boundingBox()]);
    assert.ok(title.y > card.y && card.y >= top && card.y + card.height <= height - bottom, 'the basket and title fit between the header and radio');
  };
  await resize(390, 844, 64, 108);
  assert.equal(await square.locator('.tray button').count(), 12);
  for (const id of [85, 86, 87, 88, 89, 250]) {
    const thumbs = await square.locator(`[data-pick="${id}"] img,.row:has([data-less="${id}"]) img`).evaluateAll(images =>
      images.map(img => [new URL(img.src).pathname, getComputedStyle(img).objectFit, getComputedStyle(img).borderRadius]));
    assert.deepEqual(thumbs, Array(2).fill([`/ipfs/${covers[id]}`, 'contain', '0px']), `tray and basket both show the full #${id} cover`);
  }
  await square.locator('.tray [data-pick="88"]').click();
  await square.locator('.tray [data-pick="89"]').click();
  await square.locator('.tray [data-pick="87"]').click();
  assert.equal(await square.locator('.pay').innerText(), 'Pay $50');
  await resize(844, 390, 45, 66);
  assert.ok(await square.locator('.basket .body').evaluate(node => node.clientHeight >= 46), 'room to reach a token in landscape');
  await square.locator('[data-more="86"]').click();
  assert.equal(await square.locator('.pay').innerText(), 'Pay $60');
  await resize(820, 680, 70, 90);
  await arrive('supporters');
  assert.equal(await square.locator('.tray [data-pick="86"]').count(), 0);
  assert.equal(await square.locator('[data-less="86"]').count(), 1, 'the creator stays in the basket on the other poster');
  await square.locator('.pay').click();
  assert.equal(await page.evaluate(() => paid), 2);

  offline = true;
  await page.reload();
  const frame = page.frameLocator('iframe');
  await frame.locator('[data-poster="new-year"] [data-supporter="85"] .art-missing:not([hidden])').waitFor({ state: 'attached' });
  await frame.locator('[data-poster="supporters"] [data-supporter="85"] .art-missing:not([hidden])').waitFor({ state: 'attached' });
  assert.equal(await frame.locator('[data-supporter="85"] image').count(), 0, 'neither poster substitutes another mandala');
  assert.equal(await frame.locator('[data-pick="85"] .art-missing:not([hidden])').textContent(), '#85');
});
