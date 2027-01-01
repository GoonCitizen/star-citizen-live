'use strict';

const test = require('node:test');
const assert = require('node:assert');

const contacts = require('../../functions/overlayMapContacts');

test('primary group stays green even with a very low score', () => {
  const rows = contacts.overlayContacts({
    primary: [{ pubkey: 'alice', nickname: 'Ace', reputation: -90, online: true }],
    memberGroups: [{ pubkey: 'alice', nickname: 'Ace' }],
    others: [{ pubkey: 'alice', nickname: 'Ace', reputation: -90 }]
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].mark, 'primary');
});

test('member groups are blue and hostiles split by reputation', () => {
  const rows = contacts.overlayContacts({
    primary: [{ pubkey: 'ace', nickname: 'Ace' }],
    memberGroups: [{ pubkey: 'bea', nickname: 'Bea' }],
    others: [
      { pubkey: 'cy', nickname: 'Cy', reputation: -12 },
      { pubkey: 'dee', nickname: 'Dee', reputation: -80 },
      { pubkey: 'eve', nickname: 'Eve', reputation: 0.1 },
      { pubkey: 'fay', nickname: 'Fay', reputation: 0.3 },
      { pubkey: 'gus', nickname: 'Gus', reputation: 40 },
      { pubkey: 'hal', nickname: 'Hal', reputation: 'hostile' },
      { pubkey: 'ivy', nickname: 'Ivy' }
    ]
  });
  const mark = (name) => {
    const row = rows.find((r) => r.nickname === name);
    return row ? row.mark : null;
  };
  assert.equal(mark('Ace'), 'primary');
  assert.equal(mark('Bea'), 'member');
  assert.equal(mark('Cy'), 'wary');
  assert.equal(mark('Dee'), 'hostile');
  assert.equal(mark('Eve'), 'hostile');
  assert.equal(mark('Fay'), 'wary');
  assert.equal(mark('Hal'), 'hostile');
  assert.equal(mark('Gus'), null);
  assert.equal(mark('Ivy'), null);
  assert.equal(contacts.reputationBand(0), null);
  assert.equal(contacts.reputationBand(-50), 'hostile');
  assert.equal(contacts.reputationBand('very low'), 'hostile');
});
