'use strict';

/**
 * FabricNetwork — local `@fabric/core` Peer for GoonCitizen peering.
 *
 * Wire Messages:
 *   - P2P_CHAT_MESSAGE     — network-wide `global` chat (Peer auto-relays)
 *   - CONTRACT_MESSAGE     — GoonCitizen app types + per-Group Federation types,
 *                            plus core named-federation bodies (group wallets)
 *   - CONTRACT_PUBLISH     — GoonCitizen genesis + per-Group Federation genesis
 *
 * Durable outbound frames set AMP `parent` to the previous signed `Message.id`
 * (D-020). Ping / session / peering stay genesis zeros.
 *
 * Lazy-requires Peer/Message so memory-only unit tests stay light.
 */

const EventEmitter = require('events');
const path = require('path');

const { gooncitizenContractId, gooncitizenContractDefinition } = require('../contracts/gooncitizen');
const {
  groupContractDefinition,
  groupContractId,
  isGroupContractDefinition,
  isGroupMessageType,
  GROUP_MESSAGE_TYPES
} = require('../contracts/gooncitizenGroup');
const { OUTER, CONTRACT_BODY_TYPES } = require('../contracts/applicationMessageTypes');
const groupVoice = require('../functions/groupVoice');
const { PEER_PROFILE_TYPE, peeringAddressesFromObject } = require('../functions/peerProfile');
const { FLEET_SHARE_TYPE } = require('../functions/starjumpFleet');
const { PRESENCE_TYPE } = require('../functions/presence');
const {
  peeringInfoForGoonCitizen
} = require('../functions/peerPeeringString');
const {
  createFabricMessageLog,
  summarizeMessage,
  summarizeBuffer,
  logFabricPeer,
  logFabricWire
} = require('../functions/fabricMessageLog');

let peerHost;
try {
  peerHost = require('@fabric/http/functions/fabricPeerHost');
} catch (_) {
  peerHost = require('../functions/fabricPeerHost');
}

const DEFAULT_SEEDS = peerHost.DEFAULT_NETWORK_HUB_SEEDS;
/** @deprecated Prefer DEFAULT_SEEDS — first network hub seed. */
const DEFAULT_SEED = DEFAULT_SEEDS[0];
/** Default TCP peer cap (matches @fabric/core MAX_PEERS soft default for slot fill). */
const DEFAULT_MAX_PEERS = peerHost.DEFAULT_MAX_PEERS;

/**
 * Session / slot-fill frames keep genesis parent (zeros). Durable application
 * frames chain {@link Message#parent} to this node's previous signed frame id.
 */
const PARENT_CHAIN_SKIP = new Set([
  'P2P_PING',
  'P2P_PONG',
  'Ping',
  'Pong',
  'P2P_SESSION_OFFER',
  'P2P_SESSION_OPEN',
  'P2P_SESSION_ACK',
  'SessionOffer',
  'SessionOpen',
  'P2P_PEERING_OFFER',
  'PeeringOffer',
  'P2P_PEER_GOSSIP',
  'PeerGossip',
  'P2P_PEER_ANNOUNCE',
  'PeerAnnounce',
  'P2P_MESSAGE_RECEIPT',
  'MessageReceipt'
]);
const {
  isNetworkHubAddress,
  isLoopbackFabricAddress,
  collectOwnFabricHosts,
  hostnameResolvesToOwn,
  isSelfFabricAddress,
  isFabricAddress,
  normalizeFabricAddress,
  splitFabricHostPort
} = peerHost;

const localPeerHost = require('../functions/fabricPeerHostLocal');

/** Default rendezvous nodes, in order: relay.goon.vc, hub.goon.vc, hub.fabric.pub. */
const DEFAULT_RENDEZVOUS = Object.freeze(['relay.goon.vc:7777', 'hub.goon.vc:7777', 'hub.fabric.pub:7777']);

/** Most rendezvous nodes named in one offer (sent or accepted). */
const MAX_RENDEZVOUS = 8;

/**
 * `host:port` rendezvous list: valid Fabric addresses, deduped, at most
 * {@link MAX_RENDEZVOUS}. Bare hosts get port 7777.
 * @param {*} list
 * @returns {Array<string>}
 */
function sanitizeRendezvousList (list) {
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    if (typeof item !== 'string') continue;
    const raw = item.trim();
    if (!raw || raw.length > 260) continue;
    let addr = null;
    try { addr = normalizeFabricAddress(raw.includes(':') ? raw : `${raw}:7777`, { migrate: true }); } catch (_) { addr = null; }
    if (!addr || out.includes(addr)) continue;
    out.push(addr);
    if (out.length >= MAX_RENDEZVOUS) break;
  }
  return out;
}
// Local canonicalize includes dedicated-NIC IP aliases (http pin may lag).
const canonicalizeFabricPeerDial = localPeerHost.canonicalizeFabricPeerDial;

/** App `type` values under GoonCitizen / Group CONTRACT_MESSAGE (ingest catalog). */
const APP_RELAY_TYPES = new Set([
  CONTRACT_BODY_TYPES.MissionCreated,
  CONTRACT_BODY_TYPES.MissionBroadcast,
  CONTRACT_BODY_TYPES.MissionClaim || 'MissionClaim',
  CONTRACT_BODY_TYPES.MissionClaimDecision || 'MissionClaimDecision',
  CONTRACT_BODY_TYPES.MissionApplication || 'MissionApplication',
  CONTRACT_BODY_TYPES.MissionApplicationDecision || 'MissionApplicationDecision',
  CONTRACT_BODY_TYPES.SCEventBatch,
  CONTRACT_BODY_TYPES.GameStateSnapshot,
  PEER_PROFILE_TYPE,
  FLEET_SHARE_TYPE,
  PRESENCE_TYPE,
  'DirectChat',
  CONTRACT_BODY_TYPES.GroupChat,
  CONTRACT_BODY_TYPES.GroupChange,
  CONTRACT_BODY_TYPES.GroupChangeProposal || 'GroupChangeProposal',
  CONTRACT_BODY_TYPES.GroupChangeVote || 'GroupChangeVote',
  CONTRACT_BODY_TYPES.GroupShare,
  CONTRACT_BODY_TYPES.GroupActivityTree,
  CONTRACT_BODY_TYPES.GroupJournalRequest || 'GroupJournalRequest',
  CONTRACT_BODY_TYPES.GroupJournalBatch || 'GroupJournalBatch',
  CONTRACT_BODY_TYPES.GroupStateJournal || 'GroupStateJournal',
  CONTRACT_BODY_TYPES.FederationContractInvite,
  CONTRACT_BODY_TYPES.FederationContractInviteResponse,
  CONTRACT_BODY_TYPES.DiscordRequest || 'DiscordRequest',
  CONTRACT_BODY_TYPES.DiscordClaim || 'DiscordClaim',
  CONTRACT_BODY_TYPES.DiscordResponse || 'DiscordResponse',
  CONTRACT_BODY_TYPES.LookupRequest || 'LookupRequest',
  CONTRACT_BODY_TYPES.LookupClaim || 'LookupClaim',
  CONTRACT_BODY_TYPES.LookupResponse || 'LookupResponse',
  CONTRACT_BODY_TYPES.NoteShare || 'NoteShare',
  CONTRACT_BODY_TYPES.NoteUpdate || 'NoteUpdate',
  CONTRACT_BODY_TYPES.GroupDataShare || 'GroupDataShare',
  CONTRACT_BODY_TYPES.DiscordCatalogShare || 'DiscordCatalogShare',
  CONTRACT_BODY_TYPES.DelegationShare || 'DelegationShare',
  CONTRACT_BODY_TYPES.DeviceDataShare || 'DeviceDataShare',
  CONTRACT_BODY_TYPES.GroupVoiceJoin || 'GroupVoiceJoin',
  CONTRACT_BODY_TYPES.GroupVoiceLeave || 'GroupVoiceLeave',
  CONTRACT_BODY_TYPES.GroupVoiceSpeaking || 'GroupVoiceSpeaking',
  CONTRACT_BODY_TYPES.GroupVoiceSignal || 'GroupVoiceSignal',
  CONTRACT_BODY_TYPES.ChatSyncRequest || 'ChatSyncRequest',
  CONTRACT_BODY_TYPES.ChatSyncReply || 'ChatSyncReply'
]);

/** How often dropped peers are looked for. */
const REDIAL_MS = 20000;

/** True when `appType` is a known GoonCitizen / Group contract body type. */
const isKnownAppRelayType = peerHost.createIsKnownAppRelayType(APP_RELAY_TYPES);

/**
 * Subscribe app handlers to a Fabric Peer using its native message events.
 *
 * Namespaces:
 *   - GoonCitizen contract id → MissionCreated / MissionBroadcast / SCEventBatch
 *   - Group Federation contracts → GroupChat / GroupChange / GroupShare / invites
 *     (by typed app message, and/or `handlers.isKnownGroupContract(id)`)
 *
 * @param {Object} peer Fabric Peer instance
 * @param {Object} handlers
 * @param {Object} [opts]
 * @param {boolean} [opts.relay]
 */
