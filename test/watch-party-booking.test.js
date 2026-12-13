const test = require('node:test');
const assert = require('node:assert/strict');

const NOW = Date.parse('2026-12-14T15:00:00Z');
const ESCROW = '0x1000000000000000000000000000000000000001';
const PAYER = '0x2000000000000000000000000000000000000002';
const VIDEO = '7SYeW3I9psY';

test('watch party price and booking rules', async () => {
  const { watchPartyPriceUnits, watchPartyBookingRuleError } = await import('../js/watch-party-booking.mjs');
  assert.equal(watchPartyPriceUnits(300), 1_000_000);
  assert.equal(watchPartyPriceUnits(1), 600_000);
  assert.equal(watchPartyPriceUnits(180), 600_000);
  assert.equal(watchPartyPriceUnits(181), 633_334);
  assert.equal(watchPartyPriceUnits(301), 1_033_334, 'round the total up once to a USDC micro-unit');
  assert.equal(watchPartyPriceUnits(310), 1_033_334);
  assert.equal(watchPartyPriceUnits(311), 1_066_667);
  assert.equal(watchPartyPriceUnits(301, 1), 2_000_000, 'existing escrow bookings retain legacy pricing');
  assert.equal(watchPartyPriceUnits(7201), null);
  const at = offset => new Date(NOW + offset).toISOString();
  assert.equal(watchPartyBookingRuleError({ startUtc: at(10 * 60_000), videoSeconds: 600 }, NOW), null);
  assert.match(watchPartyBookingRuleError({ startUtc: at(60 * 60_000), videoSeconds: 1800 }, NOW), /12 hours/);
  assert.equal(watchPartyBookingRuleError({ startUtc: at(13 * 3600_000), videoSeconds: 1800 }, NOW), null);
  assert.match(watchPartyBookingRuleError({ startUtc: at(15 * 86400_000), videoSeconds: 600 }, NOW), /14 days/);
});

async function harness({ events = [], pricingVersion = 1, contractVersion = pricingVersion, unitPrice = 1_000_000 } = {}) {
  const { ethers } = require('../discord-bot/node_modules/ethers');
  const { WATCH_PARTY_ESCROW_ABI, watchPartyVideoKey, watchPartyPriceUnits } = await import('../js/watch-party-booking.mjs');
  const { createWatchPartyBookings } = await import('../discord-bot/watch-party-bookings.js');
  const iface = new ethers.Interface(WATCH_PARTY_ESCROW_ABI);
  const signer = ethers.Wallet.createRandom();
  const onchain = new Map();
  const settled = [];
  const escrow = {
    paused: async () => false,
    priceFor: async seconds => BigInt(watchPartyPriceUnits(seconds, contractVersion, unitPrice)),
    unitPrice: async () => BigInt(unitPrice),
    pricingVersion: async () => BigInt(contractVersion),
    heldBookings: async () => [...onchain].filter(([, b]) => b.status === 1n).map(([id]) => id),
    bookings: async id => onchain.get(id.toLowerCase()) || { payer: ethers.ZeroAddress, startAt: 0n, videoSeconds: 0n,
      amount: 0n, videoHash: ethers.ZeroHash, status: 0n },
    settle: async (id, played) => { settled.push([id, played]); onchain.get(id).status = played > 0 ? 2n : 3n;
      return { hash: `0x${'ab'.repeat(32)}`, wait: async () => ({ status: 1 }) }; },
  };
  const receipts = new Map();
  const pay = (quote, txHash) => {
    const videoHash = ethers.id(watchPartyVideoKey(quote.youtubeId));
    onchain.set(quote.bookingId, { payer: quote.payer, startAt: BigInt(quote.startAt), videoSeconds: BigInt(quote.videoSeconds),
      amount: BigInt(quote.amountUnits), videoHash, status: 1n, unitPrice: quote.unitPrice });
    const log = iface.encodeEventLog('WatchPartyBooked', [quote.bookingId, quote.payer, videoHash, quote.startAt,
      quote.videoSeconds, quote.amountUnits]);
    receipts.set(txHash, { status: 1, logs: [{ address: ESCROW, ...log }] });
  };
  const schedule = { events: [...events], weeklySchedule: {}, ready: true };
  let stored = null;
  let clock = NOW;
  const service = createWatchPartyBookings({ escrowAddress: ESCROW, signer, escrow, pricingVersion, confirmations: 1, now: () => clock,
    provider: { waitForTransaction: async hash => receipts.get(hash) },
    restore: async () => stored, save: async value => { stored = JSON.parse(JSON.stringify(value)); return 'ipfs://state'; },
    getSchedule: () => schedule, saveSchedule: async ({ events: next }) => { schedule.events = next; },
    log: { warn() {} } });
  return { service, signer, schedule, settled, pay, onchain, setClock: value => { clock = value; },
    setUnitPrice: value => { unitPrice = value; } };
}

