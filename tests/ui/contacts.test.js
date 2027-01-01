'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');

require('../helpers/installReactStub');
const { textOf } = require('../helpers/reactTree');
const Contacts = require('../../components/Contacts');
const ContactStanding = require('../../components/ContactStanding');
const IdentityNotePanel = require('../../components/IdentityNotePanel');

const person = (actor, over) => Object.assign({
  actor, aliases: [actor], pubkey: '02' + actor, name: null, handle: null, scHandle: null, sources: ['peer'], groups: [],
  online: false, ship: null, standing: null, level: null, saved: false, noteCount: 0
}, over);
const people = () => [
  person('a'.repeat(64), { name: 'Ace', standing: -10, level: 'terrible' }),
  person('b'.repeat(64), { name: 'Bea', sources: ['group'], groups: [{ id: 'g', name: 'Wing' }], standing: 5, level: 'good', noteCount: 2 }),
  person('c'.repeat(64), { online: true })
];

describe('Contacts tab', () => {
  it('sorts by standing with unset last, and filters', () => {
    const names = (o) => Contacts.visibleContacts(people(), o).map((c) => c.name);
    assert.deepStrictEqual(names({ sort: 'standing' }), ['Bea', 'Ace', null]);
    assert.deepStrictEqual(names({ sort: 'online' })[0], null);
    assert.deepStrictEqual(names({ source: 'group' }), ['Bea']);
    assert.deepStrictEqual(names({ level: 'terrible' }), ['Ace']);
    assert.deepStrictEqual(names({ level: 'unset' }), [null]);
    assert.deepStrictEqual(names({ query: 'wing' }), ['Bea']);
  });

  it('renders the list and the chosen person', () => {
    const page = new Contacts({});
    Object.assign(page.state, { contacts: people(), loaded: true, selected: 'b'.repeat(64) });
    const text = textOf(page.render());
    assert.match(text, /Group members 1/);
    assert.match(text, /Wing · 2 notes/);
    assert.match(text, /No name yet/);
    assert.match(text, /Only you see this standing/);
  });

  it('explains an empty list', () => {
    const page = new Contacts({});
    page.state.loaded = true;
    assert.match(textOf(page.render()), /No contacts yet/);
  });

  it('shows the standing in words, and nothing without a contact', () => {
    const control = new ContactStanding({ actor: 'a', contact: people()[0] });
    assert.match(textOf(control.render()), /−10\.0 Terrible/);
    assert.strictEqual(new ContactStanding({ actor: 'a' }).render(), null);
  });

  it('offers groups and people when sharing a note, and knows its own author', () => {
    const pk = '02' + 'd'.repeat(64);
    const panel = new IdentityNotePanel({
      actor: 'x', identityPubkey: pk, sharePeople: [{ pubkey: '02' + 'e'.repeat(64), name: 'Eve' }], shareGroups: [{ id: 'g', name: 'Wing' }]
    });
    const note = { id: 'n', body: 'hi', author: pk.slice(2), inbound: false };
    Object.assign(panel.state, { notes: [note], shareOpen: true, shareNoteId: 'n' });
    assert.ok(panel.canPin(note));
    assert.ok(!panel.canPin(Object.assign({}, note, { author: 'f'.repeat(64) })));
    const text = textOf(panel.render());
    assert.match(text, /Wing/);
    assert.match(text, /Eve/);
    assert.match(text, /not encrypted/);
    panel.setState = (s) => Object.assign(panel.state, s);
    panel.chooseTarget('peer:' + pk);
    assert.deepStrictEqual([panel.state.shareScope, panel.state.sharePeer], ['peer', pk]);
  });
});
