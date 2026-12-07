const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const ethers = createRequire(path.join(__dirname, '../discord-bot/package.json'))('ethers');
const { verifiedRecording } = require('./helpers/verified-recording');

async function fixture() {
  const { createLongFormQuotes } = await import('../discord-bot/djuke-longform.js');
  const { GAS_QUOTE_TYPES } = await import('../discord-bot/djuke-gas.js');
  const { BASE_USDC_ADDRESS, purchaseDjukeSong } = await import('../js/djuke-payment.mjs');
  const provider = { getNetwork: async () => ({ chainId: 8453n }) };
  const worker = ethers.Wallet.createRandom().connect(provider);
  const listener = ethers.Wallet.createRandom().connect(provider);
  const calls = [];
  const djuke = { target: ethers.Wallet.createRandom().address, quote: async () => 250000n,
    gasQuoteNonces: async () => 0n, gasWorker: async () => worker.address,
    maxGasContributionWei: async () => 1000000000n, CONTRACT_VERSION: async () => '0.5',
    getRequest: async () => ({ payer: checkout.target, fulfilled: false, revision: 1n }) };
  const request = async (...args) => { calls.push(['request', ...args]); return { hash: '0xconfirmed', wait: async () => ({ status: 1 }) }; };
  request.staticCall = async () => {};
  const checkout = { target: ethers.Wallet.createRandom().address, djuke: async () => djuke.target,
    paused: async () => false, requestOwners: async () => listener.address, requestPlay: request };
  const router = ethers.Wallet.createRandom().address;
  djuke.fundRouter = checkout.fundRouter = async () => router;
  checkout.SURCHARGE = async () => 3000000n;
  checkout.paymentToken = async () => BASE_USDC_ADDRESS;
  const usdc = { target: BASE_USDC_ADDRESS, decimals: async () => 6, balanceOf: async () => 10000000n,
    allowance: async () => 10000000n, approve: async (...args) => {
      calls.push(['approval', ...args]); return { wait: async () => ({ status: 1 }) };
    } };
  let track = verifiedRecording({ trackId: 'long', ipfsCid: 'bafylong' }, 2400);
  const songId = ethers.id(track.trackId);
  const quote = createLongFormQuotes({ checkout, djuke, signer: worker, getTrack: () => track,
    readGasQuote: async ({ listener, songId }) => {
      const value = { listener, songId, maxPrice: '250000', nonce: '0', fulfillmentCostWei: '0',
        contributionWei: '0', deadline: Math.floor(Date.now() / 1000) + 120,
        contractAddress: djuke.target, chainId: 8453 };
      return { ...value, signature: await worker.signTypedData({ name: 'DecentJukeBox', version: '0.2',
        chainId: 8453, verifyingContract: djuke.target }, GAS_QUOTE_TYPES, value) };
    } });
  return { listener, worker, djuke, checkout, usdc, calls, songId, quote, setTrack: value => { track = value; },
    purchase: async (gasQuote, extra = {}) => purchaseDjukeSong({ signer: listener, djuke, usdc, songId,
      maxPriceUnits: 250000n, gasQuote, longFormCheckout: checkout, ethers, ensureChain: async () => {}, ...extra }) };
}

test('worker and browser verify both signatures and debit queue price plus exactly $3', async () => {
  const f = await fixture();
  const quote = await f.quote({ listener: f.listener.address, songId: f.songId });
  assert.equal(quote.listener, f.listener.address);
  assert.equal(quote.coreListener, f.checkout.target);
  const paid = await f.purchase(quote);
  assert.equal(paid.priceUnits, 3250000n);
  assert.equal(f.calls[0][0], 'request');
  assert.deepEqual(f.calls[0].slice(1), [f.songId, 250000n, '0', quote.deadline, quote.signature, quote.authorization]);
});

test('invalid authorizations and shared-nonce races fail before approval or transfer', async () => {
  const f = await fixture();
  const quote = await f.quote({ listener: f.listener.address, songId: f.songId });
  const foreign = await f.quote({ listener: ethers.Wallet.createRandom().address, songId: f.songId });
  await assert.rejects(f.purchase({ ...quote, authorization: foreign.authorization }), /Invalid long-form listener authorization/);
  await assert.rejects(f.purchase({ ...quote, coreListener: undefined }), /Invalid long-form checkout configuration/);
  await assert.rejects(f.purchase({ ...quote, surchargeUnits: '1000000' }), /Invalid long-form checkout configuration/);
  f.djuke.gasQuoteNonces = async () => 1n;
  await assert.rejects(f.purchase(quote), /Invalid DJuke payment quote/);
  assert.equal(f.calls.length, 0);
});

