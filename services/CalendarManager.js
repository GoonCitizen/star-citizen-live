'use strict';

/**
 * Calendar service: this node's own events, its groups' events and answers,
 * Discord scheduled events (read-only), and reminders.
 *
 * Nothing is queued while offline. Whenever this node connects it sends its own
 * current events and answers again and asks its groups for theirs, so people who
 * were away catch up from whoever is online.
 */

const calendar = require('../functions/calendarEvents');
const discordEvents = require('../functions/discordScheduledEvents');
const { DAY_MS, MINUTE_MS, occurrencesBetween, occurrenceOf, nextOccurrence } = require('../functions/calendarTime');

const TICK_MS = 30 * 1000;
const REMIND_BEFORE_MS = 15 * MINUTE_MS;
/** Later than this after the start, "it has started" is old news. */
const STARTED_FOR_MS = 5 * MINUTE_MS;
const DISCORD_EVERY_MS = 30 * MINUTE_MS;
const DISCORD_GUILDS_MAX = 20;
const SYNC_REPLY_GAP_MS = 60 * 1000;
const RANGE_MAX_MS = 100 * DAY_MS;

class CalendarManager {
  /**
   * @param {Object} host what the relay lends the calendar
   * @param {function(): Object} host.store register store
   * @param {function(): Object} host.groups GroupManager
   * @param {function(): (string|null)} host.identity this node's public key
   * @param {function(): (string|null)} host.nickname
   * @param {function(string, string): boolean} host.samePerson same key, however written
   * @param {function(): function(string): string[]} host.personKeys
   * @param {function(string): (string|null)} host.nameOf
   * @param {function(string, Object): Promise<boolean>} host.publish send a group share
   * @param {function(Object): void} host.notify append an inbox row
   * @param {function(function(Object): boolean): void} host.settle resolve reminders whose refs match
   * @param {function(): ({token: string, guildIds: string[]}|null)} host.discord
   */
  constructor (host) {
    this.host = host;
    this._timer = null;
    this._discordAt = 0;
    this._replied = new Map();
  }

  start () {
    if (this._timer) return;
    try { calendar.pruneResponses(this.host.store()); } catch (_) { /* tidy-up only */ }
    this._timer = setInterval(() => this.tick(), TICK_MS);
    if (this._timer.unref) this._timer.unref();
  }

  stop () {
    clearInterval(this._timer);
    this._timer = null;
  }

  tick (now = Date.now()) {
    this.remind(now);
    this.refreshDiscord(now).catch(() => { /* tried again next time */ });
  }

  _store () {
    const store = this.host.store();
    if (!store) throw calendar.fail('Register store unavailable', 'UNAVAILABLE');
    return store;
  }

  _group (groupId) {
    const groups = this.host.groups();
    return (groupId && groups && groups.findGroup(groupId)) || null;
  }

  _inGroup (groupId, actor) {
    const groups = this.host.groups();
    return !!(groups && actor && groups.isInGroupTree(groupId, actor));
  }

  /**
   * Whether a viewer may see an event. `trusted` is this computer's operator.
   * @param {Object} event
   * @param {{ actor: (string|null), trusted: boolean }} viewer
   * @returns {boolean}
   */
  _visible (event, viewer) {
    if (event.groupId) {
      if (!this._group(event.groupId)) return false;
      return viewer.actor ? this._inGroup(event.groupId, viewer.actor) : viewer.trusted;
    }
    return this._mine(event, viewer);
  }

  _mine (event, viewer) {
    if (event.author === 'local') return viewer.trusted;
    if (viewer.actor) return this.host.samePerson(event.author, viewer.actor);
    return viewer.trusted && !event.groupId;
  }

