'use strict';

/**
 * Intelligence records — location bookmarks, contact reports, and intel notes.
 *
 * Every record is private to this node (register Store collection `intel`)
 * until its author shares it with a Federation group as `IntelShare` (not
 * frozen into genesis `messageTypes`, like `NoteShare`). Group members ingest
 * the share; the higher revision wins, and a `retracted` share removes it.
 *
 * Kinds:
 * - `bookmark` — a place worth coming back to: a catalog location and/or the
 *   coordinates the game copies with `/showlocation`, plus category and tags.
 * - `report` — a contact report: who or what was seen, where, when, how many,
 *   how dangerous. Reports go stale (`expiresAt`, default 2 h after the sighting).
 * - `note` — free-form intel on a location, RSI handle, org, or ship.
 */

const crypto = require('crypto');
const locationReports = require('./locationReports');

const TYPE = 'IntelRecord';
const SHARE_TYPE = 'IntelShare';
const BUNDLE_TYPE = 'IntelBundle';
const COLLECTION = 'intel';

const KINDS = ['bookmark', 'report', 'note'];
const THREATS = ['none', 'low', 'medium', 'high', 'critical'];
const SUBJECT_KINDS = ['rsi', 'org', 'ship', 'actor'];

const CATEGORIES = {
  bookmark: [
    'landing', 'outpost', 'cave', 'derelict', 'wreck', 'bunker', 'mining',
    'salvage', 'trade', 'refuel', 'hideout', 'ambush', 'landmark', 'other'
  ],
  report: [
    'hostile', 'pirate', 'interdiction', 'blockade', 'camping', 'friendly',
    'neutral', 'security', 'other'
  ],
  note: ['general', 'person', 'org', 'location', 'ship', 'trade', 'other']
};

const TITLE_MAX = 120;
const BODY_MAX = 4000;
const TAG_MAX = 32;
const TAGS_MAX = 12;
const SUBJECTS_MAX = 24;
const SHIPS_MAX = 24;
const RECORDS_MAX = 5000;
const IMPORT_MAX = 1000;
const REPORT_TTL_MS = 2 * 60 * 60 * 1000;
const REPORT_TTL_MAX_MS = 30 * 24 * 60 * 60 * 1000;
/** Game coordinates are metres; anything past this is not a real position. */
const COORD_LIMIT = 1e15;
/** Fields that only change this node's view of a record. */
const LOCAL_FIELDS = ['pinned', 'archived'];

