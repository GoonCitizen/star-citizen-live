'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');
const { DataCore } = require('../../functions/dataCore');
const { makeDataCore } = require('../helpers/fakeDataCore');

const A = '11111111-2222-3333-4444-555555555555';
const B = '99999999-8888-7777-6666-0123456789ab';
const schema = {
  Base: { fields: { title: 'locale', amount: 'int' } },
  Contract: { parent: 'Base', fields: { chance: 'float', once: 'bool', place: 'class:Place', stops: 'class:Place[]', results: 'pointer[]', next: 'reference', tags: 'string[]' } },
  Place: { fields: { name: 'string', distance: 'int' } },
  Result: { fields: { reward: 'reference' } }
};

function sample () {
  return makeDataCore(schema, [
    { identifier: A, name: 'Contract.One', file: 'libs/one.xml', value: { type: 'Contract', title: '@t', amount: -5, chance: 0.5, once: true, place: { name: 'Orison', distance: 7 }, stops: [{ name: 'a' }, { name: 'b', distance: 2 }], results: [{ type: 'Result', reward: B }, null], next: B, tags: ['x', 'y'] } },
    { identifier: B, name: 'Base.Two', value: { type: 'Base', title: '@two' } }
  ]);
}

describe('DataCore reader', () => {
  it('decodes inherited fields, classes, arrays, pointers, and links', () => {
    const db = new DataCore(sample());
    const [one] = db.recordsOf('Contract');
    assert.strictEqual(one.identifier, A);
    assert.strictEqual(db.fileOf(one), 'libs/one.xml');
    const value = db.read(one);
    assert.deepStrictEqual(value, {
      type: 'Contract',
      title: '@t',
      amount: -5,
      chance: 0.5,
      once: true,
      place: { type: 'Place', name: 'Orison', distance: 7 },
      stops: [{ type: 'Place', name: 'a', distance: 0 }, { type: 'Place', name: 'b', distance: 2 }],
      results: [{ type: 'Result', reward: { recordIdentifier: B } }, null],
      next: { recordIdentifier: B },
      tags: ['x', 'y']
    });
    assert.strictEqual(db.read(value.next).title, '@two');
    assert.strictEqual(db.read(null), null);
    assert.strictEqual(db.read({ recordIdentifier: '00000000-0000-0000-0000-000000000001' }), null);
  });

  it('finds records by type, including derived types', () => {
    const db = new DataCore(sample());
    assert.deepStrictEqual(db.recordsOf('Base').map((r) => r.name), ['Contract.One', 'Base.Two']);
    assert.deepStrictEqual(db.recordsOf('Missing'), []);
  });

  it('refuses versions it does not know and files cut short', () => {
    const data = sample();
    assert.throws(() => new DataCore(data.subarray(0, data.length - 1)), /cut short/);
    assert.throws(() => new DataCore(Buffer.alloc(10)), /too short/);
    data.writeUInt32LE(9, 4);
    assert.throws(() => new DataCore(data), /Unsupported DataCore version 9/);
  });
});
