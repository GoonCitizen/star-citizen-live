'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const knowledge = require('../../functions/knowledge');
const shipCatalog = require('../../functions/shipCatalog');
const { searchCorpus } = require('../../functions/appSearch');
const { buildComponents, buildShips } = require('../../scripts/refresh-knowledge');

const ROOT = path.join(__dirname, '..', '..');

describe('knowledge base data', () => {
  it('describes every stat, column, and category it uses', () => {
    for (const { collection } of knowledge.collections()) {
      const file = JSON.parse(fs.readFileSync(path.join(knowledge.DIRECTORY, `${collection}.json`), 'utf8'));
      const keys = new Set(file.stats.map((s) => s.key));
      const categories = new Set(file.records.map((r) => r.category));
      for (const key of [...file.columns, ...Object.values(file.categoryColumns || {}).flat()]) assert.ok(keys.has(key), `${collection} column ${key}`);
      for (const name of Object.keys(file.categoryColumns || {})) assert.ok(categories.has(name), `${collection} category ${name}`);
      assert.strictEqual(new Set(file.records.map((r) => r.slug)).size, file.records.length, 'slugs are unique');
      for (const r of file.records) {
        assert.ok(r.name && r.category && !/placeholder|_/i.test(r.name), r.slug);
        for (const [key, value] of Object.entries(r.stats)) {
          assert.ok(keys.has(key), `${r.slug}: ${key}`);
          assert.ok(typeof value === 'string' || Number.isFinite(value), `${r.slug}: ${key} = ${value}`);
        }
      }
    }
  });

  it('links every fitted component to a record', () => {
    const { records } = JSON.parse(fs.readFileSync(path.join(knowledge.DIRECTORY, 'ships.json'), 'utf8'));
    for (const ship of records) {
      for (const f of ship.fitted) if (f.slug) assert.ok(knowledge.get('components', f.slug), `${ship.slug}: ${f.slug}`);
    }
  });

  it('has stats for the ships people put in fleets, whatever name they use', () => {
    const missing = shipCatalog.listShips().filter((s) => !knowledge.get('ships', s.slug)).map((s) => s.slug);
    assert.deepStrictEqual(missing.filter((slug) => !/-temp-/.test(slug)), []);
    assert.strictEqual(knowledge.get('ships', 'aegs-hammerhead').record.name, 'Hammerhead');
    assert.strictEqual(knowledge.get('ships', 'cutlass-red').record.name, 'Cutlass Red');
    assert.strictEqual(shipCatalog.resolveShip('polaris').slug, 'rsi-polaris');
  });

  it('ships with the desktop and Android apps', () => {
    const { files } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).build;
    const stage = fs.readFileSync(path.join(ROOT, 'scripts', 'android-stage.js'), 'utf8').match(/COPY_DATA_DIRS = \[(.*)\]/)[1];
    for (const dir of ['knowledge', 'locations', 'ships', 'starmap']) {
      assert.ok(files.some((f) => f.startsWith('data/') && f.includes(dir)), `package.json build.files: ${dir}`);
      assert.ok(stage.includes(`'${dir}'`), `android-stage.js: ${dir}`);
    }
    assert.ok(!files.some((f) => /^data\/(\*|.*fleets)/.test(f)), 'personal fleet files stay out');
  });
});