function fail (message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function sha256Hex (s) {
  return crypto.createHash('sha256').update(String(s)).digest('hex');
}

function clip (value, max) {
  const s = String(value == null ? '' : value).trim().slice(0, max);
  return s || null;
}

function isoOrNull (value) {
  if (value == null || value === '') return null;
  const d = new Date(typeof value === 'number' ? value : String(value));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function sanitizeKind (value) {
  const k = String(value || '').trim().toLowerCase();
  return KINDS.includes(k) ? k : null;
}

function sanitizeThreat (value) {
  const t = String(value == null ? '' : value).trim().toLowerCase();
  return THREATS.includes(t) ? t : 'none';
}

function threatRank (value) {
  const i = THREATS.indexOf(String(value || '').toLowerCase());
  return i < 0 ? 0 : i;
}

function sanitizeCategory (kind, value) {
  const list = CATEGORIES[kind] || [];
  const c = String(value == null ? '' : value).trim().toLowerCase();
  if (list.includes(c)) return c;
  if (c && list.includes('other')) return 'other';
  return list[0] || null;
}

function sanitizeTags (value) {
  const raw = Array.isArray(value)
    ? value
    : String(value == null ? '' : value).split(/[,#\n]+/);
  const out = [];
  for (const t of raw) {
    const tag = String(t == null ? '' : t).trim().toLowerCase()
      .replace(/\s+/g, '-')
      .replace(/[^a-z0-9_.-]/g, '')
      .slice(0, TAG_MAX);
    if (tag && !out.includes(tag)) out.push(tag);
    if (out.length >= TAGS_MAX) break;
  }
  return out;
}

/**
 * RSI handles and org SIDs as players type them: `@Handle`, `[SID]`, or a
 * `kind:id` pair (`rsi:Handle`, `org:SID`, `ship:Cutlass Black`).
 * @param {*} value string (comma / newline separated) or array of strings / objects
 * @returns {Array<{kind: string, id: string, label: string}>}
 */
function sanitizeSubjects (value) {
  const raw = Array.isArray(value)
    ? value
    : String(value == null ? '' : value).split(/[,\n]+/);
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    let kind = null;
    let id = null;
    let label = null;
    if (item && typeof item === 'object') {
      kind = String(item.kind || '').trim().toLowerCase();
      id = String(item.id || '').trim();
      label = clip(item.label, TITLE_MAX);
    } else {
      const s = String(item == null ? '' : item).trim();
      if (!s) continue;
      const pair = s.match(/^([a-z]+):(.+)$/i);
      const bracket = s.match(/^\[([A-Za-z0-9_-]+)\]$/);
      if (pair && SUBJECT_KINDS.includes(pair[1].toLowerCase())) {
        kind = pair[1].toLowerCase();
        id = pair[2].trim();
      } else if (bracket) {
        kind = 'org';
        id = bracket[1];
      } else if (s[0] === '@') {
        kind = 'rsi';
        id = s.slice(1).trim();
      } else {
        kind = 'rsi';
        id = s;
      }
    }
    if (!SUBJECT_KINDS.includes(kind)) continue;
    if (kind === 'rsi') id = id.replace(/[^A-Za-z0-9_-]/g, '');
    if (kind === 'org') id = id.replace(/[^A-Za-z0-9_-]/g, '').toUpperCase();
    id = String(id || '').slice(0, TITLE_MAX);
    if (!id) continue;
    const key = kind + ':' + id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind, id, label: label || id });
    if (out.length >= SUBJECTS_MAX) break;
  }
  return out;
}

function sanitizeShips (value) {
  const raw = Array.isArray(value)
    ? value
    : String(value == null ? '' : value).split(/[,\n]+/);
  const out = [];
  for (const s of raw) {
    const name = clip(s && typeof s === 'object' ? (s.name || s.slug) : s, 80);
    if (name && !out.includes(name)) out.push(name);
    if (out.length >= SHIPS_MAX) break;
  }
  return out;
}

function finite (n) {
  const v = Number(n);
  return Number.isFinite(v) && Math.abs(v) < COORD_LIMIT ? v : null;
}

/**
 * Parse what `/showlocation` copies to the clipboard
 * (`Coordinates: x:-18962176011.73 y:-2664968564.00 z:4469.00`), plus the
 * looser forms players paste (`x: 1, y: 2, z: 3`, `1 2 3`). An optional
 * `Zone:` / `Location:` token is kept for resolving the parent place.
 * @param {*} text
 * @returns {{x: number, y: number, z: number, zone: (string|null)}|null}
 */
function parseCoordinates (text) {
  if (text == null) return null;
  if (typeof text === 'object') {
    const x = finite(text.x);
    const y = finite(text.y);
    const z = finite(text.z);
    if (x == null || y == null || z == null) return null;
    return { x, y, z, zone: clip(text.zone, 120) };
  }
  const s = String(text).slice(0, 2000);
  const num = '(-?\\d+(?:\\.\\d+)?(?:e[+-]?\\d+)?)';
  const labelled = ['x', 'y', 'z'].map((axis) => {
    const m = s.match(new RegExp('(?:^|[^a-z])' + axis + '\\s*[:=]\\s*' + num, 'i'));
    return m ? finite(m[1]) : null;
  });
  let coords = null;
  if (labelled.every((v) => v != null)) {
    coords = { x: labelled[0], y: labelled[1], z: labelled[2] };
  } else {
    const nums = s.replace(/[a-z]+\s*:/gi, ' ').match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi) || [];
    if (nums.length === 3) {
      const [x, y, z] = nums.map(finite);
      if (x != null && y != null && z != null) coords = { x, y, z };
    }
  }
  if (!coords) return null;
  const zone = s.match(/(?:zone|location|container)\s*[:=]\s*([A-Za-z0-9_\-.]+)/i);
  coords.zone = zone ? clip(zone[1], 120) : null;
  return coords;
}

/**
 * Straight-line distance in metres between two coordinate triples.
 * @param {object|null} a
 * @param {object|null} b
 * @returns {number|null}
 */
