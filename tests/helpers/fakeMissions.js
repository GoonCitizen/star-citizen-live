'use strict';

const { makeDataCore } = require('./fakeDataCore');

/** Readable identifiers: `id('gold')` is always the same record. */
const id = (name) => { const hex = Buffer.from(name).toString('hex').padEnd(32, '0').slice(0, 32); return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-'); };

const schema = {
  Tag: { fields: { tagName: 'string', children: 'reference[]' } },
  TagList: { fields: { tags: 'reference[]' } },
  SReputationRewardAmount: { fields: { reputationAmount: 'int' } },
  Named: { fields: { displayName: 'locale', minReputation: 'int' } },
  Amounts: { fields: { factionReputation: 'reference', reputationScope: 'reference', reward: 'reference' } },
  Result: { fields: { missionResults: 'bool[]' } },
  ContractResult_LegacyReputation: { parent: 'Result', fields: { contractResultReputationAmounts: 'class:Amounts' } },
  BlueprintRewards: { parent: 'Result', fields: { chance: 'float', blueprintPool: 'reference' } },
  Plugin: { fields: { splitPointsForParty: 'bool' } },
  ContractResult_ScenarioProgress: { parent: 'Result', fields: { PointsToAward: 'int', scenarioProgressPlugin: 'pointer' } },
  Results: { fields: { contractResults: 'pointer[]' } },
  PoolEntry: { fields: { blueprintRecord: 'reference' } },
  BlueprintPoolRecord: { fields: { blueprintRewards: 'class:PoolEntry[]' } },
  Process: { fields: { entityClass: 'reference' } },
  Blueprint: { fields: { processSpecificData: 'pointer' } },
  CraftingBlueprintRecord: { fields: { blueprint: 'pointer' } },
  ItemText: { fields: { Name: 'locale' } },
  Attach: { fields: { Type: 'string', Localization: 'class:ItemText' } },
  SAttachableComponentParams: { fields: { AttachDef: 'class:Attach' } },
  VehicleComponentParams: { fields: { vehicleName: 'locale' } },
  EntityClassDefinition: { fields: { tags: 'reference[]', Components: 'pointer[]' } },
  StringParam: { fields: { param: 'enum', value: 'locale' } },
  BoolParam: { fields: { param: 'enum', value: 'bool' } },
  IntParam: { fields: { param: 'enum', value: 'int' } },
  Ship: { fields: { tags: 'class:TagList', negativeTags: 'class:TagList', concurrentAmount: 'int' } },
  ShipOptions: { fields: { options: 'class:Ship[]' } },
  ShipGroup: { fields: { Name: 'string', ships: 'class:ShipOptions[]' } },
  MissionPropertyValue_ShipSpawnDescriptions: { fields: { spawnDescriptions: 'class:ShipGroup[]' } },
  FloatOption: { fields: { weighting: 'float', value: 'float' } },
  MissionPropertyValue_Float: { fields: { options: 'class:FloatOption[]' } },
  Organizations: { fields: { organizations: 'reference[]' } },
  MissionPropertyValue_Organization: { fields: { matchConditions: 'pointer[]' } },
  MissionProperty: { fields: { missionVariableName: 'string', extendedTextToken: 'string', value: 'pointer' } },
  Params: { fields: { stringParamOverrides: 'class:StringParam[]', boolParamOverrides: 'class:BoolParam[]', intParamOverrides: 'class:IntParam[]', propertyOverrides: 'class:MissionProperty[]' } },
  Contract: { fields: { debugName: 'string', notForRelease: 'bool', workInProgress: 'bool', template: 'reference', minStanding: 'reference', maxStanding: 'reference', missionBrokerEntry: 'reference', paramOverrides: 'class:Params', contractResults: 'class:Results', subContracts: 'class:Params[]' } },
  Availability: { fields: { hasPersonalCooldown: 'bool', personalCooldownTime: 'float' } },
  Handler: { fields: { debugName: 'string', notForRelease: 'bool', workInProgress: 'bool', factionReputation: 'reference', reputationScope: 'reference', defaultAvailability: 'class:Availability', contractParams: 'class:Params', introContracts: 'class:Contract[]', contracts: 'class:Contract[]' } },
  ContractGenerator: { fields: { generators: 'pointer[]' } },
  Variant: { fields: { tag: 'reference', string: 'locale' } },
  Variants: { fields: { variants: 'class:Variant[]' } },
  MissionOrganization: { fields: { stringVariants: 'class:Variants' } },
  Outcome: { fields: { reputationAmounts: 'class:Amounts[]' } },
  MissionBrokerEntry: { fields: { title: 'locale', description: 'locale', notForRelease: 'bool', hasPersonalCooldown: 'bool', personalCooldownTime: 'float', missionResultReputationRewards: 'class:Outcome[]' } }
};

const DONE = [true, false, false, false, false];
const FAILED = [false, false, true, false, false];
const record = (name, value, file) => ({ identifier: id(name), name: `${value.type}.${name}`, file, value });
const pays = (amount, faction = 'guild', missionResults = DONE) => ({
  type: 'ContractResult_LegacyReputation', missionResults, contractResultReputationAmounts: { factionReputation: id(faction), reputationScope: id('standing'), reward: id(`amount${amount}`) }
});
const texts = (Title, Description) => Object.entries({ Title, Description }).filter(([, v]) => v).map(([param, value]) => ({ param, value }));
const ship = (concurrentAmount, tags, not = []) => ({ concurrentAmount, tags: { tags: tags.map(id) }, negativeTags: { tags: not.map(id) } });
const ships = (missionVariableName, ...groups) => ({ missionVariableName, value: { type: 'MissionPropertyValue_ShipSpawnDescriptions', spawnDescriptions: groups.map(([Name, ...slots]) => ({ Name, ships: slots.map((options) => ({ options })) })) } });
const chance = (missionVariableName, value) => ({ missionVariableName, value: { type: 'MissionPropertyValue_Float', options: [{ weighting: 1, value }] } });

/** A tag tree from `{ name: { child: {} } }`; every name must be unique. */
function tagRecords (tree) {
  return Object.entries(tree).flatMap(([name, children]) => [record(name, { type: 'Tag', tagName: name, children: Object.keys(children).map(id) })].concat(tagRecords(children)));
}

/**
 * A miniature game database: a guild's contract line, a company whose wording
 * is chosen by tag, one mission of the older kind, three ships, and two rocks.
 */
function makeMissions () {
  const patrol = (extra) => Object.assign({ minStanding: id('rookie') }, extra);
  return makeDataCore(schema, [
    ...tagRecords({
      AI: { Faction: { Criminal: {} }, Ship: { CombatClass: { Medium: {}, VeryEasy: {} }, CombatShip: {} }, SkillDefinitions: { Skill5: {} } },
      Models: {}, RecoverTitle: {}, Player: {}
    }),
    ...[100, 250, 1500, -50, 75].map((n) => record(`amount${n}`, { type: 'SReputationRewardAmount', reputationAmount: n })),
    record('guild', { type: 'Named', displayName: '@guild_name' }),
    record('rival', { type: 'Named', displayName: '@rival_name' }),
    record('standing', { type: 'Named', displayName: '@standing_name' }),
    record('rookie', { type: 'Named', displayName: '@rank_rookie', minReputation: 0 }),
    record('veteran', { type: 'Named', displayName: '@rank_veteran', minReputation: 5000 }),
    record('snowblind', { type: 'EntityClassDefinition', Components: [{ type: 'SAttachableComponentParams', AttachDef: { Type: 'Cooler', Localization: { Name: '@item_NameCOOL_Snow' } } }] }),
    record('snowprint', { type: 'CraftingBlueprintRecord', blueprint: { type: 'Blueprint', processSpecificData: { type: 'Process', entityClass: id('snowblind') } } }),
    record('coolers', { type: 'BlueprintPoolRecord', blueprintRewards: [{ blueprintRecord: id('snowprint') }] }),
    ...[['Gladius', '@ship_gladius', ['Criminal', 'Medium', 'CombatShip']], ['Arrow', '@ship_arrow', ['Criminal', 'VeryEasy', 'CombatShip']], ['Arrow_Player', '@ship_arrow', ['Criminal', 'VeryEasy', 'CombatShip', 'Player']]]
      .map(([name, vehicleName, tags]) => record(name, { type: 'EntityClassDefinition', tags: tags.map(id), Components: [{ type: 'VehicleComponentParams', vehicleName }] }, `libs/foundry/records/entities/spaceships/${name.toLowerCase()}.xml`)),
    record('MineableRock_AsteroidRare_Gold', { type: 'EntityClassDefinition' }),
    record('MineableRock_SurfaceCommon_Iron_v5', { type: 'EntityClassDefinition' }),
    record('company', { type: 'MissionOrganization', stringVariants: { variants: [{ tag: id('RecoverTitle'), string: '@company_recover_title' }] } }),
    record('patrols', {
      type: 'ContractGenerator',
      generators: [{
        type: 'Handler', factionReputation: id('guild'), reputationScope: id('standing'), defaultAvailability: { hasPersonalCooldown: true, personalCooldownTime: 5 }, contractParams: { intParamOverrides: [{ param: 'PersonalCooldownTime', value: 90 }] },
        contracts: [
          patrol({ debugName: 'Patrol_Stanton_Easy', paramOverrides: { stringParamOverrides: texts('@patrol_title', '@patrol_desc'), propertyOverrides: [
            ships('HostileShips_BP', ['First', [ship(2, ['Criminal', 'Medium', 'Skill5'])], [ship(1, ['Criminal', 'VeryEasy'], ['Player']), ship(3, ['Criminal', 'Medium'])]]),
            ships('AttackedShipSpawnDescriptions_BP', ['ShipToDefend', [ship(1, ['Criminal'])]]),
            ships('AcePilot_BP', ['Ace', [ship(1, ['CombatShip', 'Medium'])]]), chance('AcePilotChance_BP', 0.05),
            ships('ReinforcementsSpawnDescription_BP', ['Wave1', [ship(1, ['Criminal'])]]), chance('ReinforcementsSpawnChance_BP', 0)
          ] }, contractResults: { contractResults: [pays(100), pays(-50, 'rival'), pays(75, 'guild', FAILED)] } }),
          patrol({ debugName: 'Patrol_Pyro_Hard', minStanding: id('veteran'), paramOverrides: { stringParamOverrides: texts('@patrol_title', '@patrol_desc') }, contractResults: { contractResults: [pays(1500), { type: 'BlueprintRewards', missionResults: DONE, chance: 1, blueprintPool: id('coolers') }] } }),
          patrol({ debugName: 'Patrol_Unreleased', notForRelease: true, paramOverrides: { stringParamOverrides: texts('@patrol_title', '@patrol_desc') }, contractResults: { contractResults: [pays(250)] } }),
          { debugName: 'Event_Haul', paramOverrides: { stringParamOverrides: texts('@guild_haulcargo_atob_title', '@guild_haulcargo_atob_desc'), boolParamOverrides: [{ param: 'HasPersonalCooldown', value: false }] }, contractResults: { contractResults: [{ type: 'ContractResult_ScenarioProgress', missionResults: DONE, PointsToAward: 3294, scenarioProgressPlugin: { type: 'Plugin', splitPointsForParty: true } }] } },
          { debugName: 'Company_Recover', paramOverrides: { stringParamOverrides: texts('@generic_title', '@recover_desc'), propertyOverrides: [{ extendedTextToken: 'Contractor', value: { type: 'MissionPropertyValue_Organization', matchConditions: [{ type: 'Organizations', organizations: [id('company')] }] } }] }, contractResults: { contractResults: [pays(250)] } }
        ]
      }]
    }),
    record('old', { type: 'MissionBrokerEntry', title: '@old_title', description: '@old_desc', missionResultReputationRewards: [{ reputationAmounts: [{ factionReputation: id('guild'), reward: id('amount75') }] }] }),
    record('oldpatrol', { type: 'MissionBrokerEntry', title: '@patrol_title', missionResultReputationRewards: [{ reputationAmounts: [{ factionReputation: id('guild'), reward: id('amount75') }] }] })
  ]);
}

/** The text that goes with it. */
const MISSION_INI = [
  'patrol_title=Patrol Needed',
  'patrol_desc,P=Fly around.\\n\\n',
  'guild_name=Mercenary Guild', 'rival_name=Nine Tails', 'standing_name=Standing',
  'rank_rookie=Rookie', 'rank_veteran=Veteran',
  'ship_gladius=Aegis Gladius', 'ship_arrow=Anvil Arrow',
  'item_NameCOOL_Snow=SnowBlind',
  'item_DescCOOL_Snow=Item Type: Cooler\\nSize: 1\\nGrade: A\\nClass: Civilian',
  'guild_haulcargo_atob_title=Direct Cargo Haul',
  'guild_haulcargo_atob_desc=From ~mission(Location|Address) to ~mission(Destination|Address).',
  'generic_title=~mission(Contractor|RecoverTitle)',
  'company_recover_title=Courier Needed',
  'recover_desc=Bring it back.',
  'old_title=Old Job', 'old_desc=',
  'mineabletype_primary_gold=Gold', 'mineabletype_primary_unknown=Unknown',
  'Journal_General_Mining_Compendium_Content,P=Where to mine.\\n\\nAphorite - Caves\\n\\nBeradon - Bloom\\n\\nCaranite - Daymar\\n\\nGold - Ignis\\n\\nIron - Adir',
  'Frontend_PU_Version,P=Alpha 5.0'
].join('\r\n');

module.exports = { makeMissions, MISSION_INI };
