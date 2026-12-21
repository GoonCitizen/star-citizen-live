'use strict';

/**
 * Node operator setup — the GoonCitizen counterpart of Hub's first-time setup
 * (`@fabric/hub` Onboarding + `hub setup`, which Sensemaker also inherits).
 *
 * Same shape as Hub's:
 *   - one "configured" marker (Hub: `IS_CONFIGURED` in STATE; here the
 *     `nodeSetup` record in the register Store's `settings` collection),
 *   - a fixed list of steps (Welcome → System → Node → … → Review),
 *   - system checks as `{ id, label, required, ok, detail }` rows
 *     (`GET /services/setup/checks`, see `functions/nodeSetupChecks.js`),
 *   - one apply that writes every answer at once, refused once configured
 *     unless the operator asks to run it again.
 *
 * Answers are flat and use the setting names in `functions/settingsStore.js`
 * wherever one exists, so a plan is just "these settings change". Values are
 * canonicalized through `settingsStore.putSetting` itself (on an in-memory
 * store), so setup can never write something the Settings page wouldn't.
 *
 * Pure: no I/O. LiveRelay and `scripts/setup.js` do the writing.
 */

const settingsStore = require('./settingsStore');

const SETUP_VERSION = 1;
const SETUP_KEY = 'nodeSetup';

const DEFAULT_SEEDS = Object.freeze([
  'hub.fabric.pub:7777',
  'hub.goon.vc:7777',
  'relay.goon.vc:7777'
]);
/** Default rendezvous nodes, in order (same as FabricNetwork.DEFAULT_RENDEZVOUS). */
const DEFAULT_RENDEZVOUS = Object.freeze(['relay.goon.vc:7777', 'hub.goon.vc:7777', 'hub.fabric.pub:7777']);

const CHANNELS = Object.freeze(['LIVE', 'PTU', 'EPTU', 'HOTFIX', 'TECH-PREVIEW']);
const VISIBILITY = Object.freeze(['private', 'peers', 'groups', 'public']);

/** Steps, in Hub's order: Welcome, System, Node, then this app's own, then Review. */
const STEPS = Object.freeze([
  { id: 'welcome', title: 'Welcome', summary: 'What setup does and what you can change later.' },
  { id: 'system', title: 'System', summary: 'This computer, the Fabric network, and the game.' },
  { id: 'node', title: 'Node', summary: 'How you use GoonCitizen, and your name on the network.' },
  { id: 'game', title: 'Game', summary: 'Which Star Citizen log to read.', desktop: true },
  { id: 'network', title: 'Network', summary: 'Peers, ports, and whether others can dial you.' },
  { id: 'sharing', title: 'Sharing', summary: 'What leaves this computer, and who sees it.' },
  { id: 'integrations', title: 'Integrations', summary: 'Discord bot, snapshots, start at login, game telemetry.' },
  { id: 'review', title: 'Review', summary: 'Every change, before anything is saved.' }
]);

/**
 * Presets fill the later steps; every answer can still be changed.
 * Nothing is shared by default in any preset but `relay`, which shares no
 * personal data either: it only makes the node dialable.
 */
const PRESETS = Object.freeze({
  player: {
    label: 'Player',
    description: 'Track your own play. Chat and groups work; nothing about your play is shared unless you turn it on.',
    answers: {}
  },
  org: {
    label: 'Org operator',
    description: 'Run your org\'s Discord bot and share your Discord catalog with your groups.',
    answers: { discordBotEnable: true, shareDiscordCatalog: true, notifyMissionBroadcasts: true }
  },
  relay: {
    label: 'Public node',
    description: 'Announce this node on the mesh. Others reach it through the rendezvous hubs, or dial it directly if you add a public host.',
    answers: { broadcastPeering: true, notifyDesktop: false }
  },
  private: {
    label: 'Offline',
    description: 'Read your Game.log only. No Fabric network, Discord, or sharing until you turn Offline Mode off.',
    answers: { offlineMode: true, notifyDesktop: false }
  }
});

