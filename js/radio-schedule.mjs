import { RADIO_PLAYLISTS, radioPlaylistDefinition, validateRadioPreset } from './radio-playlists.mjs?v=20261116-longform';
import { radioCalendarOccurrences, ANNOUNCE_LEAD_MINUTES } from './radio-calendar.mjs?v=20261201-cal-announce';
import { currentPayrollPeriod, PAYROLL_TIME_ZONE } from './payroll-week.mjs';
import { normalizeWatchPartyFields, WATCH_PARTY_TYPE } from './watch-party-plan.mjs';

const USDC = 1_000_000n;
const FINAL_SHOW_DURATION_MS = 60 * 60 * 1000;

export const DEFAULT_ADS_PER_MUSIC_SLOT = 10;
export const DEFAULT_DEVERT_MINIMUM_WEEKLY_PRICE = 5n * USDC;
export const MAX_LIVE_EVENT_DURATION_MS = 4 * 60 * 60 * 1000;
export const MAX_LIVE_EVENT_HORIZON_MS = 60 * 24 * 60 * 60 * 1000;
export const MAX_LIVE_SCHEDULE_EVENTS = 100;
const WEEKLY_SLOT_IDS = ['friday-top10-hype', 'friday-live-performance'];
export const MAX_CAMPAIGN_REMINDERS = 100;

function validLeadMinutes(value, label) {
  if (value !== undefined && !ANNOUNCE_LEAD_MINUTES.includes(value)) throw new Error(`Invalid ${label} announcement lead time`);
  return value;
}

function normalizeLivePerformanceEvent(event) {
  if (!event || typeof event !== 'object') throw new Error('Invalid live performance event');
  if (event.announce !== undefined && typeof event.announce !== 'boolean') throw new Error('Announcement preference must be true or false');
  validLeadMinutes(event.announceLeadMinutes, 'event');
  const id = String(event.id || '').trim();
  const title = String(event.title || '').trim();
  const startUtc = String(event.startUtc || '');
  const endUtc = String(event.endUtc || '');
  const utcTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?Z$/;
  const start = Date.parse(startUtc);
  const end = Date.parse(endUtc);
  if (!id || id.length > 100 || !title || title.length > 100 || !utcTimestamp.test(startUtc) || !utcTimestamp.test(endUtc) || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    throw new Error('Invalid live performance event');
  }
  if (end - start > MAX_LIVE_EVENT_DURATION_MS) throw new Error('Live performance events cannot exceed four hours');
  const type = event.type || 'live_performance';
  const top10Cancellation = type === 'weekly_top10' && event.status === 'cancelled' &&
    /^(friday-top10-hype|weekly-top10-final-listen):\d{4}-\d{2}-\d{2}$/.test(id) &&
    id.endsWith(`:${localDateAndHour(start, PAYROLL_TIME_ZONE).date}`);
  if (!['live_performance', 'playlist_show', WATCH_PARTY_TYPE].includes(type) && !top10Cancellation) throw new Error('Invalid schedule event type');
  const watchParty = type === WATCH_PARTY_TYPE ? normalizeWatchPartyFields(event) : null;
  const playlist = type === 'playlist_show' ? radioPlaylistDefinition(event.playlistId, event.playlistDefinition) : null;
  const priority = playlist ? 50 : top10Cancellation ? 90 : Number(event.priority ?? 200);
  if (!Number.isFinite(priority)) throw new Error('Invalid live performance event priority');
  const cancellation = {};
  if (event.status === 'cancelled') {
    const reason = String(event.cancellationReason || '').trim();
    if (!reason || reason.length > 500) throw new Error('Cancellation requires a public reason (up to 500 characters)');
    cancellation.status = 'cancelled';
    cancellation.cancellationReason = reason;
    if (event.calendarHidden === true) cancellation.calendarHidden = true;
  } else if (event.calendarHidden) {
    throw new Error('Only canceled events can be hidden from the calendar');
  } else if (event.status && event.status !== 'scheduled') throw new Error('Invalid event status');
  return { id, type, ...(playlist ? { playlistId: playlist.id,
    ...(event.playlistDefinition ? { playlistDefinition: playlist } : {}) } : {}),
    ...(watchParty || {}),
    ...(event.announce !== undefined ? { announce: event.announce !== false } : {}),
    ...(event.announceLeadMinutes !== undefined ? { announceLeadMinutes: event.announceLeadMinutes } : {}),
    title, startUtc: new Date(start).toISOString(), endUtc: new Date(end).toISOString(), priority, ...cancellation };
}

