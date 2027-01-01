'use strict';

/**
 * What each Star Citizen contract pays besides money, read from the game's own
 * DataCore database (`functions/dataCore.js`): reputation per organization,
 * blueprints, scenario points, cooldown, ships to expect, and the rank it asks
 * for. GoonStrings folds these into the contract's title and description.
 *
 * Text is returned as localization keys (lower case, without `@`); the caller
 * looks them up in the player's global.ini. Pure: database in, plain data out.
 */

const { MissionShips } = require('./missionShips');

/** Positions in the game's list of mission results (Completed, InProgress, Failed, …). */
const COMPLETED = 0;
const IN_PROGRESS = 1;
/** Positions in a contract template's text list (Title, TitleHUD, Description, …). */
const TEMPLATE_TEXT = { Title: 0, Description: 2 };
/** Text keys the game uses where there is no text; never label these. */
const PLACEHOLDERS = new Set(['', 'loc_uninitialized', 'loc_empty', 'loc_placeholder', 'loc_invalid', 'blank_space']);
const SYSTEMS = ['Stanton', 'Pyro', 'Nyx'];

function textKey (value) {
  const key = String(value || '').replace(/^@/, '').replace(/,P$/i, '').trim().toLowerCase();
  return PLACEHOLDERS.has(key) ? '' : key;
}

function paid (result) {
  return !!(result && result.missionResults && (result.missionResults[COMPLETED] || result.missionResults[IN_PROGRESS]));
}

function parameter (overrides, kind, name) {
  const list = (overrides && overrides[kind]) || [];
  const found = list.find((p) => p && p.param === name);
  return found ? found.value : undefined;
}

/** Star systems (and Pyro regions) named in a contract's internal name. */
function placeOf (name) {
  const found = SYSTEMS.filter((s) => new RegExp(`(?:^|[_/])${s}(?:[_/]|\\d|$)`, 'i').test(name));
  const region = /_Region([A-Z])(?:\d|_|$)/.exec(name);
  return found.join('/') + (region && found.length === 1 ? ` ${region[1]}` : '');
}

/** A contract that wraps an older mission: its own data first, then the mission's. */
function merge (fact, extra) {
  return Object.assign({}, fact, {
    title: fact.title || extra.title,
    description: fact.description || extra.description,
    reputation: fact.reputation.length ? fact.reputation : extra.reputation,
    cooldown: fact.cooldown || extra.cooldown
  });
}

/** A text that is nothing but a stand-in, e.g. `~mission(Contractor|RecoverSpaceTitle)`. */
const STAND_IN = /^~mission\(([^|)]+)\|([^)]+)\)$/;

class MissionFacts {
  /**
   * @param {object} db A `DataCore` database.
   * @param {(key: string) => string} [text] Localized text for a key; needed to
   *   follow missions whose wording comes from the company that offers them.
   */
  constructor (db, text = () => '') {
    this.db = db;
    this.text = text;
    this._cache = new Map();
    this.ships = new MissionShips(db, (key) => text(textKey(key)));
    this._wrapped = new Set();
  }

  /** Follow a link once; the same rewards are used by thousands of contracts. */
  _follow (link) {
    if (!link || !link.recordIdentifier) return null;
    if (!this._cache.has(link.recordIdentifier)) this._cache.set(link.recordIdentifier, this.db.read(link));
    return this._cache.get(link.recordIdentifier);
  }

  _reputation (amounts) {
    const out = [];
    for (const entry of amounts) {
      const amount = this._follow(entry && entry.reward);
      const faction = this._follow(entry && entry.factionReputation);
      if (!amount || !amount.reputationAmount || !faction) continue;
      const scope = this._follow(entry.reputationScope);
      const row = { faction: textKey(faction.displayName), track: scope ? textKey(scope.displayName) : '', amount: amount.reputationAmount };
      if (!row.faction) continue;
      const same = out.find((r) => r.faction === row.faction && r.track === row.track);
      if (same) same.amount += row.amount;
      else out.push(row);
    }
    return out;
  }

  /** Name key of the item an entity record describes. */
  itemName (link) {
    const entity = this._follow(link);
    const part = entity && (entity.Components || []).find((c) => c && c.AttachDef);
    return part ? { name: textKey(part.AttachDef.Localization.Name), kind: part.AttachDef.Type } : null;
  }

