#!/usr/bin/env node
'use strict';

/**
 * Rebuild the reference collections in data/knowledge/ from the Star Citizen
 * Wiki API (https://api.star-citizen.wiki): ships with stats and fittings, and
 * the components they carry. Numbers and names only: no artwork, no lore text.
 *
 * Each file describes itself (label, categories, stats with units, table
 * columns), so another collection such as mining tools is one more
 * definition here; `functions/knowledge.js` and the pages read any of them.
 *
 * Usage: npm run refresh:knowledge [-- --cache=<folder>]
 *   --cache keeps the downloaded answers, to rebuild without asking again.
 */

const fs = require('fs');
const path = require('path');

const API = 'https://api.star-citizen.wiki/api';
const OUT = path.join(__dirname, '..', 'data', 'knowledge');
const CATALOG = path.join(__dirname, '..', 'data', 'ships', 'catalog.json');
const SOURCE = { name: 'Star Citizen Wiki API', url: 'https://api.star-citizen.wiki' };

/** Names the game never shows: placeholders and internal ids such as `radr_rsi_s04`. */
const PLACEHOLDER = /placeholder|^null$|^@|_/i;
/** Collector, executive, and show editions: same hull, other paint or loadout. */
const EDITION = /-(collector|exec|bis\d+|plat|btala)(-|$)/;

const english = (field) => (field && typeof field === 'object' ? field.en_EN || null : field) || null;
const title = (text) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : null);
const usable = (name) => !!name && !PLACEHOLDER.test(name);
const scaled = (value, by, digits = 1) => (value == null ? null : Number((value / by).toFixed(digits)));
const percent = (value) => (value == null ? null : Math.round(value * 100));

/** Drop what the source does not know, so a page never shows an empty stat. */
function known (stats) {
  return Object.fromEntries(Object.entries(stats)
    .filter(([, value]) => value != null && value !== '' && !(typeof value === 'number' && !(Math.abs(value) < 1e30)))
    .map(([key, value]) => [key, typeof value === 'number' && value >= 1000 ? Math.round(value) : value]));
}

/** Zero means "not recorded" for these, and a float's maximum "no limit": neither is a reading. */
const positive = (value) => (value > 0 && value < 1e30 ? value : null);

function cheapest (prices, field) {
  const rows = ((prices && prices[field === 'price_buy' ? 'purchase' : 'rental']) || []).filter((row) => row[field] > 0);
  rows.sort((a, b) => a[field] - b[field]);
  return rows.length ? { price: rows[0][field], at: rows[0].terminal_name || null, places: rows.length } : null;
}

const stat = (group, key, label, unit) => Object.assign({ group, key, label }, unit ? { unit } : {});

// ---------------------------------------------------------------- components

const NUMBER = {
  em: stat('General', 'em', 'EM signature'),
  power: stat('General', 'power', 'Power use', 'segments'),
  hp: stat('General', 'hp', 'Component health')
};