export function cancelLivePerformanceEvent(events, event, reason) {
  const cancelled = normalizeLivePerformanceEvent({ ...event, status: 'cancelled', cancellationReason: reason });
  return [...events.filter(item => item.id !== cancelled.id), cancelled];
}

export function upsertLivePerformanceEvent(events, event, { now = Date.now() } = {}) {
  const normalized = normalizeLivePerformanceEvent(event);
  const start = Date.parse(normalized.startUtc);
  if (start <= now) throw new Error('Live performance start must be in the future');
  if (start - now > MAX_LIVE_EVENT_HORIZON_MS) throw new Error('Live performance start must be within 60 days');
  const current = Array.isArray(events) ? events : [];
  const next = current.filter(item => item.id !== normalized.id).map(normalizeLivePerformanceEvent);
  if (next.length >= MAX_LIVE_SCHEDULE_EVENTS) throw new Error('Live performance calendar is full');
  next.push(normalized);
  return validateLivePerformanceSchedule(next, { now });
}

export function removeLivePerformanceEvent(events, eventId) {
  return (Array.isArray(events) ? events : []).filter(event => event.id !== eventId);
}

export function validateLivePerformanceSchedule(events, { now = Date.now() } = {}) {
  if (!Array.isArray(events) || events.length > MAX_LIVE_SCHEDULE_EVENTS) throw new Error('Invalid live performance calendar');
  const normalized = events.map(normalizeLivePerformanceEvent);
  if (new Set(normalized.map(event => event.id)).size !== normalized.length) throw new Error('Duplicate live performance event ID');
  const playlistEvents = normalized.filter(event => event.type === 'playlist_show' && event.status !== 'cancelled');
  if (playlistEvents.some((event, index) => playlistEvents.slice(index + 1).some(other =>
    Date.parse(event.startUtc) < Date.parse(other.endUtc) && Date.parse(other.startUtc) < Date.parse(event.endUtc)))) {
    throw new Error('Playlist shows cannot overlap');
  }
  const parties = normalized.filter(event => event.type === WATCH_PARTY_TYPE && event.status !== 'cancelled');
  if (parties.some((event, index) => parties.slice(index + 1).some(other =>
    Date.parse(event.startUtc) < Date.parse(other.endUtc) && Date.parse(other.startUtc) < Date.parse(event.endUtc)))) {
    throw new Error('Watch parties cannot overlap');
  }
  return normalized.filter(event => {
    const start = Date.parse(event.startUtc);
    const end = Date.parse(event.endUtc);
    if (start > now + MAX_LIVE_EVENT_HORIZON_MS) throw new Error('Live performance start must be within 60 days');
    return end > now - 7 * 24 * 60 * 60 * 1000;
  }).sort((first, second) => Date.parse(first.startUtc) - Date.parse(second.startUtc));
}

