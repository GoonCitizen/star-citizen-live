'use strict';

/**
 * Cards that can leave the dashboard for a window of their own, and where such
 * a window goes. No Node or Electron dependencies: the dashboard bundle and the
 * desktop main process (`services/PopOutCards.js`) share it.
 */

/** Card name → title and first size. All but `contact` are cockpit cards. */
const CARDS = Object.freeze({
  ship: Object.freeze({ title: 'Ship', width: 400, height: 280 }),
  flight: Object.freeze({ title: 'Flight', width: 360, height: 290 }),
  navigation: Object.freeze({ title: 'Navigation', width: 380, height: 290 }),
  pilot: Object.freeze({ title: 'Pilot', width: 340, height: 310 }),
  contract: Object.freeze({ title: 'Contract', width: 360, height: 240 }),
  systems: Object.freeze({ title: 'Systems', width: 360, height: 240 }),
  contact: Object.freeze({ title: 'Contact', width: 420, height: 620, needsId: true })
});

const MIN_WIDTH = 240;
const MIN_HEIGHT = 160;
const MAX_REMEMBERED = 60;
const ID_RE = /^[A-Za-z0-9:_-]{1,128}$/;

/**
 * @param {*} name card name
 * @param {*} [id] contact id, for `contact`
 * @returns {{ key: string, name: string, id: (string|null) }|null} null when it is not a card
 */
function parseCard (name, id) {
  if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(CARDS, name)) return null;
  if (!CARDS[name].needsId) return { key: name, name, id: null };
  if (typeof id !== 'string' || !ID_RE.test(id)) return null;
  return { key: `${name}:${id}`, name, id };
}

/** @returns {{ key: string, name: string, id: (string|null) }|null} */
function parseCardKey (key) {
  const text = String(key || '');
  const at = text.indexOf(':');
  return at < 0 ? parseCard(text) : parseCard(text.slice(0, at), text.slice(at + 1));
}

/** Dashboard hash route that shows one card alone. */
function cardHash (card) {
  return `#card?name=${card.name}${card.id ? '&id=' + encodeURIComponent(card.id) : ''}`;
}

function cleanBounds (b) {
  if (!b || ![b.x, b.y, b.width, b.height].every((n) => Number.isFinite(n))) return null;
  return {
    x: Math.round(b.x),
    y: Math.round(b.y),
    width: Math.max(MIN_WIDTH, Math.round(b.width)),
    height: Math.max(MIN_HEIGHT, Math.round(b.height))
  };
}

/**
 * Stored placements, unknown cards dropped, newest kept.
 * @param {*} value `{ [key]: { bounds, pinned } }`
 * @returns {Object}
 */
function sanitizePlacements (value) {
  const out = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const key of Object.keys(value).slice(-MAX_REMEMBERED)) {
    const card = parseCardKey(key);
    const bounds = value[key] && cleanBounds(value[key].bounds);
    if (card && bounds) out[card.key] = { bounds, pinned: value[key].pinned === true };
  }
  return out;
}

/**
 * Whether enough of the title bar is on a display to grab it.
 * @param {Object} bounds
 * @param {Object[]} areas display work areas
 * @returns {boolean}
 */
function isReachable (bounds, areas) {
  return areas.some((a) => {
    const across = Math.min(bounds.x + bounds.width, a.x + a.width) - Math.max(bounds.x, a.x);
    return across >= 80 && bounds.y >= a.y - 8 && bounds.y + 24 <= a.y + a.height;
  });
}

/**
 * The remembered place when a display still shows it, else the nearest display.
 * @param {Object} bounds
 * @param {Object[]} areas display work areas
 * @returns {Object} bounds
 */
function placeOnDisplays (bounds, areas) {
  if (!areas.length || isReachable(bounds, areas)) return Object.assign({}, bounds);
  const gap = (a) => {
    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + bounds.height / 2;
    return Math.hypot(Math.max(a.x - x, 0, x - (a.x + a.width)), Math.max(a.y - y, 0, y - (a.y + a.height)));
  };
  const area = areas.reduce((best, a) => (gap(a) < gap(best) ? a : best));
  const width = Math.min(bounds.width, area.width);
  const height = Math.min(bounds.height, area.height);
  return {
    x: Math.min(Math.max(bounds.x, area.x), area.x + area.width - width),
    y: Math.min(Math.max(bounds.y, area.y), area.y + area.height - height),
    width,
    height
  };
}

/**
 * Open a card in its own window: a desktop card window, or a browser popup.
 * @param {string} name
 * @param {string} [id]
 * @returns {Promise<boolean>} false when the window could not open
 */
async function popOut (name, id) {
  const card = parseCard(name, id);
  if (!card || typeof window === 'undefined') return false;
  const api = window.electronAPI && window.electronAPI.cards;
  if (api) {
    const result = await api.popOut({ name: card.name, id: card.id });
    return !!(result && result.ok);
  }
  const { width, height } = CARDS[card.name];
  return !!window.open('/' + cardHash(card), 'card-' + card.key, `popup,width=${width},height=${height}`);
}

/** Android has one window. */
function canPopOut () {
  if (typeof window === 'undefined') return false;
  const api = window.electronAPI;
  if (api && api.cards) return true;
  if (window.Capacitor || (api && api.platform)) return false;
  return typeof window.open === 'function';
}

module.exports = {
  CARDS,
  MIN_WIDTH,
  MIN_HEIGHT,
  parseCard,
  parseCardKey,
  cardHash,
  cleanBounds,
  sanitizePlacements,
  isReachable,
  placeOnDisplays,
  popOut,
  canPopOut
};
