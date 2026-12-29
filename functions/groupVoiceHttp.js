'use strict';

/**
 * LiveRelay side of group voice: rooms and call setup over the group's Fabric
 * contract. The page carries the audio.
 */

const groupVoice = require('./groupVoice');
const { sealGroupChatBody, openGroupChatBody } = require('./groupChatSeal');
const { keyFromIdentity, pubkeysMatch } = require('./identity');
const groupVoiceSettings = require('./groupVoiceSettings');

/** The page that carries the audio asks for signals constantly; without it, leave. */
const ABANDONED_MS = 150000;
const SIGNAL_QUEUE_LIMIT = 256;
/** A signal can overtake its sender's Join by this much. */
const SIGNAL_WAIT_MS = 10000;

function ensureState (relay) {
  if (!relay._voiceState) relay._voiceState = groupVoice.emptyRooms();
  if (!relay._voiceSettings) {
    relay._voiceSettings = groupVoiceSettings.defaultVoiceSettings();
  }
  return relay._voiceState;
}

function actorOf (relay, viewer) {
  return viewer || (relay._identity && relay._identity.pubkey) || null;
}

function actorCandidates (relay, viewer, claimed, remoteAuth) {
  const out = [];
  const add = (pk) => {
    const s = String(pk || '').trim();
    if (s) out.push(s);
  };
  add(viewer);
  if (!remoteAuth) {
    add(claimed);
    add(relay._unlockedPubkey);
  }
  add(relay._identity && relay._identity.pubkey);
  return out;
}

function voiceActor (relay, group, viewer, claimed, remoteAuth) {
  const gm = relay.groupManager;
  const sameActor = gm && typeof gm.sameActor === 'function'
    ? gm.sameActor.bind(gm)
    : null;
  return groupVoice.resolveVoiceActor(
    group,
    actorCandidates(relay, viewer, claimed, remoteAuth),
    sameActor
  );
}

function localActor (relay, viewer) {
  return (relay._voiceState && relay._voiceState.local && relay._voiceState.local.pubkey)
    || actorOf(relay, viewer);
}

function snapshotOf (relay) {
  const state = ensureState(relay);
  const net = relay.fabricNetwork;
  return Object.assign(groupVoice.snapshot(state), {
    unreachable: !!(state.local.groupId && !(net && net.ready && net.status().fabricConnected > 0)),
    settings: relay._voiceSettings || groupVoiceSettings.defaultVoiceSettings()
  });
}

function publishVoice (relay, group, type, body) {
  const net = relay.fabricNetwork;
  if (!net || typeof net.publishGroupVoice !== 'function') return null;
  const contractId = group && group.contractId;
  if (!contractId) return null;
  try {
    return net.publishGroupVoice(contractId, type, body);
  } catch (_) {
    return null;
  }
}

function setSpeaking (relay, speaking) {
  ensureState(relay).local.speaking = speaking;
  publishSpeaking(relay, speaking);
}

/** Tell the group this player is in the room. */
function announce (relay) {
  const { groupId, webrtcPeerId, pubkey, joinedAt, handle } = ensureState(relay).local;
  const group = findGroup(relay, groupId);
  if (!group) return;
  relay._voiceAnnouncedAt = Date.now();
  groupVoice.applyJoin(relay._voiceState, { groupId, pubkey, webrtcPeerId, handle, joinedAt });
  publishVoice(relay, group, groupVoice.JOIN, groupVoice.joinBody({ groupId, pubkey, webrtcPeerId, handle, joinedAt }));
}

function publishSpeaking (relay, speaking) {
  const { groupId, pubkey } = ensureState(relay).local;
  const group = findGroup(relay, groupId);
  groupVoice.applySpeaking(relay._voiceState, { groupId, pubkey, speaking });
  if (group) publishVoice(relay, group, groupVoice.SPEAKING, groupVoice.speakingBody({ groupId, speaking }));
}

function findGroup (relay, groupId) {
  const gm = relay.groupManager;
  return (gm && groupId && typeof gm.findGroup === 'function') ? gm.findGroup(groupId) : null;
}

