'use strict';

const fs = require('fs');
const zlib = require('zlib');
const { crc32c } = require('../../functions/p4k');

/**
 * A small Data.p4k: ZIP64 end records, PK\x03\x14 local headers, zstd body,
 * and the game's CRC-32C and 206-byte central extra. `crc` overrides the checksum.
 */
function makeP4k (file, entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const { name, data, method = 100, crc = crc32c(data) } of entries) {
    const body = method === 100 ? zlib.zstdCompressSync(data) : method === 8 ? zlib.deflateRawSync(data) : data;
    const nameBuf = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x14034b50, 0);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    parts.push(local, nameBuf, body);
    // Sizes and offset are in the ZIP64 block; block lengths include their header.
    const extra = Buffer.alloc(206);
    for (const [at, id, length] of [[0, 0x0001, 32], [32, 0x5000, 132], [164, 0x5002, 6], [170, 0x5003, 36]]) {
      extra.writeUInt16LE(id, at);
      extra.writeUInt16LE(length, at + 2);
    }
    extra.writeBigUInt64LE(BigInt(data.length), 4);
    extra.writeBigUInt64LE(BigInt(body.length), 12);
    extra.writeBigUInt64LE(BigInt(offset), 20);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(method, 10);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(0xffffffff, 20);
    c.writeUInt32LE(0xffffffff, 24);
    c.writeUInt16LE(nameBuf.length, 28);
    c.writeUInt16LE(extra.length, 30);
    c.writeUInt32LE(0xffffffff, 42);
    central.push(c, nameBuf, extra);
    offset += 30 + nameBuf.length + body.length;
  }
  const cd = Buffer.concat(central);
  const cdOffset = offset;
  const z64 = Buffer.alloc(56);
  z64.writeUInt32LE(0x06064b50, 0);
  z64.writeBigUInt64LE(44n, 4);
  z64.writeBigUInt64LE(BigInt(entries.length), 24);
  z64.writeBigUInt64LE(BigInt(entries.length), 32);
  z64.writeBigUInt64LE(BigInt(cd.length), 40);
  z64.writeBigUInt64LE(BigInt(cdOffset), 48);
  const loc = Buffer.alloc(20);
  loc.writeUInt32LE(0x07064b50, 0);
  loc.writeBigUInt64LE(BigInt(cdOffset + cd.length), 8);
  loc.writeUInt32LE(1, 16);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0xffff, 8);
  eocd.writeUInt16LE(0xffff, 10);
  eocd.writeUInt32LE(0xffffffff, 12);
  eocd.writeUInt32LE(0xffffffff, 16);
  fs.writeFileSync(file, Buffer.concat([...parts, cd, z64, loc, eocd]));
}

module.exports = { makeP4k };
