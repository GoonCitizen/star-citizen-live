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
 *   - missiles: `Dominator II Missile` → `[EM2] Dominator II Missile`, tracking
 *     and size, from the description;
 *   - raw, abbreviations: `Raw Ouratite` → `Ouratite (Raw)`, `Hephaestanite (R)`
 *     → `Heph (Raw)`, so raw and refined sort together;
 *   - illegal: `[!]` before illegal substances (`[!] WiDoW`);
 *   - attachments, stations, miningDisplay, targetRisk: shorter names where the
 *     game's own scroll or run into their values;
 *   - signatures, miningGuide, refuelingGuide: radar signature beside ores, the
 *     mining journal by rarity, and refuelling tips.
 *
 * With the game's database (`Game2.dcb`, also in Data.p4k) contracts are
 * labelled too (`functions/missionFacts.js`, `functions/missionLabels.js`):
 *   - titles: `<EM4>[100 Rep] [BP]</EM4>`: reputation with the contract's own
 *     organization, and whether it awards blueprints (`[BP]*`: some versions);
 *   - descriptions: reputation, cooldowns, ships, scenario, blueprints,
 *     contractNames;
 *   - routes: hauling titles say where the run goes.
 *
 * Pure: text in, text out. File I/O lives in `functions/goonStringsInstall.js`.
 */

const crypto = require('crypto');
const { MissionFacts } = require('./missionFacts');
const mining = require('./miningStrings');
const { titleLabel, DescriptionLabel, byKey } = require('./missionLabels');

/** Bumped whenever the output for the same source changes. */
const RULES_VERSION = 2;
/** Key added to every generated file; how an install is recognized. */
const MARKER_KEY = 'GoonStrings_Build';

const DEFAULT_RULES = Object.freeze({
  components: true,
  missiles: true,
  raw: true,
  abbreviations: true,
  illegal: true,
  attachments: true,
  stations: true,
  miningDisplay: true,
  targetRisk: true,
  routes: true,
  signatures: true,
  miningGuide: true,
  refuelingGuide: true,
  reputation: true,
  blueprints: true,
  ships: true,
  cooldowns: true,
  scenario: true,
  contractNames: true
});

