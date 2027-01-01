'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const strings = require('../../functions/goonStrings');
const p4k = require('../../functions/p4k');
const gsi = require('../../functions/goonStringsInstall');
const { makeP4k } = require('../helpers/fakeP4k');

const BASE_INI = '\ufeff' + [
  'item_NameCOOL_RSI_S01_Tundra=Tundra',
  'item_DescCOOL_RSI_S01_Tundra=Item Type: Cooler\\nManufacturer: RSI\\nSize: 1\\nGrade: D\\nClass: Military\\n\\nKeeps cool.',
  'item_NamePOWR_ACOM_S02_Fierell=Fierell Cascade',
  'item_DescPOWR_ACOM_S02_Fierell=Item Type: Power Plant\\nSize: 2\\nGrade: A\\nClass: Competition',
  'item_NameMISL_BEHR_S02_Dominator=Dominator II Missile',
  'item_DescMISL_BEHR_S02_Dominator=Manufacturer: Behring\\nItem Type: Missile\\nTracking Signal: Electromagnetic\\nSize: 2',
  'item_NameWeapon_Gun=Arrowhead Sniper Rifle',
  'item_DescWeapon_Gun=Item Type: Sniper Rifle\\nSize: 1\\nClass: Ballistic',
  'items_commodities_quantainium_raw=Raw Quantanium',
  'items_commodities_hephaestanite_raw,P=Hephaestanite (R)',
  'items_commodities_widow=WiDoW',
  'items_commodities_widow_desc=WiDoW is a dangerous drug.',
  'Covalex_HaulCargo_AToB_title=Cargo Haul',
  ''
].join('\r\n');

function makeChannel (iniText = BASE_INI) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'goonstrings-'));
  const dir = path.join(root, 'StarCitizen', 'LIVE');
  fs.mkdirSync(dir, { recursive: true });
  makeP4k(path.join(dir, 'Data.p4k'), [
    { name: 'Data\\Objects\\ignored.xml', data: Buffer.from('<x/>'), method: 8 },
    { name: p4k.GLOBAL_INI_ENTRY, data: Buffer.from(iniText, 'utf8') }
  ]);
  fs.writeFileSync(path.join(dir, 'build_manifest.id'), JSON.stringify({ Data: { Branch: 'sc-alpha-4.8.0', RequestedP4ChangeNum: '123456' } }));
  return { root, dir, store: path.join(root, 'store') };
}