/** Answer fields: [name, kind, label, step]. Kinds drive sanitizing and the CLI. */
const FIELDS = Object.freeze([
  ['preset', 'preset', 'Use', 'node'],
  ['nickname', 'text', 'Name on the network', 'node'],
  ['scHandle', 'text', 'Star Citizen handle', 'node'],
  ['logfile', 'path', 'Game.log', 'game'],
  ['channel', 'channel', 'Game channel', 'game'],
  ['offlineMode', 'bool', 'Offline Mode', 'network'],
  ['keepDefaultSeeds', 'bool', 'Connect to the public hubs', 'network'],
  ['fabricPort', 'port', 'Fabric port', 'network'],
  ['fabricAdvertiseHost', 'host', 'Public host others dial', 'network'],
  ['broadcastPeering', 'bool', 'Announce this node on the mesh', 'network'],
  ['httpSharedMode', 'bool', 'Dashboard on your local network', 'network'],
  ['shareLogsGlobal', 'bool', 'Share parsed game events with every peer', 'sharing'],
  ['sharePresence', 'bool', 'Share presence', 'sharing'],
  ['presenceVisibility', 'visibility', 'Who sees your presence', 'sharing'],
  ['sharePlaytimes', 'bool', 'Publish when you fly to your groups', 'sharing'],
  ['shareDiscordCatalog', 'bool', 'Share your Discord catalog with your groups', 'sharing'],
  ['groupChatSeal', 'bool', 'Seal group chat', 'sharing'],
  ['notifyDesktop', 'bool', 'Desktop notifications', 'sharing'],
  ['notifyMissionBroadcasts', 'bool', 'Notify on mission broadcasts', 'sharing'],
  ['discordBotEnable', 'bool', 'Discord bot', 'integrations'],
  ['discordAppId', 'snowflake', 'Discord application id', 'integrations'],
  ['discordChannel', 'snowflake', 'Discord announce channel', 'integrations'],
  ['discordToken', 'secret', 'Discord bot token', 'integrations'],
  ['snapshotsEnabled', 'bool', 'Screen snapshots', 'integrations'],
  ['snapshotIntervalSeconds', 'seconds', 'Snapshot interval (seconds)', 'integrations'],
  ['openAtLogin', 'bool', 'Start at login', 'integrations'],
  ['identityAutoLockMinutes', 'minutes', 'Lock the identity after (minutes, 0 = never)', 'integrations'],
  ['telemetry', 'telemetry', 'Game telemetry', 'integrations']
]);

const FIELD_BY_NAME = Object.freeze(Object.fromEntries(FIELDS.map((f) => [f[0], f])));

/** Answers that only make sense next to a local Game.log and desktop shell. */
const DESKTOP_ONLY = new Set(['logfile', 'channel', 'snapshotsEnabled', 'snapshotIntervalSeconds', 'openAtLogin', 'telemetry']);

/** Answers that are not settings (handled specially when the plan is built). */
const VIRTUAL = new Set(['preset', 'scHandle', 'keepDefaultSeeds', 'discordToken', 'telemetry']);

/**
 * What LiveRelay does when a setting was never saved. A plan skips writing a
 * value that equals its default, so the Review step lists real choices only.
 */
const RUNTIME_DEFAULTS = Object.freeze({
  nickname: null,
  logfile: null,
  channel: null,
  offlineMode: false,
  fabricPort: 7777,
  fabricAdvertiseHost: null,
  broadcastPeering: false,
  httpSharedMode: false,
  shareLogsGlobal: false,
  sharePresence: false,
  presenceVisibility: 'private',
  sharePlaytimes: false,
  shareDiscordCatalog: false,
  groupChatSeal: false,
  notifyDesktop: true,
  notifyMissionBroadcasts: true,
  discordBotEnable: false,
  discordAppId: null,
  discordChannel: null,
  snapshotsEnabled: false,
  snapshotIntervalSeconds: 10,
  identityAutoLockMinutes: 30,
  profile: null
});

/** Settings whose change needs a restart (mirrors the PUT /settings handler). */
const RESTART_KEYS = new Set(['logfile', 'channel']);