  /** Everything needed to draw one occurrence. */
  _row (event, at, viewer, context) {
    const group = this._group(event.groupId);
    const row = Object.assign({}, event, at, {
      source: 'gooncitizen',
      seriesStartsAt: event.startsAt,
      groupName: group ? group.name : null,
      authorName: event.authorHandle || this.host.nameOf(event.author) || null,
      editable: this._mine(event, viewer)
    });
    if (!event.groupId) return row;
    const personOf = (actor) => {
      if (!context.people.has(actor)) context.people.set(actor, context.keysOf(actor).slice().sort()[0] || actor);
      return context.people.get(actor);
    };
    const roster = calendar.rosterOf(event, at.occurrence, context.responses, {
      personOf, isMember: (actor) => this._inGroup(event.groupId, actor)
    });
    const me = viewer.actor && personOf(viewer.actor);
    const person = (r) => ({ actor: r.actor, name: r.handle || this.host.nameOf(r.actor) || null, me: personOf(r.actor) === me });
    const everyone = roster.roles.flatMap((r) => r.going.concat(r.standby)).concat(roster.going, roster.maybe, roster.declined);
    const answer = me ? everyone.find((r) => personOf(r.actor) === me) : null;
    row.roster = {
      roles: roster.roles.map((r) => Object.assign({}, r, { going: r.going.map(person), standby: r.standby.map(person) })),
      going: roster.going.map(person),
      maybe: roster.maybe.map(person),
      declined: roster.declined.map(person)
    };
    row.goingCount = roster.going.length + roster.roles.reduce((n, r) => n + r.going.length, 0);
    row.answer = answer
      ? { answer: answer.answer, roleId: answer.roleId, standby: roster.roles.some((r) => r.standby.includes(answer)) }
      : null;
    return row;
  }

  _context (eventId) {
    return { responses: calendar.listResponses(this._store(), eventId), keysOf: this.host.personKeys(), people: new Map() };
  }

  /**
   * Occurrences in a window, soonest first.
   * @param {{ actor: (string|null), trusted: boolean }} viewer
   * @param {{ from: *, to: *, groupId: (string|null) }} query
   * @returns {Object[]}
   */
  list (viewer, query) {
    const from = Date.parse(query.from);
    const to = Date.parse(query.to);
    if (!(to > from) || to - from > RANGE_MAX_MS) throw calendar.fail('from and to must be dates at most 100 days apart', 'BAD_REQUEST');
    const context = this._context();
    const rows = [];
    for (const event of calendar.listEvents(this._store())) {
      if (query.groupId && event.groupId !== query.groupId) continue;
      if (!this._visible(event, viewer)) continue;
      for (const at of occurrencesBetween(event, from, to)) rows.push(this._row(event, at, viewer, context));
    }
    if (viewer.trusted && !query.groupId) rows.push(...this._discordRows(from, to));
    return rows.sort((a, b) => (a.startsAt < b.startsAt ? -1 : (a.startsAt > b.startsAt ? 1 : a.title.localeCompare(b.title))));
  }

  /** Events with something still to come, for search. */
  upcoming (viewer) {
    const now = Date.now();
    return calendar.listEvents(this._store())
      .filter((e) => e.status !== 'cancelled' && this._visible(e, viewer))
      .map((e) => ({ event: e, next: nextOccurrence(e, now) }))
      .filter((r) => r.next)
      .map((r) => Object.assign({}, r.event, r.next));
  }

  _find (id, viewer) {
    const event = calendar.getEvent(this._store(), id);
    if (!event || !this._visible(event, viewer)) throw calendar.fail('Event not found', 'NOT_FOUND');
    return event;
  }

  /** One occurrence: the one asked for, else the next, else the first. */
  get (id, viewer, occurrence) {
    const event = this._find(id, viewer);
    const at = (occurrence && occurrenceOf(event, occurrence)) || nextOccurrence(event, Date.now()) ||
      occurrencesBetween(event, Date.parse(event.startsAt), Date.parse(event.endsAt))[0];
    if (!at) throw calendar.fail('Event not found', 'NOT_FOUND');
    return this._row(event, at, viewer, this._context(id));
  }