function attachAppHandlers (peer, handlers = {}, _opts = {}) {
  if (!peer || typeof peer.on !== 'function') {
    throw new Error('attachAppHandlers requires a Fabric Peer');
  }
  if (peer._goonAppHandlersAttached) return peer;
  peer._goonAppHandlersAttached = true;

  const goonId = gooncitizenContractId();
  const actorPubkey = (obj) => (obj && obj.actor && (obj.actor.publicKey || obj.actor.pubkey || obj.actor.id)) || null;

  peer.on('chat', (msg, meta) => {
    if (typeof handlers.onChat !== 'function') return;
    const signer = (meta && meta.signer) || actorPubkey(msg) || null;
    try {
      handlers.onChat(msg || {}, signer, meta || {});
    } catch (e) {
      peer.emit('warning', `[FABRIC:GOON] chat handler error: ${(e && e.message) || e}`);
    }
  });

  peer.on('peerAlias', (ev) => {
    if (typeof handlers.onPeerAlias !== 'function') return;
    try {
      handlers.onPeerAlias(ev || {}, (ev && ev.signer) || null, ev || {});
    } catch (e) {
      peer.emit('warning', `[FABRIC:GOON] peerAlias handler error: ${(e && e.message) || e}`);
    }
  });

  peer.on('contract:publish', (ev) => {
    if (!ev || !ev.object) return;
    if (!isGroupContractDefinition(ev.object)) return;
    if (typeof handlers.onGroupContractPublish !== 'function') return;
    try {
      handlers.onGroupContractPublish(ev.object, ev.signer || null, {
        origin: ev.origin,
        contract: ev.contract || groupContractId(ev.object)
      });
    } catch (e) {
      peer.emit('warning', `[FABRIC:GOON] group contract publish handler error: ${(e && e.message) || e}`);
    }
  });

  peer.on('contract:message', (ev) => {
    if (!ev || !ev.contract) return;
    const contract = String(ev.contract);
    const body = ev.object || {};
    const appType = body.type || body['@type'] || null;
    const object = body.object != null ? body.object : body;
    const signer = ev.signer || actorPubkey(body) || null;
    const meta = {
      origin: ev.origin,
      // Bit-identical AMP frame from Peer (for ARC accumulate / Statechain attach).
      wireMessage: ev.wireMessage || null,
      messageHex: ev.messageHex || null,
      messageId: ev.messageId || null,
      msg: body,
      signer,
      contract
    };

    try {
      if (contract === goonId) {
        if (appType && !isKnownAppRelayType(appType)) {
          peer.emit('warning', `[FABRIC:GOON] ignoring unknown GoonCitizen app type: ${appType}`);
          return;
        }
        if (appType === CONTRACT_BODY_TYPES.MissionCreated && typeof handlers.onMissionCreated === 'function') {
          handlers.onMissionCreated(object, signer, meta);
        } else if (appType === CONTRACT_BODY_TYPES.MissionBroadcast && typeof handlers.onMissionBroadcast === 'function') {
          handlers.onMissionBroadcast(object, signer, meta);
        } else if ((appType === CONTRACT_BODY_TYPES.MissionClaim || appType === 'MissionClaim') &&
          typeof handlers.onMissionClaim === 'function') {
          handlers.onMissionClaim(object, signer, meta);
        } else if ((appType === CONTRACT_BODY_TYPES.MissionClaimDecision || appType === 'MissionClaimDecision') &&
          typeof handlers.onMissionClaimDecision === 'function') {
          handlers.onMissionClaimDecision(object, signer, meta);
        } else if (appType === 'MissionApplication' && typeof handlers.onMissionApplication === 'function') {
          handlers.onMissionApplication(object, signer, meta);
        } else if (appType === 'MissionApplicationDecision' &&
          typeof handlers.onMissionApplicationDecision === 'function') {
          handlers.onMissionApplicationDecision(object, signer, meta);
        } else if (appType === CONTRACT_BODY_TYPES.SCEventBatch && typeof handlers.onEventBatch === 'function') {
          handlers.onEventBatch(object, signer, meta);
        } else if (appType === CONTRACT_BODY_TYPES.GameStateSnapshot && typeof handlers.onGameStateSnapshot === 'function') {
          handlers.onGameStateSnapshot(object, signer, meta);
        } else if (appType === PEER_PROFILE_TYPE && typeof handlers.onPeerProfile === 'function') {
          handlers.onPeerProfile(object, signer, meta);
        } else if (appType === FLEET_SHARE_TYPE && typeof handlers.onFleetShare === 'function') {
          handlers.onFleetShare(object, signer, meta);
        } else if (appType === PRESENCE_TYPE && typeof handlers.onPeerPresence === 'function') {
          handlers.onPeerPresence(object, signer, meta);
        } else if (/^ChatSync/.test(appType || '') && typeof handlers.onChatSync === 'function') {
          handlers.onChatSync(appType, object, signer, Object.assign({}, meta, { contract: null }));
        } else if (appType === 'DirectChat' && typeof handlers.onDirectChat === 'function') {
          handlers.onDirectChat(object, signer, meta);
        } else if (appType === CONTRACT_BODY_TYPES.GroupShare && typeof handlers.onGroupShare === 'function') {
          // Network-wide GroupOffer / MissionBroadcast-in-GroupShare discovery
          // (same CONTRACT_MESSAGE type, GoonCitizen genesis namespace).
          handlers.onGroupShare(object, signer, meta);
        } else if (appType === CONTRACT_BODY_TYPES.FederationContractInvite && typeof handlers.onFederationInvite === 'function') {
          // Direct group invites (inviteePubkey) discoverable without prior group contract.
          handlers.onFederationInvite(object, signer, meta);
        } else if (appType === CONTRACT_BODY_TYPES.FederationContractInviteResponse && typeof handlers.onFederationInviteResponse === 'function') {
          handlers.onFederationInviteResponse(object, signer, meta);
        } else if ((appType === CONTRACT_BODY_TYPES.DiscordRequest || appType === 'DiscordRequest') &&
          typeof handlers.onDiscordRequest === 'function') {
          handlers.onDiscordRequest(object, signer, meta);
        } else if ((appType === CONTRACT_BODY_TYPES.DiscordClaim || appType === 'DiscordClaim') &&
          typeof handlers.onDiscordClaim === 'function') {
          handlers.onDiscordClaim(object, signer, meta);
        } else if ((appType === CONTRACT_BODY_TYPES.DiscordResponse || appType === 'DiscordResponse') &&
          typeof handlers.onDiscordResponse === 'function') {
          handlers.onDiscordResponse(object, signer, meta);
        } else if ((appType === CONTRACT_BODY_TYPES.LookupRequest || appType === 'LookupRequest') &&
          typeof handlers.onLookupRequest === 'function') {
          handlers.onLookupRequest(object, signer, meta);
        } else if ((appType === CONTRACT_BODY_TYPES.LookupClaim || appType === 'LookupClaim') &&
          typeof handlers.onLookupClaim === 'function') {
          handlers.onLookupClaim(object, signer, meta);
        } else if ((appType === CONTRACT_BODY_TYPES.LookupResponse || appType === 'LookupResponse') &&
          typeof handlers.onLookupResponse === 'function') {
          handlers.onLookupResponse(object, signer, meta);
        } else if ((appType === CONTRACT_BODY_TYPES.NoteShare || appType === 'NoteShare') &&
          typeof handlers.onNoteShare === 'function') {
          handlers.onNoteShare(object, signer, meta);
        } else if ((appType === CONTRACT_BODY_TYPES.NoteUpdate || appType === 'NoteUpdate') &&
          typeof handlers.onNoteUpdate === 'function') {
          handlers.onNoteUpdate(object, signer, meta);
        } else if ((appType === CONTRACT_BODY_TYPES.GroupDataShare || appType === 'GroupDataShare') &&
          typeof handlers.onGroupDataShare === 'function') {
          handlers.onGroupDataShare(object, signer, meta);
        } else if ((appType === CONTRACT_BODY_TYPES.DiscordCatalogShare || appType === 'DiscordCatalogShare') &&
          typeof handlers.onDiscordCatalogShare === 'function') {
          handlers.onDiscordCatalogShare(object, signer, meta);
        } else if ((appType === CONTRACT_BODY_TYPES.DelegationShare || appType === 'DelegationShare') &&
          typeof handlers.onDelegationShare === 'function') {
          handlers.onDelegationShare(object, signer, meta);
        } else if ((appType === CONTRACT_BODY_TYPES.DeviceDataShare || appType === 'DeviceDataShare') &&
          typeof handlers.onDeviceDataShare === 'function') {
          handlers.onDeviceDataShare(object, signer, meta);
        }
        return;
      }

      if ((appType === CONTRACT_BODY_TYPES.DelegationShare || appType === 'DelegationShare') &&
        typeof handlers.onDelegationShare === 'function') {
        handlers.onDelegationShare(object, signer, meta);
        return;
      }

      // Named-federation messages (group wallets): namespace = federation id,
      // trusted only by the verified frame author.
      if (require('@fabric/core/types/federation').isMessage(body)) {
        if (ev.signer && typeof handlers.onFederationMessage === 'function') {
          handlers.onFederationMessage(body, ev.signer, meta);
        }
        return;
      }

      // Market fraud proofs are self-verifying bundles (core `types/witness`):
      // namespace-independent, local reputation only.
      if (appType === 'FraudProof' && typeof handlers.onFraudProof === 'function') {
        handlers.onFraudProof(object, signer, meta);
        return;
      }
      if ((appType === 'AvailabilityChallenge') && typeof handlers.onAvailabilityChallenge === 'function') {
        handlers.onAvailabilityChallenge(object, signer, meta);
        return;
      }
      if (typeof appType === 'string' && appType.startsWith('Channel') && typeof handlers.onChannelMessage === 'function') {
        handlers.onChannelMessage(object, signer, meta);
        return;
      }
      if (appType === 'WatchtowerAppointment' && typeof handlers.onWatchtowerAppointment === 'function') {
        handlers.onWatchtowerAppointment(object, signer, meta);
        return;
      }

      const knownGroup = typeof handlers.isKnownGroupContract === 'function'
        ? handlers.isKnownGroupContract(contract)
        : false;
      if (!knownGroup && !isGroupMessageType(appType) && !groupVoice.isVoiceType(appType)) return;

      if (groupVoice.isVoiceType(appType) && typeof handlers.onGroupVoice === 'function') {
        handlers.onGroupVoice(appType, object, signer, meta);
      } else if (/^ChatSync/.test(appType || '') && typeof handlers.onChatSync === 'function') {
        handlers.onChatSync(appType, object, signer, meta);
      } else if (appType === CONTRACT_BODY_TYPES.GroupChat && typeof handlers.onGroupChat === 'function') {
        handlers.onGroupChat(object, signer, meta);
      } else if ((appType === CONTRACT_BODY_TYPES.MessageReceipt || appType === 'MessageReceipt') &&
        typeof handlers.onMessageReceipt === 'function') {
        handlers.onMessageReceipt(object, signer, meta);
      } else if ((appType === CONTRACT_BODY_TYPES.MessageReceived || appType === 'MessageReceived') &&
        typeof handlers.onMessageReceived === 'function') {
        handlers.onMessageReceived(object, signer, meta);
      } else if (appType === CONTRACT_BODY_TYPES.GroupChange && typeof handlers.onGroupChange === 'function') {
        handlers.onGroupChange(object, signer, meta);
      } else if ((appType === CONTRACT_BODY_TYPES.GroupChangeProposal || appType === 'GroupChangeProposal') &&
        typeof handlers.onGroupChangeProposal === 'function') {
        handlers.onGroupChangeProposal(object, signer, meta);
      } else if ((appType === CONTRACT_BODY_TYPES.GroupChangeVote || appType === 'GroupChangeVote') &&
        typeof handlers.onGroupChangeVote === 'function') {
        handlers.onGroupChangeVote(object, signer, meta);
      } else if (appType === CONTRACT_BODY_TYPES.GroupShare && typeof handlers.onGroupShare === 'function') {
        handlers.onGroupShare(object, signer, meta);
      } else if (appType === CONTRACT_BODY_TYPES.GroupActivityTree && typeof handlers.onGroupActivityTree === 'function') {
        handlers.onGroupActivityTree(object, signer, meta);
      } else if ((appType === CONTRACT_BODY_TYPES.GroupJournalRequest || appType === 'GroupJournalRequest') &&
        typeof handlers.onGroupJournalRequest === 'function') {
        handlers.onGroupJournalRequest(object, signer, meta);
      } else if ((appType === CONTRACT_BODY_TYPES.GroupJournalBatch || appType === 'GroupJournalBatch') &&
        typeof handlers.onGroupJournalBatch === 'function') {
        handlers.onGroupJournalBatch(object, signer, meta);
      } else if ((appType === CONTRACT_BODY_TYPES.GroupStateJournal || appType === 'GroupStateJournal') &&
        typeof handlers.onGroupStateJournal === 'function') {
        handlers.onGroupStateJournal(object, signer, meta);
      } else if (appType === CONTRACT_BODY_TYPES.FederationContractInvite && typeof handlers.onFederationInvite === 'function') {
        handlers.onFederationInvite(object, signer, meta);
      } else if (appType === CONTRACT_BODY_TYPES.FederationContractInviteResponse && typeof handlers.onFederationInviteResponse === 'function') {
        handlers.onFederationInviteResponse(object, signer, meta);
      } else if ((appType === CONTRACT_BODY_TYPES.GroupDataShare || appType === 'GroupDataShare') &&
        typeof handlers.onGroupDataShare === 'function') {
        handlers.onGroupDataShare(object, signer, meta);
      } else if ((appType === CONTRACT_BODY_TYPES.DiscordCatalogShare || appType === 'DiscordCatalogShare') &&
        typeof handlers.onDiscordCatalogShare === 'function') {
        handlers.onDiscordCatalogShare(object, signer, meta);
      }
    } catch (e) {
      peer.emit('warning', `[FABRIC:GOON] contract message handler error (${appType}): ${(e && e.message) || e}`);
    }
  });

  peer.on('contract:proposal', (ev) => {
    if (!ev || String(ev.contract) !== goonId) return;
    if (typeof handlers.onProposal !== 'function') return;
    try {
      handlers.onProposal(ev.payload, ev.signer || null, { origin: ev.origin });
    } catch (e) {
      peer.emit('warning', `[FABRIC:GOON] contract proposal handler error: ${(e && e.message) || e}`);
    }
  });

  peer.on('inventory', (ev) => {
    if (typeof handlers.onInventoryRequest !== 'function') return;
    try {
      handlers.onInventoryRequest(Object.assign({}, ev || {}, { peer }));
    } catch (e) {
      peer.emit('warning', `[FABRIC:GOON] inventory request handler error: ${(e && e.message) || e}`);
    }
  });

  peer.on('inventoryResponse', (ev) => {
    if (typeof handlers.onInventoryResponse !== 'function') return;
    try {
      handlers.onInventoryResponse(Object.assign({}, ev || {}, { peer }));
    } catch (e) {
      peer.emit('warning', `[FABRIC:GOON] inventory response handler error: ${(e && e.message) || e}`);
    }
  });

  peer.on('documentReceived', (ev) => {
    if (typeof handlers.onDocumentReceived !== 'function') return;
    try {
      handlers.onDocumentReceived(Object.assign({}, ev || {}, { peer }));
    } catch (e) {
      peer.emit('warning', `[FABRIC:GOON] documentReceived handler error: ${(e && e.message) || e}`);
    }
  });

  return peer;
}

