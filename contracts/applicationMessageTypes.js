'use strict';

/**
 * GoonCitizen application-namespace types.
 * Merges `@fabric/core` generic ARC types with product-local body types
 * (missions, gameplay batches, share envelopes, activity trees).
 *
 * @see @fabric/core docs/APPLICATION_NAMESPACES.md
 */

let core;
try {
  core = require('@fabric/core/types/contract').namespaces;
} catch (_) {
  core = {
    OUTER: Object.freeze({
      P2P_CHAT_MESSAGE: 'P2P_CHAT_MESSAGE',
      CHAT_MESSAGE: 'ChatMessage',
      CONTRACT_PUBLISH: 'CONTRACT_PUBLISH',
      CONTRACT_MESSAGE: 'CONTRACT_MESSAGE',
      CONTRACT_PROPOSAL: 'CONTRACT_PROPOSAL'
    }),
    CONTRACT_BODY_TYPES: Object.freeze({
      FederationContractInvite: 'FederationContractInvite',
      FederationContractInviteResponse: 'FederationContractInviteResponse',
      GroupChat: 'GroupChat',
      GroupChange: 'GroupChange',
      GroupChangeProposal: 'GroupChangeProposal',
      GroupChangeVote: 'GroupChangeVote',
      GroupJournalRequest: 'GroupJournalRequest',
      GroupJournalBatch: 'GroupJournalBatch',
      GroupStateJournal: 'GroupStateJournal',
      ContractCapabilityGrant: 'ContractCapabilityGrant',
      ContractWithdrawalRequest: 'ContractWithdrawalRequest',
      ContractWithdrawalWitness: 'ContractWithdrawalWitness',
      MessageReceived: 'MessageReceived',
      MessageReceipt: 'MessageReceipt'
    }),
    ACTIVITY_TYPES: Object.freeze({}),
    LOG_TYPES: Object.freeze({
      ContractPublish: 'ContractPublish',
      ContractMessage: 'ContractMessage'
    }),
    isApplicationOuterType: function isApplicationOuterType (name) {
      const n = String(name || '');
      return n === 'P2P_CHAT_MESSAGE' || n === 'CONTRACT_PUBLISH' ||
        n === 'CONTRACT_MESSAGE' || n === 'CONTRACT_PROPOSAL';
    }
  };
}

