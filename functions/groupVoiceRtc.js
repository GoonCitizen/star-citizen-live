'use strict';

/**
 * Renderer RTCPeerConnection mesh for group voice.
 * ICE/SDP go to the node, which seals them to the other player; Opus stays on the peer connection.
 */

const groupVoice = require('./groupVoice');

const ICE_SERVERS = Object.freeze([
  { urls: 'stun:stun.l.google.com:19302' }
]);
/** How long a call may be down before it is set up again; doubles per try. */
const RESTART_MS = 12000;
const RESTART_MAX_MS = 48000;
/** The answering side asks again this often while it has no call. */
const HELLO_MS = 4000;
/** Addresses found within this time travel inside the offer or answer; later ones go in batches. */
const GATHER_MS = 700;
/** Signals held for someone whose Join has not arrived yet. */
const HELD_SIGNALS = 64;
const HELD_PEERS = 16;
const VAD_HANGOVER_MS = 220;
const VAD_TICK_MS = 50;

function rmsFromTimeDomain (buf) {
  if (!buf || !buf.length) return 0;
  let sum = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = (buf[i] - 128) / 128;
    sum += v * v;
  }
  return Math.sqrt(sum / buf.length);
}

function randomId () {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

/**
 * One call per room member. The earlier joiner offers, the other answers.
 *
 * Every signal names the sender's `session` (this object) and the `call` it is
 * about, so a page reload or a second attempt is never mixed up with the call
 * before it. A call that fails or never connects is set up again: the offering
 * side offers anew, the answering side says `hello` until it is offered one.
 * Only members in the room get a connection; signals from others are held
 * until the room lists them, never answered.
 */
class VoiceMesh {
  /**
   * @param {object} opts
   * @param {string} opts.localPeerId this stay's peer id
   * @param {object} opts.localMember { webrtcPeerId, joinedAt }
   * @param {Function} opts.sendSignal async (toPeerId, signal) => void
   * @param {Function} [opts.getUserMedia]
   * @param {Function} [opts.RTCPeerConnection]
   * @param {object} [opts.audioContext]
   */
  constructor (opts = {}) {
    this.localPeerId = String(opts.localPeerId || '');
    this.localMember = opts.localMember || { webrtcPeerId: this.localPeerId, joinedAt: Date.now() };
    this.sendSignal = opts.sendSignal;
    this.getUserMedia = opts.getUserMedia ||
      (typeof navigator !== 'undefined' && navigator.mediaDevices &&
        navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices));
    this.RTCPeerConnection = opts.RTCPeerConnection ||
      (typeof globalThis !== 'undefined' && globalThis.RTCPeerConnection);
    this.AudioContext = opts.AudioContext ||
      (typeof globalThis !== 'undefined' && (globalThis.AudioContext || globalThis.webkitAudioContext));
    this.onSpeaking = typeof opts.onSpeaking === 'function' ? opts.onSpeaking : null;
    this.iceServers = opts.iceServers || ICE_SERVERS;
    this.session = randomId();
    this.onState = typeof opts.onState === 'function' ? opts.onState : null;
    this.pcs = new Map();
    this._held = new Map();
    this._work = Promise.resolve();
    this.localStream = null;
    this.talking = false;
    this.muted = false;
    this.deafened = false;
    this.mode = 'ptt';
    this.vadSensitivity = 0.12;
    this._vadOpen = false;
    this._vadUntil = 0;
    this._vadTimer = null;
    this._analyser = null;
    this._audioCtx = null;
    this._vadBuf = null;
    this.inputDeviceId = opts.inputDeviceId || null;
    this.outputDeviceId = opts.outputDeviceId || null;
    this._stopped = false;
  }

  async ensureMic () {
    if (this.localStream) return this.localStream;
    if (typeof this.getUserMedia !== 'function') {
      throw new Error('microphone is not available');
    }
    const audio = this.inputDeviceId
      ? { deviceId: { exact: this.inputDeviceId }, echoCancellation: true, noiseSuppression: true }
      : { echoCancellation: true, noiseSuppression: true };
    const stream = await this.getUserMedia({ audio, video: false });
    if (this._stopped) {
      for (const t of stream.getTracks()) t.stop();
      throw new Error('left the room');
    }
    this.localStream = stream;
    this._applySendMute();
    this._setupVad();
    return this.localStream;
  }

  _setupVad () {
    this._teardownVad();
    if (this.mode !== 'vad' || !this.localStream || typeof this.AudioContext !== 'function') return;
    try {
      this._audioCtx = new this.AudioContext();
      const src = this._audioCtx.createMediaStreamSource(this.localStream);
      this._analyser = this._audioCtx.createAnalyser();
      this._analyser.fftSize = 512;
      src.connect(this._analyser);
      this._vadBuf = new Uint8Array(this._analyser.fftSize);
      this._vadTimer = setInterval(() => this._vadTick(), VAD_TICK_MS);
    } catch (_) {
      this._analyser = null;
    }
  }

  _teardownVad () {
    if (this._vadTimer) {
      clearInterval(this._vadTimer);
      this._vadTimer = null;
    }
    this._analyser = null;
    this._vadBuf = null;
    if (this._audioCtx && typeof this._audioCtx.close === 'function') {
      try { this._audioCtx.close(); } catch (_) { /* ignore */ }
    }
    this._audioCtx = null;
    this._vadOpen = false;
  }

  _vadTick () {
    if (!this._analyser || !this._vadBuf) return;
    this._analyser.getByteTimeDomainData(this._vadBuf);
    const level = rmsFromTimeDomain(this._vadBuf);
    const now = Date.now();
    if (level >= this.vadSensitivity) this._vadUntil = now + VAD_HANGOVER_MS;
    const open = now <= this._vadUntil;
    if (open !== this._vadOpen) {
      this._vadOpen = open;
      if (this.onSpeaking) {
        try { this.onSpeaking(open); } catch (_) { /* ignore */ }
      }
    }
    this._applySendMute();
  }

  setMode (mode) {
    this.mode = String(mode || '').toLowerCase() === 'vad' ? 'vad' : 'ptt';
    if (this.mode === 'vad') this._setupVad();
    else this._teardownVad();
    this._applySendMute();
  }

  setTalking (on) {
    const next = !!on;
    if (next === this.talking) {
      this._applySendMute();
      return;
    }
    this.talking = next;
    this._applySendMute();
    if (this.mode === 'ptt' && this.onSpeaking) {
      try { this.onSpeaking(this.talking && !this.muted && !this.deafened); } catch (_) { /* ignore */ }
    }
  }

  setMuted (on) {
    this.muted = !!on;
    this._applySendMute();
  }

  setDeafened (on) {
    this.deafened = !!on;
    this._applySendMute();
    this._applyRecvMute();
  }

  setVadSensitivity (n) {
    const v = Number(n);
    if (Number.isFinite(v)) this.vadSensitivity = Math.min(1, Math.max(0.02, v));
  }

  _wantSend () {
    if (this.muted || this.deafened) return false;
    if (this.mode === 'vad') return this._vadOpen;
    return this.talking;
  }

  _applySendMute () {
    const enabled = this._wantSend();
    const tracks = (this.localStream && this.localStream.getAudioTracks()) || [];
    for (const t of tracks) t.enabled = enabled;
  }

  _applyRecvMute () {
    for (const row of this.pcs.values()) {
      if (row.audio && typeof row.audio.muted === 'boolean') {
        row.audio.muted = this.deafened;
      }
    }
  }

  /** Room changes and signals are handled one at a time, in order. */
  _run (work) {
    const done = this._work.then(() => (this._stopped ? undefined : work()));
    this._work = done.catch(() => {});
    return done;
  }

  syncMembers (members) {
    return this._run(() => this._sync(Array.isArray(members) ? members : []));
  }

  async _sync (members) {
    await this.ensureMic();
    const seen = new Set();
    for (const remote of members) {
      const id = String(remote.webrtcPeerId || '');
      if (!id || id === this.localPeerId) continue;
      seen.add(id);
      const row = this.pcs.get(id);
      if (row) await this._check(row);
      else {
        await this._addPeer(remote);
        for (const signal of this._held.get(id) || []) await this._signal(id, signal);
        this._held.delete(id);
      }
    }
    for (const id of [...this.pcs.keys()]) {
      if (!seen.has(id)) this._closePeer(id);
    }
  }

  async _addPeer (remote) {
    const row = {
      id: String(remote.webrtcPeerId),
      remote,
      offers: groupVoice.shouldOffer(this.localMember, remote),
      pc: null,
      audio: null,
      call: null,
      session: null,
      early: [],
      late: [],
      described: null,
      tries: 0,
      downSince: Date.now(),
      connectedAt: 0,
      helloAt: 0
    };
    this.pcs.set(row.id, row);
    if (row.offers) await this._offer(row);
    else this._hello(row);
  }

  _hello (row) {
    row.helloAt = Date.now();
    this._emit(row, { type: 'hello' });
  }

  async _offer (row) {
    row.tries++;
    const pc = this._open(row, randomId());
    const offer = await pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: false });
    await pc.setLocalDescription(offer);
    this._describe(row, pc);
  }

  /** Send the offer or answer: one message, because every node on the way carries it. */
  _describe (row, pc) {
    const send = () => {
      if (row.pc !== pc || row.described === pc || this._stopped) return;
      row.described = pc;
      this._emit(row, { type: 'sdp', sdp: pc.localDescription });
    };
    if (pc.iceGatheringState !== 'new' && pc.iceGatheringState !== 'gathering') return send();
    pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') send(); };
    setTimeout(send, GATHER_MS);
  }

  /** A fresh connection for `row`, replacing the one before. */
  _open (row, call) {
    const RTC = this.RTCPeerConnection;
    if (typeof RTC !== 'function') throw new Error('RTCPeerConnection unavailable');
    if (row.pc) this._closeConnection(row);
    const pc = new RTC({ iceServers: this.iceServers });
    row.pc = pc;
    row.call = call;
    row.late = [];
    row.downSince = Date.now();
    row.connectedAt = 0;
    pc.onicecandidate = (ev) => {
      // Before that the description carries it.
      if (!ev || !ev.candidate || row.pc !== pc || row.described !== pc) return;
      row.late.push(ev.candidate);
      if (row.late.length > 1) return;
      setTimeout(() => {
        const candidates = row.late;
        row.late = [];
        if (row.pc === pc && candidates.length) this._emit(row, { type: 'ice', candidates });
      }, GATHER_MS);
    };
    pc.ontrack = (ev) => {
      const stream = ev && ev.streams && ev.streams[0];
      if (!stream || row.pc !== pc || typeof document === 'undefined') return;
      if (!row.audio) {
        row.audio = document.createElement('audio');
        row.audio.autoplay = true;
        row.audio.playsInline = true;
      }
      row.audio.srcObject = stream;
      row.audio.muted = this.deafened;
      if (this.outputDeviceId && typeof row.audio.setSinkId === 'function') {
        row.audio.setSinkId(this.outputDeviceId).catch(() => {});
      }
    };
    pc.onconnectionstatechange = () => {
      if (row.pc !== pc) return;
      this._noteState(row);
      if (this.onState) this.onState();
    };
    for (const track of (this.localStream && this.localStream.getAudioTracks()) || []) pc.addTrack(track, this.localStream);
    return pc;
  }

  _noteState (row) {
    if (row.pc && row.pc.connectionState === 'connected') {
      if (!row.connectedAt) row.connectedAt = Date.now();
      row.downSince = 0;
      row.tries = 0;
    } else if (!row.downSince) {
      row.downSince = Date.now();
      row.connectedAt = 0;
    }
  }

  /** Bring a call that is down back up. */
  async _check (row) {
    this._noteState(row);
    if (!row.downSince) return;
    const now = Date.now();
    const patience = Math.min(RESTART_MAX_MS, RESTART_MS * 2 ** Math.max(0, row.tries - 1));
    const over = now - row.downSince > patience;
    if (row.offers) {
      if (over || (row.pc && row.pc.connectionState === 'failed' && now - row.downSince > HELLO_MS)) await this._offer(row);
    } else if (now - row.helloAt > (row.call && !over ? RESTART_MS : HELLO_MS)) this._hello(row);
  }

  /** `connected`, `connecting`, or `blocked` once several tries have failed. */
  stateOf (peerId) {
    const row = this.pcs.get(String(peerId));
    if (!row) return 'connecting';
    if (!row.downSince) return 'connected';
    return row.tries > 2 ? 'blocked' : 'connecting';
  }

  /** What cannot be delivered is made up for by `_check`. */
  _emit (row, signal) {
    if (typeof this.sendSignal !== 'function') return;
    const full = Object.assign({ session: this.session, call: row.call }, signal);
    row.sending = Promise.resolve(row.sending).then(() => this.sendSignal(row.id, full)).catch(() => {});
  }

  handleSignal (fromPeerId, signal) {
    return this._run(async () => {
      const id = String(fromPeerId || '');
      if (!id || !signal || id === this.localPeerId) return;
      if (this.pcs.has(id)) return this._signal(id, signal);
      if (!this._held.has(id) && this._held.size >= HELD_PEERS) this._held.delete(this._held.keys().next().value);
      const held = this._held.get(id) || [];
      if (held.length < HELD_SIGNALS) held.push(signal);
      this._held.set(id, held);
    });
  }

  async _signal (id, signal) {
    const row = this.pcs.get(id);
    if (!row) return;
    const restarted = !!(row.session && signal.session && signal.session !== row.session);
    if (signal.session) row.session = signal.session;
    if (signal.type === 'hello') {
      if (!row.offers) return;
      this._noteState(row);
      const age = Date.now() - (row.connectedAt || row.downSince);
      // It has no call: it restarted, our offer got lost, or the call died on its side only.
      const answered = !!(row.pc && row.pc.remoteDescription);
      if (restarted || age > (answered ? RESTART_MS : HELLO_MS - 1000)) await this._offer(row);
      return;
    }
    if (signal.type === 'sdp' && signal.sdp) {
      if (signal.sdp.type === 'offer') {
        if (row.offers) return;
        row.tries++;
        const pc = this._open(row, signal.call || null);
        await pc.setRemoteDescription(signal.sdp);
        await this._addEarly(row);
        await pc.setLocalDescription(await pc.createAnswer());
        this._describe(row, pc);
      } else if (row.offers && row.pc && signal.call === row.call && !row.pc.remoteDescription) {
        await row.pc.setRemoteDescription(signal.sdp);
        await this._addEarly(row);
      }
      return;
    }
    if (signal.type === 'ice' && (signal.candidates || signal.candidate)) {
      // A candidate can overtake the offer or answer it belongs to.
      row.early.push(signal);
      if (row.early.length > HELD_SIGNALS) row.early.shift();
      if (row.pc && row.pc.remoteDescription) await this._addEarly(row);
    }
  }

  async _addEarly (row) {
    const mine = row.early.filter((s) => (s.call || null) === row.call);
    row.early = row.early.filter((s) => (s.call || null) !== row.call);
    for (const candidate of mine.flatMap((s) => s.candidates || [s.candidate])) {
      try { await row.pc.addIceCandidate(candidate); } catch (_) { /* one bad candidate */ }
    }
  }

  _closeConnection (row) {
    const pc = row.pc;
    row.pc = null;
    if (row.audio) row.audio.srcObject = null;
    if (pc) try { pc.close(); } catch (_) { /* ignore */ }
  }

  _closePeer (id) {
    const row = this.pcs.get(id);
    this.pcs.delete(id);
    if (row) this._closeConnection(row);
  }

  stop () {
    this._stopped = true;
    this._teardownVad();
    for (const id of [...this.pcs.keys()]) this._closePeer(id);
    if (this.localStream) {
      for (const t of this.localStream.getTracks()) {
        try { t.stop(); } catch (_) { /* ignore */ }
      }
      this.localStream = null;
    }
  }
}

module.exports = {
  VoiceMesh,
  ICE_SERVERS,
  RESTART_MS,
  HELLO_MS,
  VAD_HANGOVER_MS,
  rmsFromTimeDomain
};