class FabricNetwork extends EventEmitter {
  /**
   * @param {Object} [settings]
   */
  constructor (settings = {}) {
    super();
    this.settings = Object.assign({
      enable: true,
      listen: true,
      port: 7777,
      interface: '0.0.0.0',
      peers: DEFAULT_SEEDS.slice(),
      peersDb: null,
      relayAppMessages: false,
      networking: true,
      reconnectToKnownPeers: false,
      listenPortAttempts: 20,
      maxPeers: DEFAULT_MAX_PEERS,
      advertiseHost: null,
      ownHosts: null,
      broadcastPeering: false,
      // Rendezvous nodes (host:port) named in our peering offers: peers we keep
      // sessions with that relay mesh messages, so a node without a public host
      // can still be announced and reached through them.
      rendezvous: DEFAULT_RENDEZVOUS.slice(),
      messageLog: null,
      messageLogCapacity: undefined
    }, settings);
    this._identity = null;
    this._peer = null;
    this._starting = null;
    this._handlers = null;
    /** Locally known group Federation contract ids. */
    /** @type {Set} */
    this._groupContractIds = new Set();
    this._redials = new Map();
    this._slotFillTimer = null;
    this._lastPeeringOfferAt = 0;
    this._outboundMessageTip = null;
    this._messageLog = settings.messageLog || createFabricMessageLog({
      capacity: settings.messageLogCapacity
    });
  }

  static get DEFAULT_SEED () { return DEFAULT_SEED; }
  static get DEFAULT_SEEDS () { return DEFAULT_SEEDS.slice(); }
  static isNetworkHubAddress (v) { return isNetworkHubAddress(v); }
  static isLoopbackFabricAddress (v) { return isLoopbackFabricAddress(v); }
  static sanitizeRendezvousList (list) { return sanitizeRendezvousList(list); }
  static get DEFAULT_RENDEZVOUS () { return DEFAULT_RENDEZVOUS; }
  static isSelfFabricAddress (v, listenPort, opts) { return isSelfFabricAddress(v, listenPort, opts); }
  static collectOwnFabricHosts (opts) { return collectOwnFabricHosts(opts); }
  static canonicalizeFabricPeerDial (v, listenPort, opts) {
    return canonicalizeFabricPeerDial(v, listenPort, opts);
  }
  static isFabricAddress (v) { return isFabricAddress(v); }
  static normalizeFabricAddress (v, opts) { return normalizeFabricAddress(v, opts); }
  static attachAppHandlers (peer, handlers, opts) { return attachAppHandlers(peer, handlers, opts); }

  /** Whether the Peer is up and has identity key material. */
  get ready () {
    return !!(this._peer && this._identity && this._peer.key);
  }

  get peer () { return this._peer; }

  setIdentity (identity) {
    this._identity = identity || null;
  }

  setHandlers (handlers) {
    this._handlers = handlers || null;
  }

  /**
   * Register (or forget) a group Federation contract id for ingest routing.
   * @param {string} contractId
   * @param {boolean} [known=true]
   */
  setGroupContractKnown (contractId, known = true) {
    const id = String(contractId || '').trim();
    if (!id) return;
    if (known) this._groupContractIds.add(id);
    else this._groupContractIds.delete(id);
  }

  /** Replace the known group-contract id set (e.g. after loading groups). */
  setKnownGroupContracts (ids) {
    this._groupContractIds = new Set(
      (Array.isArray(ids) ? ids : []).map((x) => String(x || '').trim()).filter(Boolean)
    );
  }

  setPeers (addresses) {
    // Caller (LiveRelay) already excludes self-loop addresses. Loopback to a
    // *different* port is valid (local hub peer in tests / LAN relays).
    const list = (Array.isArray(addresses) ? addresses : [])
      .map((a) => normalizeFabricAddress(a, { migrate: true }))
      .filter(Boolean);
    const prev = new Set(this.settings.peers || []);
    this.settings.peers = list;
    if (this._peer && typeof this._peer._connect === 'function') {
      for (const addr of list) {
        if (prev.has(addr)) continue;
        if (this._peer.connections && this._peer.connections[addr]) continue;
        try {
          this._peer._upsertPeerRegistry(addr, { address: addr });
          this._peer._connect(addr);
        } catch (e) {
          this.emit('warning', `connect ${addr}: ${(e && e.message) || e}`);
        }
      }
      this.redialPeers({ now: true });
    }
  }

  /** Is this configured peer connected, by its address or by the player behind it? */
  _isPeerConnected (address) {
    const ids = this._peer._addressToId || {};
    const known = ids[address];
    return Object.keys(this._peer.connections || {}).some((id) => (
      FabricNetwork.connectionMatchesAddress(id, address) || (known && ids[id] === known)
    ));
  }

  /**
   * Dial configured peers whose connection dropped. Each failed try doubles the
   * wait, up to two minutes; `now` tries the network hubs without waiting.
   * @param {Object} [opts]
   * @param {boolean} [opts.now]
   */
  redialPeers (opts = {}) {
    const peer = this._peer;
    if (!peer || typeof peer._connect !== 'function') return;
    const time = Date.now();
    for (const address of this.settings.peers || []) {
      if (this._isPeerConnected(address)) {
        this._redials.delete(address);
        continue;
      }
      if (peer._outboundDialTargets && peer._outboundDialTargets.has(address)) continue;
      const row = this._redials.get(address) || { tries: 0, at: 0 };
      if (opts.now ? !isNetworkHubAddress(address) : time < row.at) continue;
      this._redials.set(address, { tries: row.tries + 1, at: time + Math.min(120000, REDIAL_MS * 2 ** row.tries) });
      try {
        peer._upsertPeerRegistry(address, { address });
        peer._connect(address);
      } catch (e) {
        this.emit('warning', `reconnect ${address}: ${(e && e.message) || e}`);
      }
    }
  }

  status () {
    const peer = this._peer;
    const connectionIds = peer && peer.connections ? Object.keys(peer.connections) : [];
    const log = this._messageLog && typeof this._messageLog.status === 'function'
      ? this._messageLog.status()
      : null;
    return {
      enable: this.settings.enable !== false,
      listening: !!(peer && this.settings.listen),
      fabricListenPort: peer ? peer.settings.port : this.settings.port,
      fabricPeerId: peer && peer.key ? peer.key.pubkey : (this._identity && this._identity.pubkey) || null,
      fabricConnected: connectionIds.length,
      fabricConnections: connectionIds.slice(),
      fabricPeers: (this.settings.peers || []).slice(),
      ready: this.ready,
      groupContracts: this._groupContractIds.size,
      messageLog: log
    };
  }

  /** Shared Fabric wire-message ring buffer (advanced UI). */
  get messageLog () {
    return this._messageLog;
  }

  /**
   * Record a Fabric AMP Message (instance or wire buffer) in the advanced log.
   * @param {'in'|'out'} direction
   * @param {object|Buffer} messageOrBuffer
   * @param {Object} [meta]
   * @param {string|null} [meta.peer]
   * @param {string|null} [meta.via]
   */
  recordMessage (direction, messageOrBuffer, meta = {}) {
    if (!this._messageLog) return null;
    try {
      const summary = Buffer.isBuffer(messageOrBuffer)
        ? summarizeBuffer(messageOrBuffer, { direction, peer: meta.peer || null, via: meta.via || null })
        : summarizeMessage(messageOrBuffer, { direction, peer: meta.peer || null, via: meta.via || null });
      if (!summary) return null;
      logFabricWire(summary);
      return this._messageLog.append(summary);
    } catch (_) {
      return null;
    }
  }

  _attachMessageLog (peer) {
    if (!peer || typeof peer._handleFabricMessage !== 'function' || peer._goonMessageLogAttached) return;
    peer._goonMessageLogAttached = true;
    const orig = peer._handleFabricMessage.bind(peer);
    const self = this;
    peer._handleFabricMessage = function (buffer, origin = null, socket = null) {
      const peerName = origin && (origin.name != null ? origin.name : origin);
      self.recordMessage('in', buffer, {
        peer: peerName != null ? String(peerName) : null,
        via: 'peer'
      });
      return orig(buffer, origin, socket);
    };
  }

  /** Connected Fabric addresses (connection map keys, typically host:port). */
  connectedAddresses () {
    return this.status().fabricConnections || [];
  }

  /**
   * True when `connectionId` matches a roster address (exact or host match).
   * @param {string} connectionId
   * @param {string} rosterAddress
   */
  static connectionMatchesAddress (connectionId, rosterAddress) {
    const id = String(connectionId || '').toLowerCase();
    const addr = String(rosterAddress || '').toLowerCase();
    if (!id || !addr) return false;
    if (id === addr) return true;
    const host = addr.split(':')[0];
    if (host && (id === host || id.startsWith(host + ':'))) return true;
    return false;
  }

