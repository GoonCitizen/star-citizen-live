'use strict';

/**
 * Test helpers for Star Citizen game telemetry: a schema-driven protobuf
 * encoder (the inverse of functions/scTelemetryProto.decode) and a mock
 * GameTelemetryService over node:http2 that behaves as the SDK documents
 * (Bearer passphrase, UNAUTHENTICATED / UNAVAILABLE, server-streamed frames).
 */

const http2 = require('http2');

const { ENUMS, MESSAGES, SERVICE } = require('../../functions/scTelemetrySchema');
const { encodeVarint, grpcFrame } = require('../../functions/scTelemetryProto');

function key (no, wire) { return encodeVarint((no << 3) | wire); }

function lenDelim (no, buf) { return Buffer.concat([key(no, 2), encodeVarint(buf.length), buf]); }

function scalar (no, type, value) {
  switch (type) {
    case 'float': { const b = Buffer.alloc(4); b.writeFloatLE(value); return Buffer.concat([key(no, 5), b]); }
    case 'double': { const b = Buffer.alloc(8); b.writeDoubleLE(value); return Buffer.concat([key(no, 1), b]); }
    case 'string': return lenDelim(no, Buffer.from(String(value), 'utf8'));
    case 'bool': return Buffer.concat([key(no, 0), encodeVarint(value ? 1 : 0)]);
    case 'int32':
    case 'int64': return Buffer.concat([key(no, 0), encodeVarint(BigInt.asUintN(64, BigInt(value)))]);
    case 'uint32':
    case 'uint64': return Buffer.concat([key(no, 0), encodeVarint(BigInt(value))]);
    default: { // enum by short name or number
      const n = typeof value === 'number' ? value : ENUMS[type].indexOf(value);
      if (n < 0) throw new Error(`unknown ${type} value ${value}`);
      return Buffer.concat([key(no, 0), encodeVarint(n)]);
    }
  }
}

/**
 * @param {string} typeName
 * @param {Object} obj field names as in the schema
 * @param {Object} [opts] `{ packed: true }` packs repeated floats
 * @returns {Buffer}
 */
function encode (typeName, obj, opts = {}) {
  const fields = MESSAGES[typeName];
  const parts = [];
  for (const no of Object.keys(fields).map(Number)) {
    const [name, type, flags = ''] = fields[no];
    const value = obj[name];
    if (value === undefined || value === null) continue;
    const values = flags.includes('r') ? value : [value];
    if (flags.includes('r') && opts.packed && type === 'float') {
      const b = Buffer.alloc(4 * values.length);
      values.forEach((v, i) => b.writeFloatLE(v, i * 4));
      parts.push(lenDelim(no, b));
      continue;
    }
    for (const v of values) {
      parts.push(MESSAGES[type] ? lenDelim(no, encode(type, v, opts)) : scalar(no, type, v));
    }
  }
  return Buffer.concat(parts);
}

/**
 * Mock game telemetry server.
 * @param {Object} opts
 * @param {string} opts.passphrase
 * @param {Array<Object>} [opts.frames] TelemetryStreamResponse objects to stream
 * @param {number} [opts.intervalMs]
 * @returns {Promise<{ address: string, port: number, calls: Array<Object>, close: Function, setPassphrase: Function }>}
 */
function startMockService (opts = {}) {
  let passphrase = opts.passphrase;
  const calls = [];
  const server = http2.createServer();
  const sessions = new Set();
  server.on('session', (s) => { sessions.add(s); s.on('close', () => sessions.delete(s)); });
  server.on('stream', (stream, headers) => {
    calls.push({ path: headers[':path'], authorization: headers.authorization || null, contentType: headers['content-type'] });
    const fail = (code, message) => stream.respond({ ':status': 200, 'content-type': 'application/grpc', 'grpc-status': String(code), 'grpc-message': encodeURIComponent(message) }, { endStream: true });
    if (headers[':path'] !== `/${SERVICE}/TelemetryStream`) return fail(12, 'unimplemented');
    if (!passphrase) return fail(14, 'no passphrase yet');
    if (headers.authorization !== `Bearer ${passphrase}`) return fail(16, 'bad passphrase');
    stream.respond({ ':status': 200, 'content-type': 'application/grpc' }, { waitForTrailers: true });
    stream.on('wantTrailers', () => stream.sendTrailers({ 'grpc-status': '0' }));
    const frames = (opts.frames || []).slice();
    const timer = setInterval(() => {
      if (stream.destroyed || stream.closed) return clearInterval(timer);
      const frame = frames.shift();
      if (!frame) { clearInterval(timer); if (opts.endAfterFrames) stream.end(); return; }
      stream.write(grpcFrame(encode('TelemetryStreamResponse', frame)));
    }, opts.intervalMs || 5);
    stream.on('close', () => clearInterval(timer));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({
        address: `127.0.0.1:${port}`,
        port,
        calls,
        setPassphrase: (p) => { passphrase = p; },
        close: () => new Promise((r) => { server.close(() => r()); for (const s of sessions) s.destroy(); })
      });
    });
  });
}

module.exports = { encode, startMockService };
