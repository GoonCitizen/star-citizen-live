'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');

const { parseStanding, standingLevel, formatStanding, overlayStance } = require('../../functions/contactStanding');
const contacts = require('../../functions/contacts');
const { createIdentity } = require('../../functions/identity');

function memoryStore () {
  const cols = {};
  const col = (name) => cols[name] || (cols[name] = {});
  return {
    all: (n) => Object.values(col(n)),
    get: (n, id) => col(n)[id] || null,
    put: (n, id, r) => { col(n)[id] = r; },
    del: (n, id) => delete col(n)[id]
  };
}

const key = () => createIdentity().pubkey;
const bare = (pk) => pk.slice(2);

describe('contact standing', () => {
  it('accepts -10 to +10 with one decimal and refuses the rest', () => {
    assert.strictEqual(parseStanding(10), 10);
    assert.strictEqual(parseStanding('-10'), -10);
    assert.strictEqual(parseStanding(2.449), 2.4);
    assert.ok(Object.is(parseStanding(-0.01), 0));
    assert.strictEqual(parseStanding(null), null);
    assert.strictEqual(parseStanding(''), null);
    for (const bad of [10.1, -11, NaN, Infinity, 'friend', true, [], {}]) {
      assert.throws(() => parseStanding(bad), { code: 'BAD_REQUEST' }, String(bad));
    }
  });

  it('uses the EVE bands and keeps unset apart from neutral', () => {
    const level = (n) => (standingLevel(n) || { key: null }).key;
    assert.deepStrictEqual([10, 5.1, 5, 0.1, 0, -0.1, -5, -5.1, -10, null].map(level),
      ['excellent', 'excellent', 'good', 'good', 'neutral', 'bad', 'bad', 'terrible', 'terrible', null]);
    assert.strictEqual(formatStanding(5), '+5.0');
    assert.strictEqual(formatStanding(-7.5), '−7.5');
    assert.strictEqual(formatStanding(null), '');
    assert.deepStrictEqual([5, 0, -5, -10, null].map(overlayStance), [null, null, 'wary', 'hostile', null]);
  });
});

describe('contacts', () => {
  it('merges groups, peers, and added people into one row each, without the operator', () => {
    const [me, bob, carol] = [key(), key(), key()];
    const store = memoryStore();
    contacts.putRecord(store, { owner: me, actor: bob, standing: 5 });
    contacts.putRecord(store, { owner: me, actor: 'discord:12345', handle: 'Dee', saved: true });
    const rows = contacts.buildContacts({
      self: me,
      records: contacts.listRecords(store, { owner: me }),
      groups: [{ id: 'g1', name: 'Wing', members: [me, bob] }, { id: 'g2', name: 'Org', members: [bare(bob)] }],
      people: [{ pubkey: bob, nickname: 'Bob', online: true }, { pubkey: carol, nickname: 'Carol' }, { pubkey: me }],
      notes: [{ subject: bare(bob) }]
    });
    assert.deepStrictEqual(rows.map((r) => r.name), ['Bob', 'Carol', 'Dee']);
    const [b, c, d] = rows;
    assert.deepStrictEqual(b.sources, ['group', 'peer']);
    assert.deepStrictEqual(b.groups.map((g) => g.name), ['Wing', 'Org']);
    assert.deepStrictEqual([b.standing, b.level, b.noteCount, b.online, b.pubkey], [5, 'good', 1, true, bob]);
    assert.deepStrictEqual([c.standing, c.level, c.sources], [null, null, ['peer']]);
    assert.deepStrictEqual(d.sources, ['saved']);
  });

  it('treats linked keys as one person and lets the newest decision win', () => {
    const [me, a, b] = [key(), key(), key()];
    const linked = [bare(a), bare(b), 'discord:777'];
    const rows = contacts.buildContacts({
      self: me,
      keysOf: (k) => (linked.includes(k) ? linked : [k]),
      records: [
        { actor: 'discord:777', standing: -10, saved: false, updatedAt: '2026-12-02' },
        { actor: bare(a), standing: 10, saved: false, updatedAt: '2026-12-01' }
      ],
      people: [{ pubkey: a, nickname: 'Main' }, { pubkey: b, nickname: 'Alt' }]
    });
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].standing, -10);
    assert.strictEqual(rows[0].aliases.length, 3);
  });

  it('keeps each owner apart, keeps absent fields, and forgets on request', () => {
    const [me, other, bob] = [key(), key(), key()];
    const store = memoryStore();
    contacts.putRecord(store, { owner: me, actor: bob, standing: -5, handle: 'Bob' });
    contacts.putRecord(store, { owner: other, actor: bob, standing: 10 });
    const renamed = contacts.putRecord(store, { owner: me, actor: bare(bob), handle: 'Bobby' });
    assert.deepStrictEqual([renamed.standing, renamed.handle], [-5, 'Bobby']);
    assert.strictEqual(contacts.listRecords(store, { owner: me }).length, 1);
    assert.strictEqual(contacts.putRecord(store, { owner: me, actor: bob, standing: null }).standing, null);
    assert.strictEqual(contacts.forget(store, { owner: me, actors: [bob] }), 1);
    assert.strictEqual(contacts.listRecords(store, { owner: other })[0].standing, 10);
    assert.throws(() => contacts.putRecord(store, { owner: me, actor: 'nobody' }), { code: 'BAD_REQUEST' });
  });
});
