'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');

require('../helpers/installReactStub');
const { textOf, collect, findType, findByClass } = require('../helpers/reactTree');
const Dashboard = require('../../components/Dashboard');
const Settings = require('../../components/Settings');
const Peers = require('../../components/Peers');
const FabricMessages = require('../../components/FabricMessages');

function dashboard (state) {
  const dash = new Dashboard({});
  Object.assign(dash.state, { online: true, status: 'ok' }, state);
  return dash;
}

function settings (props, state) {
  const page = new Settings(Object.assign({ onClose () {}, section: 'network' }, props));
  Object.assign(page.state, { loading: false }, state);
  return page;
}

const parts = (page) => findByClass(page.render(), 'st-tab').map((n) => textOf(n));

describe('Network inside Settings', () => {
  it('has every connection option on one part', () => {
    const text = textOf(settings().render());
    for (const wanted of [/Fabric Network/, /Advertise host/, /Announce open peer slots/, /Share logs to global/, /Allow LAN access/, /Open Peers/]) {
      assert.match(text, wanted);
    }
  });

  it('switches to Peers, and to Messages only in Advanced mode', () => {
    assert.deepStrictEqual(parts(settings()), ['Connection', 'Peers']);
    assert.deepStrictEqual(parts(settings({ advancedMode: true })), ['Connection', 'Peers', 'Messages']);

    const analytics = { missions: [] };
    const peers = findType(settings({ networkView: 'peers', analytics }).render(), Peers);
    assert.strictEqual(peers.length, 1);
    assert.strictEqual(peers[0].props.analytics, analytics);
    assert.strictEqual(findType(settings({ networkView: 'messages', advancedMode: true }).render(), FabricMessages).length, 1);
    assert.strictEqual(findType(settings({ networkView: 'messages' }).render(), FabricMessages).length, 0);
  });

  it('opens Peers from Privacy without leaving Settings', () => {
    const page = settings({ section: 'privacy', onClose () { assert.fail('stays open'); } });
    collect(page.render(), (n) => n && n.type === 'button' && /^Open Peers/.test(textOf(n)))[0].props.onClick();
    assert.strictEqual(findType(page.render(), Peers).length, 1);
  });

  it('opens over the current page, not as a page of its own', () => {
    const dash = dashboard({ tab: 'missions' });
    const { history } = global;
    global.history = { replaceState () {} };
    try { dash.showTab('peers'); } finally { global.history = history; }
    assert.strictEqual(dash.state.tab, 'missions');
    const [mounted] = findType(dash.render(), Settings);
    assert.strictEqual(mounted.props.section, 'network');
    assert.strictEqual(mounted.props.networkView, 'peers');
    mounted.props.onClose();
    assert.strictEqual(findType(dash.render(), Settings).length, 0);
  });

  it('stays shut in Offline Mode', () => {
    const dash = dashboard({ tab: 'missions', offlineMode: true });
    dash.showTab('network', { networkView: 'peers' });
    assert.strictEqual(findType(dash.render(), Settings).length, 0);
  });
});

describe('Live feed on Home', () => {
  const feed = [
    { id: 'a', source: 'local', category: 'mission', body: 'my bounty' },
    { id: 'b', source: 'peer', category: 'mission', body: 'their bounty' }
  ];

  it('fills Home, and opens as a view', () => {
    const dash = dashboard({ tab: 'missions', feed, feedSources: null });
    dash.showTab('live');
    assert.strictEqual(dash.state.tab, 'home');
    assert.strictEqual(dash.state.homeView, 'feed');
    assert.strictEqual(findByClass(findByClass(dash.render(), 'home-sheet')[0], 'live-msg').length, 2);
    dash.closeHomeOverlays();
    assert.strictEqual(findByClass(dash.render(), 'home-sheet').length, 0);
    assert.strictEqual(findByClass(dash.render(), 'live-stream').length, 1);
  });

  it('shows only this computer’s events in Offline Mode', () => {
    const dash = dashboard({ tab: 'home', homeView: 'feed', offlineMode: true, feed, feedSources: null });
    const [stream] = findByClass(dash.render(), 'live-stream');
    assert.strictEqual(findByClass(stream, 'live-msg').length, 1);
    assert.doesNotMatch(textOf(stream), /Peers|Groups/);
  });
});
