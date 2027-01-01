'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { VoiceMesh, rmsFromTimeDomain } = require('../../functions/groupVoiceRtc');

function mockPC () {
  const pc = {
    localDescription: null,
    remoteDescription: null,
    onicecandidate: null,
    ontrack: null,
    tracks: [],
    closed: false,
    addTrack (track, stream) { this.tracks.push({ track, stream }); },
    async createOffer () { return { type: 'offer', sdp: 'offer' }; },
    async createAnswer () { return { type: 'answer', sdp: 'answer' }; },
    async setLocalDescription (d) { this.localDescription = d; },
    async setRemoteDescription (d) { this.remoteDescription = d; },
    async addIceCandidate () {},
    close () { this.closed = true; }
  };
  return pc;
}

describe('groupVoiceRtc', () => {
  it('computes RMS for VAD', () => {
    const silent = new Uint8Array(8).fill(128);
    const loud = new Uint8Array(8).fill(255);
    assert.equal(rmsFromTimeDomain(silent), 0);
    assert.ok(rmsFromTimeDomain(loud) > 0.5);
  });

  it('offers from the earlier joiner and mutes the mic until PTT', async () => {
    const signals = [];
    const pcs = [];
    const RTC = function () {
      const pc = mockPC();
      pcs.push(pc);
      return pc;
    };
    const track = { enabled: true, stop () {} };
    const mesh = new VoiceMesh({
      localPeerId: 'gv-a',
      localMember: { webrtcPeerId: 'gv-a', joinedAt: 1 },
      RTCPeerConnection: RTC,
      getUserMedia: async () => ({
        getAudioTracks: () => [track],
        getTracks: () => [track]
      }),
      sendSignal: async (to, signal) => { signals.push({ to, signal }); }
    });
    mesh.setTalking(false);
    await mesh.syncMembers([
      { webrtcPeerId: 'gv-a', joinedAt: 1 },
      { webrtcPeerId: 'gv-b', joinedAt: 2 }
    ]);
    assert.equal(track.enabled, false);
    mesh.setTalking(true);
    assert.equal(track.enabled, true);
    assert.equal(pcs.length, 1);
    assert.ok(signals.some((s) => s.to === 'gv-b' && s.signal.type === 'sdp'));
    mesh.stop();
    assert.equal(pcs[0].closed, true);
  });

  /** A mesh for `gv-me`, which joined at `at`; time only moves when told to. */
  function setup (t, at, others = [{ webrtcPeerId: 'gv-b', joinedAt: 5 }]) {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1e6 });
    const pcs = [];
    const sent = [];
    const track = { stop () {} };
    const mesh = new VoiceMesh({
      localPeerId: 'gv-me',
      localMember: { webrtcPeerId: 'gv-me', joinedAt: at },
      RTCPeerConnection: function () {
        const pc = Object.assign(mockPC(), { ice: [], addIceCandidate: async (c) => { pc.ice.push(c); } });
        pcs.push(pc);
        return pc;
      },
      getUserMedia: async () => ({ getAudioTracks: () => [track], getTracks: () => [track] }),
      sendSignal: async (to, signal) => { sent.push(signal); }
    });
    const settle = () => new Promise((resolve) => setImmediate(resolve));
    return { mesh, pcs, sent, settle, sync: async () => { await mesh.syncMembers(others); await settle(); }, wait: (ms) => t.mock.timers.tick(ms) };
  }

  it('never answers someone who is not in the room', async (t) => {
    const { mesh, pcs, sent, settle } = setup(t, 9, []);
    await mesh.syncMembers([]);
    await mesh.handleSignal('gv-stranger', { type: 'sdp', session: 's', call: 'c', sdp: { type: 'offer' } });
    await settle();
    assert.equal(pcs.length, 0);
    assert.equal(sent.length, 0);
  });

  it('keeps setup that arrives early or out of order', async (t) => {
    const { mesh, pcs, sent, sync } = setup(t, 9);
    await mesh.handleSignal('gv-b', { type: 'ice', session: 's', call: 'c', candidates: ['one', 'two'] });
    await mesh.handleSignal('gv-b', { type: 'sdp', session: 's', call: 'c', sdp: { type: 'offer' } });
    await sync();
    assert.deepEqual(pcs[0].ice, ['one', 'two']);
    const answer = sent.find((s) => s.type === 'sdp');
    assert.equal(answer.call, 'c');
    assert.equal(answer.sdp.type, 'answer');
  });

  it('ignores the answer to an earlier try', async (t) => {
    const { mesh, pcs, sent, sync, wait } = setup(t, 1);
    await sync();
    wait(13000);
    await sync();
    assert.equal(pcs.length, 2);
    assert.equal(pcs[0].closed, true);
    const [first, second] = sent.filter((s) => s.type === 'sdp').map((s) => s.call);
    await mesh.handleSignal('gv-b', { type: 'sdp', session: 's', call: first, sdp: { type: 'answer' } });
    assert.equal(pcs[1].remoteDescription, null);
    await mesh.handleSignal('gv-b', { type: 'sdp', session: 's', call: second, sdp: { type: 'answer' } });
    assert.equal(pcs[1].remoteDescription.type, 'answer');
  });

  it('calls again when the other page restarts', async (t) => {
    const { mesh, pcs, sync } = setup(t, 1);
    await sync();
    await mesh.handleSignal('gv-b', { type: 'hello', session: 'one' });
    assert.equal(pcs.length, 1, 'the first offer is still on its way');
    pcs[0].connectionState = 'connected';
    pcs[0].onconnectionstatechange();
    assert.equal(mesh.stateOf('gv-b'), 'connected');
    await mesh.handleSignal('gv-b', { type: 'hello', session: 'two' });
    assert.equal(pcs.length, 2);
    assert.equal(mesh.stateOf('gv-b'), 'connecting');
  });

  it('waits longer after each failure, and says when calls look blocked', async (t) => {
    const { mesh, pcs, sync, wait } = setup(t, 1);
    await sync();
    for (const [ms, tries] of [[11000, 1], [2000, 2], [23000, 2], [2000, 3]]) {
      wait(ms);
      await sync();
      assert.equal(pcs.length, tries);
    }
    assert.equal(mesh.stateOf('gv-b'), 'blocked');
  });
});