describe('knowledge base reading', () => {
  it('lists only what a table shows, with columns for the chosen category', () => {
    const all = knowledge.list('components');
    const shields = knowledge.list('components', { category: 'Shield generators' });
    assert.ok(all.count > shields.records.length && shields.columns.includes('shieldHp') && !all.columns.includes('shieldHp'));
    assert.ok(shields.records.every((r) => r.category === 'Shield generators' && Object.keys(r.stats).every((k) => shields.columns.includes(k))));
    assert.strictEqual(knowledge.list('mining'), null);
    assert.strictEqual(knowledge.get('ships', 'no such ship'), null);
  });

  it('knows which ships carry a component', () => {
    const gun = knowledge.get('ships', 'rsi-polaris').record.fitted.find((f) => f.name === 'CF-337 Panther Repeater');
    const polaris = knowledge.get('components', gun.slug).fittedTo.find((r) => r.slug === 'rsi-polaris');
    assert.deepStrictEqual([polaris.collection, polaris.count], ['ships', gun.count]);
  });

  it('is found by the main search next to local records', () => {
    const search = (q) => searchCorpus({ fleets: [{ id: 'f1', name: 'Polaris wing', ships: [] }], reference: knowledge.search(q) }, q).hits;
    const [ship] = search('polaris');
    assert.deepStrictEqual([ship.label, ship.title, ship.hash], ['Ship', 'Polaris', 'ships?id=rsi-polaris']);
    assert.strictEqual(ship.href, null, 'opens its page, not a register record');
    assert.ok(search('polaris').some((h) => h.kind === 'fleet'));
    const shields = search('s3 military shield');
    assert.ok(shields.length && shields.every((h) => h.label === 'Component' && /^S3 · /.test(h.subtitle)));
    assert.deepStrictEqual(knowledge.search('  '), []);
  });
});

describe('knowledge base collecting', () => {
  const shield = (uuid, over = {}) => Object.assign({
    uuid, slug: uuid, name: 'Bulwark', type: 'Shield', size: 1, grade: 'A', class: 'Military',
    shield: { max_health: 1000, regen_rate: 10 }, uex_prices: { purchase: [] }
  }, over);

  it('merges copies, keeps the sold one, and drops unused strays', () => {
    const { records, byUuid } = buildComponents([
      shield('stray', { shield: { max_health: 99999, regen_rate: 1 } }),
      shield('fitted', { shield: { max_health: 1005, regen_rate: 10 } }),
      shield('sold', { uex_prices: { purchase: [{ price_buy: 700, terminal_name: 'B' }, { price_buy: 500, terminal_name: 'A' }] } }),
      shield('hidden', { name: '<= PLACEHOLDER =>' })
    ], new Set(['fitted']));
    assert.deepStrictEqual(records.map((r) => [r.slug, r.stats.price, r.stats.priceAt, r.stats.pricePlaces]), [['sold', 500, 'A', 2]]);
    assert.strictEqual(byUuid.get('fitted'), 'sold');
  });

  it('counts turret contents, leaves out carried vehicles, and omits unknown stats', () => {
    const fitted = { equipped_item: { uuid: 'x', name: 'Bulwark', type: 'Shield', size: 1 } };
    const [ship] = buildShips([{
      slug: 'abc-one', name: 'One', is_spaceship: true, career: 'Transporter', cargo_capacity: 0, crew: { min: 5, max: 3 },
      speed: { scm: null, max: 0 }, quantum: { quantum_range: 3.4e38 },
      ports: [fitted, { equipped_item: { name: 'Turret', type: 'Turret' }, ports: [fitted] },
        { equipped_item: { name: 'Snub', type: 'Vehicle' }, ports: [fitted] }]
    }], new Map([['x', 'bulwark']]), [{ slug: 'abc-one-bis2950' }]);
    assert.deepStrictEqual(ship.fitted, [{ category: 'Shield generators', slug: 'bulwark', name: 'Bulwark', size: 1, count: 2 }]);
    assert.deepStrictEqual([ship.category, ship.stats, ship.former], ['Transport', { crew: '3–5', cargo: 0 }, ['abc-one-bis2950']]);
  });

  it('tells apart ships that share a name', () => {
    const names = buildShips(['x-a', 'x-a-exec-stealth', 'x-b-gs', 'x-b'].map((slug) => ({ slug, name: /x-a/.test(slug) ? 'A' : 'B' })), new Map()).map((s) => s.name);
    assert.deepStrictEqual(names, ['A', 'A (Exec stealth)', 'B (GS)', 'B']);
  });
});
