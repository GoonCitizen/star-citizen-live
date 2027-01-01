'use strict';

/**
 * GoonStrings on this computer: find Star Citizen channels, tell whether the
 * pack is installed and current, and install / update / remove it.
 *
 * What it touches in a channel folder (e.g. `StarCitizen/LIVE`), and nothing
 * else — Game.log and Data.p4k are only ever read:
 *   - `data/Localization/english/global.ini` (the generated pack),
 *   - `user.cfg` (the `g_language = english` line the game needs to load it).
 * Whatever was there before is copied to the GoonCitizen store
 * (`<store>/goonstrings/backups/`) and put back by `uninstall`.
 *
 * States reported by `channelStatus`:
 *   - `not-installed` — no localization override;
 *   - `foreign`       — another pack's global.ini (e.g. StarStrings);
 *   - `current`       — ours, built from this game build, and user.cfg loads it;
 *   - `outdated`      — ours, but the game (or the GoonStrings rules) changed since;
 *   - `modified`      — ours, but edited after install;
 *   - `needs-config`  — ours and current, but user.cfg does not select english.
 */

const fs = require('fs');
const path = require('path');
const locate = require('./locate');
const p4k = require('./p4k');
const strings = require('./goonStrings');
const { buildInWorker } = require('./goonStringsBuild');

const INI_RELATIVE = path.join('data', 'Localization', 'english', 'global.ini');
const LANGUAGE_LINE = 'g_language = english';

function exists (p) {
  try { fs.accessSync(p); return true; } catch (_) { return false; }
}

function readText (p) {
  try { return fs.readFileSync(p, 'utf8'); } catch (_) { return null; }
}

function writeAtomic (file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.goonstrings-${process.pid}-${Date.now()}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

/**
 * Channel folders with a Data.p4k, across every detected install.
 * @param {Object} [opts] Passed to `locate.installBases` (`extraBases`, …); `dirs` adds folders.
 * @returns {Array<{ channel: string, dir: string }>}
 */
function findChannels (opts = {}) {
  const seen = new Set();
  const out = [];
  const add = (dir) => {
    const abs = path.resolve(dir);
    if (seen.has(abs) || !exists(path.join(abs, 'Data.p4k'))) return;
    seen.add(abs);
    out.push({ channel: path.basename(abs).toUpperCase(), dir: abs });
  };
  for (const dir of opts.dirs || []) add(dir);
  if (opts.logfile) add(path.dirname(opts.logfile));
  for (const base of locate.installBases(opts)) {
    for (const ch of locate.KNOWN_CHANNELS) add(path.join(base, ch));
  }
  return out;
}

/**
 * Game build from `build_manifest.id` (best effort).
 * @param {string} dir
 * @returns {null|{ branch: (string|null), changelist: (string|null), version: (string|null) }}
 */
function readBuild (dir) {
  const text = readText(path.join(dir, 'build_manifest.id'));
  if (!text) return null;
  try {
    const j = JSON.parse(text);
    const d = j.Data || j.data || j;
    return {
      branch: d.Branch || null,
      changelist: d.RequestedP4ChangeNum != null ? String(d.RequestedP4ChangeNum) : null,
      version: d.Version || null
    };
  } catch (_) {
    return null;
  }
}

/**
 * The `g_language` setting of a user.cfg.
 * @param {string|null} text
 * @returns {{ exists: boolean, language: (string|null), configured: boolean }}
 */
function userCfgLanguage (text) {
  if (text == null) return { exists: false, language: null, configured: false };
  let language = null;
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^\s*g_language\s*=\s*([^\s;]+)/i.exec(line);
    if (m) language = m[1];
  }
  return { exists: true, language, configured: !!language && language.toLowerCase() === 'english' };
}

/**
 * user.cfg text with `g_language = english` (replacing any other g_language line).
 * @param {string|null} text
 * @returns {{ text: string, previous: (string|null), changed: boolean }}
 */