/** Keep the stay alive: announce it, hold the speaking light, end an abandoned one. */
function tick (relay) {
  const { local } = ensureState(relay);
  if (!local.groupId) return stopTimer(relay);
  const now = Date.now();
  if (now - relay._voicePolledAt > ABANDONED_MS) {
    localLeave(relay, local.pubkey).catch(() => {});
    return;
  }
  if (now - relay._voiceAnnouncedAt >= groupVoice.ANNOUNCE_MS) announce(relay);
  if (local.speaking) publishSpeaking(relay, true);
}

function stopTimer (relay) {
  clearInterval(relay._voiceTimer);
  relay._voiceTimer = null;
}

async function localJoin (relay, group, actor, handle) {
  const state = ensureState(relay);
  if (state.local.groupId) await localLeave(relay, state.local.pubkey);
  const webrtcPeerId = groupVoice.newWebrtcPeerId(actor);
  const joinedAt = Date.now();
  const applied = groupVoice.applyJoin(state, {
    groupId: group.id,
    pubkey: actor,
    group,
    webrtcPeerId,
    handle,
    joinedAt
  });
  if (!applied.ok) return applied;
  state.ended = null;
  state.local = {
    groupId: group.id,
    groupName: group.name || null,
    webrtcPeerId,
    pubkey: actor,
    handle,
    joinedAt,
    speaking: false
  };
  relay._voicePolledAt = joinedAt;
  relay._voiceSignals = [];
  announce(relay);
  stopTimer(relay);
  relay._voiceTimer = setInterval(() => tick(relay), groupVoice.SPEAKING_REPEAT_MS);
  if (relay._voiceTimer.unref) relay._voiceTimer.unref();
  return { ok: true, voice: snapshotOf(relay) };
}

async function localLeave (relay, actor, opts = {}) {
  const state = ensureState(relay);
  const { groupId, webrtcPeerId } = state.local;
  if (!groupId) return { ok: true, voice: snapshotOf(relay) };
  const group = findGroup(relay, groupId);
  stopTimer(relay);
  relay._voiceSignals = [];
  state.local = groupVoice.emptyRooms().local;
  if (opts.reason) state.ended = { groupId, reason: opts.reason };
  // Moved to another device: the room now lists that one.
  if (opts.reason !== 'moved') {
    groupVoice.applyLeave(state, { groupId, pubkey: actor });
    if (group) publishVoice(relay, group, groupVoice.LEAVE, groupVoice.leaveBody({ groupId, pubkey: actor, webrtcPeerId }));
  }
  return { ok: true, voice: snapshotOf(relay) };
}

/**
 * Send call setup to one member of the room, readable by nobody else.
 * @param {object} relay
 * @param {string} toPeerId
 * @param {object} signal
 */
function sendSignal (relay, toPeerId, signal) {
  const { local, rooms } = ensureState(relay);
  const group = findGroup(relay, local.groupId);
  const room = rooms[local.groupId];
  const to = room && Object.values(room.members).find((m) => m.webrtcPeerId === toPeerId);
  if (!group || !to) throw new Error('They are not in this room');
  const sent = publishVoice(relay, group, groupVoice.SIGNAL, {
    groupId: local.groupId,
    toPeerId,
    seal: sealGroupChatBody({
      mode: 'participant',
      body: JSON.stringify({ fromPeerId: local.webrtcPeerId, toPeerId, signal }),
      memberPubkeys: [to.signer]
    })
  });
  if (!sent) throw new Error('Not connected to the group');
}

function receiveSignal (relay, object, signer) {
  const { local } = ensureState(relay);
  if (!object || !local.groupId || object.groupId !== local.groupId || object.toPeerId !== local.webrtcPeerId) return;
  const { fromPeerId, toPeerId, signal } = JSON.parse(openGroupChatBody(object.seal, {
    keyOrPrivate: keyFromIdentity(relay._identity),
    pubkey: relay._identity.pubkey
  }));
  if (toPeerId !== local.webrtcPeerId || !fromPeerId || !signal) return;
  relay._voiceSignals.push({ fromPeerId, toPeerId, signal, signer, at: Date.now() });
  if (relay._voiceSignals.length > SIGNAL_QUEUE_LIMIT) relay._voiceSignals.shift();
}

