import test from 'node:test';
import assert from 'node:assert/strict';
import { HIDDEN_STARS, hiddenStarFrame, hiddenStarFromSearch, hiddenStarPose, hiddenStarPoster, projectToStarPage } from '../js/hidden-star.mjs';

const star = HIDDEN_STARS[0];

test('aligned pose covers the whole screen with the page and shows the cluster through the artwork sky', () => {
  const tanV = Math.tan(Math.PI / 6);
  for (const [viewWidth, viewHeight] of [[1440, 900], [1920, 1080], [1280, 1024], [390, 844]]) {
    for (const [safeTop, safeBottom] of [[0, 0], [0, 72], [64, 140], [96, 72]]) {
      const label = `${viewWidth}x${viewHeight} header ${safeTop}px player ${safeBottom}px`;
      const frame = { ...star, ...hiddenStarFrame(star, { viewWidth, viewHeight, safeTop, safeBottom }) };
      const aspect = viewWidth / viewHeight;
      const pose = hiddenStarPose(frame, { aspect, fovDeg: 60 });
      const center = projectToStarPage(frame, pose, frame.position);
      assert.ok(Math.abs(center[0]) < 1e-9 && Math.abs(center[1]) < 1e-9, `page centre is the star at ${label}`);
      const halfHeight = frame.height / 2 / (pose.distance * tanV);
      const halfWidth = frame.width / 2 / (pose.distance * tanV * aspect);
      assert.ok(Math.abs(halfHeight - 1) < 1e-9 && Math.abs(halfWidth - 1) < 1e-9, `page covers the whole screen at ${label}`);
      const { art } = frame;
      const artBottom = art.top + star.artHeight * art.scale;
      assert.ok(art.left >= -1e-9 && art.top >= frame.safeTop - 1e-9 && artBottom <= viewHeight - frame.safeBottom + 1e-9,
        `artwork stays between the header and the radio player at ${label}`);
      assert.ok(Math.abs(star.artWidth * art.scale - viewWidth) < 1e-9 || Math.abs(artBottom - art.top - (viewHeight - frame.safeTop - frame.safeBottom)) < 1e-9,
        `artwork is as large as fits between header and player at ${label}`);
      const [x, y] = projectToStarPage(frame, pose, frame.look);
      assert.ok(Math.abs(x - frame.skyPoint[0]) < 0.03 && Math.abs(y - frame.skyPoint[1]) < 0.03,
        `cluster appears at the sky point (${x.toFixed(3)}, ${y.toFixed(3)}) at ${label}`);
      const artX = ((((x + 1) / 2) * viewWidth - art.left) / (star.artWidth * art.scale)) * 2 - 1;
      const artY = 1 - ((((1 - y) / 2) * viewHeight - art.top) / (star.artHeight * art.scale)) * 2;
      assert.ok(Math.abs(artX - star.artSkyPoint[0]) < 0.05 && Math.abs(artY - star.artSkyPoint[1]) < 0.05,
        `cluster sits in the artwork sky at ${label}`);
    }
  }
});

test('only a known hidden star id opens the deep link', () => {
  assert.equal(hiddenStarFromSearch('?ispy=2026-11-28'), star);
  assert.equal(hiddenStarFromSearch('?ispy=nope'), null);
  assert.equal(hiddenStarFromSearch('?ref=0xabc'), null);
});

test('a link can land on a sale or Squash Hall; older links keep opening the concert poster', () => {
  assert.equal(hiddenStarPoster('?ispy=2026-11-28&poster=supporters'), 'supporters');
  assert.equal(hiddenStarPoster('?ispy=2026-11-28&poster=issues'), 'issues');
  assert.equal(hiddenStarPoster('?ispy=2026-11-28&poster=new-year&basket=86,87'), 'new-year');
  assert.equal(hiddenStarPoster('?ispy=2026-11-28'), 'psyche');
  assert.equal(hiddenStarPoster('?ispy=2026-11-28&poster=nope'), 'psyche');
  assert.equal(hiddenStarPoster('?poster=supporters'), null);
});

test('inside the star the radio picture is a sky screen behind the square, never over it', async t => {
  const { readFile, access } = await import('node:fs/promises');
  const { createRequire } = await import('node:module');
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome');
  if (!await access(executablePath).then(() => true, () => false)) return t.skip('A Chromium executable is needed for this browser test');
  const { chromium } = createRequire(import.meta.url)('../discord-bot/node_modules/playwright-core');
  const css = await readFile(new URL('../css/styles.css', import.meta.url), 'utf8');
  const browser = await chromium.launch({ executablePath, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  await page.setContent(`<style>${css}</style>
    <section id="radio-video-stage"><video id="radio-video-player"></video></section>
    <div id="radio-ad-transition"><video></video></div>
    <nav id="radio-ad-links" class="ad-playback-links"><a href="#">D</a></nav>`, { waitUntil: 'domcontentloaded' });
  const look = () => page.evaluate(() => {
    const box = id => { const r = document.getElementById(id).getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; };
    return {
      // Hit testing follows paint order once every layer accepts the pointer.
      order: document.elementsFromPoint(800, 300).map(el => el.id)
        .filter(id => ['square', 'radio-video-stage', 'radio-ad-transition', 'space-canvas'].includes(id)),
      stage: box('radio-video-stage'), snow: box('radio-ad-transition'),
      picture: document.getElementById('radio-video-player').getBoundingClientRect().width,
      chips: getComputedStyle(document.getElementById('radio-ad-links')).visibility,
    };
  });
  await page.evaluate(() => {
    // Same order as the site: the space canvas is prepended and the star layer follows it.
    const canvas = Object.assign(document.createElement('canvas'), { id: 'space-canvas' });
    canvas.style.cssText = 'width:100vw;height:100vh'; // as the WebGL renderer sizes it
    const layer = Object.assign(document.createElement('div'), { className: 'hidden-star-layer' });
    layer.innerHTML = '<div id="square" style="position:absolute;inset:0"></div>';
    document.body.prepend(canvas, layer);
    for (const el of [layer, document.getElementById('radio-video-stage'), document.getElementById('radio-ad-transition')]) el.style.pointerEvents = 'auto';
  });

  assert.deepEqual((await look()).order, ['radio-ad-transition', 'radio-video-stage', 'square', 'space-canvas'], 'out in space the video plays in front');

  await page.evaluate(() => {
    document.documentElement.style.setProperty('--star-top', '120px');
    document.documentElement.style.setProperty('--star-bottom', '100px');
    document.body.classList.add('hidden-star-visiting');
  });
  const inside = await look();
  assert.deepEqual(inside.order, ['square', 'radio-ad-transition', 'radio-video-stage', 'space-canvas'], 'the square covers the video, which covers space');
  assert.deepEqual([inside.stage, inside.snow], [[0, 120, 1600, 800], [0, 120, 1600, 800]], 'the screen fills the sky band between header and player');
  assert.equal(inside.picture, 1600, 'the picture is not capped at its front-of-screen width');
  assert.equal(inside.chips, 'hidden', 'advert chips cannot be clicked behind the square, so they wait outside');

  await page.evaluate(() => document.body.classList.remove('hidden-star-visiting'));
  assert.deepEqual((await look()).order[0], 'radio-ad-transition', 'leaving the star brings the video forward again');
});
