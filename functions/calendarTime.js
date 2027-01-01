'use strict';

/**
 * Calendar dates and repeats. An event keeps its wall-clock time in the time
 * zone it was made in, so a weekly 20:00 stays 20:00 across daylight saving.
 * No Node dependencies: the dashboard bundle and the relay share it.
 */

const REPEATS = Object.freeze({
  none: Object.freeze({ label: 'Does not repeat', days: 0 }),
  daily: Object.freeze({ label: 'Every day', days: 1 }),
  weekly: Object.freeze({ label: 'Every week', days: 7 }),
  biweekly: Object.freeze({ label: 'Every 2 weeks', days: 14 })
});

const CATEGORIES = Object.freeze([
  'combat', 'mining', 'salvage', 'hauling', 'medical', 'exploration', 'racing', 'training', 'social', 'other'
]);

/** Answers a player can give; `none` takes an answer back. */
const ANSWERS = Object.freeze(['going', 'maybe', 'declined', 'none']);

/** Occurrence key of an event that does not repeat. */
const ONCE = 'once';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const MAX_OCCURRENCES = 400;

const formatters = new Map();

function formatterFor (timeZone) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric'
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** @returns {string|null} the zone when this runtime knows it */
function cleanTimeZone (value) {
  const zone = String(value || '').trim();
  if (!zone || zone.length > 64) return null;
  try {
    formatterFor(zone);
    return zone;
  } catch (_) {
    return null;
  }
}

function localTimeZone () {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

/** Wall clock at an instant, as the UTC milliseconds that would read the same. */
function wallTime (ms, timeZone) {
  const p = {};
  for (const part of formatterFor(timeZone).formatToParts(new Date(ms))) p[part.type] = Number(part.value);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

/** The instant a wall clock (see `wallTime`) reads in a zone. */
function instantOf (wall, timeZone) {
  const first = wall - (wallTime(wall, timeZone) - wall);
  return wall - (wallTime(first, timeZone) - first);
}

function dateKey (wall) {
  return new Date(wall).toISOString().slice(0, 10);
}

/**
 * Times an event happens inside a window, cancelled dates included and marked.
 * @param {Object} event `{ startsAt, endsAt, timeZone, repeat, until, cancelledDates, status }`
 * @param {number} from window start, ms
 * @param {number} to window end, ms
 * @returns {Array<{ occurrence: string, startsAt: string, endsAt: string, cancelled: boolean }>}
 */
function occurrencesBetween (event, from, to) {
  const start = Date.parse(event.startsAt);
  const length = Math.max(0, Date.parse(event.endsAt) - start) || 0;
  if (!Number.isFinite(start) || !(to > from)) return [];
  const out = [];
  const push = (at, occurrence, cancelled) => {
    if (at >= to || Math.max(at + length, at + 1) <= from) return;
    out.push({ occurrence, startsAt: new Date(at).toISOString(), endsAt: new Date(at + length).toISOString(), cancelled });
  };
  const allCancelled = event.status === 'cancelled';
  const step = (REPEATS[event.repeat] || REPEATS.none).days;
  if (!step) {
    push(start, ONCE, allCancelled);
    return out;
  }
  const zone = cleanTimeZone(event.timeZone) || 'UTC';
  const wall = wallTime(start, zone);
  const gone = new Set(event.cancelledDates || []);
  const skip = Math.max(0, Math.floor((from - length - start) / (step * DAY_MS)) - 1);
  for (let n = skip; n < skip + MAX_OCCURRENCES; n++) {
    const local = wall + n * step * DAY_MS;
    const key = dateKey(local);
    if (event.until && key > event.until) break;
    const at = instantOf(local, zone);
    if (at >= to) break;
    push(at, key, allCancelled || gone.has(key));
  }
  return out;
}

/**
 * One occurrence by key.
 * @param {Object} event
 * @param {string} occurrence `once` or a `YYYY-MM-DD` in the event's zone
 * @returns {Object|null}
 */
function occurrenceOf (event, occurrence) {
  if (!(REPEATS[event.repeat] || REPEATS.none).days) {
    if (occurrence !== ONCE) return null;
    const start = Date.parse(event.startsAt);
    return occurrencesBetween(event, start, start + 1)[0] || null;
  }
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(occurrence)) ? Date.parse(occurrence + 'T00:00:00Z') : NaN;
  if (!Number.isFinite(day)) return null;
  return occurrencesBetween(event, day - DAY_MS, day + 3 * DAY_MS).find((o) => o.occurrence === occurrence) || null;
}

/** The occurrence going on or coming next, else null. */
function nextOccurrence (event, now) {
  return occurrencesBetween(event, now, now + 400 * DAY_MS).find((o) => !o.cancelled) || null;
}

module.exports = {
  REPEATS,
  CATEGORIES,
  ANSWERS,
  ONCE,
  MINUTE_MS,
  DAY_MS,
  cleanTimeZone,
  localTimeZone,
  occurrencesBetween,
  occurrenceOf,
  nextOccurrence
};