function distanceMeters (a, b) {
  if (!a || !b) return null;
  const dx = Number(a.x) - Number(b.x);
  const dy = Number(a.y) - Number(b.y);
  const dz = Number(a.z) - Number(b.z);
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  return Number.isFinite(d) ? d : null;
}

/**
 * Human distance: m, km, Mm, Gm (as the game's own HUD scales it).
 * @param {number|null} meters
 * @returns {string}
 */
function formatDistance (meters) {
  if (meters == null || !Number.isFinite(meters)) return '';
  const m = Math.abs(meters);
  if (m < 1000) return `${Math.round(m)} m`;
  if (m < 1e6) return `${(m / 1e3).toFixed(m < 1e4 ? 2 : 1)} km`;
  if (m < 1e9) return `${(m / 1e6).toFixed(2)} Mm`;
  return `${(m / 1e9).toFixed(2)} Gm`;
}

/**
 * Format coordinates the way `/showlocation` writes them, for copying back.
 * @param {object|null} c
 * @returns {string}
 */
function formatCoordinates (c) {
  if (!c) return '';
  const f = (v) => Number(v).toFixed(3);
  return `Coordinates: x:${f(c.x)} y:${f(c.y)} z:${f(c.z)}`;
}

function sanitizeLocation (value) {
  if (!value) return null;
  const place = locationReports.compactPlace(value);
  if (!place) return null;
  return {
    slug: place.slug,
    name: place.name || place.slug,
    system: place.system || null,
    type: place.type || null
  };
}

/**
 * @param {object} row
 * @returns {object|null}
 */
function sanitizeRecord (row) {
  if (!row || typeof row !== 'object') return null;
  const id = clip(row.id, 64);
  const kind = sanitizeKind(row.kind);
  if (!id || !kind) return null;
  const location = sanitizeLocation(row.location);
  const coords = parseCoordinates(row.coords);
  const title = clip(row.title, TITLE_MAX) ||
    (location && location.name) || null;
  const body = clip(row.body, BODY_MAX);
  if (!title && !body) return null;
  const rec = {
    '@type': TYPE,
    id,
    kind,
    title: title || (body ? body.slice(0, 60) : ''),
    body: body || '',
    category: sanitizeCategory(kind, row.category),
    tags: sanitizeTags(row.tags),
    threat: sanitizeThreat(row.threat),
    location,
    coords,
    subjects: sanitizeSubjects(row.subjects),
    author: row.author != null ? String(row.author) : 'local',
    authorHandle: clip(row.authorHandle, 80),
    createdAt: isoOrNull(row.createdAt),
    updatedAt: isoOrNull(row.updatedAt) || isoOrNull(row.createdAt),
    revision: Math.max(1, Number(row.revision) || 1),
    visibility: row.visibility === 'group' ? 'group' : 'private',
    shareGroupId: row.shareGroupId ? String(row.shareGroupId) : null,
    sharedAt: isoOrNull(row.sharedAt),
    inbound: row.inbound === true,
    pinned: row.pinned === true,
    archived: row.archived === true
  };
  if (kind === 'report') {
    rec.observedAt = isoOrNull(row.observedAt) || rec.createdAt;
    rec.expiresAt = isoOrNull(row.expiresAt);
    rec.count = Math.max(0, Math.min(999, Math.floor(Number(row.count) || 0))) || null;
    rec.ships = sanitizeShips(row.ships);
  }
  return rec;
}

function reportExpiry (observedAt, opts = {}) {
  if (opts.expiresAt) {
    const iso = isoOrNull(opts.expiresAt);
    if (iso) return iso;
  }
  let ttl = REPORT_TTL_MS;
  if (opts.ttlMinutes != null && Number.isFinite(Number(opts.ttlMinutes))) {
    ttl = Math.max(60 * 1000, Math.min(REPORT_TTL_MAX_MS, Number(opts.ttlMinutes) * 60 * 1000));
  }
  const base = new Date(observedAt || Date.now()).getTime();
  return new Date(base + ttl).toISOString();
}

/**
 * Whether a report is still current (bookmarks and notes never expire).
 * @param {object} rec
 * @param {number} [now]
 * @returns {boolean}
 */
function isActive (rec, now) {
  if (!rec || rec.archived) return false;
  if (rec.kind !== 'report') return true;
  if (!rec.expiresAt) return true;
  return new Date(rec.expiresAt).getTime() > (now || Date.now());
}