function configureUserCfg (text) {
  const src = text == null ? '' : String(text);
  const eol = src.includes('\r\n') ? '\r\n' : '\n';
  const lines = src.length ? src.split(/\r?\n/) : [];
  let previous = null;
  let found = false;
  const out = [];
  for (const line of lines) {
    if (/^\s*g_language\s*=/i.test(line)) {
      if (previous === null) previous = line;
      if (!found) out.push(LANGUAGE_LINE);
      found = true;
      continue;
    }
    out.push(line);
  }
  if (!found) {
    while (out.length && out[out.length - 1] === '') out.pop();
    out.push(LANGUAGE_LINE, '');
  }
  const next = out.join(eol);
  return { text: next, previous, changed: next !== src };
}

function storeDirFor (storeRoot) {
  return path.join(storeRoot, 'goonstrings');
}

function manifestPath (storeRoot, dir) {
  const id = strings.sha256(path.resolve(dir)).slice(0, 16);
  return path.join(storeDirFor(storeRoot), `${id}.json`);
}

function readManifest (storeRoot, dir) {
  if (!storeRoot) return null;
  const text = readText(manifestPath(storeRoot, dir));
  try { return text ? JSON.parse(text) : null; } catch (_) { return null; }
}

const sourceCache = new Map();

/**
 * The p4k entries GoonStrings reads, cached by archive size + mtime.
 * @param {string} dir
 * @returns {Promise<null|{ text: (object|null), database: (object|null) }>}
 */
async function sourceEntries (dir) {
  const file = path.join(dir, 'Data.p4k');
  let st;
  try { st = fs.statSync(file); } catch (_) { return null; }
  const key = `${file}|${st.size}|${st.mtimeMs}`;
  if (sourceCache.has(key)) return sourceCache.get(key);
  const [text, database] = await p4k.findEntries(file, [p4k.GLOBAL_INI_ENTRY, p4k.DATABASE_ENTRY]);
  sourceCache.set(key, { text, database });
  return sourceCache.get(key);
}

/**
 * Where GoonStrings stands in one channel folder.
 * @param {string} dir Channel folder (contains Data.p4k).
 * @param {Object} [opts]
 * @param {string} [opts.storeRoot] GoonCitizen store root (for the install manifest).
 * @returns {Promise<Object>}
 */
async function channelStatus (dir, opts = {}) {
  const iniPath = path.join(dir, INI_RELATIVE);
  const cfgPath = path.join(dir, 'user.cfg');
  const out = {
    channel: path.basename(dir).toUpperCase(),
    dir,
    build: readBuild(dir),
    source: null,
    sourceError: null,
    installed: { path: iniPath, exists: false, ours: false, marker: null, modified: false, stats: null, contractsError: null },
    userCfg: Object.assign({ path: cfgPath }, userCfgLanguage(readText(cfgPath))),
    rulesVersion: strings.RULES_VERSION,
    state: 'not-installed',
    upToDate: false
  };
  try {
    const { text, database } = (await sourceEntries(dir)) || {};
    if (text) out.source = { crc: text.crc, size: text.usize, marker: strings.entryMark(text), database: database ? strings.entryMark(database) : null };
    else out.sourceError = 'global.ini not found in Data.p4k';
  } catch (e) {
    out.sourceError = e.message;
  }
  let ini = null;
  try { ini = fs.readFileSync(iniPath); } catch (_) { /* none */ }
  if (!ini) return out;
  out.installed.exists = true;
  const marker = strings.readMarker(ini);
  if (!marker) { out.state = 'foreign'; return out; }
  out.installed.ours = true;
  out.installed.marker = marker;
  const manifest = readManifest(opts.storeRoot, dir);
  if (manifest) {
    out.installed.stats = manifest.stats || null;
    out.installed.contractsError = manifest.contractsError || null;
  }
  if (manifest && manifest.sha256 && manifest.sha256 !== strings.sha256(ini)) out.installed.modified = true;
  const stale = (marker.rules || 0) < strings.RULES_VERSION ||
    (out.source && marker.src !== out.source.marker) ||
    // Contracts can change in a patch that leaves the text alone. A pack built
    // without contract labels does not name the database and does not need it.
    (out.source && marker.data && marker.data !== out.source.database);
  if (stale) out.state = 'outdated';
  else if (out.installed.modified) out.state = 'modified';
  else if (!out.userCfg.configured) out.state = 'needs-config';
  else { out.state = 'current'; out.upToDate = true; }
  return out;
}