  async create (viewer, fields) {
    const store = this._store();
    let groupId = null;
    if (fields.groupId) {
      const group = this._group(fields.groupId);
      if (!group) throw calendar.fail('Group not found', 'NOT_FOUND');
      if (!viewer.actor) throw calendar.fail('Unlock your identity to post to a group', 'FORBIDDEN');
      if (!this._inGroup(group.id, viewer.actor)) throw calendar.fail('Only members can post to this group', 'FORBIDDEN');
      groupId = group.id;
    }
    const event = calendar.createEvent(store, fields, {
      author: viewer.actor || 'local', authorHandle: viewer.trusted ? this.host.nickname() : null, groupId
    });
    return this._saved(event, viewer);
  }

  _own (id, viewer) {
    const event = this._find(id, viewer);
    if (!this._mine(event, viewer)) throw calendar.fail('Only the person who posted this event can change it', 'FORBIDDEN');
    return event;
  }

  /** Change the series; answers with the date that was open when it still exists. */
  async update (id, viewer, fields, occurrence) {
    return this._saved(calendar.updateEvent(this._store(), this._own(id, viewer), fields), viewer, occurrence);
  }

  /** Cancel a group event (or one date of any); a personal event is deleted. */
  async cancel (id, viewer, occurrence) {
    const event = this._own(id, viewer);
    if (!event.groupId && !(occurrence && event.repeat !== 'none')) {
      calendar.deleteEvent(this._store(), event.id);
      this._settle(event.id);
      return { event: null, published: false };
    }
    const next = calendar.cancelEvent(this._store(), event, occurrence);
    this._settle(event.id, occurrence);
    return this._saved(next, viewer, occurrence);
  }

  _settle (eventId, occurrence) {
    this.host.settle((refs) => refs.eventId === eventId && (!occurrence || refs.occurrence === occurrence));
  }

  async _saved (event, viewer, occurrence) {
    const published = event.groupId ? await this._send(event.groupId, event.author, calendar.EVENT_SHARE, calendar.buildEventShare(event)) : false;
    return { event: this.get(event.id, viewer, occurrence), published };
  }

  async respond (id, viewer, given) {
    const event = this._find(id, viewer);
    if (!event.groupId) throw calendar.fail('This event is only yours', 'BAD_REQUEST');
    if (!viewer.actor) throw calendar.fail('Unlock your identity to answer', 'FORBIDDEN');
    const response = calendar.respond(this._store(), event, {
      occurrence: given.occurrence,
      answer: given.answer,
      roleId: given.roleId,
      actor: viewer.actor,
      handle: viewer.trusted ? this.host.nickname() : null
    });
    if (response.answer !== 'going') this._settle(event.id, response.occurrence);
    const published = await this._send(event.groupId, response.actor, calendar.RESPONSE_SHARE, calendar.buildResponseShare(response));
    return { event: this.get(event.id, viewer, given.occurrence), published };
  }

  /** Only what this node's own key can sign for goes out. */
  async _send (groupId, author, kind, object) {
    const me = this.host.identity();
    const group = this._group(groupId);
    if (!me || !group || !group.contractId || !this.host.samePerson(author, me)) return false;
    return this.host.publish(group.contractId, { kind, object });
  }

  /** Send this node's own current records to a group, or to all of them. */
  async replay (groupId) {
    const me = this.host.identity();
    const store = this.host.store();
    if (!me || !store) return 0;
    const now = Date.now();
    const current = new Map(calendar.listEvents(store)
      .filter((e) => e.groupId && (!groupId || e.groupId === groupId))
      .filter((e) => nextOccurrence(Object.assign({}, e, { status: 'scheduled' }), now) || Date.parse(e.updatedAt) > now - 7 * DAY_MS)
      .map((e) => [e.id, e]));
    let sent = 0;
    for (const event of current.values()) {
      if (await this._send(event.groupId, event.author, calendar.EVENT_SHARE, calendar.buildEventShare(event))) sent++;
    }
    for (const r of calendar.listResponses(store)) {
      const event = current.get(r.eventId);
      const at = event && occurrenceOf(event, r.occurrence);
      if (!at || Date.parse(at.endsAt) < now) continue;
      if (await this._send(event.groupId, r.actor, calendar.RESPONSE_SHARE, calendar.buildResponseShare(r))) sent++;
    }
    return sent;
  }

