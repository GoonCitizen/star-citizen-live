'use strict';

/**
 * GoonStrings — a readability pack for Star Citizen's `global.ini`.
 *
 * Same idea as MrKraken's StarStrings (and ExoAE's ScCompLangPack before it):
 * an "english" language file with extra information folded into item names so
 * it shows in shops, inventories, and the mobiGlas. GoonStrings shares no
 * strings with those packs: every label is computed here, from the player's
 * own `global.ini` (pulled out of their `Data.p4k`), so it always matches the
 * game build that is installed.
 *
 * Rules (each can be turned off):
 *   - components: `Tundra` → `Mil/1/D Tundra` (class / size / grade), read from
 *     the item's own description (`Size:`, `Grade:`, `Class:` lines);
 *   - missiles:   `Dominator II Missile` → `[EM] Dominator II Missile`, from the
 *     description's `Tracking Signal:` line;
 *   - raw:        commodity `Raw Quantanium` → `Quantanium (Raw)`, so raw and
 *     refined sort together;
 *   - abbreviations: long ore names shortened (`Hephaestanite (Raw)` →
 *     `Heph (Raw)`);
 *   - illegal:    `[!]` before illegal substances (`[!] WiDoW`).
 *
 * Contract data (blueprint pools, reputation, rank) is not in global.ini, so
 * GoonStrings does not label contracts.
 *
 * Pure: text in, text out. File I/O lives in `functions/goonStringsInstall.js`.
 */

const crypto = require('crypto');

/** Bumped whenever the output for the same source changes. */
const RULES_VERSION = 1;
/** Key added to every generated file; how an install is recognized. */
const MARKER_KEY = 'GoonStrings_Build';

const DEFAULT_RULES = Object.freeze({
  components: true,
  missiles: true,
  raw: true,
  abbreviations: true,
  illegal: true
});

const COMPONENT_TYPES = new Set([
  'cooler', 'power plant', 'shield generator', 'quantum drive', 'jump module', 'radar'
]);

const CLASS_ABBREVIATIONS = {
  military: 'Mil',
  civilian: 'Civ',
  industrial: 'Ind',
  stealth: 'Stl',
  competition: 'Cmp'
};

const TRACKING_ABBREVIATIONS = {
  infrared: 'IR',
  electromagnetic: 'EM',
  'cross section': 'CS',
  crosssection: 'CS'
};

const ORE_ABBREVIATIONS = {
  Hephaestanite: 'Heph'
};

const ILLEGAL_SUBSTANCES = ['Altruciatoxin', "E'tam", 'Glow', 'Maze', 'Neon', 'SLAM', 'WiDoW'];

/**
 * Split global.ini text into lines, keeping BOM, line ending, and non key=value lines.
 * @param {string|Buffer} input
 * @returns {{ bom: boolean, eol: string, lines: Array<{ key: (string|null), value: (string|null), raw: string }> }}
 */
