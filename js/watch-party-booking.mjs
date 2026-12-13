// Public paid watch parties: rules shared by the DMTv scheduler and the worker that signs and settles bookings.
import { WATCH_PARTY_TYPE, watchPartyEndUtc, watchPartyVideoFields, watchPartyVideoKey, validWatchPartyRate } from './watch-party-plan.mjs';

export { watchPartyVideoKey, validWatchPartyRate };

export const WATCH_PARTY_UNIT_SECONDS = 300;
export const WATCH_PARTY_UNIT_PRICE_UNITS = 1_000_000;
export const WATCH_PARTY_BILLING_SECONDS = 10;
export const WATCH_PARTY_MIN_BILLABLE_SECONDS = 180;
export const WATCH_PARTY_LEGACY_ESCROW = '0x0b8d553157cce9ccc596f9433d72eb09c23f092a';
export const WATCH_PARTY_BOOKING_MAX_SECONDS = 2 * 60 * 60;
// Videos this long must be booked well ahead, so a takeover never surprises the radio's regular listeners.
export const WATCH_PARTY_LONG_VIDEO_SECONDS = 30 * 60;
export const WATCH_PARTY_LONG_LEAD_MS = 12 * 60 * 60_000;
// Short videos can take the next free slot; this leaves time for the wallet prompts to confirm.
export const WATCH_PARTY_SHORT_LEAD_MS = 3 * 60_000;
export const WATCH_PARTY_HORIZON_MS = 14 * 24 * 60 * 60_000;
export const WATCH_PARTY_HOLD_MS = 10 * 60_000;
export const WATCH_PARTY_BOOKING_EVENT_PREFIX = 'watch-party-booking:';

const escrowCommonAbi = [
  'function paused() view returns(bool)',
  'function worker() view returns(address)',
  'function paymentToken() view returns(address)',
  'function priceFor(uint256) view returns(uint256)',
  'function pricingVersion() view returns(uint256)',
  'function heldBookings() view returns(bytes32[])',
  'function settle(bytes32,uint32)',
  'function refund(bytes32)',
  'event WatchPartyBooked(bytes32 indexed bookingId,address indexed payer,bytes32 indexed videoHash,uint64 startAt,uint32 videoSeconds,uint256 amount)',
  'event WatchPartySettled(bytes32 indexed bookingId,uint32 playedSeconds,uint256 playback,uint256 topTen,uint256 refunded)',
  'event WatchPartyRefunded(bytes32 indexed bookingId,address indexed payer,address indexed by,uint256 amount)',
];
const bookingFields = 'address payer,uint64 startAt,uint32 videoSeconds,uint96 amount,bytes32 videoHash,uint8 status';
export const WATCH_PARTY_ESCROW_ABI = [...escrowCommonAbi,
  `function bookings(bytes32) view returns(${bookingFields})`,
  'function book(bytes32,bytes32,uint64,uint32,uint256,bytes)',
];
export const WATCH_PARTY_V2_ESCROW_ABI = [...escrowCommonAbi,
  `function bookings(bytes32) view returns(${bookingFields},uint32 unitPrice)`,
  'function book(bytes32,bytes32,uint64,uint32,uint32,uint256,bytes)',
  'function owner() view returns(address)',
  'function unitPrice() view returns(uint32)',
  'function setUnitPrice(uint32)',
];
export const watchPartyEscrowAbi = version => version === 2 ? WATCH_PARTY_V2_ESCROW_ABI : WATCH_PARTY_ESCROW_ABI;
const bookingTypeFields = [
  { name: 'payer', type: 'address' }, { name: 'bookingId', type: 'bytes32' }, { name: 'videoHash', type: 'bytes32' },
  { name: 'startAt', type: 'uint64' }, { name: 'videoSeconds', type: 'uint32' },
];
export const WATCH_PARTY_BOOKING_TYPES = { WatchPartyBooking: [...bookingTypeFields, { name: 'deadline', type: 'uint256' }] };
export const WATCH_PARTY_V2_BOOKING_TYPES = { WatchPartyBooking: [
  ...bookingTypeFields, { name: 'unitPrice', type: 'uint32' }, { name: 'deadline', type: 'uint256' },
] };
export const watchPartyBookingDomain = (verifyingContract, pricingVersion = 1) => ({
  name: 'DecentBuskingWatchParty', version: String(pricingVersion), chainId: 8453, verifyingContract,
});

