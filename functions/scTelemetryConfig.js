'use strict';

/**
 * Setup state for the Star Citizen game telemetry service (Alpha 5.0+):
 *
 * - the player's consent and preferences (Fabric Store setting `telemetry`,
 *   sanitized here; never the passphrase),
 * - the passphrase (`telemetry.secrets.json` beside the store root, 0600,
 *   never returned over HTTP),
 * - what each channel's `user.cfg` says about the service (read-only: this
 *   app never writes the telemetry console variables), and
 * - the setup walkthrough steps the dashboard shows.
 *
 * Console variables (Star Citizen SDK docs/telemetry-service.md):
 * `server.game.telemetry.enabled`, `server.game.telemetry.passphrase`,
 * `server.game.telemetry.trigger.actions.enabled`,
 * `server.game.telemetry.debug.displayinfo`,
 * `server.game.telemetry.stream.interval.ms`, `grpc.client.server.external`,
 * `grpc.client.server.port`.
 */

const fs = require('fs');
const path = require('path');

const { DEFAULT_HOST, DEFAULT_PORT, normalizePassphrase, parseAddress } = require('./scTelemetryClient');

const SECRETS_FILE = 'telemetry.secrets.json';

// Bump when the disclosure the player agrees to changes (they are asked again).
// 2: derived events may be shared with peers when log sharing is on (D-023
// amended). Consent given to version 1 ("never shared") is asked again.
// The journal kept forever instead of 30 days did not bump it: it stays on this
// computer, and asking again would stop recording until the player answers.
const DISCLOSURE_VERSION = 2;

const CVARS = {
  enabled: 'server.game.telemetry.enabled',
  passphrase: 'server.game.telemetry.passphrase',
  actions: 'server.game.telemetry.trigger.actions.enabled',
  debug: 'server.game.telemetry.debug.displayinfo',
  intervalMs: 'server.game.telemetry.stream.interval.ms',
  external: 'grpc.client.server.external',
  port: 'grpc.client.server.port'
};

const DEFAULT_SETTINGS = Object.freeze({
  acceptedAt: null,
  disclosureVersion: null,
  address: `${DEFAULT_HOST}:${DEFAULT_PORT}`,
  journal: true,
  promptDismissedAt: null
});

function isoOrNull (v) {
  if (!v) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/**
 * Normalize the stored `telemetry` setting.
 * @param {*} value
 * @returns {{ acceptedAt: (string|null), disclosureVersion: (number|null), address: string, journal: boolean, promptDismissedAt: (string|null) }}
 */
function sanitizeTelemetrySettings (value) {
  const v = value && typeof value === 'object' ? value : {};
  let address = DEFAULT_SETTINGS.address;
  if (v.address) {
    try {
      const a = parseAddress(v.address);
      address = `${a.host.includes(':') ? `[${a.host}]` : a.host}:${a.port}`;
    } catch (_) {}
  }
  const version = Number(v.disclosureVersion);
  return {
    acceptedAt: isoOrNull(v.acceptedAt),
    disclosureVersion: Number.isInteger(version) && version > 0 ? version : null,
    address,
    journal: v.journal !== false,
    promptDismissedAt: isoOrNull(v.promptDismissedAt)
  };
}

/** Has the player agreed to the current disclosure? */
function hasConsent (settings) {
  const s = sanitizeTelemetrySettings(settings);
  return !!s.acceptedAt && s.disclosureVersion === DISCLOSURE_VERSION;
}

function secretsPath (settingsDir) {
  const root = String(settingsDir || '').trim();
  return root ? path.join(root, SECRETS_FILE) : null;
}

function readPassphrase (settingsDir) {
  const p = secretsPath(settingsDir);
  if (!p || !fs.existsSync(p)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    return normalizePassphrase(raw && raw.passphrase);
  } catch (_) {
    return null;
  }
}

/**
 * Save (or clear, with null/empty) the passphrase.
 * @param {string} settingsDir
 * @param {(string|null)} passphrase
 * @returns {boolean} whether a passphrase is now stored
 */
function writePassphrase (settingsDir, passphrase) {
  const p = secretsPath(settingsDir);
  if (!p) throw new Error('settingsDir required to store the telemetry passphrase');
  if (passphrase === null || passphrase === undefined || String(passphrase).trim() === '') {
    try { fs.unlinkSync(p); } catch (_) {}
    return false;
  }
  const value = normalizePassphrase(String(passphrase));
  if (!value) throw new Error('The passphrase is 1–128 printable characters (copy it from the game).');
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify({ passphrase: value }, null, 2) + '\n', { mode: 0o600 });
  try { fs.chmodSync(p, 0o600); } catch (_) {}
  return true;
}