/**
 * Whether a viewer may read this record (hosted / shared-LAN privacy).
 * @param {object|null} rec
 * @param {string|null} viewer
 * @param {string[]|Set<string>} [groupIds]
 * @returns {boolean}
 */
function recordVisibleTo (rec, viewer, groupIds) {
  if (!rec || !viewer) return false;
  if (String(rec.author) === String(viewer)) return true;
  const groups = groupIds instanceof Set ? groupIds : new Set(groupIds || []);
  return rec.visibility === 'group' && !!rec.shareGroupId && groups.has(rec.shareGroupId);
}

function haystack (rec) {
  return [
    rec.title, rec.body, rec.category, rec.authorHandle,
    rec.location && rec.location.name, rec.location && rec.location.slug,
    rec.location && rec.location.system,
    (rec.tags || []).join(' '),
    (rec.subjects || []).map((s) => s.kind + ':' + s.id + ' ' + s.label).join(' '),
    (rec.ships || []).join(' ')
  ].filter(Boolean).join(' ').toLowerCase();
}

/**
 * @param {object} store
 * @param {object} [opts]
 * @param {string} [opts.kind]
 * @param {string} [opts.location] catalog slug (or name)
 * @param {string} [opts.system]
 * @param {string} [opts.tag]
 * @param {string} [opts.category]
 * @param {string} [opts.subject] `rsi:Handle`, `org:SID`, `@Handle`, `[SID]`
 * @param {string} [opts.minThreat]
 * @param {string} [opts.q]
 * @param {boolean} [opts.active] only current (unexpired, not archived)
 * @param {boolean} [opts.includeArchived]
 * @param {string} [opts.groupId]
 * @param {boolean} [opts.enforcePrivacy]
 * @param {string} [opts.viewer]
 * @param {string[]} [opts.groupIds]
 * @param {number} [opts.limit]
 * @returns {object[]}
 */
function listRecords (store, opts = {}) {
  if (!store) return [];
  let rows = (store.all(COLLECTION) || []).map(sanitizeRecord).filter(Boolean);
  const kind = sanitizeKind(opts.kind);
  if (kind) rows = rows.filter((r) => r.kind === kind);
  if (opts.location) {
    const place = sanitizeLocation(opts.location);
    const slug = place ? place.slug : String(opts.location).toLowerCase();
    rows = rows.filter((r) => r.location && r.location.slug === slug);
  }
  if (opts.system) {
    const sys = String(opts.system).toLowerCase().replace(/\s+system$/, '');
    rows = rows.filter((r) => r.location && String(r.location.system || '')
      .toLowerCase().replace(/\s+system$/, '') === sys);
  }
  if (opts.tag) {
    const tag = sanitizeTags([opts.tag])[0];
    if (tag) rows = rows.filter((r) => r.tags.includes(tag));
  }
  if (opts.category) {
    const c = String(opts.category).toLowerCase();
    rows = rows.filter((r) => r.category === c);
  }
  if (opts.subject) {
    const want = sanitizeSubjects([opts.subject])[0];
    if (want) {
      rows = rows.filter((r) => r.subjects.some((s) =>
        s.kind === want.kind && s.id.toLowerCase() === want.id.toLowerCase()));
    }
  }
  if (opts.minThreat) {
    const min = threatRank(opts.minThreat);
    rows = rows.filter((r) => threatRank(r.threat) >= min);
  }
  if (opts.groupId) rows = rows.filter((r) => r.shareGroupId === String(opts.groupId));
  if (opts.q) {
    const terms = String(opts.q).toLowerCase().split(/\s+/).filter(Boolean);
    rows = rows.filter((r) => {
      const h = haystack(r);
      return terms.every((t) => h.includes(t));
    });
  }
  const now = Date.now();
  if (opts.active) rows = rows.filter((r) => isActive(r, now));
  else if (!opts.includeArchived) rows = rows.filter((r) => !r.archived);
  if (opts.enforcePrivacy) {
    if (!opts.viewer) return [];
    rows = rows.filter((r) => recordVisibleTo(r, opts.viewer, opts.groupIds));
  }
  rows.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const ta = a.kind === 'report' ? (a.observedAt || a.updatedAt) : a.updatedAt;
    const tb = b.kind === 'report' ? (b.observedAt || b.updatedAt) : b.updatedAt;
    return String(tb || '').localeCompare(String(ta || ''));
  });
  const limit = Number(opts.limit);
  return Number.isFinite(limit) && limit > 0 ? rows.slice(0, limit) : rows;
}