describe('GoonStrings rules', () => {
  it('labels components, missiles, raw ores, and illegal substances', () => {
    const { text, stats } = strings.buildStrings(BASE_INI, { marker: 'r1 src=x' });
    assert.ok(text.startsWith('\ufeff'), 'keeps the BOM');
    assert.ok(text.includes('\r\n'), 'keeps CRLF');
    assert.match(text, /item_NameCOOL_RSI_S01_Tundra=Mil\/1\/D Tundra\r\n/);
    assert.match(text, /item_NamePOWR_ACOM_S02_Fierell=Cmp\/2\/A Fierell Cascade/);
    assert.match(text, /item_NameMISL_BEHR_S02_Dominator=\[EM2\] Dominator II Missile/);
    assert.match(text, /item_NameWeapon_Gun=Arrowhead Sniper Rifle/, 'weapons are not components');
    assert.match(text, /items_commodities_quantainium_raw=Quantanium \(Raw\)/);
    assert.match(text, /items_commodities_hephaestanite_raw,P=Heph \(Raw\)/);
    assert.match(text, /items_commodities_widow=\[!\] WiDoW/);
    assert.match(text, /items_commodities_widow_desc=WiDoW is a dangerous drug\./, 'descriptions untouched');
    assert.match(text, /Covalex_HaulCargo_AToB_title=Cargo Haul/);
    const labelled = Object.fromEntries(Object.entries(stats).filter(([, n]) => n));
    assert.deepStrictEqual(labelled, { components: 2, missiles: 1, raw: 2, abbreviations: 1, illegal: 1 });
    assert.strictEqual(strings.readMarker(text).rules, 1);
  });

  it('shortens what the game would scroll or run together', () => {
    const { text } = strings.buildStrings([
      'item_NameGRIN_MultiTool_01_Mining=OreBit Mining Attachment', 'hud_mining_scanning_instability=Instability:',
      'Pyro_SocialStation_1=People\'s Service Station Alpha', 'BHG_Danger_01=Very Low-Risk Target'
    ].join('\n'));
    assert.deepStrictEqual(text.split('\n').map((l) => l.split('=')[1]), ['Mining', 'Inst:', 'PSS Alpha', 'VLRT (Very Low Risk)']);
  });

  it('turns rules off', () => {
    const { text } = strings.buildStrings(BASE_INI, { rules: { components: false, illegal: false } });
    assert.match(text, /Tundra=Tundra/);
    assert.match(text, /widow=WiDoW/);
    assert.strictEqual(strings.readMarker(text), null);
  });

  it('reads the marker back', () => {
    const m = strings.readMarker('a=b\nGoonStrings_Build=r1 src=deadbeef:12 app=0.1.0\n');
    assert.deepStrictEqual(m, { raw: 'r1 src=deadbeef:12 app=0.1.0', rules: 1, src: 'deadbeef:12', data: null, app: '0.1.0' });
    const marker = strings.markerFor({ crc: 0xdeadbeef, usize: 12 }, '0.1.0', { crc: 1, usize: 2 });
    assert.strictEqual(strings.readMarker(`GoonStrings_Build=${marker}`).data, '00000001:2');
  });
});

describe('p4k reader', () => {
  it('finds and unpacks global.ini from a ZIP64 p4k', async () => {
    const { dir } = makeChannel();
    const { entry, data } = await p4k.readEntry(path.join(dir, 'Data.p4k'));
    assert.strictEqual(entry.method, 100);
    assert.strictEqual(data.toString('utf8'), BASE_INI);
    assert.strictEqual(await p4k.findEntry(path.join(dir, 'Data.p4k'), 'Data/missing.ini'), null);
  });

  it('checks the CRC-32C the game writes, and refuses damaged data', async () => {
    assert.strictEqual(p4k.crc32c(Buffer.from('123456789')), 0xe3069283, 'the published check value');
    const { dir } = makeChannel();
    const file = path.join(dir, 'Data.p4k');
    const data = Buffer.from(BASE_INI);
    const pack = (crc) => makeP4k(file, [{ name: p4k.GLOBAL_INI_ENTRY, data, crc }]);
    pack(require('zlib').crc32(data));
    assert.ok((await p4k.readEntry(file)).data.equals(data), 'repacked as an ordinary zip');
    pack(12345);
    await assert.rejects(p4k.readEntry(file), /damaged \(checksum mismatch\)/);
  });
});

