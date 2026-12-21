#!/usr/bin/env node
'use strict';

/**
 * `npm run setup`: set up this GoonCitizen node from a terminal — the same
 * questions, checks, and plan as the first-launch walkthrough
 * (`components/NodeSetup.js`), the way `hub setup` mirrors Hub's onboarding.
 *
 * With GoonCitizen running it applies through the app
 * (`POST /services/star-citizen/setup`), so every change takes effect at once.
 * Otherwise it writes the settings store itself, and the app reads it on its
 * next start. Like `hub setup`, it refuses a node that is already set up
 * unless asked (`--force`), and it never prints secrets.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const readline = require('readline');

const nodeSetup = require('../functions/nodeSetup');
const nodeSetupChecks = require('../functions/nodeSetupChecks');
const hubSetup = require('../functions/hubSetup');
const settingsStore = require('../functions/settingsStore');
const discordConfig = require('../functions/discordConfig');
const { applySetupPlan } = require('../functions/nodeSetupApply');
const { storeRoot, registerPath } = require('../functions/storePaths');

const USAGE = `Usage: npm run setup -- [options]

Sets up this GoonCitizen node: checks this computer, asks how you will use
it, shows every setting that will change, and saves them. It asks the same
questions as the walkthrough the desktop app shows at first launch.

When GoonCitizen is running, setup goes through it and applies at once.
Otherwise it writes the settings store, read on the next start. Run it again
with --force; it starts from what is saved.

Where:
  --url <url>               A running GoonCitizen (default http://127.0.0.1:3041)
  --store <dir>             Store root (default SC_SETTINGS_DIR, else ./stores)
  --desktop                 The desktop app's store instead of this checkout's

Answers (anything left out is asked, or kept with --yes):
  --preset <name>           player | org | relay | private
  --name <name>             Name on the network
  --handle <handle>         Star Citizen (RSI) handle
  --logfile <path>          Game.log to read (default: find it)
  --channel <channel>       LIVE | PTU | EPTU | HOTFIX | TECH-PREVIEW
  --offline / --online      Offline Mode on or off
  --[no-]public-hubs        Connect to hub.fabric.pub, hub.goon.vc, relay.goon.vc
  --fabric-port <port>      Fabric peer port (default 7777)
  --advertise-host <host>   Public host others dial
  --[no-]announce           Announce this node on the mesh (needs --advertise-host)
  --[no-]lan                Dashboard on your local network
  --[no-]share-logs         Share parsed game events with every peer
  --share-presence <who>    off | private | peers | groups | public
  --[no-]share-playtimes    Publish when you fly to your groups
  --[no-]share-discord      Share your Discord catalog with your groups
  --[no-]seal-group-chat    Seal group chat
  --[no-]notifications      Desktop notifications
  --[no-]discord-bot        Run the Discord bot
  --discord-app-id <id>     Discord application id
  --discord-channel <id>    Discord announce channel id
  --discord-token-stdin     Read the bot token from stdin (saved to
                            discord.secrets.json; never printed)
  --[no-]snapshots          Screen snapshots (desktop)
  --[no-]open-at-login      Start at login (desktop)
  --auto-lock <minutes>     Lock the identity after this long (0 = never)
  --telemetry <choice>      later | skip (consent happens in the app's
                            telemetry walkthrough, never here)

Run:
  --check                   Only run the system check (exit 1 if a required
                            check fails)
  --dry-run                 Show the plan; save nothing
  --force                   Run setup again on a node that is set up
  --no-network              Skip the public-hub reachability check
  -y, --yes                 Do not ask; use the answers given and the defaults
  --json                    Machine-readable output
  -h, --help                Show this help
`;

class CliError extends Error {}

const BOOL_FLAGS = {
  'public-hubs': 'keepDefaultSeeds',
  announce: 'broadcastPeering',
  lan: 'httpSharedMode',
  'share-logs': 'shareLogsGlobal',
  'share-playtimes': 'sharePlaytimes',
  'share-discord': 'shareDiscordCatalog',
  'seal-group-chat': 'groupChatSeal',
  notifications: 'notifyDesktop',
  'discord-bot': 'discordBotEnable',
  snapshots: 'snapshotsEnabled',
  'open-at-login': 'openAtLogin'
};

const VALUE_FLAGS = {
  '--url': 'url',
  '--store': 'store',
  '--preset': 'preset',
  '--name': 'nickname',
  '--handle': 'scHandle',
  '--logfile': 'logfile',
  '--channel': 'channel',
  '--fabric-port': 'fabricPort',
  '--advertise-host': 'fabricAdvertiseHost',
  '--share-presence': 'sharePresence',
  '--discord-app-id': 'discordAppId',
  '--discord-channel': 'discordChannel',
  '--auto-lock': 'identityAutoLockMinutes',
  '--telemetry': 'telemetry'
};

/** Answer names a flag may set (the rest are run options). */
const ANSWER_FLAGS = new Set(Object.values(BOOL_FLAGS).concat(Object.values(VALUE_FLAGS)).filter((k) => k !== 'url' && k !== 'store'));