export function watchPartyBillableSeconds(videoSeconds) {
  return Math.max(WATCH_PARTY_MIN_BILLABLE_SECONDS,
    Math.ceil(videoSeconds / WATCH_PARTY_BILLING_SECONDS) * WATCH_PARTY_BILLING_SECONDS);
}

export function watchPartyPriceUnits(videoSeconds, pricingVersion = 2, unitPrice = WATCH_PARTY_UNIT_PRICE_UNITS) {
  const seconds = Number(videoSeconds);
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > WATCH_PARTY_BOOKING_MAX_SECONDS) return null;
  if (pricingVersion === 1) return Math.ceil(seconds / WATCH_PARTY_UNIT_SECONDS) * WATCH_PARTY_UNIT_PRICE_UNITS;
  if (pricingVersion !== 2 || !validWatchPartyRate(unitPrice)) return null;
  return Math.ceil(watchPartyBillableSeconds(seconds) * unitPrice / WATCH_PARTY_UNIT_SECONDS);
}

export function earliestWatchPartyStart(videoSeconds, now = Date.now()) {
  return now + (Number(videoSeconds) >= WATCH_PARTY_LONG_VIDEO_SECONDS ? WATCH_PARTY_LONG_LEAD_MS : WATCH_PARTY_SHORT_LEAD_MS);
}

/** Returns why a slot cannot be sold, or null. Free-slot conflicts are checked separately against the calendar. */
export function watchPartyBookingRuleError({ startUtc, videoSeconds }, now = Date.now()) {
  if (watchPartyPriceUnits(videoSeconds) === null) return 'Watch parties can be up to 2 hours long.';
  const start = Date.parse(startUtc);
  if (!Number.isFinite(start)) return 'Pick a start time.';
  if (start < earliestWatchPartyStart(videoSeconds, now)) {
    return Number(videoSeconds) >= WATCH_PARTY_LONG_VIDEO_SECONDS
      ? 'Videos of 30 minutes or more must be booked at least 12 hours ahead.'
      : 'Pick a start at least 3 minutes from now.';
  }
  if (start > now + WATCH_PARTY_HORIZON_MS) return 'Watch parties can be booked up to 14 days ahead.';
  return null;
}

/** `video` carries `youtubeId`, or `archiveId` plus `archiveFile`; `watchPartyVideoKey` of it is hashed on chain. */
export function watchPartyBookingEvent({ bookingId, videoTitle, videoSeconds, startUtc, ...video }) {
  const fields = watchPartyVideoFields(video);
  const title = String(videoTitle || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!/^0x[0-9a-f]{64}$/i.test(bookingId || '') || !fields || !title) throw new Error('Invalid watch party booking');
  const start = new Date(Date.parse(startUtc)).toISOString();
  return { id: `${WATCH_PARTY_BOOKING_EVENT_PREFIX}${bookingId.slice(2, 18).toLowerCase()}`, type: WATCH_PARTY_TYPE,
    title: `📺 ${title}`.slice(0, 100), startUtc: start, endUtc: watchPartyEndUtc(start, videoSeconds),
    ...fields, videoTitle: title, videoSeconds: Number(videoSeconds), priority: 200, announce: true, announceLeadMinutes: 60 };
}

/** Busy windows for the public scheduler: everything that already holds the air, without private details. */
export function watchPartyBusyWindows(occurrences, now = Date.now()) {
  return (Array.isArray(occurrences) ? occurrences : [])
    .filter(item => item.status !== 'cancelled' && Date.parse(item.endUtc) > now && item.type !== 'normal_rotation')
    .map(item => ({ startUtc: item.startUtc, endUtc: item.endUtc, label: String(item.title || item.label || 'Radio show').slice(0, 100),
      type: item.type === WATCH_PARTY_TYPE ? WATCH_PARTY_TYPE : 'show' }))
    .sort((a, b) => Date.parse(a.startUtc) - Date.parse(b.startUtc));
}

export const WATCH_PARTY_SLOT_STEP_MS = 15 * 60_000;
// Margin over the 3-minute rule for the quote round trip and clock drift.
const NEXT_MARGIN_MS = 30_000;
// Starting a little before the song ends lets the worker hand over the moment it does.
const NEXT_BEFORE_SONG_END_MS = 20_000;