function parseIni (input) {
  let text = Buffer.isBuffer(input) ? input.toString('utf8') : String(input || '');
  const bom = text.charCodeAt(0) === 0xfeff;
  if (bom) text = text.slice(1);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/).map((raw) => {
    const eq = raw.indexOf('=');
    if (eq <= 0 || /^\s*[;#]/.test(raw)) return { key: null, value: null, raw };
    return { key: raw.slice(0, eq), value: raw.slice(eq + 1), raw };
  });
  return { bom, eol, lines };
}

/**
 * @param {{ bom: boolean, eol: string, lines: Array<object> }} ini
 * @returns {string}
 */
function serializeIni (ini) {
  const body = ini.lines.map((l) => (l.key === null ? l.raw : `${l.key}=${l.value}`)).join(ini.eol);
  return (ini.bom ? '\ufeff' : '') + body;
}

/**
 * Read `Field: value` lines from an item description (literal `\n` separators).
 * @param {string} desc
 * @returns {Object<string, string>} lower-case field → value
 */
function descriptionFields (desc) {
  const out = {};
  for (const line of String(desc || '').split(/\\n|\n/)) {
    const m = /^\s*([A-Za-z][A-Za-z ]{1,30}?)\s*:\s*(.+?)\s*$/.exec(line);
    if (m && !(m[1].toLowerCase() in out)) out[m[1].toLowerCase()] = m[2];
  }
  return out;
}

function classAbbreviation (value) {
  const key = String(value || '').trim().toLowerCase();
  if (!key) return '';
  return CLASS_ABBREVIATIONS[key] || (key.charAt(0).toUpperCase() + key.slice(1, 3));
}

/**
 * Component label from description fields, e.g. `Mil/1/D`.
 * @param {Object<string, string>} fields
 * @returns {string|null}
 */
function componentLabel (fields) {
  const type = String(fields['item type'] || fields.type || '').trim().toLowerCase();
  if (!COMPONENT_TYPES.has(type)) return null;
  const size = String(fields.size || '').trim();
  const grade = String(fields.grade || '').trim();
  if (!size || !grade || size.length > 3 || grade.length > 2) return null;
  const cls = classAbbreviation(fields.class);
  return cls ? `${cls}/${size}/${grade}` : `${size}/${grade}`;
}

/**
 * Missile tracking label, e.g. `[EM]`.
 * @param {Object<string, string>} fields
 * @returns {string|null}
 */
function missileLabel (fields) {
  const type = String(fields['item type'] || fields.type || '').toLowerCase();
  if (!/missile|torpedo/.test(type)) return null;
  const signal = String(fields['tracking signal'] || '').trim().toLowerCase();
  const abbr = TRACKING_ABBREVIATIONS[signal] || TRACKING_ABBREVIATIONS[signal.replace(/\s+/g, '')];
  return abbr ? `[${abbr}]` : null;
}

function isCommodityNameKey (key) {
  const k = key.toLowerCase();
  return k.includes('commodit') && !/desc/.test(k);
}

/**
 * Apply GoonStrings rules to a base global.ini.
 * @param {string|Buffer} input Base global.ini (from Data.p4k).
 * @param {Object} [opts]
 * @param {Object} [opts.rules] Rule switches (see DEFAULT_RULES).
 * @param {string} [opts.marker] Value for the marker key (omit for none).
 * @returns {{ text: string, stats: Object<string, number> }}
 */
function buildStrings (input, opts = {}) {
  const rules = Object.assign({}, DEFAULT_RULES, opts.rules || {});
  const ini = parseIni(input);
  const stats = { components: 0, missiles: 0, raw: 0, abbreviations: 0, illegal: 0 };

  const descs = new Map();
  for (const l of ini.lines) {
    if (l.key === null) continue;
    const m = /^item_Desc(.+)$/i.exec(l.key);
    if (m) descs.set(m[1].toLowerCase(), l.value);
  }
  const illegal = new Set(ILLEGAL_SUBSTANCES.map((s) => s.toLowerCase()));

  const out = [];
  for (const l of ini.lines) {
    if (l.key === null) { out.push(l); continue; }
    if (l.key === MARKER_KEY) continue;
    let value = l.value;
    const nameMatch = /^item_Name(.+)$/i.exec(l.key);
    if (nameMatch && value.trim()) {
      const fields = descriptionFields(descs.get(nameMatch[1].toLowerCase()));
      const comp = rules.components ? componentLabel(fields) : null;
      const missile = !comp && rules.missiles ? missileLabel(fields) : null;
      if (comp) { value = `${comp} ${value}`; stats.components++; }
      if (missile) { value = `${missile} ${value}`; stats.missiles++; }
    }
    if (isCommodityNameKey(l.key) && value.trim()) {
      if (rules.raw) {
        const raw = /^Raw\s+(.+)$/.exec(value.trim());
        if (raw) { value = `${raw[1]} (Raw)`; stats.raw++; }
      }
      if (rules.abbreviations && /\(Raw\)\s*$/.test(value)) {
        for (const [long, short] of Object.entries(ORE_ABBREVIATIONS)) {
          if (value.startsWith(long)) { value = short + value.slice(long.length); stats.abbreviations++; }
        }
      }
      if (rules.illegal && illegal.has(value.trim().toLowerCase())) {
        value = `[!] ${value}`;
        stats.illegal++;
      }
    }
    out.push(value === l.value ? l : { key: l.key, value, raw: l.raw });
  }
  if (opts.marker) {
    // Before trailing blank lines, so the file keeps its ending.
    let at = out.length;
    while (at > 0 && out[at - 1].key === null && !out[at - 1].raw.trim()) at--;
    out.splice(at, 0, { key: MARKER_KEY, value: String(opts.marker), raw: '' });
  }
  return { text: serializeIni({ bom: ini.bom, eol: ini.eol, lines: out }), stats };
}

/**
 * Marker value naming the source and rules a file was built from.
 * @param {{ crc: number, usize: number }} source p4k entry (or any crc/size).
 * @param {string} [appVersion]
 * @returns {string}
 */
function markerFor (source, appVersion) {
  const crc = (Number(source && source.crc) >>> 0).toString(16).padStart(8, '0');
  const parts = [`r${RULES_VERSION}`, `src=${crc}:${Number(source && source.usize) || 0}`];
  if (appVersion) parts.push(`app=${appVersion}`);
  return parts.join(' ');
}

/**
 * Read the marker back out of an installed file.
 * @param {string|Buffer} input
 * @returns {null|{ raw: string, rules: (number|null), src: (string|null), app: (string|null) }}
 */
function readMarker (input) {
  const text = Buffer.isBuffer(input) ? input.toString('utf8') : String(input || '');
  const m = new RegExp(`(?:^|\\n)\\ufeff?${MARKER_KEY}=([^\\r\\n]*)`).exec(text);
  if (!m) return null;
  const raw = m[1].trim();
  const rules = /(?:^|\s)r(\d+)(?:\s|$)/.exec(raw);
  const src = /(?:^|\s)src=(\S+)/.exec(raw);
  const app = /(?:^|\s)app=(\S+)/.exec(raw);
  return { raw, rules: rules ? Number(rules[1]) : null, src: src ? src[1] : null, app: app ? app[1] : null };
}

function sha256 (input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

module.exports = {
  RULES_VERSION,
  MARKER_KEY,
  DEFAULT_RULES,
  ILLEGAL_SUBSTANCES,
  parseIni,
  serializeIni,
  descriptionFields,
  componentLabel,
  missileLabel,
  buildStrings,
  markerFor,
  readMarker,
  sha256
};