  _signMessage (vectorType, body, opts = {}) {
    const Message = require('@fabric/core/types/message');
    const { keyFromIdentity } = require('../functions/identity');
    const key = opts.key
      || (this._peer && this._peer.key)
      || (this._identity ? keyFromIdentity(this._identity) : null);
    if (!key) throw new Error('signing key required (unlock identity)');
    // Peers drop JSON bodies of these types; they travel as typed fields.
    const msg = Message.LEGACY_BODY_TYPES.includes(Message.canonicalTypeName(vectorType))
      ? Message.fromLegacyBody(vectorType, typeof body === 'string' ? JSON.parse(body) : body)
      : Message.fromVector([vectorType, typeof body === 'string' ? body : JSON.stringify(body)]);
    const skip = opts.chain === false || FabricNetwork.skipsParentChain(vectorType);
    let parent = opts.parent;
    if (parent == null && !skip) {
      parent = this._outboundMessageTip || Message.ZERO_PARENT;
    }
    if (parent != null) Message.setMessageParent(msg, parent);
    msg.signWithKey(key);
    if (!skip) this._outboundMessageTip = msg.id;
    return msg;
  }

  /**
   * Sign a Message and optionally relay to peers. Sign-only works with an
   * unlocked identity even when the peer is not listening yet.
   * @param {string} vectorType
   * @param {object|string} body
   * @param {Object} [opts]
   * @param {string[]} [opts.to]
   * @param {boolean} [opts.relay]
   * @param {object} [opts.key]
   */
  _signAndRelay (vectorType, body, opts = {}) {
    const msg = this._signMessage(vectorType, body, opts);
    const shouldRelay = opts.relay !== false;
    this.recordMessage('out', msg, {
      via: shouldRelay && this.ready ? 'relay' : 'local',
      peer: Array.isArray(opts.to) && opts.to.length ? opts.to.join(',') : null
    });
    if (!shouldRelay) return msg;
    if (!this.ready) return msg;
    const peer = this._peer;
    const buf = msg.toBuffer();
    const targets = Array.isArray(opts.to) ? opts.to.map((a) => String(a).trim()).filter(Boolean) : null;
    if (!targets || !targets.length) {
      peer.relayFrom(null, msg);
      return msg;
    }
    for (const id of Object.keys(peer.connections || {})) {
      const hit = targets.some((addr) => FabricNetwork.connectionMatchesAddress(id, addr));
      if (hit && peer.connections[id] && typeof peer.connections[id]._writeFabric === 'function') {
        peer.connections[id]._writeFabric(buf);
      }
    }
    return msg;
  }

  /**
   * Sign a CONTRACT_MESSAGE without requiring peer ready (clipboard / share).
   * @param {string} contractId
   * @param {string} type
   * @param {object} object
   * @param {Object} [opts]
   * @param {boolean} [opts.relay]
   */
  signContractMessage (contractId, type, object, opts = {}) {
    const pubkey = this._identity && this._identity.pubkey;
    if (!pubkey) throw new Error('identity required');
    const contract = String(contractId || '').trim();
    if (!contract) throw new Error('contract id required');
    const body = {
      contract,
      type,
      actor: { publicKey: pubkey, id: pubkey },
      object
    };
    const msg = this._signMessage(OUTER.CONTRACT_MESSAGE, body, opts);
    this.recordMessage('out', msg, { via: 'local' });
    return msg;
  }

  /**
   * Relay an already-signed AMP Message (same bytes as a clipboard `fabric:` clip).
   * Does not re-sign. Used so mesh GroupOffer / FederationContractInvite frames
   * are bit-identical to Import… paste.
   * @param {object} message Fabric Message
   * @param {Object} [opts]
   * @param {string[]} [opts.to]
   * @param {boolean} [opts.relay]
   * @param {boolean} [opts.record] When false, skip a second message-log row
   * @returns {object} message
   */
  relaySignedMessage (message, opts = {}) {
    if (!message || typeof message.toBuffer !== 'function') {
      throw new Error('Fabric Message required');
    }
    const shouldRelay = opts.relay !== false;
    if (opts.record !== false) {
      this.recordMessage('out', message, {
        via: shouldRelay && this.ready ? 'relay' : 'local',
        peer: Array.isArray(opts.to) && opts.to.length ? opts.to.join(',') : null
      });
    }
    if (!shouldRelay) return message;
    if (!this.ready) {
      if (opts.requireReady) this._requireReady();
      return message;
    }
    const peer = this._peer;
    const buf = message.toBuffer();
    const targets = Array.isArray(opts.to) ? opts.to.map((a) => String(a).trim()).filter(Boolean) : null;
    if (!targets || !targets.length) {
      peer.relayFrom(null, message);
      return message;
    }
    for (const id of Object.keys(peer.connections || {})) {
      const hit = targets.some((addr) => FabricNetwork.connectionMatchesAddress(id, addr));
      if (hit && peer.connections[id] && typeof peer.connections[id]._writeFabric === 'function') {
        peer.connections[id]._writeFabric(buf);
      }
    }
    return message;
  }

  /**
   * Encode a signed Message as a `fabric:` share.
   * @param {object} message
   * @returns {{ message: object, buffer: Buffer, messageHex: string, protocolUrl: string }}
   */
  encodeOpaqueMessage (message) {
    const { buildOpaqueFabricUrl } = require('../functions/groupShareMessage');
    if (!message || typeof message.toBuffer !== 'function') {
      throw new Error('Fabric Message required');
    }
    const buffer = message.toBuffer();
    return {
      message,
      buffer,
      messageHex: buffer.toString('hex'),
      protocolUrl: buildOpaqueFabricUrl(buffer)
    };
  }

  async start () {
    if (this.settings.enable === false) return this;
    if (!this._identity) throw new Error('FabricNetwork.start requires an unlocked identity');
    if (this._peer) return this;
    if (this._starting) return this._starting;

    this._starting = this._startInner().finally(() => { this._starting = null; });
    return this._starting;
  }

  _forward (name, ...args) {
    if (this._handlers && typeof this._handlers[name] === 'function') {
      this._handlers[name](...args);
    }
  }

