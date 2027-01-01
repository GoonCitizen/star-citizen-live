'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const strings = require('../../functions/goonStrings');
const { DataCore } = require('../../functions/dataCore');
const { duration } = require('../../functions/missionLabels');
const { roleOf } = require('../../functions/missionShips');
const p4k = require('../../functions/p4k');
const gsi = require('../../functions/goonStringsInstall');
const { makeP4k } = require('../helpers/fakeP4k');
const { makeMissions, MISSION_INI } = require('../helpers/fakeMissions');

function labelled (opts = {}) {
  const out = strings.buildStrings(MISSION_INI, Object.assign({ database: new DataCore(makeMissions()) }, opts));
  const values = new Map(strings.parseIni(out.text).lines.filter((l) => l.key).map((l) => [l.key, l.value]));
  return { get: (key) => values.get(key), lines: (key) => values.get(key).split('\\n'), stats: out.stats };
}

describe('GoonStrings contracts', () => {
  it('puts reputation and blueprints in the title, from released contracts only', () => {
    const { get } = labelled();
    assert.strictEqual(get('patrol_title'), 'Patrol Needed <EM4>[100/1,500 Rep] [BP]*</EM4>');
    assert.strictEqual(get('old_title'), 'Old Job <EM4>[75 Rep]</EM4>', 'the older kind of mission');
    assert.strictEqual(get('old_desc'), '', 'an empty text stays empty');
  });

  it('labels a company\'s own wording of a shared title', () => {
    const { get } = labelled();
    assert.strictEqual(get('company_recover_title'), 'Courier Needed <EM4>[250 Rep]</EM4>');
    assert.strictEqual(get('generic_title'), '~mission(Contractor|RecoverTitle)');
  });

  it('spells it all out in the description', () => {
    assert.deepStrictEqual(labelled().lines('patrol_desc,P'), [
      'Fly around.',
      '',
      '<EM4>Reputation</EM4>',
      '<EM4>Mercenary Guild (Standing):</EM4> 100 (Rookie) / 1,500 (Veteran)',
      '<EM4>Nine Tails (Standing):</EM4> -50',
      '',
      '<EM4>Cooldown:</EM4> 1 h 30 min',
      '',
      '<EM4>Ships to Expect (Rookie only)</EM4>',
      'Hostiles: 2x Medium Criminal Ship (Aegis Gladius), 1x Very Easy Criminal Ship (Anvil Arrow) or 3x Medium Criminal Ship (Aegis Gladius)',
      'Ace Pilot (5% chance): 1x Medium Combat Ship (Aegis Gladius)',
      '',
      '<EM4>Potential Blueprints (Veteran only)</EM4>',
      '- SnowBlind (Cooler, Civ/1/A)',
      '',
      '<EM4>Contract names:</EM4> Patrol_Stanton_Easy, Patrol_Pyro_Hard'
    ]);
  });

  it('shows scenario points and where a haul goes', () => {
    const { get } = labelled();
    assert.strictEqual(get('guild_haulcargo_atob_title'), '<EM3>DIRECT</EM3> Haul | ~mission(Location|name) > ~mission(Destination|name)');
    assert.match(get('guild_haulcargo_atob_desc'), /<EM4>Scenario Points:<\/EM4> 3,294 \(split between the party\)/);
    assert.doesNotMatch(get('guild_haulcargo_atob_desc'), /Cooldown/, 'the contract turns its cooldown off');
  });

  it('helps miners: signatures, and the journal by rarity', () => {
    const { get, lines } = labelled({ marker: 'x' });
    assert.strictEqual(get('mineabletype_primary_gold'), 'Gold (RS 3585)');
    assert.strictEqual(get('mineabletype_primary_unknown'), 'Unknown');
    assert.deepStrictEqual(lines('Journal_General_Mining_Compendium_Content,P'), [
      'Where to mine.', '', '<EM4>Rare</EM4>', 'Gold (RS 3585) - Ignis', '', '<EM4>Common</EM4>', 'Iron (RS 4270) - Adir', '',
      '<EM4>Hand and Vehicle Mining</EM4>', 'Aphorite - Caves', 'Beradon - Bloom', 'Caranite - Daymar'
    ]);
    assert.strictEqual(get('Frontend_PU_Version,P'), 'Alpha 5.0 | GoonStrings');
  });

  it('turns each part off, and leaves contracts alone without the database', () => {
    const { get } = labelled({ rules: { blueprints: false, ships: false, contractNames: false } });
    assert.strictEqual(get('patrol_title'), 'Patrol Needed <EM4>[100/1,500 Rep]</EM4>');
    assert.doesNotMatch(get('patrol_desc,P'), /Blueprint|Ships|Contract name/);
    const bare = labelled({ database: null });
    assert.strictEqual(bare.get('patrol_title'), 'Patrol Needed');
    assert.strictEqual(bare.get('patrol_desc,P'), 'Fly around.\\n\\n');
  });

  it('reads ship groups by their purpose', () => {
    const roles = { InvisibleTimer_MissionTargets_BP: 'Reinforcements', SupportAttackedShip_HostileShipSpawnDescriptions_BP: 'Hostiles', SupportAttackedShip_AttackedShipSpawnDescriptions_BP: null, EscortShipToLandingArea_EscortShip_BP: null, EscortShipToLandingArea_EscortReinforcementsWave01_BP: 'Reinforcements', DropoffLocation1_ShipsToSpawn_BP: 'Ambush', DefendEntities_BomberShips_BP: 'Bombers', RecipientShip2_BP: null, FinalWaveWithTarget_BP: 'Final Wave', MissionTargets_BP1: 'Targets', AllEncounters_AcePilot_BP: 'Ace Pilot' };
    for (const [name, role] of Object.entries(roles)) assert.strictEqual(roleOf(name), role, name);
    assert.deepStrictEqual([45, 60, 90].map(duration), ['45 min', '1 h', '1 h 30 min']);
  });
});

