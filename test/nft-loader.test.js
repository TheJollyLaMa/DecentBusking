const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs');
const vm = require('node:vm');

const gatewayUrl = pathToFileURL(path.join(__dirname, '..', 'js', 'ipfs-gateway.js')).href;
const loaderUrl = pathToFileURL(path.join(__dirname, '..', 'js', 'nft-loader.js')).href;

test('NFT identities and caches distinguish identical token IDs across collections', async () => {
  const { loadMintedToken, nftIdentity, configuredNftCollections, buildNftShareUrl, parseNftIdentitySearch } = await import(loaderUrl);
  const oldAddress = `0x${'1'.repeat(40)}`;
  const newAddress = `0x${'2'.repeat(40)}`;
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  const contract = { totalMinted: async () => 1n, uri: async () => 'ipfs://metadata', creatorOf: async () => '' };
  const tokens = [];
  for (const contractAddress of [oldAddress, newAddress]) {
    tokens.push(await loadMintedToken({ contract, tokenId: 0, contractAddress, storage,
      cacheKey: `8453:${contractAddress}`, fetchMetadata: async () => ({ name: contractAddress }) }));
  }
  assert.notEqual(tokens[0].nftId, tokens[1].nftId);
  assert.equal(tokens[0].contractAddress, oldAddress);
  assert.equal(tokens[1].contractAddress, newAddress);
  assert.equal(values.size, 2);
  assert.throws(() => nftIdentity({ contractAddress: 'invalid', tokenId: 0 }));
  assert.deepEqual(configuredNftCollections({ contractAddress: oldAddress,
    additionalNftContractAddresses: [oldAddress, newAddress] }).map(entry => entry.contractAddress), [oldAddress, newAddress]);
  const shareUrl = buildNftShareUrl({ chainId: 8453, contractAddress: oldAddress, tokenId: 9 }, 'https://busking.example/app/index.html?foo=bar');
  assert.equal(shareUrl, 'https://busking.example/app/index.html?chainId=8453&contract=0x1111111111111111111111111111111111111111&tokenId=9');
  assert.deepEqual(parseNftIdentitySearch(new URL(shareUrl).search), {
    chainId: 8453,
    contractAddress: oldAddress,
    tokenId: 9,
  });
  assert.throws(() => parseNftIdentitySearch('?chainId=8453&contract=bad&tokenId=9'));
});

test('falls back to the Pinata browser gateway for IPFS metadata', async () => {
  const { fetchIpfsJson } = await import(gatewayUrl);
  const requested = [];
  const metadata = await fetchIpfsJson('ipfs://bafymeta', {
    primaryGateway: 'https://dweb.link/ipfs/',
    fetchImpl: async (url) => {
      requested.push(url);
      if (url.includes('dweb.link')) throw new Error('CORS blocked');
      return new Response(JSON.stringify({ name: 'Track' }), { status: 200 });
    },
  });

  assert.deepEqual(metadata, { name: 'Track' });
  assert.deepEqual(requested, [
    'https://dweb.link/ipfs/bafymeta',
    'https://gateway.pinata.cloud/ipfs/bafymeta',
  ]);
});

test('loads a minted token when creatorOf reverts', async () => {
  const { loadMintedToken } = await import(loaderUrl);
  const nft = await loadMintedToken({
    tokenId: 4,
    contract: {
      totalMinted: async () => 1n,
      uri: async () => 'ipfs://bafymeta',
      creatorOf: async () => { throw new Error('execution reverted'); },
    },
    fetchMetadata: async () => ({
      name: '669 counting flowers',
      audioUrl: 'ipfs://bafyaudio',
      artist: '0x1111111111111111111111111111111111111111',
    }),
  });

  assert.equal(nft.tokenId, 4);
  assert.equal(nft.creator, '0x1111111111111111111111111111111111111111');
  assert.equal(nft.audioUrl, 'ipfs://bafyaudio');
});