test('approval cancellation never submits a queue request and the total balance is required', async () => {
  const f = await fixture();
  const quote = await f.quote({ listener: f.listener.address, songId: f.songId });
  f.usdc.balanceOf = async () => 3000000n;
  await assert.rejects(f.purchase(quote), /3.25 USDC/);
  f.usdc.balanceOf = async () => 10000000n;
  f.usdc.allowance = async () => 0n;
  f.usdc.approve = async (spender, amount) => {
    assert.equal(spender, f.checkout.target);
    assert.equal(amount, 3250000n);
    throw new Error('User rejected approval');
  };
  await assert.rejects(f.purchase(quote), /User rejected approval/);
  assert.equal(f.calls.length, 0);
});

test('worker rejects paused checkout, ordinary recordings and unverified duration', async () => {
  const f = await fixture();
  f.checkout.paused = async () => true;
  await assert.rejects(f.quote({ listener: f.listener.address, songId: f.songId }), /paused/);
  f.checkout.paused = async () => false;
  f.setTrack(verifiedRecording({ trackId: 'short', ipfsCid: 'bafyshort' }, 300));
  await assert.rejects(f.quote({ listener: f.listener.address, songId: f.songId }), /long.form|600|10.minute/i);
  f.setTrack({ trackId: 'unknown', ipfsCid: 'bafyunknown', durationSeconds: 2400 });
  await assert.rejects(f.quote({ listener: f.listener.address, songId: f.songId }), /duration|verified|trusted/i);
});

test('a paid slot owner can obtain a signed short replacement, but other listeners cannot', async () => {
  const f = await fixture();
  f.setTrack(verifiedRecording({ trackId: 'short', ipfsCid: 'bafyshort' }, 300));
  const quote = await f.quote({ listener: f.listener.address, songId: f.songId, requestId: '0' });
  assert.equal(quote.revision, '1');
  const { LONG_FORM_REPLACEMENT_TYPES, longFormDomain } = await import('../js/djuke-longform.mjs');
  assert.equal(ethers.verifyTypedData(longFormDomain(f.checkout.target), LONG_FORM_REPLACEMENT_TYPES, quote, quote.signature), f.worker.address);
  await assert.rejects(f.quote({ listener: ethers.Wallet.createRandom().address, songId: f.songId, requestId: '0' }), /Not long-form request owner/);
});

test('paid long-form admits only verified slots, caps settlement expectations and prioritizes the commercial', async t => {
  const { EventEmitter } = require('node:events');
  const { PassThrough } = require('node:stream');
  const { JukeLoopSession, buildRadioState } = await import('../discord-bot/jukeloop.js');
  const player = new EventEmitter();
  player.state = { status: 'playing' }; player.play = () => {}; player.stop = () => {};
  const calls = [];
  const track = verifiedRecording({ trackId: 'paid-long-form', ipfsCid: 'bafylong' }, 2400);
  const ad = { campaignId: '7', mainRadio: true, track: { trackId: 'devert:7', title: 'Commercial', ipfsCid: 'bafyad' } };
  const session = new JukeLoopSession({ schedule: [], client: {}, audioPlayer: player,
    djuke: { nextPaid: async options => { calls.push(options); return null; } },
    devertPlayback: { nextMainRadioAd: async () => [ad] },
    createStream: () => { const stream = new PassThrough(); stream.write(Buffer.alloc(3840));
      const child = new EventEmitter(); child.kill = () => stream.destroy();
      return { stream, ffmpegProcess: child }; },
  });
  t.after(() => session.destroy());
  session._announcePrepared = async () => {};
  session._primeNext = () => {};
  session._persistMainRadioAdState = async () => {};
  session._getFreshUrl = async () => 'https://media.example/advert';
  assert.match(session._durationAdmissionReason(track), /long-form hours/);
  assert.equal(session._durationAdmissionReason(track, { paidLongForm: true }), null);
  assert.equal(session._startPrepared({ track, resource: {}, queueIndex: null,
    paid: { record: { requestId: 'req', longFormCheckout: '0xcheckout' } } }), true);
  assert.equal(session._nowPlaying.expectedMs, 1200000);
  const state = buildRadioState({ nowPlaying: { ...session._nowPlaying, audible: true, startedAt: Date.now() }, playlist: [] });
  assert.equal(state.nowPlaying.longFormSlot, true, 'direct website listeners receive the paid-slot cap');
  session._longFormBreakDue = true;
  const prepared = await session._prepareNextPlayback();
  assert.equal(calls[0].includeSongs, false, 'another buyer cannot displace the mandatory commercial');
  assert.equal(prepared.devertAd.campaignId, '7');
  assert.equal(session._startPrepared(prepared), true);
  assert.equal(session._longFormBreakDue, false);
  assert.equal(session._currentDevertAd.campaignId, '7');
});

