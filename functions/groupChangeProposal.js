'use strict';

/**
 * GroupChangeProposal helpers — propose → accumulate validator votes → adopt.
 * Adopted changes still apply as {@link GroupChange} (fold / mesh).
 *
 * Votes are signed with core's `Federation.governance` (v2 signing string,
 * BIP340 tag `Fabric/GroupChange`), the same as Hub and other Fabric
 * software. Invite-bound joins carry `via` / `inviteId` / `invite` inside the
 * signed `patch`, so the vote still covers the invite without a wider core
 * signing string. Votes from the earlier GoonCitizen-only format (v1, tag
 * `Fabric/GoonCitizen/GroupChangeProposal`) still verify so proposals already
 * in flight can finish; new votes are v2 only.
 */

const crypto = require('crypto');
const Federation = require('@fabric/core/types/federation');
const { pubkeyXOnly, pubkeysMatch } = require('./identity');
const { GROUP_CHANGE_PROPOSAL } = require('./signingTags');

const governance = Federation.governance;
/** Proposal wire version: 2 = core `Federation.governance` signing. */
const PROPOSAL_VERSION = 2;
/** Invite fields bound into the signed `patch` of an invite-bound join. */
const INVITE_PATCH_KEYS = Object.freeze(['via', 'inviteId', 'invite']);

const ACTIONS = new Set(['member.add', 'member.remove', 'signer.promote', 'update']);
const INVITE_VIA = 'FederationContractInvite';
const INVITE_JOIN_ID_PREFIX = 'gprop-join-';

/**
 * Stable id so invitee publish and inviter accept land on one proposal.
 * @param {string} inviteId
 * @returns {string}
 */
function inviteJoinProposalId (inviteId) {
  const id = String(inviteId || '').trim();
  if (!id) throw new Error('inviteId required');
  return INVITE_JOIN_ID_PREFIX + id.toLowerCase();
}

/**
 * Invitation fields carried on a join proposal (signed + on the wire).
 * Omits clipboard hex / direction so inviter and invitee snapshots match.
 * @param {object} invite
 * @returns {object|null}
 */
function canonicalInviteForProposal (invite) {
  if (!invite || typeof invite !== 'object') return null;
  const inviteId = invite.inviteId || invite.id;
  if (!inviteId) return null;
  const invitedAtRaw = Number(invite.invitedAt);
  const invitedAt = Number.isFinite(invitedAtRaw) && invitedAtRaw > 0 ? invitedAtRaw : null;
  let expiresAt = null;
  if (invite.expiresAt != null && invite.expiresAt !== '') {
    const n = Number(invite.expiresAt);
    expiresAt = Number.isFinite(n) && n > 0 ? n : invite.expiresAt;
  }
  return {
    type: INVITE_VIA,
    v: invite.v != null ? Number(invite.v) || 2 : 2,
    inviteId: String(inviteId),
    inviterHubId: invite.inviterHubId ? String(invite.inviterHubId).toLowerCase() : null,
    inviteePubkey: invite.inviteePubkey ? String(invite.inviteePubkey).toLowerCase() : null,
    contractId: invite.contractId ? String(invite.contractId).toLowerCase() : null,
    groupId: invite.groupId ? String(invite.groupId) : null,
    groupName: invite.groupName != null && String(invite.groupName).trim()
      ? String(invite.groupName).trim()
      : null,
    role: invite.role != null && String(invite.role).trim()
      ? String(invite.role).trim().toLowerCase()
      : null,
    invitedAt,
    expiresAt
  };
}

/**
 * Deterministic proposal `createdAt` from the invite clock (not Date.now()).
 * @param {object} invite
 * @returns {string}
 */
function proposalCreatedAtFromInvite (invite) {
  if (!invite || typeof invite !== 'object') return new Date().toISOString();
  const n = Number(invite.invitedAt);
  if (Number.isFinite(n) && n > 0) return new Date(n).toISOString();
  if (invite.createdAt) return String(invite.createdAt);
  return new Date().toISOString();
}