test('caches minted metadata and hashes by chain and contract without repeated RPC reads', async () => {
  const { loadMintedToken, readCachedMintedTokens } = await import(loaderUrl);
  const values = new Map();
  const storage = { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value) };
  let reads = 0;
  const contract = {
    totalMinted: async () => { reads++; return 1n; },
    uri: async () => 'ipfs://metadata',
    creatorOf: async () => 'artist',
  };
  const options = { contract, tokenId: 12, storage, cacheKey: '8453:contract', now: 1000,
    fetchMetadata: async () => ({ name: 'Song', audioUrl: 'ipfs://audio' }) };
  const first = await loadMintedToken(options);
  assert.deepEqual(await loadMintedToken({ ...options, now: 2000 }), first);
  assert.equal(reads, 1);
  assert.equal(first.metadataUri, 'ipfs://metadata');
  assert.deepEqual(readCachedMintedTokens(options), [first]);
  assert.deepEqual(readCachedMintedTokens({ ...options, cacheKey: '8453:other' }), []);
  await loadMintedToken({ ...options, now: 3601001 });
  assert.equal(reads, 2);
});

test('archive loading survives corrupted or unavailable browser storage', async () => {
  const { loadMintedToken, readCachedMintedTokens } = await import(loaderUrl);
  const storage = { getItem: () => { throw new Error('disabled'); }, setItem: () => { throw new Error('quota'); } };
  assert.deepEqual(readCachedMintedTokens({ cacheKey: 'contract', storage }), []);
  const nft = await loadMintedToken({ tokenId: 4, cacheKey: 'contract', storage,
    contract: { totalMinted: async () => 1n, uri: async () => 'ipfs://meta', creatorOf: async () => '' },
    fetchMetadata: async () => ({ name: 'Song' }) });
  assert.equal(nft.name, 'Song');
});

test('archive retries transient RPC errors instead of silently dropping a track', async () => {
  const { loadMintedToken } = await import(loaderUrl);
  let calls = 0;
  const nft = await loadMintedToken({ tokenId: 12,
    contract: {
      totalMinted: async () => { if (++calls === 1) throw new Error('over rate limit'); return 1n; },
      uri: async () => 'ipfs://metadata', creatorOf: async () => 'artist',
    }, fetchMetadata: async () => ({ name: 'Song' }) });
  assert.equal(calls, 2);
  assert.equal(nft.name, 'Song');
});