const COMPONENT_CATEGORIES = {
  Shield: ['Shield generators', (i) => ({ shieldHp: i.shield.max_health, shieldRegen: i.shield.regen_rate, shieldDelay: i.shield.regen_delay && i.shield.regen_delay.damage })],
  PowerPlant: ['Power plants', (i) => ({ powerOutput: i.power_plant.power_segment_generation })],
  Cooler: ['Coolers', (i) => ({ coolingOutput: i.cooler.coolant_segment_generation })],
  QuantumDrive: ['Quantum drives', ({ quantum_drive: q }) => ({
    quantumSpeed: scaled(q.standard_jump.drive_speed, 1e6), quantumSpool: q.standard_jump.spool_up_time,
    quantumCooldown: q.standard_jump.cooldown_time, quantumFuelRate: scaled(q.quantum_fuel_requirement, 1, 3)
  })],
  JumpDrive: ['Jump drives', ({ jump_drive: j }) => ({ alignmentRate: j.alignment_rate, tuningRate: j.tuning_rate, jumpFuel: j.fuel_usage_efficiency_multiplier })],
  Radar: ['Radars', ({ radar: r }) => ({
    aimAssist: r.aim_assist && r.aim_assist.distance_max_assignment, infrared: percent(r.sensitivity.infrared),
    electromagnetic: percent(r.sensitivity.electromagnetic), crossSection: percent(r.sensitivity.cross_section)
  })],
  LifeSupportGenerator: ['Life support', () => ({})],
  WeaponGun: ['Ship guns', ({ vehicle_weapon: w }) => ({
    dps: w.damage && w.damage.burst, sustainedDps: w.damage && w.damage.sustained_60s, alpha: w.damage && w.damage.alpha_total,
    rpm: w.rpm, range: w.range, projectileSpeed: w.ammunition && positive(w.ammunition.speed), rounds: positive(w.capacity), gunType: w.type
  })],
  MissileLauncher: ['Missile racks', (i) => ({ missiles: i.missile_rack && positive(i.missile_rack.missile_count), missileSize: i.missile_rack && i.missile_rack.missile_size })],
  Missile: ['Missiles and torpedoes', ({ missile: m }) => ({
    damage: m.damage_total, tracking: { CrossSection: 'Cross section', Infrared: 'Infrared', Electromagnetic: 'Electromagnetic' }[m.signal_type] || m.signal_type,
    lockTime: m.lock_time, lockRange: m.lock_range_max, projectileSpeed: m.speed, blastRadius: m.explosion_radius_max
  })],
  Bomb: ['Bombs', ({ bomb: b }) => ({ damage: b.damage_total, blastRadius: b.explosion_radius_max, armTime: b.arm_time })],
  EMP: ['EMP generators', ({ emp: e }) => ({ distortion: e.distortion_damage, blastRadius: e.emp_radius, chargeTime: e.charge_duration, cooldown: e.cooldown_duration })],
  QuantumInterdictionGenerator: ['Quantum interdiction', ({ quantum_interdiction_generator: q }) => ({ jammerRange: q.jammer_range, chargeTime: q.charge_duration, cooldown: q.cooldown_duration })],
  TractorBeam: ['Tractor beams', tractor],
  TowingBeam: ['Tractor beams', tractor],
  SalvageHead: ['Salvage heads', (i) => ({ range: i.vehicle_weapon && i.vehicle_weapon.range })]
};

function tractor ({ tractor_beam: t }) {
  return { tractorForce: scaled(t.max_force, 1000), range: t.max_distance, fullStrengthRange: t.full_strength_distance };
}

const COMPONENT_STATS = [
  stat('Performance', 'shieldHp', 'Shield strength', 'HP'), stat('Performance', 'shieldRegen', 'Regeneration', 'HP/s'),
  stat('Performance', 'shieldDelay', 'Delay after damage', 's'),
  stat('Performance', 'powerOutput', 'Power output', 'segments'), stat('Performance', 'coolingOutput', 'Cooling output', 'segments'),
  stat('Performance', 'quantumSpeed', 'Quantum speed', 'Mm/s'), stat('Performance', 'quantumSpool', 'Spool time', 's'),
  stat('Performance', 'quantumCooldown', 'Cooldown', 's'), stat('Performance', 'quantumFuelRate', 'Fuel use', 'SCU per Gm'),
  stat('Performance', 'alignmentRate', 'Alignment rate'), stat('Performance', 'tuningRate', 'Tuning rate'), stat('Performance', 'jumpFuel', 'Fuel multiplier', '×'),
  stat('Performance', 'infrared', 'IR sensitivity', '%'), stat('Performance', 'electromagnetic', 'EM sensitivity', '%'),
  stat('Performance', 'crossSection', 'Cross-section sensitivity', '%'), stat('Performance', 'aimAssist', 'Aim assist range', 'm'),
  stat('Performance', 'gunType', 'Weapon type'), stat('Performance', 'dps', 'Damage per second'),
  stat('Performance', 'sustainedDps', 'Sustained for 60 s', 'dps'), stat('Performance', 'alpha', 'Damage per shot'),
  stat('Performance', 'rpm', 'Fire rate', 'rpm'), stat('Performance', 'rounds', 'Rounds'),
  stat('Performance', 'missiles', 'Missiles held'), stat('Performance', 'missileSize', 'Missile size'),
  stat('Performance', 'damage', 'Damage'), stat('Performance', 'distortion', 'Distortion damage'), stat('Performance', 'tracking', 'Tracks'),
  stat('Performance', 'lockTime', 'Lock time', 's'), stat('Performance', 'lockRange', 'Lock range', 'm'),
  stat('Performance', 'projectileSpeed', 'Projectile speed', 'm/s'), stat('Performance', 'blastRadius', 'Blast radius', 'm'),
  stat('Performance', 'armTime', 'Arming time', 's'), stat('Performance', 'chargeTime', 'Charge time', 's'),
  stat('Performance', 'cooldown', 'Cooldown', 's'), stat('Performance', 'jammerRange', 'Jammer range', 'm'),
  stat('Performance', 'tractorForce', 'Pull force', 'kN'), stat('Performance', 'range', 'Range', 'm'),
  stat('Performance', 'fullStrengthRange', 'Full strength to', 'm'),
  stat('General', 'size', 'Size'), stat('General', 'grade', 'Grade'), stat('General', 'class', 'Class'),
  NUMBER.power, NUMBER.em, NUMBER.hp,
  stat('Buying', 'price', 'Lowest price', 'aUEC'), stat('Buying', 'priceAt', 'Sold at'), stat('Buying', 'pricePlaces', 'Shops')
];