  async _startInner () {
    const Peer = require('@fabric/core/types/peer');
    const { masterKeyFromIdentity } = require('../functions/identity');
    // Peer derives the account's Fabric identity key (m/44'/F'/n'/0/0) from
    // the HD master xprv, the account index, and the network.
    const master = masterKeyFromIdentity(this._identity);
    const account = Number.isInteger(this._identity.account) ? this._identity.account : 0;

    const peersDb = this.settings.peersDb != null
      ? this.settings.peersDb
      : null;

    const maxPeers = Number(this.settings.maxPeers) > 0
      ? Number(this.settings.maxPeers)
      : DEFAULT_MAX_PEERS;
    const peer = new Peer({
      listen: this.settings.listen !== false,
      port: Number(this.settings.port) || 7777,
      interface: this.settings.interface || '0.0.0.0',
      peers: (this.settings.peers || []).slice(),
      peersDb,
      networking: this.settings.networking !== false,
      reconnectToKnownPeers: this.settings.reconnectToKnownPeers === true,
      listenPortAttempts: this.settings.listenPortAttempts || 20,
      key: { xprv: master.xprv, account },
      network: this._identity.network || 'regtest',
      upnp: false,
      constraints: {
        peers: { max: maxPeers }
      }
    });
    this._wrapPeeringCandidateEnqueue(peer);
    this._wrapPeerConnect(peer);

    peer.on('error', (e) => this.emit('error', e));
    peer.on('warning', (m) => this.emit('warning', m));
    peer.on('log', (m) => this.emit('log', m));
    peer.on('ready', (info) => this.emit('ready', info));
    peer.on('connections:open', (ev) => {
      this.emit('connections:open', ev);
      const n = Object.keys((this._peer && this._peer.connections) || {}).length;
      const addr = ev && (ev.address || ev.id);
      logFabricPeer('open', (addr || '') + ` (${n} connected)`);
    });
    peer.on('connections:close', (ev) => {
      this.emit('connections:close', ev);
      const n = Object.keys((this._peer && this._peer.connections) || {}).length;
      const addr = ev && (ev.address || ev.id);
      logFabricPeer('close', (addr || '') + ` (${n} connected)`);
    });
    peer.on('peer:self', (ev) => {
      this.emit('peer:self', ev);
      const addr = ev && ev.address;
      if (addr) {
        this.emit('warning',
          `[STAR-CITIZEN] fabric self-session at ${addr}: ${(ev && ev.reason) || 'own key'}`);
      }
    });
    this._attachMessageLog(peer);

    this._rawInbound = new Set();
    this._stoppingPeer = false;
    if (peer.server && typeof peer.server.on === 'function') {
      peer.server.on('connection', (sock) => {
        if (this._stoppingPeer) { try { sock.destroy(); } catch (_) { /* closing */ } return; }
        this._rawInbound.add(sock);
        sock.on('close', () => this._rawInbound.delete(sock));
      });
    }

    const self = this;
    attachAppHandlers(peer, {
      isKnownGroupContract: (id) => self._groupContractIds.has(String(id)),
      onMissionCreated: (object, source, meta) => {
        this.emit('missionCreated', { object, source, meta });
        this._forward('onMissionCreated', object, source, meta);
      },
      onMissionBroadcast: (object, source, meta) => {
        this.emit('missionBroadcast', { object, source, meta });
        this._forward('onMissionBroadcast', object, source, meta);
      },
      onMissionClaim: (object, source, meta) => {
        this.emit('missionClaim', { object, source, meta });
        this._forward('onMissionClaim', object, source, meta);
      },
      onMissionClaimDecision: (object, source, meta) => {
        this.emit('missionClaimDecision', { object, source, meta });
        this._forward('onMissionClaimDecision', object, source, meta);
      },
      onMissionApplication: (object, source, meta) => {
        this.emit('missionApplication', { object, source, meta });
        this._forward('onMissionApplication', object, source, meta);
      },
      onMissionApplicationDecision: (object, source, meta) => {
        this.emit('missionApplicationDecision', { object, source, meta });
        this._forward('onMissionApplicationDecision', object, source, meta);
      },
      onEventBatch: (object, source, meta) => {
        this.emit('eventBatch', { object, source, meta });
        this._forward('onEventBatch', object, source, meta);
      },
      onGameStateSnapshot: (object, source, meta) => {
        this.emit('gameStateSnapshot', { object, source, meta });
        this._forward('onGameStateSnapshot', object, source, meta);
      },
      onChat: (msg, source, meta) => {
        this.emit('chat', { msg, source, meta });
        this._forward('onChat', msg, source, meta);
      },
      onPeerAlias: (ev, source, meta) => {
        this.emit('peerAlias', { ev, source, meta });
        this._forward('onPeerAlias', ev, source, meta);
      },
      onPeerProfile: (object, source, meta) => {
        this.emit('peerProfile', { object, source, meta });
        this._forward('onPeerProfile', object, source, meta);
      },
      onFleetShare: (object, source, meta) => {
        this.emit('fleetShare', { object, source, meta });
        this._forward('onFleetShare', object, source, meta);
      },
      onPeerPresence: (object, source, meta) => {
        this.emit('peerPresence', { object, source, meta });
        this._forward('onPeerPresence', object, source, meta);
      },
      onDirectChat: (object, source, meta) => {
        this.emit('directChat', { object, source, meta });
        this._forward('onDirectChat', object, source, meta);
      },
      onProposal: (payload, source, meta) => {
        this.emit('contractProposal', { payload, source, meta });
        this._forward('onProposal', payload, source, meta);
      },
      onGroupContractPublish: (object, source, meta) => {
        const id = (meta && meta.contract) || groupContractId(object);
        this.setGroupContractKnown(id, true);
        this.emit('groupContractPublish', { object, source, meta, contractId: id });
        this._forward('onGroupContractPublish', object, source, meta);
      },
      onGroupChat: (object, source, meta) => {
        this.emit('groupChat', { object, source, meta });
        this._forward('onGroupChat', object, source, meta);
      },
      onGroupVoice: (type, object, source, meta) => {
        this.emit('groupVoice', { type, object, source, meta });
        this._forward('onGroupVoice', type, object, source, meta);
      },
      onChatSync: (type, object, source, meta) => {
        this._forward('onChatSync', type, object, source, meta);
      },
      onMessageReceipt: (object, source, meta) => {
        this.emit('messageReceipt', { object, source, meta });
        this._forward('onMessageReceipt', object, source, meta);
      },
      onMessageReceived: (object, source, meta) => {
        this.emit('messageReceived', { object, source, meta });
        this._forward('onMessageReceived', object, source, meta);
      },
      onGroupChange: (object, source, meta) => {
        this.emit('groupChange', { object, source, meta });
        this._forward('onGroupChange', object, source, meta);
      },
      onGroupChangeProposal: (object, source, meta) => {
        this.emit('groupChangeProposal', { object, source, meta });
        this._forward('onGroupChangeProposal', object, source, meta);
      },
      onGroupChangeVote: (object, source, meta) => {
        this.emit('groupChangeVote', { object, source, meta });
        this._forward('onGroupChangeVote', object, source, meta);
      },
      onGroupShare: (object, source, meta) => {
        this.emit('groupShare', { object, source, meta });
        this._forward('onGroupShare', object, source, meta);
      },
      onGroupJournalRequest: (object, source, meta) => {
        this.emit('groupJournalRequest', { object, source, meta });
        this._forward('onGroupJournalRequest', object, source, meta);
      },
      onGroupJournalBatch: (object, source, meta) => {
        this.emit('groupJournalBatch', { object, source, meta });
        this._forward('onGroupJournalBatch', object, source, meta);
      },
      onGroupStateJournal: (object, source, meta) => {
        this.emit('groupStateJournal', { object, source, meta });
        this._forward('onGroupStateJournal', object, source, meta);
      },
      onFederationInvite: (object, source, meta) => {
        this.emit('federationInvite', { object, source, meta });
        this._forward('onFederationInvite', object, source, meta);
      },
      onFederationInviteResponse: (object, source, meta) => {
        this.emit('federationInviteResponse', { object, source, meta });
        this._forward('onFederationInviteResponse', object, source, meta);
      },
      onDelegationShare: (object, source, meta) => {
        this.emit('delegationShare', { object, source, meta });
        this._forward('onDelegationShare', object, source, meta);
      },
      onDeviceDataShare: (object, source, meta) => {
        this.emit('deviceDataShare', { object, source, meta });
        this._forward('onDeviceDataShare', object, source, meta);
      },
      onFederationMessage: (body, signer, meta) => {
        this._forward('onFederationMessage', body, signer, meta);
      },
      onInventoryRequest: (ev) => {
        this.emit('inventoryRequest', ev);
        this._forward('onInventoryRequest', ev);
      },
      onInventoryResponse: (ev) => {
        this.emit('inventoryResponse', ev);
        this._forward('onInventoryResponse', ev);
      },
      onDocumentReceived: (ev) => {
        this.emit('documentReceived', ev);
        this._forward('onDocumentReceived', ev);
      }
    });

    peer.on('connections:open', () => {
      try { this.publishContract(); } catch (_) { /* not ready / no peers yet */ }
      this.fillPeerSlots();
      this.emit('connections:open');
    });
    peer.on('connections:close', () => {
      this.fillPeerSlots();
      this.maybePublishPeeringOffer();
    });

    // Core enqueues P2P_PEERING_OFFER candidates but does not always dial; we
    // drain slots and surface gossip addresses for roster discovery.
    peer.on('peeringOffer', (ev) => {
      this._ingestPeeringEvent(ev, 'offer');
    });
    peer.on('peeringGossip', (ev) => {
      this._ingestPeeringEvent(ev, 'gossip');
    });

    await peer.start();
    this._peer = peer;
    this._sanitizePeerCandidates(peer);
    this._startSlotFillTimer();
    console.log(`[STAR-CITIZEN] fabric peer listening on ${peer.settings.port} (id ${String(peer.key.pubkey).slice(0, 12)}…)`);
    logFabricPeer('listen', `port=${peer.settings.port} id=${String(peer.key.pubkey).slice(0, 12)}`);
    try { this.publishContract(); } catch (_) { /* best-effort */ }
    this.fillPeerSlots();
    // Opt-in only: do not force on start (broadcastPeering must be on).
    this.maybePublishPeeringOffer();
    return this;
  }

  _startSlotFillTimer () {
    if (this._slotFillTimer) return;
    this._slotFillTimer = setInterval(() => {
      try {
        this.redialPeers();
        this.fillPeerSlots();
        this.maybePublishPeeringOffer();
      } catch (e) {
        this.emit('warning', `slot fill: ${(e && e.message) || e}`);
      }
    }, REDIAL_MS);
    if (this._slotFillTimer.unref) this._slotFillTimer.unref();
  }

  _stopSlotFillTimer () {
    if (this._slotFillTimer) {
      clearInterval(this._slotFillTimer);
      this._slotFillTimer = null;
    }
  }

  _peerDialOpts () {
    return {
      listenPort: Number(this.settings.port) || 7777,
      advertiseHost: this.settings.advertiseHost || null,
      ownHosts: this.settings.ownHosts
    };
  }

  _canonicalizeDial (address) {
    return canonicalizeFabricPeerDial(address, this._peerDialOpts());
  }

  /**
   * Core `Peer.start` / `_fillPeerSlots` call `_connect` with registry keys.
   * Canonicalize so `65.21.231.149:7778` cannot TCP-dial a closed port.
   * @param {object} peer
   * @returns {void}
   */
  _wrapPeerConnect (peer) {
    if (!peer || typeof peer._connect !== 'function') return;
    if (peer._fabricCanonicalConnect) return;
    const orig = peer._connect.bind(peer);
    const self = this;
    peer._connect = function (target) {
      const next = self._canonicalizeDial(target);
      if (!next) return;
      return orig(next);
    };
    peer._fabricCanonicalConnect = true;
  }

  /**
   * Core Peer enqueues gossip itself; wrap so stale `:7778` hubs and self IPs never queue.
   * @param {object} peer
   * @returns {void}
   */
  _wrapPeeringCandidateEnqueue (peer) {
    if (!peer || typeof peer._enqueuePeeringCandidate !== 'function') return;
    if (peer._fabricCanonicalEnqueue) return;
    const orig = peer._enqueuePeeringCandidate.bind(peer);
    const self = this;
    peer._enqueuePeeringCandidate = function (host, port, meta) {
      const next = self._canonicalizeDial(`${host}:${port}`);
      if (!next) return;
      const parts = splitFabricHostPort(next);
      return orig(parts.host, parts.port, meta);
    };
    peer._fabricCanonicalEnqueue = true;
  }

  /**
   * Drop or rewrite candidates already sitting in the Peer queue (peersDb / gossip).
   * @param {object} peer
   * @returns {void}
   */
  _sanitizePeerCandidates (peer) {
    if (!peer || !Array.isArray(peer.candidates)) return;
    const kept = [];
    const keys = new Set();
    for (const c of peer.candidates) {
      const host = c && (c.object ? c.object.host : c.host);
      const port = c && (c.object ? c.object.port : c.port);
      const next = this._canonicalizeDial(`${host}:${port}`);
      if (!next) continue;
      const parts = splitFabricHostPort(next);
      const key = `${parts.host}:${parts.port}`;
      if (keys.has(key)) continue;
      keys.add(key);
      if (c.object) {
        c.object.host = parts.host;
        c.object.port = parts.port;
      } else {
        c.host = parts.host;
        c.port = parts.port;
      }
      kept.push(c);
    }
    peer.candidates = kept;
    if (peer._candidateKeys && typeof peer._candidateKeys.clear === 'function') {
      peer._candidateKeys.clear();
      for (const k of keys) peer._candidateKeys.add(k);
    }
  }

  /**
   * Enqueue host:port from offer/gossip and dial open slots.
   * @param {Object} ev
   * @param {object} [ev.message]
   * @param {'offer'|'gossip'} kind
   */
  _ingestPeeringEvent (ev, kind) {
    const message = ev && ev.message;
    const object = (message && (message.object || message)) || {};
    const offerPubkey = object.pubkey
      ? String(object.pubkey).trim().toLowerCase()
      : (message && message.actor && (message.actor.pubkey || message.actor.publicKey || message.actor.id))
        ? String(message.actor.pubkey || message.actor.publicKey || message.actor.id).trim().toLowerCase()
        : null;
    const myPubkey = this._identity && this._identity.pubkey
      ? String(this._identity.pubkey).trim().toLowerCase().replace(/^0[23]/, '')
      : null;
    const offerPkNorm = offerPubkey
      ? offerPubkey.replace(/^0[23]/, '')
      : null;
    // Pre-dial: peering/gossip already named our key — do not enqueue.
    if (myPubkey && offerPkNorm && myPubkey === offerPkNorm) {
      this.emit('warning',
        `[STAR-CITIZEN] ignoring ${kind} peering candidate: advertised pubkey is our own`);
      this.emit('peer:self', {
        address: object.host && object.port ? `${object.host}:${object.port}` : null,
        reason: `${kind} pubkey is own Fabric key`
      });
      return;
    }
    const addrs = peeringAddressesFromObject(object).map((addr) => {
      return this._canonicalizeDial(addr);
    }).filter(Boolean).filter((addr) => {
      if (isLoopbackFabricAddress(addr) && !this.settings.allowLoopbackDiscovery) return false;
      return true;
    });
    for (const addr of addrs) {
      const parts = splitFabricHostPort(addr);
      if (!parts.host || parts.port == null) continue;
      if (this._peer && typeof this._peer._enqueuePeeringCandidate === 'function') {
        try {
          this._peer._enqueuePeeringCandidate(parts.host, parts.port, { pubkey: offerPubkey });
        } catch (_) { /* ignore */ }
      }
    }
    // An offer without a direct address names rendezvous nodes instead:
    // connect to one so the announcer is reachable through its relay.
    let via = 'direct';
    if (!addrs.length && object.rendezvous && Array.isArray(object.rendezvous.hubs)) {
      const connected = new Set(Object.keys((this._peer && this._peer.connections) || {}));
      const hubs = sanitizeRendezvousList(object.rendezvous.hubs)
        .map((addr) => this._canonicalizeDial(addr))
        .filter(Boolean)
        .filter((addr) => !isLoopbackFabricAddress(addr) || this.settings.allowLoopbackDiscovery);
      const shared = hubs.some((addr) => [...connected].some((c) => FabricNetwork.connectionMatchesAddress(c, addr)));
      if (!shared) {
        for (const addr of hubs.slice(0, 2)) {
          const parts = splitFabricHostPort(addr);
          if (!parts.host || parts.port == null) continue;
          if (this._peer && typeof this._peer._enqueuePeeringCandidate === 'function') {
            try { this._peer._enqueuePeeringCandidate(parts.host, parts.port, {}); } catch (_) { /* ignore */ }
          }
        }
      }
      if (hubs.length) { addrs.push(...hubs); via = 'rendezvous'; }
    }
    this.fillPeerSlots();
    if (addrs.length) {
      logFabricPeer(kind, addrs.join(', '));
      const payload = {
        addresses: addrs,
        kind,
        origin: ev && ev.origin,
        pubkey: offerPubkey,
        peering: object.peering ? String(object.peering).trim() : null,
        via
      };
      this.emit('peeringCandidate', payload);
      this._forward('onPeeringCandidate', payload);
    }
  }