test('NFT details open an accessible dialog with artwork and escaped metadata without another audio player', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../js/nft-card.js'), 'utf8')
    .replace(/^(?:import .*|export \{.*\} from .*);$/gm, '').replace(/export /g, '');
  const { buildNftShareUrl, nftArtistLabel } = await import(loaderUrl);
  const { renderWalletAddress } = await import('../js/fund-display.mjs');
  const { canEditCatalogRecording } = await import('../js/live-recording-edit.mjs');
  const { nftMarketUrl } = await import('../js/nft-market-link.mjs');
  const classes = new Set(['hidden']);
  const events = [];
  const shareCalls = [];
  const copiedLinks = [];
  const listeners = new Map();
  const contractAddress = `0x${'2'.repeat(40)}`;
  const makeButton = () => ({
    textContent: '',
    title: '',
    attributes: {},
    listeners: {},
    setAttribute(name, value) { this.attributes[name] = String(value); },
    getAttribute(name) { return this.attributes[name]; },
    addEventListener(type, handler) { this.listeners[type] = handler; },
  });
  const previewBtn = makeButton();
  const listenBtn = makeButton();
  const muteBtn = makeButton();
  const playlistBtn = makeButton();
  const creditsBtn = makeButton();
  const shareBtn = makeButton();
  const listenStatus = { textContent: '' };
  const shareStatus = { innerHTML: '', textContent: '', querySelector: () => null };
  const creditWallet = `0x${'3'.repeat(40)}`;
  const panel = {
    open: false,
    classList: { remove: (name) => classes.delete(name), add: (name) => classes.add(name) },
    showModal() { this.open = true; },
    close() { this.open = false; this.onclose(); },
  };
  const content = {
    innerHTML: '',
    querySelector(selector) {
      if (selector === '.nft-preview-btn') return previewBtn;
      if (selector === '.nft-listen-btn') return listenBtn;
      if (selector === '.nft-mute-btn') return muteBtn;
      if (selector === '.nft-playlist-btn') return playlistBtn;
      if (selector === '.nft-credits-edit-btn') return creditsBtn;
      if (selector === '.nft-share-btn') return shareBtn;
      if (selector === '.nft-listen-status') return listenStatus;
      if (selector === '.nft-share-status') return shareStatus;
      return null;
    },
    querySelectorAll: () => [],
  };
  const close = {};
  const elements = { 'nft-panel': panel, 'nft-panel-content': content, 'nft-panel-close': close };
  const { canEditArtwork } = await import(pathToFileURL(path.join(__dirname, '../js/artwork-update.mjs')).href);
  const { PENCIL_ICON } = await import(pathToFileURL(path.join(__dirname, '../js/artwork-edit-badge.mjs')).href);
  const context = vm.createContext({
    nftMarketUrl,
    canEditArtwork,
    PENCIL_ICON,
    returnToRadio: () => { events.push('returnToRadio'); },
    document: {
      getElementById: (id) => elements[id],
      addEventListener: (type, handler) => {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(handler);
      },
      removeEventListener: (type, handler) => {
        const handlers = listeners.get(type) || [];
        listeners.set(type, handlers.filter((entry) => entry !== handler));
      },
      dispatchEvent: (event) => {
        events.push(event.type);
        for (const handler of listeners.get(event.type) || []) handler(event);
        return !event.defaultPrevented;
      },
    },
    window: { DecentConfig: { chainName: 'Base Mainnet', contractAddress: '0xcontract' },
      location: { href: 'https://busking.example/app/?foo=bar' } },
    URL,
    buildNftShareUrl, nftArtistLabel, renderWalletAddress,
    canEditCatalogRecording,
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) { this.type = type; this.detail = init.detail; this.cancelable = Boolean(init.cancelable); this.defaultPrevented = false; }
      preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
    },
    navigator: {
      canShare: () => true,
      share: async (payload) => { shareCalls.push(payload); },
      clipboard: { writeText: async (value) => copiedLinks.push(value) },
    },
  });
  vm.runInContext(source, context);
  context.renderNFTCard({ tokenId: 12, contractAddress, name: '<script>bad</script>', image: 'ipfs://artwork',
    audioUrl: 'ipfs://audio', metadataUri: 'ipfs://metadata', artist: '0xartist', description: '<b>description</b>',
    creatorSplits: [{ wallet: creditWallet, shareBps: 10000, position: 'Performer' }] });
  assert.equal(panel.open, true);
  assert.equal(classes.has('hidden'), false);
  assert.match(content.innerHTML, /nft-detail-image/);
  assert.match(content.innerHTML, /&lt;script&gt;bad&lt;\/script&gt;/);
  assert.match(content.innerHTML, /ipfs:\/\/metadata/);
  assert.match(content.innerHTML, /Base Mainnet/);
  assert.match(content.innerHTML, new RegExp(`token\\/${contractAddress}\\?a=12`));
  assert.doesNotMatch(content.innerHTML, /token\/0xcontract\?/);
  assert.doesNotMatch(content.innerHTML, /<audio/);
  assert.match(content.innerHTML, /▶ Preview/);
  assert.match(content.innerHTML, /🎧 Listen \(0\.25 USDC\)/);
  assert.match(content.innerHTML, /nft-credit-avatar/);
  assert.match(content.innerHTML, new RegExp(`data-credit-wallet="${creditWallet}"`));
  assert.match(content.innerHTML, /Share/);
  assert.equal(events.includes('dbusk-listen'), false);
  await listenBtn.listeners.click({ currentTarget: listenBtn });
  assert.match(listenStatus.textContent, /payments are unavailable/);
  assert.equal(listenBtn.disabled, false);
  assert.equal(events.at(-1), 'dbusk-preview-close');
  assert.equal(panel.open, true, 'a missing payment handler cannot start playback or dismiss the card');
  await shareBtn.listeners.click();
  assert.equal(shareCalls[0].title, '<script>bad</script>');
  assert.equal(shareCalls[0].text, '<script>bad</script> by 0xartist');
  assert.equal(shareCalls[0].url, `https://busking.example/app/?chainId=8453&contract=${contractAddress}&tokenId=12`);
  assert.equal(shareStatus.textContent, 'Shared.');
  context.navigator.share = undefined;
  await shareBtn.listeners.click();
  assert.equal(copiedLinks[0], `https://busking.example/app/?chainId=8453&contract=${contractAddress}&tokenId=12`);
  assert.equal(shareStatus.textContent, 'Link copied.');
  previewBtn.listeners.click();
  assert.equal(events.at(-1), 'dbusk-listen');
  context.document.dispatchEvent(new context.CustomEvent('dbusk-listen-started', {
    detail: { mode: 'preview', song: { audioUrl: 'ipfs://audio' } },
  }));
  assert.equal(previewBtn.textContent, '⏹ Stop preview');
  context.document.dispatchEvent(new context.CustomEvent('dbusk-preview-ended', {
    cancelable: true,
    detail: { song: { audioUrl: 'ipfs://audio' } },
  }));
  assert.equal(events.includes('returnToRadio'), true);
  assert.equal(previewBtn.textContent, '▶ Preview');
  close.onclick();
  assert.equal(panel.open, false);
  assert.equal(classes.has('hidden'), true);
  const owner = `0x${'4'.repeat(40)}`;
  const ownerSong = { tokenId: 13, contractAddress, name: 'Exact owner song', creator: owner, audioUrl: 'ipfs://registered-recording' };
  context.window._wallet = { address: owner };
  context.renderNFTCard(ownerSong);
  assert.match(content.innerHTML, /Add collaborator \/ split payments/);
  assert.match(content.innerHTML, /Exact owner song/);
  assert.equal((content.innerHTML.match(/Ens_Eth_Breathe.png/g) || []).length, 4);
  assert.doesNotMatch(content.innerHTML, /Not registered as a DJuke song/);
  let selected;
  listeners.set('open-creator-profile', [event => { selected = event.detail; }]);
  creditsBtn.listeners.click();
  assert.equal(panel.open, false);
  assert.equal(selected.nft, ownerSong);
  assert.equal(selected.songId, '');
  assert.equal(selected.address, owner);
  assert.equal(context.canEditCreatorSplits(ownerSong, `0x${'5'.repeat(40)}`), false);
});

