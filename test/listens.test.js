const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const songId = `0x${'a'.repeat(64)}`;
test('the page and playlist cart share one personal-payment controller', () => {
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  const imports = JSON.parse(html.match(/<script type="importmap">\s*([\s\S]*?)<\/script>/)[1]).imports;
  const cart = fs.readFileSync(path.join(__dirname, '../js/djuke-playlists-ui.mjs'), 'utf8');
  const reference = cart.match(/from '(\.\/listens\.mjs[^']*)'/)[1].replace('./', './js/');
  const script = './' + html.match(/src="(js\/listens\.mjs[^"]*)"/)[1];
  assert.equal(imports[reference] || reference, imports[script] || script);
});

async function load(overrides = {}) {
  const { formatUsdcUnits } = await import('../js/usdc-format.mjs');
  const { approvalNotice, ensureBaseNetwork, waitForAllowance, retryMissingRevertData } = await import('../js/base-chain.mjs');
  const { supportsDjukeAlbumsAndGas } = await import('../js/djuke-version.mjs');
  const { nftArtistLabel } = await import('../js/nft-loader.js');
  const { createPersonalPlayRecovery, verifyPersonalPlaySession } = await import('../js/personal-play-recovery.mjs');
  const celebrationCalls = [];
  const source = fs.readFileSync(path.join(__dirname, '../js/listens.mjs'), 'utf8')
    .replace(/^import .*;$/gm, '').replace(/^export /gm, '')
    .replace(/^if \(typeof document[^\n]*$/m, '');
  const context = vm.createContext({ crypto, setInterval, clearInterval, setTimeout, Promise, BigInt, JSON, AbortSignal,
    formatUsdcUnits, nftArtistLabel,
    createPersonalPlayRecovery: () => createPersonalPlayRecovery(overrides.localStorage), verifyPersonalPlaySession,
    supportsDjukeAlbumsAndGas, approvalNotice, ensureBaseNetwork, waitForAllowance, retryMissingRevertData,
    announcePaymentCelebration: detail => { celebrationCalls.push(detail); return { accepted: true }; }, ...overrides });
  vm.runInContext(`${source}\nglobalThis.api = { createListenController, createListenPlaylist, purchaseListens, audioCid, formatUsdc, initListens, isWalletRelayTimeout };`, context);
  return { ...context.api, context, celebrationCalls };
}

test('previews stay bounded without a payment catalog, including replay after the cutoff', async () => {
  const api = await load();
  const media = { currentTime: 0, paused: false, pause() { this.paused = true; }, play: async function () { this.paused = false; } };
  let session = null;
  const played = [];
  const gates = [];
  const controller = api.createListenController({ getLive: async () => { throw new Error('Catalog offline'); },
    play: song => { session = song.sessionId; played.push(song.title); },
    freePlay: song => played.push(`free:${song.title}`), getSession: () => session, getMedia: () => media,
    onPreviewEnded: gate => gates.push(gate), pollMs: 5 });
  const song = { title: 'Song', audioUrl: 'ipfs://bafyaudio' };
  assert.equal(await controller.playSong(song), 'preview');
  media.currentTime = 29;
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(gates.length, 0);
  media.currentTime = 30;
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(gates.length, 1);
  assert.equal(media.paused, true);
  await media.play();
  assert.equal(media.paused, false);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(media.paused, true);
  assert.equal(gates.length, 1);
  assert.equal(await controller.playSong({ title: 'Unregistered', audioUrl: 'ipfs://other' }), 'preview');
  assert.deepEqual(played, ['Song', 'Unregistered']);
  controller.stop();
});

test('v02 and v03 personal listen purchases use the actual creator quote, not the legacy fixed price', async () => {
  const { celebrationCalls, ...api } = await load();
  for (const contractVersion of ['0.2', '0.3']) {
    const fixture = purchaseFixture();
    fixture.djuke.quoteListens = async () => 900000n;
    const result = await api.purchaseListens({ ...fixture, songIds: [songId], contractVersion });
    assert.equal(result.totalUnits, 900000n);
    assert.deepEqual(fixture.calls, [['approve', 900000n], ['purchase', 1, 900000n]]);
  }
  assert.equal(celebrationCalls.length, 2);
  assert.equal(celebrationCalls[0].amountText, '0.90');
  assert.equal(celebrationCalls[0].assetText, 'USDC');
});

test('switching songs during a preview cancels the old gate', async () => {
  const api = await load();
  const media = { currentTime: 0, pause() {}, play: async () => {} };
  let session = null;
  const gates = [];
  const controller = api.createListenController({ getLive: async () => ({ songIdForCid: () => songId }),
    play: song => { session = song.sessionId; }, freePlay: () => {}, getSession: () => session,
    getMedia: () => media, onPreviewEnded: gate => gates.push(gate), pollMs: 5 });
  await controller.playSong({ title: 'First', audioUrl: 'ipfs://a' });
  session = 'radio-took-over';
  media.currentTime = 45;
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(gates.length, 0);
});

test('a paid single-view play replaces the preview with an uninterrupted full listen', async () => {
  const api = await load();
  const media = { currentTime: 0, pause() { this.paused = true; }, play: async () => {} };
  let session = null;
  const plays = [];
  const gates = [];
  const controller = api.createListenController({ getLive: async () => ({ songIdForCid: () => songId }),
    play: song => { session = song.sessionId; plays.push(song); }, freePlay: () => {}, getSession: () => session,
    getMedia: () => media, onPreviewEnded: gate => gates.push(gate), pollMs: 5 });
  assert.equal(await controller.playSong({ title: 'Song', audioUrl: 'ipfs://a' }), 'preview');
  controller.playPurchased([{ title: 'Song', audioUrl: 'ipfs://a', songId }]);
  media.currentTime = 45;
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(gates.length, 0);
  assert.equal(media.paused, undefined);
  assert.equal(plays.length, 2);
  assert.equal(controller.endPreview(), false, 'closing the card keeps a purchased listen playing');
  controller.stop();
});

test('closing the single view pauses the active preview before removing its cutoff', async () => {
  const api = await load();
  const media = { currentTime: 0, paused: false, pause() { this.paused = true; }, play: async () => {} };
  let session = null;
  const gates = [];
  const controller = api.createListenController({ getLive: async () => ({ songIdForCid: () => songId }),
    play: song => { session = song.sessionId; }, freePlay: () => {}, getSession: () => session,
    getMedia: () => media, onPreviewEnded: gate => gates.push(gate), pollMs: 5 });
  await controller.playSong({ title: 'Song', audioUrl: 'ipfs://a' });
  assert.equal(controller.endPreview(), true);
  assert.equal(media.paused, true);
  media.currentTime = 45;
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(gates.length, 0);
  assert.equal(controller.endPreview(), false);
});

test('purchased playlists play straight through without preview gates', async () => {
  const api = await load();
  const plays = [];
  const controller = api.createListenController({ getLive: async () => null, freePlay: () => {},
    play: song => plays.push(song), getSession: () => null, getMedia: () => null, onPreviewEnded: () => { throw new Error('No gate'); } });
  const songs = Array.from({ length: 12 }, (_, index) => ({ title: `Song ${index + 1}` }));
  controller.playPurchased(songs);
  assert.equal(plays.length, 1);
  for (let index = 0; index < 11; index++) assert.equal(plays[index].onEnded(), true);
  assert.deepEqual(plays.map(song => song.title), songs.map(song => song.title));
  assert.equal(plays[11].onEnded(), false);
});

test('paid playback checkpoints, restores the correct song and seek position, and completes only at the end', async () => {
  const api = await load();
  const listeners = new Map();
  const media = { currentTime: 0, duration: 200, readyState: 0,
    addEventListener(name, callback) { listeners.set(name, callback); },
    removeEventListener(name, callback) { if (listeners.get(name) === callback) listeners.delete(name); } };
  let session;
  const plays = [], progress = [];
  let completed = 0;
  const controller = api.createListenController({ play: song => { session = song.sessionId; plays.push(song); },
    getSession: () => session, getMedia: () => media });
  const items = [{ title: 'First' }, { title: 'Second' }, { title: 'Third' }];
  controller.playPurchased(items, { index: 1, position: 73.5,
    onProgress: value => progress.push(value), onComplete: () => completed++ });
  assert.equal(plays[0].title, 'Second');
  controller.checkpoint();
  assert.equal(progress.length, 1, 'loading does not overwrite the saved position with zero');
  media.readyState = 1;
  listeners.get('loadedmetadata')();
  assert.equal(media.currentTime, 73.5);
  media.currentTime = 91;
  controller.checkpoint();
  assert.equal(progress.at(-1).position, 91);
  assert.equal(plays[0].onEnded(), true);
  assert.equal(plays[1].title, 'Third');
  assert.equal(progress.at(-1).index, 2);
  assert.equal(progress.at(-1).position, 0);
  assert.equal(completed, 0);
  assert.equal(plays[1].onEnded(), false);
  assert.equal(completed, 1);
  assert.equal(listeners.size, 0);
  controller.stop();
});

test('switching away retains paid progress and invalidates old continuation callbacks', async () => {
  const api = await load();
  let session;
  const media = { currentTime: 52, readyState: 1, pause() {} };
  const plays = [], progress = [];
  const controller = api.createListenController({ play: song => { session = song.sessionId; plays.push(song); },
    getSession: () => session, getMedia: () => media, freePlay: () => {} });
  controller.playPurchased([{ title: 'One' }, { title: 'Two' }], { onProgress: value => progress.push(value) });
  await controller.playSong({ title: 'Something else' });
  assert.equal(progress.at(-1).position, 52);
  assert.equal(plays[0].onEnded(), false);
  assert.equal(plays.length, 2);
  controller.stop();
});

test('legacy private-listen cart keeps its 50-song capacity and survives broken storage', async () => {
  const api = await load();
  const values = new Map();
  const playlist = api.createListenPlaylist({ getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) });
  assert.equal(playlist.add({ songId, title: 'Song', audioUrl: 'ipfs://a' }), true);
  assert.equal(playlist.add({ songId, title: 'Song', audioUrl: 'ipfs://a' }), false);
  for (let index = 1; index < 50; index++) playlist.add({ songId: `0x${index.toString(16).padStart(64, '0')}`, title: `${index}`, audioUrl: 'ipfs://a' });
  assert.throws(() => playlist.add({ songId: `0x${'f'.repeat(64)}`, title: 'Too many', audioUrl: 'ipfs://a' }), /up to 50/);
  playlist.remove(songId);
  assert.equal(playlist.list().length, 49);
  const broken = api.createListenPlaylist({ getItem: () => '{bad', setItem: () => { throw new Error('quota'); } });
  assert.deepEqual([...broken.list()], []);
});

