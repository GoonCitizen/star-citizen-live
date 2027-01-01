'use strict';

/**
 * Read-only reader for Star Citizen's DataCore database (`Data\Game2.dcb`
 * inside `Data.p4k`): the game's own tables of contracts, reputation rewards,
 * blueprints, and items.
 *
 * Layout (little endian), as documented by the unp4k and StarBreaker projects:
 *   header (120 bytes: version, then one count per table), struct / property /
 *   enum definitions, data mappings, records, the value arrays, two string
 *   tables (values, then names), and the struct instances.
 *
 * Records are decoded on demand into plain objects. Owned children (classes and
 * strong pointers) are decoded in place; links to other records become
 * `{ recordIdentifier }` and weak links `{ weak: true, … }`, so a cycle in the
 * game data can never make a read endless.
 *
 * Pure: buffer in, objects out.
 */

const HEADER_SIZE = 120;
const EMPTY_IDENTIFIER = '00000000-0000-0000-0000-000000000000';
const MAX_DEPTH = 64;

const TYPE = {
  BOOLEAN: 0x01, INT8: 0x02, INT16: 0x03, INT32: 0x04, INT64: 0x05,
  UINT8: 0x06, UINT16: 0x07, UINT32: 0x08, UINT64: 0x09,
  STRING: 0x0a, SINGLE: 0x0b, DOUBLE: 0x0c, LOCALE: 0x0d, GUID: 0x0e, ENUM: 0x0f,
  CLASS: 0x10, STRONG: 0x110, WEAK: 0x210, REFERENCE: 0x310
};

const SIZE = {
  [TYPE.BOOLEAN]: 1, [TYPE.INT8]: 1, [TYPE.INT16]: 2, [TYPE.INT32]: 4, [TYPE.INT64]: 8,
  [TYPE.UINT8]: 1, [TYPE.UINT16]: 2, [TYPE.UINT32]: 4, [TYPE.UINT64]: 8,
  [TYPE.STRING]: 4, [TYPE.SINGLE]: 4, [TYPE.DOUBLE]: 8, [TYPE.LOCALE]: 4, [TYPE.GUID]: 16,
  [TYPE.ENUM]: 4, [TYPE.STRONG]: 8, [TYPE.WEAK]: 8, [TYPE.REFERENCE]: 20
};

/** Value arrays in file order. */
const ARRAYS = [
  TYPE.INT8, TYPE.INT16, TYPE.INT32, TYPE.INT64, TYPE.UINT8, TYPE.UINT16, TYPE.UINT32, TYPE.UINT64,
  TYPE.BOOLEAN, TYPE.SINGLE, TYPE.DOUBLE, TYPE.GUID, TYPE.STRING, TYPE.LOCALE, TYPE.ENUM,
  TYPE.STRONG, TYPE.WEAK, TYPE.REFERENCE
];

/** Value counts in header order, from byte 36. */
const COUNTS = [
  TYPE.BOOLEAN, TYPE.INT8, TYPE.INT16, TYPE.INT32, TYPE.INT64, TYPE.UINT8, TYPE.UINT16, TYPE.UINT32,
  TYPE.UINT64, TYPE.SINGLE, TYPE.DOUBLE, TYPE.GUID, TYPE.STRING, TYPE.LOCALE, TYPE.ENUM,
  TYPE.STRONG, TYPE.WEAK, TYPE.REFERENCE
];

/** The game stores identifiers as two byte-swapped halves. */
function readIdentifier (buf, at) {
  const h = (i) => buf[at + i].toString(16).padStart(2, '0');
  return `${h(7)}${h(6)}${h(5)}${h(4)}-${h(3)}${h(2)}-${h(1)}${h(0)}-${h(15)}${h(14)}-${h(13)}${h(12)}${h(11)}${h(10)}${h(9)}${h(8)}`;
}

