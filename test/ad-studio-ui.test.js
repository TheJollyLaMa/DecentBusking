const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const { join, resolve, extname } = require('node:path');
const { tmpdir } = require('node:os');
const { chromium } = require('../discord-bot/node_modules/playwright-core');

test('Studio preserves work while switching, creates neutral ads, credits library assets and restores archives', { timeout: 60000 }, async t => {
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome');
  if (!await fs.access(executablePath).then(() => true, () => false)) return t.skip('A Chromium executable is needed for this browser test');
  const { createAdStudio, STARTER_AD } = await import('../discord-bot/ad-studio.js');
  const { normalizeMediaCid } = await import('../discord-bot/media.js');
  const dir = await fs.mkdtemp(join(tmpdir(), 'ad-studio-ui-'));
  let voiced = 0, cutAttempts = 0;
  const studio = createAdStudio({ dir, elevenLabsApiKey: 'fixture-only', measure: async () => 3, burnCredits: async () => true,
    render: async opts => {
      if (++cutAttempts === 1) throw new Error('Runway credits (212) would dip under the 150-credit reserve');
      assert.equal(opts.scenes.filter(s => s.protectedDemo).length, 6);
      assert.equal(opts.scenes.find(s => s.beat === opts.beats.at(-1).id).cid, opts.demoFrame.cid);
      await fs.writeFile(opts.out, 'fixture');
      return { bytes: 7, seconds: 6, plan: { D: 102, beats: [] }, takeSeconds: {}, stem: false };
    }, fetchImpl: async url => {
    if (url.endsWith('/user/subscription')) return Response.json({ character_limit: 10000, character_count: 0 });
    if (url.endsWith('/voices')) return Response.json({ voices: [] });
    if (url.endsWith('/voices/add')) return Response.json({ voice_id: 'micreadvoice001', requires_verification: false });
    if (url.endsWith('/voices/micreadvoice001')) return Response.json({ voice_id: 'micreadvoice001', category: 'cloned', name: 'Locked reading' });
    if (url.includes('/text-to-speech/micreadvoice001')) { voiced++; return new Response('fixture-mp3'); }
    throw new Error(`Unexpected provider request: ${url}`);
  }, getTracks: () => [{
    mintStatus: 'minted', mintRecipient: STARTER_AD.collaborators[1].wallet,
    ipfsCid: STARTER_AD.music.cid, title: 'Wonderful', uploader: 'withinthevacuum',
  }, { isDevertAd: true, mintStatus: 'minted', tokenId: 250, title: 'Canopy Connections', mintRequestedAt: '2026-12-14T10:00:00Z',
    ipfsCid: 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi' }] });
  const first = await studio.command({ action: 'new', template: 'canopy' });
  await studio.command({ action: 'save', id: first.id, draft: { beats: first.beats.map((b, i) => i === 3 ?
    { ...b, take: { uri: `ipfs://${first.music.cid}`, by: 'withinthevacuum' } } : b) } });
  const second = await studio.command({ action: 'new' });
  await studio.command({ action: 'save', id: second.id, draft: { title: 'Canopy Connections' } });
  const root = resolve(__dirname, '..');
  const artRoot = 'ipfs://bafybeicl2yyesg7fxgbnoks4mvs6yr6gbgqevp6z22qdvgodm4dwt7mr5i';
  const imageBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8i8AAAAASUVORK5CYII=', 'base64');
  const uploads = [];
  const readings = [];
  let pins = 0, outreachLoads = 0;
  let failNextStudioSave = false;
  const pinnedCids = [artRoot.slice(7), STARTER_AD.music.cid,
    'bafkreidnftk6k43uhi6cjlmjukgpqdswpuqpoj633g6ax4d6cmukp57lxq', 'QmS3cQE9PmfXR6aW7hovbomEic3qb57S8iK2jrF6uCWQki'];
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/api/ens/records') {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ name: 'decentcanopy.decentagency.eth', texts: {
          header: `${artRoot}/decentcanopy-header.png`, avatar: `${artRoot}/decentcanopy-avatar.png`,
        } })); return;
      }
      if (url.pathname.startsWith('/api/ipfs/')) {
        let raw = '';
        for await (const chunk of req) raw += chunk;
        const input = JSON.parse(raw);
        uploads.push(input);
        const target = `http://127.0.0.1:${server.address().port}/pin`;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(input.files ? { urls: input.files.map(() => target) } : { url: target }));
        return;
      }
      if (url.pathname === '/pin') {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const filename = Buffer.concat(chunks).toString('latin1').match(/filename="([^"]+)"/)?.[1];
        const duplicateCid = 'bafkreidnftk6k43uhi6cjlmjukgpqdswpuqpoj633g6ax4d6cmukp57lxq';
        const cid = ['canopy-supporter-copy.png', 'canopy-supporter-v0.1.0-front-with-a-long-descriptive-artwork-filename.png'].includes(filename)
          ? duplicateCid
          : filename === 'logo.png' ? 'QmS3cQE9PmfXR6aW7hovbomEic3qb57S8iK2jrF6uCWQki' : pinnedCids[pins++];
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ cid })); return;
      }
      if (url.pathname.startsWith('/api/ad-studio/reading/')) {
        assert.equal(req.headers.authorization, 'Bearer local-fixture-only');
        const [, , , , id, beatId, action, requestId] = url.pathname.split('/');
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const reading = { bytes: Buffer.concat(chunks), type: req.headers['content-type'] };
        const draft = await studio.command({ id, beatId, action, requestId, reading });
        readings.push({ id, beatId, action, type: reading.type });
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ draft, inbox: await studio.inbox() })); return;
      }
      if (url.pathname === '/api/ad-studio') {
        let raw = '';
        for await (const chunk of req) raw += chunk;
        const input = JSON.parse(raw);
        if (input.action === 'save' && failNextStudioSave) {
          failNextStudioSave = false;
          res.statusCode = 503;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ error: 'Fixture save temporarily unavailable' })); return;
        }
        const draft = input.action === 'inbox' ? undefined : await studio.command(input);
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ session: 'local-fixture-only', draft, inbox: await studio.inbox() }));
        return;
      }
      if (url.pathname === '/') {
        res.setHeader('content-type', 'text/html');
        res.end(`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/css/styles.css"><link rel="stylesheet" href="/css/ad-studio.css">
          <button id="devert-studio">Studio</button>
          <script>window.DecentConfig={ipfsUploadServiceUrl:location.origin};
          window._wallet={address:${JSON.stringify(STARTER_AD.collaborators[0].wallet)},signer:{signMessage:async()=> 'fixture-only'}};</script>
          <script type="module" src="/js/ad-studio-ui.mjs"></script>`);
        return;
      }
      const path = resolve(root, `.${decodeURIComponent(url.pathname)}`);
      if (!path.startsWith(`${root}/`) || !/^\/(js|css|img)\//.test(url.pathname)) throw new Error('Not found');
      res.setHeader('content-type', { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png' }[extname(path)] || 'application/octet-stream');
      res.end(await fs.readFile(path));
    } catch (error) { res.statusCode = 400; res.end(JSON.stringify({ error: error.message })); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  t.after(async () => {
    await browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  });
  browser = await chromium.launch({ executablePath, channel: 'chrome', headless: true, timeout: 15000, args: ['--use-fake-device-for-media-stream'] });
  const page = await browser.newPage({ viewport: { width: 1024, height: 900 }, permissions: ['microphone'] });
  page.setDefaultTimeout(7000);
  const waitForArt = async locator => {
    try { await locator.waitFor(); }
    catch (error) {
      throw new Error(`${locator}: Project art UI: ${await page.locator('[data-project-status]').innerText()}; Studio: ${await page.locator('[data-status]').innerText()}; ${error.message}`);
    }
  };
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => dialog.accept());
  const seed = 'ipfs://QmSrWH6EcmXsPfjfTa99G3D2xCqgXWSyLK6o5B1m7Smu3A';
  await page.route('https://**/*', async route => {
    const url = route.request().url();
    if (url === 'https://thejollylama.github.io/DecentCanopy/dreach/web/index.html') {
      outreachLoads++;
      return route.fulfill({ contentType: 'text/html', body: '<p>OutReach fixture</p>' });
    }
    if (pinnedCids.some(cid => url.includes(cid))) return route.fulfill({ contentType: 'image/png', body: imageBytes,
      headers: { 'access-control-allow-origin': '*' } });
    const feeds = {
      'supporter-dnfts.json': { generatedAt: '2026-12-13', chains: { 8453: { status: 'partial' } }, tokens: [{
        chainId: 8453, contract: '0xe63ec9f8228720baac2fd528c0a6d06b3dc5439b', totalMinted: '1', tokenId: '79', image: seed, metadataStatus: 'stale',
        creator: STARTER_AD.collaborators[0].wallet, projects: [{ repo: 'TheJollyLaMa/DecentCanopy', name: 'DecentCanopy' }],
      }] },
      'agency-map.json': { projects: [{ repo: 'TheJollyLaMa/DecentCanopy', tags: ['pinning'] }] },
      'decent-creators.json': { creators: [{ record: { consent: true, wallet: STARTER_AD.collaborators[0].wallet, name: 'TheJollyLaMa', projects: [] } }] },
    };
    const feed = feeds[url.split('/').at(-1)];
    if (feed) await route.fulfill({ json: feed });
    else await route.abort();
  });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.locator('[data-draft] option').nth(1).waitFor({ state: 'attached' });
  assert.equal(await page.getByRole('button', { name: /Canopy example/ }).count(), 0);
  // A minted ad opens Promote with its token and a ready opener for outreach.
  await page.locator('[data-draft]').selectOption(second.id);
  await page.locator('#ads-promote:not(.ads-locked)').waitFor({ state: 'attached' });
  assert.match(await page.locator('[data-promote-state]').innerText(), /Token #250/);
  assert.match(await page.locator('[data-adkit]').inputValue(), /^🎬 Canopy Connections\nWatch: .*\n🪙 Buy a commemorative edition.*tokenId=250/);
  // OutReach opens inside Promote, and ↻ reloads it in place.
  assert.equal(await page.locator('[data-dreach-frame][src]').count(), 0, 'the OutReach widget is not loaded until it is opened');
  await page.locator('[data-dreach-toggle]').click();
  const served = async count => { for (let n = 0; outreachLoads < count; n++) {
    if (n > 140) throw new Error(`OutReach loaded ${outreachLoads} times, not ${count}`);
    await new Promise(resolve => setTimeout(resolve, 50));
  } };
  await served(1);
  await page.locator('[data-dreach-reload]').click();
  await served(2);
  await page.locator('[data-dreach-reload]:not([disabled])', { hasText: '↻ Load the newest OutReach' }).waitFor();
  if (process.env.AD_STUDIO_SCREENSHOT) {
    await page.locator('[data-dreach-panel]').screenshot({ path: process.env.AD_STUDIO_SCREENSHOT.replace(/\.png$/, '-outreach.png') });
  }
  await page.locator('[data-dreach-toggle]').click();
  await page.locator('[data-draft]').selectOption(first.id);
  await page.waitForFunction(title => document.querySelector('[data-field="title"]').value === title, first.title);
  const micBeat = first.beats.find(b => b.line);
  await page.locator(`[data-beat="${micBeat.id}"] [data-record-beat]`).click();
  const mic = page.getByRole('dialog', { name: 'Record a reading' });
  await mic.getByRole('button', { name: 'Record', exact: true }).click();
  await mic.getByText('Recording on this device.', { exact: false }).waitFor();
  // Capture an actual MediaRecorder timeslice from Chromium's synthetic mic, not a person's voice.
  await page.waitForTimeout(1150);
  await mic.getByRole('button', { name: 'Stop', exact: true }).click();
  await mic.getByText('Your reading · local preview').waitFor();
  assert.match(await mic.locator('[data-local]').getAttribute('src'), /^blob:/);
  assert.deepEqual(readings, []);
  await mic.getByRole('button', { name: 'Lock my reading for this ad' }).click();
  await mic.getByText('Voice locked.', { exact: false }).waitFor();
  assert.deepEqual(readings, [{ id: first.id, beatId: micBeat.id, action: 'lock-reading', type: 'audio/webm' }]);
  await mic.getByRole('button', { name: 'Close', exact: true }).click();
  assert.equal(await page.locator('[data-voice]').inputValue(), 'micreadvoice001');
  assert.equal(await page.locator('[data-quick-cut]').isEnabled(), false);
  const sample = page.getByRole('button', { name: /Hear one beat in my locked voice/ });
  await sample.click();
  await page.locator('[data-status]').filter({ hasText: 'would dip under the 150-credit reserve. Nothing was charged' }).waitFor();
  assert.equal(await page.locator('[data-status] a.ads-topup').getAttribute('href'), 'https://dev.runwayml.com/',
    'a reserve stop offers the Runway top-up link beside the message');
  assert.equal(voiced, 1);
  assert.equal(await page.locator('[data-quick-cut]').isEnabled(), false);
  await sample.click();
  await page.waitForFunction(() => !document.querySelector('[data-quick-cut]').disabled);
  assert.equal(voiced, 1, 'a successful sample take is not bought again after preview failure');
  const sampled = (await studio.inbox()).drafts.find(d => d.id === first.id);
  assert.equal(sampled.preview.beat, first.beats[2].id);
  assert.equal(sampled.beats.filter(b => b.take).length, 2);
  assert.equal(sampled.beats[3].take.by, 'withinthevacuum', 'the one-line audition leaves other takes alone');
  const sceneLayout = draft => draft.scenes.map(s => [s.beat, s.kind, s.uri, s.from || 0, s.by, s.role]);
  assert.deepEqual(sceneLayout(sampled), sceneLayout(first));
  await page.locator('[data-quick-cut]').click();
  await page.locator('[data-cut]').waitFor();
  const finished = (await studio.inbox()).drafts.find(d => d.id === first.id);
  assert.equal(voiced, first.beats.filter(b => b.line).length);
  assert.ok(finished.beats.every(b => b.line ? b.take?.voiceId === 'micreadvoice001' : !b.take));
  assert.equal(finished.beats[2].take.file, sampled.beats[2].take.file);
  const demoTile = page.locator('[data-index]').filter({ has: page.locator('[data-s="screen"]') }).first();
  assert.deepEqual([await demoTile.locator('[data-s="screen"]').isChecked(), await demoTile.locator('[data-s="screen"]').isDisabled()], [true, true],
    'the Canopy walkthrough is always treated as a screen recording');
  await page.locator('[data-field="revision"]').fill('Warmer ending');
  await page.locator('[data-render]').click();
  await page.locator('[data-cut-meta]').filter({ hasText: '📝 Warmer ending' }).waitFor();
  const restore = page.locator('[data-cut-history] [data-restore-cut]');
  assert.equal(await restore.count(), 1, 'the quick cut is kept beside the revision');
  await restore.click();
  await page.waitForFunction(file => document.querySelector('[data-cut]').getAttribute('src').endsWith(file), finished.render.file);
  assert.equal(await page.locator('[data-submit-render]').isDisabled(), false, 'the restored earlier cut can be submitted');
  await page.locator('[data-help]').first().click();
  assert.equal(await page.locator('.ads-help-text').first().isVisible(), true);
  assert.match(await page.locator('.ads-help-text').first().innerText(), /editor/);
  assert.equal(await page.locator('[data-credit-preview]').isVisible(), true);
  await page.locator('[data-cue="narrationStyle"]').selectOption('storyteller');
  assert.equal(await page.locator('[data-cue="speed"]').inputValue(), '0.9');
  await page.locator('[data-project-source]').fill('decentcanopy.decentagency.eth');
  await page.locator('[data-project-load]').click();
  await waitForArt(page.locator('[data-project-palette="1"]'));
  await page.locator('[data-project-credit]').selectOption('TheJollyLaMa');
  await page.locator('[data-project-palette="0"]').click();
  await page.waitForFunction(uri => document.querySelector('[data-cue="visualSeedUri"]').value === uri &&
    document.querySelector('[data-status]').textContent === '', artRoot);
  const ensAd = (await studio.inbox()).drafts.find(d => d.id === first.id);
  assert.equal(ensAd.scenes[0].uri, artRoot, 'replaces the unwanted matching default reference');
  assert.equal(ensAd.scenes[1].by, 'withinthevacuum', 'does not reassign unrelated artwork');
  assert.equal(ensAd.projectArt.manifest.assets[0].uri, `${artRoot}/decentcanopy-header.png`);
  await page.locator('[data-field="title"]').fill('Our first ad, preserved');
  await page.getByRole('button', { name: '＋ Website', exact: true }).click();
  await page.locator('[data-link-url]').last().fill('https://example.org/canopy');
  await page.locator('[data-link-label]').last().fill('Canopy');
  await page.getByRole('button', { name: '＋ Website', exact: true }).click();
  await page.locator('[data-ad-link]').last().getByRole('button', { name: 'Remove website' }).click();
  assert.equal(await page.locator('[data-ad-link]').count(), 3);
  // Step 7 sale figures are this ad's own: half for sale follows the total until it is edited, and shares start even.
  const saleSummary = await page.evaluate(() => {
    const set = (selector, value) => { const input = document.querySelector(selector);
      if (input.type === 'checkbox') input.checked = value; else input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true })); };
    set('[data-sale-on]', true);
    set('[data-sale-price]', '');
    const incomplete = document.querySelector('[data-sale-summary]').textContent;
    set('[data-sale-supply]', '8888');
    set('[data-sale-price]', '10');
    set('[data-sale-agency]', true);
    const donated = document.querySelector('[data-sale-summary]').textContent;
    set('[data-sale-agency]', false);
    return [incomplete, document.querySelector('[data-sale-pool]').value, document.querySelector('[data-sale-summary]').textContent, donated];
  });
  assert.equal(await page.locator('#ads-promote.ads-locked').count(), 1, 'Promote stays locked until the ad is minted');
  assert.match(saleSummary[0], /⚠️ Enter the price in USDC/);
  assert.equal(saleSummary[1], '4444');
  assert.match(saleSummary[2], /8,888 editions: 4,444 for sale together at 10 USDC each; TheJollyLaMa keeps 2,222 and 50%/);
  assert.match(saleSummary[3], /888 donated to A Decent Agency; TheJollyLaMa keeps 1,778 and 50%/, 'the optional donation is shown before submitting');
  await page.getByRole('button', { name: '＋ New ad', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[data-field="title"]').value === 'New DVert');
  assert.equal((await studio.inbox()).drafts.find(d => d.id === first.id).title, 'Our first ad, preserved');
  assert.deepEqual((await studio.inbox()).drafts.find(d => d.id === first.id).adLinks,
    [...STARTER_AD.adLinks, { url: 'https://example.org/canopy', label: 'Canopy' }]);
  const savedSale = (await studio.inbox()).drafts.find(d => d.id === first.id).sale;
  assert.deepEqual([savedSale.supply, savedSale.pool, savedSale.priceUsdc, savedSale.shares.map(share => [share.name, share.bps])],
    [8888, 4444, '10', [['TheJollyLaMa', 5000], ['withinthevacuum', 5000]]]);
  assert.equal(await page.locator('[data-sale-on]').isChecked(), false, 'a new ad starts with the sale off');
  assert.equal(await page.locator('[data-ad-link]').count(), 0, 'new ads do not inherit website destinations');
  assert.equal(await page.locator('.ads-person').count(), 0);
  assert.equal(await page.locator('[data-cue="visualSeedUri"]').inputValue(), '');
  assert.match(await page.locator('[data-credit-preview]').innerText(), /Made with DVert Ad Studio/);
  const locked = id => page.locator(`#ads-${id}`).evaluate(el => el.inert);
  assert.deepEqual([await locked('people'), await locked('scenes'), await locked('mint')], [true, true, true], 'steps wait for what they need');
  assert.match(await page.locator('[data-lock="people"]').innerText(), /opens after/);
  await page.locator('[data-lock="people"] [data-jump="direct"]').click();
  if (process.env.AD_STUDIO_SCREENSHOT) {
    await page.locator('[data-lock="people"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: process.env.AD_STUDIO_SCREENSHOT.replace(/\.png$/, '-locked.png') });
  }
  await page.locator('[data-field="prompt"]').fill('DecentCanopy pinning invitation');
  assert.equal(await locked('people'), false, 'writing the prompt opens People, art & music');
  assert.equal(await page.locator('[data-lock="people"]').isVisible(), false);
  await page.locator('[data-platform-song]').selectOption('0');
  await page.waitForFunction(() => document.querySelector('[data-music-field="artist"]').value === 'withinthevacuum');
  await page.locator('[data-status]').filter({ hasText: /^$/ }).waitFor();
  assert.equal(await page.locator('[data-person="identity"]').inputValue(), STARTER_AD.collaborators[1].wallet);
  await page.getByText('🌐 More public Supporter art', { exact: false }).first().click();
  await page.getByRole('button', { name: 'Find matching project art' }).click();
  await page.getByRole('button', { name: 'Add Supporter playback button' }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-ad-link]').length === 1 && document.querySelector('[data-status]').textContent === '');
  const currentId = await page.locator('[data-draft]').inputValue();
  const linked = (await studio.inbox()).drafts.find(d => d.id === currentId);
  assert.deepEqual(linked.adLinks, [STARTER_AD.adLinks[1]]);
  assert.deepEqual(linked.scenes, [], 'adding a token button does not put its screenshot in the video');
  assert.equal(linked.production.visualSeedUri, '');
  await page.locator('[data-art="0"]').waitFor();
  await page.locator('[data-art="0"]').click();
  await page.waitForFunction(() => document.querySelectorAll('.ads-person').length === 2 && document.querySelector('[data-status]').textContent === '');
  const saved = (await studio.inbox()).drafts.find(d => d.id === currentId);
  assert.equal(saved.scenes[0].by, 'TheJollyLaMa');
  assert.equal(saved.collaborators[1].files[0].uri, `ipfs://${normalizeMediaCid(seed)}`);
  const folder = join(dir, 'brand-images');
  const brandGuide = join(dir, 'brand-guide');
  await fs.mkdir(join(brandGuide, 'DMTv'), { recursive: true });
  for (let n = 0; n < 70; n++) await fs.writeFile(join(brandGuide, 'DMTv', `mark-${n}.png`), imageBytes);
  await page.locator('[data-project-folder]').setInputFiles(brandGuide);
  await page.waitForFunction(() => document.querySelectorAll('[data-project-selected]').length === 70);
  assert.equal(await page.locator('[data-project-images] input:checked').count(), 0, 'a folder over 64 starts unticked');
  assert.equal(await page.locator('[data-project-count]').innerText(), '0 of 64 selected · 70 in folder');
  assert.equal(await page.locator('[data-project-selected="0"]').locator('..').innerText(), 'DMTv/mark-0.png');
  await page.evaluate(() => {
    for (const box of [...document.querySelectorAll('[data-project-selected]')].slice(0, 64)) {
      box.checked = true;
      box.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  assert.equal(await page.locator('[data-project-count]').innerText(), '64 of 64 selected · 70 in folder');
  assert.equal(await page.locator('[data-project-selected="64"]').isDisabled(), true, 'the 65th image cannot be ticked');
  await page.locator('[data-project-selected="0"]').uncheck();
  assert.equal(await page.locator('[data-project-selected="64"]').isEnabled(), true, 'unticking one frees a slot');
  await fs.mkdir(folder);
  await fs.writeFile(join(folder, 'canopy-supporter-copy.png'), imageBytes);
  await fs.writeFile(join(folder, 'canopy-supporter-v0.1.0-front-with-a-long-descriptive-artwork-filename.png'), imageBytes);
  await fs.writeFile(join(folder, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="gold"/></svg>');
  await fs.writeFile(join(folder, 'Artizen-tree.png'), imageBytes);
  await fs.writeFile(join(folder, 'README.md'), 'Not a public image');
  await page.locator('[data-project-folder]').setInputFiles(folder);
  await page.waitForFunction(() => document.querySelectorAll('[data-project-selected]').length === 3);
  assert.doesNotMatch(await page.locator('[data-project-art]').innerText(), /Hidden, unsupported and retired Artizen\/banyan files are excluded/);
  for (const width of [1024, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const gallery = page.locator('[data-project-images]');
    assert.equal(await gallery.evaluate(el => el.scrollWidth <= el.clientWidth), true, `artwork fits at ${width}px`);
    for (const checkbox of await gallery.getByRole('checkbox').all()) {
      await checkbox.scrollIntoViewIfNeeded();
      const size = await checkbox.evaluate(el => {
        const control = el.getBoundingClientRect(), label = el.parentElement.getBoundingClientRect();
        const caption = el.closest('figcaption');
        return { width: control.width, height: control.height, targetHeight: label.height,
          contained: control.left >= label.left && control.right <= label.right,
          captionFits: caption.scrollWidth <= caption.clientWidth };
      });
      assert.ok(size.width >= 24 && size.height >= 24 && size.targetHeight >= 44, `usable selection target at ${width}px: ${JSON.stringify(size)}`);
      assert.ok(size.contained && size.captionFits, `checkbox and long filename are not clipped at ${width}px`);
      const checked = await checkbox.isChecked();
      await checkbox.locator('..').click();
      assert.equal(await checkbox.isChecked(), !checked, 'clicking the filename toggles this image');
      await checkbox.focus();
      await checkbox.press('Space');
      assert.equal(await checkbox.isChecked(), checked, 'Space restores selection without changing other artwork');
    }
    assert.equal(await gallery.locator('input:checked').count(), 3);
  }
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.locator('[data-project-credit]').selectOption('TheJollyLaMa');
  await page.locator('[data-project-ens]').fill('decentcanopy.decentagency.eth');
  await page.locator('[data-project-release]').fill('v2');
  await page.locator('[data-project-style]').fill('Keep the gold logo intact.\nSlow green camera moves.');
  await page.locator('[data-project-publish]').click();
  await waitForArt(page.getByRole('link', { name: 'Review ENS art record in Canopy' }));
  assert.match(await page.locator('[data-project-status]').innerText(), /1 exact duplicate image omitted/);
  assert.equal(await page.locator('[data-project-images] input:checked').count(), 2, 'the repeated content is visibly deselected');
  assert.equal(await page.locator('[data-project-publish]').isEnabled(), true, 'Pin is usable after duplicate handling');
  assert.equal(uploads.find(input => input.files).files.every(file => file.type === 'image/png'), true, 'SVG is rasterized before batch authorization');
  assert.equal(uploads.filter(input => input.files).length, 1, 'one image-batch authorization, not a signature per image');
  await page.locator('[data-project-place]').click();
  await waitForArt(page.locator('[data-project-status]').filter({ hasText: /Selected images placed/ }));
  failNextStudioSave = true;
  await page.locator('[data-project-style-use]').click();
  await waitForArt(page.locator('[data-project-status]').filter({ hasText: /Fixture save temporarily unavailable/ }));
  assert.equal(await page.locator('[data-status]').innerText(), 'Fixture save temporarily unavailable');
  assert.equal(await page.locator('[data-project-style-use]').isEnabled(), true, 'style save can be retried after failure');
  await page.locator('[data-project-style-use]').click();
  await waitForArt(page.locator('[data-project-status]').filter({ hasText: /Project style applied/ }));
  const withLibrary = (await studio.inbox()).drafts.find(d => d.id === currentId);
  assert.equal(withLibrary.scenes.length, 3);
  assert.equal(withLibrary.scenes[0].uri, saved.scenes[0].uri, 'existing scene is not overwritten by automatic placement');
  assert.equal(withLibrary.projectArt.manifest.assets.length, 2);
  assert.equal(withLibrary.production.visualDirection, 'Keep the gold logo intact.\nSlow green camera moves.');
  assert.ok(withLibrary.collaborators.find(person => person.name === 'TheJollyLaMa').files.some(file => file.uri === withLibrary.projectArt.uri));
  await page.locator('[data-b="line"]').first().fill('Pin your work where it lasts.');
  assert.equal(await locked('scenes'), false, 'a scripted line opens Scenes & motion');
  const picks = page.locator('[data-motion-add]');
  await picks.nth(0).click();
  await picks.nth(1).click();
  assert.match(await page.locator('[data-motion-cost]').innerText(), /^1 move × 8 s = 8 s of backdrop · 1 to film ≈ 72 Runway credits/);
  assert.equal(await page.locator('[data-motion-go]').isEnabled(), false, 'filming needs Runway on the worker');
  await page.locator('[data-scene-kind]').selectOption('video');
  await page.locator('[data-scene-uri]').fill('QmSrWH6EcmXsPfjfTa99G3D2xCqgXWSyLK6o5B1m7Smu3A');
  await page.locator('[data-scene-add]').click();
  await page.locator('[data-s="screen"]').waitFor();
  await page.locator('[data-s="screen"]').check();
  await page.waitForFunction(() => document.querySelector('[data-status]').textContent === '' && !document.querySelector('[data-scene-add]').disabled);
  const moving = (await studio.inbox()).drafts.find(d => d.id === currentId);
  assert.deepEqual(moving.motion.seeds.map(seed => seed.uri),
    withLibrary.projectArt.manifest.assets.slice(0, 2).map(asset => `ipfs://${normalizeMediaCid(asset.uri)}`), 'the two clicked library images, in order');
  assert.equal(moving.scenes.find(scene => scene.kind === 'video').screen, true);
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await page.locator(`[data-restore="${currentId}"]`).waitFor({ state: 'attached' });
  assert.equal((await studio.inbox()).drafts.length, 3, 'archive did not delete work');
  await page.getByText('Archived ads', { exact: true }).click();
  await page.locator(`[data-restore="${currentId}"]`).click();
  await page.waitForFunction(id => document.querySelector('[data-draft]').value === id, currentId);
  assert.equal((await studio.inbox()).drafts.find(d => d.id === currentId).archived, false);
  await page.getByText('🎙️ My voice needs a better read', { exact: true }).click();
  assert.match(await page.locator('.ads-reading').innerText(), /1–2 minutes/);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.locator('#ad-studio').evaluate(el => el.scrollWidth <= el.clientWidth), true, 'the mobile panel fits horizontally');
  await page.setViewportSize({ width: 1024, height: 900 });
  if (process.env.AD_STUDIO_SCREENSHOT) await page.screenshot({ path: process.env.AD_STUDIO_SCREENSHOT });
  await page.getByRole('button', { name: 'Close studio' }).click();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  assert.equal((await studio.inbox()).drafts.length, 3, 'reopening did not create a fourth draft');
  await page.getByRole('button', { name: '⧉ Copy as next ad' }).click();
  await page.waitForFunction(() => / · next$/.test(document.querySelector('[data-field="title"]').value));
  const copied = (await studio.inbox()).drafts.find(d => d.copiedFrom);
  assert.deepEqual([copied.copiedFrom, copied.motion.seeds.length, copied.render], [currentId, 2, null]);
  assert.match(await page.locator('[data-draft-notice]').innerText(), /^Copied from/);
  await page.getByRole('button', { name: 'Close studio' }).click();
  await page.evaluate(async adLinks => {
    const { initRadioAdLinks, renderAdPlaybackLinks } = await import('/js/ad-playback-links.mjs');
    const audio = document.createElement('audio');
    audio.id = 'audio-player';
    Object.defineProperty(audio, 'paused', { value: true, writable: true });
    document.body.append(audio);
    const stage = document.createElement('section');
    stage.id = 'radio-video-stage';
    stage.hidden = true;
    stage.innerHTML = '<video id="radio-video-player"></video>';
    document.body.append(stage);
    const nft = { tokenId: 7, contractAddress: '0x1111111111111111111111111111111111111111', chainId: 8453,
      isDevertAd: true, videoUrl: 'ipfs://test-ad', adLinks };
    window.stopAdLinks = initRadioAdLinks({ config: { chainId: 8453 }, fetchPage: async () => ({ nfts: [nft], nextOffset: null }) });
    const tv = document.createElement('nav');
    tv.id = 'dmtv-ad-links'; tv.className = 'ad-playback-links'; document.body.append(tv);
    renderAdPlaybackLinks(tv, nft);
    document.dispatchEvent(new CustomEvent('dbusk-now-playing', { detail: { isDevert: true, ipfsCid: 'test-ad' } }));
  }, STARTER_AD.adLinks);
  const audio = page.locator('#audio-player');
  assert.equal(await page.locator('#radio-ad-links').isVisible(), false, 'no purchase links before tuning in');
  await audio.evaluate(el => { el.paused = false; el.dispatchEvent(new Event('playing')); });
  await page.locator('#radio-ad-links a').nth(2).waitFor();
  for (const footer of ['#radio-ad-links', '#dmtv-ad-links']) {
    const buttons = page.locator(`${footer} a`);
    assert.equal(await buttons.count(), 3);
    assert.match(await buttons.nth(0).getAttribute('href'), /chainId=8453&contract=0x111.*&tokenId=7$/);
    assert.equal(await buttons.nth(1).getAttribute('href'), 'https://thejollylama.github.io/DecentCanopy/');
    assert.match(await buttons.nth(2).getAttribute('href'), /DecentMarket\/\?supporters=1&chainId=8453&nftContract=0xe63ec9f8228720baac2fd528c0a6d06b3dc5439b&tokenId=79$/);
    assert.equal(await buttons.nth(2).getAttribute('aria-label'), 'Visit DecentCanopy Supporter #79');
  }
  await page.evaluate(() => { document.getElementById('radio-video-stage').hidden = false; });
  await page.waitForFunction(() => document.getElementById('radio-ad-links').classList.contains('on-video'));
  const [links, picture] = await Promise.all(['#radio-ad-links', '#radio-video-player'].map(s => page.locator(s).boundingBox()));
  const gaps = [picture.x + picture.width - (links.x + links.width), picture.y + picture.height - (links.y + links.height)];
  assert.ok(gaps.every(gap => gap >= 0 && gap <= 20), `links sit in the video's lower-right corner (${gaps})`);
  await page.evaluate(() => { document.getElementById('radio-video-stage').hidden = true; });
  await page.waitForFunction(() => !document.getElementById('radio-ad-links').classList.contains('on-video'));
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.locator('#radio-ad-links').evaluate(el => el.getBoundingClientRect().right <= innerWidth), true);
  await audio.evaluate(el => { el.paused = true; el.dispatchEvent(new Event('pause')); });
  assert.equal(await page.locator('#radio-ad-links').isVisible(), false, 'no lingering Supporter icon while paused');
  await audio.evaluate(el => { el.paused = false; el.dispatchEvent(new Event('playing')); });
  await page.locator('#radio-ad-links a').nth(2).waitFor();
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('dbusk-now-playing', { detail: { isDevert: false } })));
  assert.equal(await page.locator('#radio-ad-links').isVisible(), false);
  await page.evaluate(async () => {
    window.stopAdLinks();
    const { initRadioAdLinks } = await import('/js/ad-playback-links.mjs');
    let finish;
    const result = new Promise(resolve => { finish = resolve; });
    window.stopAdLinks = initRadioAdLinks({ fetchPage: () => result });
    document.dispatchEvent(new CustomEvent('dbusk-now-playing', { detail: { isDevert: true, ipfsCid: 'test-ad' } }));
    document.dispatchEvent(new CustomEvent('dbusk-now-playing-stopped'));
    finish({ nfts: [], nextOffset: null });
    await result;
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  assert.equal(await page.locator('#radio-ad-links').isVisible(), false, 'a delayed lookup cannot restore links after the ad ends');
  await page.evaluate(() => window.stopAdLinks());
  assert.deepEqual(errors, []);
});

test('Loading the newest OutReach swaps in a deploy the browser cache would hide and keeps its sign-in', { timeout: 30000 }, async t => {
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome');
  if (!await fs.access(executablePath).then(() => true, () => false)) return t.skip('A Chromium executable is needed for this browser test');
  const root = resolve(__dirname, '..');
  let deployed = 'before';
  // Served like GitHub Pages, with a 10-minute cache and no request interception, which would bypass the cache.
  const widget = {
    'index.html': () => '<!doctype html><script type="module" src="./app.mjs"></script>',
    'app.mjs': () => `import { version } from './creator.mjs';
      document.documentElement.dataset.version = version;
      document.documentElement.dataset.signIn = sessionStorage.getItem('dreach-embed-session') || 'none';
      sessionStorage.setItem('dreach-embed-session', 'kept');`,
    'creator.mjs': () => `export const version = ${JSON.stringify(deployed)};`,
  };
  const server = http.createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    const file = pathname.match(/^\/DecentCanopy\/dreach\/web\/([\w.]+)$/)?.[1];
    res.setHeader('cache-control', 'max-age=600');
    res.setHeader('content-type', file?.endsWith('.html') || pathname === '/' ? 'text/html' : 'text/javascript');
    if (pathname === '/') res.end(`<!doctype html><iframe data-src="http://${req.headers.host}/DecentCanopy/dreach/web/index.html"></iframe>
      <script type="module">import { reloadDReach } from '/js/ad-promote.mjs'; window.reloadDReach = reloadDReach;</script>`);
    else if (widget[file]) res.end(widget[file]());
    else if (pathname === '/js/ad-promote.mjs') res.end(await fs.readFile(join(root, 'js/ad-promote.mjs')));
    else { res.statusCode = 404; res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ executablePath, channel: 'chrome', headless: true, timeout: 15000 });
  t.after(async () => { await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.reloadDReach);
  const shown = () => page.frameLocator('iframe').locator('html').evaluate(el => [el.dataset.version, el.dataset.signIn]);
  const loaded = () => page.evaluate(() => new Promise(done => {
    const frame = document.querySelector('iframe');
    frame.addEventListener('load', done, { once: true });
    if (!frame.src) frame.src = frame.dataset.src;
  }));
  await loaded();
  assert.deepEqual(await shown(), ['before', 'none']);
  deployed = 'after';
  await Promise.all([loaded(), page.evaluate(() => { const frame = document.querySelector('iframe'); frame.src = frame.dataset.src; })]);
  assert.deepEqual(await shown(), ['before', 'kept'], 'a plain frame reload keeps running the cached widget');
  await Promise.all([loaded(), page.evaluate(() => window.reloadDReach(document.querySelector('iframe')))]);
  assert.deepEqual(await shown(), ['after', 'kept'], 'the newest widget loads in place, still signed in');
});