function purchaseFixture({ chainId = 8453n, balance = 10_000_000n, allowance = 0n } = {}) {
  const calls = [];
  let currentAllowance = allowance;
  const confirmed = hash => ({ hash, wait: async () => ({ status: 1 }) });
  const purchaseListens = async (ids, total) => { calls.push(['purchase', ids.length, total]); return confirmed('0xlisten'); };
  purchaseListens.staticCall = async () => {};
  return { calls, signer: { provider: { getNetwork: async () => ({ chainId }) }, getAddress: async () => `0x${'1'.repeat(40)}` },
    djuke: { target: `0x${'d'.repeat(40)}`, purchaseListens },
    usdc: { target: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: async () => 6n, balanceOf: async () => balance,
      allowance: async () => currentAllowance, approve: async (_spender, amount) => { calls.push(['approve', amount]); currentAllowance = amount; return confirmed('0xapprove'); } } };
}

test('listen purchases approve exactly 0.25 USDC per song and switch the selected wallet to Base', async () => {
  const api = await load();
  const fixture = purchaseFixture();
  const result = await api.purchaseListens({ ...fixture, songIds: [songId, songId, songId] });
  assert.equal(result.totalUnits, 750000n);
  assert.deepEqual(fixture.calls, [['approve', 750000n], ['purchase', 3, 750000n]]);
  assert.equal((await load()).celebrationCalls?.length ?? 0, 0);
  const requests = [];
  const previousWindow = global.window;
  const switched = purchaseFixture({ chainId: 1n, balance: 1_000_000n });
  global.window = {
    ethereum: { request: async () => assert.fail('Default wallet should not receive the network switch') },
    _wallet: { rawProvider: { request: async ({ method, params }) => {
      requests.push([method, params]);
      if (method === 'wallet_switchEthereumChain') switched.signer.provider.getNetwork = async () => ({ chainId: 8453n });
    } } },
  };
  try {
    await api.purchaseListens({ ...switched, songIds: [songId] });
    assert.equal(requests[0][0], 'wallet_switchEthereumChain');
    for (const [options, ids, message] of [[{ balance: 1n }, [songId], /need 0.25 USDC/],
      [{}, [], /1 to 50/], [{}, Array(51).fill(songId), /1 to 50/], [{}, ['0xbad'], /1 to 50/]]) {
      const unsafe = purchaseFixture(options);
      await assert.rejects(api.purchaseListens({ ...unsafe, songIds: ids }), message);
      assert.deepEqual(unsafe.calls, []);
    }
  } finally {
    global.window = previousWindow;
  }
  assert.equal(api.audioCid('ipfs://bafyx'), 'bafyx');
  assert.equal(api.audioCid('https://gateway.pinata.cloud/ipfs/bafyy?x=1'), 'bafyy');
  assert.equal(api.formatUsdc(750000n), '0.75');
});