/**
 * @param {object} store
 * @param {string} id
 * @returns {object|null}
 */
function getRecord (store, id) {
  if (!store || !id) return null;
  return sanitizeRecord(store.get(COLLECTION, String(id)));
}

function applyFields (rec, opts, kind) {
  if (opts.title !== undefined) rec.title = clip(opts.title, TITLE_MAX);
  if (opts.body !== undefined) rec.body = clip(opts.body, BODY_MAX) || '';
  if (opts.category !== undefined) rec.category = sanitizeCategory(kind, opts.category);
  if (opts.tags !== undefined) rec.tags = sanitizeTags(opts.tags);
  if (opts.threat !== undefined) rec.threat = sanitizeThreat(opts.threat);
  if (opts.subjects !== undefined) rec.subjects = sanitizeSubjects(opts.subjects);
  if (opts.pinned !== undefined) rec.pinned = opts.pinned === true;
  if (opts.archived !== undefined) rec.archived = opts.archived === true;
  if (opts.coords !== undefined || opts.coordinates !== undefined) {
    const raw = opts.coords !== undefined ? opts.coords : opts.coordinates;
    if (raw == null || raw === '') {
      rec.coords = null;
    } else {
      const c = parseCoordinates(raw);
      if (!c) throw fail('coordinates not recognized (paste /showlocation output)', 'BAD_REQUEST');
      rec.coords = c;
    }
  }
  if (opts.location !== undefined) {
    if (opts.location == null || opts.location === '') rec.location = null;
    else rec.location = sanitizeLocation(opts.location);
  }
  // A pasted /showlocation zone can name the parent place when none was picked.
  if (!rec.location && rec.coords && rec.coords.zone) {
    rec.location = sanitizeLocation(rec.coords.zone);
  }
  if (kind === 'report') {
    if (opts.count !== undefined) {
      rec.count = Math.max(0, Math.min(999, Math.floor(Number(opts.count) || 0))) || null;
    }
    if (opts.ships !== undefined) rec.ships = sanitizeShips(opts.ships);
    if (opts.observedAt !== undefined) rec.observedAt = isoOrNull(opts.observedAt) || rec.observedAt;
    if (opts.expiresAt !== undefined || opts.ttlMinutes !== undefined) {
      rec.expiresAt = reportExpiry(rec.observedAt, opts);
    }
  }
  if (!rec.title) rec.title = (rec.location && rec.location.name) || (rec.body ? rec.body.slice(0, 60) : null);
  if (!rec.title) throw fail('title, location, or body required', 'BAD_REQUEST');
  if (kind === 'bookmark' && !rec.location && !rec.coords) {
    throw fail('bookmark needs a location or coordinates', 'BAD_REQUEST');
  }
}

/**
 * @param {object} store
 * @param {object} opts
 * @param {string} opts.kind `bookmark` | `report` | `note`
 * @param {string} [opts.author]
 * @returns {object}
 */
function createRecord (store, opts = {}) {
  if (!store) throw fail('Store required', 'UNAVAILABLE');
  const kind = sanitizeKind(opts.kind);
  if (!kind) throw fail('kind must be bookmark, report, or note', 'BAD_REQUEST');
  if ((store.count ? store.count(COLLECTION) : (store.all(COLLECTION) || []).length) >= RECORDS_MAX) {
    throw fail('Too many intel records', 'LIMIT');
  }
  const now = new Date().toISOString();
  const author = opts.author ? String(opts.author) : 'local';
  const id = 'intel-' + sha256Hex(author + ':' + kind + ':' + now + ':' +
    crypto.randomBytes(8).toString('hex')).slice(0, 16);
  const rec = {
    '@type': TYPE,
    id,
    kind,
    title: null,
    body: '',
    category: sanitizeCategory(kind, null),
    tags: [],
    threat: 'none',
    location: null,
    coords: null,
    subjects: [],
    author,
    authorHandle: clip(opts.authorHandle, 80),
    createdAt: now,
    updatedAt: now,
    revision: 1,
    visibility: 'private',
    shareGroupId: null,
    sharedAt: null,
    inbound: false,
    pinned: false,
    archived: false
  };
  if (kind === 'report') {
    rec.observedAt = isoOrNull(opts.observedAt) || now;
    rec.count = null;
    rec.ships = [];
    rec.expiresAt = reportExpiry(rec.observedAt, opts);
  }
  applyFields(rec, Object.assign({}, opts, { kind: undefined }), kind);
  const clean = sanitizeRecord(rec);
  store.put(COLLECTION, id, clean);
  return clean;
}

