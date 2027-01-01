'use strict';

/** Call setup between nodes: sealed to one player, and signed by the member it names. */

const { it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const voiceHttp = require('../../functions/groupVoiceHttp');
const { createIdentity } = require('../../functions/identity');

const signal = { type: 'sdp', sdp: { type: 'offer', sdp: 'candidate 203.0.113.9' } };
let players; let wire; let group;

/** Every node hears every frame, signed by its sender. */
function player (name) {
  const identity = createIdentity();
  const relay = {
    _identity: identity,
    groupManager: { findGroup: () => group },
    fabricNetwork: {
      ready: true,
      status: () => ({ fabricConnected: 1 }),
      publishGroupVoice: (contract, type, body) => {
        wire.push(JSON.stringify(body));
        for (const other of players) if (other.relay !== relay) voiceHttp.ingest(other.relay, type, JSON.parse(wire.at(-1)), identity.pubkey, {});
        return true;
      }
    }
  };
  return { name, relay, identity, join: () => voiceHttp.localJoin(relay, group, identity.pubkey, name) };
}

async function call (who, method, pathname, data) {
  let out;
  await voiceHttp.tryHandleGroupVoice(who.relay, {
    base: '', pathname, req: { method }, body: async () => data, requireAuth: () => true,
    viewer: who.identity.pubkey, gm: who.relay.groupManager, remoteAuth: false,
    send: (status, body) => { out = { status, body }; }
  });
  return out;
}
const inbox = async (who) => (await call(who, 'GET', '/voice/signals')).body.data;
const peerId = (who) => who.relay._voiceState.local.webrtcPeerId;

beforeEach(async () => {
  wire = [];
  players = [];
  players.push(player('Ada'), player('Ben'), player('Cy'));
  group = { id: 'g', contractId: 'c'.repeat(64), members: players.map((p) => p.identity.pubkey) };
  for (const p of players) {
    await p.join();
    // Each newcomer is told who was there first.
    for (const other of players) voiceHttp.tick(Object.assign(other.relay, { _voiceAnnouncedAt: 0 }));
  }
});
afterEach(() => Promise.all(players.map((p) => voiceHttp.localLeave(p.relay, p.identity.pubkey))));

it('reaches only the player it is for, and hides addresses from the rest', async () => {
  const [ada, ben, cy] = players;
  const out = await call(ada, 'POST', '/groups/g/voice/signal', { toPeerId: peerId(ben), signal });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.doesNotMatch(wire.at(-1), /203\.0\.113\.9|candidate/);
  assert.deepEqual(await inbox(ben), [{ fromPeerId: peerId(ada), toPeerId: peerId(ben), signal }]);
  assert.deepEqual(await inbox(ben), []);
  assert.deepEqual(await inbox(cy), []);
});

it('drops setup that claims to be from someone else', async () => {
  const [ada, ben, cy] = players;
  // Cy signs a message that names Ada as its sender.
  const real = peerId(cy);
  cy.relay._voiceState.local.webrtcPeerId = peerId(ada);
  await call(cy, 'POST', '/groups/g/voice/signal', { toPeerId: peerId(ben), signal });
  cy.relay._voiceState.local.webrtcPeerId = real;
  assert.deepEqual(await inbox(ben), []);
});

it('says so when the other player has left', async () => {
  const [ada, ben] = players;
  const gone = peerId(ben);
  await voiceHttp.localLeave(ben.relay, ben.identity.pubkey);
  const out = await call(ada, 'POST', '/groups/g/voice/signal', { toPeerId: gone, signal });
  assert.equal(out.status, 502);
  assert.match(out.body.error, /not in this room/);
});

it('gives relay passwords to this node\'s own page only', async () => {
  const [ada] = players;
  process.env.FABRIC_VOICE_TURN_URLS = 'turn:relay.test';
  try {
    assert.equal((await call(ada, 'GET', '/voice')).body.data.relayServers.length, 1);
    let remote;
    await voiceHttp.tryHandleGroupVoice(ada.relay, {
      base: '', pathname: '/voice', req: { method: 'GET' }, requireAuth: () => true, remoteAuth: true, send: (_, body) => { remote = body.data; }
    });
    assert.equal(remote.relayServers, undefined);
  } finally { delete process.env.FABRIC_VOICE_TURN_URLS; }
});