function fieldsFor (mode) {
  const desktop = !mode || mode === 'relay' || mode === 'desktop';
  return FIELDS.filter((f) => desktop || !DESKTOP_ONLY.has(f[0]));
}

function stepsFor (mode) {
  const desktop = !mode || mode === 'relay' || mode === 'desktop';
  return STEPS.filter((s) => desktop || !s.desktop);
}

function bool (v, fallback) {
  if (v === true || v === false) return v;
  if (v === undefined || v === null || v === '') return fallback;
  const s = String(v).trim().toLowerCase();
  if (['1', 'true', 'yes', 'y', 'on'].includes(s)) return true;
  if (['0', 'false', 'no', 'n', 'off'].includes(s)) return false;
  return fallback;
}

/**
 * In-memory stand-in for the register Store, enough for `putSetting`.
 * @param {Object} [initial] settings object (`loadSettings` shape)
 */
function memoryStore (initial = {}) {
  const rows = new Map();
  for (const [k, v] of Object.entries(initial || {})) rows.set(k, { id: k, value: v });
  return {
    get: (collection, key) => (collection === 'settings' ? rows.get(key) || null : null),
    put: (collection, key, value) => { if (collection === 'settings') rows.set(key, value); }
  };
}

/** Canonical value of one setting, exactly as `putSetting` would store it. */
function canonical (key, value) {
  const store = memoryStore();
  const out = settingsStore.putSetting(store, key, value);
  return Object.prototype.hasOwnProperty.call(out, key) ? out[key] : null;
}

/** Strict: an unsaved roster (null → the public hubs) differs from a saved empty one. */
function samePeers (a, b) {
  return JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);
}