async function listenUiFixture({ catalog = 'available', registered = true } = {}) {
  const fixture = purchaseFixture();
  fixture.djuke.quoteListens = async () => 250000n;
  fixture.djuke.getSong = async () => ({ enabled: registered, audioURI: 'ipfs://audio' });
  const document = new EventTarget();
  const elements = new Map(['listen-gate', 'listen-gate-text', 'listen-gate-status',
    'listen-gate-pay', 'listen-gate-add', 'listen-gate-radio'].map(id => [id, Object.assign(new EventTarget(), {
    textContent: '', open: false, showModal() { this.open = true; }, close() { this.open = false; },
  })]));
  document.getElementById = id => elements.get(id) || null;
  const window = Object.assign(new EventTarget(), {
    DecentConfig: { ipfsUploadServiceUrl: 'https://api.example', djukeContractAddress: fixture.djuke.target, djukeContractVersion: '0.5' },
    _wallet: { signer: fixture.signer, address: await fixture.signer.getAddress() },
  });
  const storage = new Map(), timers = new Map(), plays = [], statuses = [];
  let timerId = 0, session = null, returned = 0;
  const media = { currentTime: 0, readyState: 1, paused: true, pause() { this.paused = true; } };
  const api = await load({
    document, window, CustomEvent, console,
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
    setInterval: callback => { timers.set(++timerId, callback); return timerId; },
    clearInterval: id => timers.delete(id),
    getBaseReadProvider: () => fixture.signer.provider,
    ethers: { Contract: function (address) { return address === fixture.djuke.target ? fixture.djuke : fixture.usdc; } },
    fetch: async () => {
      if (catalog === 'offline') throw new Error('Catalog offline');
      return { ok: true, json: async () => ({ paymentsEnabled: catalog !== 'disabled', contractAddress: fixture.djuke.target,
        tracks: catalog === 'available' ? [{ ipfsCid: 'audio', songId, artist: 'Withinthevacuum' }] : [] }) };
    },
    playArchiveTrack: song => { session = song.sessionId; media.currentTime = 0; media.paused = false; plays.push(song); },
    archiveSessionId: () => session, archiveMedia: () => media,
    returnToRadio: () => { session = null; media.pause(); returned++; },
  });
  api.initListens();
  const nft = { name: 'Alice personal listen', artistName: 'The artist', creator: window._wallet.address, audioUrl: 'ipfs://audio' };
  const dispatch = (type, value = nft) => {
    const event = new CustomEvent(type, { cancelable: true, detail: { nft: value, status: text => statuses.push(text) } });
    document.dispatchEvent(event);
    return event.detail.result;
  };
  return { fixture, window, nft, media, plays, statuses, dispatch, get returned() { return returned; },
    tick(position) { media.currentTime = position; for (const callback of [...timers.values()]) callback(); } };
}

