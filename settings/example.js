'use strict';

const {
  NAME
} = require('../constants');

/**
 * Example configuration for Star Citizen Live / GoonCitizen.
 * Copy to settings/local.js (gitignored) and customize.
 * Downstream orgs / whitelabel intel desks: docs/INTELLIGENCE.md
 * (Groups as orgs, defaultGroupMessageId, Discord as YOUR bot).
 */
module.exports = {
  authority: 'https://sensemaker.io',
  // Peering / HTTP alias (not the pubkey). Whitelabel: your desk name.
  name: NAME,
  logfile: 'C:/Program Files/Roberts Space Industries/StarCitizen/LIVE/Game.log',

  // HTTP Server Configuration (local dashboard / REST — not the peering transport)
  // Default bind is loopback (127.0.0.1). Set httpSharedMode / FABRIC_HUB_INTERFACE for LAN.
  // Dedicated public NIC (same host pattern as relay.goon.vc → 65.21.231.149):
  //   FABRIC_HUB_INTERFACE=65.21.231.149
  // Public seed (SC_MODE=server + Caddy/Nginx): leave this loopback; see docs/PRODUCTION.md.
  http: {
    enable: true,
    port: 3041
    // sharedMode: true  // opt-in: bind 0.0.0.0 (or env FABRIC_HUB_INTERFACE / settings httpSharedMode)
  },

  // Fabric P2P peering (AMP/Message over TCP/NOISE). Default seeds are network hubs.
  // Publishing identity (preferred via env, not committed here):
  //   FABRIC_XPRV=…              # preferred — same key across Fabric suite apps
  //   FABRIC_SEED=<64-byte hex>  # raw BIP32 seed (or legacy mnemonic / xprv)
  //   FABRIC_MNEMONIC='24 words'
  //   ~/.fabric/wallet.json      # fallback; FABRIC_PASSWORD unlocks a sealed wallet
  //   eval "$(node scripts/fabric-env.js)"
  fabric: {
    listen: true,
    port: 7777,
    // Peer bind — default 0.0.0.0; pin NIC with FABRIC_INTERFACE=65.21.231.149
    // interface: process.env.FABRIC_INTERFACE || '0.0.0.0',
    peers: ['hub.fabric.pub:7777', 'hub.goon.vc:7777', 'relay.goon.vc:7777']
    // Add your public seed (host:port). A saved empty list is respected.
    // Whitelabel intel desk: docs/INTELLIGENCE.md.
    // Optional public hostname for P2P_PEERING_OFFER + self-dial filter:
    // Store key fabricAdvertiseHost, or env FABRIC_PUBLIC_HOST /
    // FABRIC_ADVERTISE_HOST (required on relay.goon.vc so it does not dial itself).
  },

  // Personal wallet (Hub-backed L1, in the identity menu). Default **off** for mesh-leaf / public
  // relay copies — enable in settings/local.js only when you intentionally proxy
  // /services/star-citizen/bitcoin/* to a local Hub. Public relay.goon.vc leaves
  // this false (see docs/PRODUCTION.md).
  bitcoin: {
    enable: false,
    hub: process.env.SC_BITCOIN_HUB || 'http://127.0.0.1:8080',
    network: process.env.SC_BTC_NETWORK || 'regtest',
    adminToken: process.env.FABRIC_HUB_ADMIN_TOKEN || null,
    // Playnet mesh Hub A: ../hub.fabric.pub/stores/playnet-mesh-runtime/admin-token-a.txt
    // RC1 home: ~/.fabric/hub-admin-token (FABRIC_HUB_ADMIN_TOKEN_FILE)
    adminTokenFile: process.env.FABRIC_HUB_ADMIN_TOKEN_FILE || null
  },

  // Mission reward escrow. Without an rpc, rewards are ledger records only.
  // With a regtest / signet bitcoind, a mission's reward is escrowed in a
  // k-of-n P2WSH address over its authorities' keys and paid out from the
  // mission page (the desktop signs with the unlocked authority identity).
  // rpc: 'http://user:password@127.0.0.1:18443' (or env SC_PAYOUTS_RPC), or
  //      { url: 'http://127.0.0.1:18443', cookieFile: '~/.bitcoin/regtest/.cookie' }.
  payouts: {
    enable: true,
    ledger: true,
    network: 'regtest',
    rpc: process.env.SC_PAYOUTS_RPC || null
  },

  // Files tab — this node's local document catalog (not hub.fabric.pub).
  // Off by default; set enable: true in settings/local.js (Advanced mode) to
  // browse / create / publish. Chat 📎 attach always writes here.
  // defaultPriceSats: floor for tiny files / chat attach (default 716).
  // satsPerKiB: list price scales with content size (storage + P2P blob transfer).
  //   Set 0 to use a flat defaultPriceSats only.
  // Every paid price (the document, and each ~24 KiB blob of a packed one) is
  // at least 716 sats — the smallest HTLC that settles on Bitcoin mainnet — so
  // a packed 100 MiB installer lists at ~3.1M sats. Use 0 to publish free.
  documents: {
    enable: false,
    defaultPriceSats: 716,
    satsPerKiB: 1
  },

  // Discord — local @fabric/discord bot and/or webhook mirror (off-Fabric).
  // Prefer bot: set token + channel (or env DISCORD_BOT_TOKEN / DISCORD_CHANNEL_ID).
  // Secrets may also be saved from Settings UI into stores/.../discord.secrets.json.
  // Do not commit tokens / webhooks.
  //
  // Multi-operator coordination: inbound Discord traffic is published as Fabric
  // CONTRACT_MESSAGE types DiscordRequest → DiscordClaim (first-wins) →
  // DiscordResponse under the GoonCitizen namespace. Auditors reconstruct the
  // sequence from Fabric Messages → View tree (or GET …/fabric/messages/tree).
  discord: {
    enable: false,
    // token: process.env.DISCORD_BOT_TOKEN || null,
    // app: {
    //   id: process.env.DISCORD_APP_ID || null,
    //   secret: process.env.DISCORD_APP_SECRET || null
    // },
    // channel: process.env.DISCORD_CHANNEL_ID || null,
    // webhook: process.env.DISCORD_WEBHOOK_URL || null,
    announceActivities: false,
    announceKills: true,
    announcePlayerJoins: true,
    announceMissions: false,
    announceCombat: false,
    announceIncaps: false
  },

  // Desktop: primary group member/ship overlay — configure in the UI
  // (Store keys: primaryGroupId, groupOverlay). Not set here.

  // Instance default group — paste a Fabric message id (from Groups → Share /
  // Fabric Messages → Copy id), an opaque fabric: GroupOffer, or a group id.
  // On start, seeds Store primaryGroupId when that setting is still empty.
  // Downstream orgs: this is how member machines boot into YOUR Group.
  // defaultGroupMessageId: '…',

  // Initial State
  state: {
    status: 'STOPPED',
    activities: {},
    logs: {},
    players: {},
    vehicles: {},
    kills: {}
  }
};

