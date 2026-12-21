'use strict';

/**
 * Write a node setup plan (`functions/nodeSetup.js#buildSetupPlan`) into the
 * register Store, and its secrets into their files. Used by LiveRelay
 * (`POST /services/star-citizen/setup`) and by `npm run setup` when the app
 * is not running. Like Hub's `SetupService#createAdminToken`, the configured
 * marker is written last, so a failed apply leaves the node unconfigured.
 */

const settingsStore = require('./settingsStore');
const discordConfig = require('./discordConfig');
const { SETUP_KEY, sanitizeSetupRecord } = require('./nodeSetup');

/**
 * @param {Object} opts
 * @param {Object} opts.store register Store (persistent)
 * @param {string} [opts.settingsDir] store root (for discord.secrets.json)
 * @param {Object} opts.plan
 * @param {Function} [opts.onSetting] `(key, updatedSettings)` after each write (live apply)
 * @returns {{ applied: string[], secrets: string[], settings: Object }}
 */
function applySetupPlan (opts = {}) {
  const { store, plan } = opts;
  if (!store || !store.persistent) throw new Error('No persistent store configured (settingsDir)');
  if (!plan || !Array.isArray(plan.settings)) throw new Error('setup plan required');
  const applied = [];
  const secrets = [];
  let updated = settingsStore.loadSettings(store);
  for (const change of plan.settings) {
    updated = settingsStore.putSetting(store, change.key, change.value);
    applied.push(change.key);
    if (typeof opts.onSetting === 'function') opts.onSetting(change.key, updated);
  }
  if (plan.secrets && plan.secrets.discord) {
    if (!opts.settingsDir) throw new Error('settingsDir required to save the Discord token');
    discordConfig.writeSecretsFile(opts.settingsDir, plan.secrets.discord);
    secrets.push('discord');
  }
  updated = settingsStore.putSetting(store, SETUP_KEY, plan.record);
  return { applied, secrets, settings: updated };
}

/**
 * "Not now": the prompt stays away until setup is run from Settings.
 * @param {Object} store
 * @param {Date|string} [now]
 * @returns {Object} the stored record
 */
function skipSetup (store, now) {
  if (!store || !store.persistent) throw new Error('No persistent store configured (settingsDir)');
  const prev = settingsStore.loadSettings(store)[SETUP_KEY] || {};
  const record = sanitizeSetupRecord(Object.assign({}, prev, { skippedAt: (now ? new Date(now) : new Date()).toISOString() }));
  return settingsStore.putSetting(store, SETUP_KEY, record)[SETUP_KEY];
}

module.exports = { applySetupPlan, skipSetup };