test('preview to Listen stops before connection, approval, purchase or confirmation can fail', async t => {
  for (const stage of ['connection', 'approval', 'purchase', 'confirmation']) {
    await t.test(stage, async () => {
      const ui = await listenUiFixture();
      const rejected = async () => { throw new Error(`${stage} rejected`); };
      if (stage === 'connection') {
        ui.window._wallet.signer = null;
        ui.window._wallet.connect = rejected;
      } else if (stage === 'approval') ui.fixture.usdc.approve = rejected;
      else {
        const purchase = stage === 'purchase' ? rejected : async () => ({
          hash: `0x${'b'.repeat(64)}`, wait: async () => ({ status: 0 }),
        });
        purchase.staticCall = async () => {};
        ui.fixture.djuke.purchaseListens = purchase;
      }
      ui.dispatch('dbusk-listen');
      assert.equal(ui.media.paused, false, 'before: preview is playing');
      const result = ui.dispatch('dbusk-buy-listen');
      assert.equal(ui.media.paused, true, 'during: stopped synchronously, before any await');
      ui.tick(45);
      assert.equal(await result, 'failed');
      assert.match(ui.statuses.at(-1), stage === 'confirmation' ? /did not confirm/ : new RegExp(`${stage} rejected`));
      assert.equal(ui.media.paused, true, 'after: rejected payment cannot unlock audio');
      assert.equal(ui.plays.length, 1);
      assert.equal(ui.returned, 1);
    });
  }
});