describe('GoonStrings contracts in an install', () => {
  function channel (entries) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'goonstrings-contracts-'));
    const dir = path.join(root, 'LIVE');
    fs.mkdirSync(dir);
    const pack = (list) => makeP4k(path.join(dir, 'Data.p4k'), list);
    pack(entries);
    return { dir, pack, store: path.join(root, 'store') };
  }
  const text = { name: p4k.GLOBAL_INI_ENTRY, data: Buffer.from(MISSION_INI) };

  it('labels contracts, and is outdated when only the contracts change', async () => {
    const database = makeMissions();
    const { dir, pack, store } = channel([text, { name: p4k.DATABASE_ENTRY, data: database }]);
    const out = await gsi.install(dir, { storeRoot: store });
    assert.strictEqual(out.contractsError, null);
    assert.strictEqual(out.stats.titles, 3);
    assert.strictEqual(out.status.state, 'current');
    assert.match(fs.readFileSync(path.join(dir, gsi.INI_RELATIVE), 'utf8'), /patrol_title=Patrol Needed <EM4>\[100\/1,500 Rep\]/);
    await new Promise((resolve) => setTimeout(resolve, 15));
    pack([text, { name: p4k.DATABASE_ENTRY, data: Buffer.concat([database, Buffer.from('patched')]) }]);
    assert.strictEqual((await gsi.channelStatus(dir, { storeRoot: store })).state, 'outdated');
  });

  it('still labels items when the contracts cannot be read, and says why', async () => {
    const { dir, store } = channel([text, { name: p4k.DATABASE_ENTRY, data: Buffer.alloc(400, 9) }]);
    const out = await gsi.install(dir, { storeRoot: store });
    assert.match(out.contractsError, /Unsupported DataCore version/);
    assert.match(out.status.installed.contractsError, /Unsupported DataCore version/);
    assert.match(fs.readFileSync(path.join(dir, gsi.INI_RELATIVE), 'utf8'), /=Civ\/1\/A SnowBlind/);
  });

  it('says so when the game is still downloading', async () => {
    const { dir } = channel([text]);
    const file = path.join(dir, 'Data.p4k');
    const { offset } = await p4k.findEntry(file);
    const fh = fs.openSync(file, 'r+');
    fs.writeSync(fh, Buffer.alloc(30), 0, 30, offset);
    fs.closeSync(fh);
    await assert.rejects(p4k.readEntry(file), /still downloading/);
    await assert.rejects(gsi.build(dir), /still downloading/, 'errors come back from the worker');
  });
});
