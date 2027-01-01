'use strict';

const { TYPE } = require('../../functions/dataCore');

/**
 * A small DataCore v8 database from plain objects.
 *
 * `schema` maps struct name → `{ parent, fields: { name: type } }`, where a type
 * is `'int' | 'float' | 'bool' | 'string' | 'locale' | 'enum'`, `'class:<Struct>'`,
 * `'pointer'` (an object with `type`), or `'reference'` (a record identifier);
 * a trailing `[]` makes it an array. `records` is
 * `[{ identifier, name, value: { type, … } }]`; missing fields are zero or empty.
 */
const KINDS = {
  int: [TYPE.INT32, 4], float: [TYPE.SINGLE, 4], bool: [TYPE.BOOLEAN, 1],
  string: [TYPE.STRING, 4], locale: [TYPE.LOCALE, 4], enum: [TYPE.ENUM, 4],
  pointer: [TYPE.STRONG, 8], reference: [TYPE.REFERENCE, 20]
};

function identifierBytes (text) {
  const hex = Buffer.from(String(text || '').replace(/-/g, '').padStart(32, '0'), 'hex');
  return Buffer.concat([Buffer.from(hex.subarray(0, 8)).reverse(), Buffer.from(hex.subarray(8)).reverse()]);
}

function makeDataCore (schema, records) {
  const names = Object.keys(schema);
  const tables = { text: [Buffer.from('\0')], textAt: 1, names: [Buffer.from('\0')], namesAt: 1 };
  const intern = (table, cache) => (text) => {
    if (!text) return 0;
    if (!cache.has(text)) {
      const buf = Buffer.from(`${text}\0`);
      cache.set(text, tables[`${table}At`]);
      tables[table].push(buf);
      tables[`${table}At`] += buf.length;
    }
    return cache.get(text);
  };
  const text = intern('text', new Map());
  const label = intern('names', new Map());
  const parse = (type) => {
    const array = type.endsWith('[]');
    const base = array ? type.slice(0, -2) : type;
    return base.startsWith('class:') ? { array, struct: names.indexOf(base.slice(6)), type: TYPE.CLASS } : { array, struct: 0, kind: base, type: KINDS[base][0] };
  };
  const own = (name) => Object.entries(schema[name].fields || {}).map(([field, type]) => Object.assign({ name: field }, parse(type)));
  const fields = (name) => (schema[name].parent ? fields(schema[name].parent) : []).concat(own(name));
  const instances = names.map(() => []);
  const pools = {};
  const pool = (type) => (pools[type] = pools[type] || []);

  const scalar = (field, value) => {
    const buf = Buffer.alloc(KINDS[field.kind][1]);
    if (field.kind === 'int') buf.writeInt32LE(value || 0);
    else if (field.kind === 'float') buf.writeFloatLE(value || 0);
    else if (field.kind === 'bool') buf[0] = value ? 1 : 0;
    else if (field.kind === 'reference') identifierBytes(value).copy(buf, 4);
    else if (field.kind === 'pointer') {
      buf.writeInt32LE(-1, 0);
      buf.writeInt32LE(-1, 4);
      if (value) {
        const at = add(value);
        buf.writeInt32LE(at.struct, 0);
        buf.writeInt32LE(at.instance, 4);
      }
    } else buf.writeInt32LE(text(value));
    return buf;
  };
  const encode = (name, value) => Buffer.concat([Buffer.alloc(0)].concat(fields(name).map((field) => {
    const v = value ? value[field.name] : undefined;
    if (!field.array) return field.type === TYPE.CLASS ? encode(names[field.struct], v) : scalar(field, v);
    const list = v || [];
    const head = Buffer.alloc(8);
    head.writeInt32LE(list.length, 0);
    if (field.type === TYPE.CLASS) {
      const target = instances[field.struct];
      const first = target.length;
      for (let i = 0; i < list.length; i++) target.push(null);
      list.forEach((item, i) => { target[first + i] = encode(names[field.struct], item); });
      head.writeInt32LE(first, 4);
    } else {
      const items = list.map((item) => scalar(field, item));
      head.writeInt32LE(pool(field.type).length, 4);
      pool(field.type).push(...items);
    }
    return head;
  })));
  const add = (value) => {
    const struct = names.indexOf(value.type);
    if (struct < 0) throw new Error(`fake DataCore: no struct ${value.type}`);
    const instance = instances[struct].length;
    instances[struct].push(null);
    instances[struct][instance] = encode(value.type, value);
    return { struct, instance };
  };

  const recordRows = records.map((record) => {
    const at = add(record.value);
    const row = Buffer.alloc(36);
    row.writeInt32LE(label(record.name || record.identifier), 0);
    row.writeInt32LE(text(record.file || ''), 4);
    row.writeInt32LE(-1, 8);
    row.writeInt32LE(at.struct, 12);
    identifierBytes(record.identifier).copy(row, 16);
    row.writeUInt16LE(at.instance, 32);
    return row;
  });

  const structRows = [];
  const propertyRows = [];
  for (const name of names) {
    const row = Buffer.alloc(16);
    row.writeInt32LE(label(name), 0);
    row.writeInt32LE(schema[name].parent ? names.indexOf(schema[name].parent) : -1, 4);
    row.writeUInt16LE(own(name).length, 8);
    row.writeUInt16LE(propertyRows.length, 10);
    row.writeUInt32LE(encode(name, null).length, 12);
    structRows.push(row);
    for (const field of own(name)) {
      const property = Buffer.alloc(12);
      property.writeInt32LE(label(field.name), 0);
      property.writeUInt16LE(field.struct, 4);
      property.writeUInt16LE(field.type, 6);
      property.writeUInt16LE(field.array ? 1 : 0, 8);
      propertyRows.push(property);
    }
  }
  const mappingRows = names.map((_, i) => {
    const row = Buffer.alloc(8);
    row.writeUInt32LE(instances[i].length, 0);
    row.writeInt32LE(i, 4);
    return row;
  });

  const header = Buffer.alloc(120);
  header.writeUInt32LE(8, 4);
  [structRows, propertyRows, [], mappingRows, recordRows].forEach((rows, i) => header.writeInt32LE(rows.length, 16 + i * 4));
  const at = { [TYPE.BOOLEAN]: 5, [TYPE.INT32]: 8, [TYPE.SINGLE]: 14, [TYPE.STRING]: 17, [TYPE.LOCALE]: 18, [TYPE.ENUM]: 19, [TYPE.STRONG]: 20, [TYPE.REFERENCE]: 22 };
  for (const [type, index] of Object.entries(at)) header.writeInt32LE(pool(type).length, 16 + index * 4);
  header.writeUInt32LE(tables.textAt, 112);
  header.writeUInt32LE(tables.namesAt, 116);
  const order = [TYPE.INT32, TYPE.BOOLEAN, TYPE.SINGLE, TYPE.STRING, TYPE.LOCALE, TYPE.ENUM, TYPE.STRONG, TYPE.REFERENCE];
  return Buffer.concat([
    header, ...structRows, ...propertyRows, ...mappingRows, ...recordRows,
    ...order.flatMap((type) => pool(type)), ...tables.text, ...tables.names, ...instances.flat()
  ]);
}

module.exports = { makeDataCore };