function parseArgs (argv) {
  const flags = { answers: {} };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const [name, inline] = arg.includes('=') ? arg.split(/=(.*)/s) : [arg, undefined];
    if (VALUE_FLAGS[name]) {
      const value = inline !== undefined ? inline : argv[++i];
      if (value === undefined) throw new CliError(`${name} needs a value`);
      const key = VALUE_FLAGS[name];
      if (ANSWER_FLAGS.has(key)) flags.answers[key] = value;
      else flags[key] = value;
      continue;
    }
    const m = name.match(/^--(no-)?([a-z-]+)$/);
    if (m && BOOL_FLAGS[m[2]]) { flags.answers[BOOL_FLAGS[m[2]]] = !m[1]; continue; }
    if (name === '--offline') flags.answers.offlineMode = true;
    else if (name === '--online') flags.answers.offlineMode = false;
    else if (name === '--desktop') flags.desktop = true;
    else if (name === '--discord-token-stdin') flags.tokenStdin = true;
    else if (name === '--check') flags.check = true;
    else if (name === '--dry-run') flags.dryRun = true;
    else if (name === '--force') flags.force = true;
    else if (name === '--no-network') flags.network = false;
    else if (name === '-y' || name === '--yes') flags.yes = true;
    else if (name === '--json') flags.json = true;
    else if (name === '-h' || name === '--help') flags.help = true;
    else throw new CliError(`Unknown option: ${arg}`);
  }
  // --share-presence off|<visibility> is two settings.
  if (flags.answers.sharePresence !== undefined) {
    const who = String(flags.answers.sharePresence).toLowerCase();
    if (who === 'off' || who === 'no' || who === 'false') {
      flags.answers.sharePresence = false;
    } else {
      flags.answers.sharePresence = true;
      flags.answers.presenceVisibility = who;
    }
  }
  if (flags.answers.telemetry === 'now') throw new CliError('--telemetry now: set up game telemetry in the app (Settings → Game & overlay); its walkthrough asks for your agreement');
  return flags;
}

// ---------------------------------------------------------------------------
// where

/** Desktop app store roots, newest product name first. */
function desktopStoreCandidates (env = process.env, platform = process.platform, home = os.homedir()) {
  const bases = [];
  if (platform === 'darwin') bases.push(path.join(home, 'Library', 'Application Support'));
  else if (platform === 'win32') bases.push(env.APPDATA || path.join(home, 'AppData', 'Roaming'));
  else bases.push(env.XDG_CONFIG_HOME || path.join(home, '.config'));
  const out = [];
  for (const base of bases) {
    for (const name of ['GoonCitizen', '@rsi/star-citizen']) out.push(path.join(base, name, 'stores', 'gooncitizen'));
  }
  return out;
}

function resolveStoreDir (flags, env = process.env) {
  if (flags.store) return storeRoot(flags.store);
  if (flags.desktop) {
    const list = desktopStoreCandidates(env);
    return list.find((dir) => fs.existsSync(path.join(dir, 'register'))) || list[0];
  }
  if (env.SC_SETTINGS_DIR) return storeRoot(env.SC_SETTINGS_DIR);
  return storeRoot(path.join(__dirname, '..', 'stores'));
}

function request (base, method, reqPath, payload, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    let target;
    try { target = new URL(reqPath, base); } catch (e) { reject(new CliError(`Bad --url: ${base}`)); return; }
    const req = http.request(target, {
      method,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      timeout: timeoutMs
    }, (res) => {
      let buf = '';
      res.on('data', (c) => { buf += c; });
      res.on('end', () => {
        let body = null;
        try { body = buf ? JSON.parse(buf) : null; } catch (_) { body = { error: buf.slice(0, 200) }; }
        resolve({ status: res.statusCode, body });
      });
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    req.on('error', reject);
    if (payload) req.write(JSON.stringify(payload));
    req.end();
  });
}

/**
 * A running GoonCitizen at `url`, or null when nothing answers there.
 * @returns {Promise<{ url: string, view: Object }|null>}
 */