  _pool (link) {
    const pool = this._follow(link);
    if (!pool) return null;
    if (!pool.items) {
      pool.items = [];
      for (const reward of pool.blueprintRewards || []) {
        const record = this._follow(reward && reward.blueprintRecord);
        const process = record && record.blueprint && record.blueprint.processSpecificData;
        const item = process && this.itemName(process.entityClass);
        if (item && item.name && !pool.items.some((i) => i.name === item.name)) pool.items.push(item);
      }
    }
    return pool.items;
  }

  _blueprints (results) {
    const out = [];
    for (const result of results) {
      if (!paid(result) || result.type !== 'BlueprintRewards') continue;
      const items = this._pool(result.blueprintPool);
      if (items && items.length) out.push({ pool: result.blueprintPool.recordIdentifier, chance: result.chance, items });
    }
    return out;
  }

  _rank (link) {
    const standing = this._follow(link);
    return standing ? { name: textKey(standing.displayName), minimum: standing.minReputation } : null;
  }

  /**
   * Minutes before the player can take the contract again: its own setting, else
   * its line's. A time left over while the game has the cooldown off is ignored.
   */
  _cooldown (handler, overrides) {
    const setting = (kind, name, usual) => [overrides, handler.contractParams]
      .map((from) => parameter(from, kind, name)).find((value) => value !== undefined) ?? usual;
    const { hasPersonalCooldown, personalCooldownTime } = handler.defaultAvailability;
    return setting('boolParamOverrides', 'HasPersonalCooldown', hasPersonalCooldown)
      ? Math.round(setting('intParamOverrides', 'PersonalCooldownTime', personalCooldownTime)) : 0;
  }

  _templateText (link, name) {
    const template = this._follow(link);
    const info = template && template.contractDisplayInfo;
    return textKey(info && info.displayString[TEMPLATE_TEXT[name]]);
  }

  /** Mission properties a contract runs with; its own win over the handler's and template's. */
  _properties (handler, contract) {
    const template = this._follow(contract.template);
    const out = new Map();
    for (const list of [
      template && template.contractProperties,
      handler.contractParams && handler.contractParams.propertyOverrides,
      contract.paramOverrides && contract.paramOverrides.propertyOverrides
    ]) {
      for (const property of list || []) {
        if (property && property.value) out.set(property.missionVariableName || `~${property.extendedTextToken}`, property);
      }
    }
    return [...out.values()];
  }

  _tagName (link) {
    const tag = this._follow(link);
    return tag ? String(tag.tagName).toLowerCase() : '';
  }

  /** Every company, with its wording by tag. */
  _companies () {
    if (!this._companyList) {
      this._companyList = this.db.recordsOf('MissionOrganization').map((record) => {
        const company = this.db.read(record);
        const wording = new Map();
        for (const variant of (company.stringVariants && company.stringVariants.variants) || []) {
          const tag = this._tagName(variant.tag);
          const key = textKey(variant.string);
          if (tag && key) wording.set(tag, (wording.get(tag) || []).concat(key));
        }
        return { identifier: record.identifier, wording };
      });
    }
    return this._companyList;
  }

  /**
   * The text keys a contract can show for one key: the key itself, or the
   * company's wording where the text only stands in for it.
   */
  _wording (key, properties) {
    const standIn = STAND_IN.exec(this.text(key));
    if (!standIn) return [key];
    const property = properties.find((p) => p.extendedTextToken === standIn[1] && p.value.type === 'MissionPropertyValue_Organization');
    const named = ((property && property.value.matchConditions) || [])
      .flatMap((c) => (c && c.organizations) || []).filter(Boolean).map((o) => o.recordIdentifier);
    const found = this._companies().filter((c) => named.includes(c.identifier))
      .flatMap((c) => c.wording.get(standIn[2].toLowerCase()) || []);
    return found.length ? [...new Set(found)] : [key];
  }

  /** One fact per wording. */
  _worded (fact, properties) {
    const titles = this._wording(fact.title, properties);
    const descriptions = this._wording(fact.description, properties);
    return Array.from({ length: Math.max(titles.length, descriptions.length) }, (_, i) =>
      Object.assign({}, fact, { title: titles[i % titles.length], description: descriptions[i % descriptions.length] }));
  }