/** The game files some tractor beams under salvage. */
const definitionOf = (item) => COMPONENT_CATEGORIES[item.tractor_beam || /tractor beam/i.test(item.name) ? 'TractorBeam' : item.type];

function componentRecord (item) {
  const definition = COMPONENT_CATEGORIES[item.type] && definitionOf(item);
  if (!definition || !usable(item.name)) return null;
  const [category, read] = definition;
  const price = cheapest(item.uex_prices, 'price_buy');
  const usage = item.resource_network && item.resource_network.usage;
  let performance = {};
  try { performance = read(item); } catch (_) { /* the source has no stats for it */ }
  return {
    slug: item.slug,
    name: String(item.name).trim(),
    category,
    manufacturer: item.manufacturer && usable(item.manufacturer.name) ? item.manufacturer.name : null,
    stats: known(Object.assign(performance, {
      size: item.size,
      // Guns, missiles, and tools all say grade A; only components are graded.
      grade: item.class ? item.grade : null,
      class: item.class || null,
      power: item.type === 'PowerPlant' ? null : usage && usage.power && positive(usage.power.max),
      em: item.emission && positive(item.emission.em_max),
      hp: item.durability && positive(item.durability.health),
      price: price && price.price,
      priceAt: price && price.at,
      pricePlaces: price && price.places
    }))
  };
}

/**
 * One record per component. The game holds several copies of some: those that
 * perform the same become one (the sold copy, if any), and a copy that no shop
 * sells and no ship carries is left out when a real one has the same name.
 * @param {object[]} items
 * @param {Set<string>} used uuids of items fitted to a ship
 * @returns {{ records: object[], byUuid: Map<string, string> }} `byUuid`: item uuid → slug
 */
function buildComponents (items, used) {
  const performance = COMPONENT_STATS.filter((s) => s.group === 'Performance').map((s) => s.key);
  // Within 2%: a turret's copy of a gun may differ by a rounding.
  const alike = (a, b) => performance.every((key) => a[key] === b[key] ||
    (typeof a[key] === 'number' && typeof b[key] === 'number' && Math.abs(a[key] - b[key]) <= 0.02 * Math.max(a[key], b[key])));
  const named = new Map();
  for (const item of items) {
    const record = componentRecord(item);
    if (!record || !record.slug) continue;
    const key = [record.category, record.name, record.stats.size].join('|');
    named.set(key, (named.get(key) || []).concat({ item, record, real: used.has(item.uuid) || !!record.stats.price }));
  }
  const records = [];
  const byUuid = new Map();
  for (const copies of named.values()) {
    const real = copies.filter((c) => c.real);
    const kept = [];
    for (const { item, record } of (real.length ? real : copies).sort((a, b) => !!b.record.stats.price - !!a.record.stats.price)) {
      let same = kept.find((k) => alike(k.stats, record.stats));
      if (!same) kept.push(same = record);
      byUuid.set(item.uuid, same.slug);
    }
    records.push(...kept);
  }
  return { records, byUuid };
}

