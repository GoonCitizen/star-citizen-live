'use strict';

/**
 * Hub's setup building blocks, loaded from the installed `@fabric/hub`.
 *
 * GoonCitizen does not subclass Hub (AGENTS.md), but its first-run setup
 * inherits Hub's: the same `GET /services/setup/checks` route and row shape
 * (`{ id, label, required, ok, detail }`, rendered by Hub's
 * `components/SetupSystemChecks` and by Sensemaker's Onboarding), and the
 * same checks where they apply (the Fabric environment from `fabric setup`,
 * Tor). Bitcoin Core is not one: Hub requires it, GoonCitizen does not.
 *
 * Hub exports `components/SetupSystemChecks` but not `functions/hubSystemChecks`
 * yet, so the module is resolved from the package directory. When Hub is not
 * installed, or a future Hub moves it, the checks fall back to plain rows and
 * setup still works.
 */

const path = require('path');

let cached;

/** Package root of the installed `@fabric/hub`, or null. */
function hubRoot () {
  try {
    // `.` resolves to services/hub.js; resolving does not load it.
    return path.resolve(path.dirname(require.resolve('@fabric/hub')), '..');
  } catch (_) {
    return null;
  }
}

/**
 * Hub's `functions/hubSystemChecks` (exported path first, then the file).
 * @returns {Object|null}
 */
function hubSystemChecks () {
  if (cached !== undefined) return cached;
  cached = null;
  try {
    cached = require('@fabric/hub/functions/hubSystemChecks');
  } catch (_) {
    const root = hubRoot();
    if (root) {
      try { cached = require(path.join(root, 'functions', 'hubSystemChecks.js')); } catch (_) { cached = null; }
    }
  }
  return cached;
}

/** `fabric setup` environment row (Hub's), or null without Hub. */
function fabricSystemCheck (probe) {
  const mod = hubSystemChecks();
  return mod && typeof mod.fabricSystemCheck === 'function' ? mod.fabricSystemCheck(probe || {}) : null;
}

/** Tor row (Hub's), or null without Hub. */
function torSystemCheck (probe) {
  const mod = hubSystemChecks();
  return mod && typeof mod.torSystemCheck === 'function' ? mod.torSystemCheck(probe) : null;
}

/**
 * Text report in Hub's `hub setup` format.
 * @param {Array<Object>} checks
 * @returns {string}
 */
function formatSystemCheckReport (checks) {
  const mod = hubSystemChecks();
  if (mod && typeof mod.formatSystemCheckReport === 'function') return mod.formatSystemCheckReport(checks);
  const lines = ['System check:'];
  for (const row of checks || []) {
    const state = row.ok ? 'ready' : (row.required ? 'missing' : 'not required');
    lines.push(`  ${row.label}: ${state}${row.detail ? ' — ' + row.detail : ''}`);
  }
  return lines.join('\n');
}

/** Required rows that are not ready, for a "setup can't continue" message. */
function blockingChecks (checks) {
  return (checks || []).filter((row) => row && row.required && !row.ok);
}

module.exports = {
  hubRoot,
  hubSystemChecks,
  fabricSystemCheck,
  torSystemCheck,
  formatSystemCheckReport,
  blockingChecks
};