test('paid watch party is signed, booked onto the calendar and settled for the seconds that aired', async () => {
  const { ethers } = require('../discord-bot/node_modules/ethers');
  const { WATCH_PARTY_BOOKING_TYPES, watchPartyBookingDomain } = await import('../js/watch-party-booking.mjs');
  const h = await harness();
  const startUtc = new Date(NOW + 20 * 60_000).toISOString();
  const quote = await h.service.quote({ payer: PAYER, youtubeId: `https://youtu.be/${VIDEO}`, videoTitle: 'Live in Stockholm',
    videoSeconds: 600, startUtc });
  assert.equal(quote.amountUnits, '2000000');
  const { signature, escrowAddress, amountUnits, youtubeId, videoTitle, startUtc: s, endUtc, ...message } = quote;
  assert.equal(ethers.verifyTypedData(watchPartyBookingDomain(ESCROW), WATCH_PARTY_BOOKING_TYPES, message, signature), h.signer.address);

  h.pay(quote, `0x${'11'.repeat(32)}`);
  const booking = await h.service.confirm({ txHash: `0x${'11'.repeat(32)}`, youtubeId: VIDEO, videoTitle: 'Live in Stockholm' });
  assert.equal(booking.status, 'booked');
  const event = h.schedule.events.find(item => item.id === booking.eventId);
  assert.equal(event.youtubeId, VIDEO);
  assert.equal(event.videoSeconds, 600);
  assert.equal((await h.service.confirm({ txHash: `0x${'11'.repeat(32)}`, youtubeId: VIDEO })).bookingId, booking.bookingId,
    'confirming twice is harmless');

  h.setClock(NOW + 30 * 60_000);
  const result = await h.service.reportPlayed({ eventId: event.id, playedSeconds: 450 });
  assert.equal(result.status, 'settled');
  assert.deepEqual(h.settled, [[quote.bookingId, 450]]);
});

test('v2 quote, payment and immutable calendar metadata agree without extending the actual video', async () => {
  const { ethers } = require('../discord-bot/node_modules/ethers');
  const { WATCH_PARTY_V2_BOOKING_TYPES, watchPartyBookingDomain } = await import('../js/watch-party-booking.mjs');
  for (const [seconds, billableSeconds, amountUnits] of [[90, 180, '600000'], [301, 310, '1033334']]) {
    const h = await harness({ pricingVersion: 2 });
    const quote = await h.service.quote({ payer: PAYER, youtubeId: VIDEO, videoTitle: 'Precise price',
      videoSeconds: seconds, startUtc: new Date(NOW + 20 * 60_000).toISOString() });
    assert.equal(quote.amountUnits, amountUnits);
    assert.equal(quote.billableSeconds, billableSeconds);
    assert.equal(quote.pricingVersion, 2);
    assert.equal(ethers.verifyTypedData(watchPartyBookingDomain(ESCROW, 2), WATCH_PARTY_V2_BOOKING_TYPES, quote,
      quote.signature), h.signer.address);
    h.pay(quote, `0x${'55'.repeat(32)}`);
    h.setUnitPrice(1_500_000);
    const record = await h.service.confirm({ txHash: `0x${'55'.repeat(32)}`, youtubeId: VIDEO });
    const event = h.schedule.events.find(item => item.id === record.eventId);
    assert.equal(event.videoSeconds, seconds);
    assert.equal(event.watchPartyPayment.amountUnits, amountUnits);
    assert.equal(event.watchPartyPayment.billableSeconds, billableSeconds);
    assert.equal(event.watchPartyPayment.unitPrice, 1_000_000, 'saved terms use the paid rate');
    assert.equal((await h.service.publicState()).unitPrice, 1_500_000, 'new quotes use the active rate');
    assert.equal(record.escrowAddress, ESCROW);
  }
  const mismatched = await harness({ pricingVersion: 2, contractVersion: 1 });
  await assert.rejects(mismatched.service.quote({ payer: PAYER, youtubeId: VIDEO, videoTitle: 'Mismatch',
    videoSeconds: 301, startUtc: new Date(NOW + 20 * 60_000).toISOString() }), /does not match/);
});

test('watch party preview preserves fractional USDC instead of rounding to whole dollars', async () => {
  const { watchPartyDollars } = await import('../js/watch-party-scheduler.mjs');
  assert.equal(watchPartyDollars(600000), '$0.6');
  assert.equal(watchPartyDollars(1000000), '$1');
  assert.equal(watchPartyDollars(1033334), '$1.033334');
});

