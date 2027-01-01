'use strict';

/**
 * Mining help for GoonStrings: the radar signature beside each ore a scan
 * objective names, and the journal's "where to mine" list in order of rarity.
 *
 * Rarity comes from the game's own rock names (`MineableRock_AsteroidRare_Gold`).
 * The game does not store the signatures, so those are measured by players.
 */

/** Radar signature of a single rock; a cluster of n reads n times as much. */
const SIGNATURES = Object.freeze({
  quantainium: 3170, stileron: 3185, savrilium: 3200, ouratite: 3370, riccite: 3385, lindinium: 3400,
  beryl: 3540, taranite: 3555, borase: 3570, gold: 3585, bexalite: 3600,
  laranite: 3825, aslarite: 3840, titanium: 3855, tungsten: 3870, agricium: 3885, torite: 3900,
  hephaestanite: 4180, tin: 4195, quartz: 4210, corundum: 4225, copper: 4240, silicon: 4255, iron: 4270, aluminium: 4285, ice: 4300
});
const RARITIES = ['Legendary', 'Epic', 'Rare', 'Uncommon', 'Common'];
/** The game spells some ores more than one way. */
const SPELLINGS = { savrillium: 'savrilium', aluminum: 'aluminium', caranite: 'carinite', beradon: 'beradom' };
const SIGNATURE_KEY = /^mineabletype_primary_([a-z]+)$/;
const GUIDE_KEY = 'journal_general_mining_compendium_content';

function oreName (name) {
  const plain = String(name).trim().toLowerCase();
  return SPELLINGS[plain] || plain;
}

function signatureOf (name) { return SIGNATURES[oreName(name)] || null; }

/** Ore → rarity, for ores mined by ship. */
function rarities (db) {
  const out = new Map();
  for (const record of db.recordsOf('EntityClassDefinition')) {
    const m = /\.MineableRock_(?:Asteroid|Surface)([A-Z][a-z]+)_([A-Za-z]+?)(?:_v\d+)?$/.exec(record.name);
    if (m && RARITIES.includes(m[1]) && m[2] !== 'TEMPLATE') out.set(oreName(m[2]), m[1]);
  }
  return out;
}

/**
 * The journal's list of ores, grouped by rarity, with signatures.
 * @param {string} value Journal text (literal `\n` separators).
 * @param {Map<string, string>} rarity
 * @returns {string} The text unchanged when it is not the list we know.
 */
function groupGuide (value, rarity) {
  const blocks = value.split(/(?:\\n)+/).filter((b) => b.trim());
  const ore = (block) => { const m = /^\s*([A-Z][a-z]+)\s+-\s+\S/.exec(block); return m ? m[1] : null; };
  const listed = blocks.filter(ore);
  if (listed.length < 5 || !listed.some((b) => rarity.has(oreName(ore(b))))) return value;
  const out = blocks.filter((b) => !ore(b));
  for (const name of RARITIES.concat('')) {
    const group = listed.filter((b) => (rarity.get(oreName(ore(b))) || '') === name);
    if (!group.length) continue;
    out.push([`<EM4>${name || 'Hand and Vehicle Mining'}</EM4>`].concat(group.map((b) => {
      const signature = signatureOf(ore(b));
      return signature ? b.trim().replace(/\s+-\s+/, ` (RS ${signature}) - `) : b.trim();
    })).join('\\n'));
  }
  return out.join('\\n\\n');
}

module.exports = { SIGNATURES, SIGNATURE_KEY, GUIDE_KEY, signatureOf, rarities, groupGuide };