/** Signals from members of the room, each signed by the member it claims to be from. */
function takeSignals (relay) {
  const { local, rooms } = ensureState(relay);
  const members = Object.values((rooms[local.groupId] || { members: {} }).members);
  const ready = [];
  relay._voiceSignals = (relay._voiceSignals || []).filter((row) => {
    const from = members.find((m) => m.webrtcPeerId === row.fromPeerId);
    if (!from) return Date.now() - row.at < SIGNAL_WAIT_MS;
    if (pubkeysMatch(from.signer, row.signer)) ready.push({ fromPeerId: row.fromPeerId, toPeerId: row.toPeerId, signal: row.signal });
    return false;
  });
  return ready;
}

function ingest (relay, type, object, signer, meta) {
  if (type === groupVoice.SIGNAL) {
    try { receiveSignal(relay, object, signer); } catch (_) { /* not readable by this device */ }
    return;
  }
  const state = ensureState(relay);
  const { local } = state;
  const groupId = String((object && object.groupId) || (meta && meta.groupId) || '').trim();
  const gm = relay.groupManager;
  const out = groupVoice.ingestFrame(state, type, object, signer, {
    group: findGroup(relay, groupId),
    groupId,
    sameActor: gm && typeof gm.sameActor === 'function' ? gm.sameActor.bind(gm) : null
  });
  if (local.groupId !== groupId) return out;
  if (/full/.test(out.error || '')) {
    // Two joined for the last place: whoever came later gives it up, on every node.
    const last = groupVoice.listMembers(state.rooms[groupId]).pop();
    if (last && last.webrtcPeerId === local.webrtcPeerId && Number(object.joinedAt) < local.joinedAt) {
      localLeave(relay, local.pubkey, { reason: 'full' }).catch(() => {});
    }
    return out;
  }
  if (!out.ok || !out.added) return out;
  if (groupVoice.memberKey(out.member.pubkey) === groupVoice.memberKey(local.pubkey)) {
    localLeave(relay, local.pubkey, { reason: 'moved' }).catch(() => {});
  } else if (!relay._voiceReply) {
    // The newcomer has not heard of anyone who joined before it was listening.
    relay._voiceReply = setTimeout(() => {
      relay._voiceReply = null;
      if (ensureState(relay).local.groupId) announce(relay);
    }, 50 + Math.random() * 400);
    if (relay._voiceReply.unref) relay._voiceReply.unref();
  }
  return out;
}

/**
 * @returns {Promise<boolean>} true when the request was handled
 */
