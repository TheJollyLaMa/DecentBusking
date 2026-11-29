export const RADIO_TIME_ZONE = 'America/New_York';
export const RADIO_LISTEN_URL = 'https://thejollylama.github.io/DecentBusking/';
export const RADIO_ANNOUNCEMENTS_VERSION = 'event-announcements-v1';
export const ANNOUNCE_LEAD_OPTIONS = Object.freeze([[0, 'At start'], [5, '5 minutes before'], [15, '15 minutes before'],
  [30, '30 minutes before'], [60, '1 hour before'], [180, '3 hours before'], [1440, '1 day before'],
  [4320, '3 days before'], [10080, '1 week before']]);
export const ANNOUNCE_LEAD_MINUTES = Object.freeze(ANNOUNCE_LEAD_OPTIONS.map(([minutes]) => minutes));
export const DEFAULT_ANNOUNCE_LEAD_MINUTES = 5;

// Legacy `announce: true` (or unset) keeps the original five-minute reminder; `announce: false` disables it.
export function announcementLeadMinutes(item = {}) {
  if (item.announce === false) return null;
  return ANNOUNCE_LEAD_MINUTES.includes(item.announceLeadMinutes) ? item.announceLeadMinutes : DEFAULT_ANNOUNCE_LEAD_MINUTES;
}

export function announcementLeadLabel(minutes) {
  if (minutes === null || minutes === undefined) return 'No announcement';
  return ANNOUNCE_LEAD_OPTIONS.find(([value]) => value === minutes)?.[1] || `${minutes} minutes before`;
}

// A reminder may be sent from (start - lead) until start; "at start" gets a short catch-up window instead.
export const ANNOUNCE_AT_START_GRACE_MS = 10 * 60_000;
export function announcementReminderWindow(startUtc, leadMinutes) {
  const start = Date.parse(startUtc);
  const sendAt = start - leadMinutes * 60_000;
  return { sendAt, until: leadMinutes === 0 ? start + ANNOUNCE_AT_START_GRACE_MS : start };
}

function zonedParts(epoch, timeZone = RADIO_TIME_ZONE) {
  return Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(epoch)).filter(part => part.type !== 'literal').map(part => [part.type, Number(part.value)]));
}

export function utcToNewYorkInput(value) {
  return utcToZonedInput(value, RADIO_TIME_ZONE);
}

export function utcToZonedInput(value, timeZone) {
  const parts = zonedParts(Date.parse(value), timeZone);
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}T${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
}

export function newYorkInputToUtc(value) {
  return zonedInputToUtc(value, RADIO_TIME_ZONE);
}

export function zonedInputToUtc(value, timeZone) {
  const label = timeZone === RADIO_TIME_ZONE ? 'New York' : timeZone;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value || '');
  if (!match) throw new Error(`Choose a valid ${label} date and time`);
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const target = Date.UTC(year, month - 1, day, hour, minute);
  const date = new Date(target);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || hour > 23 || minute > 59) {
    throw new Error(`Choose a valid ${label} date and time`);
  }
  let epoch = target;
  for (let attempt = 0; attempt < 5; attempt++) {
    const parts = zonedParts(epoch, timeZone);
    const displayed = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    const next = epoch + target - displayed;
    if (next === epoch) {
      if (parts.year !== year || parts.month !== month || parts.day !== day || parts.hour !== hour || parts.minute !== minute) break;
      return new Date(epoch).toISOString();
    }
    epoch = next;
  }
  throw new Error('That local time does not exist because of a daylight-saving change');
}

