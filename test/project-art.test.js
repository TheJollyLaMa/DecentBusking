const test = require('node:test');
const assert = require('node:assert/strict');
const URI = 'ipfs://bafybeicl2yyesg7fxgbnoks4mvs6yr6gbgqevp6z22qdvgodm4dwt7mr5i';

test('ENS directory artwork loads with distinct header/avatar records and no invented artist identity', async () => {
  const { loadEnsProjectArt, projectArtUri } = await import('../js/project-art.mjs');
  const library = await loadEnsProjectArt('DecentCanopy.decentagency.eth', async () => ({
    texts: { header: `${URI}/decentcanopy-header.png`, avatar: `${URI}/decentcanopy-avatar.png`, 'com.github': 'TheJollyLaMa/DecentCanopy' },
  }));
  assert.equal(library.manifest.assets.length, 2);
  assert.equal(library.manifest.assets[0].uri, `${URI}/decentcanopy-header.png`);
  assert.equal(library.manifest.assets[0].name, '', 'ENS control does not prove who made the image');
  assert.equal(projectArtUri(`https://gateway.ipfs.io/ipfs/${URI.slice(7)}/banner.png`), `${URI}/banner.png`);
  for (const path of ['../hidden', '%2e%2e/hidden', '%2fprivate', 'a\\b', 'a?download=1']) {
    assert.throws(() => projectArtUri(`${URI}/${path}`), /path/);
  }
  await assert.rejects(loadEnsProjectArt('garden.eth', async () => ({ texts: {}, errors: { header: 'unavailable' } })), /unavailable does not mean empty/);
});

test('pinned library carries style and credits and rejects wrong-project, unsafe or oversized input', async () => {
  const { loadEnsProjectArt, readProjectArt, normalizeProjectArt, projectArtReviewLink, MAX_PROJECT_ART_BYTES } = await import('../js/project-art.mjs');
  const manifest = { format: 'decent-project-art', version: 1, project: { ens: 'garden.eth', name: 'Garden' },
    style: 'Keep our original gold logo.\nSlow green camera moves.', release: 'v2',
    assets: [{ uri: `${URI}/logo.png`, label: 'Original logo', name: 'Jolly', role: 'visual art' }] };
  const fetcher = async () => new Response(JSON.stringify(manifest));
  const loaded = await loadEnsProjectArt('garden.eth', async () => ({ texts: { 'eth.decentagency.assets': URI } }), fetcher);
  assert.equal(loaded.uri, URI);
  assert.equal(loaded.manifest.style, manifest.style);
  assert.equal(loaded.manifest.assets[0].name, 'Jolly');
  assert.equal(new URL(projectArtReviewLink('garden.eth', URI, 'v2')).searchParams.get('ens-assets'), URI);
  await assert.rejects(loadEnsProjectArt('other.eth', async () => ({ texts: { 'eth.decentagency.assets': URI } }), fetcher), /different ENS/);
  await assert.rejects(readProjectArt(URI, async () => new Response('x'.repeat(MAX_PROJECT_ART_BYTES + 1))), /too large/);
  await assert.rejects(readProjectArt(URI, async () => new Response('Unavailable', { status: 503 })), /503/);
  assert.throws(() => normalizeProjectArt({ ...manifest, assets: [{ uri: 'http://127.0.0.1/private' }] }), /IPFS URI or public HTTPS/);
  assert.throws(() => normalizeProjectArt({ ...manifest, assets: [manifest.assets[0], manifest.assets[0]] }), /Duplicate/);
});

test('folder preview selects supported images but excludes hidden, retired and non-image files', async () => {
  const { projectArtFolder } = await import('../js/project-art.mjs');
  const files = ['logo.svg', 'banner.png', '.private/photo.png', 'Artizen-tree.png', 'DecentCanopy_Artifact_Season7.png', 'README.md']
    .map(name => ({ name: name.split('/').at(-1), webkitRelativePath: `assets/${name}`, size: 100 }));
  const result = projectArtFolder(files);
  assert.deepEqual(result.files.map(file => file.name), ['banner.png', 'logo.svg']);
  assert.equal(result.skipped.length, 4);
  assert.throws(() => projectArtFolder([{ name: 'huge.png', size: 21 * 1024 * 1024 }]), /20 MB/);
  const brand = n => Array.from({ length: n }, (_, i) => ({ name: `${i}.png`, webkitRelativePath: `brand/${i}.png`, size: 100 }));
  assert.equal(projectArtFolder(brand(118)).files.length, 118, 'a brand folder over the 64-image library limit still opens');
  assert.throws(() => projectArtFolder(brand(501)), /at most 500/);
});
