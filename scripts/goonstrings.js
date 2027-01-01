#!/usr/bin/env node
'use strict';

/**
 * GoonStrings CLI — readability pack for Star Citizen's global.ini.
 *
 *   npm run goonstrings                       # status of every channel found
 *   npm run goonstrings -- install [--channel LIVE] [--dir <channel folder>]
 *   npm run goonstrings -- uninstall [--channel LIVE]
 *   npm run goonstrings -- build --out global.ini [--source base.ini]
 *
 * Flags: --dir (channel folder, repeatable), --channel (pick one of those found),
 * --source (base global.ini instead of Data.p4k's), --no-configure (leave user.cfg),
 * --rules reputation,blueprints,… (only these; an unknown name lists them all), --store
 * (GoonCitizen store root; default SC_SETTINGS_DIR or stores/gooncitizen), --json.
 */

const fs = require('fs');
const path = require('path');
const install = require('../functions/goonStringsInstall');
const { DEFAULT_RULES } = require('../functions/goonStrings');
const pkg = require('../package.json');

function parseArgs (argv) {
  const args = { _: [], dirs: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--dir') args.dirs.push(next());
    else if (a === '--channel') args.channel = String(next()).toUpperCase();
    else if (a === '--source') args.source = next();
    else if (a === '--out') args.out = next();
    else if (a === '--store') args.store = next();
    else if (a === '--rules') args.rules = next();
    else if (a === '--no-configure') args.configure = false;
    else if (a === '--json') args.json = true;
    else if (a === '-h' || a === '--help') args.help = true;
    else args._.push(a);
  }
  return args;
}

function rulesFrom (list) {
  if (!list) return undefined;
  const on = new Set(String(list).split(',').map((s) => s.trim()).filter(Boolean));
  const unknown = [...on].filter((k) => !(k in DEFAULT_RULES));
  if (unknown.length) throw new Error(`Unknown rule: ${unknown.join(', ')} (choose from ${Object.keys(DEFAULT_RULES).join(', ')})`);
  const out = {};
  for (const k of Object.keys(DEFAULT_RULES)) out[k] = on.has(k);
  return out;
}

/** What a build labelled, for people. */
function summarize (s, contractsError) {
  const lines = [`  ${s.components} components, ${s.missiles} missiles, ${s.illegal} illegal goods, ${s.signatures} ore signatures`];
  if (contractsError) lines.push(`  Contracts not labelled: ${contractsError}`);
  else lines.push(`  ${s.titles} contract titles; descriptions: ${s.reputation} reputation, ${s.blueprints} blueprints, ${s.ships} ships, ${s.cooldowns} cooldowns, ${s.scenario} scenario points`);
  return lines.join('\n');
}

function describe (c) {
  const build = c.build ? [c.build.branch, c.build.changelist].filter(Boolean).join(' / ') : 'unknown build';
  const cfg = c.userCfg.configured ? 'user.cfg ok' : `user.cfg ${c.userCfg.exists ? `g_language=${c.userCfg.language || 'unset'}` : 'missing'}`;
  return `${c.channel.padEnd(12)} ${c.state.padEnd(14)} ${build} · ${cfg}\n    ${c.dir}` +
    (c.sourceError ? `\n    ! ${c.sourceError}` : '');
}

async function main () {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^[\s\S]*?\/\*\*/, '').replace(/^ \* ?/gm, ''));
    return;
  }
  const cmd = args._[0] || 'status';
  const storeRoot = path.resolve(args.store || process.env.SC_SETTINGS_DIR || path.join(__dirname, '..', 'stores', 'gooncitizen'));
  const opts = {
    dirs: args.dirs,
    logfile: process.env.SC_LOGFILE,
    storeRoot,
    source: args.source,
    rules: rulesFrom(args.rules),
    configure: args.configure,
    appVersion: pkg.version
  };
  const found = install.findChannels(opts);
  const pick = () => {
    const list = args.channel ? found.filter((c) => c.channel === args.channel) : found;
    if (!list.length) throw new Error(args.channel ? `No ${args.channel} channel found (try --dir)` : 'No Star Citizen install found (try --dir <StarCitizen/LIVE>)');
    if (list.length > 1 && !args.channel && !args.dirs.length) {
      const live = list.find((c) => c.channel === 'LIVE');
      if (live) return live.dir;
      throw new Error(`Several channels found (${list.map((c) => c.channel).join(', ')}); pick one with --channel`);
    }
    return list[0].dir;
  };

  let out;
  if (cmd === 'status') {
    out = await install.status(opts);
    if (!args.json) {
      if (!out.channels.length) console.log('No Star Citizen install found. Pass --dir <StarCitizen/LIVE>.');
      for (const c of out.channels) console.log(describe(c));
      return;
    }
  } else if (cmd === 'install' || cmd === 'update') {
    out = await install.install(pick(), opts);
    if (!args.json) {
      console.log(`GoonStrings installed in ${out.dir}`);
      console.log(summarize(out.stats, out.contractsError));
      if (out.replaced === 'other') console.log('  Replaced another global.ini (backed up; `uninstall` puts it back).');
      if (out.userCfg && out.userCfg.changed) console.log(`  user.cfg: set ${install.LANGUAGE_LINE}`);
      console.log(`  state: ${out.status.state}`);
      return;
    }
  } else if (cmd === 'uninstall') {
    out = await install.uninstall(pick(), opts);
    if (!args.json) {
      console.log(out.removed ? `GoonStrings removed from ${out.dir}${out.restored ? ' (previous global.ini restored)' : ''}` : 'GoonStrings was not installed there.');
      return;
    }
  } else if (cmd === 'build') {
    if (!args.out) throw new Error('--out <file> required');
    const dir = args.source ? (found[0] && found[0].dir) || process.cwd() : pick();
    out = await install.build(dir, opts);
    fs.writeFileSync(args.out, out.text);
    out = { type: 'GoonStringsBuild', out: path.resolve(args.out), stats: out.stats, source: out.source, contractsError: out.contractsError };
    if (!args.json) { console.log(`Wrote ${out.out}\n${summarize(out.stats, out.contractsError)}`); return; }
  } else {
    throw new Error(`Unknown command: ${cmd}`);
  }
  console.log(JSON.stringify(out, null, 2));
}

main().catch((e) => {
  console.error(`goonstrings: ${e.message}`);
  process.exit(1);
});