export function validateWeeklyScheduleOverrides(overrides = {}) {
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) throw new Error('Invalid weekly programming');
  const result = {};
  for (const [id, slot] of Object.entries(overrides)) {
    if (id === 'presets') {
      if (!Array.isArray(slot) || slot.length > 30) throw new Error('At most 30 custom presets are supported');
      result.presets = slot.map(validateRadioPreset);
      if (new Set(result.presets.map(item => item.id)).size !== slot.length ||
        result.presets.some(item => RADIO_PLAYLISTS.some(preset => preset.id === item.id))) {
        throw new Error('Preset IDs must be unique and cannot replace built-in presets');
      }
      continue;
    }
    if (id === 'programs') {
      if (!Array.isArray(slot) || slot.length > 30) throw new Error('At most 30 weekly programs are supported');
      result.programs = slot.map(program => {
        if (!program || typeof program !== 'object' ||
          program.announce !== undefined && typeof program.announce !== 'boolean') throw new Error('Invalid weekly program announcement preference');
        validLeadMinutes(program.announceLeadMinutes, 'weekly program');
        const definition = radioPlaylistDefinition(program.playlistId, program.playlistDefinition);
        if (!/^[a-z0-9-]{1,100}$/.test(program.id || '') || !program.id.startsWith('program-') ||
          typeof program.title !== 'string' || !program.title.trim() || program.title.length > 100 ||
          !Number.isInteger(program.weekday) || program.weekday < 0 || program.weekday > 6 ||
          !Number.isInteger(program.startMinuteLocal) || program.startMinuteLocal < 0 || program.startMinuteLocal > 1439) {
          throw new Error('Invalid weekly radio hour');
        }
        if (program.startDateLocal !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(program.startDateLocal) ||
          !Number.isFinite(Date.parse(`${program.startDateLocal}T12:00:00Z`)) ||
          new Date(`${program.startDateLocal}T12:00:00Z`).toISOString().slice(0, 10) !== program.startDateLocal)) {
          throw new Error('Invalid weekly program start date');
        }
        return { id: program.id, title: program.title.trim(), weekday: program.weekday,
          startMinuteLocal: program.startMinuteLocal, playlistId: definition.id,
          ...(program.startDateLocal ? { startDateLocal: program.startDateLocal } : {}),
          ...(program.playlistDefinition ? { playlistDefinition: definition } : {}), announce: program.announce !== false,
          ...(program.announceLeadMinutes !== undefined ? { announceLeadMinutes: program.announceLeadMinutes } : {}) };
      });
      if (new Set(result.programs.map(item => item.id)).size !== slot.length) throw new Error('Weekly radio hours cannot share an ID');
      continue;
    }
    if (id === 'reminders') {
      if (!slot || typeof slot !== 'object' || Array.isArray(slot) ||
        Object.entries(slot).some(([key, value]) => ![...WEEKLY_SLOT_IDS, 'weekly-top10-final-listen'].includes(key) || typeof value !== 'boolean')) {
        throw new Error('Invalid default reminder settings');
      }
      result.reminders = { ...slot };
      continue;
    }
    if (id === 'reminderLeadMinutes') {
      if (!slot || typeof slot !== 'object' || Array.isArray(slot) ||
        Object.entries(slot).some(([key, value]) => ![...WEEKLY_SLOT_IDS, 'weekly-top10-final-listen'].includes(key) || !ANNOUNCE_LEAD_MINUTES.includes(value))) {
        throw new Error('Invalid default reminder lead times');
      }
      result.reminderLeadMinutes = { ...slot };
      continue;
    }
    // Promotion campaign Discord reminders, keyed by campaign ID. Campaign details are always read server-side.
    if (id === 'campaignReminders') {
      if (!slot || typeof slot !== 'object' || Array.isArray(slot) || Object.keys(slot).length > MAX_CAMPAIGN_REMINDERS ||
        Object.entries(slot).some(([key, value]) => !/^[a-zA-Z0-9_-]{1,128}$/.test(key) || !ANNOUNCE_LEAD_MINUTES.includes(value))) {
        throw new Error('Invalid campaign announcement settings');
      }
      result.campaignReminders = { ...slot };
      continue;
    }
    if (!WEEKLY_SLOT_IDS.includes(id) || !slot || typeof slot !== 'object' ||
      !Number.isInteger(slot.weekday) || slot.weekday < 0 || slot.weekday > 6 ||
      !Number.isInteger(slot.startHourLocal) || slot.startHourLocal < 0 || slot.startHourLocal > 23 ||
      !Number.isInteger(slot.endHourLocal) || slot.endHourLocal < 1 || slot.endHourLocal > 24 ||
      slot.endHourLocal <= slot.startHourLocal || slot.endHourLocal - slot.startHourLocal > 4) {
      throw new Error('Invalid weekly programming');
    }
    result[id] = { weekday: slot.weekday, startHourLocal: slot.startHourLocal, endHourLocal: slot.endHourLocal };
  }
  const hype = result['friday-top10-hype'] || { weekday: 5, startHourLocal: 20, endHourLocal: 21 };
  const live = result['friday-live-performance'] || { weekday: 5, startHourLocal: 21, endHourLocal: 22 };
  if (hype.weekday === live.weekday && hype.startHourLocal < live.endHourLocal && live.startHourLocal < hype.endHourLocal) {
    throw new Error('Weekly programming slots cannot overlap');
  }
  const slots = [
    ...[hype, live, { weekday: 0, startHourLocal: 23, endHourLocal: 24 }].map(slot =>
      ({ start: slot.weekday * 1440 + slot.startHourLocal * 60, end: slot.weekday * 1440 + slot.endHourLocal * 60 })),
    ...(result.programs || []).map(program =>
      ({ start: program.weekday * 1440 + program.startMinuteLocal, end: program.weekday * 1440 + program.startMinuteLocal + 60 })),
  ];
  if (slots.some((first, index) => slots.slice(index + 1).some(second =>
    [-10080, 0, 10080].some(shift => first.start < second.end + shift && second.start + shift < first.end)))) {
    throw new Error('Weekly radio hours cannot overlap other weekly programs or default Top 10/live blocks');
  }
  return result;
}

