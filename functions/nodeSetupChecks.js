'use strict';

/**
 * System checks for node operator setup, in Hub's row shape
 * (`{ id, label, required, ok, detail }`). LiveRelay serves them at
 * `GET /services/setup/checks` (the route Hub and Sensemaker use) and
 * `npm run setup` prints them with Hub's report format.
 *
 * Only the Store and, outside Electron, the Node.js version are required;
 * everything else says what works and what to fix, and never blocks setup.
 * Connection attempts are short and local, except the public-hub check,
 * which is skipped in Offline Mode or with `probeNetwork: false`.
 */

const fs = require('fs');
const net = require('net');
const path = require('path');
const hubSetup = require('./hubSetup');

const ENGINE_MAJOR = 26;

function probeTcp (host, port, timeoutMs) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

/** Resolves true when nothing listens on `port` (we could bind it). */
function portFree (port, host = '0.0.0.0') {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once('error', () => resolve(false));
    server.listen({ port, host, exclusive: true }, () => server.close(() => resolve(true)));
  });
}

function nodeCheck (versions = process.versions) {
  if (versions.electron) {
    return { id: 'node', label: 'Runtime', required: false, ok: true, detail: `Desktop app (Electron ${versions.electron})` };
  }
  const major = Number(String(versions.node || '').split('.')[0]);
  const ok = major >= ENGINE_MAJOR;
  return {
    id: 'node',
    label: 'Node.js',
    required: true,
    ok,
    detail: ok ? `Node.js ${versions.node}` : `Node.js ${versions.node}; GoonCitizen needs ${ENGINE_MAJOR} (see .nvmrc)`
  };
}

function storeCheck (dir, persistent) {
  if (!persistent || !dir) {
    return { id: 'store', label: 'Settings store', required: true, ok: false, detail: 'No persistent store; settings would be lost on restart' };
  }
  try {
    // Look, don't create: the nearest folder that exists must be writable.
    let probe = path.resolve(dir);
    while (!fs.existsSync(probe) && path.dirname(probe) !== probe) probe = path.dirname(probe);
    fs.accessSync(probe, fs.constants.W_OK);
    return { id: 'store', label: 'Settings store', required: true, ok: true, detail: `Writable (${path.basename(path.dirname(dir))}/${path.basename(dir)})` };
  } catch (e) {
    return { id: 'store', label: 'Settings store', required: true, ok: false, detail: `Not writable (${e.code || e.message})` };
  }
}

function identityCheck (pubkey) {
  return pubkey
    ? { id: 'identity', label: 'Identity', required: false, ok: true, detail: `Unlocked (${String(pubkey).slice(0, 8)}…)` }
    : { id: 'identity', label: 'Identity', required: false, ok: false, detail: 'Create or unlock your identity to use chat, groups, and peers' };
}

function gameLogCheck (logfile, channel, exists = fs.existsSync) {
  if (logfile && exists(logfile)) {
    return { id: 'gamelog', label: 'Star Citizen Game.log', required: false, ok: true, detail: `Found${channel ? ` (${channel})` : ''}` };
  }
  return {
    id: 'gamelog',
    label: 'Star Citizen Game.log',
    required: false,
    ok: false,
    detail: logfile ? 'Not found yet; it appears once the game has run' : 'Star Citizen not found; set the Game.log path on the Game step'
  };
}

/**
 * Collect every check. Pass what the caller knows; probes are injectable.
 * @param {Object} ctx
 * @param {string} [ctx.mode] LiveRelay mode (`relay`, `android`, `server`, or `cli`)
 * @param {string} [ctx.storeDir] register Store directory
 * @param {boolean} [ctx.storePersistent]
 * @param {string} [ctx.identityPubkey]
 * @param {string} [ctx.logfile] resolved Game.log
 * @param {string} [ctx.channel]
 * @param {number} [ctx.fabricPort]
 * @param {boolean} [ctx.fabricListening] this process already listens on it
 * @param {boolean} [ctx.offlineMode]
 * @param {string[]} [ctx.seeds] `host:port` public hubs
 * @param {boolean} [ctx.discordToken] a bot token is configured
 * @param {string} [ctx.telemetryAddress] `host:port` of the game telemetry service
 * @param {Object} [ctx.versions] `process.versions`
 * @param {Object} [opts]
 * @param {Function} [opts.probeTcp]
 * @param {Function} [opts.portFree]
 * @param {boolean} [opts.probeNetwork] default true
 * @param {number} [opts.timeoutMs] default 400 (public hubs: 4×)
 * @param {Object} [opts.fabric] probe for Hub's Fabric environment row
 * @param {*} [opts.torInstalled] probe for Hub's Tor row
 * @returns {Promise<Array<Object>>}
 */