  /**
   * Dial queued peering candidates into open connection slots.
   * @returns {number} remaining candidate count
   */
  fillPeerSlots () {
    const peer = this._peer;
    if (!peer || typeof peer._fillPeerSlots !== 'function') return 0;
    this._sanitizePeerCandidates(peer);
    try { peer._fillPeerSlots(); } catch (e) {
      this.emit('warning', `fillPeerSlots: ${(e && e.message) || e}`);
    }
    return Array.isArray(peer.candidates) ? peer.candidates.length : 0;
  }

  /**
   * TCP-dial cluster siblings from `account.peers` (LAN / advertise). Skips
   * self, loopback (unless allowed), and network hubs. WebRTC is a browser
   * Bridge path — this Node Peer does not signal Hub WebRTC.
   * @param {string[]} addresses
   * @param {Object} [meta]
   * @param {string} [meta.pubkey]
   * @param {boolean} [meta.allowLoopback]
   * @returns {string[]} queued `host:port`
   */
  dialClusterCandidates (addresses, meta = {}) {
    if (!this._peer || typeof this._peer._enqueuePeeringCandidate !== 'function') {
      return [];
    }
    const allowLoopback = meta.allowLoopback === true ||
      this.settings.allowLoopbackDiscovery === true;
    const queued = [];
    const seen = new Set();
    for (const raw of addresses || []) {
      const address = this._canonicalizeDial(raw);
      if (!address || seen.has(address)) continue;
      if (isLoopbackFabricAddress(address) && !allowLoopback) continue;
      if (isNetworkHubAddress(address)) continue;
      const parts = splitFabricHostPort(address);
      if (!parts.host || parts.port == null) continue;
      try {
        this._peer._enqueuePeeringCandidate(parts.host, parts.port, {
          pubkey: meta.pubkey || null,
          cluster: true
        });
        seen.add(address);
        queued.push(address);
      } catch (_) { /* ignore one */ }
    }
    this.fillPeerSlots();
    if (queued.length) {
      this.emit('cluster:dial', {
        addresses: queued,
        pubkey: meta.pubkey || null
      });
      const pk = meta.pubkey ? String(meta.pubkey).slice(0, 12) : '';
      logFabricPeer('dial', queued.join(', ') + (pk ? ` pubkey=${pk}` : ''));
    }
    return queued;
  }

  /**
   * When under capacity and opt-in broadcast is on, publish P2P_PEERING_OFFER
   * so hubs / peers can gossip this node into open slots. With a public
   * advertise host the offer carries it (dial directly); without one it names
   * only the rendezvous nodes this node holds sessions with, and receivers
   * connect to one of those to reach it through the mesh relay.
   * @param {Object} [opts]
   * @param {boolean} [opts.force] Skip throttle and the broadcastPeering gate
   *   (Announce now). Still needs a public host or a rendezvous node.
   */
  maybePublishPeeringOffer (opts = {}) {
    if (!this.ready) return null;
    let host = this.settings.advertiseHost
      ? String(this.settings.advertiseHost).trim()
      : '';
    if (host && isLoopbackFabricAddress(`${host}:1`)) host = '';
    const rendezvous = this.rendezvousNodes();
    if (!host && !rendezvous.length) return null;
    if (!opts.force && this.settings.broadcastPeering !== true) return null;
    const connCount = Object.keys(this._peer.connections || {}).length;
    const maxPeers = Number(this.settings.maxPeers) > 0
      ? Number(this.settings.maxPeers)
      : DEFAULT_MAX_PEERS;
    if (connCount >= maxPeers || connCount === 0) return null;
    const now = Date.now();
    if (!opts.force && (now - (this._lastPeeringOfferAt || 0)) < 30000) return null;
    this._lastPeeringOfferAt = now;
    const port = Number(this._peer.settings.port) || Number(this.settings.port) || 7777;
    const pubkey = this._identity && this._identity.pubkey
      ? String(this._identity.pubkey).trim().toLowerCase()
      : '';
    const dial = host
      ? peeringInfoForGoonCitizen({ pubkey, advertiseHost: host, listenPort: port })
      : { string: null };
    const object = {
      slots: Math.max(1, maxPeers - connCount),
      transport: 'fabric',
      pubkey: pubkey || undefined,
      peering: dial.string || undefined,
      rendezvous: { hubs: rendezvous }
    };
    if (host) Object.assign(object, { host, port });
    const payload = {
      type: 'P2P_PEERING_OFFER',
      actor: { id: pubkey || (this._identity && this._identity.pubkey) },
      object
    };
    try {
      return this._signAndRelay('P2P_PEERING_OFFER', payload);
    } catch (e) {
      this.emit('warning', `peering offer: ${(e && e.message) || e}`);
      return null;
    }
  }

  /**
   * Force one P2P_PEERING_OFFER (Announce now). Requires advertise host.
   * @param {Object} [opts]
   * @param {boolean} [opts.force=true]
   */
  publishPeeringOffer (opts = {}) {
    return this.maybePublishPeeringOffer(Object.assign({ force: true }, opts));
  }

  setAdvertiseHost (host) {
    this.settings.advertiseHost = host || null;
  }

  setBroadcastPeering (on) {
    this.settings.broadcastPeering = on === true;
  }

  /**
   * Rendezvous nodes for our offers (`host:port`): the default hubs plus any
   * roster peer marked as a rendezvous.
   * @param {Array<string>} list
   */
  setRendezvous (list) {
    this.settings.rendezvous = sanitizeRendezvousList(list);
  }

  /** @returns {Array<string>} rendezvous nodes named in offers (never loopback) */
  rendezvousNodes () {
    return sanitizeRendezvousList(this.settings.rendezvous)
      .filter((addr) => !isLoopbackFabricAddress(addr));
  }

  async stop () {
    this._stopSlotFillTimer();
    if (this._starting) {
      try { await this._starting; } catch (_) { /* start failed — nothing to stop */ }
    }
    const peer = this._peer;
    this._peer = null;
    if (!peer) return this;
    this._stoppingPeer = true;
    for (const id of Object.keys(peer.connections || {})) {
      const c = peer.connections[id];
      if (!c) continue;
      try {
        if (c._keepalive) { clearInterval(c._keepalive); c._keepalive = null; }
        if (typeof c.destroy === 'function') c.destroy();
      } catch (_) { /* already torn down */ }
    }
    if (this._rawInbound) {
      for (const sock of this._rawInbound) {
        try { sock.destroy(); } catch (_) { /* already closed */ }
      }
      this._rawInbound.clear();
    }
    try { await peer.stop(); } catch (e) { this.emit('error', e); }
    return this;
  }

  async restart () {
    await this.stop();
    if (this._identity && this.settings.enable !== false) await this.start();
    return this;
  }

  _requireReady () {
    if (!this.ready) throw new Error('Fabric peer is not ready (unlock identity and wait for start)');
    return this._peer;
  }

  publishContract () {
    if (!this.ready) return null;
    return this._signAndRelay(OUTER.CONTRACT_PUBLISH, gooncitizenContractDefinition());
  }

  /**
   * Publish a Group Federation genesis (CONTRACT_PUBLISH).
   * @param {Object} definition From {@link groupContractDefinition}
   */
  publishGroupContract (definition) {
    if (!isGroupContractDefinition(definition)) {
      throw new Error('publishGroupContract requires a GoonCitizenGroup definition');
    }
    const id = groupContractId(definition);
    this.setGroupContractKnown(id, true);
    return this._signAndRelay(OUTER.CONTRACT_PUBLISH, definition);
  }

  /**
   * Publish a chat record as first-class `P2P_CHAT_MESSAGE` (global only on
   * the LiveRelay path; group chat uses {@link #publishGroupChat}).
   * Wire body = raw UTF-8 message text only (no JSON / handle). Author is AMP signature.
   * @param {Object} record ChatManager record
   */
  publishChat (record) {
    if (!record || !record.body || !record.author) throw new Error('chat record required');
    const pubkey = this._identity && this._identity.pubkey;
    // ChatManager stores canonical x-only authors; identity.pubkey is often compressed.
    const { pubkeysMatch } = require('../functions/identity');
    if (pubkey && !pubkeysMatch(record.author, pubkey)) {
      throw new Error('chat author must be local identity');
    }
    return this._signAndRelay(OUTER.P2P_CHAT_MESSAGE, String(record.body));
  }

  /**
   * Broadcast personal nickname as first-class `P2P_PEER_ALIAS` (UTF-8 body).
   * @param {string} nickname
   */
  publishPeerAlias (nickname) {
    const name = String(nickname || '').trim().slice(0, 64);
    if (!name) return null;
    const peer = this._peer;
    if (peer && typeof peer._announceAlias === 'function') {
      peer._announceAlias(name);
      return true;
    }
    return this._signAndRelay('P2P_PEER_ALIAS', name);
  }

  /**
   * Broadcast local social profile under the GoonCitizen contract namespace.
   * @param {object} profile from {@link buildLocalProfile}
   */
  publishPeerProfile (profile) {
    if (!profile || typeof profile !== 'object') return null;
    return this._publishContractMessage(gooncitizenContractId(), PEER_PROFILE_TYPE, {
      nickname: profile.nickname || null,
      bio: profile.bio || null,
      scHandle: profile.scHandle || null,
      updatedAt: profile.updatedAt || new Date().toISOString()
    });
  }

  /**
   * Broadcast a personal Starjump fleet under the GoonCitizen contract.
   * @param {object} shareObject from {@link buildFleetShareObject}
   */
  publishFleetShare (shareObject) {
    if (!shareObject || typeof shareObject !== 'object') throw new Error('FleetShare object required');
    return this._publishContractMessage(gooncitizenContractId(), FLEET_SHARE_TYPE, shareObject);
  }

  /**
   * Broadcast local online presence + current ship under the GoonCitizen contract.
   * @param {object} presenceObject from {@link buildPresenceShareObject}
   */
  publishPeerPresence (presenceObject) {
    if (!presenceObject || typeof presenceObject !== 'object') return null;
    return this._publishContractMessage(gooncitizenContractId(), PRESENCE_TYPE, presenceObject);
  }

