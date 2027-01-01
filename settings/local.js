'use strict';

const {
  NAME
} = require('../constants');

module.exports = {
  authority: 'localhost:3040',
  name: NAME,
  fabric: {
    // Hub owns :7777 locally; desktop listens here and dials Hub + public rendezvous.
    listen: true,
    port: 7778,
    peers: [
      '127.0.0.1:7777',
      'hub.fabric.pub:7777',
      'hub.goon.vc:7777',
      'relay.goon.vc:7777'
    ]
  },
  http: {
    enable: false,
    port: 3041
  },
  // Personal wallet tab: Hub HTTP Bitcoin via LiveRelay (app-local Hub API).
  // adminToken stays in main process — set adminTokenFile for playnet mesh Hub A.
  bitcoin: {
    enable: true,
    hub: 'http://127.0.0.1:28380',
    network: 'regtest',
    adminToken: process.env.FABRIC_HUB_ADMIN_TOKEN || null,
    adminTokenFile: process.env.FABRIC_HUB_ADMIN_TOKEN_FILE ||
      require('path').join(__dirname, '../../hub.fabric.pub/stores/playnet-mesh-runtime/admin-token-a.txt')
  },
  // Document Exchange (Hub /documents + Fabric TUI documents packs). Feature flag.
  // Files tab is Advanced-mode only; chat 📎 attach works for all users when enable is true.
  documents: {
    enable: true,
    hub: 'http://127.0.0.1:8080',
    defaultPriceSats: 25
  },
  // Token + app secret: stores/gooncitizen/discord.secrets.json (never this tracked file).
  discord: {
    enable: false,
    app: {
      id: process.env.DISCORD_APP_ID || '898417891215564851'
    },
    webhook: process.env.DISCORD_WEBHOOK_URL || null,
    channel: process.env.DISCORD_CHANNEL_ID || null,
    announceActivities: true,
    announceKills: true,
    announcePlayerJoins: true
  }
};