async function tryHandleGroupVoice (relay, ctx) {
  const { base, pathname, req, send, body, requireAuth, viewer, gm, remoteAuth } = ctx;
  const method = req.method;

  if (pathname === `${base}/voice` && method === 'GET') {
    if (!requireAuth()) return true;
    const data = snapshotOf(relay);
    // Relay servers carry a password: only this node's own page gets them.
    if (data.joined && !remoteAuth) data.relayServers = groupVoice.relayServers(process.env);
    send(200, { type: 'GroupVoice', data });
    return true;
  }

  if (pathname === `${base}/voice/signals` && method === 'GET') {
    if (!requireAuth()) return true;
    relay._voicePolledAt = Date.now();
    send(200, { type: 'GroupVoiceSignals', data: takeSignals(relay) });
    return true;
  }

  if (pathname === `${base}/voice/leave` && method === 'POST') {
    if (!requireAuth()) return true;
    const actor = localActor(relay, viewer);
    if (!actor) {
      send(401, { error: 'Unlock your identity' });
      return true;
    }
    const out = await localLeave(relay, actor);
    send(200, { type: 'GroupVoice', data: out.voice });
    return true;
  }

  if (pathname === `${base}/voice/ptt` && method === 'POST') {
    if (!requireAuth()) return true;
    if (!localActor(relay, viewer)) {
      send(401, { error: 'Unlock your identity' });
      return true;
    }
    const d = await body();
    if (!ensureState(relay).local.groupId) {
      send(409, { error: 'not in a voice room' });
      return true;
    }
    setSpeaking(relay, d.speaking !== false && d.held !== false);
    send(200, { type: 'GroupVoice', data: snapshotOf(relay) });
    return true;
  }

  const match = pathname.match(new RegExp(
    '^' + String(base).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') +
    '/groups/([^/]+)/voice(?:/(join|leave|signal|speaking))?$'
  ));
  if (!match) return false;
  if (!gm) {
    send(503, { error: 'Group system not available' });
    return true;
  }
  if (!requireAuth()) return true;
  const group = gm.findGroup(decodeURIComponent(match[1]));
  if (!group) {
    send(404, { error: 'Group not found' });
    return true;
  }
  const action = match[2] || '';
  let postBody = null;
  const readBody = async () => {
    if (postBody !== null) return postBody;
    postBody = await body().catch(() => ({}));
    return postBody || {};
  };
  const claimed = (!remoteAuth && method === 'POST' && action === 'join')
    ? (await readBody()).pubkey
    : null;
  const actor = voiceActor(relay, group, viewer, claimed, remoteAuth);
  if (!actor) {
    if (!viewer && !actorOf(relay, viewer) && !relay._unlockedPubkey) {
      send(401, { error: 'Unlock your identity' });
      return true;
    }
    send(403, { error: 'forbidden: members only' });
    return true;
  }

  if (method === 'GET' && !action) {
    const snap = snapshotOf(relay);
    const room = ensureState(relay).rooms[group.id];
    snap.groupId = group.id;
    snap.groupName = group.name || snap.groupName;
    snap.members = groupVoice.listMembers(room);
    snap.joined = ensureState(relay).local.groupId === group.id;
    send(200, { type: 'GroupVoice', data: snap });
    return true;
  }

  if (method === 'POST' && action === 'join') {
    const d = await readBody();
    const handle = (d && d.handle) || relay._nickname || null;
    const out = await localJoin(relay, group, actor, handle);
    if (!out.ok) {
      const code = /full/.test(out.error || '') ? 409 : 400;
      send(code, { error: out.error });
      return true;
    }
    send(200, { type: 'GroupVoice', data: out.voice });
    return true;
  }

  if (method === 'POST' && action === 'leave') {
    const state = ensureState(relay);
    if (state.local.groupId && state.local.groupId !== group.id) {
      send(409, { error: 'joined to a different room' });
      return true;
    }
    const out = await localLeave(relay, localActor(relay, actor));
    send(200, { type: 'GroupVoice', data: out.voice });
    return true;
  }

  if (method === 'POST' && action === 'signal') {
    const d = await body();
    const toPeerId = String((d && (d.toPeerId || d.to)) || '').trim();
    const signal = d && d.signal;
    if (!toPeerId || !signal) {
      send(400, { error: 'toPeerId and signal required' });
      return true;
    }
    const state = ensureState(relay);
    if (state.local.groupId !== group.id) {
      send(409, { error: 'join this room first' });
      return true;
    }
    try {
      sendSignal(relay, toPeerId, signal);
      send(200, { type: 'GroupVoiceSignal', data: { ok: true } });
      return true;
    } catch (e) {
      send(502, { error: (e && e.message) || 'call setup failed' });
      return true;
    }
  }

  if (method === 'POST' && action === 'speaking') {
    const d = await body();
    if (ensureState(relay).local.groupId !== group.id) {
      send(409, { error: 'join this room first' });
      return true;
    }
    setSpeaking(relay, d.speaking !== false);
    send(200, { type: 'GroupVoice', data: snapshotOf(relay) });
    return true;
  }

  return false;
}

module.exports = {
  ensureState,
  snapshotOf,
  ingest,
  localJoin,
  localLeave,
  tick,
  ABANDONED_MS,
  tryHandleGroupVoice
};