test('missing catalog and unknown recordings never unlock full playback, even for their creator', async t => {
  for (const catalog of ['offline', 'disabled', 'missing']) {
    await t.test(catalog, async () => {
      const ui = await listenUiFixture({ catalog });
      ui.dispatch('dbusk-listen');
      const result = ui.dispatch('dbusk-buy-listen');
      assert.equal(await result, 'failed');
      ui.tick(45);
      assert.equal(ui.media.paused, true);
      assert.equal(ui.plays.length, 1);
      assert.equal(ui.fixture.calls.length, 0);
      assert.match(ui.statuses.at(-1), /offline|unavailable|not registered/);
    });
  }
});

test('radio-excluded Alice-style recordings require matching on-chain identity and confirmed payment', async () => {
  const ui = await listenUiFixture({ catalog: 'missing' });
  ui.nft.djukeSongId = songId;
  let submitted;
  const waiting = new Promise(resolve => { submitted = resolve; });
  let confirm;
  const purchase = async () => {
    submitted();
    return { hash: `0x${'b'.repeat(64)}`, wait: () => new Promise(resolve => { confirm = resolve; }) };
  };
  purchase.staticCall = async () => {};
  ui.fixture.djuke.purchaseListens = purchase;
  ui.dispatch('dbusk-listen');
  const result = ui.dispatch('dbusk-buy-listen');
  await Promise.race([waiting, result.then(mode => {
    throw new Error(`Purchase was not submitted (${mode}): ${ui.statuses.join('; ')}`);
  })]);
  await new Promise(resolve => setImmediate(resolve));
  ui.tick(45);
  assert.equal(ui.media.paused, true, 'unanswered confirmation leaves the preview stopped');
  assert.equal(ui.plays.length, 1);
  confirm({ status: 1 });
  assert.equal(await result, 'purchased');
  assert.equal(ui.plays.length, 2);
  assert.equal(ui.plays[1].artist, 'The artist');
  assert.equal(ui.media.paused, false);
  assert.equal(ui.media.currentTime, 0, 'confirmed personal listen starts from the beginning');

  const mismatch = await listenUiFixture({ catalog: 'missing', registered: false });
  mismatch.nft.djukeSongId = songId;
  assert.equal(await mismatch.dispatch('dbusk-buy-listen'), 'failed');
  assert.equal(mismatch.plays.length, 0);
  assert.equal(mismatch.fixture.calls.length, 0);
  assert.match(mismatch.statuses.at(-1), /does not match/);
});

