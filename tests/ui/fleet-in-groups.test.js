'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');

require('../helpers/installReactStub');
const { textOf, findType, findByClass, collect, classList } = require('../helpers/reactTree');
const Dashboard = require('../../components/Dashboard');
const Fleet = require('../../components/Fleet');
const Groups = require('../../components/Groups');

function dashboard (state) {
  const dash = new Dashboard({});
  Object.assign(dash.state, { online: true, status: 'ok', bitcoinEnable: true }, state);
  return dash;
}

const menu = (dash) => collect(findByClass(dash.render(), 'header-nav')[0],
  (n) => n && n.type === 'button' && classList(n).includes('tab'));

describe('Fleets inside Groups', () => {
  it('shows the whole Fleets page under the Groups menu item', () => {
    const dash = dashboard({ tab: 'fleet' });
    assert.strictEqual(findType(dash.render(), Fleet).length, 1);
    const on = menu(dash).filter((n) => classList(n).includes('on')).map((n) => textOf(n).trim());
    assert.deepStrictEqual(on, ['Groups']);
    const views = findByClass(dash.render(), 'group-views')[0];
    assert.match(textOf(views), /Groups.*Fleets/);

    dash.state.tab = 'groups';
    assert.strictEqual(findType(dash.render(), Groups).length, 1);
    assert.strictEqual(findByClass(dash.render(), 'group-views').length, 1);
  });

  it('keeps Fleets in the menu, without Groups, in Offline Mode', () => {
    const dash = dashboard({ tab: 'fleet', offlineMode: true });
    const labels = menu(dash).map((n) => textOf(n).trim());
    assert.ok(labels.includes('Fleets') && !labels.includes('Groups'), labels.join());
    assert.strictEqual(findType(dash.render(), Fleet).length, 1);
    assert.strictEqual(findByClass(dash.render(), 'group-views').length, 0);
  });

  it('is still a card on Home', () => {
    assert.match(textOf(dashboard({ tab: 'home', homeView: 'features' }).render()), /Import Starjump/);
  });
});