  /** This node just connected: send ours, ask for theirs. */
  async sync () {
    const me = this.host.identity();
    const groups = this.host.groups();
    if (!me || !groups) return;
    await this.replay();
    for (const group of groups.groupsFor(me)) {
      await this._send(group.id, me, calendar.SYNC_REQUEST, {
        type: calendar.SYNC_REQUEST, '@type': calendar.SYNC_REQUEST, groupId: group.id, actor: me, sentAt: new Date().toISOString()
      });
    }
  }

  /** @returns {boolean} whether a `GroupShare` kind belongs to the calendar */
  handles (kind) {
    return kind === calendar.EVENT_SHARE || kind === calendar.RESPONSE_SHARE || kind === calendar.SYNC_REQUEST;
  }

  /**
   * A group share from the mesh. It counts only when its signer is the person it
   * speaks for, and a member of the group whose contract carried it.
   * @param {string} kind
   * @param {Object} object
   * @param {string|null} signer
   * @param {string|null} contractId
   * @returns {Object|null}
   */
  ingest (kind, object, signer, contractId) {
    const store = this.host.store();
    const groups = this.host.groups();
    if (!store || !groups || !object || typeof object !== 'object' || !signer || !contractId) return null;
    const group = groups.getGroupByContractId(contractId);
    if (!group || !this._inGroup(group.id, signer)) return null;
    // The signed contract says which group this is for; the copied id is only a hint.
    object = Object.assign({}, object, { groupId: group.id });
    const speaker = kind === calendar.EVENT_SHARE ? object.author : object.actor;
    if (!speaker || !this.host.samePerson(speaker, signer)) return null;
    if (kind === calendar.SYNC_REQUEST) {
      const me = this.host.identity();
      if (!me || this.host.samePerson(signer, me)) return null;
      const last = this._replied.get(group.id) || 0;
      if (Date.now() - last < SYNC_REPLY_GAP_MS) return null;
      this._replied.set(group.id, Date.now());
      this.replay(group.id).catch(() => { /* they ask again when they reconnect */ });
      return null;
    }
    if (kind === calendar.RESPONSE_SHARE) return calendar.ingestResponse(store, object);
    const taken = calendar.ingestEvent(store, object);
    if (taken) this._announce(taken, group);
    return taken && taken.event;
  }

  _announce ({ event, previous }, group) {
    const now = Date.now();
    const cancelled = event.status === 'cancelled';
    const next = nextOccurrence(Object.assign({}, event, { status: 'scheduled' }), now);
    if (cancelled || event.cancelledDates.length > (previous ? previous.cancelledDates.length : 0)) this._settle(event.id);
    if (!next) return;
    const me = this.host.identity();
    if (me && this.host.samePerson(event.author, me)) return;
    if (!previous && cancelled) return;
    this.host.notify({
      kind: 'CalendarEvent',
      status: 'info',
      title: `${cancelled ? 'Event cancelled' : (previous ? 'Event changed' : 'New event')}: ${event.title}`,
      body: event.body,
      source: event.author,
      handle: event.authorHandle || this.host.nameOf(event.author),
      refs: { eventId: event.id, occurrence: next.occurrence, groupId: group.id, groupName: group.name },
      dedupeKey: `CalendarEvent:${event.id}:${event.revision}`
    });
  }

