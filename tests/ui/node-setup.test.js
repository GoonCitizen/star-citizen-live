'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');

require('../helpers/installReactStub');
const { textOf, collect } = require('../helpers/reactTree');
const NodeSetup = require('../../components/NodeSetup');
const Settings = require('../../components/Settings');
const nodeSetup = require('../../functions/nodeSetup');

/** The view LiveRelay serves (`_nodeSetupView`), built from the same module. */
function view (over = {}) {
  const mode = over.mode || 'relay';
  return Object.assign({
    type: 'NodeSetup',
    status: nodeSetup.setupStatus({}),
    mode,
    editable: true,
    steps: nodeSetup.stepsFor(mode),
    presets: Object.entries(nodeSetup.PRESETS).map(([id, p]) => ({ id, label: p.label, description: p.description })),
    presetAnswers: Object.fromEntries(Object.entries(nodeSetup.PRESETS).map(([id, p]) => [id, p.answers])),
    runtimeDefaults: nodeSetup.RUNTIME_DEFAULTS,
    fields: nodeSetup.fieldsFor(mode).map(([name, kind, label, step]) => ({ name, kind, label, step })),
    answers: nodeSetup.defaultAnswers({ mode }),
    secrets: { discordToken: false },
    runtime: { logfile: 'C:\\Games\\StarCitizen\\LIVE\\Game.log', channel: 'LIVE', openAtLogin: null }
  }, over);
}

function page (props = {}) {
  const p = new NodeSetup(Object.assign({ view: view() }, props));
  p.state.loading = false;
  return p;
}

function at (p, id) {
  p.state.step = p.steps().findIndex((s) => s.id === id);
  return p.render();
}

function button (tree, action) {
  return collect(tree, (n) => n && n.props && n.props['data-action'] === action)[0];
}

describe('NodeSetup walkthrough', () => {
  it('follows Hub\'s order: Welcome, System, Node … Review', () => {
    const ids = page().steps().map((s) => s.id);
    assert.deepStrictEqual(ids.slice(0, 3), ['welcome', 'system', 'node']);
    assert.strictEqual(ids[ids.length - 1], 'review');
    assert.ok(!nodeSetup.stepsFor('android').some((s) => s.id === 'game'), 'no Game step on Android');
  });

  it('opens on Welcome with Start and Not now', () => {
    const tree = page().render();
    const text = textOf(tree);
    assert.match(text, /change later in Settings/);
    assert.match(text, /Nothing about your play leaves this computer/);
    assert.ok(button(tree, 'next'));
    assert.ok(button(tree, 'skip'));
  });

  it('System lists Hub-shaped rows and holds Next only for a required failure', () => {
    const p = page();
    p.state.checks = [
      { id: 'store', label: 'Settings store', required: true, ok: false, detail: 'Not writable (EACCES)' },
      { id: 'tor', label: 'Tor', required: false, ok: false, detail: 'Optional. Not installed' }
    ];
    let tree = at(p, 'system');
    assert.match(textOf(tree), /Not writable/);
    assert.match(textOf(tree), /Not required/);
    assert.strictEqual(button(tree, 'next').props.disabled, true);
    p.state.checks[0].ok = true;
    tree = p.render();
    assert.strictEqual(button(tree, 'next').props.disabled, false, 'optional rows never block');
  });

  it('a preset card fills the later steps the way the server plan does', () => {
    const p = page();
    p.pickPreset('org');
    assert.strictEqual(p.state.answers.discordBotEnable, true);
    assert.strictEqual(p.state.answers.shareDiscordCatalog, true);
    const server = nodeSetup.applyPreset(nodeSetup.defaultAnswers({}), 'org');
    for (const k of Object.keys(nodeSetup.PRESETS.org.answers)) assert.strictEqual(p.state.answers[k], server[k], k);
    p.pickPreset('player');
    assert.strictEqual(p.state.answers.discordBotEnable, false, 'switching presets undoes the last one');
  });

  it('shows dependent fields only when they apply', () => {
    const a = nodeSetup.defaultAnswers({});
    const v = view();
    assert.strictEqual(NodeSetup.visible('discordToken', a, v), false);
    assert.strictEqual(NodeSetup.visible('discordToken', Object.assign({}, a, { discordBotEnable: true }), v), true);
    assert.strictEqual(NodeSetup.visible('fabricPort', Object.assign({}, a, { offlineMode: true }), v), false);
    assert.strictEqual(NodeSetup.visible('presenceVisibility', a, v), false);
  });

  it('the Discord token is a password field that never shows a saved token', () => {
    const p = page({ view: view({ secrets: { discordToken: true } }) });
    p.state.answers.discordBotEnable = true;
    const tree = at(p, 'integrations');
    const input = collect(tree, (n) => n && n.props && n.props['data-field'] === 'discordToken')[0];
    assert.strictEqual(input.props.type, 'password');
    assert.strictEqual(input.props.value, '');
    assert.match(input.props.placeholder, /Saved/);
    assert.match(textOf(tree), /its own walkthrough/, 'telemetry consent happens there, not here');
  });

  it('Review shows the plan and blocks Apply on errors', () => {
    const p = page();
    p.state.preview = { errors: [{ field: 'fabricAdvertiseHost', error: 'needs a public host' }], lines: [] };
    let tree = at(p, 'review');
    assert.match(textOf(tree), /Fix these first/);
    assert.strictEqual(button(tree, 'apply').props.disabled, true);
    p.state.preview = { errors: [], lines: ['Name on the network: — → Neorion'] };
    tree = p.render();
    assert.match(textOf(tree), /Neorion/);
    assert.match(textOf(tree), /Nothing has been saved yet/);
    assert.strictEqual(button(tree, 'apply').props.disabled, false);
  });

  it('when done, offers the telemetry walkthrough it promised', () => {
    const p = page();
    p.state.result = { lines: ['Name on the network: — → Neo'], followUps: ['telemetry'], requiresRestart: true };
    const text = textOf(p.render());
    assert.match(text, /Your node is set up/);
    assert.match(text, /Set up game telemetry/);
    assert.match(text, /Restart GoonCitizen/);
  });

  it('re-running from Settings has Cancel instead of Not now', () => {
    const tree = page({ rerun: true }).render();
    assert.ok(!button(tree, 'skip'));
    assert.match(textOf(tree), /Run setup again/);
  });

  it('CSS is exported for the dashboard build', () => {
    assert.match(NodeSetup.CSS, /\.ns-card/);
  });
});

describe('Settings → General → Node setup', () => {
  it('offers Run setup again when the dashboard can open it', () => {
    const s = new Settings({ onRunSetup: () => {} });
    s.state.loading = false;
    s.state.editable = true;
    const text = textOf(s.render());
    assert.match(text, /Run setup again/);
  });
});
