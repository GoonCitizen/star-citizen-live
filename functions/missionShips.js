'use strict';

/**
 * Ships a Star Citizen contract can spawn, from the game's DataCore database.
 *
 * A contract asks for ships by tag (faction, difficulty, model), and a ship can
 * be picked when it carries every tag asked for and none of the refused ones.
 * The tags describe them (`Medium Criminal Combat Ship`), and where they come to
 * a few ships those are named too.
 *
 * Pure: database in, plain data out.
 */

/** Tags that set a ship up once it is picked (pilot skill, cargo, …) and never pick it. */
const SETUP_TAGS = ['AI/Spawning/Identifier', 'AI/SkillDefinitions', 'AI/Ship/SpawnFlags', 'AI/CargoManifest', 'AI/CrewManifest'];
const UNSAID_TAGS = SETUP_TAGS.concat('AI/Spawning/GameMode');
/** Word order of a described ship: difficulty, faction, then the rest. */
const WORD_ORDER = ['AI/Ship/CombatClass/', 'AI/Faction/'];
const MODEL_TAGS = ['Ship/Model/', 'Global/Ship/ShipModel/'];
/** Name this many ships at most; more are described by their tags. */
const NAMED_SHIPS = 3;

/** Words that already say a description is of a ship. */
const SHIP_WORD = /\b(?:Ship|Fighter|Bomber|Interceptor|Gunship|Boat|Monitor|Destroyer|Hornet|Freighter|Transport|Drone|Probe|Turret)s?\b/i;

/** What a group of ships is there for, by the end of its property's name; first match wins. */
const ROLES = [
  [/^Ace/, 'Ace Pilot'],
  [/Friendly|Attacked|Allied|Recipient|Owner|Salvage|Cargo|Satellite|Dropship|Survey|Entities|Fake|Decoy|ToBoard|Boarded|Turret|Chicken|Island1/, null],
  [/^EscortShip$/, null],
  [/Interdiction/, 'Interdiction'],
  [/Reinforce/, 'Reinforcements'],
  [/Bomber/, 'Bombers'],
  [/Support/, 'Support Ships'],
  [/Scout/, 'Scouts'],
  [/Defending/, 'Defenders'],
  [/Heist/, 'Heist Ships'],
  [/Boss/, 'Bosses'],
  [/FinalWave/, 'Final Wave'],
  [/Target|HostileObject|Polaris$/, 'Targets'],
  [/Wave/, 'Wave'],
  [/Hostile|Enem|ShipsToSpawn|Combatant|Hijacker|Ambuscade/, 'Hostiles']
];
const ORDER = ['Hostiles', 'Targets', 'Defenders', 'Wave', 'Final Wave', 'Bosses', 'Heist Ships', 'Bombers', 'Support Ships', 'Scouts', 'Reinforcements', 'Interdiction', 'Ambush', 'Ace Pilot'];
/** Groups on the player's side inside an otherwise hostile property. */
const FRIENDLY_GROUP = /friendly|todefend|allies|civill?ian/i;
/** Which setting holds the chance that a role appears at all. */
const CHANCES = {
  'Ace Pilot': /^AcePilotChance$/,
  Reinforcements: /^(?:Escort)?Reinforcements?(?:Spawn)?Chance$|^ChanceOfReinforcements$/,
  Interdiction: /^InterdictionChance$/,
  Hostiles: /^PercentageChanceOfEncounter$/,
  Ambush: /^PercentageChanceOfEncounter$/
};

/** `AllEncounters_AcePilot_BP` → `{ scene: 'AllEncounters', part: 'AcePilot' }`. */
function nameParts (variable) {
  const bare = String(variable || '').replace(/_BP\d*$/, '');
  const at = bare.lastIndexOf('_');
  return { scene: at < 0 ? '' : bare.slice(0, at), part: bare.slice(at + 1) };
}