test('actual FFmpeg output fades and ends at precisely 1200 seconds without capping scheduled programming', { timeout: 60000 }, async t => {
  const fs = require('node:fs');
  const os = require('node:os');
  const { execFileSync } = require('node:child_process');
  const { createFFmpegStream } = await import('../discord-bot/jukeloop.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'djuke-slot-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const input = path.join(dir, 'long.flac');
  execFileSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'aevalsrc=0.25:d=1201:s=48000', '-c:a', 'flac', input]);
  const bytesPerSecond = 48000 * 2 * 2;
  for (const capped of [true, false]) {
    const { stream, ffmpegProcess } = createFFmpegStream(input, { longFormSlot: capped });
    t.after(() => { if (ffmpegProcess.exitCode === null) ffmpegProcess.kill(); });
    const exit = new Promise((resolve, reject) => {
      ffmpegProcess.once('error', reject); ffmpegProcess.once('close', resolve);
    });
    let bytes = 0;
    const levels = new Map();
    const positions = [10, 1185, 1192.5, 1199.5].map(seconds => seconds * bytesPerSecond);
    for await (const chunk of stream) {
      for (const position of positions) if (position >= bytes && position < bytes + chunk.length) {
        levels.set(position, Math.abs(chunk.readInt16LE(position - bytes)));
      }
      bytes += chunk.length;
    }
    assert.equal(await exit, 0);
    assert.equal(bytes / bytesPerSecond, capped ? 1200 : 1201);
    const reference = levels.get(10 * bytesPerSecond);
    assert.ok(reference > 1000);
    assert.equal(levels.get(1185 * bytesPerSecond), reference);
    const middle = levels.get(1192.5 * bytesPerSecond) / reference;
    const end = levels.get(1199.5 * bytesPerSecond) / reference;
    if (capped) {
      assert.ok(middle > 0.69 && middle < 0.72, `fade midpoint was ${middle}`);
      assert.ok(end < 0.06, `final half-second level was ${end}`);
    } else {
      assert.equal(middle, 1);
      assert.equal(end, 1);
    }
  }
});

test('escrow settler releases only fulfilled slots and refunds only held, unplayed ones', async () => {
  const { createLongFormEscrowSettler } = await import('../discord-bot/djuke-longform.js');
  const sent = [];
  const tx = label => async id => { sent.push([label, String(id)]); return { hash: `0x${label}`, wait: async () => ({ status: 1 }) }; };
  const fulfilled = new Set(['1']);
  const status = { 1: 1, 2: 1, 3: 3 };
  const settler = createLongFormEscrowSettler({ log: { info() {}, warn() {} },
    djuke: { getRequest: async id => ({ fulfilled: fulfilled.has(String(id)) }) },
    checkout: { heldRequests: async () => [1n, 2n], escrows: async id => ({ status: BigInt(status[id]) }),
      releaseSurcharge: tx('release'), refundSurcharge: tx('refund') } });
  assert.deepEqual(await settler.sweep(), ['1']);
  assert.equal(await settler.refundUndeliverable('1'), null, 'a played slot is never refunded');
  assert.equal(await settler.refundUndeliverable('3'), null, 'an already refunded slot is skipped');
  assert.equal(await settler.refundUndeliverable('2'), '0xrefund');
  assert.deepEqual(sent, [['release', '1'], ['refund', '2']]);
});
