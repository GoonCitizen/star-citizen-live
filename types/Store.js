'use strict';

/**
 * Store — keyed-collection persistence for the mission register + groups.
 *
 * Composes `@fabric/core` {@link Store} (`this.fabric`). Named collections are
 * stored at Fabric paths `/collections/<name>`, readable with `fabric.get`.
 * Writes go to the Fabric Store's Level database directly: `fabric.set` keeps
 * every value it was ever given in memory, which for whole-collection writes
 * leaked the collection's size on each `put`. The sync façade (`get` / `put` / `all` / `count` /
 * `del`) keeps MissionManager / GroupManager simple.
 *
 * Data lives under the named store root `stores/gooncitizen/` (Hub-style);
 * the register LevelDB is `stores/gooncitizen/register`.
 *
 * Call `await store.start()` before reads that must see prior sessions, and
 * `await store.stop()` on shutdown so pending writes flush.
 *
 * Memory-only when `path` is null (tests) — no Fabric Store is constructed.
 */

const fs = require('fs');
const path = require('path');

const COLLECTIONS = [
  'missions', 'applications', 'claims', 'validations', 'audit',
  'groups', 'groupapplications', 'groupaudit',
  'groupsidechains', // per-group Statechain STATE + JOURNAL (functions/groupStatechain.js)
  'groupinvites', // FederationContractInvite rows (survive restart)
  'groupchanges', // applied GroupChange dedupe / history
  'groupchangeproposals', // pending GroupChangeProposal + votes (k-of-n adopt)
  'groupfederations', // every named-federation descriptor a group's wallet has had (services/GroupWallets.js)
  'groupwithdrawals', // federation withdrawal requests + signatures (services/GroupWallets.js)
  'contractmessages', // ARC multi-origin GroupChat/GroupChange fold (@fabric/core contractMessageAccumulate)
  'contractmessagecommits', // ARC 2PC sidecar (received/receipt; does not alter tip digest)
  'settings', // operator settings records { id: key, value } (functions/settingsStore.js)
  'snapshots', // screenshot metadata { id, ts, file, bytes, width, height } (services/SnapshotManager.js)
  'chatmessages', // Hub-style ChatMessage records (services/ChatManager.js)
  'missionbroadcasts', // peer mission offers (Broadcast → Accept / Ignore)
  'inbox', // unified browseable register / gossip inbox (functions/registerInbox.js)
  'fleets', // Starjump / FleetViewer personal fleets (functions/starjumpFleet.js)
  'localgroups', // operator-local identity tags (functions/localGroups.js)
  'identitynotes', // notes on Discord / Fabric identities (functions/identityNotes.js)
  'contacts', // private standings and added people (functions/contacts.js)
  'discordcatalog', // Discord guild/channel/member/message packs + guild-events (functions/discordCatalogAccumulate.js, discordScheduledEvents.js)
  'datasync', // Federation GroupDataShare folds (profile.playtimes, profile.files, …)
  'clustersync', // last DeviceDataShare collection + sibling LAN/WebRTC dial hints
  'documents', // this node's file catalog (functions/localDocuments.js) — not hub.fabric.pub
  'documentoffers', // remote Fabric inventory listings (functions/documentOffers.js)
  'markettelemetry', // local-only ProviderTelemetry export (services/MarketManager.js)
  'calendarevents', // personal and group events (functions/calendarEvents.js)
  'calendarresponses', // answers to group events, one per person and date
  'intel', // location bookmarks, contact reports, intel notes (functions/intel.js)
  'delegations', // this node's delegation frames + linked signers (services/GoonDelegation.js)
  'delegationshares', // grants / revokes other nodes gossiped (LiveRelay)
  'delegationmailbox', // frames held for other participants (functions/delegationRendezvous.js)
  'groupmemberships', // group wallet memberships heard on the mesh (services/GroupWallets.js)
  'locationreports' // node-local QT / presence sightings (functions/locationReports.js)
];