// --------------------------------------------------------------------- ships

const SHIP_STATS = [
  stat('Overview', 'role', 'Role'), stat('Overview', 'size', 'Size'), stat('Overview', 'status', 'Status'),
  stat('Overview', 'crew', 'Crew'), stat('Overview', 'length', 'Length', 'm'), stat('Overview', 'width', 'Width', 'm'),
  stat('Overview', 'height', 'Height', 'm'), stat('Overview', 'mass', 'Mass', 't'),
  stat('Cargo and crew', 'cargo', 'Cargo', 'SCU'), stat('Cargo and crew', 'largestBox', 'Largest box', 'SCU'),
  stat('Cargo and crew', 'ore', 'Ore', 'SCU'), stat('Cargo and crew', 'beds', 'Beds'),
  stat('Cargo and crew', 'medicalTier', 'Best medical bed'), stat('Cargo and crew', 'weaponSlots', 'Weapon rack slots'),
  stat('Flight', 'scm', 'Combat speed (SCM)', 'm/s'), stat('Flight', 'nav', 'Top speed (NAV)', 'm/s'),
  stat('Flight', 'boost', 'Boost speed', 'm/s'), stat('Flight', 'zeroToScm', '0 to SCM', 's'),
  stat('Flight', 'mainAcceleration', 'Main thrust', 'g'), stat('Flight', 'pitch', 'Pitch', '°/s'),
  stat('Flight', 'yaw', 'Yaw', '°/s'), stat('Flight', 'roll', 'Roll', '°/s'), stat('Flight', 'hydrogen', 'Hydrogen fuel', 'SCU'),
  stat('Quantum travel', 'quantumSpeed', 'Speed', 'Mm/s'), stat('Quantum travel', 'quantumRange', 'Range', 'Gm'),
  stat('Quantum travel', 'quantumSpool', 'Spool time', 's'), stat('Quantum travel', 'quantumFuel', 'Quantum fuel', 'SCU'),
  stat('Firepower', 'pilotDps', 'Pilot guns', 'dps'), stat('Firepower', 'pilotAlpha', 'Pilot damage per volley'),
  stat('Firepower', 'turretDps', 'Turrets', 'dps'), stat('Firepower', 'missiles', 'Missiles'),
  stat('Firepower', 'missileDamage', 'Missile damage, all'),
  stat('Defence', 'shieldHp', 'Shields', 'HP'), stat('Defence', 'shieldRegen', 'Shield regeneration', 'HP/s'),
  stat('Defence', 'shieldFaces', 'Shield faces'), stat('Defence', 'hullHp', 'Hull', 'HP'), stat('Defence', 'armorHp', 'Armor', 'HP'),
  stat('Defence', 'physicalTaken', 'Physical damage taken', '%'), stat('Defence', 'energyTaken', 'Energy damage taken', '%'),
  stat('Defence', 'infrared', 'IR signature'), stat('Defence', 'electromagnetic', 'EM signature'),
  stat('Cost', 'price', 'Lowest price', 'aUEC'), stat('Cost', 'priceAt', 'Sold at'), stat('Cost', 'rent', 'Rent per day from', 'aUEC'),
  stat('Cost', 'pledge', 'Pledge price', 'USD'), stat('Cost', 'claimTime', 'Insurance claim', 'min'),
  stat('Cost', 'expediteCost', 'Expedite fee', 'aUEC')
];

/** The game's career names, with one-off and doubled ones folded in. */
const CAREERS = { Transporter: 'Transport', Destroyer: 'Combat', Gunship: 'Combat', 'Snub Fighter': 'Combat', Starter: 'Multi-Role', Generalist: 'Multi-Role', Competition: 'Racing' };