/**
 * @param {object} store
 * @param {string} id
 * @param {object} opts
 * @returns {object}
 */
function updateRecord (store, id, opts = {}) {
  const rec = getRecord(store, id);
  if (!rec) throw fail('Intel record not found', 'NOT_FOUND');
  applyFields(rec, opts, rec.kind);
  // Pin / archive are this node's view state: they never bump the revision,
  // so the author's next shared revision still wins on group members.
  const keys = Object.keys(opts || {}).filter((k) => opts[k] !== undefined);
  const localOnly = keys.length > 0 && keys.every((k) => LOCAL_FIELDS.includes(k));
  if (!localOnly) {
    rec.updatedAt = new Date().toISOString();
    rec.revision = (Number(rec.revision) || 1) + 1;
  }
  const clean = sanitizeRecord(rec);
  store.put(COLLECTION, rec.id, clean);
  return clean;
}

/**
 * Remove a record from this node.
 * @param {object} store
 * @param {string} id
 * @returns {object} the removed record
 */
function deleteRecord (store, id) {
  const rec = getRecord(store, id);
  if (!rec) throw fail('Intel record not found', 'NOT_FOUND');
  store.del(COLLECTION, rec.id);
  return rec;
}

/**
 * @param {object} store
 * @param {string} id
 * @param {object} opts
 * @param {string} opts.groupId
 * @returns {object}
 */
function markShared (store, id, opts = {}) {
  const rec = getRecord(store, id);
  if (!rec) throw fail('Intel record not found', 'NOT_FOUND');
  const groupId = String(opts.groupId || '').trim();
  if (!groupId) throw fail('groupId required', 'BAD_REQUEST');
  rec.visibility = 'group';
  rec.shareGroupId = groupId;
  rec.sharedAt = new Date().toISOString();
  store.put(COLLECTION, rec.id, rec);
  return rec;
}

/**
 * Wire payload for `IntelShare` (group-scoped `GroupShare` object).
 * @param {object} rec
 * @param {object} [opts]
 * @param {string} [opts.author]
 * @param {string} [opts.groupId]
 * @param {boolean} [opts.retracted]
 * @returns {object}
 */
function buildSharePayload (rec, opts = {}) {
  const payload = {
    type: SHARE_TYPE,
    '@type': SHARE_TYPE,
    intelId: rec.id,
    kind: rec.kind,
    revision: rec.revision,
    groupId: opts.groupId || rec.shareGroupId,
    author: opts.author || rec.author,
    authorHandle: rec.authorHandle || null,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt
  };
  if (opts.retracted === true) {
    payload.retracted = true;
    payload.revision = (Number(rec.revision) || 1) + 1;
    return payload;
  }
  Object.assign(payload, {
    title: rec.title,
    body: rec.body,
    category: rec.category,
    tags: rec.tags,
    threat: rec.threat,
    location: rec.location,
    coords: rec.coords,
    subjects: rec.subjects
  });
  if (rec.kind === 'report') {
    Object.assign(payload, {
      observedAt: rec.observedAt,
      expiresAt: rec.expiresAt,
      count: rec.count,
      ships: rec.ships
    });
  }
  return payload;
}

/**
 * Upsert (or retract) a record received from a group share. Higher revision
 * wins; only the original author may change or retract a record.
 * @param {object} store
 * @param {object} object
 * @param {string} [source] signer / actor of the frame
 * @returns {{record: (object|null), retracted: boolean}|null}
 */
