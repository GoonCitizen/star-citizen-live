'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');

const nodeSetup = require('../../functions/nodeSetup');
const checks = require('../../functions/nodeSetupChecks');
const hubSetup = require('../../functions/hubSetup');
const settingsStore = require('../../functions/settingsStore');

describe('nodeSetup model', () => {
  it('status: unconfigured prompts; skipped does not; configured is versioned', () => {
    assert.deepStrictEqual(
      (({ configured, needsSetup, prompt }) => ({ configured, needsSetup, prompt }))(nodeSetup.setupStatus({})),
      { configured: false, needsSetup: true, prompt: true });
    assert.strictEqual(nodeSetup.setupStatus({ nodeSetup: { skippedAt: '2026-12-01T00:00:00Z' } }).prompt, false);
    const done = nodeSetup.setupStatus({ nodeSetup: { version: 1, configuredAt: '2026-12-01T00:00:00Z', preset: 'org' } });
    assert.strictEqual(done.configured, true);
    assert.strictEqual(done.preset, 'org');
    assert.strictEqual(done.outdated, false);
  });

  it('the stored record is sanitized through settingsStore', () => {
    assert.ok(settingsStore.ALLOWED_KEYS.includes('nodeSetup'));
    const store = nodeSetup.memoryStore();
    const out = settingsStore.putSetting(store, 'nodeSetup', { version: 1, configuredAt: 'not a date', preset: 'evil', extra: 'x' });
    assert.strictEqual(out.nodeSetup, undefined, 'nothing valid, nothing stored');
    const ok = settingsStore.putSetting(store, 'nodeSetup', { version: 1, configuredAt: '2026-12-20', preset: 'relay', extra: 'x' });
    assert.deepStrictEqual(Object.keys(ok.nodeSetup).sort(), ['configuredAt', 'preset', 'skippedAt', 'version']);
  });

  it('defaults start from what is saved, then the preset fills the rest', () => {
    const a = nodeSetup.defaultAnswers({ settings: { nickname: 'Neo', shareDiscordCatalog: false }, preset: 'org' });
    assert.strictEqual(a.nickname, 'Neo');
    assert.strictEqual(a.discordBotEnable, true, 'unsaved: from the preset');
    assert.strictEqual(a.shareDiscordCatalog, false, 'saved: kept');
    assert.strictEqual(a.openAtLogin, null, 'unknown platform default: leave it');
    assert.ok(!('logfile' in nodeSetup.defaultAnswers({ mode: 'android' })), 'no Game.log on Android');
  });

  it('switching presets undoes the previous one', () => {
    const base = nodeSetup.defaultAnswers({});
    const org = nodeSetup.applyPreset(base, 'org');
    const back = nodeSetup.applyPreset(org, 'private');
    assert.strictEqual(back.discordBotEnable, false);
    assert.strictEqual(back.offlineMode, true);
  });

  it('validates answers and names the field', () => {
    const { errors } = nodeSetup.sanitizeAnswers({
      fabricPort: 80, channel: 'nope', logfile: 'C:\\x.txt', discordAppId: 'abc', fabricAdvertiseHost: 'localhost', broadcastPeering: true
    });
    const fields = errors.map((e) => e.field).sort();
    for (const f of ['fabricPort', 'channel', 'logfile', 'discordAppId', 'fabricAdvertiseHost']) assert.ok(fields.includes(f), f);
    assert.deepStrictEqual(nodeSetup.sanitizeAnswers({ fabricPort: '7778', channel: 'ptu' }).errors, []);
    assert.strictEqual(nodeSetup.sanitizeAnswers({ channel: 'ptu' }).answers.channel, 'PTU');
  });

  it('announcing goes through the rendezvous hubs when there is no public host', () => {
    assert.deepStrictEqual(nodeSetup.DEFAULT_RENDEZVOUS, ['relay.goon.vc:7777', 'hub.goon.vc:7777', 'hub.fabric.pub:7777']);
    assert.deepStrictEqual(nodeSetup.sanitizeAnswers({ preset: 'relay' }).errors, [], 'the Public node preset finishes');
    const dropped = nodeSetup.sanitizeAnswers({ preset: 'relay', keepDefaultSeeds: false }, { settings: {} });
    assert.deepStrictEqual(dropped.errors.map((e) => e.field), ['broadcastPeering']);
    const ownPeer = nodeSetup.sanitizeAnswers({ preset: 'relay', keepDefaultSeeds: false }, {
      settings: { peers: [{ address: '10.0.0.5:7777', rendezvous: true }] }
    });
    assert.deepStrictEqual(ownPeer.errors, [], 'a peer marked as a rendezvous is enough');
    assert.deepStrictEqual(nodeSetup.sanitizeAnswers({ preset: 'relay', keepDefaultSeeds: false, fabricAdvertiseHost: 'node.example.com' }, { settings: {} }).errors, []);
    assert.deepStrictEqual(nodeSetup.rendezvousFor({ keepDefaultSeeds: true }, { peers: [{ address: 'hub.goon.vc:7777', rendezvous: false }] }),
      ['relay.goon.vc:7777', 'hub.fabric.pub:7777'], 'a hub switched off on the Peers tab stays off');
  });

  it('a plan lists only real changes, canonicalized like the Settings page', () => {
    const { answers } = nodeSetup.sanitizeAnswers({ nickname: '  Neo   Rion ', fabricAdvertiseHost: 'https://Relay.Example.com:443/x' });
    const plan = nodeSetup.buildSetupPlan(answers, { settings: {} });
    const byKey = Object.fromEntries(plan.settings.map((c) => [c.key, c.value]));
    assert.strictEqual(byKey.nickname, 'Neo Rion');
    assert.strictEqual(byKey.fabricAdvertiseHost, 'relay.example.com');
    assert.ok(!('notifyDesktop' in byKey), 'defaults are not pinned');
    assert.ok(!('openAtLogin' in byKey));
    assert.strictEqual(plan.record.version, nodeSetup.SETUP_VERSION);
    const again = nodeSetup.buildSetupPlan(answers, { settings: { nickname: 'Neo Rion', fabricAdvertiseHost: 'relay.example.com' } });
    assert.deepStrictEqual(again.settings, []);
  });

  it('dropping the public hubs saves an empty roster and marks them offered first', () => {
    const plan = nodeSetup.buildSetupPlan(nodeSetup.sanitizeAnswers({ keepDefaultSeeds: false }).answers, { settings: {} });
    assert.deepStrictEqual(plan.settings.map((c) => c.key), ['seedsOffered', 'peers']);
    assert.deepStrictEqual(plan.settings[1].value, []);
    const keep = nodeSetup.buildSetupPlan(nodeSetup.sanitizeAnswers({ keepDefaultSeeds: true }).answers, {
      settings: { peers: [{ id: 'x', address: '10.0.0.2:7777', enabled: true }] }
    });
    assert.deepStrictEqual(keep.settings[0].value.map((p) => p.address), ['10.0.0.2:7777'].concat(nodeSetup.DEFAULT_SEEDS));
  });

  it('secrets and telemetry are follow-ups, never settings', () => {
    const { answers } = nodeSetup.sanitizeAnswers({ discordBotEnable: true, discordAppId: '123456789012345678', telemetry: 'now' });
    const plan = nodeSetup.buildSetupPlan(answers, { settings: {} });
    assert.ok(!plan.settings.some((c) => c.key === 'telemetry' || c.key === 'discordToken'));
    assert.deepStrictEqual(plan.followUps.sort(), ['discord-token', 'telemetry']);
    const withToken = nodeSetup.buildSetupPlan(Object.assign({}, answers, { discordToken: 'x'.repeat(40) }), { settings: {} });
    assert.ok(nodeSetup.describePlan(withToken).some((l) => /not shown/.test(l)));
    assert.ok(!nodeSetup.describePlan(withToken).join(' ').includes('xxxx'));
  });
});