function shipStats (v) {
  const speed = v.speed || {}; const agility = v.agility || {}; const quantum = v.quantum || {};
  const weapons = v.weaponry || {}; const armor = v.armor || {}; const signature = v.signature || {};
  const seating = v.seating || {}; const insurance = v.insurance || {};
  const main = ((v.propulsion && v.propulsion.thrusters) || []).find((t) => t.type === 'Main');
  const price = cheapest(v.uex_prices, 'price_buy');
  const rent = cheapest(v.uex_prices, 'price_rent');
  // The source has some ranges the wrong way round.
  const crew = [v.crew && v.crew.min, v.crew && v.crew.max].filter((n) => n > 0).sort((a, b) => a - b);
  return known({
    role: v.role,
    size: title(english(v.size)),
    status: ({ 'flight-ready': 'Flight ready', 'in-concept': 'In concept', 'in-production': 'In production' })[english(v.production_status)],
    crew: v.crew && v.crew.max ? (crew[0] !== crew[crew.length - 1] ? crew.join('–') : crew[0]) : null,
    length: positive(v.dimension && v.dimension.length),
    width: positive(v.dimension && v.dimension.width),
    height: positive(v.dimension && v.dimension.height),
    mass: scaled(positive(v.mass_total), 1000),
    cargo: v.cargo_capacity,
    largestBox: v.cargo_capacity > 0 ? v.cargo_limits && v.cargo_limits.max_scu_box : null,
    ore: positive(v.ore_capacity),
    beds: positive(seating.beds),
    medicalTier: v.max_medical_tier,
    weaponSlots: v.weapon_storage && positive(v.weapon_storage.slots_total),
    scm: positive(speed.scm),
    nav: positive(speed.max),
    boost: positive(speed.boost_forward),
    zeroToScm: positive(speed.zero_to_scm),
    mainAcceleration: main && positive(main.g),
    pitch: positive(agility.pitch),
    yaw: positive(agility.yaw),
    roll: positive(agility.roll),
    hydrogen: v.fuel && positive(v.fuel.capacity),
    quantumSpeed: scaled(positive(quantum.quantum_speed), 1e6),
    quantumRange: scaled(positive(quantum.quantum_range), 1e9),
    quantumSpool: positive(quantum.quantum_spool_time),
    quantumFuel: positive(quantum.quantum_fuel_capacity),
    pilotDps: positive(weapons.pilot_dps),
    pilotAlpha: positive(weapons.pilot_alpha),
    turretDps: positive(weapons.turret_dps),
    missiles: weapons.missiles && positive(weapons.missiles.count),
    missileDamage: positive(weapons.total_missile_damage),
    shieldHp: v.shield && positive(v.shield.hp),
    shieldRegen: v.shield && positive(v.shield.regeneration),
    shieldFaces: v.shield && v.shield.hp > 0 ? v.shield.face_type : null,
    hullHp: positive(v.health),
    armorHp: positive(armor.health),
    physicalTaken: percent(positive(armor.damage_physical)),
    energyTaken: percent(positive(armor.damage_energy)),
    infrared: positive(signature.ir_shields),
    electromagnetic: positive(signature.em_shields),
    price: price && price.price,
    priceAt: price && price.at,
    rent: rent && rent.price,
    pledge: positive(v.msrp),
    claimTime: positive(insurance.claim_time),
    expediteCost: positive(insurance.expedite_cost)
  });
}

/** Visit every item in a ship's hardpoints, turret and rack contents included. */
function eachFitted (vehicle, visit) {
  const walk = (port) => {
    if (port.equipped_item) visit(port.equipped_item);
    // A carried vehicle has its own page; its fittings are not this ship's.
    if (!port.equipped_item || port.equipped_item.type !== 'Vehicle') (port.ports || []).forEach(walk);
  };
  (vehicle.ports || []).forEach(walk);
}

/** The components a ship comes with, counted. */
function fittings (vehicle, components) {
  const rows = new Map();
  eachFitted(vehicle, (item) => {
    if (usable(item.name) && (COMPONENT_CATEGORIES[item.type] || item.type === 'WeaponMining')) {
      const category = COMPONENT_CATEGORIES[item.type] ? definitionOf(item)[0] : 'Mining lasers';
      const slug = components.get(item.uuid) || null;
      const key = `${category}|${slug || item.name}`;
      const row = rows.get(key) || known({ category, slug, name: String(item.name).trim(), size: item.size, count: 0 });
      row.count = (row.count || 0) + 1;
      rows.set(key, row);
    }
  });
  return [...rows.values()];
}

