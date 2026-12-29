'use strict';

/**
 * Contacts: the people an operator deals with, and what they think of them.
 *
 * The list is derived on every read from fellow Federation group members, known
 * Fabric peers, and people added by hand. Only the operator's own decision is
 * stored (standing, name, "added"), one record per owner and person. Standings
 * stay on this node: they are never published or synced. Notes are identity
 * notes (`functions/identityNotes.js`), which have their own sharing.
 */

const crypto = require('crypto');
const { canonicalActor, sanitizeHandle } = require('./localGroups');
const { parseStanding, standingLevel } = require('./contactStanding');

const TYPE = 'Contact';
const COLLECTION = 'contacts';
const CONTACTS_MAX = 2000;
const LOCAL_OWNER = 'local';

function fail (message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function ownerKey (owner) {
  return canonicalActor(owner) || LOCAL_OWNER;
}

function recordId (owner, actor) {
  return 'contact-' + crypto.createHash('sha256').update(owner + ':' + actor).digest('hex').slice(0, 24);
}

/**
 * @param {object} row
 * @returns {object|null}
 */
function sanitizeRecord (row) {
  if (!row || typeof row !== 'object') return null;
  const actor = canonicalActor(row.actor);
  if (!actor) return null;
  let standing = null;
  try { standing = parseStanding(row.standing); } catch (_) { standing = null; }
  const owner = ownerKey(row.owner);
  return {
    '@type': TYPE,
    id: recordId(owner, actor),
    owner,
    actor,
    handle: sanitizeHandle(row.handle),
    standing,
    saved: row.saved === true,
    createdAt: row.createdAt || null,
    updatedAt: row.updatedAt || row.createdAt || null
  };
}

/**
 * Stored decisions of one owner, newest first.
 * @param {object} store
 * @param {object} [opts]
 * @param {string|null} [opts.owner]
 * @param {boolean} [opts.includeLocal] also those made while no identity was unlocked
 * @returns {object[]}
 */
function listRecords (store, opts = {}) {
  if (!store) return [];
  const owner = ownerKey(opts.owner);
  return (store.all(COLLECTION) || []).map(sanitizeRecord).filter((r) => r &&
    (r.owner === owner || (opts.includeLocal === true && r.owner === LOCAL_OWNER)))
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

/**
 * Create or change the owner's record of a person. Absent fields are kept.
 * @param {object} store
 * @param {object} opts
 * @param {string|null} opts.owner
 * @param {*} opts.actor `discord:<id>` or Fabric pubkey
 * @param {number|null} [opts.standing] null clears it
 * @param {string|null} [opts.handle]
 * @param {boolean} [opts.saved]
 * @param {object|null} [opts.previous] the same person's record under another key
 * @returns {object}
 */
function putRecord (store, opts = {}) {
  if (!store) throw fail('Store required', 'UNAVAILABLE');
  const actor = canonicalActor(opts.actor);
  if (!actor) throw fail('actor required (discord:<id> or Fabric pubkey)', 'BAD_REQUEST');
  const owner = ownerKey(opts.owner);
  const id = recordId(owner, actor);
  const own = sanitizeRecord(store.get(COLLECTION, id));
  if (!own && listRecords(store, { owner }).length >= CONTACTS_MAX) throw fail('Too many contacts', 'LIMIT');
  const previous = opts.previous || own || {};
  const now = new Date().toISOString();
  const record = {
    '@type': TYPE,
    id,
    owner,
    actor,
    handle: opts.handle !== undefined ? sanitizeHandle(opts.handle) : (previous.handle || null),
    standing: opts.standing !== undefined
      ? parseStanding(opts.standing)
      : (previous.standing === undefined ? null : previous.standing),
    saved: opts.saved !== undefined ? opts.saved === true : previous.saved === true,
    createdAt: previous.createdAt || now,
    updatedAt: now
  };
  store.put(COLLECTION, id, record);
  return record;
}

/**
 * Forget what the owner stored about a person, under all of their keys.
 * @param {object} store
 * @param {object} opts
 * @param {string|null} opts.owner
 * @param {boolean} [opts.includeLocal]
 * @param {string[]} opts.actors
 * @returns {number} records removed
 */
function forget (store, opts = {}) {
  if (!store) throw fail('Store required', 'UNAVAILABLE');
  const actors = new Set((opts.actors || []).map(canonicalActor).filter(Boolean));
  const rows = listRecords(store, opts).filter((r) => actors.has(r.actor));
  for (const row of rows) store.del(COLLECTION, row.id);
  return rows.length;
}

/**
 * Merge every source into one row per person.
 * @param {object} opts
 * @param {object[]} [opts.records] from `listRecords` (newest first)
 * @param {Array<{ id: string, name: string, members: string[] }>} [opts.groups]
 * @param {object[]} [opts.people] known peers: `{ pubkey, nickname, scHandle, online, connected, ship, statusText }`
 * @param {object[]} [opts.notes] identity notes the viewer may read
 * @param {string|null} [opts.self]
 * @param {function(string): string[]} [opts.keysOf] every key of the same person
 * @param {function(string): (string|null)} [opts.nameOf] fallback display name
 * @param {string} [opts.include] always return a row for this person
 * @returns {object[]}
 */
function buildContacts (opts = {}) {
  const byKey = new Map();
  const rows = [];
  const keysOf = (actor) => {
    const keys = opts.keysOf ? opts.keysOf(actor) : [];
    return Array.from(new Set([actor].concat(keys || []).map(canonicalActor).filter(Boolean)));
  };
  const selfKeys = new Set(opts.self ? keysOf(opts.self) : []);

  const rowFor = (value) => {
    const actor = canonicalActor(value);
    if (!actor || selfKeys.has(actor)) return null;
    let row = byKey.get(actor);
    if (!row) {
      const aliases = keysOf(actor);
      if (aliases.some((k) => selfKeys.has(k))) return null;
      const fabric = aliases.filter((k) => k.indexOf('discord:') !== 0).sort();
      row = {
        '@type': TYPE,
        actor: fabric[0] || aliases[0],
        aliases,
        pubkey: null,
        name: null,
        handle: null,
        scHandle: null,
        sources: [],
        groups: [],
        online: false,
        connected: false,
        ship: null,
        statusText: null,
        standing: null,
        level: null,
        standingUpdatedAt: null,
        saved: false,
        noteCount: 0,
        record: null
      };
      rows.push(row);
      for (const key of aliases) byKey.set(key, row);
    }
    // Compressed keys resolve names and profiles; keep one when we have seen it.
    if (/^0[23][0-9a-f]{64}$/i.test(String(value)) && !row.pubkey) row.pubkey = String(value).toLowerCase();
    return row;
  };
  const source = (row, name) => { if (!row.sources.includes(name)) row.sources.push(name); };

  for (const group of opts.groups || []) {
    for (const member of (group && group.members) || []) {
      const row = rowFor(member);
      if (!row) continue;
      source(row, 'group');
      if (!row.groups.some((g) => g.id === group.id)) row.groups.push({ id: group.id, name: group.name || group.id });
    }
  }
  for (const person of opts.people || []) {
    const row = person && rowFor(person.pubkey);
    if (!row) continue;
    source(row, 'peer');
    row.name = row.name || sanitizeHandle(person.nickname);
    row.scHandle = row.scHandle || sanitizeHandle(person.scHandle);
    row.online = row.online || person.online === true;
    row.connected = row.connected || person.connected === true;
    row.ship = row.ship || person.ship || null;
    row.statusText = row.statusText || person.statusText || null;
  }
  for (const record of opts.records || []) {
    const row = rowFor(record.actor);
    if (!row || row.record) continue; // newest first: the first one wins
    row.record = record;
    row.handle = record.handle;
    row.standing = record.standing;
    row.standingUpdatedAt = record.standing === null ? null : record.updatedAt;
    row.saved = record.saved;
  }
  if (opts.include) rowFor(opts.include);

  for (const note of opts.notes || []) {
    const row = byKey.get(canonicalActor(note && note.subject));
    if (row) row.noteCount += 1;
  }

  const included = opts.include ? byKey.get(canonicalActor(opts.include)) : null;
  return rows.filter((row) => row === included || row.sources.length || row.saved || row.standing !== null)
    .map((row) => {
      if (row.saved || (!row.sources.length && row.standing !== null)) row.sources.push('saved');
      if (!row.name && opts.nameOf) {
        for (const key of (row.pubkey ? [row.pubkey] : []).concat(row.aliases)) {
          row.name = sanitizeHandle(opts.nameOf(key));
          if (row.name) break;
        }
      }
      row.name = row.handle || row.name || row.scHandle || null;
      const level = standingLevel(row.standing);
      row.level = level ? level.key : null;
      delete row.record;
      return row;
    })
    .sort((a, b) => String(a.name || '\uffff' + a.actor).localeCompare(String(b.name || '\uffff' + b.actor)));
}

module.exports = {
  TYPE,
  COLLECTION,
  CONTACTS_MAX,
  LOCAL_OWNER,
  sanitizeRecord,
  listRecords,
  putRecord,
  forget,
  buildContacts
};
