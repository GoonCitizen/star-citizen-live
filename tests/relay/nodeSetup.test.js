'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const LiveRelay = require('../../services/LiveRelay');
const settingsStore = require('../../functions/settingsStore');
const discordConfig = require('../../functions/discordConfig');

function request (port, method, reqPath, payload) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: reqPath, headers: { 'Content-Type': 'application/json', Accept: 'application/json' } }, (res) => {
      let buf = '';
      res.on('data', (c) => { buf += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: buf ? JSON.parse(buf) : null }));
    });
    req.on('error', reject);
    if (payload) req.write(JSON.stringify(payload));
    req.end();
  });
}

function relay (root, over = {}) {
  return new LiveRelay(Object.assign({
    port: 0,
    settingsDir: path.join(root, 'store'),
    logfile: path.join(root, 'missing.log'),
    missions: { enable: false },
    fabric: { enable: false },
    peers: []
  }, over));
}

test('first launch: status, Hub-shaped checks, preview, apply, refuse a second apply', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-node-setup-'));
  const svc = relay(root);
  await svc.start();
  // Never log a real Discord bot in from a test; count the restarts instead.
  let botStarts = 0;
  svc._startDiscordBot = async () => { botStarts++; return null; };
  const port = svc.server.address().port;
  const base = '/services/star-citizen/setup';
  try {
    let r = await request(port, 'GET', base);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.status.needsSetup, true);
    assert.strictEqual(r.body.status.prompt, true);
    assert.deepStrictEqual(r.body.steps.map((s) => s.id).slice(0, 3), ['welcome', 'system', 'node'], 'Hub order first');
    assert.strictEqual(r.body.steps[r.body.steps.length - 1].id, 'review');
    assert.ok(r.body.presets.some((p) => p.id === 'player'));
    assert.strictEqual(r.body.answers.preset, 'player');

    // The route Hub's SetupSystemChecks and Sensemaker's Onboarding read.
    r = await request(port, 'GET', '/services/setup/checks?network=0');
    assert.strictEqual(r.status, 200);
    assert.ok(Array.isArray(r.body.checks));
    for (const row of r.body.checks) {
      assert.deepStrictEqual(Object.keys(row).sort(), ['detail', 'id', 'label', 'ok', 'required']);
    }
    const store = r.body.checks.find((c) => c.id === 'store');
    assert.ok(store && store.required && store.ok);
    assert.ok(r.body.checks.find((c) => c.id === 'gamelog'));

    const answers = {
      preset: 'org',
      nickname: 'Neorion',
      scHandle: 'Neorion_SC',
      keepDefaultSeeds: false,
      shareLogsGlobal: false,
      discordBotEnable: true,
      discordAppId: '123456789012345678',
      discordToken: 'Bot.token-ABCDEFGHIJKLMNOPQRSTUVWXYZ.0123456789',
      telemetry: 'now'
    };
    r = await request(port, 'POST', `${base}/preview`, { answers: { broadcastPeering: true } });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.body.errors, [], 'announcing goes through the rendezvous hubs without a public host');
    r = await request(port, 'POST', `${base}/preview`, { answers: { broadcastPeering: true, keepDefaultSeeds: false } });
    assert.ok(r.body.errors.some((e) => e.field === 'broadcastPeering'), 'no hubs and no host: nothing to announce through');

    r = await request(port, 'POST', `${base}/preview`, { answers });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.deepStrictEqual(r.body.errors, []);
    assert.ok(r.body.lines.some((l) => l.startsWith('Name on the network')));
    assert.ok(!JSON.stringify(r.body).includes('ABCDEFGHIJ'), 'the token never comes back');
    assert.strictEqual(settingsStore.loadSettings(svc.registerStore).nickname, undefined, 'preview writes nothing');

    r = await request(port, 'POST', base, { answers: { broadcastPeering: true, keepDefaultSeeds: false } });
    assert.strictEqual(r.status, 400, 'invalid answers are refused');

    r = await request(port, 'POST', base, { answers });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.status.configured, true);
    assert.deepStrictEqual(r.body.followUps, ['telemetry']);
    assert.ok(!JSON.stringify(r.body).includes('ABCDEFGHIJ'));

    const saved = settingsStore.loadSettings(svc.registerStore);
    assert.strictEqual(saved.nickname, 'Neorion');
    assert.strictEqual(saved.profile.scHandle, 'Neorion_SC');
    assert.strictEqual(saved.discordBotEnable, true);
    assert.strictEqual(saved.shareDiscordCatalog, true, 'org preset');
    assert.strictEqual(saved.nodeSetup.preset, 'org');
    assert.ok(saved.seedsOffered.includes('hub.fabric.pub:7777'), 'removed seeds stay removed');
    assert.strictEqual(saved.telemetry, undefined, 'telemetry consent only in its own walkthrough');
    assert.strictEqual(svc._nickname, 'Neorion', 'applied live');
    assert.strictEqual(discordConfig.readSecretsFile(svc.settings.settingsDir).token, answers.discordToken);
    assert.strictEqual(botStarts, 1, 'several Discord settings, one bot restart');

    r = await request(port, 'POST', base, { answers });
    assert.strictEqual(r.status, 409, 'like Hub: setup runs once');
    r = await request(port, 'POST', base, { answers: Object.assign({}, answers, { nickname: 'Neo' }), force: true });
    assert.strictEqual(r.status, 200, 'an explicit re-run from Settings');
    assert.strictEqual(settingsStore.loadSettings(svc.registerStore).nickname, 'Neo');

    r = await request(port, 'GET', base);
    assert.strictEqual(r.body.answers.nickname, 'Neo', 're-running starts from what is saved');
    assert.strictEqual(r.body.answers.keepDefaultSeeds, false);
    assert.strictEqual(r.body.answers.discordToken, '');
    assert.strictEqual(r.body.secrets.discordToken, true, 'the saved token counts; it is never sent back');
  } finally {
    await svc.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Not now hides the prompt without configuring', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-node-setup-skip-'));
  const svc = relay(root);
  await svc.start();
  const port = svc.server.address().port;
  try {
    const r = await request(port, 'POST', '/services/star-citizen/setup/skip', {});
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.status.configured, false);
    assert.strictEqual(r.body.status.prompt, false);
  } finally {
    await svc.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('setup routes are refused on hosted relays', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-node-setup-srv-'));
  const svc = relay(root, { mode: 'server' });
  await svc.start();
  const port = svc.server.address().port;
  try {
    const r = await request(port, 'GET', '/services/setup/checks');
    assert.strictEqual(r.status, 400);
  } finally {
    await svc.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