/** Tell apart ships the game gives one name, by what differs in their slugs. */
function distinctNames (vehicles) {
  const groups = new Map();
  for (const v of vehicles) groups.set(v.name, (groups.get(v.name) || []).concat(v));
  const names = new Map();
  for (const [name, same] of groups) {
    const base = same.reduce((a, b) => (b.slug.length < a.slug.length ? b : a));
    let shared = 0;
    const slugs = same.map((v) => v.slug.split('-'));
    while (same.length > 1 && slugs.every((parts) => parts[shared] && parts[shared] === slugs[0][shared])) shared++;
    same.forEach((v, i) => {
      const rest = slugs[i].slice(shared).join(' ');
      const label = { gs: 'GS', bis2950: '2950 Best In Show', 'exec stealthindustrial': 'Stealth industrial' }[rest] || title(rest.replace('stealthindustrial', 'stealth industrial'));
      names.set(v.slug, same.length === 1 || !label || (v === base && same.every((o) => o === v || o.slug.startsWith(v.slug + '-')))
        ? name : `${name} (${label})`);
    });
  }
  return names;
}

/** Ships an earlier game version named otherwise: slug there → slug here. */
function formerSlugs (slugs, catalog) {
  const former = new Map();
  for (const { slug } of catalog) {
    if (slugs.has(slug)) continue;
    const base = slug.replace(/-(bis\d+|showdown|tsg|fw-25|emerald|snowblind|dunestalker)$/, '');
    const now = [`${slug}-gs`, slug.replace(/-military$/, '-gs-military'), base, `${base}-gs`].find((s) => slugs.has(s));
    if (now) former.set(now, (former.get(now) || []).concat(slug));
  }
  return former;
}

function buildShips (vehicles, components, catalog = []) {
  const listed = vehicles.filter((v) => v.slug && usable(v.name) && !/-temp-/.test(v.slug));
  const names = distinctNames(listed);
  const former = formerSlugs(new Set(listed.map((v) => v.slug)), catalog);
  return listed.map((v) => Object.assign({
    slug: v.slug,
    name: names.get(v.slug),
    category: v.is_spaceship ? (CAREERS[v.career] || v.career || 'Other') : 'Ground vehicles',
    manufacturer: (v.manufacturer && v.manufacturer.name) || null
  },
  former.has(v.slug) ? { former: former.get(v.slug) } : {},
  EDITION.test(v.slug) ? { edition: true } : {},
  { stats: shipStats(v), fitted: fittings(v, components) }));
}

// --------------------------------------------------------------------- files

const DEFINITIONS = {
  ships: {
    label: 'Ships',
    singular: 'Ship',
    order: 1,
    columns: ['role', 'size', 'crew', 'cargo', 'scm', 'pilotDps', 'shieldHp', 'hullHp', 'price'],
    stats: SHIP_STATS
  },
  components: {
    label: 'Components',
    singular: 'Component',
    order: 2,
    columns: ['size', 'grade', 'class', 'price', 'priceAt'],
    // With a category chosen, its own numbers take the place of the shop.
    categoryColumns: {
      'Shield generators': ['size', 'grade', 'class', 'shieldHp', 'shieldRegen', 'power', 'price'],
      'Power plants': ['size', 'grade', 'class', 'powerOutput', 'em', 'price'],
      Coolers: ['size', 'grade', 'class', 'coolingOutput', 'power', 'em', 'price'],
      'Quantum drives': ['size', 'grade', 'class', 'quantumSpeed', 'quantumSpool', 'quantumFuelRate', 'price'],
      'Jump drives': ['size', 'grade', 'class', 'alignmentRate', 'tuningRate', 'jumpFuel', 'price'],
      Radars: ['size', 'grade', 'class', 'infrared', 'electromagnetic', 'crossSection', 'aimAssist', 'price'],
      'Ship guns': ['size', 'gunType', 'dps', 'sustainedDps', 'alpha', 'range', 'projectileSpeed', 'price'],
      'Missile racks': ['size', 'missiles', 'missileSize', 'price'],
      'Missiles and torpedoes': ['size', 'damage', 'tracking', 'lockTime', 'lockRange', 'projectileSpeed', 'price'],
      Bombs: ['size', 'damage', 'blastRadius', 'armTime', 'price'],
      'EMP generators': ['size', 'distortion', 'blastRadius', 'chargeTime', 'cooldown'],
      'Quantum interdiction': ['size', 'jammerRange', 'chargeTime', 'cooldown'],
      'Tractor beams': ['size', 'tractorForce', 'range', 'fullStrengthRange', 'price'],
      'Salvage heads': ['size', 'tractorForce', 'range', 'price']
    },
    stats: COMPONENT_STATS
  }
};