async function runningNode (url) {
  let r;
  try {
    r = await request(url, 'GET', '/services/star-citizen/setup', null, 1500);
  } catch (_) {
    return null;
  }
  if (r.status === 200 && r.body && r.body.type === 'NodeSetup') return { url, view: r.body };
  if (r.status === 400) throw new CliError(`The GoonCitizen at ${url} is a hosted relay; it is configured by its environment (docs/PRODUCTION.md).`);
  if (r.status === 401) throw new CliError(`The GoonCitizen at ${url} needs a session for setup; run this on the computer it runs on.`);
  return null;
}

/** The register Store, opened for writing (the app must not be running on it). */
async function openStore (dir) {
  const { Store } = require('../types/Store');
  const reg = process.env.SC_REGISTER_DIR || registerPath(dir);
  fs.mkdirSync(reg, { recursive: true });
  const store = new Store({ path: reg });
  try {
    await store.start();
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    if (/lock|LEVEL_LOCKED|temporarily unavailable/i.test(msg)) {
      throw new CliError(`The settings store in ${dir} is in use: GoonCitizen is running there. Pass --url for its dashboard, or quit it first.`);
    }
    throw e;
  }
  return { store, registerDir: reg };
}

// ---------------------------------------------------------------------------
// prompts

class Prompter {
  constructor (interactive) {
    this.interactive = interactive;
    this.rl = interactive ? readline.createInterface({ input: process.stdin, output: process.stderr }) : null;
  }

  close () { if (this.rl) this.rl.close(); }

  ask (question, fallback) {
    if (!this.interactive) return Promise.resolve(fallback);
    const shown = fallback === undefined || fallback === null || fallback === '' ? '' : ` [${fallback}]`;
    return new Promise((resolve) => this.rl.question(`${question}${shown}: `, (a) => resolve(a.trim() === '' ? fallback : a.trim())));
  }

  async yes (question, fallback) {
    const a = await this.ask(`${question} (${fallback ? 'Y/n' : 'y/N'})`, '');
    if (a === '' || a === undefined) return fallback;
    return /^y(es)?$/i.test(String(a));
  }

  /** Hidden input (bot tokens). */
  secret (question) {
    if (!this.interactive) return Promise.resolve('');
    return new Promise((resolve) => {
      const rl = this.rl;
      const out = rl.output;
      const write = out.write.bind(out);
      out.write = (s) => { if (s.includes(question)) write(s); };
      rl.question(`${question}: `, (a) => {
        out.write = write;
        write('\n');
        resolve(a.trim());
      });
    });
  }
}

function readStdin () {
  return new Promise((resolve, reject) => {
    let buf = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => { buf += c; });
    process.stdin.on('end', () => resolve(buf.trim()));
    process.stdin.on('error', reject);
  });
}

