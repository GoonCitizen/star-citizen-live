'use strict';

/**
 * Who gets a dot on the desktop overlay map.
 *
 * Primary-group members are green. People in the operator's other groups
 * (and in subgroups of the primary group) are blue. Anyone outside those
 * groups is drawn only when a reputation score says they are hostile:
 * orange when the score is low, red when it is very low.
 *
 * Signed scores: below 0 is low, -50 and below is very low.
 * A fraction strictly between 0 and 1 uses the same split at 0.4 and 0.2.
 * Zero and positive scores are not hostile. Missing scores are not drawn.
 */

const VERY_LOW_SCORE = -50;

/**
 * @param {*} value
 * @returns {'hostile'|'wary'|null}
 */
function reputationBand (value) {
  if (value == null || value === '') return null;
  if (typeof value === 'string') {
    const s = value.trim().toLowerCase().replace(/\s+/g, '-');
    if (s === 'hostile' || s === 'very-low' || s === 'verylow') return 'hostile';
    if (s === 'low' || s === 'wary') return 'wary';
  }
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  if (n > 0 && n < 1) {
    if (n < 0.2) return 'hostile';
    if (n < 0.4) return 'wary';
    return null;
  }
  if (n <= VERY_LOW_SCORE) return 'hostile';
  if (n < 0) return 'wary';
  return null;
}

/**
 * @param {object|null} contact
 * @returns {'primary'|'member'|'wary'|'hostile'|null}
 */
function markFor (contact) {
  if (!contact) return null;
  if (contact.inPrimary) return 'primary';
  if (contact.inMemberGroup) return 'member';
  const band = reputationBand(contact.reputation);
  if (band === 'hostile') return 'hostile';
  if (band === 'wary') return 'wary';
  return null;
}

function contactKey (row) {
  if (!row) return '';
  const pk = row.pubkey || row.nickname || row.label;
  return pk ? String(pk).toLowerCase() : '';
}

/**
 * Merge primary-group rows, other-group rows, and everyone else.
 * Friendly groups win over a low score on the same person.
 * Rows with no mark are dropped.
 * @param {object} [opts]
 * @param {object[]} [opts.primary]
 * @param {object[]} [opts.memberGroups]
 * @param {object[]} [opts.others]
 * @returns {object[]}
 */
function overlayContacts (opts = {}) {
  const out = new Map();
  const put = (row, flags) => {
    const key = contactKey(row);
    if (!key || !row) return;
    const prev = out.get(key);
    const merged = Object.assign({}, prev || {}, row, {
      inPrimary: !!((prev && prev.inPrimary) || flags.inPrimary),
      inMemberGroup: !!((prev && prev.inMemberGroup) || flags.inMemberGroup)
    });
    if (row.reputation == null && prev && prev.reputation != null) {
      merged.reputation = prev.reputation;
    }
    const mark = markFor(merged);
    if (!mark) {
      out.delete(key);
      return;
    }
    merged.mark = mark;
    out.set(key, merged);
  };
  for (const row of opts.others || []) put(row, {});
  for (const row of opts.memberGroups || []) put(row, { inMemberGroup: true });
  for (const row of opts.primary || []) put(row, { inPrimary: true });
  return [...out.values()];
}

module.exports = {
  VERY_LOW_SCORE,
  reputationBand,
  markFor,
  overlayContacts
};