function roleOf (variable) {
  const { scene, part } = nameParts(variable);
  // Patrols: a second set of targets that joins later, by its own reinforcement chance.
  if (scene === 'InvisibleTimer' && part === 'MissionTargets') return 'Reinforcements';
  const found = ROLES.find(([pattern]) => pattern.test(part));
  if (!found) return null;
  return found[1] === 'Hostiles' && /^DropoffLocation/.test(scene) ? 'Ambush' : found[1];
}

/** `VeryEasy` → `Very Easy`, `Cutlass_Black` → `Cutlass Black`. */
function words (tagName) {
  return String(tagName).replace(/Raiting(?=\d|$)/, 'Rating ').replace(/([a-z0-9])(?=[A-Z])|_+/g, '$1 ').replace(/\s+/g, ' ').trim();
}

/** The chance a float or integer property gives, from its weighted options; null when it has none. */
function chanceOf (property) {
  const options = (property.value.options || []).filter(Boolean);
  const total = options.reduce((sum, o) => sum + o.weighting, 0);
  if (!total) return null;
  const mean = options.reduce((sum, o) => sum + o.value * o.weighting, 0) / total;
  return property.value.type === 'MissionPropertyValue_Integer' ? mean / 100 : mean;
}

class MissionShips {
  /**
   * @param {object} db A `DataCore` database.
   * @param {(key: string) => string} text Localized text for a key (`@` allowed).
   */
  constructor (db, text) {
    this.db = db;
    this.text = text;
    this._picks = new Map();
  }

  /** Tag identifier → `{ name, path, parents }`, with every tag above it. */
  _tags () {
    if (this._tagTree) return this._tagTree;
    const names = new Map();
    const parentOf = new Map();
    for (const record of this.db.recordsOf('Tag')) {
      const tag = this.db.read(record);
      names.set(record.identifier, tag.tagName);
      for (const child of tag.children || []) if (child) parentOf.set(child.recordIdentifier, record.identifier);
    }
    this._tagTree = new Map();
    for (const identifier of names.keys()) {
      const line = [];
      for (let at = identifier; at && names.has(at) && !line.includes(at); at = parentOf.get(at)) line.unshift(at);
      this._tagTree.set(identifier, { name: names.get(identifier), path: line.map((i) => names.get(i)).join('/'), line });
    }
    return this._tagTree;
  }

  /** Every ship with a name, with its tags (and those above them) and file name. */
  _ships () {
    if (this._shipList) return this._shipList;
    const tags = this._tags();
    this._shipList = [];
    for (const record of this.db.recordsOf('EntityClassDefinition')) {
      const file = this.db.fileOf(record).toLowerCase();
      if (!file.includes('/entities/spaceships/') || file.includes('_template')) continue;
      const entity = this.db.read(record);
      const vehicle = (entity.Components || []).find((c) => c && c.type === 'VehicleComponentParams');
      const name = vehicle ? this.text(vehicle.vehicleName) : '';
      if (!name) continue;
      const carried = new Set();
      for (const link of entity.tags || []) {
        const tag = link && tags.get(link.recordIdentifier);
        if (tag) for (const identifier of tag.line) carried.add(identifier);
      }
      this._shipList.push({ name, carried, file: `_${file.split('/').pop().replace(/\.xml$/, '')}_` });
    }
    return this._shipList;
  }

  _match (wanted, refused, filePart) {
    const names = this._ships()
      .filter((s) => wanted.every((t) => s.carried.has(t)) && !refused.some((t) => s.carried.has(t)) && s.file.includes(filePart))
      .map((s) => s.name);
    return [...new Set(names)].sort();
  }