/** "Next": right after the song on air when there is time to pay for it, otherwise as soon as the rules and calendar allow. */
export function watchPartyNextStart({ videoSeconds, songEndsAt = null, busy = [], now = Date.now() } = {}) {
  if (watchPartyPriceUnits(videoSeconds) === null || Number(videoSeconds) >= WATCH_PARTY_LONG_VIDEO_SECONDS) return null;
  const soonest = now + WATCH_PARTY_SHORT_LEAD_MS + NEXT_MARGIN_MS;
  const ends = Number(songEndsAt);
  let target = Math.ceil(Math.max(soonest, Number.isFinite(ends) ? ends - NEXT_BEFORE_SONG_END_MS : 0) / 1000) * 1000;
  // Something already on the calendar: the next start is the moment it ends.
  for (;;) {
    if (target > now + WATCH_PARTY_HORIZON_MS) return null;
    const end = Date.parse(watchPartyEndUtc(new Date(target).toISOString(), videoSeconds));
    const clash = busy.filter(item => Date.parse(item.startUtc) < end && Date.parse(item.endUtc) > target)
      .sort((a, b) => Date.parse(b.endUtc) - Date.parse(a.endUtc))[0];
    if (!clash) break;
    target = Math.ceil(Date.parse(clash.endUtc) / 1000) * 1000;
  }
  return { startUtc: new Date(target).toISOString(), afterThisSong: Number.isFinite(ends) && target < ends };
}
const QUICK_ROUND_MS = 5 * 60_000;
// Room to connect a wallet and pay before the soonest start passes its lead time.
const QUICK_PAY_BUFFER_MS = 2 * 60_000;

/**
 * Soonest starts, back to back and one video long each, for the first few hours after the lead time.
 * Shows already on the calendar are skipped; each pill's own slack only matters once one of them is booked.
 */
export function watchPartyQuickStarts({ videoSeconds, busy = [], now = Date.now(), hours = 3 } = {}) {
  if (watchPartyPriceUnits(videoSeconds) === null) return [];
  const length = Math.ceil(Number(videoSeconds) / 60) * 60_000;
  const windows = busy.map(item => [Date.parse(item.startUtc), Date.parse(item.endUtc)]);
  const first = Math.ceil((earliestWatchPartyStart(videoSeconds, now) + QUICK_PAY_BUFFER_MS) / QUICK_ROUND_MS) * QUICK_ROUND_MS;
  const stop = Math.min(first + hours * 3600_000, now + WATCH_PARTY_HORIZON_MS);
  const starts = [];
  for (let at = first; at <= stop;) {
    const end = Date.parse(watchPartyEndUtc(new Date(at).toISOString(), videoSeconds));
    const clash = windows.filter(([start, until]) => start < end && until > at).sort((a, b) => b[1] - a[1])[0];
    if (clash) { at = Math.ceil(clash[1] / 60_000) * 60_000; continue; }
    starts.push({ startUtc: new Date(at).toISOString(), endUtc: new Date(at + Number(videoSeconds) * 1000).toISOString() });
    at += length;
  }
  return starts;
}

/** Start times for one local day, each marked free or with the reason it is not (listener's own time zone). */
export function watchPartySlotStarts(dayStart, { videoSeconds, busy = [], now = Date.now() } = {}) {
  const day = new Date(dayStart);
  day.setHours(0, 0, 0, 0);
  const next = new Date(day);
  next.setDate(next.getDate() + 1);
  const windows = busy.map(item => [Date.parse(item.startUtc), Date.parse(item.endUtc), item.label]);
  const slots = [];
  for (let at = day.getTime(); at < next.getTime(); at += WATCH_PARTY_SLOT_STEP_MS) {
    const startUtc = new Date(at).toISOString();
    const end = Date.parse(watchPartyEndUtc(startUtc, videoSeconds || WATCH_PARTY_UNIT_SECONDS));
    const clash = windows.find(([start, stop]) => start < end && stop > at);
    const rule = videoSeconds ? watchPartyBookingRuleError({ startUtc, videoSeconds }, now) : null;
    slots.push({ startUtc, free: !clash && !rule && at > now, taken: Boolean(clash), reason: clash ? clash[2] : rule || (at <= now ? 'Past' : null) });
  }
  return slots;
}