function ingestShare (store, object, source) {
  if (!store) return null;
  const raw = object && object.object != null ? object.object : object;
  if (!raw || typeof raw !== 'object') return null;
  const id = clip(raw.intelId || raw.id, 64);
  if (!id || !/^intel-[a-f0-9]{8,64}$/.test(id)) return null;
  const revision = Math.max(1, Number(raw.revision) || 1);
  const prev = getRecord(store, id);
  const author = String(raw.author || source || 'peer');
  // Only the original author may change or retract a record.
  if (prev && prev.author !== author) return { record: prev, retracted: false };
  if (prev && Number(prev.revision || 0) >= revision) return { record: prev, retracted: false };
  if (raw.retracted === true) {
    if (prev) store.del(COLLECTION, id);
    return { record: prev, retracted: true };
  }
  const now = new Date().toISOString();
  const rec = sanitizeRecord({
    id,
    kind: raw.kind,
    title: raw.title,
    body: raw.body,
    category: raw.category,
    tags: raw.tags,
    threat: raw.threat,
    location: raw.location,
    coords: raw.coords,
    subjects: raw.subjects,
    observedAt: raw.observedAt,
    expiresAt: raw.expiresAt,
    count: raw.count,
    ships: raw.ships,
    author,
    authorHandle: raw.authorHandle,
    createdAt: raw.createdAt || (prev && prev.createdAt) || now,
    updatedAt: raw.updatedAt || now,
    revision,
    visibility: 'group',
    shareGroupId: raw.groupId ? String(raw.groupId) : (prev && prev.shareGroupId) || null,
    sharedAt: now,
    inbound: true,
    pinned: prev ? prev.pinned : false,
    archived: prev ? prev.archived : false
  });
  if (!rec) return null;
  store.put(COLLECTION, id, rec);
  return { record: rec, retracted: false };
}

/**
 * Records with coordinates nearest to a point (same system when known).
 * @param {object} store
 * @param {object} point coordinates or a record with `coords`
 * @param {object} [opts]
 * @param {number} [opts.limit]
 * @param {string} [opts.excludeId]
 * @param {string} [opts.system]
 * @returns {Array<object>} records with `distanceMeters` and `distance`
 */
function nearest (store, point, opts = {}) {
  const origin = point && point.coords ? point.coords : parseCoordinates(point);
  if (!origin) return [];
  const sys = opts.system ? String(opts.system).toLowerCase() : null;
  const rows = listRecords(store, { active: true })
    .filter((r) => r.coords && r.id !== opts.excludeId)
    .filter((r) => !sys || !r.location || !r.location.system ||
      String(r.location.system).toLowerCase() === sys)
    .map((r) => {
      const d = distanceMeters(origin, r.coords);
      return Object.assign({}, r, { distanceMeters: d, distance: formatDistance(d) });
    })
    .filter((r) => r.distanceMeters != null)
    .sort((a, b) => a.distanceMeters - b.distanceMeters);
  return rows.slice(0, Math.max(1, Math.min(50, Number(opts.limit) || 10)));
}

/**
 * Location page rollup: bookmarks, current reports, notes, top threat.
 * @param {object} store
 * @param {string} slug
 * @param {object} [opts] privacy options forwarded to listRecords
 * @returns {object}
 */
function summarizeLocation (store, slug, opts = {}) {
  const rows = listRecords(store, Object.assign({}, opts, { location: slug, active: true }));
  const bookmarks = rows.filter((r) => r.kind === 'bookmark');
  const reports = rows.filter((r) => r.kind === 'report');
  const notes = rows.filter((r) => r.kind === 'note');
  let threat = 'none';
  for (const r of reports) if (threatRank(r.threat) > threatRank(threat)) threat = r.threat;
  return { bookmarks, reports, notes, threat, total: rows.length };
}

/**
 * Current threat board: active reports, worst and newest first, plus a
 * per-location rollup.
 * @param {object} store
 * @param {object} [opts] privacy options forwarded to listRecords
 * @returns {object}
 */
function threatBoard (store, opts = {}) {
  const reports = listRecords(store, Object.assign({}, opts, { kind: 'report', active: true }))
    .sort((a, b) => (threatRank(b.threat) - threatRank(a.threat)) ||
      String(b.observedAt || '').localeCompare(String(a.observedAt || '')));
  const byLocation = new Map();
  for (const r of reports) {
    const key = r.location ? r.location.slug : '__unknown__';
    const row = byLocation.get(key) || {
      location: r.location || null,
      reports: 0,
      contacts: 0,
      threat: 'none',
      lastSeen: null
    };
    row.reports += 1;
    row.contacts += r.count || 1;
    if (threatRank(r.threat) > threatRank(row.threat)) row.threat = r.threat;
    if (!row.lastSeen || String(r.observedAt) > String(row.lastSeen)) row.lastSeen = r.observedAt;
    byLocation.set(key, row);
  }
  const locations = [...byLocation.values()].sort((a, b) =>
    (threatRank(b.threat) - threatRank(a.threat)) || (b.reports - a.reports));
  return { reports, locations };
}