test('artist filtering hides other artists in both the 3D scene and archive', async () => {
  const { nftArtistKey } = await import(loaderUrl);
  const source = fs.readFileSync(path.join(__dirname, '../js/space.js'), 'utf8')
    .replace(/^import .*;$/gm, '').replace(/export /g, '');
  const first = { tokenId: 1, artist: '0xArtistA', description: 'Shared through DecentJukebox by Alice' };
  const second = { tokenId: 2, artist: '0xArtistB', description: 'Shared through DecentJukebox by Bob' };
  const rows = { 1: {}, 2: {} };
  const summary = {};
  const entries = [first, second].map((nft) => ({ nft, mesh: { userData: { nft, ageDays: 0 } } }));
  const context = vm.createContext({
    entries,
    nftArtistKey,
    document: {
      querySelector: (selector) => rows[selector.match(/data-token-id="(\d+)"/)?.[1]],
      getElementById: (id) => id === 'dnft-list-count' ? summary : null,
    },
  });

  test('indexed archive returns latest 25 only, searches older titles and artists, and pages artist collections', async () => {
    const { nftCatalogPage } = await import(loaderUrl);
    const address = `0x${'1'.repeat(40)}`;
    const nfts = Array.from({ length: 60 }, (_, tokenId) => ({ tokenId, contractAddress: address, chainId: 8453,
      name: tokenId === 0 ? 'Forgotten Song' : `Song ${tokenId}`, artist: tokenId < 30 ? 'Alice' : 'Bob',
      mintedAt: new Date(Date.UTC(2026, 9, 1, 0, tokenId)).toISOString(), audioUrl: `ipfs://audio-${tokenId}` }));
    const first = nftCatalogPage(nfts);
    assert.equal(first.nfts.length, 25);
    assert.equal(first.nfts[0].tokenId, 59);
    assert.equal(first.nfts[24].tokenId, 35);
    assert.equal(first.nextOffset, 25);
    assert.equal(first.total, 60);
    assert.deepEqual(nftCatalogPage(nfts, { query: 'forgotten alice' }).nfts.map(nft => nft.tokenId), [0]);
    const artist = nftCatalogPage(nfts, { artist: 'alice' });
    assert.equal(artist.total, 30);
    assert.equal(artist.nfts.length, 25);
    assert.equal(nftCatalogPage(nfts, { artist: 'alice', offset: artist.nextOffset }).nfts.length, 5);
    assert.equal(nftCatalogPage(nfts, { artist: 'alice', offset: 25 }).nextOffset, null);
    assert.equal(nftCatalogPage(nfts, { after: nfts[10].mintedAt, before: nfts[15].mintedAt }).total, 5);
    for (const page of [{ limit: 26 }, { limit: 0 }, { offset: -1 }, { offset: 0.5 }, { after: 'invalid' }]) {
      assert.throws(() => nftCatalogPage(nfts, page));
    }
  });

  test('browser archive validates collection identity, page bounds and service errors', async () => {
    const { nftCatalogPage, fetchNftCatalogPage } = await import(loaderUrl);
    const address = `0x${'2'.repeat(40)}`;
    const config = { contractAddress: address, chainId: 8453, ipfsUploadServiceUrl: 'https://worker.example' };
    const page = nftCatalogPage([{ tokenId: 1, contractAddress: address, chainId: 8453, name: 'Song', audioUrl: 'ipfs://audio' }]);
    const options = { config, fetchImpl: async url => {
      assert.equal(new URL(url).searchParams.get('limit'), '25');
      return new Response(JSON.stringify(page));
    } };
    assert.equal((await fetchNftCatalogPage(options)).nfts.length, 1);
    await assert.rejects(fetchNftCatalogPage({ ...options, fetchImpl: async () =>
      new Response(JSON.stringify({ error: 'Catalog restoring' }), { status: 503 }) }), /Catalog restoring/);
    await assert.rejects(fetchNftCatalogPage({ ...options, fetchImpl: async () =>
      new Response(JSON.stringify({ ...page, nfts: Array(26).fill(page.nfts[0]) })) }), /Invalid NFT catalog page/);
    await assert.rejects(fetchNftCatalogPage({ ...options, config: { ...config, contractAddress: `0x${'3'.repeat(40)}` } }), /Invalid catalog NFT/);
  });
  vm.runInContext(`${source}\n_allNFTs = entries; _activeArtist = '0xartista'; _updateVisibility();`, context);
  assert.equal(entries[0].mesh.visible, true);
  assert.equal(entries[1].mesh.visible, false);
  assert.equal(rows[1].hidden, false);
  assert.equal(rows[2].hidden, true);
  assert.equal(summary.textContent, '1 of 2 tracks');
  assert.match(context._artistLabel(first), /^Alice/);
  vm.runInContext("_activeArtist = ''; _updateVisibility();", context);
  assert.equal(rows[2].hidden, false);
  assert.equal(entries[1].mesh.visible, true);
  assert.notEqual(context._nftSpreadSeed({ tokenId: 0, contractAddress: `0x${'1'.repeat(40)}` }),
    context._nftSpreadSeed({ tokenId: 0, contractAddress: `0x${'2'.repeat(40)}` }));
  assert.equal(context._nftSpreadSeed({ tokenId: 12, contractAddress: '0xe63EC9f8228720bAAC2fD528C0A6d06B3Dc5439B' }), 12);
});