describe('nodeSetup checks (Hub row shape)', () => {
  const rowKeys = ['detail', 'id', 'label', 'ok', 'required'];

  it('every row has exactly Hub\'s fields; only store and Node.js are required', async () => {
    const rows = await checks.collectNodeSetupChecks({
      mode: 'cli',
      storeDir: '/tmp/never-created-node-setup/register',
      storePersistent: true,
      seeds: ['hub.fabric.pub:7777'],
      telemetryAddress: '127.0.0.1:2942',
      versions: { node: '26.15.1' }
    }, { probeTcp: async () => false, portFree: async () => true });
    for (const r of rows) assert.deepStrictEqual(Object.keys(r).sort(), rowKeys, r.id);
    assert.deepStrictEqual(rows.filter((r) => r.required).map((r) => r.id).sort(), ['node', 'store']);
    assert.ok(rows.find((r) => r.id === 'hubs' && !r.ok));
    assert.ok(!require('fs').existsSync('/tmp/never-created-node-setup'), 'checks never create folders');
  });

  it('inside Electron the runtime is not a blocker', () => {
    assert.strictEqual(checks.nodeCheck({ node: '20.0.0', electron: '39.0.0' }).required, false);
    assert.strictEqual(checks.nodeCheck({ node: '20.0.0' }).ok, false);
  });

  it('Offline Mode skips the network', async () => {
    let dialed = 0;
    const rows = await checks.collectNodeSetupChecks({ mode: 'relay', storePersistent: false, offlineMode: true, seeds: ['hub.fabric.pub:7777'] },
      { probeTcp: async () => { dialed++; return true; } });
    assert.strictEqual(dialed, 0);
    assert.strictEqual(rows.find((r) => r.id === 'store').ok, false);
  });

  it('inherits Hub\'s own checks from the installed @fabric/hub', () => {
    assert.ok(hubSetup.hubRoot(), '@fabric/hub is installed');
    const mod = hubSetup.hubSystemChecks();
    assert.ok(mod && typeof mod.fabricSystemCheck === 'function');
    const row = hubSetup.fabricSystemCheck({ walletPath: '/nonexistent/wallet.json' });
    assert.strictEqual(row.id, 'fabric');
    assert.strictEqual(row.ok, false);
    assert.match(hubSetup.formatSystemCheckReport([{ id: 'x', label: 'X', required: true, ok: false, detail: 'd' }]), /X: missing — d/);
  });
});