  _contract (handler, contract, intro) {
    const overrides = contract.paramOverrides;
    const text = (name) => textKey(parameter(overrides, 'stringParamOverrides', name)) ||
      textKey(parameter(handler.contractParams, 'stringParamOverrides', name)) || this._templateText(contract.template, name);
    const results = ((contract.contractResults && contract.contractResults.contractResults) || []).filter(Boolean);
    const scenario = results.find((r) => paid(r) && r.type === 'ContractResult_ScenarioProgress' && r.PointsToAward > 0);
    const main = this._follow(handler.factionReputation);
    const track = this._follow(handler.reputationScope);
    const fact = {
      name: contract.debugName || handler.debugName || '',
      place: placeOf(contract.debugName || '') || placeOf(handler.debugName || ''),
      title: text('Title'),
      description: text('Description'),
      intro: !!intro,
      released: !(handler.notForRelease || handler.workInProgress || contract.notForRelease || contract.workInProgress),
      faction: main ? textKey(main.displayName) : '',
      track: track ? textKey(track.displayName) : '',
      reputation: this._reputation(results.filter((r) => paid(r) && r.type === 'ContractResult_LegacyReputation').map((r) => r.contractResultReputationAmounts)),
      calculatedReputation: results.some((r) => paid(r) && r.type === 'ContractResult_CalculatedReputation'),
      blueprints: this._blueprints(results),
      rank: this._rank(contract.minStanding),
      highestRank: this._rank(contract.maxStanding),
      cooldown: this._cooldown(handler, overrides),
      scenario: scenario ? { points: scenario.PointsToAward, split: !!(scenario.scenarioProgressPlugin && scenario.scenarioProgressPlugin.splitPointsForParty) } : null
    };
    const out = [fact];
    for (const sub of contract.subContracts || []) {
      const title = textKey(parameter(sub, 'stringParamOverrides', 'Title'));
      const description = textKey(parameter(sub, 'stringParamOverrides', 'Description'));
      if (title || description) out.push(Object.assign({}, fact, { title: title || fact.title, description: description || fact.description }));
    }
    return out;
  }

  /** Contracts from the generators, which make nearly all of today's missions. */
  _generated () {
    const out = [];
    for (const record of this.db.recordsOf('ContractGenerator')) {
      const generator = this.db.read(record);
      for (const handler of generator.generators || []) {
        if (!handler) continue;
        const groups = [
          [handler.introContracts, true], [handler.contracts, false],
          [handler.legacyContracts, false], [handler.serviceBeaconContracts, false], [handler.PVPBountyContract, false]
        ];
        for (const [contracts, intro] of groups) {
          for (const contract of contracts || []) {
            if (!contract) continue;
            const wrapped = this._follow(contract.missionBrokerEntry);
            const extra = wrapped ? this._brokerFacts(wrapped, contract.missionBrokerEntry.recordIdentifier) : null;
            const properties = this._properties(handler, contract);
            const ships = this.ships.expected(properties);
            for (const fact of this._contract(handler, contract, intro)) {
              out.push(...this._worded(Object.assign(extra ? merge(fact, extra) : fact, { ships }), properties));
            }
          }
        }
      }
    }
    return out;
  }

  _brokerFacts (mission, identifier) {
    this._wrapped.add(identifier);
    const rewards = (mission.missionResultReputationRewards || [])[COMPLETED];
    return {
      title: textKey(mission.title),
      description: textKey(mission.description),
      reputation: this._reputation((rewards && rewards.reputationAmounts) || []),
      cooldown: mission.hasPersonalCooldown ? Math.round(mission.personalCooldownTime) : 0
    };
  }

  /** Older missions that no contract wraps, each its own record. */
  _brokered () {
    const out = [];
    for (const record of this.db.recordsOf('MissionBrokerEntry')) {
      if (this._wrapped.has(record.identifier)) continue;
      const mission = this.db.read(record);
      const name = record.name.replace(/^MissionBrokerEntry\./, '');
      out.push(Object.assign({
        name,
        place: placeOf(name),
        intro: false,
        released: !mission.notForRelease,
        older: true,
        faction: '',
        track: '',
        calculatedReputation: false,
        blueprints: [],
        rank: null,
        highestRank: null,
        scenario: null,
        ships: []
      }, this._brokerFacts(mission, record.identifier)));
    }
    return out;
  }

  /**
   * One entry per contract variant that has a title or description. Variants
   * the game does not offer are marked `released: false`.
   * @returns {Array<object>}
   */
  contracts () {
    this._wrapped.clear();
    return this._generated().concat(this._brokered()).filter((c) => c.title || c.description);
  }
}

module.exports = { MissionFacts, textKey, placeOf };
