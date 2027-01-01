'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');

const time = require('../../functions/calendarTime');
const calendar = require('../../functions/calendarEvents');
const discordEvents = require('../../functions/discordScheduledEvents');
const { shouldDesktopToast } = require('../../functions/desktopInboxKinds');
const { notificationTarget } = require('../../functions/groupJoinFlow');

const HOUR = 3600000;
const soon = (ms) => new Date(Date.now() + ms).toISOString();

function memoryStore () {
  const data = new Map();
  const of = (c) => { if (!data.has(c)) data.set(c, new Map()); return data.get(c); };
  return {
    all: (c) => Array.from(of(c).values()),
    get: (c, id) => of(c).get(id) || null,
    put: (c, id, row) => of(c).set(id, JSON.parse(JSON.stringify(row))),
    del: (c, id) => of(c).delete(id)
  };
}

const make = (store, fields, by) => calendar.createEvent(store, Object.assign({
  title: 'Op', startsAt: soon(HOUR), endsAt: soon(3 * HOUR), timeZone: 'UTC'
}, fields), Object.assign({ author: 'alice', groupId: 'g1' }, by));

describe('calendar dates', () => {
  const weekly = { startsAt: '2026-10-20T01:00:00Z', endsAt: '2026-10-20T03:00:00Z', timeZone: 'America/Chicago', repeat: 'weekly' };
  const between = (event, from, to) => time.occurrencesBetween(event, Date.parse(from), Date.parse(to));

  it('keep the wall-clock time across daylight saving', () => {
    assert.deepStrictEqual(between(weekly, '2026-10-25', '2026-11-08').map((o) => [o.occurrence, o.startsAt]), [
      ['2026-10-26', '2026-10-27T01:00:00.000Z'], ['2026-11-02', '2026-11-03T02:00:00.000Z']
    ]);
  });

  it('stop at the last date, mark cancelled dates, and find far-off weeks', () => {
    const event = Object.assign({}, weekly, { until: '2026-11-02', cancelledDates: ['2026-10-26'] });
    assert.deepStrictEqual(between(event, '2026-10-01', '2027-01-01').map((o) => o.cancelled), [false, true, false]);
    assert.strictEqual(between(weekly, '2046-10-01', '2046-10-08').length, 1);
    assert.strictEqual(time.occurrenceOf(weekly, '2026-11-03'), null);
    assert.strictEqual(time.occurrenceOf(weekly, '2026-99-99'), null);
  });

  it('include an event that is already running', () => {
    const once = { startsAt: '2026-10-20T01:00:00Z', endsAt: '2026-10-20T03:00:00Z', repeat: 'none' };
    assert.strictEqual(between(once, '2026-10-20T02:00:00Z', '2026-10-20T04:00:00Z').length, 1);
    assert.strictEqual(between(once, '2026-10-20T03:00:00Z', '2026-10-20T04:00:00Z').length, 0);
  });
});