export function radioCalendarOccurrences(payload, { now = Date.now(), days = 90, pastDays = 7 } = {}) {
  const events = new Map((payload.events || []).map(event => [event.id, { ...event }]));
  const local = utcToNewYorkInput(new Date(now).toISOString()).slice(0, 10);
  for (let offset = -pastDays; offset <= days; offset++) {
    const date = new Date(`${local}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + offset);
    const key = date.toISOString().slice(0, 10);
    for (const show of payload.schedule || []) {
      if (show.type === 'normal_rotation') continue;
      if (show.startDateLocal && key < show.startDateLocal) continue;
      const finale = show.window === 'final-payroll-hour';
      if ((finale ? 0 : show.weekday) !== date.getUTCDay()) continue;
      const id = `${show.id}:${key}`;
      if (events.has(id)) continue;
      const startMinute = finale ? 1380 : show.startMinuteLocal ?? show.startHourLocal * 60;
      const endMinute = finale ? 1440 : show.endMinuteLocal ?? show.endHourLocal * 60;
      if (!Number.isInteger(startMinute) || !Number.isInteger(endMinute)) throw new Error('Invalid weekly calendar hours');
      const time = minute => `${String(Math.floor(minute / 60) % 24).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
      let startUtc;
      let timeAdjustment;
      try { startUtc = newYorkInputToUtc(`${key}T${time(startMinute)}`); }
      catch (error) {
        if (!error.message.includes('daylight-saving')) throw error;
        startUtc = newYorkInputToUtc(`${key}T${time(startMinute + 60)}`);
        timeAdjustment = 'Moved forward one hour for the New York daylight-saving change';
      }
      events.set(id, { id, showId: show.id, title: show.label, type: show.type,
        ...(show.playlistId ? { playlistId: show.playlistId, playlistDefinition: show.playlistDefinition } : {}),
        announce: show.announce !== false,
        ...(Number.isInteger(show.announceLeadMinutes) ? { announceLeadMinutes: show.announceLeadMinutes } : {}),
        ...(timeAdjustment ? { timeAdjustment } : {}),
        startUtc, endUtc: new Date(Date.parse(startUtc) + (endMinute - startMinute) * 60000).toISOString() });
    }
  }
  return [...events.values()]
    .filter(event => Date.parse(event.endUtc) > now - pastDays * 86400_000)
    .sort((a, b) => Date.parse(a.startUtc) - Date.parse(b.startUtc));
}

export function promotionCalendarOccurrences(payload, { now = Date.now(), days = 90, pastDays = 7 } = {}) {
  const reminders = payload.weeklySchedule?.campaignReminders || {};
  const earliest = now - pastDays * 86400_000;
  const latest = now + days * 86400_000;
  return (payload.promotionEvents || []).flatMap(campaign => {
    const id = campaign.id || campaign.campaignId;
    const startUtc = campaign.startUtc || campaign.startsAt;
    const endUtc = campaign.endUtc || campaign.endsAt;
    const start = Date.parse(startUtc);
    const end = Date.parse(endUtc);
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id || '') || !Number.isFinite(start) || !Number.isFinite(end) ||
        start > latest || end <= earliest) return [];
    const leadMinutes = reminders[id];
    return [{ id: `promotion:${id}`, campaignId: id, title: campaign.title, type: 'promotion_campaign',
      status: campaign.status, startUtc, endUtc, announce: Number.isInteger(leadMinutes),
      ...(Number.isInteger(leadMinutes) ? { announceLeadMinutes: leadMinutes } : {}),
      ...((campaign.announcementStatus || campaign.campaign?.announcement?.status)
        ? { announcementStatus: campaign.announcementStatus || campaign.campaign.announcement.status } : {}),
      ...(campaign.campaignLink ? { campaignLink: campaign.campaignLink } : {}) }];
  }).sort((a, b) => Date.parse(a.startUtc) - Date.parse(b.startUtc));
}

function timestamp(value) {
  return new Date(value).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function escapeText(value) {
  return String(value || '').replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,');
}

function foldLine(line) {
  const lines = [];
  let part = '';
  let bytes = 0;
  for (const character of line) {
    const length = new TextEncoder().encode(character).length;
    if (bytes + length > 75) {
      lines.push(part);
      part = ' ';
      bytes = 1;
    }
    part += character;
    bytes += length;
  }
  lines.push(part);
  return lines.join('\r\n');
}

export function buildRadioCalendar(events, { now = Date.now() } = {}) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//DecentBusking//Community Radio//EN',
    'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:DecentBusking Community Radio',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'];
  for (const event of events) {
    if (!event.id || !event.title || !(Date.parse(event.endUtc) > Date.parse(event.startUtc))) throw new Error('Invalid calendar event');
    const cancelled = event.status === 'cancelled';
    const description = cancelled ? `Canceled: ${event.cancellationReason || 'See the community schedule'}` :
      `Listen live: ${RADIO_LISTEN_URL}\nCommunity radio. Calendar times follow your device time zone.`;
    lines.push('BEGIN:VEVENT', `UID:${encodeURIComponent(event.id)}@radio.decentbusking`,
      `DTSTAMP:${timestamp(now)}`, `DTSTART:${timestamp(event.startUtc)}`, `DTEND:${timestamp(event.endUtc)}`,
      `SUMMARY:${escapeText(event.title)}`, `DESCRIPTION:${escapeText(description)}`,
      `URL:${RADIO_LISTEN_URL}`, `STATUS:${cancelled ? 'CANCELLED' : 'CONFIRMED'}`, 'TRANSP:TRANSPARENT');
    if (!cancelled) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT15M',
      `DESCRIPTION:${escapeText(`Radio starts in 15 minutes: ${event.title}`)}`, 'END:VALARM');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}

export function googleRadioCalendarUrl(event) {
  if (event.status === 'cancelled') throw new Error('Cannot set a reminder for a canceled event');
  const url = new URL('https://calendar.google.com/calendar/render');
  url.search = new URLSearchParams({ action: 'TEMPLATE', text: event.title,
    dates: `${timestamp(event.startUtc)}/${timestamp(event.endUtc)}`,
    details: `Listen live: ${RADIO_LISTEN_URL}\nPlease set a notification for 15 minutes before the show.`,
    location: RADIO_LISTEN_URL }).toString();
  return url.href;
}
