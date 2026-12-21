'use strict';

/**
 * Minimal Protocol Buffers decoder + gRPC message framing for the Star
 * Citizen telemetry service, with no dependencies. The schema tables live in
 * `scTelemetrySchema.js`.
 *
 * Decoding follows proto3: unknown fields are skipped (a game patch may add
 * fields inside `v1`), repeated scalars are accepted packed or unpacked, and
 * a present message gets proto3 defaults for its plain scalar fields
 * (`optional` scalars and sub-messages stay `undefined` when unset).
 * 64-bit integers become Numbers when safe, else decimal strings.
 */

const { ENUMS, MESSAGES } = require('./scTelemetrySchema');

const SCALARS = new Set(['bool', 'float', 'double', 'int32', 'int64', 'uint32', 'uint64', 'string']);

const DEFAULTS = {
  bool: false,
  float: 0,
  double: 0,
  int32: 0,
  int64: 0,
  uint32: 0,
  uint64: 0,
  string: ''
};

class ProtoReader {
  constructor (buf) {
    this.buf = buf;
    this.pos = 0;
  }

  get done () { return this.pos >= this.buf.length; }

  varint () {
    let result = 0n;
    let shift = 0n;
    for (let i = 0; i < 10; i++) {
      if (this.pos >= this.buf.length) throw new Error('truncated varint');
      const b = this.buf[this.pos++];
      result |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) return result;
      shift += 7n;
    }
    throw new Error('varint too long');
  }

  bytes () {
    const len = Number(this.varint());
    if (len < 0 || this.pos + len > this.buf.length) throw new Error('truncated length-delimited field');
    const out = this.buf.subarray(this.pos, this.pos + len);
    this.pos += len;
    return out;
  }

  fixed32 () {
    if (this.pos + 4 > this.buf.length) throw new Error('truncated fixed32');
    const out = this.buf.subarray(this.pos, this.pos + 4);
    this.pos += 4;
    return out;
  }

  fixed64 () {
    if (this.pos + 8 > this.buf.length) throw new Error('truncated fixed64');
    const out = this.buf.subarray(this.pos, this.pos + 8);
    this.pos += 8;
    return out;
  }

  skip (wireType) {
    if (wireType === 0) this.varint();
    else if (wireType === 1) this.fixed64();
    else if (wireType === 2) this.bytes();
    else if (wireType === 5) this.fixed32();
    else throw new Error(`unsupported wire type ${wireType}`);
  }
}

function bigToNumber (v) {
  return (v <= BigInt(Number.MAX_SAFE_INTEGER) && v >= BigInt(Number.MIN_SAFE_INTEGER)) ? Number(v) : v.toString();
}

function enumName (type, n) {
  const names = ENUMS[type];
  const name = names && n >= 0 && n < names.length ? names[n] : null;
  return name || n; // unknown values (added by a patch) stay numeric
}

/**
 * Wire type a field of this type is normally sent with.
 * @private
 */
function wireTypeFor (type) {
  if (type === 'float') return 5;
  if (type === 'double') return 1;
  if (type === 'string' || MESSAGES[type]) return 2;
  return 0; // varint scalars + enums
}

function readScalar (reader, type, wireType) {
  switch (type) {
    case 'float': return wireType === 5 ? reader.fixed32().readFloatLE(0) : null;
    case 'double': return wireType === 1 ? reader.fixed64().readDoubleLE(0) : null;
    case 'string': return wireType === 2 ? reader.bytes().toString('utf8') : null;
    case 'bool': return wireType === 0 ? reader.varint() !== 0n : null;
    case 'int32': return wireType === 0 ? Number(BigInt.asIntN(32, reader.varint())) : null;
    case 'uint32': return wireType === 0 ? Number(BigInt.asUintN(32, reader.varint())) : null;
    case 'int64': return wireType === 0 ? bigToNumber(BigInt.asIntN(64, reader.varint())) : null;
    case 'uint64': return wireType === 0 ? bigToNumber(BigInt.asUintN(64, reader.varint())) : null;
    default: // enum
      return wireType === 0 ? enumName(type, Number(BigInt.asIntN(32, reader.varint()))) : null;
  }
}

