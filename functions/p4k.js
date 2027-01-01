'use strict';

/**
 * Read-only reader for Star Citizen's `Data.p4k` archive.
 *
 * `Data.p4k` is a ZIP64 archive (local headers may carry the `PK\x03\x14`
 * signature instead of `PK\x03\x04`; entries are stored, deflated, or zstd
 * compressed — method 100). GoonStrings only needs two files out of it (the
 * English text and the DataCore database), so this module:
 *   - finds the central directory (ZIP64 end records),
 *   - scans it in chunks for the entry names (the directory is large),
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
const DATABASE_ENTRY = 'Data\\Game2.dcb';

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

const DOWNLOADING = 'Star Citizen is still downloading (this part of Data.p4k has not arrived yet); try again when the RSI Launcher has finished';

/** Whether packed data has a 4 KiB run of zeros, which only a missing part does. */
function hasEmptyBlock (data) {
  const block = 4096;
  const zeros = Buffer.alloc(block);
  for (let i = 0; i + block <= data.length; i += block) {
    if (data[i] === 0 && data.compare(zeros, 0, block, i, i + block) === 0) return true;
  }
  return false;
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
 * Find entries in the archive's central directory, in one pass.
 * @param {string} file Path to Data.p4k.
 * @param {Array<string>} entryNames Archive paths (either slash).
 * @returns {Promise<Array<null|{ name: string, method: number, flags: number, crc: number, csize: number, usize: number, offset: number }>>}
 *   One result per name, null where there is no such entry.
 */
async function findEntries (file, entryNames) {
  const wanted = entryNames.map(normalizeName);
  const found = entryNames.map(() => null);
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
      const at = wanted.indexOf(normalizeName(name));
      if (at >= 0) {
        const fields = parseZip64Extra(buf.subarray(46 + nameLen, 46 + nameLen + extraLen), {
          csize: buf.readUInt32LE(20),
          usize: buf.readUInt32LE(24),
          offset: buf.readUInt32LE(42)
        });
        found[at] = {
          name,
          flags: buf.readUInt16LE(8),
          method: buf.readUInt16LE(10),
          crc: buf.readUInt32LE(16),
          csize: fields.csize,
          usize: fields.usize,
          offset: fields.offset
        };
        if (found.every(Boolean)) return found;
      }
      buf = buf.subarray(total);
    }
    return found;
  } finally {
    await fh.close();
  }
}

/**
 * Find one entry.
 * @param {string} file Path to Data.p4k.
 * @param {string} [entryName] Archive path (either slash).
 * @returns {Promise<null|object>}
 */
async function findEntry (file, entryName = GLOBAL_INI_ENTRY) {
  return (await findEntries(file, [entryName]))[0];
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
  let arrived = true;
  try {
    const local = await readAt(fh, entry.offset, 30);
    // The launcher writes the index first and fills the files in afterwards.
    if (local.every((byte) => byte === 0)) throw new Error(DOWNLOADING);
    if (local.length < 30 || !SIG_LOCAL.includes(local.readUInt32LE(0))) {
      throw new Error('Bad p4k local file header');
    }
    const start = entry.offset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
    raw = await readAt(fh, start, entry.csize);
    arrived = !hasEmptyBlock(raw);
  } finally {
    await fh.close();
  }
  let data;
  try {
    data = decompress(entry.method, raw, entry.usize);
  } catch (e) {
    if (!arrived) throw new Error(DOWNLOADING);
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
  DATABASE_ENTRY,
  crc32c,
  findEntry,
  findEntries,
  readEntry,
  centralDirectory,
  normalizeName
};