export function validateRadioProgrammingConflicts(events, weeklySchedule, { now = Date.now() } = {}) {
  const occurrences = radioCalendarOccurrences({ events, schedule: defaultRadioSchedule(weeklySchedule) },
    { now, days: 61, pastDays: 1 }).filter(event => event.status !== 'cancelled' && Date.parse(event.endUtc) > now);
  for (let index = 0; index < occurrences.length; index++) {
    const first = occurrences[index];
    for (const second of occurrences.slice(index + 1)) {
      if (Date.parse(second.startUtc) >= Date.parse(first.endUtc)) break;
      if ([first.type, second.type].some(type => type === 'playlist_show' || type === WATCH_PARTY_TYPE)) {
        throw new Error(`Radio hour overlaps another show: ${first.title} / ${second.title}`);
      }
    }
  }
}

export function serializeLiveSchedule(value, { savedAt = new Date().toISOString() } = {}) {
  const state = Array.isArray(value) ? { events: value, weeklySchedule: {} } : value || {};
  return {
    schemaVersion: 3,
    savedAt,
    events: (Array.isArray(state.events) ? state.events : []).map(normalizeLivePerformanceEvent),
    weeklySchedule: validateWeeklyScheduleOverrides(state.weeklySchedule || {}),
  };
}

export function deserializeLiveSchedule(snapshot) {
  if (![1, 2, 3].includes(snapshot?.schemaVersion) || !Array.isArray(snapshot.events)) {
    throw new Error('Live schedule snapshot has an unsupported format');
  }
  const events = snapshot.events.map(normalizeLivePerformanceEvent);
  if (events.length > MAX_LIVE_SCHEDULE_EVENTS) throw new Error('Live schedule snapshot exceeds the event limit');
  return {
    events: events.sort((first, second) => Date.parse(first.startUtc) - Date.parse(second.startUtc)),
    weeklySchedule: validateWeeklyScheduleOverrides(snapshot.weeklySchedule || {}),
  };
}

function normalizeTrack(track) {
  if (!track || typeof track !== 'object') return null;
  const normalized = { ...track };
  const votesValue = Number.isFinite(normalized.votes)
    ? Number(normalized.votes)
    : Number(normalized.netVotes ?? normalized.score ?? ((Number(normalized.likes) || 0) - (Number(normalized.dislikes) || 0) * 0.5));
  const playsValue = Number.isFinite(normalized.plays)
    ? Number(normalized.plays)
    : Number(normalized.playCount ?? normalized.totalPlays ?? 0);
  normalized.votes = Number.isFinite(votesValue) ? votesValue : 0;
  normalized.plays = Number.isFinite(playsValue) ? playsValue : 0;
  return normalized;
}

