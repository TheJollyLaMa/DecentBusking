import { randomBytes } from 'node:crypto';
import { Contract, Interface, getAddress, id as hashText, isAddress } from 'ethers';
import {
  WATCH_PARTY_ESCROW_ABI, WATCH_PARTY_BOOKING_TYPES, WATCH_PARTY_HOLD_MS, WATCH_PARTY_BOOKING_EVENT_PREFIX,
  watchPartyBookingDomain, watchPartyBookingEvent, watchPartyBookingRuleError, watchPartyBusyWindows,
  watchPartyPriceUnits, watchPartyVideoKey, watchPartyBillableSeconds, watchPartyEscrowAbi,
  validWatchPartyRate, WATCH_PARTY_V2_BOOKING_TYPES, WATCH_PARTY_UNIT_PRICE_UNITS,
} from '../js/watch-party-booking.mjs';
import { watchPartyVideoFields } from '../js/watch-party-plan.mjs';
import { defaultRadioSchedule, upsertLivePerformanceEvent, validateRadioProgrammingConflicts } from '../js/radio-schedule.mjs';
import { radioCalendarOccurrences } from '../js/radio-calendar.mjs';

const escrowInterface = new Interface(WATCH_PARTY_ESCROW_ABI);
const HELD = 1n;
const SETTLE_GRACE_MS = 10 * 60_000;
const clone = value => JSON.parse(JSON.stringify(value));
const lower = value => String(value || '').toLowerCase();
const cleanTitle = value => String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
const badRequest = message => Object.assign(new Error(message), { statusCode: 400 });

/**
 * Public, paid YouTube watch parties. A listener asks for a signed quote, pays the escrow, then reports the
 * transaction; the worker verifies it on-chain and adds the party to the calendar. After the party, the seconds
 * that aired are charged at the escrow's versioned billing rules (half Playback, half Top10); the rest is refunded.
 */
