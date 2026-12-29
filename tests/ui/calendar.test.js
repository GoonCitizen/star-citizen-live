'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');

require('../helpers/installReactStub');
const { textOf, findType, findByClass } = require('../helpers/reactTree');
const Calendar = require('../../components/Calendar');

const start = new Date();
start.setHours(start.getHours() + 1, 0, 0, 0);
const event = {
  id: 'event-1', occurrence: 'once', source: 'gooncitizen', title: 'Convoy', body: 'Bring fuel', category: 'combat',
  place: { name: 'Area18', slug: 'area18' }, startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 7200000).toISOString(),
  seriesStartsAt: start.toISOString(), repeat: 'none', until: null, status: 'scheduled', cancelled: false, groupId: 'g', groupName: 'Wing',
  author: 'a'.repeat(64), authorName: 'Ace', editable: false, goingCount: 1, answer: { answer: 'going', roleId: 'role-1', standby: true },
  roles: [{ id: 'role-1', name: 'Pilot', slots: 1 }],
  roster: { roles: [{ id: 'role-1', name: 'Pilot', slots: 1, going: [{ actor: 'b', name: 'Bob' }], standby: [{ actor: 'c', name: null, me: true }] }], going: [], maybe: [], declined: [] }
};
const page = (state) => {
  const c = new Calendar({});
  Object.assign(c.state, { loaded: true, events: [event], view: 'month' }, state);
  return c;
};

describe('Calendar tab', () => {
  it('draws whole weeks for a month, from the first weekday', () => {
    const days = Calendar.daysOf('month', new Date(2026, 1, 10), 1);
    assert.strictEqual(days.length % 7, 0);
    assert.strictEqual(days[0].getDay(), 1);
    assert.ok(days.some((d) => d.getMonth() === 1 && d.getDate() === 28));
    assert.strictEqual(Calendar.daysOf('week', new Date(2026, 1, 10), 0).length, 7);
  });

  it('shows an event in every view, and a long one on each of its days', () => {
    for (const view of ['month', 'week', 'list']) assert.match(textOf(page({ view }).render()), /Convoy/);
    const long = Object.assign({}, event, { startsAt: new Date(2026, 1, 1, 12).toISOString(), endsAt: new Date(2026, 1, 3, 12).toISOString() });
    assert.deepStrictEqual([1, 2, 3, 4].map((d) => Calendar.eventsOn([long], new Date(2026, 1, d)).length), [1, 1, 1, 0]);
  });

  it('shows slots and standby, and hides owner controls from others', () => {
    const text = textOf(page({ event }).render());
    assert.match(text, /1 of 1/);
    assert.match(text, /Standby: You/);
    assert.match(text, /You are on standby/);
    assert.doesNotMatch(text, /Cancel event/);
    assert.match(textOf(page({ event: Object.assign({}, event, { editable: true }) }).render()), /Cancel event/);
  });

  it('disables answers once an event is over', () => {
    const over = Object.assign({}, event, { startsAt: '2026-01-01T00:00:00Z', endsAt: '2026-01-01T01:00:00Z' });
    const buttons = findType(findByClass(page({ event: over }).render(), 'cal-side')[0], 'button').filter((b) => /Maybe|Leave/.test(textOf(b)));
    assert.strictEqual(buttons.length, 2);
    assert.ok(buttons.every((b) => b.props.disabled));
  });

  it('edits the series, not the date that was open', () => {
    const later = Object.assign({}, event, {
      repeat: 'weekly', seriesStartsAt: '2026-01-05T20:00:00.000Z', startsAt: '2026-02-02T20:00:00.000Z', endsAt: '2026-02-02T22:00:00.000Z'
    });
    const out = Calendar.payloadOf(Calendar.draftFromEvent(later));
    assert.deepStrictEqual([out.startsAt, out.endsAt], ['2026-01-05T20:00:00.000Z', '2026-01-05T22:00:00.000Z']);
    assert.strictEqual(out.timeZone, undefined);
    assert.strictEqual('groupId' in out, false);
    assert.strictEqual(out.roles[0].id, 'role-1');
  });
});