export function defaultRadioSchedule(weeklySchedule = {}) {
  const overrides = validateWeeklyScheduleOverrides(weeklySchedule);
  const day = id => ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][overrides[id]?.weekday ?? 5];
  return [
    { id: 'normal-rotation', type: 'normal_rotation', label: 'Normal Rotation', priority: 10 },
    { id: 'friday-top10-hype', type: 'weekly_top10', label: `${day('friday-top10-hype')} Top 10 Hype Hour`, priority: 90,
      weekday: overrides['friday-top10-hype']?.weekday ?? 5, startHourLocal: overrides['friday-top10-hype']?.startHourLocal ?? 20,
      endHourLocal: overrides['friday-top10-hype']?.endHourLocal ?? 21, timeZone: PAYROLL_TIME_ZONE },
    { id: 'friday-live-performance', type: 'live_performance', label: `${day('friday-live-performance')} Live Performance`, priority: 200,
      weekday: overrides['friday-live-performance']?.weekday ?? 5, startHourLocal: overrides['friday-live-performance']?.startHourLocal ?? 21,
      endHourLocal: overrides['friday-live-performance']?.endHourLocal ?? 22, timeZone: PAYROLL_TIME_ZONE },
    { id: 'weekly-top10-final-listen', type: 'weekly_top10', label: 'Sunday Top 10 Final Listen', priority: 90, window: 'final-payroll-hour' },
    ...(overrides.programs || []).map(program => ({ ...program, label: program.title, type: 'playlist_show',
      endMinuteLocal: program.startMinuteLocal + 60, timeZone: PAYROLL_TIME_ZONE, priority: 50 })),
  ].map(show => ({ ...show, ...(overrides.reminders?.[show.id] !== undefined ? { announce: overrides.reminders[show.id] } : {}),
    ...(overrides.reminderLeadMinutes?.[show.id] !== undefined ? { announceLeadMinutes: overrides.reminderLeadMinutes[show.id] } : {}) }));
}

function compareByRotationScore(first, second) {
  const a = normalizeTrack(first);
  const b = normalizeTrack(second);
  if (!a || !b) return 0;
  const voteDelta = (b.votes || 0) - (a.votes || 0);
  if (voteDelta !== 0) return voteDelta;
  const playDelta = (b.plays || 0) - (a.plays || 0);
  if (playDelta !== 0) return playDelta;
  return String(a.title || '').localeCompare(String(b.title || '')) || String(a.trackId || '').localeCompare(String(b.trackId || ''));
}

export function rankRotationTracks(tracks) {
  return [...(Array.isArray(tracks) ? tracks : [])]
    .map(normalizeTrack)
    .filter(Boolean)
    .sort(compareByRotationScore);
}

export function rankWeeklyTopTenTracks(playlist, weeklyReport) {
  const eligible = new Map((Array.isArray(playlist) ? playlist : [])
    .filter(track => track && (track.source !== 'site' || track.mintStatus === 'minted'))
    .map(track => [track.trackId, track]));
  return (weeklyReport?.tracks || [])
    .filter(entry => eligible.has(entry.trackId) && (entry.plays > 0 || entry.votes !== 0))
    .map(entry => ({ ...eligible.get(entry.trackId), votes: Number(entry.votes) || 0, plays: Number(entry.plays) || 0 }))
    .sort(compareByRotationScore)
    .slice(0, 10);
}

function localDateAndHour(now, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(now)).filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
  const weekday = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[parts.weekday];
  return { weekday, hour: Number(parts.hour), date: `${parts.year}-${parts.month}-${parts.day}` };
}

