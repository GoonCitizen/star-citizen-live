'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');

require('../helpers/installReactStub');
const { textOf, findType, findByClass, collect } = require('../helpers/reactTree');
const Cockpit = require('../../components/Cockpit');
const Dashboard = require('../../components/Dashboard');
const { summarize } = require('../../services/TelemetryManager');

function render (status, props = {}) {
  const c = new Cockpit(Object.assign({ onSetup: () => {} }, props));
  c.state.status = status;
  return c.render();
}

function streaming (live) {
  return { consent: true, state: 'streaming', ageMs: 0, live, events: [] };
}

function home (state = {}) {
  const dash = new Dashboard({});
  Object.assign(dash.state, { tab: 'home', online: true, status: 'ok' }, state);
  return dash;
}

describe('Cockpit', () => {
  it('on foot: pilot readings, and plain words where there is no ship', () => {
    const text = textOf(render(streaming(summarize({
      actor: { vitals: { health: { current: 50, max: 100 } }, state: { player_name: 'TestPilot', locomotion: 'on_foot' } }
    }))));
    assert.match(text, /TestPilot/);
    assert.match(text, /50%/);
    assert.match(text, /Not at the controls of a ship/);
    assert.match(text, /No contract tracked/);
    assert.doesNotMatch(text, /undefined|NaN|null/);
  });

  it('survives a ship that reports almost nothing', () => {
    const text = textOf(render(streaming(summarize({ vehicle: { state: {} } }))));
    assert.match(text, /Unknown ship/);
    assert.doesNotMatch(text, /undefined|NaN|null/);
  });

  it('dims the last reading and says how old it is', () => {
    const live = summarize({ actor: { state: { player_name: 'TestPilot' } } });
    const tree = render(Object.assign(streaming(live), { state: 'waiting', ageMs: 42000 }));
    assert.match(textOf(tree), /Last seen 42 s ago/);
    assert.ok(findByClass(tree, 'stale').length);
  });

  it('says what to do next when there is nothing live', () => {
    assert.match(textOf(render({ consent: false })), /Set up/);
    assert.match(textOf(render({ consent: true, state: 'unauthenticated' })), /Enter passphrase/);
    assert.match(textOf(render({ consent: true, state: 'waiting', live: null })), /Waiting for Star Citizen/);
    const c = new Cockpit({ onSetup: () => {} });
    c.state.blocked = 'unavailable';
    const hosted = c.render();
    assert.match(textOf(hosted), /in the desktop app/);
    assert.strictEqual(findType(hosted, 'button').length, 0, 'nothing to set up on a hosted site');
  });
});

describe('Home around the cockpit', () => {
  it('shows the cockpit with every feature behind a control', () => {
    const dash = home({ advancedMode: true });
    const tree = dash.render();
    assert.strictEqual(findType(tree, Cockpit).length, 1);
    const views = findByClass(tree, 'home-views')[0];
    assert.deepStrictEqual(findType(views, 'button').map((b) => textOf(b).trim()),
      ['Live feed', 'Overview', 'Missions', 'Quantum', 'Pilots', 'Activity Tree', 'Parser rules', 'Features']);
    assert.strictEqual(findByClass(tree, 'home-sheet').length, 0);

    dash.setHomeView('features');
    const open = dash.render();
    assert.ok(findByClass(findByClass(open, 'home-sheet')[0], 'home-card').length >= 5);
    assert.strictEqual(findType(open, Cockpit).length, 1, 'the cockpit stays under the open view');
    dash.closeHomeOverlays();
    assert.strictEqual(dash.state.homeView, null);
  });

  it('opens a KPI in the view that explains it', () => {
    const dash = home({
      azLoading: false,
      analytics: {
        missions: [{ ts: '2026-08-01T12:00:00Z', player: 'Me', type: 'Bounty', faction: 'ADF', outcome: 'Complete' }],
        deaths: [], sessions: [], quantum: [], incap: [], crimestat: [], heatcells: [], availableMonths: ['2026-08'], players: ['Me'], sources: {}
      }
    });
    const kpi = (name) => collect(findByClass(dash.render(), 'home-kpis')[0], (n) => n && n.type === 'button' && textOf(n).includes(name))[0];
    kpi('QT hops').props.onClick();
    assert.strictEqual(dash.state.homeView, 'quantum');
    kpi('Sessions').props.onClick();
    assert.strictEqual(dash.state.homeView, 'overview');
    assert.strictEqual(findByClass(findByClass(dash.render(), 'home-sheet')[0], 'mc').length, 8);
    dash.toggleHomeFilters();
    assert.strictEqual(findByClass(dash.render(), 'home-popover').length, 1);
    dash.closeHomeOverlays();
    assert.strictEqual(dash.state.homeFiltersOpen, false);
    assert.strictEqual(dash.state.homeView, 'overview', 'closing filters keeps the view');
  });

  it('fills the window on Home only', () => {
    const dash = home();
    assert.strictEqual(dash.homeFills(), !dash.isPublicVisitor());
    dash.state.tab = 'missions';
    assert.strictEqual(dash.homeFills(), false);
    assert.match(Dashboard.CSS, /body\.home-fill\{overflow:hidden\}/);
  });
});
