'use strict';

/**
 * Game telemetry on the Fabric uplink.
 *
 * Derived telemetry events (`services/TelemetryManager.js`, `source:
 * 'telemetry'`) join the same `SCEventBatch` as Game.log events, as the
 * `telemetry` collection, under the same opt-in (`shareLogsGlobal`, or a
 * peer's `shareLogs`). Owner decision recorded in DECISIONS.md D-023
 * (amended): this goes beyond the Star Citizen Developer Terms §5, which keep
 * telemetry on the player's device unless RSI's documentation permits a
 * transfer, and forbid pooling it across players.
 *
 * Only these fields travel, sent or received: no positions, vitals, ship
 * systems, passphrase, or anything else from the live summary.
 */

const KINDS = new Set([
  'telemetry:spawn', 'telemetry:death', 'telemetry:respawn', 'telemetry:downed',
  'telemetry:seat-enter', 'telemetry:seat-leave',
  'telemetry:game-state', 'telemetry:game-mode',
  'telemetry:vehicle-enter', 'telemetry:vehicle-exit',
  'telemetry:quantum-start', 'telemetry:quantum-end',
  'telemetry:location', 'telemetry:jurisdiction', 'telemetry:crimestat', 'telemetry:uec',
  'telemetry:contract-tracked', 'telemetry:contract-update', 'telemetry:contract-untracked'
]);

const TEXT = ['player', 'vehicle', 'className', 'manufacturer', 'destination', 'mode', 'jurisdiction'];
const SCALAR = ['from', 'to']; // game state, jurisdiction, CrimeStat, aUEC
const NUMBER = ['etaSeconds', 'delta'];
const MAX_TEXT = 160;
const MAX_LOCATION = 8;

function text (v) {
  if (v === null || v === undefined) return undefined;
  const s = String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return s ? s.slice(0, MAX_TEXT) : undefined;
}

function num (v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function isoTime (v) {
  if (!v) return undefined;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : undefined;
}

/**
 * The wire form of one telemetry event, or null when it isn't one.
 * Used both for what this node sends and for what it accepts from peers.
 * @param {Object} ev a derived telemetry event (or a peer's row)
 * @param {Object} [opts]
 * @param {string} [opts.player] the local player's handle (sending side)
 * @returns {Object|null}
 */
function shareableTelemetryEvent (ev, opts = {}) {
  if (!ev || typeof ev !== 'object' || !KINDS.has(ev.kind)) return null;
  // No `source` field: in the store that names who sent it (local or a peer
  // key). The `telemetry:` kind and collection mark it as telemetry.
  const out = { kind: ev.kind };
  const ts = isoTime(ev.timestamp || ev.ts);
  if (!ts) return null;
  out.timestamp = ts;
  const player = text(opts.player !== undefined ? opts.player : ev.player);
  if (player) out.player = player;
  for (const k of TEXT) {
    if (k === 'player') continue;
    const v = text(ev[k]);
    if (v !== undefined) out[k] = v;
  }
  for (const k of SCALAR) {
    if (ev[k] === null || ev[k] === undefined) continue;
    const v = typeof ev[k] === 'number' ? num(ev[k]) : text(ev[k]);
    if (v !== undefined) out[k] = v;
  }
  for (const k of NUMBER) {
    const v = num(ev[k]);
    if (v !== undefined) out[k] = v;
  }
  if (typeof ev.armistice === 'boolean') out.armistice = ev.armistice;
  if (Array.isArray(ev.location)) {
    const loc = ev.location.slice(-MAX_LOCATION).map(text).filter(Boolean);
    if (loc.length) out.location = loc;
  } else if (ev.location) {
    const v = text(ev.location);
    if (v) out.location = [v];
  }
  if (ev.contract && typeof ev.contract === 'object') {
    const c = {};
    for (const k of ['id', 'title', 'giver', 'objective']) {
      const v = text(ev.contract[k]);
      if (v !== undefined) c[k] = v;
    }
    for (const k of ['completed', 'total']) {
      const v = num(ev.contract[k]);
      if (v !== undefined) c[k] = v;
    }
    if (Object.keys(c).length) out.contract = c;
  }
  return out;
}

/**
 * Uplink rows (`{ collection: 'telemetry', data }`) for recorded events,
 * newest `max` kept.
 * @param {Array<Object>} events
 * @param {Object} [opts] `{ player, max }`
 * @returns {Array<{collection: string, data: Object}>}
 */
function telemetryUplinkRows (events, opts = {}) {
  const max = Number.isFinite(opts.max) && opts.max > 0 ? Math.floor(opts.max) : 1000;
  const rows = [];
  for (const ev of Array.isArray(events) ? events : []) {
    const data = shareableTelemetryEvent(ev, { player: opts.player });
    if (data) rows.push({ collection: 'telemetry', data });
  }
  return rows.length > max ? rows.slice(-max) : rows;
}

module.exports = { KINDS, shareableTelemetryEvent, telemetryUplinkRows };