function isShowActive(show, now, cancellations = []) {
  const occurrenceId = `${show.id}:${localDateAndHour(now, show.timeZone || PAYROLL_TIME_ZONE).date}`;
  if (cancellations.some(event => event.type === show.type && event.status === 'cancelled' && event.id === occurrenceId &&
    Date.parse(event.startUtc) <= now && now < Date.parse(event.endUtc))) return false;
  if (show.window === 'final-payroll-hour') {
    if (show.type !== 'weekly_top10') return false;
    const endAt = Date.parse(currentPayrollPeriod(now).endAt);
    return now >= endAt - FINAL_SHOW_DURATION_MS && now < endAt;
  }
  if (show.timeZone && Number.isInteger(show.weekday)) {
    return radioCalendarOccurrences({ schedule: [show] }, { now, days: 0, pastDays: 1 })
      .some(event => Date.parse(event.startUtc) <= now && now < Date.parse(event.endUtc));
  }
  if (show.type !== 'weekly_top10') return false;
  const date = new Date(now);
  return Number(show.weekday) === date.getUTCDay() &&
    date.getUTCHours() >= Number(show.startHourUtc || 20) &&
    date.getUTCHours() < Number(show.endHourUtc || 21);
}

export function resolveActiveShow({ now = Date.now(), schedule = defaultRadioSchedule(), livePerformanceEvents = [] } = {}) {
  const live = radioCalendarOccurrences({ schedule: (schedule || []).filter(show => show.type === 'playlist_show'),
    events: Array.isArray(livePerformanceEvents) ? livePerformanceEvents : [] }, { now, days: 0, pastDays: 1 });
  const activeLive = live
    .filter(event => {
      const start = Date.parse(event.startUtc || event.start || '1970-01-01T00:00:00Z');
      const end = Date.parse(event.endUtc || event.end || '1970-01-01T00:00:00Z');
      return event.type === 'live_performance' && event.status !== 'cancelled' && Number.isFinite(start) && Number.isFinite(end) && now >= start && now < end;
    })
    .sort((first, second) => Number(second.priority || 0) - Number(first.priority || 0))[0];

  if (activeLive) {
    return {
      id: activeLive.id || 'live-performance',
      type: 'live_performance',
      label: activeLive.title || 'Live Performance Block',
      priority: Number(activeLive.priority || 200),
      event: activeLive,
    };
  }

  const liveShow = (schedule || []).find(show => show.type === 'live_performance' && isShowActive(show, now) &&
    !live.some(event => event.type === 'live_performance' && event.status === 'cancelled' && (event.id === `${show.id}:${localDateAndHour(now, show.timeZone || PAYROLL_TIME_ZONE).date}` ||
      (Date.parse(event.startUtc) <= now && now < Date.parse(event.endUtc)))));
  if (liveShow) {
    const localDate = localDateAndHour(now, liveShow.timeZone || PAYROLL_TIME_ZONE).date;
    const fallback = (schedule || []).find(show => show.type === 'normal_rotation') ||
      { id: 'normal-rotation', label: 'Normal Rotation', priority: 10 };
    return {
      ...fallback,
      type: 'normal_rotation',
      unbookedLiveOccurrenceId: `${liveShow.id}:${localDate}`,
    };
  }

  const top10Show = (schedule || []).find(show => show.type === 'weekly_top10' && isShowActive(show, now, live));
  if (top10Show) {
    const result = { ...top10Show, type: 'weekly_top10' };
    if (top10Show.id === 'friday-top10-hype' && Number.isInteger(top10Show.startHourLocal) && Number.isInteger(top10Show.endHourLocal)) {
      const local = localDateAndHour(now, top10Show.timeZone || PAYROLL_TIME_ZONE);
      const occurrence = radioCalendarOccurrences({ schedule: [top10Show] }, { now, days: 0, pastDays: 1 })
        .find(event => Date.parse(event.startUtc) <= now && now < Date.parse(event.endUtc));
      result.instanceId = `${top10Show.id}:${local.date}:${top10Show.startHourLocal}`;
      result.startAt = occurrence.startUtc;
      result.endAt = occurrence.endUtc;
    }
    return result;
  }

  const playlistEvent = live.filter(event => event.type === 'playlist_show' && event.status !== 'cancelled' &&
    Date.parse(event.startUtc) <= now && now < Date.parse(event.endUtc))
    .sort((a, b) => Date.parse(a.startUtc) - Date.parse(b.startUtc) || a.id.localeCompare(b.id))[0];
  if (playlistEvent) return { id: playlistEvent.id, instanceId: `${playlistEvent.id}:${playlistEvent.startUtc}`,
    type: 'playlist_show', playlistId: playlistEvent.playlistId, playlistDefinition: playlistEvent.playlistDefinition,
    label: playlistEvent.title, priority: 50,
    startAt: playlistEvent.startUtc, endAt: playlistEvent.endUtc };

  const fallback = (schedule || []).find(show => show.type === 'normal_rotation') || { id: 'normal-rotation', type: 'normal_rotation', label: 'Normal Rotation', priority: 10 };
  const cancelled = live.find(event => event.status === 'cancelled' && Date.parse(event.startUtc) <= now && now < Date.parse(event.endUtc));
  return { ...fallback, type: 'normal_rotation', ...(cancelled ? { cancelledOccurrenceId: cancelled.id } : {}) };
}

