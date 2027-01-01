'use strict';

/**
 * Builds the GoonStrings text for one channel folder on its own thread:
 * unpacking the game's database and labelling some five thousand contracts
 * takes a few seconds, which would otherwise stall the relay.
 *
 * `runBuild` is the work; required from the main thread, `buildInWorker` starts it.
 */

const fs = require('fs');
const path = require('path');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const p4k = require('./p4k');
const strings = require('./goonStrings');
const { DataCore } = require('./dataCore');

const CONTRACT_RULES = ['routes', 'reputation', 'blueprints', 'ships', 'cooldowns', 'scenario', 'contractNames', 'miningGuide'];

/**
 * @param {string} dir Channel folder.
 * @param {Object} [opts]
 * @param {string} [opts.source] A base global.ini to use instead of Data.p4k's.
 * @param {Object} [opts.rules]
 * @param {string} [opts.appVersion]
 * @returns {Promise<{ text: string, stats: object, source: object, contractsError: (string|null) }>}
 */
async function runBuild (dir, opts = {}) {
  const archive = path.join(dir, 'Data.p4k');
  const rules = Object.assign({}, strings.DEFAULT_RULES, opts.rules || {});
  let base;
  let source;
  if (opts.source) {
    base = fs.readFileSync(opts.source);
    source = { crc: p4k.crc32c(base), usize: base.length };
  } else {
    const { entry, data } = await p4k.readEntry(archive);
    base = data;
    source = entry;
  }
  // Names are worth having without the contracts, so a database we cannot read
  // is reported rather than fatal.
  let database = null;
  let databaseEntry = null;
  let contractsError = null;
  if (CONTRACT_RULES.some((rule) => rules[rule])) {
    try {
      databaseEntry = await p4k.findEntry(archive, p4k.DATABASE_ENTRY);
      if (!databaseEntry) throw new Error('Game2.dcb is not in Data.p4k');
      database = new DataCore((await p4k.readEntry(archive, p4k.DATABASE_ENTRY)).data);
    } catch (e) {
      contractsError = e.message;
    }
  }
  const make = () => strings.buildStrings(base, { rules, database, marker: strings.markerFor(source, opts.appVersion, databaseEntry) });
  let out;
  try {
    out = make();
  } catch (e) {
    if (!database) throw e;
    contractsError = `Could not read the contracts (${e.message})`;
    database = null;
    out = make();
  }
  return Object.assign(out, { source: { crc: source.crc, size: source.usize }, contractsError });
}

/** `runBuild` on a worker thread. */
function buildInWorker (dir, opts = {}) {
  const { source, rules, appVersion } = opts;
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: { goonStrings: { dir, opts: { source, rules, appVersion } } } });
    worker.once('message', (m) => (m.error ? reject(new Error(m.error)) : resolve(m.result)));
    worker.once('error', reject);
    worker.once('exit', (code) => reject(new Error(`GoonStrings build stopped (exit ${code})`)));
  });
}

if (!isMainThread && workerData && workerData.goonStrings) {
  const { dir, opts } = workerData.goonStrings;
  runBuild(dir, opts).then((result) => parentPort.postMessage({ result }), (e) => parentPort.postMessage({ error: e.message }));
}

module.exports = { runBuild, buildInWorker };
