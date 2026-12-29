'use strict';

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert');

require('../helpers/installReactStub');
const { textOf, findType, findByClass } = require('../helpers/reactTree');
const Cockpit = require('../../components/Cockpit');
const Contacts = require('../../components/Contacts');
const ContactStanding = require('../../components/ContactStanding');
const PopOutCard = require('../../components/PopOutCard');
const { summarize } = require('../../services/TelemetryManager');

const ACTOR = 'a'.repeat(64);
const person = { actor: ACTOR, aliases: [ACTOR], pubkey: '02' + ACTOR, name: 'Ace', handle: null, scHandle: null, sources: ['peer'], groups: [], online: false, ship: null, standing: null, level: null, saved: false, noteCount: 0 };

function cockpit (props) {
  const c = new Cockpit(props);
  c.state.status = { consent: true, state: 'streaming', ageMs: 0, events: [], live: summarize({ actor: { state: { player_name: 'TestPilot' } }, vehicle: { state: { name: 'Cutlass' } } }) };
  return c.render();
}

describe('standing buttons', () => {
  it('run from worst on the left to best on the right, like the slider', () => {
    const tree = new ContactStanding({ actor: ACTOR, contact: person }).render();
    const labels = findType(findByClass(tree, 'cstand-levels')[0], 'button').map((b) => b.props.title);
    assert.deepStrictEqual(labels, ['Terrible (−10.0)', 'Bad (−5.0)', 'Neutral (0.0)', 'Good (+5.0)', 'Excellent (+10.0)']);
  });
});

describe('popping cards out', () => {
  afterEach(() => { window.electronAPI = null; delete window.cardAPI; });

  it('offers it on every cockpit card and on the contact card', async () => {
    const asked = [];
    window.electronAPI = { platform: 'win32', cards: { popOut: async (card) => { asked.push(card.name + (card.id ? ':' + card.id : '')); return { ok: true }; } } };
    for (const button of findByClass(cockpit({}), 'ck-pop')) button.props.onClick();
    const page = new Contacts({});
    Object.assign(page.state, { contacts: [person], loaded: true, selected: ACTOR });
    findType(page.render(), 'button').find((b) => textOf(b).endsWith('Pop out')).props.onClick();
    assert.deepStrictEqual(asked, ['ship', 'flight', 'navigation', 'pilot', 'contract', 'systems', 'contact:' + ACTOR]);
  });

  it('does not offer it on Android', () => {
    window.electronAPI = { platform: 'android' };
    assert.strictEqual(findByClass(cockpit({}), 'ck-pop').length, 0);
  });

  it('shows one card alone, with nothing to pop out again', () => {
    window.electronAPI = { platform: 'win32', cards: {} };
    const tree = cockpit({ only: 'ship' });
    assert.strictEqual(findByClass(tree, 'ck-card').length, 1);
    assert.match(textOf(tree), /Cutlass/);
    assert.strictEqual(findByClass(tree, 'ck-pop').length, 0);
    const page = new Contacts({ only: ACTOR });
    Object.assign(page.state, { contacts: [person], loaded: true });
    const text = textOf(page.render());
    assert.match(text, /Ace/);
    assert.doesNotMatch(text, /Pop out|All contacts|Search/);
    page.state.contacts = [];
    assert.match(textOf(page.render()), /no longer in your contacts/);
  });

  it('has a bar to pin and close in the desktop app only', () => {
    const card = new PopOutCard({ card: { key: 'ship', name: 'ship', id: null } });
    assert.strictEqual(findByClass(card.render(), 'pcard-bar').length, 0);
    window.cardAPI = {};
    assert.match(textOf(card.render()), /Ship.*Pin/);
    card.state.pinned = true;
    assert.match(textOf(card.render()), /Pinned/);
  });
});