/**
 * Status for every channel found.
 * @param {Object} [opts] `findChannels` options plus `storeRoot`.
 * @returns {Promise<{ type: string, rulesVersion: number, channels: Array<object> }>}
 */
async function status (opts = {}) {
  const channels = [];
  for (const { dir } of findChannels(opts)) channels.push(await channelStatus(dir, opts));
  return { type: 'GoonStringsStatus', rulesVersion: strings.RULES_VERSION, channels };
}

/**
 * Generate the pack for a channel without installing it.
 * @param {string} dir
 * @param {Object} [opts]
 * @param {string} [opts.source] A base global.ini to use instead of Data.p4k's.
 * @param {Object} [opts.rules]
 * @param {string} [opts.appVersion]
 * @returns {Promise<{ text: string, stats: object, source: object, contractsError: (string|null) }>}
 */
async function build (dir, opts = {}) {
  return buildInWorker(dir, opts);
}

function assertChannelDir (dir) {
  if (!dir || !exists(path.join(dir, 'Data.p4k'))) {
    throw new Error(`Not a Star Citizen channel folder (no Data.p4k): ${dir}`);
  }
}

/**
 * Install or update GoonStrings in one channel folder.
 * @param {string} dir
 * @param {Object} opts
 * @param {string} opts.storeRoot GoonCitizen store root (backups + manifest).
 * @param {string} [opts.source] Base global.ini instead of Data.p4k.
 * @param {Object} [opts.rules]
 * @param {string} [opts.appVersion]
 * @param {boolean} [opts.configure=true] Also set `g_language = english` in user.cfg.
 * @returns {Promise<Object>} Install result plus the new status.
 */
async function install (dir, opts = {}) {
  assertChannelDir(dir);
  if (!opts.storeRoot) throw new Error('storeRoot required');
  const store = storeDirFor(opts.storeRoot);
  const backups = path.join(store, 'backups');
  fs.mkdirSync(backups, { recursive: true });
  const id = path.basename(manifestPath(opts.storeRoot, dir), '.json');
  const prior = readManifest(opts.storeRoot, dir) || {};
  const manifest = Object.assign({ dir: path.resolve(dir), channel: path.basename(dir).toUpperCase() }, prior);

  const built = await build(dir, opts);
  const iniPath = path.join(dir, INI_RELATIVE);
  const existing = exists(iniPath) ? fs.readFileSync(iniPath) : null;
  // Keep the first non-GoonStrings file we replaced (another pack, or a translation).
  if (existing && !strings.readMarker(existing) && !manifest.iniBackup) {
    const backup = path.join(backups, `${id}-global.ini`);
    fs.writeFileSync(backup, existing);
    manifest.iniBackup = backup;
  }
  if (!existing && manifest.iniBackup === undefined) manifest.iniBackup = null;
  writeAtomic(iniPath, built.text);

  let cfg = null;
  if (opts.configure !== false) {
    const cfgPath = path.join(dir, 'user.cfg');
    const before = readText(cfgPath);
    const next = configureUserCfg(before);
    if (next.changed) {
      if (manifest.userCfgBefore === undefined) {
        manifest.userCfgBefore = before === null ? null : path.join(backups, `${id}-user.cfg`);
        if (before !== null) fs.writeFileSync(manifest.userCfgBefore, before);
      }
      writeAtomic(cfgPath, next.text);
    }
    cfg = { changed: next.changed, previous: next.previous };
  }

  manifest.installedAt = new Date().toISOString();
  manifest.rulesVersion = strings.RULES_VERSION;
  manifest.source = built.source;
  manifest.build = readBuild(dir);
  manifest.sha256 = strings.sha256(Buffer.from(built.text, 'utf8'));
  manifest.stats = built.stats;
  manifest.contractsError = built.contractsError;
  writeAtomic(manifestPath(opts.storeRoot, dir), JSON.stringify(manifest, null, 2));

  return {
    type: 'GoonStringsInstall',
    dir,
    stats: built.stats,
    contractsError: built.contractsError,
    replaced: existing ? (strings.readMarker(existing) ? 'goonstrings' : 'other') : null,
    userCfg: cfg,
    status: await channelStatus(dir, opts)
  };
}

