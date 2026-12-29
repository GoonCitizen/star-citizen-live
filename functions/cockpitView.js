'use strict';

/**
 * Pure helpers for the Home cockpit (`components/Cockpit.js`): what state the
 * panel is in, and how readings are worded. Display only.
 */

/** A summary older than this is shown dimmed, as the last known reading. */
const STALE_MS = 5000;
/** Older than this it is no longer shown. */
const GONE_MS = 5 * 60 * 1000;

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

function finite (n) { return typeof n === 'number' && Number.isFinite(n); }

function percent (v) { return finite(v) ? `${Math.round(v * 100)}%` : '—'; }

function whole (n) { return finite(n) ? Math.round(n).toLocaleString('en-US') : '—'; }

/** Metres, switching to kilometres from 10 km and millions of them from there. */
function distance (metres) {
  if (!finite(metres)) return '—';
  if (Math.abs(metres) >= 1e9) return `${(metres / 1e9).toLocaleString('en-US', { maximumFractionDigits: 1 })}M km`;
  if (Math.abs(metres) >= 1e6) return `${whole(metres / 1000)} km`;
  if (Math.abs(metres) < 10000) return `${whole(metres)} m`;
  return `${(metres / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 })} km`;
}

/** Seconds as `m:ss`, or `h:mm:ss` from one hour. */
function duration (seconds) {
  if (!finite(seconds)) return '—';
  const s = Math.max(0, Math.round(seconds));
  const pad = (n) => String(n).padStart(2, '0');
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor(s / 60) % 60;
  return hours ? `${hours}:${pad(minutes)}:${pad(s % 60)}` : `${minutes}:${pad(s % 60)}`;
}

/** How long ago, in words. */
function ago (milliseconds) {
  const s = Math.round(milliseconds / 1000);
  return s < 60 ? `${s} s ago` : `${Math.round(s / 60)} min ago`;
}

function heading (degrees) {
  if (!finite(degrees)) return '—';
  const d = ((Math.round(degrees) % 360) + 360) % 360;
  return `${String(d).padStart(3, '0')}° ${COMPASS[Math.round(d / 45) % 8]}`;
}

/** Enum names such as `quantum_navigation` as words. */
function words (name) {
  const s = String(name || '').replace(/_/g, ' ').trim();
  return s ? s[0].toUpperCase() + s.slice(1) : '';
}

/** `low` at a quarter or less, `mid` at half or less, else `ok`. */
function level (v) {
  if (!finite(v)) return 'none';
  if (v <= 0.25) return 'low';
  return v <= 0.5 ? 'mid' : 'ok';
}

/**
 * Shield faces as arcs, in the game's order (front, back, left, right).
 * `centre` is degrees clockwise from the nose; `sweep` is the arc's full size.
 * @param {Array<number>} faces 1 (bubble), 2 (front / back) or 4 entries
 * @param {number} [overall] used when the ship reports no faces
 * @returns {Array<{ name: string, value: number, centre: number, sweep: number }>}
 */
function shieldArcs (faces, overall) {
  const f = Array.isArray(faces) ? faces.filter(finite) : [];
  if (f.length === 4) {
    return [['Front', 0], ['Back', 180], ['Left', 270], ['Right', 90]]
      .map(([name, centre], i) => ({ name, value: f[i], centre, sweep: 78 }));
  }
  if (f.length === 2) {
    return [['Front', 0], ['Back', 180]].map(([name, centre], i) => ({ name, value: f[i], centre, sweep: 168 }));
  }
  const value = f.length === 1 ? f[0] : overall;
  return finite(value) ? [{ name: 'All round', value, centre: 0, sweep: 359.9 }] : [];
}

/**
 * Which panel to draw from a `GET …/telemetry/live` answer.
 * @param {Object|null} status the last answer
 * @param {number} [elapsedMs] time since it arrived
 * @returns {{ mode: string, ageMs: (number|null) }} mode: `loading`, `setup`,
 *   `passphrase`, `waiting`, `menu`, `live` or `stale`
 */
function cockpitMode (status, elapsedMs = 0) {
  if (!status) return { mode: 'loading', ageMs: null };
  if (!status.consent) return { mode: 'setup', ageMs: null };
  const ageMs = finite(status.ageMs) ? status.ageMs + Math.max(0, elapsedMs) : null;
  if (status.state === 'no-passphrase' || status.state === 'unauthenticated') return { mode: 'passphrase', ageMs };
  const live = status.live;
  if (!live || ageMs === null || ageMs > GONE_MS) return { mode: 'waiting', ageMs };
  if (!live.actor && !live.vehicle) return { mode: ageMs > STALE_MS ? 'waiting' : 'menu', ageMs };
  return { mode: ageMs > STALE_MS || status.state !== 'streaming' ? 'stale' : 'live', ageMs };
}

module.exports = { STALE_MS, GONE_MS, percent, whole, distance, duration, ago, heading, words, level, shieldArcs, cockpitMode };