async function collectNodeSetupChecks (ctx = {}, opts = {}) {
  const tcp = opts.probeTcp || probeTcp;
  const free = opts.portFree || portFree;
  const timeoutMs = opts.timeoutMs || 400;
  const desktop = !ctx.mode || ctx.mode === 'relay' || ctx.mode === 'cli';
  const rows = [
    nodeCheck(ctx.versions),
    storeCheck(ctx.storeDir, ctx.storePersistent),
    identityCheck(ctx.identityPubkey)
  ];

  if (desktop) rows.push(gameLogCheck(ctx.logfile, ctx.channel, opts.exists));

  const port = Number(ctx.fabricPort) || 7777;
  if (ctx.offlineMode) {
    rows.push({ id: 'fabric-port', label: 'Fabric port', required: false, ok: true, detail: `Offline Mode: port ${port} stays closed` });
  } else if (ctx.fabricListening) {
    rows.push({ id: 'fabric-port', label: 'Fabric port', required: false, ok: true, detail: `Listening on ${port}` });
  } else {
    const ok = await free(port);
    rows.push({
      id: 'fabric-port',
      label: 'Fabric port',
      required: false,
      ok,
      detail: ok ? `Port ${port} is free` : `Port ${port} is in use by another program; choose another on the Network step`
    });
  }

  const seeds = Array.isArray(ctx.seeds) ? ctx.seeds : [];
  if (ctx.offlineMode || opts.probeNetwork === false || !seeds.length) {
    rows.push({
      id: 'hubs',
      label: 'Public hubs',
      required: false,
      ok: false,
      detail: ctx.offlineMode ? 'Offline Mode' : (seeds.length ? 'Not checked' : 'No public hubs in your peer list')
    });
  } else {
    const results = await Promise.all(seeds.map((address) => {
      const i = String(address).lastIndexOf(':');
      const host = i > 0 ? address.slice(0, i) : address;
      const p = i > 0 ? Number(address.slice(i + 1)) : 7777;
      return tcp(host, p, timeoutMs * 4).then((up) => (up ? address : null));
    }));
    const up = results.filter(Boolean);
    rows.push({
      id: 'hubs',
      label: 'Public hubs',
      required: false,
      ok: up.length > 0,
      detail: up.length ? `Reachable: ${up.map((a) => a.split(':')[0]).join(', ')}` : 'None reachable right now; chat and groups wait until one is'
    });
  }

  // Inherited from Hub: the operator's `fabric setup` environment, and Tor.
  const fabricRow = hubSetup.fabricSystemCheck(opts.fabric);
  if (fabricRow) {
    rows.push(Object.assign({}, fabricRow, {
      label: 'Fabric environment',
      detail: fabricRow.ok ? fabricRow.detail : 'Optional: run fabric setup to share one key with Hub and Passport'
    }));
  }

  if (desktop && ctx.telemetryAddress) {
    const [host, p] = String(ctx.telemetryAddress).split(':');
    const listening = await tcp(host || '127.0.0.1', Number(p) || 2942, timeoutMs);
    rows.push({
      id: 'telemetry',
      label: 'Game telemetry',
      required: false,
      ok: listening,
      detail: listening ? 'The game\'s telemetry service is on' : 'Optional: Star Citizen 5.0+ with Game Telemetry turned on'
    });
  }

  rows.push({
    id: 'discord',
    label: 'Discord bot token',
    required: false,
    ok: !!ctx.discordToken,
    detail: ctx.discordToken ? 'Configured' : 'Optional: only needed to run a Discord bot'
  });

  const torRow = hubSetup.torSystemCheck(opts.torInstalled);
  if (torRow) rows.push(torRow);

  return rows;
}

module.exports = {
  ENGINE_MAJOR,
  probeTcp,
  portFree,
  nodeCheck,
  storeCheck,
  identityCheck,
  gameLogCheck,
  collectNodeSetupChecks
};
