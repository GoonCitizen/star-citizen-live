'use strict';

/**
 * Turn mission facts (`functions/missionFacts.js`) into the text GoonStrings
 * adds to contract titles and descriptions.
 *
 * Many contracts share one title or description, so each label covers every
 * variant that uses the text. Variants the game actually offers win over ones
 * it does not; where offered variants differ, the label says so.
 *
 * Pure: facts and a text lookup in, label text out.
 */

const BREAK = '\\n';
/** Ship line-ups listed for one description; the text box scrolls, but not forever. */
const VERSIONS = 6;
const heading = (text) => `<EM4>${text}</EM4>`;
const number = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ',');
const unique = (list) => [...new Set(list)];
const signed = (n) => (n < 0 ? `-${number(-n)}` : number(n));

/** Variants worth describing: what is offered now, else older missions, else the rest. */
function shown (variants) {
  for (const test of [(v) => v.released && !v.older, (v) => v.released]) {
    const found = variants.filter(test);
    if (found.length) return found;
  }
  return variants;
}

/** The reputation a contract is mainly about: its own organization and track. */
function mainReputation (variant) {
  const gains = variant.reputation.filter((r) => r.amount > 0);
  return gains.find((r) => r.faction === variant.faction && r.track === variant.track) ||
    gains.find((r) => r.faction === variant.faction) || gains[0] || null;
}

function amounts (list) {
  const sorted = unique(list).sort((a, b) => a - b);
  return sorted.length > 4 ? `${number(sorted[0])}-${number(sorted[sorted.length - 1])}` : sorted.map(number).join('/');
}

/** `45 min`, `2 h`, `1 h 30 min`. */
function duration (minutes) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours ? `${hours} h` : '', rest || !hours ? `${rest} min` : ''].filter(Boolean).join(' ');
}

/**
 * Label for a contract title, e.g. `<EM4>[100/200 Rep] [BP]</EM4>`.
 * @param {Array<object>} variants Contracts that use the title.
 * @param {Object} rules
 * @returns {string} Empty when there is nothing to say.
 */
function titleLabel (variants, rules) {
  const list = shown(variants);
  const parts = [];
  if (rules.reputation) {
    const gains = list.map(mainReputation).filter(Boolean).map((r) => r.amount);
    if (gains.length) parts.push(`[${amounts(gains)} Rep]`);
    else if (list.some((v) => v.calculatedReputation)) parts.push('[Rep]');
  }
  if (rules.blueprints) {
    const awarding = list.filter((v) => v.blueprints.length).length;
    if (awarding) parts.push(awarding === list.length ? '[BP]' : '[BP]*');
  }
  return parts.length ? heading(parts.join(' ')) : '';
}

class DescriptionLabel {
  /**
   * @param {Array<object>} variants Contracts that use the description.
   * @param {Object} rules
   * @param {(key: string) => string} text Localized text for a key ('' when missing).
   * @param {(item: object) => string} itemText Name to list for a blueprint's item.
   */
  constructor (variants, rules, text, itemText) {
    this.variants = shown(variants);
    this.rules = rules;
    this.text = text;
    this.itemText = itemText;
  }

  rankText (variant) { return variant.rank ? this.text(variant.rank.name) : ''; }

  /** What sets some variants apart from the rest: their rank, or their place. */
  only (some) {
    if (some.length === this.variants.length) return '';
    const others = this.variants.filter((v) => !some.includes(v));
    for (const describe of [(v) => this.rankText(v), (v) => v.place]) {
      const mine = unique(some.map(describe));
      if (mine.every(Boolean) && !others.some((v) => mine.includes(describe(v)))) return `${mine.join(', ')} only`;
    }
    return 'some versions of this contract only';
  }

  reputation () {
    const rows = new Map();
    for (const variant of this.variants) {
      for (const r of variant.reputation) {
        const key = `${r.faction}|${r.track}`;
        if (!rows.has(key)) rows.set(key, { faction: r.faction, track: r.track, entries: [] });
        rows.get(key).entries.push({ amount: r.amount, rank: this.rankText(variant) });
      }
    }
    const lines = [];
    for (const row of [...rows.values()].sort((a, b) => Math.max(...b.entries.map((e) => e.amount)) - Math.max(...a.entries.map((e) => e.amount)))) {
      const name = this.text(row.faction);
      if (!name) continue;
      const track = this.text(row.track);
      const values = unique(row.entries.map((e) => e.amount)).sort((a, b) => a - b);
      const ranked = values.map((amount) => unique(row.entries.filter((e) => e.amount === amount).map((e) => e.rank)));
      // Name the rank beside each amount when rank is what decides the amount.
      const clear = values.length > 1 && ranked.every((ranks) => ranks.length === 1 && ranks[0]) && unique(ranked.map((ranks) => ranks[0])).length === values.length;
      const shownValues = values.map((amount, i) => (clear ? `${signed(amount)} (${ranked[i][0]})` : signed(amount)));
      lines.push(`${heading(`${name}${track ? ` (${track})` : ''}:`)} ${shownValues.join(' / ')}`);
    }
    if (!lines.length) return this.variants.some((v) => v.calculatedReputation) ? `${heading('Reputation')}${BREAK}Depends on the cargo delivered` : '';
    return [heading('Reputation')].concat(lines).join(BREAK);
  }