function same (a, b) {
  if (a === b) return true;
  if ((a === null || a === undefined) && (b === null || b === undefined)) return true;
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Setup status from the saved settings.
 * @param {Object} settings `settingsStore.loadSettings` output
 * @returns {{ configured: boolean, needsSetup: boolean, version: number|null, current: number, outdated: boolean, configuredAt: string|null, skippedAt: string|null, preset: string|null, prompt: boolean }}
 */
function setupStatus (settings = {}) {
  const rec = settings && settings[SETUP_KEY] && typeof settings[SETUP_KEY] === 'object' ? settings[SETUP_KEY] : {};
  const version = Number.isInteger(rec.version) ? rec.version : null;
  const configured = !!(rec.configuredAt && version);
  const skippedAt = rec.skippedAt || null;
  return {
    configured,
    needsSetup: !configured,
    version,
    current: SETUP_VERSION,
    outdated: configured && version < SETUP_VERSION,
    configuredAt: rec.configuredAt || null,
    skippedAt,
    preset: rec.preset || null,
    prompt: !configured && !skippedAt
  };
}

/**
 * Normalize the stored `nodeSetup` record (settingsStore sanitizer).
 * @param {*} value
 * @returns {Object|null}
 */
function sanitizeSetupRecord (value) {
  if (!value || typeof value !== 'object') return null;
  const iso = (v) => {
    if (!v) return null;
    const t = Date.parse(v);
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
  };
  const version = Number.isInteger(value.version) && value.version > 0 && value.version < 1000 ? value.version : null;
  const configuredAt = version ? iso(value.configuredAt) : null;
  const preset = Object.prototype.hasOwnProperty.call(PRESETS, value.preset) ? value.preset : null;
  const out = {
    version: configuredAt ? version : null,
    configuredAt,
    skippedAt: iso(value.skippedAt),
    preset
  };
  return out.configuredAt || out.skippedAt ? out : null;
}

/**
 * Answers to start from: the saved settings, then the preset, then defaults.
 * Running setup again therefore keeps what the operator already chose.
 * @param {Object} [opts]
 * @param {Object} [opts.settings] current saved settings
 * @param {string} [opts.preset] preset name
 * @param {string} [opts.mode] LiveRelay mode (`relay` desktop, `android`)
 * @param {Object} [opts.runtime] `{ fabricPort, openAtLogin }` from the running app
 * @returns {Object}
 */
function defaultAnswers (opts = {}) {
  const s = opts.settings || {};
  const status = setupStatus(s);
  const preset = Object.prototype.hasOwnProperty.call(PRESETS, opts.preset)
    ? opts.preset
    : (status.preset || 'player');
  const runtime = opts.runtime || {};
  const peers = Array.isArray(s.peers) ? s.peers : null;
  const savedAddresses = peers ? peers.map((p) => p && p.address).filter(Boolean) : null;
  const base = {
    preset,
    nickname: s.nickname || '',
    scHandle: (s.profile && s.profile.scHandle) || '',
    logfile: s.logfile || '',
    channel: s.channel || '',
    offlineMode: s.offlineMode === true,
    keepDefaultSeeds: savedAddresses ? DEFAULT_SEEDS.some((a) => savedAddresses.includes(a)) : true,
    fabricPort: Number(s.fabricPort) || Number(runtime.fabricPort) || 7777,
    fabricAdvertiseHost: s.fabricAdvertiseHost || '',
    broadcastPeering: s.broadcastPeering === true,
    httpSharedMode: s.httpSharedMode === true,
    shareLogsGlobal: s.shareLogsGlobal === true,
    sharePresence: s.sharePresence === true,
    presenceVisibility: s.presenceVisibility || 'private',
    sharePlaytimes: s.sharePlaytimes === true,
    shareDiscordCatalog: s.shareDiscordCatalog === true,
    groupChatSeal: s.groupChatSeal === true,
    notifyDesktop: s.notifyDesktop !== false,
    notifyMissionBroadcasts: s.notifyMissionBroadcasts !== false,
    discordBotEnable: s.discordBotEnable === true,
    discordAppId: s.discordAppId || '',
    discordChannel: s.discordChannel || '',
    discordToken: '',
    snapshotsEnabled: s.snapshotsEnabled === true,
    snapshotIntervalSeconds: Number(s.snapshotIntervalSeconds) || 10,
    // Installed builds start at login unless told not to; null = leave it as it is.
    openAtLogin: typeof s.openAtLogin === 'boolean'
      ? s.openAtLogin
      : (typeof runtime.openAtLogin === 'boolean' ? runtime.openAtLogin : null),
    identityAutoLockMinutes: Number.isFinite(Number(s.identityAutoLockMinutes)) && s.identityAutoLockMinutes !== undefined
      ? Number(s.identityAutoLockMinutes)
      : 30,
    telemetry: (s.telemetry && s.telemetry.acceptedAt) ? 'keep' : 'later'
  };
  // A preset only fills what the operator hasn't saved yet.
  const fromPreset = PRESETS[preset].answers;
  for (const [k, v] of Object.entries(fromPreset)) {
    if (s[k] === undefined) base[k] = v;
  }
  const allowed = new Set(fieldsFor(opts.mode).map((f) => f[0]));
  return Object.fromEntries(Object.entries(base).filter(([k]) => allowed.has(k)));
}

/**
 * Apply a preset on top of answers (UI: picking a card on the Node step).
 * @param {Object} answers
 * @param {string} preset
 * @returns {Object}
 */
function applyPreset (answers, preset) {
  if (!Object.prototype.hasOwnProperty.call(PRESETS, preset)) return Object.assign({}, answers);
  const out = Object.assign({}, answers, { preset });
  // Undo what other presets set, then apply this one.
  for (const p of Object.values(PRESETS)) {
    for (const k of Object.keys(p.answers)) {
      if (k in out && Object.prototype.hasOwnProperty.call(RUNTIME_DEFAULTS, k)) out[k] = RUNTIME_DEFAULTS[k];
    }
  }
  for (const [k, v] of Object.entries(PRESETS[preset].answers)) {
    if (k in out) out[k] = v;
  }
  return out;
}

/**
 * Validate and normalize raw answers (HTTP body, CLI flags, prompts).
 * Unknown keys are dropped. Missing keys come from `defaults`.
 * @param {Object} raw
 * @param {Object} [opts]
 * @param {Object} [opts.defaults] `defaultAnswers()` output
 * @param {string} [opts.mode]
 * @returns {{ answers: Object, errors: Array<{ field: string, error: string }> }}
 */
/**
 * Rendezvous nodes this node would announce through with these answers: the
 * default hubs while they stay on the roster, plus saved peers marked as a
 * rendezvous (Peers tab). Mirrors `LiveRelay#_rendezvousAddresses`.
 * @param {Object} answers
 * @param {Object} [settings] saved settings (`peers`)
 * @returns {Array<string>}
 */
function rendezvousFor (answers, settings) {
  if (!answers || answers.offlineMode) return [];
  const keep = answers.keepDefaultSeeds !== false;
  const saved = settings && Array.isArray(settings.peers) ? settings.peers : null;
  const out = [];
  if (!saved) {
    if (keep) out.push(...DEFAULT_RENDEZVOUS);
    return out;
  }
  for (const p of saved) {
    if (!p || p.enabled === false || !p.address) continue;
    const isDefault = DEFAULT_RENDEZVOUS.includes(p.address);
    if (isDefault && !keep) continue;
    const marked = p.rendezvous !== undefined ? p.rendezvous === true : isDefault;
    if (marked && !out.includes(p.address)) out.push(p.address);
  }
  // Keeping the public hubs adds back any that are missing from the roster.
  if (keep) {
    for (const a of DEFAULT_RENDEZVOUS) {
      const p = saved.find((x) => x && x.address === a);
      if (!p && !out.includes(a)) out.push(a);
    }
  }
  return out;
}

function sanitizeAnswers (raw = {}, opts = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  let defaults = opts.defaults || defaultAnswers({ mode: opts.mode });
  // A different preset fills whatever the answers leave out.
  if (Object.prototype.hasOwnProperty.call(PRESETS, src.preset) && src.preset !== defaults.preset) {
    defaults = applyPreset(defaults, src.preset);
  }
  const answers = {};
  const errors = [];
  const fail = (field, error) => errors.push({ field, error });
  for (const [name, kind] of fieldsFor(opts.mode)) {
    const has = Object.prototype.hasOwnProperty.call(src, name) && src[name] !== undefined;
    const fallback = defaults[name];
    const v = has ? src[name] : fallback;
    switch (kind) {
      case 'preset':
        if (!Object.prototype.hasOwnProperty.call(PRESETS, v)) { fail(name, `choose one of ${Object.keys(PRESETS).join(', ')}`); answers[name] = 'player'; } else answers[name] = v;
        break;
      case 'bool': {
        if (name === 'openAtLogin' && (v === null || v === '')) { answers[name] = null; break; }
        const b = bool(v, undefined);
        if (b === undefined) { fail(name, 'yes or no'); answers[name] = !!fallback; } else answers[name] = b;
        break;
      }
      case 'text':
        answers[name] = v == null ? '' : String(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
        if (name === 'nickname' && answers[name].length > settingsStore.NICKNAME_MAX) fail(name, `at most ${settingsStore.NICKNAME_MAX} characters`);
        if (name === 'scHandle' && answers[name] && !/^[A-Za-z0-9_-]{3,60}$/.test(answers[name])) fail(name, 'letters, numbers, - and _ only');
        break;
      case 'path':
        answers[name] = v == null ? '' : String(v).trim();
        if (answers[name] && !/\.log$/i.test(answers[name])) fail(name, 'must be a .log file (leave empty to find it automatically)');
        break;
      case 'channel': {
        const c = v == null ? '' : String(v).trim().toUpperCase();
        if (c && !CHANNELS.includes(c)) fail(name, `one of ${CHANNELS.join(', ')} (or empty)`);
        answers[name] = c;
        break;
      }
      case 'port': {
        const n = Number(v);
        if (!Number.isInteger(n) || n < 1024 || n > 65535) { fail(name, 'a port from 1024 to 65535'); answers[name] = Number(fallback) || 7777; } else answers[name] = n;
        break;
      }
      case 'host': {
        const raw = v == null ? '' : String(v).trim();
        const host = raw ? canonical('fabricAdvertiseHost', raw) : null;
        if (raw && !host) fail(name, 'a public hostname or IP address (not localhost)');
        answers[name] = host || '';
        break;
      }
      case 'visibility':
        if (!VISIBILITY.includes(v)) { fail(name, `one of ${VISIBILITY.join(', ')}`); answers[name] = 'private'; } else answers[name] = v;
        break;
      case 'snowflake': {
        const s = v == null ? '' : String(v).trim();
        if (s && !/^\d{15,22}$/.test(s)) fail(name, 'a Discord id (15–22 digits)');
        answers[name] = s;
        break;
      }
      case 'secret': {
        const s = v == null ? '' : String(v).trim();
        if (s && (s.length < 20 || s.length > 200 || /\s/.test(s))) fail(name, 'does not look like a bot token');
        answers[name] = s;
        break;
      }
      case 'seconds': {
        const n = Number(v);
        if (!Number.isFinite(n) || n < 2 || n > 3600) { fail(name, 'from 2 to 3600 seconds'); answers[name] = 10; } else answers[name] = Math.round(n);
        break;
      }
      case 'minutes': {
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0 || n > 1440) { fail(name, 'from 0 to 1440 minutes'); answers[name] = 30; } else answers[name] = Math.round(n);
        break;
      }
      case 'telemetry':
        if (!['later', 'now', 'skip', 'keep'].includes(v)) { fail(name, 'later, now, or skip'); answers[name] = 'later'; } else answers[name] = v;
        break;
      default:
        answers[name] = v;
    }
  }
  if (answers.broadcastPeering && !answers.offlineMode && !answers.fabricAdvertiseHost &&
      !rendezvousFor(answers, opts.settings).length) {
    fail('broadcastPeering', 'announcing needs a rendezvous node (keep the public hubs, or mark a peer as a rendezvous on the Peers tab) or a public host others can dial');
  }
  if (answers.discordBotEnable && !answers.discordAppId) {
    fail('discordAppId', 'the Discord bot needs its application id');
  }
  if (answers.sharePresence === false && 'presenceVisibility' in answers) answers.presenceVisibility = 'private';
  return { answers, errors };
}

/**
 * Settings to write for these answers, compared with what is saved now.
 * @param {Object} answers sanitized answers
 * @param {Object} [opts]
 * @param {Object} [opts.settings] current saved settings
 * @param {Object} [opts.secrets] `{ discordToken: boolean }` — a token is already saved
 * @param {string} [opts.mode]
 * @param {Object} [opts.runtime] `{ openAtLogin }` — what this computer does now
 * @param {Date|string} [opts.now]
 * @returns {{ settings: Array<{ key: string, label: string, before: *, value: * }>, secrets: Object, followUps: string[], requiresRestart: boolean, record: Object }}
 */
function buildSetupPlan (answers, opts = {}) {
  const current = opts.settings || {};
  const changes = [];
  const label = (k) => (FIELD_BY_NAME[k] ? FIELD_BY_NAME[k][2] : k);
  const want = (key, value, lbl) => {
    const next = canonical(key, value);
    const unsaved = current[key] === undefined || current[key] === null;
    if (unsaved && Object.prototype.hasOwnProperty.call(RUNTIME_DEFAULTS, key) && same(RUNTIME_DEFAULTS[key], next)) return;
    const before = current[key] === undefined ? null : current[key];
    if (!same(before, next)) changes.push({ key, label: lbl || label(key), before, value: next });
  };
  const runtime = opts.runtime || {};
  for (const [name] of fieldsFor(opts.mode)) {
    if (VIRTUAL.has(name) || !(name in answers)) continue;
    const v = answers[name];
    if (name === 'openAtLogin') {
      // Don't pin the platform default: only a real choice is saved.
      if (v === null) continue;
      if (typeof current.openAtLogin !== 'boolean' && v === runtime.openAtLogin) continue;
    }
    want(name, v === '' ? null : v);
  }
  if ('scHandle' in answers) {
    const prev = current.profile || {};
    want('profile', Object.assign({}, prev, { scHandle: answers.scHandle || '' }), 'Star Citizen handle');
  }
  if ('keepDefaultSeeds' in answers) {
    const saved = Array.isArray(current.peers) ? current.peers : null;
    const list = saved ? saved.slice() : [];
    let next = null;
    if (answers.keepDefaultSeeds) {
      // Only add back seeds to a roster that exists; an unsaved roster gets them at start.
      if (saved) {
        for (const address of DEFAULT_SEEDS) {
          if (!list.some((p) => p && p.address === address)) {
            list.push({ id: address, address, label: address.split(':')[0], enabled: true });
          }
        }
        next = list;
      }
    } else {
      next = list.filter((p) => p && !DEFAULT_SEEDS.includes(p.address));
    }
    // Removing the seeds must stick: mark them as offered first, so neither
    // start-up nor the peer refresh that follows the roster write adds them back.
    if (!answers.keepDefaultSeeds) {
      const offered = Array.isArray(current.seedsOffered) ? current.seedsOffered : [];
      const union = Array.from(new Set(offered.concat(DEFAULT_SEEDS)));
      if (!same(offered, union)) changes.push({ key: 'seedsOffered', label: 'Public hubs offered', before: current.seedsOffered || null, value: union });
    }
    if (next && !samePeers(saved, next)) {
      changes.push({ key: 'peers', label: 'Peers', before: saved, value: next });
    }
  }
  const secrets = {};
  if (answers.discordToken) secrets.discord = { token: answers.discordToken };
  const followUps = [];
  if (answers.telemetry === 'now') followUps.push('telemetry');
  if (answers.discordBotEnable && !answers.discordToken && !(opts.secrets && opts.secrets.discordToken)) followUps.push('discord-token');
  const now = opts.now ? new Date(opts.now) : new Date();
  const record = { version: SETUP_VERSION, configuredAt: now.toISOString(), skippedAt: null, preset: answers.preset || 'player' };
  return {
    settings: changes,
    secrets,
    followUps,
    requiresRestart: changes.some((c) => RESTART_KEYS.has(c.key)),
    record
  };
}

function show (v) {
  if (v === null || v === undefined || v === '') return '—';
  if (v === true) return 'on';
  if (v === false) return 'off';
  if (Array.isArray(v)) return v.length ? v.map((x) => (x && x.address) || x).join(', ') : 'none';
  if (typeof v === 'object') return Object.entries(v).filter(([, x]) => x).map(([k, x]) => `${k}: ${x}`).join(', ') || '—';
  return String(v);
}

/**
 * Plain lines describing a plan (CLI output and the Review step).
 * Secrets are named, never shown.
 * @param {Object} plan
 * @returns {string[]}
 */
function describePlan (plan) {
  const lines = [];
  if (!plan.settings.length) lines.push('No settings change.');
  for (const c of plan.settings) {
    const pick = c.key === 'profile' ? (x) => (x && x.scHandle) || null : (x) => x;
    lines.push(`${c.label}: ${show(pick(c.before))} → ${show(pick(c.value))}`);
  }
  if (plan.secrets.discord) lines.push('Discord bot token: saved to discord.secrets.json (not shown)');
  if (plan.followUps.includes('discord-token')) lines.push('Discord bot token: still needed (Settings → Discord, or DISCORD_BOT_TOKEN)');
  if (plan.followUps.includes('telemetry')) lines.push('Game telemetry: its own walkthrough opens next (you agree there, not here)');
  if (plan.requiresRestart) lines.push('Restart GoonCitizen for the Game.log change to take effect.');
  return lines;
}

module.exports = {
  DEFAULT_RENDEZVOUS,
  rendezvousFor,
  SETUP_VERSION,
  SETUP_KEY,
  DEFAULT_SEEDS,
  CHANNELS,
  VISIBILITY,
  STEPS,
  PRESETS,
  FIELDS,
  RUNTIME_DEFAULTS,
  DESKTOP_ONLY,
  fieldsFor,
  stepsFor,
  memoryStore,
  canonical,
  setupStatus,
  sanitizeSetupRecord,
  defaultAnswers,
  applyPreset,
  sanitizeAnswers,
  buildSetupPlan,
  describePlan
};