/**
 * Decode one protobuf message by schema name.
 * @param {string} typeName key of `MESSAGES`
 * @param {Buffer|Uint8Array} buf
 * @returns {Object}
 */
function decode (typeName, buf) {
  const fields = MESSAGES[typeName];
  if (!fields) throw new Error(`unknown message type: ${typeName}`);
  const reader = new ProtoReader(Buffer.isBuffer(buf) ? buf : Buffer.from(buf));
  const out = {};
  while (!reader.done) {
    const key = Number(reader.varint());
    const no = key >>> 3;
    const wireType = key & 7;
    const field = fields[no];
    if (!field) { reader.skip(wireType); continue; }
    const [name, type, flags = ''] = field;
    const repeated = flags.includes('r');
    if (MESSAGES[type]) {
      if (wireType !== 2) { reader.skip(wireType); continue; }
      const value = decode(type, reader.bytes());
      if (repeated) (out[name] = out[name] || []).push(value);
      else out[name] = value;
      continue;
    }
    // Packed repeated scalar / enum.
    if (repeated && wireType === 2 && type !== 'string') {
      const inner = new ProtoReader(reader.bytes());
      const list = out[name] = out[name] || [];
      const innerWire = wireTypeFor(type);
      while (!inner.done) list.push(readScalar(inner, type, innerWire));
      continue;
    }
    const value = readScalar(reader, type, wireType);
    if (value === null) { reader.skip(wireType); continue; }
    if (repeated) (out[name] = out[name] || []).push(value);
    else out[name] = value;
  }
  // proto3 defaults for plain (non-optional) scalars and enums.
  for (const no of Object.keys(fields)) {
    const [name, type, flags = ''] = fields[no];
    if (out[name] !== undefined) continue;
    if (flags.includes('r')) { out[name] = []; continue; }
    if (flags.includes('o') || MESSAGES[type]) continue;
    out[name] = SCALARS.has(type) ? DEFAULTS[type] : enumName(type, 0);
  }
  return out;
}

/**
 * Wrap a serialized message in a gRPC length-prefixed frame (uncompressed).
 * @param {Buffer} [message] empty for `TelemetryStreamRequest {}`
 * @returns {Buffer}
 */
function grpcFrame (message = Buffer.alloc(0)) {
  const head = Buffer.alloc(5);
  head.writeUInt8(0, 0);
  head.writeUInt32BE(message.length, 1);
  return Buffer.concat([head, message]);
}

/**
 * Incremental parser for gRPC length-prefixed messages on a response stream.
 * Call `push(chunk)`; it returns every complete message body so far.
 */
class GrpcFrameParser {
  constructor (opts = {}) {
    this.maxMessageBytes = opts.maxMessageBytes || 4 * 1024 * 1024;
    this.buf = Buffer.alloc(0);
  }

  push (chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : Buffer.from(chunk);
    const out = [];
    while (this.buf.length >= 5) {
      const compressed = this.buf.readUInt8(0);
      const len = this.buf.readUInt32BE(1);
      if (len > this.maxMessageBytes) throw new Error(`gRPC message too large (${len} bytes)`);
      if (this.buf.length < 5 + len) break;
      if (compressed) throw new Error('compressed gRPC message (not requested)');
      out.push(this.buf.subarray(5, 5 + len));
      this.buf = this.buf.subarray(5 + len);
    }
    return out;
  }
}

/**
 * Encode a varint (for tests and `TriggerGameActionRequest`, which this app
 * does not send today).
 * @private
 */
function encodeVarint (n) {
  let v = BigInt(n);
  const out = [];
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v !== 0n) b |= 0x80;
    out.push(b);
  } while (v !== 0n);
  return Buffer.from(out);
}

module.exports = {
  ProtoReader,
  GrpcFrameParser,
  decode,
  grpcFrame,
  encodeVarint
};