/** Product-only CONTRACT_MESSAGE body types (not in @fabric/core). */
const APP_CONTRACT_BODY_TYPES = Object.freeze({
  MissionCreated: 'MissionCreated',
  MissionBroadcast: 'MissionBroadcast',
  /**
   * Completion claim / officer decision. Not frozen into genesis messageTypes
   * (would move the network contract id). Ride CONTRACT_MESSAGE like NoteShare.
   */
  MissionClaim: 'MissionClaim',
  MissionClaimDecision: 'MissionClaimDecision',
  /** Join request on a peer's mission, and the creator's accept / reject. */
  MissionApplication: 'MissionApplication',
  MissionApplicationDecision: 'MissionApplicationDecision',
  SCEventBatch: 'SCEventBatch',
  GameStateSnapshot: 'GameStateSnapshot',
  GroupShare: 'GroupShare',
  GroupActivityTree: 'GroupActivityTree',
  FleetShare: 'FleetShare',
  /** Legacy 1:1 mesh chat (migrate toward pair ARC + GroupChat). */
  DirectChat: 'DirectChat',
  /** Fallback if linked @fabric/core predates these names. */
  GroupChangeProposal: 'GroupChangeProposal',
  GroupChangeVote: 'GroupChangeVote',
  /**
   * Discord bot coordination (same Discord application, multiple operators).
   * Request → Claim (first-wins) → Response. Not frozen into gooncitizen genesis
   * messageTypes (would move the network contract id).
   */
  DiscordRequest: 'DiscordRequest',
  DiscordClaim: 'DiscordClaim',
  DiscordResponse: 'DiscordResponse',
  /**
   * Chat `/lookup` coordination — master local report (players, public groups /
   * fleets, peers, Discord catalog, local tag names).
   * Request → Claim (first-wins) → Response. Not frozen into genesis messageTypes.
   */
  LookupRequest: 'LookupRequest',
  LookupClaim: 'LookupClaim',
  LookupResponse: 'LookupResponse',
  /**
   * Identity note share / update. Private on the authoring node until shared
   * with a Federation group or a peer. Not frozen into genesis messageTypes.
   */
  NoteShare: 'NoteShare',
  NoteUpdate: 'NoteUpdate',
  /**
   * Group-scoped data sync on Federation contracts. Pack-typed envelope so
   * chat catalogs/messages (`chat.*`, Discord first) and opt-in profile
   * play times (`profile.playtimes`) / published file listings (`profile.files`)
   * merge into one world view. Not frozen
   * into genesis messageTypes. Legacy DiscordCatalogShare still ingested as
   * `chat.catalog` with platform discord.
   */
  GroupDataShare: 'GroupDataShare',
  /**
   * Group-scoped Discord guild catalog gossip. Operators with a bot publish a
   * compact snapshot; members without Discord credentials merge it locally.
   * Not frozen into genesis messageTypes. Prefer GroupDataShare for new publishes.
   */
  DiscordCatalogShare: 'DiscordCatalogShare',
  /**
   * One identity-scope `DELEGATION_GRANT` or `DELEGATION_REVOKE` frame
   * (`{ frame }`, `@fabric/core` docs/DELEGATION.md), relayed so peers can
   * union keys whose holders granted each other `identity`. Each frame is
   * checked on its own; the relayer vouches for nothing. Passport is not a
   * mesh peer, so its grants travel this way too. Not frozen into genesis
   * messageTypes.
   */
  DelegationShare: 'DelegationShare',
  /**
   * Cluster-gated account replay between linked signers. Compact packs (profile,
   * groups, notes, local tags, bounded chat) on the GoonCitizen contract.
   * Not frozen into genesis messageTypes. Receivers apply only when the
   * signer is in the same IdentityCluster. Never carries seeds or tokens.
   */
  DeviceDataShare: 'DeviceDataShare',
  /**
   * Federation group voice. Ephemeral; not frozen into genesis messageTypes
   * and not Statechain-journaled. `GroupVoiceSignal` is call setup (SDP/ICE)
   * sealed to its one recipient.
   */
  GroupVoiceJoin: 'GroupVoiceJoin',
  GroupVoiceLeave: 'GroupVoiceLeave',
  GroupVoiceSpeaking: 'GroupVoiceSpeaking',
  GroupVoiceSignal: 'GroupVoiceSignal',
  /**
   * Chat catch-up: which recent messages a node has, and the ones it lacked,
   * sealed to it. Under a group contract for group chat, under GoonCitizen for
   * direct messages. Not frozen into genesis messageTypes, not journaled.
   */
  ChatSyncRequest: 'ChatSyncRequest',
  ChatSyncReply: 'ChatSyncReply'
});

const CONTRACT_BODY_TYPES = Object.freeze(Object.assign(
  {},
  core.CONTRACT_BODY_TYPES,
  APP_CONTRACT_BODY_TYPES
));

const ACTIVITY_TYPES = Object.freeze(Object.assign({}, core.ACTIVITY_TYPES, {
  GameStateSnapshot: 'GameStateSnapshot'
}));

function isKnownContractBodyType (type) {
  return Object.prototype.hasOwnProperty.call(CONTRACT_BODY_TYPES, String(type || ''));
}

module.exports = {
  OUTER: core.OUTER,
  CONTRACT_BODY_TYPES,
  APP_CONTRACT_BODY_TYPES,
  ACTIVITY_TYPES,
  LOG_TYPES: core.LOG_TYPES,
  isApplicationOuterType: core.isApplicationOuterType.bind(core),
  isKnownContractBodyType,
  fromCore: true
};
