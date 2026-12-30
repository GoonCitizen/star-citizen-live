'use strict';

/**
 * Read-only reader for Star Citizen's `Data.p4k` archive.
 *
 * `Data.p4k` is a ZIP64 archive (local headers may carry the `PK\x03\x14`
 * signature instead of `PK\x03\x04`; entries are stored, deflated, or zstd
 * compressed — method 100). GoonStrings only needs one file out of it
 * (`Data\Localization\english\global.ini`), so this module:
 *   - finds the central directory (ZIP64 end records),
 *   - scans it in chunks for one entry name (the directory is large),
 *   - reads and decompresses that entry, checking its size and checksum.
 *
 * The game stores a CRC-32C (Castagnoli) where a zip has a CRC-32; see
 * https://github.com/dolkensp/unp4k/blob/main/docs/p4k-format.md.
 *
 * The archive is opened read-only and never written. Encrypted entries are
 * refused (decompression fails); pass a base global.ini by hand instead.
 */

const fs = require('fs');
const zlib = require('zlib');

const SIG_EOCD = 0x06054b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;
const SIG_ZIP64_EOCD = 0x06064b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = [0x04034b50, 0x14034b50];
const MAX = 0xffffffff;
const CHUNK = 8 * 1024 * 1024;

const GLOBAL_INI_ENTRY = 'Data\\Localization\\english\\global.ini';

const CRC32C_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0x82f63b78 : c >>> 1;
  return c;
});

/**
 * CRC-32C of a buffer (`zlib.crc32` is the other polynomial).
 * @param {Buffer} data
 * @returns {number}
 */
function crc32c (data) {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = CRC32C_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function normalizeName (name) {
  return String(name || '').replace(/\//g, '\\').toLowerCase();
}

async function readAt (fh, position, length) {
  const buf = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const { bytesRead } = await fh.read(buf, done, length - done, position + done);
    if (!bytesRead) break;
    done += bytesRead;
  }
  return done === length ? buf : buf.subarray(0, done);
}

/**
 * Locate the central directory of an open archive.
 * @param {fs.promises.FileHandle} fh
 * @param {number} fileSize
 * @returns {Promise<{ offset: number, size: number, entries: number }>}
 */
async function centralDirectory (fh, fileSize) {
  const tailLength = Math.min(fileSize, 22 + 0xffff + 20);
  const tailStart = fileSize - tailLength;
  const tail = await readAt(fh, tailStart, tailLength);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === SIG_EOCD) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a ZIP/p4k archive (no end of central directory)');
  let entries = tail.readUInt16LE(eocd + 10);
  let size = tail.readUInt32LE(eocd + 12);
  let offset = tail.readUInt32LE(eocd + 16);
  const loc = eocd - 20;
  if (loc >= 0 && tail.readUInt32LE(loc) === SIG_ZIP64_LOCATOR) {
    const z64Offset = Number(tail.readBigUInt64LE(loc + 8));
    const z64 = await readAt(fh, z64Offset, 56);
    if (z64.readUInt32LE(0) !== SIG_ZIP64_EOCD) throw new Error('Broken ZIP64 end of central directory');
    entries = Number(z64.readBigUInt64LE(32));
    size = Number(z64.readBigUInt64LE(40));
    offset = Number(z64.readBigUInt64LE(48));
  }
  return { offset, size, entries };
}

function parseZip64Extra (extra, fields) {
  const out = Object.assign({}, fields);
  let i = 0;
  while (i + 4 <= extra.length) {
    const id = extra.readUInt16LE(i);
    const len = extra.readUInt16LE(i + 2);
    if (id === 0x0001) {
      let p = i + 4;
      const end = p + len;
      for (const key of ['usize', 'csize', 'offset']) {
        if (out[key] === MAX && p + 8 <= end) {
          out[key] = Number(extra.readBigUInt64LE(p));
          p += 8;
        }
      }
      break;
    }
    i += 4 + len;
  }
  return out;
}

/**
 * Find one entry in the archive's central directory.
 * @param {string} file Path to Data.p4k.
 * @param {string} [entryName] Archive path (either slash).
 * @returns {Promise<null|{ name: string, method: number, flags: number, crc: number, csize: number, usize: number, offset: number }>}
 */
