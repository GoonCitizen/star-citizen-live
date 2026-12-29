'use strict';

/**
 * Calendar records: events, and one answer per player and occurrence.
 *
 * An event is private to this node or belongs to one Federation group. Group
 * events travel as `CalendarEventShare`, answers as `CalendarResponseShare`
 * (`GroupShare` kinds, like `IntelShare`). Each is signed by the person it
 * speaks for, and the higher revision wins, so every node reaches the same state.
 */

const crypto = require('crypto');
const locationCatalog = require('./locationCatalog');
const { REPEATS, CATEGORIES, ANSWERS, MINUTE_MS, DAY_MS, cleanTimeZone, occurrenceOf } = require('./calendarTime');

const TYPE = 'CalendarEvent';
const RESPONSE_TYPE = 'CalendarResponse';
const EVENT_SHARE = 'CalendarEventShare';
const RESPONSE_SHARE = 'CalendarResponseShare';
const SYNC_REQUEST = 'CalendarSyncRequest';
const EVENTS = 'calendarevents';
const RESPONSES = 'calendarresponses';

const TITLE_MAX = 120;
const BODY_MAX = 4000;
const ROLES_MAX = 16;
const SLOTS_MAX = 200;
const CANCELLED_MAX = 200;
const LENGTH_MAX_MS = 7 * DAY_MS;
const LENGTH_DEFAULT_MS = 2 * 60 * MINUTE_MS;
/** A clock this far ahead is wrong; its record must not win for ever. */
const CLOCK_SLACK_MS = 10 * MINUTE_MS;
const EVENTS_PER_AUTHOR = 300;
const RESPONSES_PER_ACTOR = 1000;
const ID_RE = /^event-[a-f0-9]{16}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function fail (message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function clip (value, max) {
  const s = String(value == null ? '' : value).trim().slice(0, max);
  return s || null;
}

function isoOrNull (value) {
  if (value == null || value === '') return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function cleanRoles (value) {
  const out = [];
  for (const row of Array.isArray(value) ? value : []) {
    const name = clip(row && row.name, 60);
    if (!name || out.some((r) => r.name.toLowerCase() === name.toLowerCase())) continue;
    let id = /^role-[a-f0-9]{8}$/.test(String(row.id)) ? row.id : 'role-' + crypto.randomBytes(4).toString('hex');
    if (out.some((r) => r.id === id)) id = 'role-' + crypto.randomBytes(4).toString('hex');
    const slots = Math.floor(Number(row.slots));
    out.push({ id, name, slots: slots >= 1 ? Math.min(SLOTS_MAX, slots) : null });
    if (out.length >= ROLES_MAX) break;
  }
  return out;
}

/** A catalog place links to its page; anything else stays the words typed. */
function cleanPlace (value) {
  const name = clip(value && typeof value === 'object' ? value.name : value, 120);
  if (!name) return null;
  const known = locationCatalog.resolveLocation(name);
  return { name: known && known.slug ? known.name : name, slug: (known && known.slug) || null };
}

/**
 * @param {*} row
 * @returns {Object|null} null when it is not a usable event
 */
function sanitizeEvent (row) {
  if (!row || typeof row !== 'object' || !ID_RE.test(String(row.id))) return null;
  const title = clip(row.title, TITLE_MAX);
  const startsAt = isoOrNull(row.startsAt);
  if (!title || !startsAt) return null;
  const start = Date.parse(startsAt);
  const end = Date.parse(isoOrNull(row.endsAt) || '');
  const length = end > start ? Math.min(LENGTH_MAX_MS, end - start) : LENGTH_DEFAULT_MS;
  const repeat = Object.prototype.hasOwnProperty.call(REPEATS, row.repeat) ? row.repeat : 'none';
  return {
    '@type': TYPE,
    id: row.id,
    title,
    body: clip(row.body, BODY_MAX) || '',
    category: CATEGORIES.includes(row.category) ? row.category : 'other',
    place: cleanPlace(row.place),
    startsAt,
    endsAt: new Date(start + length).toISOString(),
    timeZone: cleanTimeZone(row.timeZone) || 'UTC',
    repeat,
    until: repeat !== 'none' && DATE_RE.test(String(row.until)) ? row.until : null,
    cancelledDates: repeat === 'none'
      ? []
      : Array.from(new Set((Array.isArray(row.cancelledDates) ? row.cancelledDates : []).filter((d) => DATE_RE.test(String(d))))).slice(-CANCELLED_MAX),
    status: row.status === 'cancelled' ? 'cancelled' : 'scheduled',
    roles: cleanRoles(row.roles),
    groupId: clip(row.groupId, 128),
    author: clip(row.author, 80) || 'local',
    authorHandle: clip(row.authorHandle, 64),
    createdAt: isoOrNull(row.createdAt) || startsAt,
    updatedAt: isoOrNull(row.updatedAt) || isoOrNull(row.createdAt) || startsAt,
    revision: Math.max(1, Math.min(1e9, Math.floor(Number(row.revision)) || 1))
  };
}

function listEvents (store) {
  return store ? (store.all(EVENTS) || []).map(sanitizeEvent).filter(Boolean) : [];
}

function getEvent (store, id) {
  return store && id ? sanitizeEvent(store.get(EVENTS, String(id))) : null;
}

const FIELDS = ['title', 'body', 'category', 'place', 'startsAt', 'endsAt', 'timeZone', 'repeat', 'until', 'roles'];

function applyFields (event, fields) {
  const next = Object.assign({}, event);
  for (const key of FIELDS) if (fields[key] !== undefined) next[key] = fields[key];
  if (!clip(next.title, TITLE_MAX)) throw fail('Give the event a name', 'BAD_REQUEST');
  if (!isoOrNull(next.startsAt)) throw fail('Choose when the event starts', 'BAD_REQUEST');
  if (fields.endsAt !== undefined && !(Date.parse(fields.endsAt) > Date.parse(next.startsAt))) {
    throw fail('The event must end after it starts', 'BAD_REQUEST');
  }
  // Moving the start alone keeps the length.
  if (fields.startsAt !== undefined && fields.endsAt === undefined && event.endsAt) {
    next.endsAt = new Date(Date.parse(isoOrNull(next.startsAt)) + Date.parse(event.endsAt) - Date.parse(event.startsAt)).toISOString();
  }
  return next;
}

/**
 * @param {Object} store
 * @param {Object} fields event fields
 * @param {Object} by `{ author, authorHandle, groupId }`
 * @returns {Object} the new event
 */
function createEvent (store, fields, by) {
  if (!store) throw fail('Register store unavailable', 'UNAVAILABLE');
  if (listEvents(store).filter((e) => e.author === by.author).length >= EVENTS_PER_AUTHOR) {
    throw fail('Too many events; delete some first', 'BAD_REQUEST');
  }
  const now = new Date().toISOString();
  const event = sanitizeEvent(Object.assign(applyFields({}, fields || {}), {
    id: 'event-' + crypto.randomBytes(8).toString('hex'),
    status: 'scheduled',
    groupId: by.groupId || null,
    author: by.author,
    authorHandle: by.authorHandle,
    createdAt: now,
    updatedAt: now,
    revision: 1
  }));
  store.put(EVENTS, event.id, event);
  return event;
}

function reviseEvent (store, event, changes) {
  const next = sanitizeEvent(Object.assign({}, event, changes, {
    revision: event.revision + 1, updatedAt: new Date().toISOString()
  }));
  store.put(EVENTS, next.id, next);
  return next;
}

function updateEvent (store, event, fields) {
  if (event.status === 'cancelled') throw fail('This event was cancelled', 'BAD_REQUEST');
  return reviseEvent(store, event, applyFields(event, fields || {}));
}

/** Cancel one date of a repeating event, or (no date) the event. */
function cancelEvent (store, event, occurrence) {
  if (occurrence && event.repeat !== 'none') {
    if (!occurrenceOf(event, occurrence)) throw fail('The event does not happen then', 'BAD_REQUEST');
    return reviseEvent(store, event, { cancelledDates: event.cancelledDates.concat(occurrence) });
  }
  return reviseEvent(store, event, { status: 'cancelled' });
}

function deleteEvent (store, id) {
  store.del(EVENTS, id);
  for (const r of listResponses(store, id)) store.del(RESPONSES, r.id);
}

function responseId (eventId, occurrence, actor) {
  return `${eventId}:${occurrence}:${actor}`;
}

function sanitizeResponse (row) {
  if (!row || typeof row !== 'object' || !ID_RE.test(String(row.eventId))) return null;
  const occurrence = row.occurrence === 'once' || DATE_RE.test(String(row.occurrence)) ? row.occurrence : null;
  const actor = clip(row.actor, 80);
  const updatedAt = isoOrNull(row.updatedAt);
  if (!occurrence || !actor || !updatedAt || !ANSWERS.includes(row.answer)) return null;
  const joinedAt = isoOrNull(row.joinedAt);
  return {
    '@type': RESPONSE_TYPE,
    id: responseId(row.eventId, occurrence, actor),
    eventId: row.eventId,
    occurrence,
    groupId: clip(row.groupId, 128),
    actor,
    handle: clip(row.handle, 64),
    answer: row.answer,
    roleId: row.answer === 'going' ? clip(row.roleId, 32) : null,
    // The place in line. Never later than the answer it belongs to.
    joinedAt: joinedAt && joinedAt < updatedAt ? joinedAt : updatedAt,
    updatedAt,
    revision: Math.max(1, Math.min(1e9, Math.floor(Number(row.revision)) || 1))
  };
}

function listResponses (store, eventId) {
  if (!store) return [];
  return (store.all(RESPONSES) || [])
    .filter((r) => r && (!eventId || r.eventId === eventId))
    .map(sanitizeResponse).filter(Boolean);
}

/**
 * Record this player's answer for one occurrence.
 * @param {Object} store
 * @param {Object} event
 * @param {Object} given `{ occurrence, answer, roleId, actor, handle }`
 * @returns {Object}
 */
function respond (store, event, given) {
  const at = occurrenceOf(event, given.occurrence);
  if (!at) throw fail('The event does not happen then', 'BAD_REQUEST');
  if (at.cancelled) throw fail('This event was cancelled', 'BAD_REQUEST');
  if (Date.parse(at.endsAt) < Date.now()) throw fail('This event is over', 'BAD_REQUEST');
  if (!ANSWERS.includes(given.answer)) throw fail('answer must be going, maybe, declined, or none', 'BAD_REQUEST');
  const roleId = given.answer === 'going' && given.roleId ? String(given.roleId) : null;
  if (roleId && !event.roles.some((r) => r.id === roleId)) throw fail('That role is no longer offered', 'BAD_REQUEST');
  const prev = sanitizeResponse(store.get(RESPONSES, responseId(event.id, given.occurrence, given.actor)));
  const now = new Date().toISOString();
  const held = prev && prev.answer === 'going' && given.answer === 'going' && prev.roleId === roleId;
  const next = sanitizeResponse({
    eventId: event.id,
    occurrence: given.occurrence,
    groupId: event.groupId,
    actor: given.actor,
    handle: given.handle,
    answer: given.answer,
    roleId,
    joinedAt: held ? prev.joinedAt : now,
    updatedAt: now,
    revision: prev ? prev.revision + 1 : 1
  });
  store.put(RESPONSES, next.id, next);
  return next;
}

/**
 * Who is coming. A role with slots fills in the order people took it; the rest
 * stand by and move up when someone leaves. Every node works out the same line.
 * @param {Object} event
 * @param {string} occurrence
 * @param {Object[]} responses
 * @param {Object} [opts]
 * @param {function(string): string} [opts.personOf] one key per person (linked signers)
 * @param {function(string): boolean} [opts.isMember]
 * @returns {{ roles: Object[], going: Object[], maybe: Object[], declined: Object[] }}
 */
function rosterOf (event, occurrence, responses, opts = {}) {
  const personOf = opts.personOf || String;
  const latest = new Map();
  for (const r of responses) {
    if (r.eventId !== event.id || r.occurrence !== occurrence) continue;
    if (opts.isMember && !opts.isMember(r.actor)) continue;
    const person = personOf(r.actor);
    const prev = latest.get(person);
    if (!prev || r.updatedAt > prev.updatedAt) latest.set(person, r);
  }
  const line = Array.from(latest.values())
    .sort((a, b) => (a.joinedAt < b.joinedAt ? -1 : (a.joinedAt > b.joinedAt ? 1 : (a.actor < b.actor ? -1 : 1))));
  const going = line.filter((r) => r.answer === 'going');
  return {
    roles: event.roles.map((role) => {
      const taken = going.filter((r) => r.roleId === role.id);
      const limit = role.slots || taken.length;
      return Object.assign({}, role, { going: taken.slice(0, limit), standby: taken.slice(limit) });
    }),
    going: going.filter((r) => !event.roles.some((role) => role.id === r.roleId)),
    maybe: line.filter((r) => r.answer === 'maybe'),
    declined: line.filter((r) => r.answer === 'declined')
  };
}

/** `sentAt` makes a repeat a new message, so relays that saw the first pass it on. */
function buildEventShare (event) {
  return Object.assign({}, event, { type: EVENT_SHARE, '@type': EVENT_SHARE, sentAt: new Date().toISOString() });
}

function buildResponseShare (response) {
  return Object.assign({}, response, { type: RESPONSE_SHARE, '@type': RESPONSE_SHARE, sentAt: new Date().toISOString() });
}

function fromFuture (iso) {
  return Date.parse(iso) > Date.now() + CLOCK_SLACK_MS;
}

/**
 * Take in a group event. The caller has checked the signer is its author and a member.
 * @returns {{ event: Object, previous: (Object|null) }|null} null when nothing changed
 */
function ingestEvent (store, raw) {
  const event = sanitizeEvent(raw);
  if (!event || !event.groupId || fromFuture(event.updatedAt)) return null;
  const previous = getEvent(store, event.id);
  if (previous) {
    if (previous.author !== event.author || previous.groupId !== event.groupId || previous.revision >= event.revision) return null;
  } else if (listEvents(store).filter((e) => e.author === event.author).length >= EVENTS_PER_AUTHOR) {
    return null;
  }
  store.put(EVENTS, event.id, event);
  return { event, previous };
}

/** Take in a group member's answer; it may arrive before its event. */
function ingestResponse (store, raw) {
  const response = sanitizeResponse(raw);
  if (!response || !response.groupId || fromFuture(response.updatedAt)) return null;
  const event = getEvent(store, response.eventId);
  if (event && event.groupId !== response.groupId) return null;
  const previous = sanitizeResponse(store.get(RESPONSES, response.id));
  if (previous) {
    if (previous.revision >= response.revision) return null;
  } else if (listResponses(store).filter((r) => r.actor === response.actor).length >= RESPONSES_PER_ACTOR) {
    return null;
  }
  store.put(RESPONSES, response.id, response);
  return response;
}

/** Drop answers for dates more than 90 days gone. Events stay as a record. */
function pruneResponses (store) {
  const cutoff = Date.now() - 90 * DAY_MS;
  const events = new Map(listEvents(store).map((e) => [e.id, e]));
  let removed = 0;
  for (const r of listResponses(store)) {
    const event = events.get(r.eventId);
    const at = r.occurrence !== 'once' ? r.occurrence : (event ? event.endsAt : r.updatedAt);
    if (Date.parse(at) >= cutoff) continue;
    store.del(RESPONSES, r.id);
    removed++;
  }
  return removed;
}

module.exports = {
  TYPE,
  RESPONSE_TYPE,
  EVENT_SHARE,
  RESPONSE_SHARE,
  SYNC_REQUEST,
  EVENTS,
  RESPONSES,
  EVENTS_PER_AUTHOR,
  fail,
  sanitizeEvent,
  sanitizeResponse,
  listEvents,
  getEvent,
  createEvent,
  updateEvent,
  cancelEvent,
  deleteEvent,
  listResponses,
  respond,
  rosterOf,
  buildEventShare,
  buildResponseShare,
  ingestEvent,
  ingestResponse,
  pruneResponses
};