/**
 * @param {object} proposal
 * @returns {boolean}
 */
function isInviteJoinProposal (proposal) {
  if (!proposal || typeof proposal !== 'object') return false;
  if (String(proposal.via || '') === INVITE_VIA) return true;
  if (proposal.inviteId) return true;
  return String(proposal.id || '').startsWith(INVITE_JOIN_ID_PREFIX);
}

/**
 * The user `patch` without invite fields.
 * @param {*} patch
 * @returns {object|null}
 * @private
 */
function userPatch (patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return null;
  const out = {};
  for (const [k, v] of Object.entries(patch)) {
    if (!INVITE_PATCH_KEYS.includes(k)) out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * Invite fields of a proposal, from its top-level fields or its signed patch.
 * @param {object} p
 * @returns {{ via: string, inviteId: string, invite: (object|null) }|null}
 * @private
 */
function inviteBinding (p) {
  const patch = p.patch && typeof p.patch === 'object' ? p.patch : {};
  const top = canonicalInviteForProposal(p.invite);
  const signed = canonicalInviteForProposal(patch.invite);
  if (top && signed && JSON.stringify(top) !== JSON.stringify(signed)) {
    throw new Error('invite does not match the signed patch');
  }
  if (p.inviteId && patch.inviteId && String(p.inviteId) !== String(patch.inviteId)) {
    throw new Error('inviteId does not match the signed patch');
  }
  const invite = top || signed;
  const inviteId = p.inviteId || patch.inviteId || (invite && invite.inviteId) || null;
  if (!inviteId) return null;
  return {
    via: String(p.via || patch.via || INVITE_VIA),
    inviteId: String(inviteId),
    invite
  };
}

/**
 * Signed `patch`: the user patch, then the invite binding in a fixed order.
 * @param {object} p
 * @returns {object|null}
 */
function signedPatch (p) {
  const base = userPatch(p.patch) || {};
  const bound = inviteBinding(p);
  if (bound) Object.assign(base, bound);
  return Object.keys(base).length ? base : null;
}

/**
 * The proposal as core `Federation.governance` signs it.
 * @param {object} proposal
 * @returns {object}
 */
function coreProposal (proposal) {
  const p = proposal && typeof proposal === 'object' ? proposal : {};
  return {
    id: String(p.id || ''),
    contractId: p.contractId || '',
    groupId: String(p.groupId || ''),
    action: String(p.action || ''),
    member: p.member != null ? p.member : null,
    role: p.role != null ? p.role : null,
    members: Array.isArray(p.members) ? p.members : null,
    signers: Array.isArray(p.signers) ? p.signers : null,
    patch: signedPatch(p),
    proposedBy: p.proposedBy || '',
    createdAt: p.createdAt || ''
  };
}

/**
 * Canonical UTF-8 string validators BIP340-sign for a proposal (core v2).
 * @param {object} proposal
 * @returns {string}
 */
function signingStringForGroupChangeProposal (proposal) {
  return governance.signingStringForGroupChangeProposal(coreProposal(proposal));
}

/**
 * Earlier GoonCitizen-only signing string (v1), for votes cast before v2.
 * @param {object} proposal
 * @returns {string}
 * @private
 */
function legacySigningString (proposal) {
  const p = proposal && typeof proposal === 'object' ? proposal : {};
  const bound = inviteBinding(p);
  return JSON.stringify({
    type: 'GroupChangeProposal',
    v: 1,
    id: String(p.id || ''),
    contractId: String(p.contractId || '').toLowerCase(),
    groupId: String(p.groupId || ''),
    action: String(p.action || ''),
    member: p.member != null ? String(p.member).toLowerCase() : null,
    role: p.role != null ? String(p.role) : null,
    patch: userPatch(p.patch),
    proposedBy: String(p.proposedBy || '').toLowerCase(),
    createdAt: String(p.createdAt || ''),
    via: bound ? bound.via : (p.via ? String(p.via) : null),
    inviteId: bound ? bound.inviteId : null,
    invite: bound ? bound.invite : null
  });
}

/**
 * @param {object} opts
 * @returns {object}
 */
function createProposalRecord (opts = {}) {
  const action = String(opts.action || '');
  if (!ACTIONS.has(action)) throw new Error(`unsupported proposal action: ${action}`);
  const id = String(opts.id || crypto.randomBytes(16).toString('hex'));
  const proposedBy = String(opts.proposedBy || opts.actor || '').toLowerCase();
  if (!proposedBy) throw new Error('proposedBy required');
  const record = {
    id,
    type: 'GroupChangeProposal',
    status: 'pending',
    groupId: String(opts.groupId || ''),
    contractId: opts.contractId ? String(opts.contractId).toLowerCase() : null,
    action,
    member: opts.member != null ? String(opts.member).toLowerCase() : null,
    role: opts.role != null ? String(opts.role) : null,
    patch: userPatch(opts.patch),
    proposedBy,
    createdAt: opts.createdAt || new Date().toISOString(),
    threshold: Math.max(1, Number(opts.threshold) || 1),
    v: PROPOSAL_VERSION,
    via: null,
    inviteId: null,
    invite: null,
    signatures: {},
    adoptedChangeId: null,
    adoptedAt: null
  };
  if (!record.groupId) throw new Error('groupId required');
  const bound = inviteBinding(opts);
  if (bound) Object.assign(record, bound);
  return record;
}

/**
 * @param {object} record
 * @param {string} pubkey
 * @param {string} signatureHex
 * @returns {object}
 */
function addVote (record, pubkey, signatureHex) {
  if (!record || record.status !== 'pending') throw new Error('proposal not pending');
  const pk = String(pubkey || '').toLowerCase();
  const sig = String(signatureHex || '').trim().toLowerCase();
  if (!pk || !sig) throw new Error('pubkey and signature required');
  record.signatures = Object.assign({}, record.signatures || {}, { [pk]: sig });
  return record;
}

/**
 * Count votes from current signer set.
 * @param {object} record
 * @param {Iterable<string>} signers
 * @returns {number}
 */
function voteCount (record, signers) {
  const sigs = (record && record.signatures) || {};
  let n = 0;
  for (const s of signers || []) {
    const pk = String(s || '').toLowerCase();
    if (pk && sigs[pk]) n += 1;
  }
  return n;
}

/**
 * @param {object} record
 * @param {object} group Group JSON / instance with validators + threshold
 * @returns {boolean}
 */
function hasThresholdVotes (record, group) {
  const signers = (group && (group.validators || group.members)) || [];
  const need = Math.max(1, Number((group && group.threshold) || record.threshold) || 1);
  return voteCount(record, signers) >= need;
}

/**
 * Map proposal → GroupChange payload for adopt / ingest.
 * @param {object} record
 * @returns {object}
 */
function changeFromProposal (record) {
  return {
    id: record.adoptedChangeId || ('chg:' + record.id),
    action: record.action,
    groupId: record.groupId,
    contractId: record.contractId,
    actor: record.proposedBy,
    member: record.member || undefined,
    role: record.role || undefined,
    patch: record.patch || undefined,
    proposalId: record.id,
    via: record.via || undefined,
    inviteId: record.inviteId || undefined,
    invite: record.invite || undefined,
    ts: record.adoptedAt || new Date().toISOString(),
    type: 'GroupChange'
  };
}

/**
 * Wire body for CONTRACT_MESSAGE publish.
 * @param {object} record
 * @returns {object}
 */
function proposalWireObject (record) {
  return {
    type: 'GroupChangeProposal',
    id: record.id,
    contractId: record.contractId,
    groupId: record.groupId,
    v: PROPOSAL_VERSION,
    action: record.action,
    member: record.member,
    role: record.role,
    patch: signedPatch(record),
    proposedBy: record.proposedBy,
    createdAt: record.createdAt,
    threshold: record.threshold,
    status: record.status,
    via: record.via || null,
    inviteId: record.inviteId || null,
    invite: record.invite || null
  };
}

/**
 * @param {object} record
 * @param {string} voter
 * @param {string} signature
 * @returns {object}
 */
function voteWireObject (record, voter, signature) {
  return {
    type: 'GroupChangeVote',
    proposalId: record.id,
    contractId: record.contractId,
    groupId: record.groupId,
    voter: String(voter || '').toLowerCase(),
    signature: String(signature || '').toLowerCase(),
    votedAt: new Date().toISOString()
  };
}

function isProposalType (type) {
  return String(type || '') === 'GroupChangeProposal';
}

function isVoteType (type) {
  return String(type || '') === 'GroupChangeVote';
}

/**
 * BIP340 verify a vote: core v2 (`Federation.governance`), else a v1 vote
 * cast before the move to core.
 * @param {object} proposal Canonical proposal fields (pre-signature record)
 * @param {string} pubkey Compressed or x-only hex
 * @param {string} signatureHex
 * @returns {boolean}
 */
function verifyProposalVote (proposal, pubkey, signatureHex) {
  if (governance.verifyProposalVote(coreProposal(proposal), pubkey, signatureHex)) return true;
  return verifyLegacyProposalVote(proposal, pubkey, signatureHex);
}

/**
 * @param {object} proposal
 * @param {string} pubkey
 * @param {string} signatureHex
 * @returns {boolean}
 * @private
 */
function verifyLegacyProposalVote (proposal, pubkey, signatureHex) {
  try {
    const Key = require('@fabric/core/types/key');
    const pk = String(pubkey || '').trim();
    const sig = String(signatureHex || '').trim();
    if (!pk || !sig || sig.startsWith('local:')) return false;
    const key = new Key({ pubkey: pk });
    const message = legacySigningString(proposal);
    return key.verifySchnorr(Buffer.from(message, 'utf8'), Buffer.from(sig, 'hex'), GROUP_CHANGE_PROPOSAL) === true;
  } catch (_) {
    return false;
  }
}

/**
 * Sign a proposal vote with core `Federation.governance`.
 * @param {object} keyOrIdentity Key or { xprv|mnemonic }
 * @param {object} proposal
 * @returns {{ pubkey: string, signature: string, message: string }}
 */
function signProposalVote (keyOrIdentity, proposal) {
  const Key = require('@fabric/core/types/key');
  const { keyFromIdentity } = require('./identity');
  const key = keyOrIdentity && typeof keyOrIdentity.signSchnorr === 'function'
    ? keyOrIdentity
    : (keyOrIdentity && (keyOrIdentity.xprv || keyOrIdentity.mnemonic)
      ? keyFromIdentity(keyOrIdentity)
      : new Key(keyOrIdentity || {}));
  return governance.signProposalVote(key, coreProposal(proposal));
}

module.exports = {
  ACTIONS,
  PROPOSAL_VERSION,
  GROUP_CHANGE_TAG: governance.GROUP_CHANGE_TAG,
  coreProposal,
  signedPatch,
  INVITE_VIA,
  INVITE_JOIN_ID_PREFIX,
  inviteJoinProposalId,
  canonicalInviteForProposal,
  proposalCreatedAtFromInvite,
  isInviteJoinProposal,
  signingStringForGroupChangeProposal,
  createProposalRecord,
  addVote,
  voteCount,
  hasThresholdVotes,
  changeFromProposal,
  proposalWireObject,
  voteWireObject,
  isProposalType,
  isVoteType,
  verifyProposalVote,
  signProposalVote,
  pubkeyXOnly,
  pubkeysMatch
};
