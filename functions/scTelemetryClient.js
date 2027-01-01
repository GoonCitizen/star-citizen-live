'use strict';

/**
 * Client for the Star Citizen game telemetry service (Alpha 5.0+):
 * `sc.game.telemetry.v1.GameTelemetryService` on the game client's local
 * gRPC server (default `127.0.0.1:2942`, cleartext HTTP/2).
 *
 * Node's built-in `http2` does the transport; gRPC framing and protobuf
 * decoding are in `scTelemetryProto.js`. Every call sends
 * `authorization: Bearer <passphrase>` (the passphrase from the game's
 * Options > Comms, FOIP, VR & Head Tracking).
 *
 * Read-only by design: this client streams frames and never calls
 * `TriggerGameAction` (the SDK licence requires every action to be one the
 * player deliberately starts; see docs/STAR-CITIZEN-TELEMETRY.md).
 *
 * Events:
 * - `frame` (decoded TelemetryStreamResponse, raw Buffer)
 * - `status` ({ state, code?, message?, retryInMs? }) — `state` is one of
 *   `idle`, `connecting`, `streaming`, `waiting` (game/service not up),
 *   `unauthenticated` (wrong or regenerated passphrase; stops retrying),
 *   `no-passphrase`, `stopped`.
 */

const http2 = require('http2');
const { EventEmitter } = require('events');

const { SERVICE } = require('./scTelemetrySchema');
const { GrpcFrameParser, decode, grpcFrame } = require('./scTelemetryProto');

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 2942;

// gRPC status codes the service documents.
const GRPC = {
  OK: 0,
  CANCELLED: 1,
  UNKNOWN: 2,
  RESOURCE_EXHAUSTED: 8,
  UNIMPLEMENTED: 12,
  UNAVAILABLE: 14,
  UNAUTHENTICATED: 16
};

const PASSPHRASE_MAX = 128;

/**
 * Passphrase rules from the service docs: 1–128 printable ASCII, no space at
 * either end.
 * @param {*} value
 * @returns {string|null} normalized passphrase or null when invalid
 */
function normalizePassphrase (value) {
  if (typeof value !== 'string') return null;
  const s = value.replace(/^\s+|\s+$/g, '');
  if (!s || s.length > PASSPHRASE_MAX) return null;
  if (!/^[\x20-\x7e]+$/.test(s)) return null;
  return s;
}

/**
 * Parse `host:port` (IPv4, hostname, or `[v6]:port`). Defaults to the
 * service's local address.
 * @param {*} value
 * @returns {{ host: string, port: number }}
 */
function parseAddress (value) {
  const s = String(value || '').trim();
  if (!s) return { host: DEFAULT_HOST, port: DEFAULT_PORT };
  const v6 = s.match(/^\[([0-9a-f:.]+)\](?::(\d+))?$/i);
  if (v6) return { host: v6[1], port: v6[2] ? Number(v6[2]) : DEFAULT_PORT };
  const m = s.match(/^([a-z0-9.-]+)(?::(\d+))?$/i);
  if (!m) throw new Error(`invalid telemetry address: ${s}`);
  const port = m[2] ? Number(m[2]) : DEFAULT_PORT;
  if (port < 1024 || port > 65535) throw new Error('telemetry port must be 1024–65535');
  return { host: m[1], port };
}

function isLoopbackHost (host) {
  const h = String(host || '').toLowerCase();
  return h === 'localhost' || h === '::1' || /^127\./.test(h);
}

class TelemetryClient extends EventEmitter {
  /**
   * @param {Object} [opts]
   * @param {string} [opts.address] `host:port` (default 127.0.0.1:2942)
   * @param {function(): (string|null)} [opts.getPassphrase] read the current passphrase
   * @param {number} [opts.stallMs] reset the stream after this long without a frame (default 10000)
   * @param {number} [opts.maxBackoffMs] longest wait between reconnects (default 30000)
   */
  constructor (opts = {}) {
    super();
    this.address = parseAddress(opts.address);
    this.getPassphrase = typeof opts.getPassphrase === 'function' ? opts.getPassphrase : () => null;
    this.stallMs = opts.stallMs || 10000;
    this.maxBackoffMs = opts.maxBackoffMs || 30000;
    this.connectTimeoutMs = opts.connectTimeoutMs || 5000;
    this._running = false;
    this._session = null;
    this._req = null;
    this._timer = null;
    this._stall = null;
    this._backoff = 1000;
    this.status = { state: 'idle' };
    this.lastFrameAt = null;
    this.frames = 0;
  }