export function nextProtectedLiveStart({ now = Date.now(), schedule = defaultRadioSchedule(), livePerformanceEvents = [] } = {}) {
  const occurrences = radioCalendarOccurrences({ schedule, events: livePerformanceEvents },
    { now, days: 8, pastDays: 0 });
  const starts = occurrences.filter(event => event.type === 'live_performance' && event.status !== 'cancelled' &&
    Date.parse(event.endUtc) > now).map(event => Date.parse(event.startUtc));
  return starts.length ? Math.min(...starts) : null;
}

function chooseAdCampaigns(adCampaigns, showType, count = 1) {
  const list = Array.isArray(adCampaigns) ? adCampaigns : [];
  if (!list.length || showType === 'live_performance') return [];
  const seated = list.filter(campaign => campaign && campaign.mainRadio !== false && campaign.kind !== 'overflow');
  return (seated[0] ? seated : list).slice(0, Math.max(0, count));
}

export function buildRadioProgram({
  tracks = [],
  topTenTracks = [],
  now = Date.now(),
  schedule = defaultRadioSchedule(),
  livePerformanceEvents = [],
  adCampaigns = [],
  songsPerMainAd = DEFAULT_ADS_PER_MUSIC_SLOT,
} = {}) {
  const show = resolveActiveShow({ now, schedule, livePerformanceEvents });

  if (show.type === 'live_performance' && show.event) {
    return [{
      type: 'live',
      id: show.event.id || 'live-performance',
      title: show.event.title || 'Live Performance Block',
      startUtc: show.event.startUtc || show.event.start,
      endUtc: show.event.endUtc || show.event.end,
      priority: Number(show.event.priority || 200),
    }];
  }

  const rankedTracks = show.type === 'weekly_top10'
    ? rankRotationTracks(topTenTracks.length ? topTenTracks : tracks)
    : rankRotationTracks(tracks);

  const program = [];
  for (let index = 0; index < rankedTracks.length; index++) {
    const track = rankedTracks[index];
    program.push({ type: 'song', ...track });
    const shouldInsertAd = index + 1 < rankedTracks.length && (index + 1) % songsPerMainAd === 0;
    if (shouldInsertAd) {
      const ads = chooseAdCampaigns(adCampaigns, show.type, 2);
      for (const ad of ads) {
        program.push({ type: 'ad', ...ad, slot: 'main-radio' });
      }
    }
  }

  if (program.length === 0 && Array.isArray(adCampaigns) && adCampaigns.length) {
    const [ad] = chooseAdCampaigns(adCampaigns, show.type, 1);
    if (ad) program.push({ type: 'ad', ...ad, slot: 'overflow' });
  }

  return program;
}

export function createWeeklyTopTenSet(tracks) {
  return rankRotationTracks(tracks).slice(0, 10);
}