/**
 * Portable bundle of records (backup or hand-off to another node).
 * @param {object} store
 * @param {object} [opts] filters forwarded to listRecords
 * @returns {object}
 */
function exportBundle (store, opts = {}) {
  const records = listRecords(store, Object.assign({ includeArchived: true }, opts))
    .map((r) => {
      const out = Object.assign({}, r);
      delete out.inbound;
      delete out.sharedAt;
      return out;
    });
  return {
    '@type': BUNDLE_TYPE,
    version: 1,
    exportedAt: new Date().toISOString(),
    records
  };
}

/**
 * Import a bundle. Imported records become private records of `author`
 * (fresh ids, so an import never overwrites or claims someone else's share).
 * @param {object} store
 * @param {object|object[]} bundle
 * @param {object} [opts]
 * @param {string} [opts.author]
 * @returns {{imported: number, skipped: number, records: object[]}}
 */
function importBundle (store, bundle, opts = {}) {
  const list = Array.isArray(bundle) ? bundle : (bundle && Array.isArray(bundle.records) ? bundle.records : null);
  if (!list) throw fail('bundle.records required', 'BAD_REQUEST');
  if (list.length > IMPORT_MAX) throw fail(`At most ${IMPORT_MAX} records per import`, 'LIMIT');
  const records = [];
  let skipped = 0;
  for (const row of list) {
    if (!row || typeof row !== 'object' || !sanitizeKind(row.kind)) { skipped++; continue; }
    try {
      const rec = createRecord(store, {
        kind: row.kind,
        title: row.title,
        body: row.body,
        category: row.category,
        tags: row.tags,
        threat: row.threat,
        location: row.location || undefined,
        coords: row.coords || undefined,
        subjects: row.subjects,
        observedAt: row.observedAt,
        expiresAt: row.expiresAt,
        count: row.count,
        ships: row.ships,
        author: opts.author,
        authorHandle: opts.authorHandle
      });
      if (row.pinned === true || row.archived === true) {
        records.push(updateRecord(store, rec.id, { pinned: row.pinned === true, archived: row.archived === true }));
      } else {
        records.push(rec);
      }
    } catch (e) {
      if (e && e.code === 'LIMIT') throw e;
      skipped++;
    }
  }
  return { imported: records.length, skipped, records };
}

/**
 * Drop expired reports older than `olderThanMs` past expiry (default 7 days)
 * that nobody pinned. Bookmarks and notes are never pruned.
 * @param {object} store
 * @param {object} [opts]
 * @param {number} [opts.olderThanMs]
 * @returns {number} removed count
 */
function pruneExpired (store, opts = {}) {
  if (!store) return 0;
  const grace = Number.isFinite(Number(opts.olderThanMs)) ? Number(opts.olderThanMs) : 7 * 24 * 60 * 60 * 1000;
  const cutoff = Date.now() - grace;
  let removed = 0;
  for (const raw of store.all(COLLECTION) || []) {
    const r = sanitizeRecord(raw);
    if (!r || r.kind !== 'report' || r.pinned || !r.expiresAt) continue;
    if (new Date(r.expiresAt).getTime() < cutoff) {
      store.del(COLLECTION, r.id);
      removed++;
    }
  }
  return removed;
}

module.exports = {
  TYPE,
  SHARE_TYPE,
  BUNDLE_TYPE,
  COLLECTION,
  KINDS,
  THREATS,
  CATEGORIES,
  SUBJECT_KINDS,
  REPORT_TTL_MS,
  LOCAL_FIELDS,
  parseCoordinates,
  formatCoordinates,
  distanceMeters,
  formatDistance,
  sanitizeSubjects,
  sanitizeTags,
  sanitizeRecord,
  threatRank,
  isActive,
  recordVisibleTo,
  listRecords,
  getRecord,
  createRecord,
  updateRecord,
  deleteRecord,
  markShared,
  buildSharePayload,
  ingestShare,
  nearest,
  summarizeLocation,
  threatBoard,
  exportBundle,
  importBundle,
  pruneExpired
};