test('coin face clips translucent artwork to a circle and draws song, artist, and mint date', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../js/space.js'), 'utf8')
    .replace(/^import .*;$/gm, '').replace(/export /g, '');
  const labels = [];
  const arcs = [];
  const imageOpacities = [];
  const drawing = {
    globalAlpha: 1, clearRect() {}, save() {}, restore() {}, beginPath() {}, clip() {}, fillRect() {}, stroke() {},
    arc(...args) { arcs.push(args); },
    measureText: (text) => ({ width: text.length * 12 }),
    fillText(text) { labels.push(text); },
    drawImage() { imageOpacities.push(this.globalAlpha); },
  };
  const canvas = { getContext: () => drawing };
  class Image {
    constructor() { this.width = 512; this.height = 512; }
    set src(value) { this.onload(); }
  }
  const fetched = [];
  const context = vm.createContext({ document: { createElement: () => canvas }, window: { DecentConfig: {} }, Image,
    fetch: async (url) => { fetched.push(url); return { ok: true, headers: { get: () => 'image/png' }, arrayBuffer: async () => new ArrayBuffer(8) }; },
    AbortSignal, Blob, Uint8Array, URL: { createObjectURL: () => 'blob:coin', revokeObjectURL() {} },
    console: { ...console, warn() {} },
    buildIpfsGatewayUrls: () => ['https://gateway.example/ipfs/image'],
    THREE: { CanvasTexture: class { constructor(image) { this.image = image; } } } });
  vm.runInContext(source, context);
  context._makeNFTTexture({ tokenId: 12, name: 'Coin Song', artist: '0xartist',
    description: 'Shared through DecentJukebox by Alice', image: 'ipfs://image', mintedAt: '2026-10-03T00:00:00Z' });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(fetched, ['https://gateway.example/ipfs/image']);
  assert.equal(canvas.width, 512);
  assert.equal(canvas.height, 512);
  assert.ok(arcs.some((args) => args[0] === 256 && args[1] === 256 && args[2] === 246));
  assert.deepEqual(imageOpacities, [.55]);
  assert.ok(labels.includes('Coin Song'));
  assert.ok(labels.includes('Alice'));
  assert.ok(labels.includes(new Date('2026-10-03T00:00:00Z').toLocaleDateString()));
});
test('archive search finds songs by artist and/or title, folds accents, and hides non-matching now-playing rows', async () => {
  const { nftArtistKey, nftCatalogPage, nftMatchesQuery } = await import(loaderUrl);
  const address = `0x${'4'.repeat(40)}`;
  const base = { contractAddress: address, chainId: 8453, audioUrl: 'ipfs://audio' };
  const nfts = [
    { ...base, tokenId: 195, name: 'IMan Afrikah - BetterCallZaal', description: 'Shared through DecentJukebox by zaal',
      artist: '0x7234c36A71ec237c2Ae7698e8916e0735001E9Af', mintedAt: '2026-10-27T12:16:36.632Z' },
    { ...base, tokenId: 150, name: 'ChaseTheDevil S.B.1.3', uploader: 'thejollylama',
      artist: '0x807061DF657A7697c04045dA7d16D941861cAABc', mintedAt: '2026-10-11T00:00:00.000Z' },
    { ...base, tokenId: 160, name: 'Algorhythm - Joseph Goats - Jose\u0301 Cabrera', uploader: 'joseacabrerav',
      artist: '0x29185eB8cfD22Aa719529217bFbadE61677e0Ad2', mintedAt: '2026-10-12T00:00:00.000Z' },
  ];
  const ids = query => nftCatalogPage(nfts, { query }).nfts.map(nft => nft.tokenId);
  assert.deepEqual(ids('zaal'), [195], 'artist only');
  assert.deepEqual(ids('BetterCallZaal'), [195], 'song only');
  assert.deepEqual(ids('iman ZAAL'), [195], 'song and artist together');
  assert.deepEqual(ids('thejollylama chase'), [150]);
  assert.deepEqual(ids('José'), [160], 'precomposed accent matches combining accent');
  assert.deepEqual(ids('jose cabrera'), [160]);
  assert.deepEqual(ids('nobody-matches'), []);
  assert.equal(nftMatchesQuery(nfts[0], '   '), true);

  const source = fs.readFileSync(path.join(__dirname, '../js/space.js'), 'utf8')
    .replace(/^import .*;$/gm, '').replace(/export /g, '');
  const rows = { 195: {}, 150: {} };
  const summary = {};
  const entries = nfts.slice(0, 2).map(nft => ({ nft, mesh: { userData: { nft, ageDays: 0 } } }));
  entries[1].mesh.userData.pinnedVisible = true;
  const context = vm.createContext({
    entries, nftArtistKey, nftMatchesQuery,
    document: {
      querySelector: selector => rows[selector.match(/:(\d+)"\]$/)?.[1]],
      getElementById: id => id === 'dnft-list-count' ? summary : null,
    },
  });
  vm.runInContext(`${source}\n_allNFTs = entries; _archiveQuery = 'zaal'; _updateVisibility();`, context);
  assert.equal(rows[195].hidden, false);
  assert.equal(rows[150].hidden, true, 'retained now-playing row is hidden when it does not match');
  assert.equal(entries[1].mesh.visible, true, 'now-playing mesh stays in the scene');
  assert.equal(summary.textContent, '1 of 2 tracks');
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  const drawer = html.slice(html.indexOf('<aside id="dnft-list"'), html.indexOf('</aside>', html.indexOf('<aside id="dnft-list"')));
  assert.match(drawer, /<input id="archive-search" type="search"[^>]*artist and\/or song/);
  assert.match(drawer, /id="archive-search-status"[^>]*role="status"/);
});

test('main search matches catalog artists by accent-folded label and picks the latest songs', async () => {
  const { matchCatalogArtists, autoHighlightArtist, latestSongs } = await import(loaderUrl);
  const artists = [
    { value: 'a', label: 'Zaalbert' }, { value: 'b', label: 'zaal' }, { value: 'c', label: 'José Cabrera' },
    { value: 'unknown artist', label: 'Unknown artist' }, { value: '', label: 'zaal ghost' },
  ];
  assert.deepEqual(matchCatalogArtists(artists, 'ZAAL').map(a => a.value), ['b', 'a'], 'exact label first, empty values dropped');
  assert.deepEqual(matchCatalogArtists(artists, 'jose cab').map(a => a.value), ['c']);
  assert.deepEqual(matchCatalogArtists(artists, 'unknown'), [], 'the Unknown artist bucket is not offered');
  assert.deepEqual(matchCatalogArtists(artists, '  '), []);
  assert.equal(autoHighlightArtist(matchCatalogArtists(artists, 'zaal'), 'zaal').value, 'b', 'an exact label lights up even with other matches');
  assert.equal(autoHighlightArtist(matchCatalogArtists(artists, 'jose'), 'jose').value, 'c', 'a single match lights up');
  assert.equal(autoHighlightArtist(matchCatalogArtists(artists, 'za'), 'za'), null, 'ambiguous prefixes wait for a choice');
  const songs = Array.from({ length: 14 }, (_, i) => ({ tokenId: i, mintedAt: new Date(Date.UTC(2026, 0, i + 1)).toISOString() }));
  assert.deepEqual(latestSongs(songs, 10).map(s => s.tokenId), [13, 12, 11, 10, 9, 8, 7, 6, 5, 4]);
});

test('migrated creators get tips on their new wallet while the minted artist credit stays', async () => {
  const { forwardNftPayees, forwardMigratedPayees } = await import(loaderUrl);
  const old = `0x${'a1'.repeat(20)}`, fresh = `0x${'b2'.repeat(20)}`, partner = `0x${'c3'.repeat(20)}`;
  const nft = { tokenId: 42, artist: old, creator: old, tipWallet: old.toUpperCase().replace('0X', '0x'),
    creatorSplits: [{ wallet: old, shareBps: 6000 }, { address: partner, shareBps: 4000 }] };
  const moved = forwardNftPayees(nft, { [old]: fresh });
  assert.equal(moved.tipWallet, fresh);
  assert.deepEqual(moved.creatorSplits, [{ wallet: fresh, shareBps: 6000 }, { address: partner, shareBps: 4000 }]);
  assert.equal(moved.artist, old, 'the original artist credit is preserved');
  assert.equal(moved.creator, old);
  assert.equal(forwardNftPayees(nft, { [partner.replace('c3', 'd4')]: fresh }), nft, 'untouched NFTs keep their identity');

  const asked = [];
  const fetchImpl = async url => {
    const address = new URL(url).searchParams.get('address');
    asked.push(address);
    return { ok: true, json: async () => ({ payoutWallet: address === old ? fresh : address }) };
  };
  const read = await forwardMigratedPayees(nft, { service: 'https://worker.example/', fetchImpl });
  assert.deepEqual(asked.sort(), [old, partner].sort(), 'each payee wallet is looked up once');
  assert.equal(read.tipWallet, fresh);
  assert.equal(read.creatorSplits[1].address, partner, 'unmigrated payees keep their verified wallet');
});

test('direct shares and catalog cards give library edits to the verified artist, not the old wallet or payee', async () => {
  const { forwardMigratedPayees, nftLibraryManagers } = await import(loaderUrl);
  const { canEditArtwork } = await import('../js/artwork-update.mjs');
  const { canEditCatalogRecording } = await import('../js/live-recording-edit.mjs');
  const old = `0x${'a1'.repeat(20)}`, current = `0x${'b2'.repeat(20)}`, payee = `0x${'c3'.repeat(20)}`;
  const nft = { artist: old, creator: old, artistManager: payee, tipWallet: payee,
    tokenId: 42, contractAddress: `0x${'d4'.repeat(20)}`, audioUrl: `ipfs://${'a'.repeat(46)}` };
  const share = await forwardMigratedPayees(nft, { library: true, service: 'https://worker.example',
    fetchImpl: async url => {
      const address = new URL(url).searchParams.get('address');
      return Response.json({ currentWallet: address === old ? current : address, payoutWallet: address });
    } });
  assert.deepEqual(share, nftLibraryManagers(nft, { [old]: current }));
  for (const canEdit of [canEditArtwork, canEditCatalogRecording]) {
    assert.ok(canEdit(share, current));
    assert.ok(!canEdit(share, old));
    assert.ok(!canEdit(share, payee));
  }
});

test('an unavailable migration lookup never returns a minted payment destination or a partial split', async () => {
  const { forwardMigratedPayees } = await import(loaderUrl);
  const old = `0x${'a1'.repeat(20)}`, fresh = `0x${'b2'.repeat(20)}`, partner = `0x${'c3'.repeat(20)}`;
  const service = 'https://worker.example';
  for (const response of [new Response('', { status: 503 }), Response.json({}), Response.json({ payoutWallet: `0x${'0'.repeat(40)}` })]) {
    await assert.rejects(forwardMigratedPayees({ tipWallet: old }, { service, fetchImpl: async () => response }),
      /lookup unavailable|No verified payout wallet/);
  }
  const nft = { tipWallet: old, creatorSplits: [{ wallet: old }, { wallet: partner }] };
  await assert.rejects(forwardMigratedPayees(nft, { service, fetchImpl: async url => {
    if (url.includes(partner)) throw new Error('offline');
    return Response.json({ payoutWallet: fresh });
  } }), /offline/);
});