export function createWatchPartyBookings({ escrowAddress, provider, signer, restore = async () => null, save,
  getSchedule, saveSchedule, confirmations = 2, now = Date.now, log = console, escrow, pricingVersion = 1 }) {
  if (!isAddress(escrowAddress || '')) throw new Error('Invalid watch party escrow address');
  if (![1, 2].includes(pricingVersion)) throw new Error('Unsupported watch party pricing version');
  const reader = escrow || new Contract(escrowAddress, watchPartyEscrowAbi(pricingVersion), provider);
  const writer = signer ? (escrow || reader.connect(signer)) : null;
  let state = { schemaVersion: 1, revision: 0, bookings: [] };
  let initialized;
  let queue = Promise.resolve();
  const run = fn => { const result = queue.then(fn); queue = result.catch(() => {}); return result; };
  const initialize = () => initialized ||= restore().then(value => { if (value?.schemaVersion === 1) state = value; })
    .catch(error => { initialized = null; throw error; });
  async function commit(next) {
    if (!save) throw new Error('Durable watch party storage unavailable');
    next.revision = state.revision + 1;
    const checkpoint = await save(next);
    if (!/^ipfs:\/\//.test(checkpoint || '')) throw new Error('Watch party checkpoint did not confirm');
    state = next;
  }
  const find = bookingId => state.bookings.find(item => item.bookingId === lower(bookingId));

  async function readySchedule() {
    const schedule = await getSchedule();
    if (schedule.ready === false) throw Object.assign(new Error('The radio calendar is restoring; try again in a minute.'), { statusCode: 503 });
    return schedule;
  }
  function withEvent(schedule, event, at) {
    const events = upsertLivePerformanceEvent(schedule.events || [], event, { now: at });
    validateRadioProgrammingConflicts(events, schedule.weeklySchedule || {}, { now: at });
    return events;
  }
  function slotError(schedule, event, at) {
    try { withEvent(schedule, event, at); return null; } catch (error) {
      return /overlap/i.test(error.message) ? 'That time overlaps another show. Pick a free slot.' : error.message;
    }
  }

  async function currentRate() {
    if (pricingVersion === 1) return WATCH_PARTY_UNIT_PRICE_UNITS;
    const [version, rate] = await Promise.all([reader.pricingVersion(), reader.unitPrice()]);
    if (Number(version) !== pricingVersion || !validWatchPartyRate(Number(rate))) {
      throw Object.assign(new Error('Watch party pricing configuration does not match the payment contract.'), { statusCode: 503 });
    }
    return Number(rate);
  }

  async function publicState() {
    await initialize();
    const schedule = await getSchedule();
    const at = now();
    const occurrences = schedule.ready === false ? [] : radioCalendarOccurrences({ events: schedule.events || [],
      schedule: defaultRadioSchedule(schedule.weeklySchedule || {}) }, { now: at, days: 15, pastDays: 0 });
    const [unitPrice, paused] = await Promise.all([currentRate(), reader.paused()]);
    return { enabled: Boolean(writer) && !paused, escrowAddress, pricingVersion, unitPrice, ready: schedule.ready !== false, serverTime: at,
      busy: watchPartyBusyWindows(occurrences, at),
      bookings: state.bookings.filter(item => Date.parse(item.endUtc) > at - 24 * 60 * 60_000).map(item => ({
        eventId: item.eventId, startUtc: item.startUtc, endUtc: item.endUtc, videoTitle: item.videoTitle,
        videoSeconds: item.videoSeconds, status: item.status, payer: item.payer, bookingId: item.bookingId,
        ...(item.playedSeconds !== undefined ? { playedSeconds: item.playedSeconds } : {}),
        ...(item.settlementTx ? { settlementTx: item.settlementTx } : {}) })) };
  }

  async function quote({ payer, youtubeId, archiveId, archiveFile, videoTitle, videoSeconds, startUtc }) {
    if (!writer) throw Object.assign(new Error('Watch party booking is not open yet.'), { statusCode: 503 });
    if (!isAddress(payer || '') || /^0x0{40}$/i.test(payer)) throw badRequest('Connect a wallet first.');
    const video = watchPartyVideoFields({ youtubeId, archiveId, archiveFile });
    const title = cleanTitle(videoTitle);
    const seconds = Number(videoSeconds);
    if (!video) throw badRequest('Drop a YouTube or Internet Archive link.');
    if (!title) throw badRequest('The video needs a title.');
    const at = now();
    const ruleError = watchPartyBookingRuleError({ startUtc, videoSeconds: seconds }, at);
    if (ruleError) throw badRequest(ruleError);
    if (await reader.paused()) throw Object.assign(new Error('Watch party booking is paused.'), { statusCode: 503 });
    const unitPrice = await currentRate();
    const amountUnits = watchPartyPriceUnits(seconds, pricingVersion, unitPrice);
    if (BigInt(await reader.priceFor(seconds)) !== BigInt(amountUnits)) {
      throw Object.assign(new Error('Watch party pricing changed or does not match the payment contract. Refresh and try again.'), { statusCode: 503 });
    }
    const bookingId = `0x${randomBytes(32).toString('hex')}`;
    const event = watchPartyBookingEvent({ bookingId, ...video, videoTitle: title, videoSeconds: seconds, startUtc });
    const conflict = slotError(await readySchedule(), event, at);
    if (conflict) throw badRequest(conflict);
    const authorization = { payer: getAddress(payer), bookingId, videoHash: hashText(watchPartyVideoKey(video)),
      startAt: Math.floor(Date.parse(event.startUtc) / 1000), videoSeconds: seconds,
      ...(pricingVersion === 2 ? { unitPrice } : {}),
      // The payment must land before the slot starts, so the calendar can still accept it.
      deadline: Math.floor(Math.min(at + WATCH_PARTY_HOLD_MS, Date.parse(event.startUtc) - 60_000) / 1000) };
    const signature = await signer.signTypedData(watchPartyBookingDomain(escrowAddress, pricingVersion),
      pricingVersion === 2 ? WATCH_PARTY_V2_BOOKING_TYPES : WATCH_PARTY_BOOKING_TYPES, authorization);
    return { ...authorization, signature, escrowAddress, pricingVersion,
      billableSeconds: pricingVersion === 2 ? watchPartyBillableSeconds(seconds) : Math.ceil(seconds / 300) * 300,
      amountUnits: String(amountUnits),
      ...video, videoTitle: title, startUtc: event.startUtc, endUtc: event.endUtc };
  }

  async function onchainBooking(bookingId) {
    const booking = await reader.bookings(bookingId);
    return { payer: booking.payer, startAt: Number(booking.startAt), videoSeconds: Number(booking.videoSeconds),
      amount: booking.amount, videoHash: booking.videoHash, status: BigInt(booking.status),
      unitPrice: pricingVersion === 2 ? Number(booking.unitPrice) : WATCH_PARTY_UNIT_PRICE_UNITS };
  }

  /** Called by the listener after paying. Idempotent; a slot lost to someone faster is refunded at once. */
  function confirm({ txHash, youtubeId, archiveId, archiveFile, videoTitle }) {
    if (!/^0x[0-9a-fA-F]{64}$/.test(txHash || '')) throw badRequest('Invalid transaction');
    return run(async () => {
      await initialize();
      const receipt = await provider.waitForTransaction(txHash, confirmations, 90_000);
      if (!receipt) throw Object.assign(new Error('Payment is still confirming; try again shortly.'), { statusCode: 409 });
      if (receipt.status !== 1) throw badRequest('That payment did not go through.');
      const booked = receipt.logs.filter(entry => lower(entry.address) === lower(escrowAddress))
        .map(entry => { try { return escrowInterface.parseLog(entry); } catch { return null; } })
        .find(entry => entry?.name === 'WatchPartyBooked');
      if (!booked) throw badRequest('That transaction is not a watch party booking.');
      const bookingId = lower(booked.args.bookingId);
      const known = find(bookingId);
      if (known) return clone(known);
      const video = watchPartyVideoFields({ youtubeId, archiveId, archiveFile });
      if (!video || hashText(watchPartyVideoKey(video)) !== booked.args.videoHash) throw badRequest('The video does not match the payment.');
      const onchain = await onchainBooking(bookingId);
      if (onchain.status !== HELD) throw badRequest('This booking is no longer held.');
      const expected = watchPartyPriceUnits(onchain.videoSeconds, pricingVersion, onchain.unitPrice);
      if (expected === null || onchain.amount !== BigInt(expected) || onchain.amount !== booked.args.amount) {
        throw badRequest('The booking price does not match this escrow version.');
      }
      const startUtc = new Date(onchain.startAt * 1000).toISOString();
      const event = watchPartyBookingEvent({ bookingId, ...video, videoTitle: cleanTitle(videoTitle) || 'Watch party',
        videoSeconds: onchain.videoSeconds, startUtc });
      const record = { bookingId, eventId: event.id, payer: lower(onchain.payer), ...video, videoTitle: event.videoTitle,
        videoSeconds: onchain.videoSeconds, startUtc, endUtc: event.endUtc, amountUnits: onchain.amount.toString(),
        escrowAddress, pricingVersion, ...(pricingVersion === 2 ? { unitPrice: onchain.unitPrice } : {}),
        billableSeconds: pricingVersion === 2 ? watchPartyBillableSeconds(onchain.videoSeconds) : Math.ceil(onchain.videoSeconds / 300) * 300,
        bookingTx: txHash, status: 'booked', createdAt: new Date(now()).toISOString() };
      Object.assign(event, { watchPartyPayment: { bookingId, payer: record.payer, escrowAddress,
        pricingVersion, ...(pricingVersion === 2 ? { unitPrice: record.unitPrice } : {}),
        billableSeconds: record.billableSeconds, amountUnits: record.amountUnits, bookingTx: txHash } });
      const schedule = await readySchedule();
      let events;
      try { events = withEvent(schedule, event, now()); } catch (error) {
        record.status = 'refund-pending';
        record.error = /overlap/i.test(error.message) ? 'Someone else booked that slot first.' : error.message;
      }
      const next = clone(state);
      next.bookings.push(record);
      await commit(next);
      if (events) await saveSchedule({ events, weeklySchedule: schedule.weeklySchedule || {} });
      else await settle(bookingId, 0);
      return clone(find(bookingId));
    });
  }

  /** The radio reports how much of a party's video aired (0 if it never started). */
  function reportPlayed({ eventId, playedSeconds }) {
    if (!String(eventId || '').startsWith(WATCH_PARTY_BOOKING_EVENT_PREFIX)) return Promise.resolve(null);
    return run(async () => {
      await initialize();
      const booking = state.bookings.find(item => item.eventId === eventId);
      if (!booking || booking.status !== 'booked') return null;
      const next = clone(state);
      Object.assign(next.bookings.find(item => item.eventId === eventId), {
        status: 'settle-pending', playedSeconds: Math.max(0, Math.min(booking.videoSeconds, Math.round(Number(playedSeconds) || 0))) });
      await commit(next);
      await settle(booking.bookingId);
      return clone(find(booking.bookingId));
    });
  }

  // Runs inside the queue. The contract refunds whatever did not air; a 0 settlement is a full refund.
  async function settle(bookingId, playedSeconds) {
    const booking = find(bookingId);
    const played = playedSeconds ?? booking.playedSeconds ?? 0;
    try {
      const onchain = await onchainBooking(bookingId);
      let hash = null;
      if (onchain.status === HELD) {
        const tx = await writer.settle(bookingId, played);
        hash = tx.hash;
        const receipt = await tx.wait(confirmations);
        if (receipt?.status !== 1) throw new Error('Settlement did not confirm');
      }
      const next = clone(state);
      Object.assign(next.bookings.find(item => item.bookingId === bookingId), {
        status: played > 0 ? 'settled' : 'refunded', playedSeconds: played,
        ...(hash ? { settlementTx: hash } : {}), settledAt: new Date(now()).toISOString() });
      await commit(next);
    } catch (error) {
      log.warn?.('[watch-party-bookings] Settlement deferred:', error.shortMessage || error.message);
    }
  }

  /** Periodic repair: settle parties whose window closed without a report, refund cancelled or orphaned payments. */
  function reconcile() {
    if (!writer) return Promise.resolve();
    return run(async () => {
      await initialize();
      const at = now();
      const schedule = await getSchedule();
      if (schedule.ready === false) return;
      for (const booking of state.bookings) {
        if (['settle-pending', 'refund-pending'].includes(booking.status)) { await settle(booking.bookingId); continue; }
        if (booking.status !== 'booked') continue;
        const event = (schedule.events || []).find(item => item.id === booking.eventId);
        const cancelledBeforeStart = (!event || event.status === 'cancelled') && at < Date.parse(booking.startUtc);
        if (cancelledBeforeStart || at > Date.parse(booking.endUtc) + SETTLE_GRACE_MS) await settle(booking.bookingId, 0);
      }
      // Paid but never reported (tab closed before confirming): the video is unknown, so refund once the slot passed.
      for (const bookingId of await reader.heldBookings()) {
        if (find(bookingId)) continue;
        const onchain = await onchainBooking(bookingId);
        if (onchain.status !== HELD || at < (onchain.startAt + 10 * 60) * 1000) continue;
        const next = clone(state);
        next.bookings.push({ bookingId: lower(bookingId), eventId: null, payer: lower(onchain.payer), youtubeId: null,
          videoTitle: 'Unconfirmed booking', videoSeconds: onchain.videoSeconds, startUtc: new Date(onchain.startAt * 1000).toISOString(),
          endUtc: new Date(onchain.startAt * 1000).toISOString(), amountUnits: onchain.amount.toString(), status: 'refund-pending' });
        await commit(next);
        await settle(lower(bookingId), 0);
      }
    }).catch(error => log.warn?.('[watch-party-bookings] Reconcile deferred:', error.message));
  }

  return { publicState, quote, confirm, reportPlayed, reconcile };
}
