'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const LiveRelay = require('../../services/LiveRelay');
const settingsStore = require('../../functions/settingsStore');
const { Store } = require('../../types/Store');
const { parseArgs, desktopStoreCandidates } = require('../../scripts/setup');

const SCRIPT = path.join(__dirname, '..', '..', 'scripts', 'setup.js');

function run (args, opts = {}) {
  return new Promise((resolve) => {
    const env = Object.assign({}, process.env, { SC_SETTINGS_DIR: '', SC_REGISTER_DIR: '', DISCORD_BOT_TOKEN: '', HOME: opts.home || process.env.HOME }, opts.env || {});
    delete env.SC_SETTINGS_DIR;
    delete env.SC_REGISTER_DIR;
    const child = spawn(process.execPath, [SCRIPT, ...args], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.on('data', (c) => { stderr += c; });
    if (opts.stdin !== undefined) child.stdin.end(opts.stdin);
    else child.stdin.end();
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

async function savedSettings (storeDir) {
  const store = new Store({ path: path.join(storeDir, 'gooncitizen', 'register') });
  await store.start();
  try { return settingsStore.loadSettings(store); } finally { await store.stop(); }
}

test('parseArgs maps flags onto answers', () => {
  const f = parseArgs(['--name', 'Neo', '--no-public-hubs', '--share-presence', 'groups', '--offline', '--yes', '--fabric-port=7778']);
  assert.deepStrictEqual(f.answers, {
    nickname: 'Neo', keepDefaultSeeds: false, sharePresence: true, presenceVisibility: 'groups', offlineMode: true, fabricPort: '7778'
  });
  assert.strictEqual(f.yes, true);
  assert.strictEqual(parseArgs(['--share-presence', 'off']).answers.sharePresence, false);
  assert.throws(() => parseArgs(['--telemetry', 'now']), /walkthrough/);
  assert.throws(() => parseArgs(['--bogus']), /Unknown option/);
});

test('desktop store candidates follow Electron userData per platform', () => {
  assert.ok(desktopStoreCandidates({}, 'darwin', '/Users/a')[0].startsWith('/Users/a/Library/Application Support/GoonCitizen'));
  assert.ok(desktopStoreCandidates({ APPDATA: 'C:\\Users\\a\\AppData\\Roaming' }, 'win32', 'C:\\Users\\a')[0].includes('GoonCitizen'));
  assert.ok(desktopStoreCandidates({}, 'linux', '/home/a')[0].startsWith('/home/a/.config/GoonCitizen'));
});

test('npm run setup without the app: writes the store, then refuses a second run', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-setup-cli-'));
  try {
    let r = await run(['--store', dir, '--yes', '--json', '--no-network', '--name', 'Neorion', '--handle', 'Neorion_SC', '--no-public-hubs', '--discord-bot', '--discord-app-id', '123456789012345678', '--discord-token-stdin'], {
      stdin: 'Bot.token-ABCDEFGHIJKLMNOPQRSTUVWXYZ.0123456789\n'
    });
    assert.strictEqual(r.code, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.strictEqual(out.configured, true);
    assert.strictEqual(out.remote, false);
    assert.ok(out.checks.some((c) => c.id === 'store' && c.ok));
    assert.ok(!r.stdout.includes('ABCDEFGHIJ') && !r.stderr.includes('ABCDEFGHIJ'), 'the token is never printed');

    const saved = await savedSettings(dir);
    assert.strictEqual(saved.nickname, 'Neorion');
    assert.strictEqual(saved.profile.scHandle, 'Neorion_SC');
    assert.deepStrictEqual(saved.peers, []);
    assert.strictEqual(saved.discordBotEnable, true);
    assert.strictEqual(saved.nodeSetup.version, 1);
    const secrets = JSON.parse(fs.readFileSync(path.join(dir, 'gooncitizen', 'discord.secrets.json'), 'utf8'));
    assert.ok(secrets.token.startsWith('Bot.token-'));

    r = await run(['--store', dir, '--yes', '--no-network']);
    assert.strictEqual(r.code, 1);
    assert.match(r.stderr, /--force/);

    r = await run(['--store', dir, '--yes', '--no-network', '--force', '--dry-run', '--name', 'Neo']);
    assert.strictEqual(r.code, 0, r.stderr);
    assert.match(r.stderr, /Name on the network: Neorion → Neo/);
    assert.strictEqual((await savedSettings(dir)).nickname, 'Neorion', 'dry run saves nothing');

    r = await run(['--store', dir, '--yes', '--no-network', '--force', '--announce']);
    assert.strictEqual(r.code, 1, 'announcing needs a rendezvous or a public host (the public hubs were dropped)');
    assert.match(r.stderr, /broadcastPeering: announcing needs a rendezvous/);

    r = await run(['--store', dir, '--check', '--no-network', '--json']);
    assert.strictEqual(r.code, 0);
    assert.strictEqual(JSON.parse(r.stdout).ok, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('npm run setup with the app running applies through it, live', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-setup-cli-live-'));
  const svc = new LiveRelay({
    port: 0,
    settingsDir: path.join(root, 'store'),
    logfile: path.join(root, 'missing.log'),
    missions: { enable: false },
    fabric: { enable: false },
    peers: []
  });
  await svc.start();
  const url = `http://127.0.0.1:${svc.server.address().port}`;
  try {
    const r = await run(['--url', url, '--yes', '--json', '--no-network', '--name', 'Live Neo', '--telemetry', 'skip']);
    assert.strictEqual(r.code, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.strictEqual(out.remote, true);
    assert.strictEqual(svc._nickname, 'Live Neo', 'applied in the running app');
    assert.strictEqual(settingsStore.loadSettings(svc.registerStore).nodeSetup.preset, 'player');
  } finally {
    await svc.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