  /**
   * Publish a 1:1 DirectChat under the GoonCitizen contract namespace.
   * @param {Object} payload DirectChat fields (`channel`, `peerA`, `peerB`, `author`, `body`, optional `handle` / `ts` / `id`).
   */
  publishDirectChat (payload) {
    if (!payload || !payload.body || !payload.author || !payload.channel) {
      throw new Error('DirectChat payload required');
    }
    return this._publishContractMessage(gooncitizenContractId(), 'DirectChat', Object.assign({}, payload));
  }

  /**
   * Publish an identity note share or update under the GoonCitizen namespace.
   * @param {Object} payload NoteShare / NoteUpdate fields
   */
  publishNoteShare (payload) {
    const type = (payload && (payload.type || payload['@type'])) ||
      CONTRACT_BODY_TYPES.NoteShare || 'NoteShare';
    return this._publishContractMessage(gooncitizenContractId(), type, Object.assign({}, payload));
  }

  /**
   * Relay one identity grant or revoke frame under GoonCitizen.
   * @param {Object} payload
   * @param {string} payload.frame `fabric:` `DELEGATION_GRANT` or `DELEGATION_REVOKE`
   */
  publishDelegationShare (payload) {
    const type = CONTRACT_BODY_TYPES.DelegationShare || 'DelegationShare';
    return this._publishContractMessage(gooncitizenContractId(), type, { frame: String((payload && payload.frame) || '') });
  }

  /**
   * Gossip a cluster-gated account snapshot to linked signers.
   * @param {Object} payload DeviceDataShare fields
   */
  publishDeviceDataShare (payload) {
    const type = CONTRACT_BODY_TYPES.DeviceDataShare || 'DeviceDataShare';
    return this._publishContractMessage(gooncitizenContractId(), type, Object.assign({
      type,
      '@type': type
    }, payload || {}));
  }

  /**
   * Publish pack-typed group data on a Federation contract (chat catalogs /
   * messages, opt-in play times; unknown packs are dropped by receivers).
   * @param {string} contractId
   * @param {Object} payload GroupDataShare fields
   */
  publishGroupDataShare (contractId, payload) {
    const type = CONTRACT_BODY_TYPES.GroupDataShare || 'GroupDataShare';
    return this._publishContractMessage(contractId, type, Object.assign({
      type,
      '@type': type
    }, payload || {}));
  }

  /**
   * Publish a compact Discord guild catalog under a Group Federation contract.
   * Wraps into GroupDataShare (legacy DiscordCatalogShare type is still ingested).
   * @param {string} contractId
   * @param {Object} payload DiscordCatalogShare or GroupDataShare fields
   */
  publishDiscordCatalogShare (contractId, payload) {
    const groupDataSync = require('../functions/groupDataSync');
    const wrapped = groupDataSync.sanitizeShare(payload) ||
      groupDataSync.buildShare({
        groupId: payload && payload.groupId,
        sourceAppId: payload && payload.sourceAppId,
        observedAt: payload && payload.observedAt,
        truncated: payload && payload.truncated,
        packs: [{
          pack: groupDataSync.PACK_DISCORD_CATALOG,
          truncated: payload && payload.truncated,
          payload: { guilds: (payload && payload.guilds) || [] }
        }]
      });
    if (!wrapped) return null;
    return this.publishGroupDataShare(contractId, wrapped);
  }

  /**
   * Look up a peer registry entry by Fabric address (best-effort).
   * @param {string} address
   * @returns {{ id: string|null, alias: string|null, nickname: string|null, address: string|null }|null}
   */
  lookupPeerRegistry (address) {
    const peer = this._peer;
    if (!peer || !address) return null;
    const registry = (peer._state && peer._state.peers) || {};
    const addr = String(address).toLowerCase();
    for (const [id, row] of Object.entries(registry)) {
      if (!row || typeof row !== 'object') continue;
      const rowAddr = String(row.address || '').toLowerCase();
      if (rowAddr && FabricNetwork.connectionMatchesAddress(rowAddr, addr)) {
        return {
          id: row.id || id,
          alias: row.alias || row.nickname || null,
          nickname: row.nickname || row.alias || null,
          address: row.address || null
        };
      }
      if (String(id).toLowerCase() === addr) {
        return {
          id,
          alias: row.alias || row.nickname || null,
          nickname: row.nickname || row.alias || null,
          address: row.address || null
        };
      }
    }
    return null;
  }

  publishMissionCreated (payload) {
    return this._publishContractMessage(gooncitizenContractId(), 'MissionCreated', Object.assign({}, payload));
  }

  publishMissionBroadcast (payload) {
    return this._publishContractMessage(gooncitizenContractId(), 'MissionBroadcast', Object.assign({}, payload));
  }

  publishMissionClaim (payload) {
    const type = CONTRACT_BODY_TYPES.MissionClaim || 'MissionClaim';
    return this._publishContractMessage(gooncitizenContractId(), type, Object.assign({}, payload));
  }

  publishMissionClaimDecision (payload) {
    const type = CONTRACT_BODY_TYPES.MissionClaimDecision || 'MissionClaimDecision';
    return this._publishContractMessage(gooncitizenContractId(), type, Object.assign({}, payload));
  }

  publishMissionApplication (payload) {
    return this._publishContractMessage(gooncitizenContractId(), 'MissionApplication', Object.assign({}, payload));
  }

  publishMissionApplicationDecision (payload) {
    return this._publishContractMessage(gooncitizenContractId(), 'MissionApplicationDecision', Object.assign({}, payload));
  }

  /**
   * Discord bot coordination — inbound user request (GoonCitizen namespace).
   * @param {Object} payload DiscordRequest object
   */
  publishDiscordRequest (payload) {
    const type = CONTRACT_BODY_TYPES.DiscordRequest || 'DiscordRequest';
    return this._publishContractMessage(gooncitizenContractId(), type, Object.assign({}, payload));
  }

  /**
   * Discord bot coordination — exclusive claim (first-wins).
   * @param {Object} payload DiscordClaim object
   */
  publishDiscordClaim (payload) {
    const type = CONTRACT_BODY_TYPES.DiscordClaim || 'DiscordClaim';
    return this._publishContractMessage(gooncitizenContractId(), type, Object.assign({}, payload));
  }

  /**
   * Discord bot coordination — handler outcome / Discord reply record.
   * @param {Object} payload DiscordResponse object
   */
  publishDiscordResponse (payload) {
    const type = CONTRACT_BODY_TYPES.DiscordResponse || 'DiscordResponse';
    return this._publishContractMessage(gooncitizenContractId(), type, Object.assign({}, payload));
  }

  /**
   * Chat `/lookup` coordination — public listing query (GoonCitizen namespace).
   * @param {Object} payload LookupRequest object
   */
  publishLookupRequest (payload) {
    const type = CONTRACT_BODY_TYPES.LookupRequest || 'LookupRequest';
    return this._publishContractMessage(gooncitizenContractId(), type, Object.assign({}, payload));
  }

  /**
   * Chat `/lookup` — exclusive claim (first-wins).
   * @param {Object} payload LookupClaim object
   */
  publishLookupClaim (payload) {
    const type = CONTRACT_BODY_TYPES.LookupClaim || 'LookupClaim';
    return this._publishContractMessage(gooncitizenContractId(), type, Object.assign({}, payload));
  }

  /**
   * Chat `/lookup` — winner's reply payload.
   * @param {Object} payload LookupResponse object
   */
  publishLookupResponse (payload) {
    const type = CONTRACT_BODY_TYPES.LookupResponse || 'LookupResponse';
    return this._publishContractMessage(gooncitizenContractId(), type, Object.assign({}, payload));
  }

  publishEventBatch (events, sentAt = new Date().toISOString(), opts = {}) {
    if (!Array.isArray(events) || !events.length) return null;
    return this._publishContractMessage(gooncitizenContractId(), 'SCEventBatch', { events, sentAt }, opts);
  }

  /**
   * Publish a compact cumulative game-state snapshot for Hub sidechain sync.
   * @param {Object} snapshot from functions/gooncitizenGameState.buildGameStateSnapshot
   * @param {Object} [opts] Optional Fabric addresses; omit to broadcast
   * @param {string[]} [opts.to]
   */
  publishGameStateSnapshot (snapshot, opts = {}) {
    if (!snapshot || typeof snapshot !== 'object') throw new Error('GameStateSnapshot required');
    return this._publishContractMessage(gooncitizenContractId(), 'GameStateSnapshot', Object.assign({}, snapshot), opts);
  }

  /**
   * @param {string} contractId Group Federation contract id
   * @param {Object} payload GroupChat object
   */
  publishGroupChat (contractId, payload) {
    return this._publishContractMessage(contractId, 'GroupChat', Object.assign({}, payload));
  }

  /**
   * Ephemeral group voice: presence, and call setup sealed to one member. Not journaled.
   * @param {string} contractId
   * @param {string} type GroupVoiceJoin | GroupVoiceLeave | GroupVoiceSpeaking | GroupVoiceSignal
   * @param {Object} payload
   */
  publishGroupVoice (contractId, type, payload) {
    const name = String(type || groupVoice.JOIN);
    if (!groupVoice.isVoiceType(name)) throw new Error('unknown group voice type');
    return this._publishContractMessage(contractId, name, Object.assign({ type: name, '@type': name }, payload || {}));
  }

  /**
   * Chat catch-up request or reply. Not journaled.
   * @param {string|null} contractId group contract; null: direct messages
   * @param {string} type ChatSyncRequest | ChatSyncReply
   * @param {Object} payload
   */
  publishChatSync (contractId, type, payload) {
    return this._publishContractMessage(contractId || gooncitizenContractId(), type, Object.assign({ type, '@type': type }, payload));
  }

  /**
   * Phase-1 delivery ACK — Fabric CONTRACT_MESSAGE under the group contract.
   * @param {string} contractId
   * @param {Object} payload { messageId, receivedAt?, chatMessageId? }
   */
  publishMessageReceived (contractId, payload) {
    const type = CONTRACT_BODY_TYPES.MessageReceived || 'MessageReceived';
    return this._publishContractMessage(contractId, type, Object.assign({
      type,
      receivedAt: new Date().toISOString()
    }, payload || {}));
  }

  /**
   * Phase-2 delivery receipt — Fabric CONTRACT_MESSAGE (stored + relayed like GroupChat).
   * @param {string} contractId
   * @param {Object} payload { messageId, receiptAt?, receiptSig?, chatMessageId? }
   * @param {Object} [opts] forwarded to `_publishContractMessage` / `_signAndRelay`
   * @param {boolean} [opts.relay]
   */
  publishMessageReceipt (contractId, payload, opts = {}) {
    const type = CONTRACT_BODY_TYPES.MessageReceipt || 'MessageReceipt';
    return this._publishContractMessage(contractId, type, Object.assign({
      type,
      receiptAt: new Date().toISOString()
    }, payload || {}), opts);
  }

  /**
   * @param {string} contractId
   * @param {Object} payload GroupChange object
   */
  publishGroupChange (contractId, payload) {
    return this._publishContractMessage(contractId, 'GroupChange', Object.assign({}, payload));
  }