/**
 * Characters of JSON kept under one Level key. `@fabric/core` neither writes nor
 * reads a value over `PERSISTED_JSON_MAX_CHARS` (2 MiB), so a larger collection
 * spills into parts beside its main key.
 */
const PART_MAX_CHARS = 1536 * 1024;

/**
 * A collection is rewritten whole, so repeat writes are spaced by what the last
 * one cost (about 5% of one core at most). The first write after a quiet spell
 * goes out at once.
 */
const WRITE_GAP_MIN_MS = 250;
const WRITE_GAP_MAX_MS = 5000;
const WRITE_GAP_FACTOR = 20;

function collectionPath (name) {
  return `/collections/${name}`;
}

/** Overflow part `n` (from 0) of a collection too large for one key. */
function collectionPartPath (name, n) {
  return `/collectionparts/${name}/${n}`;
}

/**
 * JSON object texts that together hold every record: one for most collections,
 * more once the text passes `max`.
 * @param {Object} records id → record
 * @param {number} [max]
 * @returns {string[]} at least one
 */
function splitCollection (records, max = PART_MAX_CHARS) {
  const whole = JSON.stringify(records);
  if (whole.length <= max) return [whole];
  const parts = [];
  let rows = [];
  let size = 2;
  for (const [id, record] of Object.entries(records)) {
    const json = JSON.stringify(record);
    if (json === undefined) continue;
    const row = JSON.stringify(id) + ':' + json;
    if (rows.length && size + row.length + 1 > max) {
      parts.push('{' + rows.join(',') + '}');
      rows = [];
      size = 2;
    }
    rows.push(row);
    size += row.length + 1;
  }
  parts.push('{' + rows.join(',') + '}');
  return parts;
}

class Store {
  /**
   * @param {Object} [opts]
   * @param {String|null} [opts.path] LevelDB path for `@fabric/core` Store.
   * @param {String|null} [opts.dir] Alias for `path` (legacy register API).
   * @param {boolean} [opts.json] Persist collections as JSON files (Android /
   *   Node-mobile — skip native Level).
   */
  constructor ({ path: storePath = null, dir = null, json = false } = {}) {
    this.path = storePath || dir || null;
    this.data = {}; // { collectionName: { id: record } }
    /** @type {Object|null} */
    this._fabric = null;
    this._json = !!json;
    this._started = false;
    this._writeChain = Promise.resolve();
    /** Per-collection write state: `{ dirty, timer, nextAt, parts }`. */
    this._writers = {};
    this._revisions = {};
    this._stopped = false;
  }

  get persistent () { return !!this.path; }

  /** Underlying `@fabric/core` Store (null in memory-only mode or before start). */
  get fabric () { return this._fabric; }

  /**
   * Open the Fabric Store (if configured) and load collections into memory.
   * Idempotent — safe when MissionManager and GroupManager share one instance.
   */
  async start () {
    if (!this.path || this._started) return this;
    this._stopped = false;

    // One-shot transitional imports (pre–Fabric Store files). Steady-state IO
    // goes through this.fabric set/get only.
    this._migrateLegacyJson();
    const legacySettings = this._takeLegacySettingsJson();

    if (this._json) {
      this._loadJsonCollections();
      this._started = true;
      if (legacySettings) this._applyLegacySettings(legacySettings);
      await this.flush();
      return this;
    }

    let FabricStore = null;
    try {
      FabricStore = require('@fabric/core/types/store');
    } catch (e) {
      console.warn('[STORE] Fabric Store unavailable — JSON files:', e && e.message);
      this._json = true;
      this._loadJsonCollections();
      this._started = true;
      if (legacySettings) this._applyLegacySettings(legacySettings);
      await this.flush();
      return this;
    }
    this._fabric = new FabricStore({
      name: '@gooncitizen/register',
      path: this.path,
      persistent: true,
      verbosity: 0
    });
    try {
      await this._fabric.start();
    } catch (e) {
      console.warn('[STORE] Fabric Store failed to open — JSON files:', e && e.message);
      this._fabric = null;
      this._json = true;
      this._loadJsonCollections();
      this._started = true;
      if (legacySettings) this._applyLegacySettings(legacySettings);
      await this.flush();
      return this;
    }

    for (const name of COLLECTIONS) {
      this.data[name] = await this._loadCollection(name);
    }

    if (legacySettings) this._applyLegacySettings(legacySettings);

    this._started = true;
    await this.flush();
    return this;
  }