  /** What one spawn option can put in the sky, as text; '' when it cannot be told. */
  describe (option) {
    const links = (list) => ((list && list.tags) || []).filter(Boolean).map((t) => t.recordIdentifier);
    const tags = this._tags();
    const under = (families) => (id) => tags.has(id) && families.some((f) => tags.get(id).path.startsWith(f));
    const setup = under(SETUP_TAGS);
    const model = under(MODEL_TAGS);
    const wanted = links(option.tags).filter((id) => tags.has(id) && !setup(id));
    const refused = links(option.negativeTags);
    if (!wanted.length) return '';
    const key = `${wanted.join()}!${refused.join()}`;
    if (this._picks.has(key)) return this._picks.get(key);

    let names = this._match(wanted, refused, '');
    const models = wanted.filter(model);
    if (!names.length && models.length) {
      // Newer ships carry only their series tag; their file name still names the model.
      names = this._match(wanted.filter((id) => !model(id)), refused, `_${tags.get(models[0]).name.toLowerCase()}_`);
    }
    const rank = (path) => { const at = WORD_ORDER.findIndex((f) => path.startsWith(f)); return at < 0 ? WORD_ORDER.length : at; };
    const said = wanted.map((id) => tags.get(id)).filter((t) => !UNSAID_TAGS.some((f) => t.path.startsWith(f)))
      .sort((a, b) => rank(a.path) - rank(b.path));
    const spoken = [...new Set(said.map((t) => words(t.name)))].join(' ');
    const few = names.length > 0 && names.length <= NAMED_SHIPS ? names.join(' / ') : '';
    let result;
    if (models.length) {
      result = few || (names.length ? `${spoken} (any variant)` : spoken);
    } else {
      // `Hard Criminal` alone does not say what is coming.
      const unnamed = said.every((t) => rank(t.path) < WORD_ORDER.length) || /Distortion$/.test(spoken);
      const description = unnamed && !SHIP_WORD.test(spoken) ? `${spoken} Ship`.trim() : spoken;
      result = few ? (description ? `${description} (${few})` : few) : description;
    }
    this._picks.set(key, result);
    return result;
  }

  /** `2x Aegis Gladius, 1x Medium Criminal Combat Ship or 3x …` */
  _group (group) {
    const slots = new Map();
    for (const slot of group.ships || []) {
      const options = new Map();
      for (const option of (slot && slot.options) || []) {
        const label = option && option.concurrentAmount > 0 ? this.describe(option) : '';
        if (label) options.set(`${option.concurrentAmount}x ${label}`, { amount: option.concurrentAmount, label });
      }
      if (!options.size) continue;
      const line = [...options.keys()].join(' or ');
      // Equal single-choice slots add up: 1x + 1x of the same reads 2x.
      if (options.size === 1) {
        const { amount, label } = [...options.values()][0];
        const same = slots.get(label);
        slots.set(label, { amount: amount + (same ? same.amount : 0), label });
      } else {
        const same = slots.get(line);
        slots.set(line, { times: 1 + (same ? same.times : 0), line });
      }
    }
    return [...slots.values()].map((s) => (s.label ? `${s.amount}x ${s.label}` : (s.times > 1 ? `${s.times} times (${s.line})` : s.line))).join(', ');
  }

  /**
   * @param {Array<object>} properties A contract's mission properties.
   * @returns {Array<{ role: string, chance: (number|null), ships: string }>} In
   *   reading order; groups on the player's side are left out.
   */
  expected (properties) {
    const rows = [];
    for (const property of properties) {
      if (property.value.type !== 'MissionPropertyValue_ShipSpawnDescriptions') continue;
      const role = roleOf(property.missionVariableName);
      if (!role) continue;
      const { scene } = nameParts(property.missionVariableName);
      const setting = CHANCES[role] && properties.find((p) => {
        const other = nameParts(p.missionVariableName);
        return other.scene === scene && CHANCES[role].test(other.part);
      });
      const chance = setting ? chanceOf(setting) : null;
      if (chance === 0) continue;
      for (const group of property.value.spawnDescriptions || []) {
        if (!group || FRIENDLY_GROUP.test(group.Name || '')) continue;
        const ships = this._group(group);
        if (ships && !rows.some((r) => r.role === role && r.ships === ships && r.chance === chance && r.scene !== scene)) rows.push({ role, chance, ships, scene });
      }
    }
    return rows.sort((a, b) => ORDER.indexOf(a.role) - ORDER.indexOf(b.role)).map(({ role, chance, ships }) => ({ role, chance, ships }));
  }
}

module.exports = { MissionShips, roleOf };