  /**
   * @param {string} contractId
   * @param {Object} payload GroupChangeProposal object
   */
  publishGroupChangeProposal (contractId, payload) {
    const type = CONTRACT_BODY_TYPES.GroupChangeProposal || 'GroupChangeProposal';
    return this._publishContractMessage(contractId, type, Object.assign({ type }, payload || {}));
  }

  /**
   * @param {string} contractId
   * @param {Object} payload GroupChangeVote object
   */
  publishGroupChangeVote (contractId, payload) {
    const type = CONTRACT_BODY_TYPES.GroupChangeVote || 'GroupChangeVote';
    return this._publishContractMessage(contractId, type, Object.assign({ type }, payload || {}));
  }

  /**
   * Request missing Statechain journal rows from peers that know this contract.
   * @param {string} contractId
   * @param {Object} [opts]
   * @param {number} [opts.fromClock]
   * @param {string} [opts.groupId]
   */
  publishGroupJournalRequest (contractId, opts = {}) {
    const type = CONTRACT_BODY_TYPES.GroupJournalRequest || 'GroupJournalRequest';
    return this._publishContractMessage(contractId, type, {
      type,
      v: 1,
      contractId: String(contractId),
      groupId: opts.groupId || null,
      fromClock: Math.max(0, Number(opts.fromClock) || 0),
      requestedAt: new Date().toISOString()
    });
  }

  /**
   * Reply with replayable journal entries + tip Schnorr signatures.
   * @param {string} contractId
   * @param {object} batch GroupJournalBatch body
   */
  publishGroupJournalBatch (contractId, batch) {
    const type = CONTRACT_BODY_TYPES.GroupJournalBatch || 'GroupJournalBatch';
    return this._publishContractMessage(
      contractId,
      type,
      Object.assign({ type, v: 1 }, batch || {})
    );
  }

  /**
   * Publish a tip attestation (stateDigest + member Schnorr signatures).
   * @param {string} contractId
   * @param {object} tip GroupStateJournal body
   */
  publishGroupStateJournal (contractId, tip) {
    const type = CONTRACT_BODY_TYPES.GroupStateJournal || 'GroupStateJournal';
    return this._publishContractMessage(
      contractId,
      type,
      Object.assign({ type, v: 1 }, tip || {})
    );
  }

  /**
   * @param {string} contractId
   * @param {Object} payload GroupShare object `{ kind, object, … }`
   */
  publishGroupShare (contractId, payload) {
    return this._publishContractMessage(contractId, 'GroupShare', Object.assign({}, payload));
  }

  /**
   * Publish a Merkle activity tree into a Group Contract namespace.
   * @param {string} contractId
   * @param {Object} payload GroupActivityTree body (root, digests, counts, …)
   */
  publishGroupActivityTree (contractId, payload) {
    return this._publishContractMessage(contractId, 'GroupActivityTree', Object.assign({}, payload));
  }

  /**
   * @param {string} contractId
   * @param {Object} invite FederationContractInvite fields/object
   */
  publishFederationInvite (contractId, invite) {
    const {
      buildFederationContractInvite,
      FEDERATION_CONTRACT_INVITE
    } = require('../functions/federationContractInvite');
    const doc = invite && invite.type === FEDERATION_CONTRACT_INVITE
      ? invite
      : buildFederationContractInvite(Object.assign({ contractId }, invite || {}));
    return this._publishContractMessage(contractId, FEDERATION_CONTRACT_INVITE, doc);
  }

  /**
   * @param {string} contractId
   * @param {Object} response FederationContractInviteResponse fields/object
   */
  publishFederationInviteResponse (contractId, response) {
    const {
      buildFederationContractInviteResponse,
      FEDERATION_CONTRACT_INVITE_RESPONSE
    } = require('../functions/federationContractInvite');
    const doc = response && response.type === FEDERATION_CONTRACT_INVITE_RESPONSE
      ? response
      : buildFederationContractInviteResponse(response || {});
    return this._publishContractMessage(contractId, FEDERATION_CONTRACT_INVITE_RESPONSE, doc);
  }

  publishContractProposal (messages, opts = {}) {
    const pubkey = this._identity && this._identity.pubkey;
    if (!pubkey) throw new Error('identity required');
    if (!Array.isArray(messages) || !messages.length) throw new Error('at least one message is required');
    const { buildContractProposalPayload } = require('@fabric/core/types/contract').proposal;
    const payload = buildContractProposalPayload({
      contractId: gooncitizenContractId(),
      parentChainRoot: opts.parentChainRoot || null,
      messages,
      statePatch: Array.isArray(opts.statePatch) ? opts.statePatch : [],
      psbtProposalBase64: opts.psbtProposalBase64
    });
    if (opts.purpose) payload.purpose = String(opts.purpose);
    return this._signAndRelay(OUTER.CONTRACT_PROPOSAL, payload);
  }

  /**
   * Ask every connected Fabric peer for their published document catalog.
   * Replies arrive as `inventoryResponse` / handler `onInventoryResponse`.
   * @returns {{ requested: number, peers: string[] }}
   */
  requestPeerInventories () {
    const documentOffers = require('../functions/documentOffers');
    return documentOffers.requestConnectedInventories(this._peer);
  }

  /**
   * Reply to `P2P_INVENTORY_REQUEST` with this node's published catalog items.
   * @param {string} originName
   * @param {object[]} items
   * @returns {boolean}
   */
  replyDocumentInventory (originName, items) {
    const documentOffers = require('../functions/documentOffers');
    return documentOffers.replyInventory(this._peer, originName, items);
  }

  _connectionForAddress (peerAddress) {
    const peer = this._peer;
    if (!peer || !peer.connections) return null;
    const want = String(peerAddress || '').trim();
    if (!want) return null;
    const direct = peer.connections[want];
    if (direct && typeof direct._writeFabric === 'function') {
      return { id: want, conn: direct };
    }
    for (const id of Object.keys(peer.connections)) {
      const conn = peer.connections[id];
      if (conn && typeof conn._writeFabric === 'function' &&
        FabricNetwork.connectionMatchesAddress(id, want)) {
        return { id, conn };
      }
    }
    return null;
  }

  /**
   * Push a catalog blob as AMP-sized `P2P_FILE_SEND` frames to one TCP peer.
   * @param {string} peerAddress
   * @param {Buffer} buffer
   * @param {Object} [opts]
   * @param {string} [opts.documentId]
   * @returns {number} frames written
   */
  sendCatalogFile (peerAddress, buffer, opts = {}) {
    const hit = this._connectionForAddress(peerAddress);
    if (!hit) return 0;
    const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer == null ? '' : buffer);
    if (!buf.length) return 0;
    const documentId = String(opts.documentId || '').trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(documentId)) return 0;
    const Document = require('@fabric/core/types/document');
    const key = this._peer && this._peer.key;
    if (!key) return 0;
    const split = Document.split(buf, opts.chunkBytes, documentId);
    let wrote = 0;
    for (const b of split.blobs) {
      const fileObj = {
        name: documentId,
        body: b.bytes.toString('base64'),
        blobIndex: b.index,
        blobTotal: b.total,
        blobHashHex: b.blobHashHex,
        merkleRootHex: split.merkleRootHex,
        contentSha256: split.contentSha256,
        chunkBytes: split.chunkBytes,
        clusterSync: true
      };
      const msg = this._signMessage('P2P_FILE_SEND', JSON.stringify(fileObj), { key });
      this.recordMessage('out', msg, { via: 'local', peer: String(peerAddress) });
      hit.conn._writeFabric(msg.toBuffer());
      wrote += 1;
    }
    return wrote;
  }

  /**
   * Send a catalog blob to every currently connected address in `addresses`.
   * @param {string[]} addresses
   * @param {Buffer} buffer
   * @param {Object} [opts]
   * @returns {number}
   */
  sendCatalogFileToAddresses (addresses, buffer, opts = {}) {
    let wrote = 0;
    const seen = new Set();
    for (const addr of addresses || []) {
      const key = String(addr || '').trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      wrote += this.sendCatalogFile(key, buffer, opts);
    }
    return wrote;
  }

  /**
   * Publish a market artifact (`AvailabilityCommitment` / `AvailabilityResponse`
   * / `FraudProof`) under the Fabric document-market namespace shared with Hub
   * `services/challenge.js` (`SHA256('fabric-document-market')`).
   * @param {string} type
   * @param {object} object
   */
  publishMarketArtifact (type, object, opts = {}) {
    return this._publishContractMessage(FabricNetwork.MARKET_CONTRACT_ID, type, object, opts);
  }

  /**
   * File a signed `WatchtowerAppointment` with peered Fabric nodes under the
   * watchtower contract (`sha256('fabric-watchtower')`).
   * @param {object} appointment
   * @param {object} [opts]
   * @returns {object} signed Message
   */
  publishWatchtowerAppointment (appointment, opts = {}) {
    const Watchtower = require('@fabric/core/services/watchtower');
    return this._publishContractMessage(Watchtower.CONTRACT_ID, 'WatchtowerAppointment', appointment, opts);
  }

  /**
   * Sign and relay a named-federation body (`@fabric/core` `Federation`
   * message builders) as-is, so Hub and Passport members read the same frame.
   * Signed even when the peer is down (relayed once it is up via sync).
   * @param {Object} body Federation message (`contract` = federation id)
   * @param {Object} [opts]
   * @returns {Object} signed Message
   */
  publishFederationMessage (body, opts = {}) {
    if (!body || !body.contract || body.contract !== body.federationId) {
      throw new Error('federation message needs contract = federationId');
    }
    return this._signAndRelay(OUTER.CONTRACT_MESSAGE, body, opts);
  }

  _publishContractMessage (contractId, type, object, opts = {}) {
    const pubkey = this._identity && this._identity.pubkey;
    if (!pubkey) throw new Error('identity required');
    const contract = String(contractId || '').trim();
    if (!contract) throw new Error('contract id required');
    const body = {
      contract,
      type,
      actor: { publicKey: pubkey, id: pubkey },
      object
    };
    // Legacy callers expected peer ready; keep that guard when relaying.
    if (opts.relay !== false && !this.ready) {
      this._requireReady();
    }
    return this._signAndRelay(OUTER.CONTRACT_MESSAGE, body, opts);
  }
}

FabricNetwork.APP_RELAY_TYPES = APP_RELAY_TYPES;
FabricNetwork.MARKET_CONTRACT_ID = require('crypto').createHash('sha256').update('fabric-document-market').digest('hex');
FabricNetwork.PARENT_CHAIN_SKIP = PARENT_CHAIN_SKIP;
FabricNetwork.skipsParentChain = function skipsParentChain (type) {
  return PARENT_CHAIN_SKIP.has(String(type || ''));
};
FabricNetwork.isKnownAppRelayType = isKnownAppRelayType;
FabricNetwork.GROUP_MESSAGE_TYPES = GROUP_MESSAGE_TYPES;
FabricNetwork.peersDbPath = function peersDbPath (settingsDir) {
  if (!settingsDir) return null;
  return path.join(settingsDir, 'peers');
};

module.exports = FabricNetwork;
