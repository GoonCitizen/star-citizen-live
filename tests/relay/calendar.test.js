'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');

const { startLiveRelayForSandbox, stopLiveRelayForSandbox } = require('../helpers/liveRelaySandbox');
const { createIdentity } = require('../../functions/identity');
const calendar = require('../../functions/calendarEvents');
const discordEvents = require('../../functions/discordScheduledEvents');

const HOUR = 3600000;
const MINUTE = 60000;
const soon = (ms) => new Date(Date.now() + ms).toISOString();

describe('calendar routes', () => {
  let ctx; let group; let sent;
  const [bob, carol, eve] = [createIdentity(), createIdentity(), createIdentity()];
  const call = async (method, path, json) => {
    const res = await fetch(`${ctx.origin}/services/star-citizen/calendar${path}`, {
      method, headers: { 'Content-Type': 'application/json' }, body: json ? JSON.stringify(json) : undefined
    });
    const body = await res.json();
    return { status: res.status, data: body.data, error: body.error };
  };
  const list = async (query) => (await call('GET', `?from=${soon(-24 * HOUR)}&to=${soon(48 * HOUR)}${query || ''}`)).data;
  const op = (fields) => call('POST', '', Object.assign({ title: 'Op', startsAt: soon(HOUR), endsAt: soon(2 * HOUR), timeZone: 'UTC' }, fields));
  const ingest = (kind, object, signer, contract) => ctx.svc.calendarManager.ingest(kind, object, signer, contract || group.contractId);
  const answerOf = (eventId, who, fields) => calendar.buildResponseShare(calendar.sanitizeResponse(Object.assign({
    eventId, occurrence: 'once', groupId: group.id, actor: who.pubkey, answer: 'going', updatedAt: new Date().toISOString()
  }, fields)));
  const reminders = () => ctx.svc.registerStore.all('inbox').filter((r) => r.kind === 'EventReminder');

  before(async () => {
    ctx = await startLiveRelayForSandbox();
    group = await ctx.svc.groupManager.createGroup({ name: 'Wing', members: [bob.pubkey, carol.pubkey], threshold: 1 }, ctx.identity.pubkey);
    sent = [];
    ctx.svc.calendarManager.host.publish = async (contractId, share) => { sent.push([contractId, share]); return true; };
  });
  after(() => stopLiveRelayForSandbox(ctx));

  it('keeps a personal event on this node, and deletes it', async () => {
    const made = await op({ title: 'Buy a ship', place: 'area18' });
    assert.strictEqual(made.status, 200, made.error);
    assert.strictEqual(made.data.published, false);
    assert.strictEqual(sent.length, 0);
    const id = made.data.event.id;
    assert.ok((await list()).some((e) => e.id === id && e.editable && e.place.slug));
    assert.strictEqual((await call('POST', `/${id}/response`, { occurrence: 'once', answer: 'going' })).status, 400);
    assert.strictEqual((await call('DELETE', `/${id}`)).data.event, null);
    assert.strictEqual((await call('GET', `/${id}`)).status, 404);
  });

  it('refuses bad ranges and unknown groups', async () => {
    assert.strictEqual((await call('GET', '')).status, 400);
    assert.strictEqual((await call('GET', `?from=${soon(0)}&to=${soon(200 * 24 * HOUR)}`)).status, 400);
    assert.strictEqual((await op({ groupId: 'nope' })).status, 404);
  });

  it('posts to a group, fills roles, and moves standby up', async () => {
    const made = await op({ title: 'Convoy escort', groupId: group.id, roles: [{ name: 'Pilot', slots: 1 }] });
    assert.strictEqual(made.data.published, true);
    assert.deepStrictEqual([sent[0][0], sent[0][1].kind], [group.contractId, calendar.EVENT_SHARE]);
    const { id, roles: [pilot] } = made.data.event;
    const early = new Date(Date.now() - MINUTE).toISOString();
    assert.ok(ingest(calendar.RESPONSE_SHARE, answerOf(id, bob, { roleId: pilot.id, updatedAt: early }), bob.pubkey));
    const mine = await call('POST', `/${id}/response`, { occurrence: 'once', answer: 'going', roleId: pilot.id });
    assert.deepStrictEqual(mine.data.event.answer, { answer: 'going', roleId: pilot.id, standby: true });
    ingest(calendar.RESPONSE_SHARE, answerOf(id, bob, { answer: 'declined', revision: 2 }), bob.pubkey);
    const now = (await call('GET', `/${id}`)).data;
    assert.strictEqual(now.answer.standby, false);
    assert.strictEqual(now.roster.declined[0].actor, bob.pubkey);
    const found = await (await fetch(`${ctx.origin}/services/star-citizen/search?q=convoy`)).json();
    assert.ok(JSON.stringify(found).includes(`calendar?id=${id}`));
  });

  it('counts only answers and events signed by the member they speak for', async () => {
    const { data: { event } } = await op({ groupId: group.id });
    assert.strictEqual(ingest(calendar.RESPONSE_SHARE, answerOf(event.id, bob), carol.pubkey), null);
    assert.strictEqual(ingest(calendar.RESPONSE_SHARE, answerOf(event.id, eve), eve.pubkey), null);
    assert.strictEqual(ingest(calendar.RESPONSE_SHARE, answerOf(event.id, bob), bob.pubkey, 'f'.repeat(64)), null);
    const theirs = (author, extra) => calendar.sanitizeEvent(Object.assign({}, event, { id: 'event-' + 'b'.repeat(16), author: author.pubkey }, extra));
    assert.strictEqual(ingest(calendar.EVENT_SHARE, theirs(bob), carol.pubkey), null);
    assert.strictEqual(ingest(calendar.EVENT_SHARE, theirs(eve), eve.pubkey), null);
    // Someone else's revision of my event.
    assert.strictEqual(ingest(calendar.EVENT_SHARE, Object.assign(theirs(bob), { id: event.id, revision: 9 }), bob.pubkey), null);
    assert.ok(ingest(calendar.EVENT_SHARE, theirs(bob), bob.pubkey));
    const row = (await call('GET', '/event-' + 'b'.repeat(16))).data;
    assert.strictEqual(row.editable, false);
    assert.strictEqual((await call('PUT', `/${row.id}`, { title: 'Mine' })).status, 403);
    assert.strictEqual((await call('DELETE', `/${row.id}`)).status, 403);
    assert.ok(ctx.svc.registerStore.all('inbox').some((r) => r.kind === 'CalendarEvent' && r.refs.eventId === row.id));
  });

  it('cancels one date of a repeating event, then all of it', async () => {
    const { data: { event } } = await op({ groupId: group.id, repeat: 'daily' });
    const one = await call('DELETE', `/${event.id}?on=${event.occurrence}`);
    assert.strictEqual(one.data.event.cancelled, true);
    assert.strictEqual((await call('POST', `/${event.id}/response`, { occurrence: event.occurrence, answer: 'going' })).status, 400);
    assert.deepStrictEqual((await list()).filter((e) => e.id === event.id).map((e) => e.cancelled), [true, false]);
    await call('DELETE', `/${event.id}`);
    assert.deepStrictEqual((await list()).filter((e) => e.id === event.id).map((e) => e.cancelled), [true, true]);
  });

  it('reminds once 15 minutes before and once at the start, only for events I go to', async () => {
    const start = Date.now() + 2 * HOUR;
    const times = { startsAt: new Date(start).toISOString(), endsAt: new Date(start + HOUR).toISOString() };
    const going = (await op(Object.assign({ title: 'Raid', groupId: group.id }, times))).data.event;
    await op(Object.assign({ title: 'Skipped', groupId: group.id }, times));
    await call('POST', `/${going.id}/response`, { occurrence: 'once', answer: 'going' });
    const manager = ctx.svc.calendarManager;
    const at = (ms) => { manager.remind(start + ms); return reminders().filter((r) => r.refs.eventId === going.id).map((r) => r.title).sort(); };
    assert.deepStrictEqual(at(-16 * MINUTE), []);
    assert.deepStrictEqual(at(-15 * MINUTE), ['Raid starts in 15 minutes']);
    assert.deepStrictEqual(at(-14 * MINUTE), ['Raid starts in 15 minutes']);
    assert.deepStrictEqual(at(MINUTE), ['Raid has started', 'Raid starts in 15 minutes']);
    assert.ok(!reminders().some((r) => /Skipped/.test(r.title)));
    manager.remind(start + 2 * HOUR);
    assert.ok(reminders().every((r) => r.status === 'info'));
  });

  it('sends its own current records again on connect, and answers a request once', async () => {
    sent.length = 0;
    await ctx.svc.calendarManager.sync();
    const kinds = new Set(sent.map(([, share]) => share.kind));
    assert.deepStrictEqual([...kinds].sort(), [calendar.EVENT_SHARE, calendar.RESPONSE_SHARE, calendar.SYNC_REQUEST].sort());
    for (const [, { object }] of sent) assert.strictEqual(object.author || object.actor, ctx.identity.pubkey);
    sent.length = 0;
    const ask = { type: calendar.SYNC_REQUEST, groupId: group.id, actor: bob.pubkey };
    ingest(calendar.SYNC_REQUEST, ask, eve.pubkey);
    assert.strictEqual(sent.length, 0);
    ingest(calendar.SYNC_REQUEST, ask, bob.pubkey);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const once = sent.length;
    assert.ok(once > 0);
    ingest(calendar.SYNC_REQUEST, ask, bob.pubkey);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.strictEqual(sent.length, once);
  });

  it('shows Discord events, and cannot change them', async () => {
    discordEvents.foldScheduledEvents(ctx.svc.registerStore, '55', [{
      id: '77', guild_id: '55', name: 'Fleet night', status: 1, scheduled_start_time: soon(HOUR), user_count: 12
    }]);
    const row = (await list()).find((e) => e.source === 'discord');
    assert.deepStrictEqual([row.title, row.editable, row.goingCount], ['Fleet night', false, 12]);
    assert.strictEqual((await call('PUT', '/discord-77', { title: 'x' })).status, 404);
  });

  it('hides personal and group events from an outsider on a hosted relay', () => {
    const rows = ctx.svc.calendarManager.list({ actor: eve.pubkey, trusted: false }, { from: soon(-HOUR), to: soon(48 * HOUR) });
    assert.deepStrictEqual(rows, []);
    const member = ctx.svc.calendarManager.list({ actor: bob.pubkey, trusted: false }, { from: soon(-HOUR), to: soon(48 * HOUR) });
    assert.ok(member.length && member.every((r) => r.groupId === group.id));
  });
});
