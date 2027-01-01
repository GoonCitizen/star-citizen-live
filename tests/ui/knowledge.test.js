'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');

require('../helpers/installReactStub');
const { textOf, findType, findByClass } = require('../helpers/reactTree');
const Knowledge = require('../../components/Knowledge');
const Fleet = require('../../components/Fleet');
const Dashboard = require('../../components/Dashboard');
const knowledge = require('../../functions/knowledge');

const page = (collection, state) => {
  const component = new Knowledge({ collection });
  Object.assign(component.state, { all: knowledge.collections(), list: knowledge.list(collection) }, state);
  return component;
};
const names = (tree) => findByClass(tree, 'first').filter((n) => n.type === 'td').map((n) => textOf(findType(n, 'a')[0]));

describe('Knowledge pages', () => {
  it('lists ships without their special editions until asked', () => {
    const text = textOf(page('ships', { query: 'polaris' }).render());
    assert.match(text, /1 shown, 1 special edition hidden/);
    assert.match(textOf(page('ships', { query: 'polaris', editions: true }).render()), /2 shown/);
    assert.match(textOf(page('ships', { query: 'zzz' }).render()), /Nothing matches/);
  });

  it('sorts numbers from the highest, with unknown values last', () => {
    const records = [['a', 5], ['b', null], ['c', 20]].map(([name, cargo]) => ({ name, stats: cargo == null ? {} : { cargo } }));
    const order = (down) => Knowledge.sortRecords(records, 'cargo', down).map((r) => r.name).join('');
    assert.deepStrictEqual([order(true), order(false)], ['cab', 'acb']);
    const crew = [['x', '2–10'], ['y', 1], ['z', 12]].map(([name, c]) => ({ name, stats: { crew: c } }));
    assert.strictEqual(Knowledge.sortRecords(crew, 'crew', false).map((r) => r.name).join(''), 'yxz');
    const ships = page('ships');
    ships.sortBy('cargo');
    assert.deepStrictEqual([ships.state.sort, ships.state.down], ['cargo', true]);
    ships.sortBy('cargo');
    assert.strictEqual(ships.state.down, false);
    assert.ok(names(ships.render()).length > 200);
  });

  it('shows every stat of a ship, its fittings as links, and the source', () => {
    const tree = page('ships', { id: 'rsi-polaris', detail: knowledge.get('ships', 'rsi-polaris') }).render();
    const text = textOf(tree);
    for (const part of [/Cargo\s+576\s+SCU/, /Combat speed \(SCM\)\s+145\s+m\/s/, /Fitted as standard/, /12 × \s*CF-337 Panther Repeater\s+S3/, /Unofficial fan data/]) assert.match(text, part);
    const links = findType(tree, 'a').map((n) => n.props.href);
    assert.ok(links.includes('#components?id=cf-337-panther-repeater') && links.includes('https://api.star-citizen.wiki') && links.includes('#fleet'));
  });

  it('shows where a component is sold and what comes with it', () => {
    const text = textOf(page('components', { id: 'ecouter', detail: knowledge.get('components', 'ecouter') }).render());
    assert.match(text, /Sold at\s+Omega Pro - New Babbage/);
    assert.match(text, /Comes with.*Avenger Stalker/);
  });

  it('is opened from Fleets, which stays marked in the menu', () => {
    const fleet = new Fleet({});
    assert.ok(findType(fleet.render(), 'a').some((n) => n.props.href === '/#ships' && /Browse ships/.test(textOf(n))));
    for (const [offlineMode, label] of [[false, 'Groups'], [true, 'Fleets']]) {
      const dash = new Dashboard({});
      Object.assign(dash.state, { online: true, status: 'ok', tab: 'ships', offlineMode });
      const tree = dash.render();
      assert.strictEqual(findType(tree, Knowledge)[0].props.collection, 'ships');
      const on = findType(findByClass(tree, 'tabs')[0], 'button').filter((n) => / on$/.test(n.props.className));
      assert.deepStrictEqual(on.map((n) => textOf(n).trim()), [label]);
    }
  });
});