test('a slot taken by a faster payer is refunded; a party removed before it starts is refunded', async () => {
  const h = await harness();
  const startUtc = new Date(NOW + 20 * 60_000).toISOString();
  const ask = () => h.service.quote({ payer: PAYER, youtubeId: VIDEO, videoTitle: 'Same slot', videoSeconds: 600, startUtc });
  const first = await ask();
  const second = await ask();
  h.pay(first, `0x${'21'.repeat(32)}`);
  h.pay(second, `0x${'22'.repeat(32)}`);
  assert.equal((await h.service.confirm({ txHash: `0x${'21'.repeat(32)}`, youtubeId: VIDEO })).status, 'booked');
  const lost = await h.service.confirm({ txHash: `0x${'22'.repeat(32)}`, youtubeId: VIDEO });
  assert.equal(lost.status, 'refunded');
  assert.match(lost.error, /booked that slot first/);
  await assert.rejects(ask(), /overlaps another show/);

  h.schedule.events = [];
  await h.service.reconcile();
  assert.deepEqual(h.settled.map(([, played]) => played), [0, 0]);
  assert.equal(h.onchain.get(first.bookingId).status, 3n);
});

test('scheduler marks slots whose party would run into a show as taken', async () => {
  const { watchPartySlotStarts } = await import('../js/watch-party-booking.mjs');
  const day = new Date(NOW + 86400_000);
  day.setHours(0, 0, 0, 0);
  const at = hours => new Date(day.getTime() + hours * 3600_000).toISOString();
  const slots = watchPartySlotStarts(day, { videoSeconds: 1200, now: NOW, busy: [{ startUtc: at(14), endUtc: at(16), label: 'Hype' }] });
  const slot = hours => slots.find(item => item.startUtc === at(hours));
  assert.equal(slot(13).free, true, '20 min + 15 min slack ends 13:35');
  assert.equal(slot(13.5).taken, true, 'would end 14:05, inside the show');
  assert.equal(slot(16).free, true);
  assert.equal(slot(13.5).reason, 'Hype');
});

test('soonest picks are one video long, back to back, and skip shows', async () => {
  const { watchPartyQuickStarts } = await import('../js/watch-party-booking.mjs');
  const now = Date.parse('2026-12-17T14:00:30Z');
  const at = minutes => new Date(Date.parse('2026-12-17T14:00:00Z') + minutes * 60_000).toISOString();
  const picks = watchPartyQuickStarts({ videoSeconds: 200, now, busy: [{ startUtc: at(40), endUtc: at(70), label: 'Hype' }] });
  assert.equal(picks[0].startUtc, at(10), '3 min lead + 2 min to pay, rounded to 5 min');
  assert.equal(picks[1].startUtc, at(14), 'a 3:20 video gets a pill every 4 minutes');
  assert.ok(picks.every(pick => Date.parse(pick.startUtc) >= Date.parse(at(70)) || Date.parse(pick.startUtc) + 200_000 + 15 * 60_000 <= Date.parse(at(40))),
    'no pick (plus its 15 min slack) runs into the show');
  assert.ok(picks.some(pick => pick.startUtc === at(70)), 'picks resume right after the show');
  const long = watchPartyQuickStarts({ videoSeconds: 40 * 60, now });
  assert.equal(long[0].startUtc, '2026-12-18T02:05:00.000Z', 'videos of 30 min+ start after 12 hours notice');
  assert.deepEqual(watchPartyQuickStarts({ videoSeconds: 3 * 3600, now }), []);
});

test('"Next" starts just before the song on air ends when there is time to pay', async () => {
  const { watchPartyNextStart } = await import('../js/watch-party-booking.mjs');
  const now = Date.parse('2026-12-17T14:00:00Z');
  const next = watchPartyNextStart({ videoSeconds: 240, songEndsAt: now + 5 * 60_000, now });
  assert.deepEqual(next, { startUtc: new Date(now + 5 * 60_000 - 20_000).toISOString(), afterThisSong: true });
  const late = watchPartyNextStart({ videoSeconds: 240, songEndsAt: now + 60_000, now });
  assert.deepEqual(late, { startUtc: new Date(now + 210_000).toISOString(), afterThisSong: false }, 'too close to pay: 3 min rule + margin');
  assert.equal(watchPartyNextStart({ videoSeconds: 240, now }).afterThisSong, false);
  assert.deepEqual(watchPartyNextStart({ videoSeconds: 240, songEndsAt: now + 5 * 60_000, now,
    busy: [{ startUtc: new Date(now + 6 * 60_000).toISOString(), endUtc: new Date(now + 3600_000).toISOString() }] }),
  { startUtc: new Date(now + 3600_000).toISOString(), afterThisSong: false }, 'a show in the way moves Next to when it ends');
  assert.equal(watchPartyNextStart({ videoSeconds: 40 * 60, now }), null, 'long videos need 12 hours notice');
});