/** One record per line, so a refresh shows as a readable diff. */
function fileText (collection, gameVersion, records) {
  const sorted = records.slice().sort((a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug));
  const head = Object.assign({ type: 'GoonCitizenKnowledge', collection }, DEFINITIONS[collection],
    { gameVersion, source: SOURCE, generatedAt: new Date().toISOString(), count: sorted.length });
  return JSON.stringify(head, null, 1).replace(/\n}$/, '') + ',\n "records": [\n' +
    sorted.map((r) => '  ' + JSON.stringify(r)).join(',\n') + '\n ]\n}\n';
}

async function main () {
  const cache = (process.argv.find((a) => a.startsWith('--cache=')) || '').slice(8);
  const get = async (route) => {
    const file = cache && path.join(cache, route.replace(/[^a-zA-Z0-9]+/g, '_') + '.json');
    if (file && fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
    const res = await fetch(`${API}/${route}`, { headers: { Accept: 'application/json', 'User-Agent': 'GoonCitizen-knowledge/1.0' } });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${route}`);
    const json = await res.json();
    if (file) { fs.mkdirSync(cache, { recursive: true }); fs.writeFileSync(file, JSON.stringify(json)); }
    return json;
  };
  const list = async (route, size) => {
    const rows = [];
    for (let page = 1, last = 1; page <= last; page++) {
      const json = await get(`${route}page%5Bsize%5D=${size}&page%5Bnumber%5D=${page}`);
      rows.push(...json.data);
      last = json.meta.last_page;
    }
    return rows;
  };

  const items = [];
  for (const type of Object.keys(COMPONENT_CATEGORIES)) {
    process.stderr.write(`Components: ${type}\n`);
    items.push(...await list(`items?filter%5Btype%5D=${type}&`, 200));
  }
  const queue = (await list('vehicles?', 50)).map((v) => v.uuid);
  process.stderr.write(`Ships: ${queue.length}\n`);
  const vehicles = [];
  // The list leaves out turret guns and rack contents; each ship's own record has them.
  await Promise.all([1, 2, 3].map(async () => {
    while (queue.length) vehicles.push((await get(`vehicles/${queue.shift()}`)).data);
  }));

  const catalog = JSON.parse(fs.readFileSync(CATALOG, 'utf8')).ships;
  vehicles.sort((a, b) => a.slug.localeCompare(b.slug)); // fetched side by side, so in no fixed order
  const used = new Set();
  vehicles.forEach((v) => eachFitted(v, (item) => used.add(item.uuid)));
  const { records, byUuid } = buildComponents(items, used);
  const ships = buildShips(vehicles, byUuid, catalog);
  if (ships.length < 200 || records.length < 300) throw new Error(`Too few records (${ships.length} ships, ${records.length} components): keeping the files as they are`);
  const gameVersion = vehicles[0].version;
  fs.mkdirSync(OUT, { recursive: true });
  for (const [collection, rows] of [['ships', ships], ['components', records]]) {
    fs.writeFileSync(path.join(OUT, `${collection}.json`), fileText(collection, gameVersion, rows));
    process.stderr.write(`Wrote ${rows.length} ${collection}\n`);
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

module.exports = { buildComponents, buildShips, distinctNames, fileText };