async function findEntry (file, entryName = GLOBAL_INI_ENTRY) {
  const want = normalizeName(entryName);
  const fh = await fs.promises.open(file, 'r');
  try {
    const { size: fileSize } = await fh.stat();
    const cd = await centralDirectory(fh, fileSize);
    let pos = cd.offset;
    const end = cd.offset + cd.size;
    let buf = Buffer.alloc(0);
    while (pos < end || buf.length >= 46) {
      if (buf.length < 46 + 0xffff * 3 && pos < end) {
        const chunk = await readAt(fh, pos, Math.min(CHUNK, end - pos));
        if (!chunk.length) break;
        pos += chunk.length;
        buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
        continue;
      }
      if (buf.length < 46) break;
      if (buf.readUInt32LE(0) !== SIG_CENTRAL) throw new Error('Unexpected data in p4k central directory');
      const nameLen = buf.readUInt16LE(28);
      const extraLen = buf.readUInt16LE(30);
      const commentLen = buf.readUInt16LE(32);
      const total = 46 + nameLen + extraLen + commentLen;
      if (buf.length < total) {
        if (pos >= end) break;
        continue;
      }
      const name = buf.toString('utf8', 46, 46 + nameLen);
      if (normalizeName(name) === want) {
        const fields = parseZip64Extra(buf.subarray(46 + nameLen, 46 + nameLen + extraLen), {
          csize: buf.readUInt32LE(20),
          usize: buf.readUInt32LE(24),
          offset: buf.readUInt32LE(42)
        });
        return {
          name,
          flags: buf.readUInt16LE(8),
          method: buf.readUInt16LE(10),
          crc: buf.readUInt32LE(16),
          csize: fields.csize,
          usize: fields.usize,
          offset: fields.offset
        };
      }
      buf = buf.subarray(total);
    }
    return null;
  } finally {
    await fh.close();
  }
}

function decompress (method, data, usize) {
  if (method === 0) return data;
  if (method === 8) return zlib.inflateRawSync(data);
  if (method === 93 || method === 100) {
    if (typeof zlib.zstdDecompressSync !== 'function') {
      throw new Error('This Node.js has no zstd support (need Node 23.8+) to read Data.p4k');
    }
    return zlib.zstdDecompressSync(data, { maxOutputLength: Math.max(usize || 0, 1) });
  }
  throw new Error(`Unsupported p4k compression method ${method}`);
}

/**
 * Read and decompress one entry.
 * @param {string} file Path to Data.p4k.
 * @param {string} [entryName]
 * @returns {Promise<{ entry: object, data: Buffer }>}
 */
async function readEntry (file, entryName = GLOBAL_INI_ENTRY) {
  const entry = await findEntry(file, entryName);
  if (!entry) throw new Error(`${entryName} not found in ${file}`);
  const fh = await fs.promises.open(file, 'r');
  let raw;
  try {
    const local = await readAt(fh, entry.offset, 30);
    if (local.length < 30 || !SIG_LOCAL.includes(local.readUInt32LE(0))) {
      throw new Error('Bad p4k local file header');
    }
    const start = entry.offset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
    raw = await readAt(fh, start, entry.csize);
  } finally {
    await fh.close();
  }
  let data;
  try {
    data = decompress(entry.method, raw, entry.usize);
  } catch (e) {
    throw new Error(`Could not unpack ${entry.name} (${e.message}); it may be encrypted — pass a base global.ini instead`);
  }
  // An archive repacked by an ordinary zip tool has the zip CRC-32 instead.
  if (data.length !== entry.usize || (crc32c(data) !== entry.crc && zlib.crc32(data) !== entry.crc)) {
    throw new Error(`${entry.name} in Data.p4k is damaged (checksum mismatch); verify the game files in the RSI Launcher`);
  }
  return { entry, data };
}

module.exports = {
  GLOBAL_INI_ENTRY,
  crc32c,
  findEntry,
  readEntry,
  centralDirectory,
  normalizeName
};
