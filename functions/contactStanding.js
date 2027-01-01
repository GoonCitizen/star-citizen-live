'use strict';

/**
 * EVE-style personal standing: a number from -10 to +10, or none.
 * Zero is a decision ("neutral"); null means nobody has set one.
 * No Node dependencies: the dashboard bundle and the relay share it.
 */

const STANDING_MIN = -10;
const STANDING_MAX = 10;

/** Most to least trusted. `value` is what the one-click buttons set. */
const LEVELS = Object.freeze([
  Object.freeze({ key: 'excellent', label: 'Excellent', symbol: '++', value: 10 }),
  Object.freeze({ key: 'good', label: 'Good', symbol: '+', value: 5 }),
  Object.freeze({ key: 'neutral', label: 'Neutral', symbol: '=', value: 0 }),
  Object.freeze({ key: 'bad', label: 'Bad', symbol: '−', value: -5 }),
  Object.freeze({ key: 'terrible', label: 'Terrible', symbol: '−−', value: -10 })
]);

/**
 * One decimal, inside the range. Throws `BAD_REQUEST` rather than clamping,
 * so a typo never becomes someone's reputation.
 * @param {*} value number, numeric string, or null / '' for none
 * @returns {number|null}
 */
function parseStanding (value) {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number'
    ? value
    : (typeof value === 'string' && value.trim() ? Number(value) : NaN);
  if (!Number.isFinite(n) || n < STANDING_MIN || n > STANDING_MAX) {
    const err = new Error(`standing must be a number from ${STANDING_MIN} to +${STANDING_MAX}`);
    err.code = 'BAD_REQUEST';
    throw err;
  }
  return Math.round(n * 10) / 10 + 0; // + 0 turns -0 into 0
}

/**
 * EVE's bands: above 5 excellent, above 0 good, 0 neutral, down to -5 bad, below terrible.
 * @param {number|null} standing
 * @returns {{ key: string, label: string, symbol: string, value: number }|null}
 */
function standingLevel (standing) {
  if (typeof standing !== 'number' || !Number.isFinite(standing)) return null;
  if (standing > 5) return LEVELS[0];
  if (standing > 0) return LEVELS[1];
  if (standing === 0) return LEVELS[2];
  if (standing >= -5) return LEVELS[3];
  return LEVELS[4];
}

/**
 * @param {number|null} standing
 * @returns {string} `+5.0`, `0.0`, `−7.5`, or an empty string
 */
function formatStanding (standing) {
  if (typeof standing !== 'number' || !Number.isFinite(standing)) return '';
  const text = Math.abs(standing).toFixed(1);
  return standing > 0 ? '+' + text : (standing < 0 ? '−' + text : text);
}

/**
 * Overlay map stance (`functions/overlayMapContacts.js`) for a standing.
 * @param {number|null} standing
 * @returns {'hostile'|'wary'|null}
 */
function overlayStance (standing) {
  const level = standingLevel(standing);
  if (!level) return null;
  if (level.key === 'terrible') return 'hostile';
  return level.key === 'bad' ? 'wary' : null;
}

module.exports = {
  STANDING_MIN,
  STANDING_MAX,
  LEVELS,
  parseStanding,
  standingLevel,
  formatStanding,
  overlayStance
};