  /** Remind the operator 15 minutes before, and as it starts. */
  remind (now = Date.now()) {
    const store = this.host.store();
    if (!store) return;
    this.host.settle((refs) => Date.parse(refs.endsAt) <= now);
    const viewer = { actor: this.host.identity(), trusted: true };
    let context = null;
    for (const event of calendar.listEvents(store)) {
      if (event.status === 'cancelled' || !this._visible(event, viewer)) continue;
      for (const at of occurrencesBetween(event, now - STARTED_FOR_MS, now + REMIND_BEFORE_MS + 1)) {
        const start = Date.parse(at.startsAt);
        const started = start <= now;
        if (at.cancelled || (started && now - start > STARTED_FOR_MS)) continue;
        context = context || this._context();
        const row = this._row(event, at, viewer, context);
        if (event.groupId && !(row.answer && row.answer.answer === 'going')) continue;
        const minutes = Math.max(1, Math.round((start - now) / MINUTE_MS));
        const when = started ? 'has started' : `starts in ${minutes} minute${minutes === 1 ? '' : 's'}`;
        this.host.notify({
          kind: 'EventReminder',
          status: 'pending',
          actionable: false,
          title: `${event.title} ${when}${row.answer && row.answer.standby ? ' (you are on standby)' : ''}`,
          body: event.place ? `Where: ${event.place.name}` : null,
          source: event.author,
          handle: row.groupName || 'Calendar',
          refs: { eventId: event.id, occurrence: at.occurrence, groupId: event.groupId, endsAt: at.endsAt },
          // Fixed identity: the minutes in the title change with every check.
          id: `reminder-${event.id}-${at.occurrence}-${start}-${started ? 'start' : 'soon'}`
        });
      }
    }
  }

  // ---- Discord scheduled events: shown, never changed ----

  async refreshDiscord (now = Date.now()) {
    const store = this.host.store();
    if (!store || now - this._discordAt < DISCORD_EVERY_MS) return 0;
    const access = this.host.discord();
    if (!access || !access.token) return 0;
    this._discordAt = now;
    let total = 0;
    for (const guildId of access.guildIds.slice(0, DISCORD_GUILDS_MAX)) {
      const got = await discordEvents.fetchGuildScheduledEvents({ token: access.token, guildId });
      if (!got.ok) continue;
      discordEvents.foldScheduledEvents(store, guildId, got.events, { complete: true });
      total += got.events.length;
    }
    return total;
  }

  _discordRows (from, to) {
    const rows = [];
    for (const e of discordEvents.loadScheduledEvents(this.host.store())) {
      if (!e.scheduledStartTime || (e.status !== 1 && e.status !== 2)) continue;
      const rule = e.recurrenceRule;
      const weekly = rule && rule.frequencyName === 'weekly' && !(rule.byWeekday && rule.byWeekday.length > 1);
      // Discord always gives the next date; only plain weekly rules are drawn further ahead.
      const repeat = weekly && rule.interval === 1 ? 'weekly' : (weekly && rule.interval === 2 ? 'biweekly' : 'none');
      const base = {
        id: 'discord-' + e.id,
        source: 'discord',
        title: e.name,
        body: e.description || '',
        category: 'other',
        place: e.entityMetadata && e.entityMetadata.location ? { name: e.entityMetadata.location, slug: null } : null,
        startsAt: e.scheduledStartTime,
        endsAt: e.scheduledEndTime || new Date(Date.parse(e.scheduledStartTime) + 60 * MINUTE_MS).toISOString(),
        timeZone: 'UTC',
        repeat,
        until: rule && rule.end ? String(rule.end).slice(0, 10) : null,
        roles: [],
        groupId: null,
        groupName: 'Discord',
        editable: false,
        goingCount: e.userCount,
        url: e.guildId ? `https://discord.com/events/${e.guildId}/${e.id}` : null
      };
      for (const at of occurrencesBetween(base, from, to)) rows.push(Object.assign({}, base, at));
    }
    return rows;
  }
}

module.exports = CalendarManager;