/**
 * Remove GoonStrings from one channel folder, putting back what it replaced.
 * @param {string} dir
 * @param {Object} opts
 * @param {string} opts.storeRoot
 * @returns {Promise<Object>}
 */
async function uninstall (dir, opts = {}) {
  assertChannelDir(dir);
  if (!opts.storeRoot) throw new Error('storeRoot required');
  const manifest = readManifest(opts.storeRoot, dir) || {};
  const iniPath = path.join(dir, INI_RELATIVE);
  const current = exists(iniPath) ? fs.readFileSync(iniPath) : null;
  const result = { type: 'GoonStringsUninstall', dir, removed: false, restored: false, userCfg: null };
  if (current && strings.readMarker(current)) {
    if (manifest.iniBackup && exists(manifest.iniBackup)) {
      writeAtomic(iniPath, fs.readFileSync(manifest.iniBackup));
      result.restored = true;
    } else {
      fs.unlinkSync(iniPath);
    }
    result.removed = true;
  } else if (current) {
    throw new Error('The installed global.ini is not GoonStrings; leaving it alone');
  }
  if (manifest.userCfgBefore !== undefined) {
    const cfgPath = path.join(dir, 'user.cfg');
    if (manifest.userCfgBefore === null) {
      // We created the file: drop our line, and the file if that was all.
      const text = readText(cfgPath);
      if (text !== null) {
        const rest = text.split(/\r?\n/).filter((l) => l.trim() !== LANGUAGE_LINE);
        if (rest.join('').trim()) writeAtomic(cfgPath, rest.join(text.includes('\r\n') ? '\r\n' : '\n'));
        else fs.unlinkSync(cfgPath);
      }
      result.userCfg = 'removed-line';
    } else if (exists(manifest.userCfgBefore)) {
      const before = fs.readFileSync(manifest.userCfgBefore, 'utf8');
      const prevLine = before.split(/\r?\n/).find((l) => /^\s*g_language\s*=/i.test(l)) || null;
      // Put back only the g_language line, keeping later edits to the rest.
      const text = readText(cfgPath) || '';
      const lines = text.split(/\r?\n/);
      const idx = lines.findIndex((l) => l.trim() === LANGUAGE_LINE);
      if (idx >= 0) {
        if (prevLine) lines[idx] = prevLine;
        else lines.splice(idx, 1);
        writeAtomic(cfgPath, lines.join(text.includes('\r\n') ? '\r\n' : '\n'));
      }
      result.userCfg = prevLine ? 'restored-line' : 'removed-line';
    }
  }
  try { fs.unlinkSync(manifestPath(opts.storeRoot, dir)); } catch (_) { /* none */ }
  result.status = await channelStatus(dir, opts);
  return result;
}

module.exports = {
  INI_RELATIVE,
  LANGUAGE_LINE,
  findChannels,
  readBuild,
  userCfgLanguage,
  configureUserCfg,
  channelStatus,
  status,
  build,
  install,
  uninstall,
  manifestPath
};