describe('GoonStrings install', () => {
  it('detects, installs, flags game updates, and uninstalls', async () => {
    const { root, dir, store } = makeChannel();
    fs.writeFileSync(path.join(dir, 'user.cfg'), 'r_DisplayInfo = 0\r\ng_language = german\r\n');

    const found = gsi.findChannels({ extraBases: [path.join(root, 'StarCitizen')], platform: 'linux', homedir: root });
    assert.deepStrictEqual(found.map((c) => c.channel), ['LIVE']);

    let s = await gsi.channelStatus(dir, { storeRoot: store });
    assert.strictEqual(s.state, 'not-installed');
    assert.strictEqual(s.build.branch, 'sc-alpha-4.8.0');
    assert.strictEqual(s.userCfg.language, 'german');

    // Another pack is there first; it gets backed up and restored.
    const iniPath = path.join(dir, gsi.INI_RELATIVE);
    fs.mkdirSync(path.dirname(iniPath), { recursive: true });
    fs.writeFileSync(iniPath, 'item_NameX=Other pack\n');
    assert.strictEqual((await gsi.channelStatus(dir, { storeRoot: store })).state, 'foreign');

    const res = await gsi.install(dir, { storeRoot: store, appVersion: '9.9.9' });
    assert.strictEqual(res.replaced, 'other');
    assert.strictEqual(res.status.state, 'current');
    assert.match(fs.readFileSync(iniPath, 'utf8'), /Mil\/1\/D Tundra/);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'user.cfg'), 'utf8'), 'r_DisplayInfo = 0\r\ng_language = english\r\n');

    // Hand edits are noticed.
    fs.appendFileSync(iniPath, 'extra=1\n');
    assert.strictEqual((await gsi.channelStatus(dir, { storeRoot: store })).state, 'modified');

    // A game patch changes global.ini inside Data.p4k → outdated; update fixes it.
    await new Promise((r) => setTimeout(r, 15));
    makeP4k(path.join(dir, 'Data.p4k'), [{ name: p4k.GLOBAL_INI_ENTRY, data: Buffer.from(BASE_INI + 'new_key=New\r\n') }]);
    assert.strictEqual((await gsi.channelStatus(dir, { storeRoot: store })).state, 'outdated');
    assert.strictEqual((await gsi.install(dir, { storeRoot: store })).status.state, 'current');

    // user.cfg drift → needs-config.
    fs.writeFileSync(path.join(dir, 'user.cfg'), 'r_DisplayInfo = 0\r\n');
    assert.strictEqual((await gsi.channelStatus(dir, { storeRoot: store })).state, 'needs-config');
    fs.writeFileSync(path.join(dir, 'user.cfg'), 'r_DisplayInfo = 0\r\ng_language = english\r\n');

    const un = await gsi.uninstall(dir, { storeRoot: store });
    assert.ok(un.removed && un.restored);
    assert.strictEqual(fs.readFileSync(iniPath, 'utf8'), 'item_NameX=Other pack\n');
    assert.strictEqual(fs.readFileSync(path.join(dir, 'user.cfg'), 'utf8'), 'r_DisplayInfo = 0\r\ng_language = german\r\n');
    assert.strictEqual(un.status.state, 'foreign');
  });

  it('creates and then removes user.cfg when there was none', async () => {
    const { dir, store } = makeChannel();
    await gsi.install(dir, { storeRoot: store });
    assert.strictEqual(fs.readFileSync(path.join(dir, 'user.cfg'), 'utf8'), 'g_language = english\n');
    await gsi.uninstall(dir, { storeRoot: store });
    assert.ok(!fs.existsSync(path.join(dir, 'user.cfg')));
    assert.ok(!fs.existsSync(path.join(dir, gsi.INI_RELATIVE)));
  });

  it('refuses folders without Data.p4k and foreign files on uninstall', async () => {
    const { root, dir, store } = makeChannel();
    await assert.rejects(gsi.install(root, { storeRoot: store }), /Data\.p4k/);
    const iniPath = path.join(dir, gsi.INI_RELATIVE);
    fs.mkdirSync(path.dirname(iniPath), { recursive: true });
    fs.writeFileSync(iniPath, 'a=b\n');
    await assert.rejects(gsi.uninstall(dir, { storeRoot: store }), /not GoonStrings/);
  });

  it('configureUserCfg replaces or appends g_language', () => {
    assert.deepStrictEqual(gsi.configureUserCfg(null), { text: 'g_language = english\n', previous: null, changed: true });
    const r = gsi.configureUserCfg('a=1\ng_language=french\n');
    assert.strictEqual(r.text, 'a=1\ng_language = english\n');
    assert.strictEqual(r.previous, 'g_language=french');
    assert.strictEqual(gsi.configureUserCfg('g_language = english\n').changed, false);
  });
});
