'use strict';

/**
 * SharedTelemetry — telemetry events other players shared with this node, kept
 * forever (D-023, amended 2026-12-30).
 *
 * Day files `<store root>/telemetry-shared/shared-YYYY-MM-DD.jsonl`, by when
 * the event happened, apart from the player's own journal so deleting that
 * leaves these. Rows are the shared fields only (`functions/telemetryShare.js`)
 * plus `id`, `source` (who sent it) and `receivedAt`. Peers send the same
 * events again when they turn sharing on, so an event already kept is skipped.
 */

const path = require('path');
const { DayJournal, UNDATED } = require('../functions/dayJournal');

const DAY_MS = 86400000;
/** Star Citizen's telemetry service came with Alpha 5.0, in 2026. */
const FIRST_DAY = '2026-01-01';
/** Anyone on the network can send events; far more than a day of play makes. */
const NEW_PER_SOURCE_PER_DAY = 20000;
const DAYS_REMEMBERED = 64;

class SharedTelemetry {
  /**
   * @param {Object} opts
   * @param {string} opts.settingsDir store root
   * @param {function(string): void} [opts.debug]
   * @param {number} [opts.limit] new events kept from one sender in 24 hours
   */
  constructor ({ settingsDir, debug = () => {}, limit = NEW_PER_SOURCE_PER_DAY }) {
    this.journal = new DayJournal({ dir: path.join(settingsDir, 'telemetry-shared'), prefix: 'shared', time: 'timestamp', debug });
    this.debug = debug;
    this.limit = limit;
    this._ids = new Map(); // day → ids kept, the days used last
    this._counts = new Map(); // source → `{ since, count }`
    this._timer = null;
  }

  _idsOf (day) {
    const ids = this._ids.get(day) || new Set(this.journal.rows(day).map((row) => row.id));
    this._ids.delete(day);
    this._ids.set(day, ids);
    if (this._ids.size > DAYS_REMEMBERED) this._ids.delete(this._ids.keys().next().value);
    return ids;
  }

  _allowed (source) {
    const now = Date.now();
    let c = this._counts.get(source);
    if (!c || now - c.since >= DAY_MS) {
      for (const [key, old] of this._counts) if (now - old.since >= DAY_MS) this._counts.delete(key);
      c = { since: now, count: 0 };
      this._counts.set(source, c);
    }
    c.count += 1;
    if (c.count === this.limit + 1) this.debug(`[TELEMETRY] ${source.slice(0, 12)}… sent over ${this.limit} events in a day; the rest are not saved`);
    return c.count <= this.limit;
  }

  /**
   * Keep one event.
   * @param {Object} row `{ id, source, timestamp, … }`
   * @returns {boolean} false when it was kept before
   */
  keep (row) {
    let day = row.timestamp.slice(0, 10);
    if (day < FIRST_DAY || day > new Date(Date.now() + 2 * DAY_MS).toISOString().slice(0, 10)) day = UNDATED;
    const ids = this._idsOf(day);
    if (ids.has(row.id)) return false;
    if (!this._allowed(row.source)) return true;
    ids.add(row.id);
    this.journal.add(Object.assign({}, row, { receivedAt: new Date().toISOString() }), day);
    // Peers send events in batches: write a batch at once.
    if (!this._timer) this._timer = setImmediate(() => this.save());
    return true;
  }

  save () {
    clearImmediate(this._timer);
    this._timer = null;
    this.journal.save();
  }

  /** Kept events, newest last; see `DayJournal#read`. */
  read (opts) {
    this.save();
    return this.journal.read(opts);
  }
}

module.exports = SharedTelemetry;