/**
 * Console variables in user.cfg text. CryEngine cfg lines are `name = value`
 * or `name value`; `--` and `;` start comments. Later lines win.
 * @param {string} text
 * @returns {Object<string,string>} lower-cased name → raw value
 */
function parseUserCfg (text) {
  const out = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const clean = line.replace(/(--|;|\/\/).*$/, '').trim();
    if (!clean) continue;
    const m = clean.match(/^([A-Za-z0-9_.]+)\s*(?:=\s*|\s+)(.*)$/);
    if (!m) continue;
    out[m[1].toLowerCase()] = m[2].trim().replace(/^"(.*)"$/, '$1');
  }
  return out;
}

function cvarBool (v) {
  if (v === undefined) return null;
  return /^(1|true|yes|on)$/i.test(String(v).trim());
}

/**
 * What a channel's user.cfg says about the telemetry service. Read-only.
 * `passphrase` is for the server only (offered when the player asks to use
 * it); never send it to a client.
 * @param {string} dir channel folder (holds user.cfg)
 * @returns {Object}
 */
function readUserCfgTelemetry (dir) {
  const file = path.join(dir, 'user.cfg');
  let text = null;
  try { text = fs.readFileSync(file, 'utf8'); } catch (_) {}
  const vars = parseUserCfg(text);
  const port = Number(vars[CVARS.port]);
  const interval = Number(vars[CVARS.intervalMs]);
  return {
    path: file,
    exists: text !== null,
    enabled: cvarBool(vars[CVARS.enabled]),
    hasPassphrase: !!normalizePassphrase(vars[CVARS.passphrase] || ''),
    passphrase: normalizePassphrase(vars[CVARS.passphrase] || ''),
    actions: cvarBool(vars[CVARS.actions]),
    debug: cvarBool(vars[CVARS.debug]),
    external: vars[CVARS.external] !== undefined ? cvarBool(vars[CVARS.external]) : null,
    port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : null,
    intervalMs: Number.isFinite(interval) && interval > 0 ? interval : null
  };
}

/** user.cfg summary safe to show the player (no passphrase). */
function publicUserCfg (cfg) {
  if (!cfg) return null;
  const out = Object.assign({}, cfg);
  delete out.passphrase;
  return out;
}

/**
 * The walkthrough: one entry per step with `done`, and the first undone step
 * marked `current`.
 * @param {Object} s
 * @param {boolean} s.consent
 * @param {boolean} s.serviceSeen port answers, or user.cfg turns it on
 * @param {boolean} s.hasPassphrase
 * @param {string} s.clientState TelemetryClient status state
 * @returns {Array<{ id: string, title: string, done: boolean, current: boolean }>}
 */
function setupSteps (s) {
  const streaming = s.clientState === 'streaming';
  const steps = [
    { id: 'consent', title: 'Read what telemetry does and agree', done: !!s.consent },
    { id: 'enable', title: 'Turn on Game Telemetry in Star Citizen', done: !!s.serviceSeen || streaming },
    { id: 'passphrase', title: 'Paste the Game Telemetry Passphrase', done: !!s.hasPassphrase && s.clientState !== 'unauthenticated' },
    { id: 'connect', title: 'Load into the universe', done: streaming }
  ];
  const first = steps.find((x) => !x.done);
  for (const step of steps) step.current = step === first;
  return steps;
}

module.exports = {
  SECRETS_FILE,
  DISCLOSURE_VERSION,
  CVARS,
  DEFAULT_SETTINGS,
  sanitizeTelemetrySettings,
  hasConsent,
  readPassphrase,
  writePassphrase,
  parseUserCfg,
  readUserCfgTelemetry,
  publicUserCfg,
  setupSteps
};
