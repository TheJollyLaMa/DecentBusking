import test from 'node:test';
import assert from 'node:assert/strict';
import { findSiteIcon, siteIconCandidates } from '../js/site-favicon.mjs';

test('a site that blocks cross-site reads still gets its common icon files tried', async () => {
  const list = await siteIconCandidates('https://www.withinthevacuum.com/', { fetchPage: async () => { throw new TypeError('CORS'); } });
  assert.ok(list.includes('https://www.withinthevacuum.com/favicon.png'));
  assert.equal(list.at(-1), 'https://www.withinthevacuum.com/favicon.ico');
  assert.deepEqual(await siteIconCandidates('http://insecure.example/'), []);
});

test('declared icons come first, largest first, and the first one that loads is used', async () => {
  const links = [['icon', 'small.png', '16x16'], ['apple-touch-icon', '/big.png', '180x180']].map(([rel, href, sizes]) => ({
    getAttribute: name => ({ rel, href, sizes }[name] ?? null),
  }));
  const fetchPage = async () => ({ ok: true, url: 'https://site.example/a/', headers: new Map([['content-type', 'text/html']]), text: async () => '' });
  const parse = () => ({ querySelectorAll: () => links });
  const list = await siteIconCandidates('https://site.example/a/', { fetchPage, parse });
  assert.deepEqual(list.slice(0, 2), ['https://site.example/big.png', 'https://site.example/a/small.png']);
  const tried = [];
  const icon = await findSiteIcon('https://site.example/a/', { fetchPage, parse, loads: async src => { tried.push(src); return src.endsWith('/a/small.png'); } });
  assert.equal(icon, 'https://site.example/a/small.png');
  assert.deepEqual(tried, list.slice(0, 2));
  assert.equal(await findSiteIcon('https://none.example/', { fetchPage: async () => { throw new Error('offline'); }, loads: async () => false }), '');
});