const COMPONENT_TYPES = new Set([
  'cooler', 'power plant', 'shield generator', 'quantum drive', 'jump module', 'radar',
  'life support', 'computer', 'quantum dampener', 'quantum enforcement device'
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

const ILLEGAL_SUBSTANCES = [
  'Altruciatoxin', "E'tam", 'Gasping Weevil Eggs', 'Glow', 'Maze', 'Neon', 'Revenant Tree Pollen', 'SLAM', 'WiDoW'
];

/** Pyro multi-tool attachments: what they do, short enough not to scroll. */
const ATTACHMENT_NAMES = {
  item_namegrin_multitool_01_cutter: 'Cutter',
  item_namegrin_multitool_01_healing: 'Healing',
  item_namegrin_multitool_01_mining: 'Mining',
  item_namegrin_multitool_01_salvage: 'Salvage',
  item_namegrin_multitool_01_tractorbeam: 'Tractor Beam'
};

/** Mining scan labels that otherwise run into their values. */
const MINING_DISPLAY = {
  hud_mining_scanning_depositcomposition: 'Comp.',
  hud_mining_scanning_instability: 'Inst:',
  hud_mining_scanning_resistance: 'Res:',
  hud_mining_scanning_scanprogress: 'Progress',
  hud_mining_scanning_scanresults: 'Results',
  hud_mining_scanning_signalstrength: 'Signal Str.'
};

/** Bounty risk wording → led by the initials players use. */
const TARGET_RISK = {
  'very low-risk target': 'VLRT (Very Low Risk)',
  'low-risk target': 'LRT (Low Risk)',
  'moderate-risk target': 'MRT (Moderate Risk)',
  'high-risk target': 'HRT (High Risk)',
  'very high-risk target': 'VHRT (Very High Risk)',
  'extreme-risk target': 'ERT (Extreme Risk)'
};

const REFUELING_TIPS = [
  'QUICK TIPS',
  '- Fill your fuel pods with the Manual buttons on the landing services screen',
  '- Refuel mode is M by default',
  '- Near the customer ship, target it and request docking (Right Alt + N), then let go: it docks itself',
  '- Once docked, open the flow on each pod from the refueling terminal',
  '- Leaving refuel mode undocks you'
].join('\\n');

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
 * A key as the game looks it up: lower case, without the `,P` some lines carry.
 * @param {string} key
 * @returns {string}
 */
function plainKey (key) {
  return String(key || '').replace(/,P$/i, '').trim().toLowerCase();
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
 * Missile label, tracking and size, e.g. `[EM2]`. Missiles and torpedoes are
 * the only items whose description names a tracking signal.
 * @param {Object<string, string>} fields
 * @returns {string|null}
 */
function missileLabel (fields) {
  const signal = String(fields['tracking signal'] || '').trim().toLowerCase();
  const abbr = TRACKING_ABBREVIATIONS[signal] || TRACKING_ABBREVIATIONS[signal.replace(/\s+/g, '')];
  if (!abbr) return null;
  const size = /^\d{1,2}$/.test(fields.size || '') ? String(Number(fields.size)) : '';
  return `[${abbr}${size}]`;
}

/** Item key without the parts that differ between a name and its description. */
function itemStem (key) {
  return key.replace(/^item_(?:name|desc)_?/, '').replace(/_scitem$/, '').replace(/_short$/, '').replace(/_scitem$/, '');
}

function isCommodityNameKey (key) {
  const k = plainKey(key);
  return k.includes('commodit') && !/desc/.test(k);
}

/**
 * Tidy a hauling title and say where the run goes. Only places a
 * description of the contract names are used: the game shows any other token as raw text.
 * @param {string} key Plain key.
 * @param {string} value
 * @param {Array<string>} descriptions Every description used with this title.
 * @returns {string}
 */
function haulingTitle (key, value, descriptions) {
  const shape = /haulcargo.*?_(atob|singletomulti|multitosingle)(?:_|$)/.exec(key);
  if (!shape || !/title/.test(key) || /~mission\((?:Location|Destination)/.test(value)) return value;
  const names = (token) => descriptions.some((d) => d.includes(`~mission(${token}|`) || d.includes(`~mission(${token})`));
  const from = shape[1] !== 'multitosingle' && names('Location') ? '~mission(Location|name)' : '';
  const to = shape[1] !== 'singletomulti' && names('Destination') ? '~mission(Destination|name)' : '';
  const title = value.trim()
    .replace(/\s+Rank\s+-+\s*/, ' | ')
    .replace(/\bCargo Haul\b/, 'Haul')
    .replace(/\bDirect\b/, '<EM3>DIRECT</EM3>');
  const route = from && to ? `${from} > ${to}` : (from ? `from ${from}` : (to ? `to ${to}` : ''));
  return route ? `${title} | ${route}` : title;
}

/** Display edits that depend only on the key. */
function displayText (key, value, rules) {
  if (rules.attachments && ATTACHMENT_NAMES[key]) return { rule: 'attachments', value: ATTACHMENT_NAMES[key] };
  if (rules.miningDisplay && MINING_DISPLAY[key]) return { rule: 'miningDisplay', value: MINING_DISPLAY[key] };
  if (rules.targetRisk && /_danger_\d+$/.test(key) && TARGET_RISK[value.trim().toLowerCase()]) {
    return { rule: 'targetRisk', value: TARGET_RISK[value.trim().toLowerCase()] };
  }
  if (rules.stations && /socialstation/.test(key) && value.startsWith("People's Service Station")) {
    // The game's own mission text places this one: "… Delta at NYX1 L1".
    const place = /nyx_socialstation_002a?$/.test(key) ? ' (Nyx I L1)' : '';
    return { rule: 'stations', value: value.trimEnd().replace("People's Service Station", 'PSS') + place };
  }
  if (rules.refuelingGuide && key === 'journal_general_refueling_content') {
    return { rule: 'refuelingGuide', value: `${REFUELING_TIPS}\\n\\n${value}` };
  }
  return null;
}

/**
 * Apply GoonStrings rules to a base global.ini.
 * @param {string|Buffer} input Base global.ini (from Data.p4k).
 * @param {Object} [opts]
 * @param {Object} [opts.rules] Rule switches (see DEFAULT_RULES).
 * @param {string} [opts.marker] Value for the marker key (omit for none).
 * @param {object} [opts.database] The game's `DataCore` database; without it
 *   contracts are left as they are.
 * @returns {{ text: string, stats: Object<string, number> }}
 */
function buildStrings (input, opts = {}) {
  const rules = Object.assign({}, DEFAULT_RULES, opts.rules || {});
  const ini = parseIni(input);
  const stats = {};
  for (const rule of Object.keys(DEFAULT_RULES)) stats[rule] = 0;
  stats.titles = 0;

  const descs = new Map();
  const stems = new Map();
  for (const l of ini.lines) {
    if (l.key === null) continue;
    const key = plainKey(l.key);
    if (!key.startsWith('item_desc')) continue;
    descs.set(key.slice('item_desc'.length), l.value);
    if (!stems.has(itemStem(key))) stems.set(itemStem(key), l.value);
  }
  const texts = new Map();
  for (const l of ini.lines) if (l.key !== null) texts.set(plainKey(l.key), l.value.trim());
  const text = (key) => texts.get(key) || '';
  const contracts = opts.database ? new MissionFacts(opts.database, text).contracts() : [];
  const titles = byKey(contracts, 'title');
  const descriptions = byKey(contracts, 'description');
  // A component's kind and label make a bare name like SnowBlind meaningful.
  const itemText = (item) => {
    const name = text(item.name);
    if (!name || /^<=.*=>$/.test(name)) return '';
    const fields = descriptionFields(stems.get(itemStem(item.name)));
    const label = componentLabel(fields);
    return label ? `${name} (${fields['item type'] || fields.type}, ${label})` : name;
  };
  const rarity = opts.database && rules.miningGuide ? mining.rarities(opts.database) : new Map();
  const illegal = new Set(ILLEGAL_SUBSTANCES.map((s) => s.toLowerCase()));

  const out = [];
  for (const l of ini.lines) {
    if (l.key === null) { out.push(l); continue; }
    if (l.key === MARKER_KEY) continue;
    const key = plainKey(l.key);
    let value = l.value;
    if (key.startsWith('item_name') && value.trim()) {
      const desc = descs.has(key.slice('item_name'.length)) ? descs.get(key.slice('item_name'.length)) : stems.get(itemStem(key));
      const fields = descriptionFields(desc);
      const comp = rules.components ? componentLabel(fields) : null;
      const missile = !comp && rules.missiles ? missileLabel(fields) : null;
      if (comp) { value = `${comp} ${value}`; stats.components++; }
      if (missile) { value = `${missile} ${value}`; stats.missiles++; }
    }
    if (isCommodityNameKey(l.key) && value.trim()) {
      if (rules.raw) {
        const raw = /^Raw\s+(.+)$/.exec(value.trim()) || /^(.+?)\s*\(R\)$/.exec(value.trim());
        if (raw) { value = `${raw[1]} (Raw)`; stats.raw++; }
      }
      if (rules.abbreviations && /\(R(?:aw)?\)\s*$/.test(value)) {
        for (const [long, short] of Object.entries(ORE_ABBREVIATIONS)) {
          if (value.startsWith(long)) { value = short + value.slice(long.length); stats.abbreviations++; }
        }
      }
      if (rules.illegal && illegal.has(value.trim().toLowerCase())) {
        value = `[!] ${value}`;
        stats.illegal++;
      }
    }
    const display = displayText(key, value, rules);
    if (display) { value = display.value; stats[display.rule]++; }
    const ore = rules.signatures && value.trim() ? mining.SIGNATURE_KEY.exec(key) : null;
    if (ore && mining.signatureOf(ore[1])) { value = `${value.trimEnd()} (RS ${mining.signatureOf(ore[1])})`; stats.signatures++; }
    if (rarity.size && key === mining.GUIDE_KEY) {
      const guide = mining.groupGuide(value, rarity);
      if (guide !== value) { value = guide; stats.miningGuide++; }
    }
    // The menu's version line shows the pack is loaded.
    if (opts.marker && key === 'frontend_pu_version' && value.trim()) value = `${value.trimEnd()} | GoonStrings`;
    // An empty text stays empty: the game treats it as "nothing to show".
    if (titles.has(key) && value.trim()) {
      const variants = titles.get(key);
      if (rules.routes) {
        const title = haulingTitle(key, value, [...new Set(variants.map((v) => text(v.description)))]);
        if (title !== value) { value = title; stats.routes++; }
      }
      const label = titleLabel(variants, rules);
      if (label) { value = `${value.trimEnd()} ${label}`; stats.titles++; }
    }
    if (descriptions.has(key) && value.trim()) {
      const label = new DescriptionLabel(descriptions.get(key), rules, text, itemText).build();
      if (label.text) {
        value = `${value.replace(/(?:\s|\\n)+$/, '')}\\n\\n${label.text}`;
        for (const section of label.sections) stats[section]++;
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

/** Names one version of a file, e.g. `deadbeef:12`. */
function entryMark (entry) {
  return `${(Number(entry && entry.crc) >>> 0).toString(16).padStart(8, '0')}:${Number(entry && entry.usize) || 0}`;
}

/**
 * Marker value naming the source and rules a file was built from.
 * @param {{ crc: number, usize: number }} source p4k entry (or any crc/size).
 * @param {string} [appVersion]
 * @param {{ crc: number, usize: number }} [database] p4k entry of the game's database.
 * @returns {string}
 */
function markerFor (source, appVersion, database) {
  const parts = [`r${RULES_VERSION}`, `src=${entryMark(source)}`];
  if (database) parts.push(`data=${entryMark(database)}`);
  if (appVersion) parts.push(`app=${appVersion}`);
  return parts.join(' ');
}

/**
 * Read the marker back out of an installed file.
 * @param {string|Buffer} input
 * @returns {null|{ raw: string, rules: (number|null), src: (string|null), data: (string|null), app: (string|null) }}
 */
function readMarker (input) {
  const text = Buffer.isBuffer(input) ? input.toString('utf8') : String(input || '');
  const m = new RegExp(`(?:^|\\n)\\ufeff?${MARKER_KEY}=([^\\r\\n]*)`).exec(text);
  if (!m) return null;
  const raw = m[1].trim();
  const rules = /(?:^|\s)r(\d+)(?:\s|$)/.exec(raw);
  const src = /(?:^|\s)src=(\S+)/.exec(raw);
  const data = /(?:^|\s)data=(\S+)/.exec(raw);
  const app = /(?:^|\s)app=(\S+)/.exec(raw);
  return { raw, rules: rules ? Number(rules[1]) : null, src: src ? src[1] : null, data: data ? data[1] : null, app: app ? app[1] : null };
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
  entryMark,
  markerFor,
  readMarker,
  sha256
};
