import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { HIDDEN_STARS } from '../js/hidden-star.mjs';
import { SHARE_PAGES, SITE, inspectPreview, jpegDimensions, sharePageHtml, sharePath, verifyPage } from '../scripts/link-previews.mjs';

const read = path => readFile(new URL(`../${path}`, import.meta.url));

test('every Town Square poster has a crawler-visible share page showing its own close-up', async () => {
  const posters = HIDDEN_STARS[0].posters;
  assert.deepEqual(posters.filter(poster => !SHARE_PAGES.some(share => share.path === sharePath(poster))), []);
  const images = new Set();
  for (const share of SHARE_PAGES) {
    const html = String(await read(`${share.path}index.html`));
    assert.equal(html, sharePageHtml(share), `${share.path} is stale; run node scripts/link-previews.mjs render`);
    const metadata = inspectPreview(html, SITE + share.path);
    assert.equal(metadata['og:url'], SITE + share.path);
    const image = new URL(metadata['og:image']);
    assert.equal(image.href.split('?')[0], `${SITE}${sharePath(share.poster)}preview.jpg`);
    assert.deepEqual(jpegDimensions(await read(image.pathname.replace('/DecentBusking/', ''))), { width: 1200, height: 630 });
    images.add(image.href);
  }
  assert.equal(images.size, posters.length, 'each poster has its own picture');
});

test('a share page lands on its poster and keeps a basket from the shared link', async () => {
  const html = String(await read('hype/2026-11-28/new-year/index.html'));
  const land = search => {
    let target;
    new Function('location', html.match(/<script>([\s\S]*?)<\/script>/)[1])({ search, replace: url => { target = url; } });
    return target;
  };
  assert.equal(land(''), '../../../?ispy=2026-11-28&poster=new-year');
  assert.equal(land('?basket=86,87'), '../../../?ispy=2026-11-28&poster=new-year&basket=86%2C87');
  assert.equal(land('?poster=issues&ispy=other'), '../../../?ispy=2026-11-28&poster=new-year');
  assert.match(html, /http-equiv="refresh" content="0;url=\.\.\/\.\.\/\.\.\/\?ispy=2026-11-28&amp;poster=new-year"/);
  assert.match(String(await read('hype/2026-12-campaigns/index.html')), /content="0;url=\.\.\/\.\.\/\?ispy=2026-11-28&amp;poster=psyche"/);
});

test('verification reads pages as Discord does and rejects a card that points back at the generic app', async () => {
  const share = SHARE_PAGES.find(page => page.poster === 'new-year');
  const url = SITE + share.path;
  const html = sharePageHtml(share);
  const jpeg = await read(`${sharePath('new-year')}preview.jpg`);
  const calls = [];
  const fetcher = page => async (target, options) => {
    calls.push(options.headers['User-Agent']);
    return target === url ? new Response(page, { headers: { 'content-type': 'text/html' } })
      : new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } });
  };
  assert.equal((await verifyPage(url, { fetcher: fetcher(html) })).width, 1200);
  assert.deepEqual(calls, ['Discordbot/2.0', 'Discordbot/2.0']);
  await assert.rejects(verifyPage(url, { fetcher: fetcher(html.replace(`"${url}"`, `"${SITE}"`)) }), /og:url points elsewhere/);
});