  async stop () {
    await this.flush();
    this._stopped = true;
    if (this._fabric) {
      try { await this._fabric.stop(); } catch (_) { /* best effort */ }
      this._fabric = null;
    }
    this._started = false;
    return this;
  }

  /** Write everything changed so far now, skipping the write spacing (also called from stop). */
  async flush () {
    for (const name of Object.keys(this._writers)) {
      if (this._writers[name].dirty) this._write(name);
    }
    await this._writeChain;
    return this;
  }

  /**
   * Transitional: import legacy per-collection JSON beside the register dir once.
   * Not used for steady-state persistence.
   */
  _migrateLegacyJson () {
    if (!this.path) return;
    const hasLevel = fs.existsSync(path.join(this.path, 'CURRENT'));
    for (const name of COLLECTIONS) {
      const file = path.join(this.path, `${name}.json`);
      if (!fs.existsSync(file)) continue;
      try {
        if (!hasLevel) {
          const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
          if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
            this.data[name] = obj;
          }
        }
        fs.renameSync(file, `${file}.migrated`);
      } catch (_) { /* leave file for a later attempt */ }
    }
  }

  /**
   * One-time pickup of the pre-Fabric-Store operator `settings.json`.
   * @returns {Object|null}
   */
  _takeLegacySettingsJson () {
    if (!this.path) return null;
    const file = path.join(path.dirname(this.path), 'settings.json');
    if (!fs.existsSync(file)) return null;
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      fs.renameSync(file, `${file}.migrated`);
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        console.log(`[STORE] importing legacy settings.json into Fabric store (${file}.migrated)`);
        return raw;
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  /**
   * Load one collection map from Fabric path `/collections/<name>`.
   * Migrates legacy bare Level keys (`missions`, …) once onto that path.
   */
  async _loadCollection (name) {
    if (this.data[name] && Object.keys(this.data[name]).length) {
      await this._writeCollection(name);
      return this.data[name];
    }

    const records = await this._readRecords(collectionPath(name));
    if (records) {
      const writer = this._writer(name);
      for (;;) {
        const more = await this._readRecords(collectionPartPath(name, writer.parts));
        if (!more) break;
        for (const id of Object.keys(more)) {
          if (!Object.prototype.hasOwnProperty.call(records, id)) records[id] = more[id];
        }
        writer.parts += 1;
      }
      return records;
    }

    // Legacy: whole-collection blob under bare Level key (pre–path integration).
    if (this._fabric.db) {
      try {
        const raw = await this._fabric.db.get(name);
        const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw);
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          this.data[name] = parsed;
          await this._writeCollection(name);
          return parsed;
        }
      } catch (_) { /* no legacy key */ }
    }

    return {};
  }

  /** The id → record map stored under one Level key, or null. */
  async _readRecords (key) {
    if (!this._fabric || !this._fabric.db) return null;
    try {
      const raw = await this._fabric.db.get(key);
      if (raw === undefined || raw === null) return null;
      const value = JSON.parse(Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw));
      return (value && typeof value === 'object' && !Array.isArray(value)) ? value : null;
    } catch (_) {
      return null;
    }
  }

  _writer (name) {
    if (!this._writers[name]) this._writers[name] = { dirty: false, timer: null, nextAt: 0, parts: 0 };
    return this._writers[name];
  }

  _col (name) {
    if (!this.data[name]) this.data[name] = {};
    return this.data[name];
  }

  _jsonFile (name) {
    return path.join(this.path, `${name}.json`);
  }

  _loadJsonCollections () {
    if (!this.path) return;
    try { fs.mkdirSync(this.path, { recursive: true }); } catch (_) { /* exists */ }
    for (const name of COLLECTIONS) {
      if (this.data[name] && Object.keys(this.data[name]).length) continue;
      const file = this._jsonFile(name);
      if (!fs.existsSync(file)) {
        this.data[name] = this.data[name] || {};
        continue;
      }
      try {
        const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
        this.data[name] = (obj && typeof obj === 'object' && !Array.isArray(obj)) ? obj : {};
      } catch (_) {
        this.data[name] = {};
      }
    }
  }

  _applyLegacySettings (legacySettings) {
    if (!legacySettings) return;
    let changed = false;
    for (const [key, value] of Object.entries(legacySettings)) {
      if (this.data.settings[key] === undefined) {
        this.data.settings[key] = { id: key, value };
        changed = true;
      }
    }
    if (changed) this._persist('settings');
  }

  /**
   * Note that a collection changed. The first change is written on the next
   * tick; changes while the collection is cooling down share one later write.
   */
  _persist (name) {
    this._revisions[name] = this.revision(name) + 1;
    if (!this.path) return;
    // Closed: the Level store is gone, and a JSON file beside it is never read.
    if (this._stopped && !this._json) return;
    const writer = this._writer(name);
    writer.dirty = true;
    if (writer.timer) return;
    writer.timer = setTimeout(() => this._write(name), Math.max(0, writer.nextAt - Date.now()));
  }

  /** Queue a write of a changed collection behind any already running. */
  _write (name) {
    const writer = this._writer(name);
    if (writer.timer) { clearTimeout(writer.timer); writer.timer = null; }
    this._writeChain = this._writeChain.then(async () => {
      if (!writer.dirty) return;
      writer.dirty = false;
      const started = Date.now();
      writer.nextAt = started + WRITE_GAP_MIN_MS; // for a change made during this write
      try {
        await this._writeCollection(name);
      } catch (err) {
        writer.dirty = true; // goes out with the next change, flush, or stop
        console.error('[STORE] persist failed:', name, err && err.message ? err.message : err);
      }
      const now = Date.now();
      const gap = (now - started) * WRITE_GAP_FACTOR;
      writer.nextAt = now + Math.min(WRITE_GAP_MAX_MS, Math.max(WRITE_GAP_MIN_MS, gap));
    });
  }

  async _writeCollection (name) {
    if (this._json || !this._fabric) {
      try { fs.mkdirSync(this.path, { recursive: true }); } catch (_) { /* exists */ }
      fs.writeFileSync(this._jsonFile(name), JSON.stringify(this._col(name)));
      return;
    }
    const writer = this._writer(name);
    const [main, ...parts] = splitCollection(this._col(name));
    const ops = [{ type: 'put', key: collectionPath(name), value: main }];
    parts.forEach((value, n) => ops.push({ type: 'put', key: collectionPartPath(name, n), value }));
    for (let n = parts.length; n < writer.parts; n++) {
      ops.push({ type: 'del', key: collectionPartPath(name, n) });
    }
    await this._fabric.db.batch(ops);
    writer.parts = parts.length;
  }

  /** Changes on every `put` / `del` of a collection, for caches derived from it. */
  revision (name) { return this._revisions[name] || 0; }

  get (name, id) { return this._col(name)[id] || null; }
  all (name) { return Object.values(this._col(name)); }
  count (name) { return Object.keys(this._col(name)).length; }

  put (name, id, record) {
    this._col(name)[id] = record;
    this._persist(name);
    return record;
  }

  /** Remove one record from a collection. Returns true when it existed. */
  del (name, id) {
    const col = this._col(name);
    if (col[id] === undefined) return false;
    delete col[id];
    this._persist(name);
    return true;
  }
}

module.exports = { Store, COLLECTIONS, collectionPath, collectionPartPath, splitCollection };