describe('calendar records', () => {
  it('refuse a missing name, a bad end, and answers to dates that do not exist', () => {
    const store = memoryStore();
    assert.throws(() => make(store, { title: ' ' }), /name/);
    assert.throws(() => make(store, { endsAt: soon(0) }), /end after/);
    const event = make(store);
    assert.throws(() => calendar.respond(store, event, { occurrence: '2026-01-01', answer: 'going', actor: 'bob' }), /does not happen/);
    assert.throws(() => calendar.respond(store, event, { occurrence: 'once', answer: 'going', roleId: 'role-00000000', actor: 'bob' }), /no longer offered/);
    const old = make(store, { startsAt: soon(-3 * HOUR), endsAt: soon(-HOUR) });
    assert.throws(() => calendar.respond(store, old, { occurrence: 'once', answer: 'going', actor: 'bob' }), /over/);
  });

  it('keep the length when only the start moves', () => {
    const store = memoryStore();
    const event = make(store);
    const next = calendar.updateEvent(store, event, { startsAt: soon(24 * HOUR) });
    assert.strictEqual(Date.parse(next.endsAt) - Date.parse(next.startsAt), Date.parse(event.endsAt) - Date.parse(event.startsAt));
    assert.strictEqual(next.revision, 2);
  });

  it('fill a role in order, stand the rest by, and move them up', () => {
    const store = memoryStore();
    const event = make(store, { roles: [{ name: 'Pilot', slots: 1 }, { name: 'Crew' }] });
    const [pilot, crew] = event.roles;
    const at = (actor, answer, roleId, minute) => {
      const stamp = new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
      return calendar.sanitizeResponse({ eventId: event.id, occurrence: 'once', actor, answer, roleId, joinedAt: stamp, updatedAt: stamp });
    };
    const rows = [at('cat', 'going', pilot.id, 2), at('bob', 'going', pilot.id, 1), at('dan', 'maybe', null, 3), at('eve', 'going', crew.id, 4)];
    const show = (list, opts) => {
      const r = calendar.rosterOf(event, 'once', list, opts);
      return [r.roles[0].going, r.roles[0].standby, r.roles[1].going, r.maybe].map((l) => l.map((p) => p.actor).join());
    };
    assert.deepStrictEqual(show(rows), ['bob', 'cat', 'eve', 'dan']);
    assert.deepStrictEqual(show(rows.slice().reverse()), ['bob', 'cat', 'eve', 'dan']);
    const left = rows.map((r) => (r.actor === 'bob' ? at('bob', 'declined', null, 9) : r));
    assert.deepStrictEqual(show(left), ['cat', '', 'eve', 'dan']);
    assert.deepStrictEqual(show(rows, { isMember: (a) => a !== 'bob' }), ['cat', '', 'eve', 'dan']);
    // Two linked keys are one person: the newest answer counts.
    assert.deepStrictEqual(show(rows, { personOf: (a) => (a === 'dan' ? 'bob' : a) }), ['cat', '', 'eve', 'dan']);
  });

  it('keep a place in line when the same answer is given again, not when it changes', async () => {
    const store = memoryStore();
    const event = make(store, { roles: [{ name: 'Pilot', slots: 1 }] });
    const go = (roleId) => calendar.respond(store, event, { occurrence: 'once', answer: 'going', roleId, actor: 'bob' });
    const first = go(event.roles[0].id);
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.strictEqual(go(event.roles[0].id).joinedAt, first.joinedAt);
    assert.ok(go(null).joinedAt > first.joinedAt);
  });

  it('take in only newer revisions, from the same author, not dated ahead', () => {
    const here = memoryStore();
    const event = make(memoryStore());
    assert.ok(calendar.ingestEvent(here, calendar.buildEventShare(event)));
    assert.strictEqual(calendar.ingestEvent(here, event), null);
    const newer = Object.assign({}, event, { revision: 2 });
    assert.strictEqual(calendar.ingestEvent(here, Object.assign({}, newer, { author: 'mallory' })), null);
    assert.strictEqual(calendar.ingestEvent(here, Object.assign({}, newer, { updatedAt: soon(HOUR) })), null);
    assert.ok(calendar.ingestEvent(here, newer));
  });

  it('forget answers long after the date', () => {
    const store = memoryStore();
    const stamp = '2025-01-01T00:00:00.000Z';
    const id = 'event-' + 'a'.repeat(16);
    store.put(calendar.RESPONSES, 'x', calendar.sanitizeResponse({ eventId: id, occurrence: '2025-01-01', actor: 'bob', answer: 'going', updatedAt: stamp }));
    assert.strictEqual(calendar.pruneResponses(store), 1);
  });
});

describe('around the calendar', () => {
  it('closes Discord events that Discord no longer lists', () => {
    const store = memoryStore();
    const row = (id) => ({ id, name: 'E' + id, status: 1, scheduled_start_time: soon(HOUR) });
    discordEvents.foldScheduledEvents(store, 'g', [row('1'), row('2')], { complete: true });
    discordEvents.foldScheduledEvents(store, 'g', [row('2')], { complete: true });
    const status = Object.fromEntries(discordEvents.loadScheduledEvents(store, 'g').map((e) => [e.id, e.status]));
    assert.deepStrictEqual(status, { 1: 3, 2: 1 });
  });

  it('shows a desktop reminder that opens the event', () => {
    const row = { kind: 'EventReminder', status: 'pending', actionable: false, refs: { eventId: 'event-1', occurrence: 'once', groupId: 'g' } };
    assert.strictEqual(shouldDesktopToast(row), true);
    assert.strictEqual(shouldDesktopToast(Object.assign({}, row, { status: 'info' })), false);
    assert.deepStrictEqual(notificationTarget(row), { hash: 'calendar?id=event-1&on=once' });
  });
});