class DataCore {
  /** @param {Buffer} data The whole `.dcb` file. */
  constructor (data) {
    if (!Buffer.isBuffer(data) || data.length < HEADER_SIZE) throw new Error('Not a DataCore database (too short)');
    this.data = data;
    this.version = data.readUInt32LE(4);
    if (this.version !== 6 && this.version !== 8) {
      throw new Error(`Unsupported DataCore version ${this.version}; this game build needs a newer GoonCitizen`);
    }
    const count = (i) => data.readInt32LE(16 + i * 4);
    const [structs, properties, enums, mappings, records] = [0, 1, 2, 3, 4].map(count);
    const counts = {};
    COUNTS.forEach((type, i) => { counts[type] = count(5 + i); });
    const enumOptions = count(23);
    const textLength = data.readUInt32LE(112);
    const nameLength = data.readUInt32LE(116);

    const recordSize = this.version >= 8 ? 36 : 32;
    let at = HEADER_SIZE;
    const take = (length) => {
      const start = at;
      at += length;
      if (length < 0 || at > data.length) throw new Error('DataCore database is cut short');
      return start;
    };
    const structAt = take(structs * 16);
    const propertyAt = take(properties * 12);
    take(enums * 8);
    const mappingAt = take(mappings * 8);
    const recordAt = take(records * recordSize);
    this._arrays = {};
    for (const type of ARRAYS) this._arrays[type] = { start: take(counts[type] * SIZE[type]), count: counts[type] };
    take(enumOptions * 4);
    this._text = take(textLength);
    this._names = take(nameLength);
    this._textEnd = this._text + textLength;
    this._namesEnd = this._names + nameLength;
    this._strings = new Map();

    this.structs = [];
    this._structByName = new Map();
    for (let i = 0; i < structs; i++) {
      const o = structAt + i * 16;
      const struct = {
        name: this._name(data.readInt32LE(o)),
        parent: data.readInt32LE(o + 4),
        propertyCount: data.readUInt16LE(o + 8),
        firstProperty: data.readUInt16LE(o + 10),
        size: data.readUInt32LE(o + 12),
        start: -1,
        count: 0,
        fields: null
      };
      this.structs.push(struct);
      this._structByName.set(struct.name, i);
    }
    this._property = (i) => {
      const o = propertyAt + i * 12;
      return {
        name: this._name(data.readInt32LE(o)),
        struct: data.readUInt16LE(o + 4),
        type: data.readUInt16LE(o + 6),
        array: data.readUInt16LE(o + 8) !== 0
      };
    };
    for (let i = 0; i < mappings; i++) {
      const o = mappingAt + i * 8;
      const n = data.readUInt32LE(o);
      const struct = this.structs[data.readInt32LE(o + 4)];
      if (!struct) throw new Error('DataCore database is damaged (bad data mapping)');
      struct.count = n;
      struct.start = take(n * struct.size);
    }

    this.records = [];
    this._recordByIdentifier = new Map();
    for (let i = 0; i < records; i++) {
      let o = recordAt + i * recordSize;
      const record = { name: this._name(data.readInt32LE(o)), file: data.readInt32LE(o + 4) };
      o += this.version >= 8 ? 12 : 8;
      record.struct = data.readInt32LE(o);
      record.identifier = readIdentifier(data, o + 4);
      record.instance = data.readUInt16LE(o + 20);
      this.records.push(record);
      this._recordByIdentifier.set(record.identifier, record);
    }
  }

  _string (start, end, offset) {
    if (offset < 0 || start + offset >= end) return '';
    const from = start + offset;
    const cached = this._strings.get(from);
    if (cached !== undefined) return cached;
    let to = this.data.indexOf(0, from);
    if (to < 0 || to > end) to = end;
    const value = this.data.toString('utf8', from, to);
    this._strings.set(from, value);
    return value;
  }

  _name (offset) { return this._string(this._names, this._namesEnd, offset); }

  _value (offset) { return this._string(this._text, this._textEnd, offset); }

  /** Fields of a struct, parents first. */
  _fields (index) {
    const struct = this.structs[index];
    if (struct.fields) return struct.fields;
    const own = [];
    for (let i = 0; i < struct.propertyCount; i++) own.push(this._property(struct.firstProperty + i));
    struct.fields = struct.parent >= 0 ? this._fields(struct.parent).concat(own) : own;
    return struct.fields;
  }

  /** Whether a struct is, or descends from, a named struct. */
  _isA (index, name) {
    for (let i = index; i >= 0; i = this.structs[i].parent) if (this.structs[i].name === name) return true;
    return false;
  }