test('confirmed Wonderful-style listens use the catalog artist name when NFT metadata has only an address', async () => {
  const ui = await listenUiFixture();
  const purchase = async () => ({ hash: `0x${'c'.repeat(64)}`, wait: async () => ({ status: 1 }) });
  purchase.staticCall = async () => {};
  ui.fixture.djuke.purchaseListens = purchase;
  ui.nft.artistName = '';
  ui.nft.creator = `0x${'2'.repeat(40)}`;
  assert.equal(await ui.dispatch('dbusk-buy-listen'), 'purchased');
  assert.equal(ui.plays[0].artist, 'Withinthevacuum');
});

test('a wallet relay timeout (#422) checks Base before saying anything failed, so a landed payment still plays', async () => {
  const { celebrationCalls, ...api } = await load();
  const relayError = Object.assign(new Error('could not coalesce error'), { code: 'UNKNOWN_ERROR',
    info: { error: { code: -32603, message: 'Transaction relay error - FAILED_TIMEOUT' } } });
  assert.equal(api.isWalletRelayTimeout(relayError), true);
  assert.equal(api.isWalletRelayTimeout(Object.assign(new Error('user rejected; relay timed out'), { code: 'ACTION_REJECTED' })), false);
  assert.equal(api.isWalletRelayTimeout(new Error('insufficient funds')), false);

  const relayed = (logs, steps) => {
    const fixture = purchaseFixture({ allowance: 10_000_000n });
    fixture.djuke.purchaseListens = Object.assign(async () => { throw relayError; }, { staticCall: async () => {} });
    fixture.djuke.interface = { parseTransaction: ({ data }) => data === '0xother' ? { name: 'approve', args: [] }
      : { name: 'purchaseListens', args: [[data === '0xmine' ? songId : `0x${'b'.repeat(64)}`]] } };
    fixture.usdc.filters = { Transfer: (from, to) => ({ from, to }) };
    fixture.usdc.queryFilter = async (filter, fromBlock) => { steps.push(fromBlock); return logs.shift() || []; };
    fixture.signer.provider.getBlockNumber = async () => 100;
    fixture.signer.provider.getTransaction = async hash => ({ hash, to: fixture.djuke.target,
      data: { '0xlanded': '0xmine', '0xwrong': '0xtheirs', '0xapproval': '0xother' }[hash], wait: async () => ({ status: 1 }) });
    return fixture;
  };
  const searches = [];
  const late = relayed([[], [{ transactionHash: '0xapproval' }, { transactionHash: '0xwrong' }, { transactionHash: '0xlanded' }]], searches);
  const steps = [];
  const result = await api.purchaseListens({ ...late, songIds: [songId], onStep: text => steps.push(text), relayCheck: { delayMs: 1 } });
  assert.equal(result.txHash, '0xlanded');
  assert.deepEqual(searches, [98, 98]);
  assert.ok(steps.some(text => /relay timed out/.test(text)));
  assert.equal(celebrationCalls.length, 1);

  const never = relayed([], []);
  await assert.rejects(api.purchaseListens({ ...never, songIds: [songId], relayCheck: { attempts: 2, delayMs: 1 } }),
    /no payment reached Base, so you were not charged/);
});