/** Ask each visible question, step by step, starting from `answers`. */
async function askAnswers (ask, answers, fields, opts = {}) {
  const out = Object.assign({}, answers);
  const presets = Object.keys(nodeSetup.PRESETS);
  process.stderr.write('How will you use GoonCitizen?\n');
  for (const id of presets) process.stderr.write(`  ${id.padEnd(8)} ${nodeSetup.PRESETS[id].description}\n`);
  const preset = await ask.ask('Preset', out.preset);
  if (preset !== out.preset) Object.assign(out, nodeSetup.applyPreset(out, preset));
  let lastStep = null;
  for (const f of fields) {
    const [name, kind, label, step] = f;
    if (name === 'preset' || opts.given.has(name)) continue;
    if (out.offlineMode && ['keepDefaultSeeds', 'fabricPort', 'fabricAdvertiseHost', 'broadcastPeering', 'httpSharedMode'].includes(name)) continue;
    if (name === 'presenceVisibility' && !out.sharePresence) continue;
    if (['discordAppId', 'discordChannel', 'discordToken'].includes(name) && !out.discordBotEnable) continue;
    if (name === 'snapshotIntervalSeconds' && !out.snapshotsEnabled) continue;
    if (name === 'telemetry' && out.telemetry === 'keep') continue;
    if (step !== lastStep) {
      const s = nodeSetup.STEPS.find((x) => x.id === step);
      process.stderr.write(`\n${s ? s.title : step}\n`);
      lastStep = step;
    }
    if (kind === 'bool') {
      if (name === 'openAtLogin' && out.openAtLogin === null) {
        const a = await ask.ask(`${label} (y/n, empty = leave as is)`, '');
        out.openAtLogin = a === '' ? null : /^y/i.test(a);
      } else {
        out[name] = await ask.yes(label, out[name] === true);
      }
    } else if (kind === 'secret') {
      const t = await ask.secret(opts.tokenSaved ? `${label} (empty keeps the saved one)` : `${label} (empty to add later)`);
      out[name] = t || '';
    } else if (kind === 'telemetry') {
      out[name] = await ask.ask(`${label}: later (remind me in the app) or skip`, out[name] === 'skip' ? 'skip' : 'later');
    } else {
      out[name] = await ask.ask(label, out[name]);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// main

function print (flags, text, data) {
  if (flags.json) process.stdout.write(JSON.stringify(data, null, 2) + '\n');
  else process.stdout.write(text + '\n');
}

async function offlineChecks (ctx, flags) {
  const { resolveLogFile } = require('../functions/locate');
  const saved = ctx.settings;
  let log = null;
  try { log = resolveLogFile({ explicit: saved.logfile || process.env.SC_LOGFILE, channel: saved.channel || process.env.SC_CHANNEL }); } catch (_) { log = null; }
  const peers = Array.isArray(saved.peers) ? saved.peers.filter((p) => p && p.enabled !== false).map((p) => p.address) : nodeSetup.DEFAULT_SEEDS.slice();
  const discord = discordConfig.resolveDiscordConfig({ settingsDir: ctx.storeDir, persisted: saved });
  return nodeSetupChecks.collectNodeSetupChecks({
    mode: 'cli',
    storeDir: ctx.registerDir,
    storePersistent: true,
    identityPubkey: null,
    logfile: log && log.file,
    channel: log && log.channel,
    fabricPort: Number(saved.fabricPort) || 7777,
    fabricListening: false,
    offlineMode: saved.offlineMode === true,
    seeds: peers.filter((a) => nodeSetup.DEFAULT_SEEDS.includes(a)),
    discordToken: !!(discord && discord.token),
    telemetryAddress: (saved.telemetry && saved.telemetry.address) || '127.0.0.1:2942'
  }, { probeNetwork: flags.network !== false });
}

async function main (argv = process.argv.slice(2)) {
  const flags = parseArgs(argv);
  if (flags.help) { process.stdout.write(USAGE); return 0; }
  const url = flags.url || process.env.SC_SETUP_URL || `http://127.0.0.1:${process.env.SC_PORT || 3041}`;

  // 1. Where: the running app, else the store on disk.
  const running = flags.store || flags.desktop ? null : await runningNode(url);
  let ctx;
  if (running) {
    ctx = { remote: true, url, view: running.view, settings: null };
  } else {
    const storeDir = resolveStoreDir(flags);
    const { store, registerDir } = await openStore(storeDir);
    const settings = settingsStore.loadSettings(store);
    ctx = { remote: false, storeDir, registerDir, store, settings };
  }

  try {
    // 2. System check (Hub's rows and report).
    let checks;
    if (ctx.remote) {
      const r = await request(url, 'GET', `/services/setup/checks${flags.network === false ? '?network=0' : ''}`, null, 15000);
      checks = (r.body && r.body.checks) || [];
    } else {
      checks = await offlineChecks(ctx, flags);
    }
    const where = ctx.remote ? `the GoonCitizen running at ${url}` : `the store in ${ctx.storeDir}`;
    if (!flags.json) process.stderr.write(`Setting up ${where}\n\n${hubSetup.formatSystemCheckReport(checks)}\n\n`);
    const blocking = hubSetup.blockingChecks(checks);
    if (flags.check) {
      print(flags, blocking.length ? 'A required check failed.' : 'Every required check is ready.', { checks, ok: !blocking.length });
      return blocking.length ? 1 : 0;
    }
    if (blocking.length) {
      throw new CliError('System check failed before setup:\n' + blocking.map((r) => `  ${r.label}: ${r.detail || 'not ready'}`).join('\n'));
    }

    // 3. Already set up? (Hub: "already set up; use …")
    const status = ctx.remote ? ctx.view.status : nodeSetup.setupStatus(ctx.settings);
    if (status.configured && !flags.force) {
      throw new CliError(`This node was set up on ${status.configuredAt}. Run again with --force to change it (it starts from what is saved).`);
    }

    // 4. Answers: saved → preset → flags → prompts.
    const mode = ctx.remote ? ctx.view.mode : 'relay';
    const defaults = ctx.remote ? ctx.view.answers : nodeSetup.defaultAnswers({ settings: ctx.settings, mode });
    let raw = Object.assign({}, defaults);
    if (flags.answers.preset && flags.answers.preset !== raw.preset) raw = nodeSetup.applyPreset(raw, flags.answers.preset);
    Object.assign(raw, flags.answers);
    if (flags.tokenStdin) raw.discordToken = await readStdin();
    const ask = new Prompter(!flags.yes && !flags.json && !flags.tokenStdin && process.stdin.isTTY);
    let sanitized;
    try {
      if (ask.interactive) {
        raw = await askAnswers(ask, raw, nodeSetup.fieldsFor(mode), {
          given: new Set(Object.keys(flags.answers)),
          tokenSaved: ctx.remote ? !!(ctx.view.secrets && ctx.view.secrets.discordToken) : false
        });
      }
      sanitized = nodeSetup.sanitizeAnswers(raw, { defaults, mode, settings: ctx.remote ? undefined : ctx.settings });
      if (sanitized.errors.length) {
        throw new CliError('Fix these answers:\n' + sanitized.errors.map((e) => `  ${e.field}: ${e.error}`).join('\n'));
      }

      // 5. Plan (the server's own when it is running, so both agree).
      let lines;
      let planSummary;
      if (ctx.remote) {
        const r = await request(url, 'POST', '/services/star-citizen/setup/preview', { answers: sanitized.answers });
        if (r.status !== 200) throw new CliError(r.body && r.body.error ? r.body.error : `preview failed (HTTP ${r.status})`);
        if (r.body.errors && r.body.errors.length) throw new CliError('Fix these answers:\n' + r.body.errors.map((e) => `  ${e.field}: ${e.error}`).join('\n'));
        lines = r.body.lines;
        planSummary = r.body.plan;
      } else {
        const plan = nodeSetup.buildSetupPlan(sanitized.answers, {
          settings: ctx.settings,
          mode,
          secrets: { discordToken: !!discordConfig.readSecretsFile(ctx.storeDir).token }
        });
        ctx.plan = plan;
        lines = nodeSetup.describePlan(plan);
        planSummary = { settings: plan.settings, secrets: Object.keys(plan.secrets), followUps: plan.followUps, requiresRestart: plan.requiresRestart };
      }
      if (!flags.json) process.stderr.write(`\nChanges:\n${lines.map((l) => `  ${l}`).join('\n')}\n\n`);
      if (flags.dryRun) {
        print(flags, 'Dry run: nothing was saved.', { dryRun: true, checks, plan: planSummary, lines });
        return 0;
      }
      if (ask.interactive && !await ask.yes('Apply?', true)) throw new CliError('Setup cancelled; nothing was changed.');
    } finally {
      ask.close();
    }

    // 6. Apply.
    let result;
    if (ctx.remote) {
      const r = await request(url, 'POST', '/services/star-citizen/setup', { answers: sanitized.answers, force: flags.force === true || status.configured }, 30000);
      if (r.status !== 200) throw new CliError(r.body && r.body.error ? r.body.error : `setup failed (HTTP ${r.status})`);
      result = { applied: r.body.applied, followUps: r.body.followUps, requiresRestart: r.body.requiresRestart, status: r.body.status, lines: r.body.lines };
    } else {
      const out = applySetupPlan({ store: ctx.store, settingsDir: ctx.storeDir, plan: ctx.plan });
      result = {
        applied: out.applied,
        followUps: ctx.plan.followUps,
        requiresRestart: false,
        status: nodeSetup.setupStatus(out.settings),
        lines: nodeSetup.describePlan(ctx.plan)
      };
    }

    const done = [ctx.remote ? `GoonCitizen at ${url} is set up; changes are live.` : `GoonCitizen in ${ctx.storeDir} is set up. Start it with: npm start (or npm run desktop)`];
    if (result.requiresRestart) done.push('Restart GoonCitizen for the Game.log change to take effect.');
    if (result.followUps.includes('discord-token')) done.push('Discord bot token still needed: Settings → Discord, DISCORD_BOT_TOKEN, or --discord-token-stdin.');
    if (sanitized.answers.telemetry === 'later') done.push('Game telemetry: the app offers its walkthrough once (Settings → Game & overlay).');
    print(flags, done.join('\n'), Object.assign({ configured: true, remote: ctx.remote, checks }, result));
    return 0;
  } finally {
    if (ctx.store) await ctx.store.stop().catch(() => {});
  }
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }).catch((err) => {
    if (err instanceof CliError) {
      process.stderr.write(`setup: ${err.message}\n`);
      process.exitCode = 1;
      return;
    }
    process.stderr.write(`setup: ${err && err.stack ? err.stack : err}\n`);
    process.exitCode = 1;
  });
}

module.exports = { USAGE, parseArgs, desktopStoreCandidates, resolveStoreDir, runningNode, main, CliError };