  /** @param {string} structName @returns {Array<object>} Records of that type or a type derived from it. */
  recordsOf (structName) {
    if (!this._structByName.has(structName)) return [];
    const wanted = this.structs.map((_, i) => this._isA(i, structName));
    return this.records.filter((r) => wanted[r.struct]);
  }

  /** @param {string} identifier @returns {object|null} */
  record (identifier) { return this._recordByIdentifier.get(identifier) || null; }

  /** @param {object} record @returns {string} Source path of a record. */
  fileOf (record) { return this._value(record.file); }

  /**
   * Decode a record, or follow a `{ recordIdentifier }` link.
   * @param {object|null} target
   * @returns {object|null} Plain object with `type`, or null when the link is empty.
   */
  read (target) {
    const record = target && target.recordIdentifier ? this.record(target.recordIdentifier) : target;
    if (!record || record.struct === undefined) return null;
    return this._instance(record.struct, record.instance, 0);
  }

  _instance (index, instance, depth) {
    const struct = this.structs[index];
    if (!struct || instance < 0 || instance >= struct.count || depth > MAX_DEPTH) return null;
    return this._struct(index, struct.start + instance * struct.size, depth).value;
  }

  _struct (index, at, depth) {
    const value = { type: this.structs[index].name };
    for (const field of this._fields(index)) {
      if (field.array) {
        value[field.name] = this._array(field, this.data.readInt32LE(at), this.data.readInt32LE(at + 4), depth);
        at += 8;
      } else if (field.type === TYPE.CLASS) {
        const inner = this._struct(field.struct, at, depth + 1);
        value[field.name] = inner.value;
        at = inner.at;
      } else {
        value[field.name] = this._scalar(field.type, at, depth);
        at += SIZE[field.type];
      }
    }
    return { value, at };
  }

  _array (field, count, first, depth) {
    const out = [];
    if (field.type === TYPE.CLASS) {
      for (let i = 0; i < count; i++) out.push(this._instance(field.struct, first + i, depth + 1));
      return out;
    }
    const pool = this._arrays[field.type];
    if (!pool) throw new Error(`Unknown DataCore type ${field.type}`);
    if (count > 0 && (first < 0 || first + count > pool.count)) throw new Error('DataCore database is damaged (array out of range)');
    for (let i = 0; i < count; i++) out.push(this._scalar(field.type, pool.start + (first + i) * SIZE[field.type], depth));
    return out;
  }

  _scalar (type, at, depth) {
    const data = this.data;
    switch (type) {
      case TYPE.BOOLEAN: return data[at] !== 0;
      case TYPE.INT8: return data.readInt8(at);
      case TYPE.INT16: return data.readInt16LE(at);
      case TYPE.INT32: return data.readInt32LE(at);
      case TYPE.INT64: return Number(data.readBigInt64LE(at));
      case TYPE.UINT8: return data[at];
      case TYPE.UINT16: return data.readUInt16LE(at);
      case TYPE.UINT32: return data.readUInt32LE(at);
      case TYPE.UINT64: return Number(data.readBigUInt64LE(at));
      case TYPE.SINGLE: return data.readFloatLE(at);
      case TYPE.DOUBLE: return data.readDoubleLE(at);
      case TYPE.STRING: case TYPE.LOCALE: case TYPE.ENUM: return this._value(data.readInt32LE(at));
      case TYPE.GUID: return readIdentifier(data, at);
      case TYPE.STRONG: {
        const struct = data.readInt32LE(at);
        return struct < 0 ? null : this._instance(struct, data.readInt32LE(at + 4), depth + 1);
      }
      case TYPE.WEAK: {
        const struct = data.readInt32LE(at);
        return struct < 0 ? null : { weak: true, struct, instance: data.readInt32LE(at + 4) };
      }
      case TYPE.REFERENCE: {
        const recordIdentifier = readIdentifier(data, at + 4);
        return recordIdentifier === EMPTY_IDENTIFIER ? null : { recordIdentifier };
      }
      default: throw new Error(`Unknown DataCore type ${type}`);
    }
  }
}

module.exports = { DataCore, TYPE, readIdentifier, EMPTY_IDENTIFIER };