  blueprints () {
    const pools = new Map();
    for (const variant of this.variants) {
      for (const pool of variant.blueprints) {
        const names = unique(pool.items.map(this.itemText).filter(Boolean));
        const key = `${names.slice().sort().join('|')}@${pool.chance}`;
        if (!names.length) continue;
        if (!pools.has(key)) pools.set(key, { names, chance: pool.chance, variants: [] });
        if (!pools.get(key).variants.includes(variant)) pools.get(key).variants.push(variant);
      }
    }
    return [...pools.values()].map((pool) => {
      const notes = [this.only(pool.variants), pool.chance < 1 ? `${Math.round(pool.chance * 100)}% chance` : ''].filter(Boolean);
      return [heading(`Potential Blueprints${notes.length ? ` (${notes.join('; ')})` : ''}`)]
        .concat(pool.names.map((name) => `- ${name}`)).join(BREAK);
    }).join(BREAK + BREAK);
  }

  cooldown () {
    const values = unique(this.variants.map((v) => v.cooldown)).sort((a, b) => a - b);
    if (!values.some(Boolean)) return '';
    return `${heading('Cooldown:')} ${values.map((v) => (v ? duration(v) : 'none')).join(' / ')}`;
  }

  /** Ships to expect; where versions of the contract differ, each is listed. */
  ships () {
    const versions = new Map();
    for (const variant of this.variants) {
      const totals = new Map();
      for (const row of variant.ships || []) totals.set(row.role, (totals.get(row.role) || 0) + 1);
      const seen = new Map();
      const lines = (variant.ships || []).map((row) => {
        seen.set(row.role, (seen.get(row.role) || 0) + 1);
        const place = totals.get(row.role) > 1 ? ` ${seen.get(row.role)}` : '';
        const chance = row.chance !== null && row.chance < 1 ? ` (${Math.round(row.chance * 100)}% chance)` : '';
        return `${row.role}${place}${chance}: ${row.ships}`;
      });
      const text = lines.join(BREAK);
      if (!versions.has(text)) versions.set(text, []);
      versions.get(text).push(variant);
    }
    const listed = [...versions].filter(([text]) => text);
    if (!listed.length) return '';
    if (listed.length === 1) {
      const only = this.only(listed[0][1]);
      return [heading(`Ships to Expect${only ? ` (${only})` : ''}`), listed[0][0]].join(BREAK);
    }
    const parts = listed.slice(0, VERSIONS).map(([text, variants], i) => {
      const only = this.only(variants);
      return [heading(only && !/^some/.test(only) ? only.replace(/ only$/, '') : `Version ${i + 1}`), text].join(BREAK);
    });
    if (listed.length > VERSIONS) parts.push(`and ${listed.length - VERSIONS} more versions`);
    return [heading('Ships to Expect')].concat(parts).join(BREAK);
  }

  scenario () {
    const rewards = this.variants.map((v) => v.scenario).filter(Boolean);
    if (!rewards.length) return '';
    const points = unique(rewards.map((r) => r.points)).sort((a, b) => a - b).map(number).join(' / ');
    return `${heading('Scenario Points:')} ${points}${rewards.some((r) => r.split) ? ' (split between the party)' : ''}`;
  }

  contractNames () {
    const names = unique(this.variants.map((v) => v.name).filter(Boolean));
    if (!names.length) return '';
    const listed = names.slice(0, 6).join(', ');
    return `${heading(`Contract name${names.length > 1 ? 's' : ''}:`)} ${listed}${names.length > 6 ? ` and ${names.length - 6} more` : ''}`;
  }

  /** @returns {{ text: string, sections: Array<string> }} */
  build () {
    const sections = [];
    const parts = [];
    for (const name of ['reputation', 'cooldowns', 'ships', 'scenario', 'blueprints', 'contractNames']) {
      const method = name === 'cooldowns' ? 'cooldown' : name;
      const part = this.rules[name] && this[method] ? this[method]() : '';
      if (!part) continue;
      sections.push(name);
      parts.push(part);
    }
    // The internal name alone is not worth lengthening a description for.
    if (sections.length === 1 && sections[0] === 'contractNames') return { text: '', sections: [] };
    return { text: parts.join(BREAK + BREAK), sections };
  }
}

/** Group contracts by a text key. */
function byKey (contracts, field) {
  const out = new Map();
  for (const contract of contracts) {
    if (!contract[field]) continue;
    if (!out.has(contract[field])) out.set(contract[field], []);
    out.get(contract[field]).push(contract);
  }
  return out;
}

module.exports = { titleLabel, DescriptionLabel, byKey, shown, mainReputation, duration };