  get origin () {
    const host = this.address.host.includes(':') ? `[${this.address.host}]` : this.address.host;
    return `http://${host}:${this.address.port}`;
  }

  _setStatus (status) {
    this.status = Object.assign({ at: new Date().toISOString() }, status);
    this.emit('status', this.status);
  }

  start () {
    if (this._running) return this;
    this._running = true;
    this._backoff = 1000;
    this._connect();
    return this;
  }

  stop () {
    this._running = false;
    clearTimeout(this._timer);
    this._timer = null;
    this._teardown();
    this._setStatus({ state: 'stopped' });
    return this;
  }

  /** Retry now (e.g. after the player pasted a new passphrase). */
  restart () {
    this.stop();
    return this.start();
  }

  _teardown () {
    clearTimeout(this._stall);
    this._stall = null;
    if (this._req) {
      try { this._req.close(http2.constants.NGHTTP2_CANCEL); } catch (_) {}
      this._req = null;
    }
    if (this._session) {
      try { this._session.close(); } catch (_) {}
      try { this._session.destroy(); } catch (_) {}
      this._session = null;
    }
  }

  _retry (status, delayMs) {
    this._teardown();
    if (!this._running) return;
    const wait = delayMs != null ? delayMs : this._backoff;
    this._backoff = Math.min(this.maxBackoffMs, Math.round(this._backoff * 1.6));
    this._setStatus(Object.assign({}, status, { retryInMs: wait }));
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this._connect(), wait);
    if (this._timer.unref) this._timer.unref();
  }

  _armStall () {
    clearTimeout(this._stall);
    this._stall = setTimeout(() => {
      this._retry({ state: 'waiting', message: 'No telemetry frame for a while; reconnecting.' });
    }, this.stallMs);
    if (this._stall.unref) this._stall.unref();
  }

  /**
   * Handle the final gRPC status of the stream (headers-only or trailers).
   * @private
   */
  _finish (code, message) {
    if (!this._running) return;
    if (code === GRPC.UNAUTHENTICATED) {
      // A retry with the same passphrase fails again (and repeated wrong ones
      // trip RESOURCE_EXHAUSTED for everyone), so wait for the player.
      this._teardown();
      this._running = false;
      this._setStatus({ state: 'unauthenticated', code, message: message || 'The game refused the passphrase. Copy it again from the game (it changes when you click Regenerate).' });
      return;
    }
    if (code === GRPC.RESOURCE_EXHAUSTED) {
      return this._retry({ state: 'waiting', code, message: 'Too many wrong passphrases recently; waiting a moment.' }, 1500);
    }
    if (code === GRPC.UNAVAILABLE) {
      return this._retry({ state: 'waiting', code, message: message || 'The game has no telemetry passphrase yet. Turn on Game Telemetry in the game options.' });
    }
    if (code === GRPC.UNIMPLEMENTED) {
      return this._retry({ state: 'waiting', code, message: 'This game build does not offer sc.game.telemetry.v1 (needs Alpha 5.0 or later).' }, this.maxBackoffMs);
    }
    // OK (stream ended) or anything else: reconnect.
    this._backoff = 1000;
    this._retry({ state: 'waiting', code, message: message || 'Telemetry stream ended; reconnecting.' });
  }

  _connect () {
    if (!this._running) return;
    const passphrase = normalizePassphrase(this.getPassphrase());
    if (!passphrase) {
      this._running = false;
      this._setStatus({ state: 'no-passphrase', message: 'Paste the Game Telemetry Passphrase from the game.' });
      return;
    }
    this._setStatus({ state: 'connecting' });
    let session;
    try {
      session = http2.connect(this.origin);
    } catch (e) {
      return this._retry({ state: 'waiting', message: e.message });
    }
    this._session = session;
    const connectTimer = setTimeout(() => {
      if (this._session === session && !session.connected) {
        this._retry({ state: 'waiting', message: 'Could not reach the game telemetry service.' });
      }
    }, this.connectTimeoutMs);
    if (connectTimer.unref) connectTimer.unref();
    session.on('error', (err) => {
      if (this._session !== session) return;
      const refused = err && (err.code === 'ECONNREFUSED' || err.code === 'ECONNRESET');
      this._retry({
        state: 'waiting',
        message: refused
          ? 'Star Citizen is not running, or Game Telemetry is off.'
          : (err && err.message) || 'telemetry connection error'
      });
    });
    session.on('close', () => {
      clearTimeout(connectTimer);
      if (this._session === session && this._running) {
        this._retry({ state: 'waiting', message: 'Telemetry connection closed; reconnecting.' });
      }
    });

    const req = session.request({
      ':method': 'POST',
      ':path': `/${SERVICE}/TelemetryStream`,
      'content-type': 'application/grpc',
      te: 'trailers',
      authorization: `Bearer ${passphrase}`
    });
    this._req = req;
    const parser = new GrpcFrameParser();
    let finished = false;
    const finish = (code, message) => {
      if (finished || this._req !== req) return;
      finished = true;
      this._finish(code, message);
    };

    req.on('response', (headers) => {
      clearTimeout(connectTimer);
      const status = Number(headers[':status']);
      if (headers['grpc-status'] !== undefined) {
        // Trailers-only response: an error before any frame.
        return finish(Number(headers['grpc-status']), decodeGrpcMessage(headers['grpc-message']));
      }
      if (status !== 200) return finish(GRPC.UNKNOWN, `HTTP ${status} from the telemetry service`);
      this._backoff = 1000;
      this._setStatus({ state: 'streaming' });
      this._armStall();
    });
    req.on('data', (chunk) => {
      let messages;
      try {
        messages = parser.push(chunk);
      } catch (e) {
        return this._retry({ state: 'waiting', message: e.message });
      }
      for (const raw of messages) {
        let frame;
        try {
          frame = decode('TelemetryStreamResponse', raw);
        } catch (e) {
          this.emit('debug', `[TELEMETRY] undecodable frame: ${e.message}`);
          continue;
        }
        this.frames++;
        this.lastFrameAt = Date.now();
        this._armStall();
        this.emit('frame', frame, raw);
      }
    });
    req.on('trailers', (trailers) => {
      finish(Number(trailers['grpc-status'] || 0), decodeGrpcMessage(trailers['grpc-message']));
    });
    req.on('end', () => finish(GRPC.OK, null));
    req.on('error', (err) => {
      if (this._req !== req) return;
      this._retry({ state: 'waiting', message: (err && err.message) || 'telemetry stream error' });
    });
    req.end(grpcFrame());
  }
}

function decodeGrpcMessage (value) {
  if (!value) return null;
  try { return decodeURIComponent(String(value)); } catch (_) { return String(value); }
}

/**
 * Is anything listening on the telemetry port? (No passphrase is sent.)
 * @param {Object} [opts]
 * @param {string} [opts.address]
 * @param {number} [opts.timeoutMs]
 * @returns {Promise<boolean>}
 */
function probePort (opts = {}) {
  const net = require('net');
  const { host, port } = parseAddress(opts.address);
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok) => { socket.destroy(); resolve(ok); };
    socket.setTimeout(opts.timeoutMs || 800, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

module.exports = {
  DEFAULT_HOST,
  DEFAULT_PORT,
  GRPC,
  PASSPHRASE_MAX,
  TelemetryClient,
  normalizePassphrase,
  parseAddress,
  isLoopbackHost,
  probePort
};
