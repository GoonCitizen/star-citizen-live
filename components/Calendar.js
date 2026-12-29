'use strict';

/**
 * Calendar tab: personal events, group events with roles and answers, and the
 * Discord server's scheduled events (read-only). Times show in the viewer's zone.
 */

const React = require('react');
const { readAppHash, setAppHash } = require('../functions/appHash');
const { visibleInterval } = require('../functions/visibleInterval');
const { REPEATS, CATEGORIES, localTimeZone } = require('../functions/calendarTime');

const e = React.createElement;
const BASE = '/services/star-citizen';
const VIEWS = [['month', 'Month'], ['week', 'Week'], ['list', 'List']];
const LIST_DAYS = 30;
const CHIPS_PER_DAY = 3;

const CSS = `
  .cal{padding:12px 14px var(--chrome-bottom);display:grid;gap:12px;grid-template-columns:minmax(0,1fr);align-items:start}
  .cal.open{grid-template-columns:minmax(0,1fr) minmax(300px,380px)}
  .cal-main,.cal-side{background:var(--panel);border:1px solid var(--line);border-radius:12px;min-width:0}
  .cal-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:10px 12px;border-bottom:1px solid var(--line)}
  .cal-bar h1{font-size:15px;margin:0 auto 0 4px}
  .cal-btn{background:var(--panel2);border:1px solid var(--line);color:var(--text);border-radius:7px;
    padding:6px 11px;font:600 12px inherit;font-family:inherit;cursor:pointer}
  .cal-btn.on{border-color:var(--accent);color:var(--accent)}
  .cal-btn.primary{background:var(--accent);border-color:var(--accent);color:#fff}
  .cal-btn.danger{color:var(--kill)}
  .cal-btn:disabled{opacity:.45;cursor:default}
  .cal-bar select,.cal-form input,.cal-form select,.cal-form textarea{background:var(--bg);border:1px solid var(--line);color:var(--text);
    border-radius:7px;padding:6px 9px;font-size:12.5px;font-family:inherit;box-sizing:border-box;min-width:0;color-scheme:dark}
  .cal-days{display:grid;grid-template-columns:repeat(7,minmax(0,1fr))}
  .cal-dow{padding:6px 8px;font-size:11px;color:var(--muted);font-weight:600;border-bottom:1px solid var(--line)}
  .cal-day{border-right:1px solid var(--line);border-bottom:1px solid var(--line);padding:4px;min-height:92px;min-width:0;
    display:flex;flex-direction:column;gap:3px}
  .cal-day:nth-child(7n){border-right:0}
  .cal-day.week{min-height:320px}
  .cal-day.out{opacity:.45}
  .cal-num{font-size:11.5px;color:var(--muted);align-self:flex-start;background:none;border:0;padding:1px 5px;border-radius:5px;
    cursor:pointer;font-family:inherit}
  .cal-day.today .cal-num{background:var(--accent);color:#fff;font-weight:700}
  .cal-chip{display:block;width:100%;text-align:left;background:rgba(56,139,253,.14);border:1px solid transparent;color:var(--text);
    border-radius:5px;padding:2px 6px;font-size:11.5px;line-height:1.4;font-family:inherit;cursor:pointer;
    overflow:hidden;text-overflow:ellipsis;white-space:nowrap;box-sizing:border-box}
  .cal-day.week .cal-chip{white-space:normal}
  .cal-chip.personal{background:var(--panel2)}
  .cal-chip.discord{background:rgba(88,101,242,.22)}
  .cal-chip.going{background:rgba(63,185,80,.18)}
  .cal-chip.sel{border-color:var(--accent)}
  .cal-chip.cancelled,.cal-item.cancelled b{text-decoration:line-through;opacity:.6}
  .cal-more{background:none;border:0;color:var(--muted);font-size:11px;text-align:left;padding:0 6px;cursor:pointer;font-family:inherit}
  .cal-list{padding:10px 12px;display:grid;gap:12px}
  .cal-list h3{margin:0 0 5px;font-size:12px;color:var(--muted)}
  .cal-item{display:grid;grid-template-columns:110px minmax(0,1fr);gap:10px;width:100%;text-align:left;background:var(--bg);color:var(--text);
    border:1px solid var(--line);border-radius:8px;padding:8px 10px;font-size:12.5px;font-family:inherit;cursor:pointer;margin-bottom:5px}
  .cal-item.sel{border-color:var(--accent)}
  .cal-muted{color:var(--muted);font-size:12px;line-height:1.5}
  .cal-side{padding:14px;display:grid;gap:12px}
  .cal-side h2{margin:0;font-size:16px;overflow-wrap:anywhere}
  .cal-side a{color:var(--accent)}
  .cal-body{white-space:pre-wrap;font-size:12.5px;line-height:1.5;overflow-wrap:anywhere}
  .cal-row{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
  .cal-role{border:1px solid var(--line);border-radius:8px;padding:8px 10px;display:grid;gap:4px;font-size:12.5px}
  .cal-role.mine{border-color:#3fb950}
  .cal-role .head{display:flex;gap:8px;align-items:center}
  .cal-role .head b{margin-right:auto;overflow-wrap:anywhere}
  .cal-form{display:grid;gap:10px}
  .cal-form label{display:grid;gap:4px;font-size:11.5px;color:var(--muted)}
  .cal-form .two{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px}
  .cal-form .two.dates{grid-template-columns:repeat(auto-fit,minmax(190px,1fr))}
  .cal-form textarea{min-height:80px;resize:vertical}
  .cal-form .role{display:grid;grid-template-columns:minmax(0,1fr) 84px auto;gap:6px}
  .cal-note{border-radius:7px;padding:8px 10px;font-size:12.5px;background:rgba(56,139,253,.12)}
  .cal-note.bad{background:rgba(248,81,73,.12);color:var(--kill)}
  @media (max-width:900px){
    .cal.open{grid-template-columns:minmax(0,1fr)}
    .cal.open .cal-side{order:-1}
    .cal-day{min-height:64px}
    .cal-day.week{min-height:120px}
    .cal-chip .at{display:none}
    .cal-item{grid-template-columns:84px minmax(0,1fr)}
  }
`;

function startOfDay (date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Calendar-day arithmetic, so a daylight-saving day still counts as one. */
function addDays (date, n) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + n);
}

/** 0 = Sunday, from the viewer's locale. */
function firstWeekday () {
  try {
    const locale = new Intl.Locale(navigator.language);
    const info = typeof locale.getWeekInfo === 'function' ? locale.getWeekInfo() : locale.weekInfo;
    return info.firstDay % 7;
  } catch (_) {
    return 0;
  }
}

/** Days a view draws around a date. */
function daysOf (view, cursor, weekStart) {
  const day = startOfDay(cursor);
  if (view === 'list') return Array.from({ length: LIST_DAYS }, (_, i) => addDays(day, i));
  const anchor = view === 'month' ? new Date(day.getFullYear(), day.getMonth(), 1) : day;
  const first = addDays(anchor, -((anchor.getDay() - weekStart + 7) % 7));
  if (view === 'week') return Array.from({ length: 7 }, (_, i) => addDays(first, i));
  const last = new Date(day.getFullYear(), day.getMonth() + 1, 0);
  const weeks = Math.ceil((Math.round((last - first) / 86400000) + 1) / 7);
  return Array.from({ length: weeks * 7 }, (_, i) => addDays(first, i));
}

/** Events drawn on a day: those starting then, and long ones still running. */
function eventsOn (events, day) {
  const from = day.getTime();
  const to = addDays(day, 1).getTime();
  return events.filter((ev) => {
    const start = Date.parse(ev.startsAt);
    const end = Date.parse(ev.endsAt);
    return (start >= from && start < to) || (end - start >= 86400000 && start < to && end > from);
  });
}

function toLocalInput (value) {
  const d = new Date(value);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function clock (iso) {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function when (ev) {
  const start = new Date(ev.startsAt);
  const end = new Date(ev.endsAt);
  const day = { weekday: 'short', month: 'short', day: 'numeric' };
  const sameDay = startOfDay(start).getTime() === startOfDay(end).getTime();
  return `${start.toLocaleDateString([], day)}, ${clock(ev.startsAt)} – ${sameDay ? '' : end.toLocaleDateString([], day) + ', '}${clock(ev.endsAt)}`;
}

function shortKey (key) {
  return key ? String(key).slice(0, 8) + '…' : 'Unknown';
}

function names (people) {
  return people.map((p) => (p.me ? 'You' : (p.name || shortKey(p.actor)))).join(', ');
}

function emptyDraft (day) {
  const start = new Date(day || Date.now());
  if (day) start.setHours(20, 0, 0, 0);
  else start.setHours(start.getHours() + 1, 0, 0, 0);
  return {
    id: null,
    title: '',
    body: '',
    category: 'other',
    place: '',
    groupId: '',
    starts: toLocalInput(start),
    ends: toLocalInput(start.getTime() + 2 * 3600000),
    repeat: 'none',
    until: '',
    roles: []
  };
}

/** Edits apply to the whole series, so the form shows the first date. */
function draftFromEvent (ev) {
  const start = Date.parse(ev.seriesStartsAt);
  const starts = toLocalInput(start);
  return {
    id: ev.id,
    title: ev.title,
    body: ev.body || '',
    category: ev.category,
    place: ev.place ? ev.place.name : '',
    groupId: ev.groupId || '',
    starts,
    firstStarts: starts,
    ends: toLocalInput(start + Date.parse(ev.endsAt) - Date.parse(ev.startsAt)),
    repeat: ev.repeat,
    until: ev.until || '',
    roles: ev.roles.map((r) => ({ id: r.id, name: r.name, slots: r.slots ? String(r.slots) : '' }))
  };
}

function payloadOf (draft) {
  const out = {
    title: draft.title,
    body: draft.body,
    category: draft.category,
    place: draft.place,
    startsAt: new Date(draft.starts).toISOString(),
    endsAt: new Date(draft.ends).toISOString(),
    repeat: draft.repeat,
    until: draft.repeat === 'none' ? null : (draft.until || null),
    roles: draft.groupId ? draft.roles.filter((r) => r.name.trim()) : []
  };
  if (!draft.id) out.groupId = draft.groupId || null;
  if (!draft.id || draft.starts !== draft.firstStarts) out.timeZone = localTimeZone();
  return out;
}

class Calendar extends React.Component {
  constructor (props) {
    super(props);
    const narrow = typeof window !== 'undefined' && window.innerWidth > 0 && window.innerWidth < 700;
    this.state = {
      view: narrow ? 'list' : 'month',
      cursor: startOfDay(new Date()),
      events: [],
      loaded: false,
      groups: [],
      groupId: '',
      event: null,
      draft: null,
      places: [],
      confirm: null,
      busy: false,
      error: null,
      notice: null
    };
    this._weekStart = firstWeekday();
    this._asked = 0;
  }

  componentDidMount () {
    this._stop = visibleInterval(() => this.refresh(), 20000);
    this._onHash = () => this.openFromHash();
    window.addEventListener('hashchange', this._onHash);
    this.load();
    this.openFromHash();
    this.api('/groups').then((j) => this.setState({ groups: (j.data || []).filter((g) => g.role !== 'visitor') })).catch(() => {});
  }

  componentWillUnmount () {
    if (this._stop) this._stop();
    clearTimeout(this._placeTimer);
    window.removeEventListener('hashchange', this._onHash);
  }

  async api (path, method, json) {
    const init = { cache: 'no-store', method: method || 'GET' };
    if (json !== undefined) {
      init.headers = { 'Content-Type': 'application/json' };
      init.body = JSON.stringify(json);
    }
    const res = await fetch(BASE + path, init);
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || `Request failed (${res.status})`);
    return j;
  }

  async load () {
    const { view, cursor, groupId } = this.state;
    const days = daysOf(view, cursor, this._weekStart);
    const query = new URLSearchParams({ from: days[0].toISOString(), to: addDays(days[days.length - 1], 1).toISOString() });
    if (groupId) query.set('groupId', groupId);
    const asked = ++this._asked;
    try {
      const j = await this.api('/calendar?' + query);
      // Paging fast: only the last range asked for may be drawn.
      if (asked === this._asked) this.setState({ events: j.data || [], loaded: true });
    } catch (err) {
      if (asked === this._asked) this.setState({ error: err.message, loaded: true });
    }
  }

  refresh () {
    this.load();
    const open = this.state.event;
    if (open && open.source !== 'discord' && !this.state.busy) this.open(open.id, open.occurrence, true);
  }

  move (patch) {
    this.setState(patch, () => this.load());
  }

  page (n) {
    const { view, cursor } = this.state;
    this.move({
      cursor: view === 'month'
        ? new Date(cursor.getFullYear(), cursor.getMonth() + n, 1)
        : addDays(cursor, n * (view === 'week' ? 7 : LIST_DAYS))
    });
  }

  openFromHash () {
    const hash = readAppHash();
    if (hash.path !== 'calendar' || !hash.query.id) return;
    const open = this.state.event;
    if (open && open.id === hash.query.id && open.occurrence === hash.query.on) return;
    this.open(hash.query.id, hash.query.on);
  }

  async open (id, occurrence, quiet) {
    try {
      const j = await this.api(`/calendar/${encodeURIComponent(id)}${occurrence ? '?on=' + encodeURIComponent(occurrence) : ''}`);
      const now = this.state.event;
      if (quiet && (!now || now.id !== id || now.occurrence !== occurrence || this.state.busy)) return;
      this.setState(quiet ? { event: j.data } : { event: j.data, draft: null, confirm: null, error: null, notice: null });
    } catch (err) {
      if (!quiet) this.setState({ error: err.message });
    }
  }

  select (ev) {
    this.setState({ event: ev, draft: null, confirm: null, error: null, notice: null });
    if (ev.source !== 'discord') setAppHash('calendar', { id: ev.id, on: ev.occurrence });
  }

  close () {
    this.setState({ event: null, draft: null, confirm: null, error: null, notice: null });
    setAppHash('calendar');
  }

  startDraft (draft) {
    this.setState({ draft, confirm: null, error: null, notice: null });
  }

  edit (patch) {
    this.setState((s) => ({ draft: Object.assign({}, s.draft, patch) }));
  }

  editStart (starts) {
    const { draft } = this.state;
    const length = Date.parse(draft.ends) - Date.parse(draft.starts);
    const moved = Date.parse(starts);
    this.edit(Number.isFinite(moved) && length > 0 ? { starts, ends: toLocalInput(moved + length) } : { starts });
  }

  editPlace (place) {
    this.edit({ place });
    clearTimeout(this._placeTimer);
    this._placeTimer = setTimeout(async () => {
      try {
        const j = await this.api('/locations?limit=12&q=' + encodeURIComponent(place.trim()));
        this.setState({ places: (j.data || []).map((p) => p.name) });
      } catch (_) { /* suggestions only */ }
    }, 200);
  }

  /** Run one change; says whether a group change reached any peer. */
  async act (work, done) {
    if (this.state.busy) return;
    this.setState({ busy: true, error: null, notice: null });
    try {
      const { event, published } = (await work()).data;
      let notice = done;
      if (event && event.groupId) {
        notice += published
          ? ' Sent to connected peers.'
          : ' No peer is connected, so it stays on this device until one is.';
      }
      this.setState({ busy: false, event, draft: null, confirm: null, notice });
      setAppHash('calendar', event ? { id: event.id, on: event.occurrence } : {});
      this.load();
    } catch (err) {
      this.setState({ busy: false, error: err.message });
    }
  }

  save (submit) {
    submit.preventDefault();
    const { draft } = this.state;
    if (!Number.isFinite(Date.parse(draft.starts)) || !Number.isFinite(Date.parse(draft.ends))) {
      this.setState({ error: 'Choose when the event starts and ends' });
      return null;
    }
    const json = payloadOf(draft);
    return draft.id
      ? this.act(() => this.api(`/calendar/${encodeURIComponent(draft.id)}?on=${encodeURIComponent(this.state.event.occurrence)}`, 'PUT', json), 'Event updated.')
      : this.act(() => this.api('/calendar', 'POST', json), 'Event created.');
  }

  answer (answer, roleId) {
    const { event } = this.state;
    return this.act(() => this.api(`/calendar/${encodeURIComponent(event.id)}/response`, 'POST', {
      occurrence: event.occurrence, answer, roleId: roleId || null
    }), answer === 'none' ? 'Answer removed.' : 'Answer saved.');
  }

  remove (occurrence) {
    const { event } = this.state;
    return this.act(
      () => this.api(`/calendar/${encodeURIComponent(event.id)}${occurrence ? '?on=' + encodeURIComponent(occurrence) : ''}`, 'DELETE'),
      event.groupId || occurrence ? 'Cancelled.' : 'Event deleted.'
    );
  }

  title () {
    const { view, cursor } = this.state;
    if (view === 'month') return cursor.toLocaleDateString([], { month: 'long', year: 'numeric' });
    const days = daysOf(view, cursor, this._weekStart);
    const short = { month: 'short', day: 'numeric' };
    return `${days[0].toLocaleDateString([], short)} – ${days[days.length - 1].toLocaleDateString([], Object.assign({ year: 'numeric' }, short))}`;
  }

  chipClass (base, ev) {
    const open = this.state.event;
    return [
      base,
      ev.source === 'discord' ? 'discord' : (ev.groupId ? '' : 'personal'),
      ev.answer && ev.answer.answer === 'going' ? 'going' : '',
      ev.cancelled ? 'cancelled' : '',
      open && open.id === ev.id && open.occurrence === ev.occurrence ? 'sel' : ''
    ].filter(Boolean).join(' ');
  }

  renderBar () {
    const s = this.state;
    return e('div', { className: 'cal-bar' },
      e('button', { type: 'button', className: 'cal-btn', 'aria-label': 'Earlier', onClick: () => this.page(-1) }, '‹'),
      e('button', { type: 'button', className: 'cal-btn', onClick: () => this.move({ cursor: startOfDay(new Date()) }) }, 'Today'),
      e('button', { type: 'button', className: 'cal-btn', 'aria-label': 'Later', onClick: () => this.page(1) }, '›'),
      e('h1', null, this.title()),
      s.groups.length
        ? e('select', { value: s.groupId, 'aria-label': 'Show events from', onChange: (x) => this.move({ groupId: x.target.value }) },
          e('option', { value: '' }, 'All events'),
          s.groups.map((g) => e('option', { key: g.id, value: g.id }, g.name)))
        : null,
      VIEWS.map(([key, label]) => e('button', {
        key, type: 'button', className: 'cal-btn' + (s.view === key ? ' on' : ''), 'aria-pressed': s.view === key, onClick: () => this.move({ view: key })
      }, label)),
      e('button', { type: 'button', className: 'cal-btn primary', onClick: () => this.startDraft(emptyDraft()) }, 'New event')
    );
  }

  renderGrid () {
    const { view, cursor, events } = this.state;
    const days = daysOf(view, cursor, this._weekStart);
    const today = startOfDay(new Date()).getTime();
    return e('div', { className: 'cal-days' },
      days.slice(0, 7).map((d) => e('div', { className: 'cal-dow', key: 'dow' + d.getDay() }, d.toLocaleDateString([], { weekday: 'short' }))),
      days.map((day) => {
        const all = eventsOn(events, day);
        const shown = view === 'month' && all.length > CHIPS_PER_DAY ? all.slice(0, CHIPS_PER_DAY - 1) : all;
        const label = day.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
        return e('div', {
          key: day.getTime(),
          className: 'cal-day' + (view === 'week' ? ' week' : '') + (day.getTime() === today ? ' today' : '') +
            (view === 'month' && day.getMonth() !== cursor.getMonth() ? ' out' : '')
        },
        e('button', { type: 'button', className: 'cal-num', title: 'New event on ' + label, onClick: () => this.startDraft(emptyDraft(day)) }, day.getDate()),
        shown.map((ev) => e('button', {
          key: ev.id + ev.occurrence, type: 'button', className: this.chipClass('cal-chip', ev), title: `${ev.title} · ${when(ev)}`, onClick: () => this.select(ev)
        }, e('span', { className: 'at' }, clock(ev.startsAt) + ' '), ev.title)),
        shown.length < all.length
          ? e('button', { type: 'button', className: 'cal-more', onClick: () => this.move({ view: 'week', cursor: day }) }, `+${all.length - shown.length} more`)
          : null);
      })
    );
  }

  renderList () {
    const { cursor, events, loaded } = this.state;
    const days = daysOf('list', cursor, this._weekStart).map((day) => [day, eventsOn(events, day)]).filter(([, rows]) => rows.length);
    return e('div', { className: 'cal-list' },
      loaded && !days.length ? e('div', { className: 'cal-muted' }, `Nothing planned in these ${LIST_DAYS} days.`) : null,
      days.map(([day, rows]) => e('section', { key: day.getTime() },
        e('h3', null, day.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })),
        rows.map((ev) => e('button', {
          key: ev.id + ev.occurrence, type: 'button', className: this.chipClass('cal-item', ev), onClick: () => this.select(ev)
        },
        e('span', { className: 'cal-muted' }, clock(ev.startsAt)),
        e('span', null, e('b', null, ev.title), ' ', e('span', { className: 'cal-muted' },
          [ev.groupName || 'Only you', ev.place && ev.place.name, ev.goingCount ? `${ev.goingCount} going` : null].filter(Boolean).join(' · '))))))));
  }

  renderAnswers (ev) {
    const closed = ev.cancelled || Date.parse(ev.endsAt) < Date.now();
    const mine = ev.answer || {};
    const disabled = this.state.busy || closed;
    const button = (answer, label) => {
      const on = mine.answer === answer && !(answer === 'going' && mine.roleId && ev.roles.some((r) => r.id === mine.roleId));
      return e('button', {
        key: answer, type: 'button', className: 'cal-btn' + (on ? ' on' : ''), 'aria-pressed': on, disabled, onClick: () => this.answer(on ? 'none' : answer)
      }, label);
    };
    const line = (label, people) => (people.length ? e('div', { className: 'cal-muted', key: label }, `${label} (${people.length}): ${names(people)}`) : null);
    return e(React.Fragment, null,
      ev.roster.roles.map((role) => {
        const here = mine.answer === 'going' && mine.roleId === role.id;
        const full = role.slots && role.going.length >= role.slots;
        return e('div', { key: role.id, className: 'cal-role' + (here ? ' mine' : '') },
          e('div', { className: 'head' },
            e('b', null, role.name),
            e('span', { className: 'cal-muted' }, role.slots ? `${role.going.length} of ${role.slots}` : `${role.going.length} going`),
            e('button', {
              type: 'button', className: 'cal-btn' + (here ? ' on' : ''), disabled, onClick: () => (here ? this.answer('none') : this.answer('going', role.id))
            }, here ? 'Leave' : (full ? 'Join standby' : 'Take role'))),
          role.going.length ? e('div', { className: 'cal-muted' }, names(role.going)) : null,
          role.standby.length ? e('div', { className: 'cal-muted' }, 'Standby: ' + names(role.standby)) : null);
      }),
      mine.standby ? e('div', { className: 'cal-note' }, 'You are on standby. You move up when someone leaves.') : null,
      e('div', { className: 'cal-row' },
        button('going', ev.roles.length ? 'Going, any role' : 'Going'), button('maybe', 'Maybe'), button('declined', 'Can’t make it')),
      line(ev.roles.length ? 'Going, any role' : 'Going', ev.roster.going),
      line('Maybe', ev.roster.maybe),
      line('Can’t make it', ev.roster.declined));
  }

  renderOwner (ev) {
    const { confirm, busy } = this.state;
    if (ev.status === 'cancelled') return null;
    const repeats = ev.repeat !== 'none';
    if (confirm) {
      return e('div', { className: 'cal-row' },
        e('span', { className: 'cal-muted' }, confirm === 'date' ? 'Cancel only this date?' : (ev.groupId ? 'Cancel the whole event for everyone?' : 'Delete this event?')),
        e('button', { type: 'button', className: 'cal-btn danger', disabled: busy, onClick: () => this.remove(confirm === 'date' ? ev.occurrence : null) },
          confirm === 'date' ? 'Cancel this date' : (ev.groupId ? 'Cancel event' : 'Delete event')),
        e('button', { type: 'button', className: 'cal-btn', onClick: () => this.setState({ confirm: null }) }, 'Keep it'));
    }
    return e('div', { className: 'cal-row' },
      e('button', { type: 'button', className: 'cal-btn', onClick: () => this.startDraft(draftFromEvent(ev)) }, repeats ? 'Edit all dates' : 'Edit'),
      repeats && !ev.cancelled ? e('button', { type: 'button', className: 'cal-btn danger', onClick: () => this.setState({ confirm: 'date' }) }, 'Cancel this date…') : null,
      e('button', { type: 'button', className: 'cal-btn danger', onClick: () => this.setState({ confirm: 'all' }) }, ev.groupId ? 'Cancel event…' : 'Delete…'));
  }

  renderEvent (ev) {
    const place = ev.place && (ev.place.slug ? e('a', { href: '/locations/' + encodeURIComponent(ev.place.slug) }, ev.place.name) : ev.place.name);
    const facts = [
      ev.source === 'discord' ? 'Discord event' : (ev.groupName || 'Only you'),
      ev.source === 'discord' || ev.category === 'other' ? null : ev.category,
      ev.repeat !== 'none' ? REPEATS[ev.repeat].label.toLowerCase() + (ev.until ? ` until ${ev.until}` : '') : null
    ].filter(Boolean).join(' · ');
    return e(React.Fragment, null,
      e('div', null,
        e('h2', null, ev.title),
        e('div', { className: 'cal-muted' }, facts)),
      ev.cancelled ? e('div', { className: 'cal-note bad' }, 'Cancelled') : null,
      e('div', null,
        e('div', null, when(ev)),
        place ? e('div', { className: 'cal-muted' }, 'Where: ', place) : null,
        ev.groupId ? e('div', { className: 'cal-muted' }, 'Posted by ' + (ev.editable ? 'you' : (ev.authorName || shortKey(ev.author)))) : null),
      ev.body ? e('div', { className: 'cal-body' }, ev.body) : null,
      ev.roster ? this.renderAnswers(ev) : null,
      ev.source === 'discord'
        ? e('div', { className: 'cal-muted' }, ev.goingCount ? `${ev.goingCount} interested. ` : '', ev.url ? e('a', { href: ev.url, target: '_blank', rel: 'noreferrer' }, 'Answer in Discord') : null)
        : null,
      ev.editable ? this.renderOwner(ev) : null);
  }

  renderForm () {
    const { draft: d, busy, groups, places } = this.state;
    const field = (label, control) => e('label', null, label, control);
    const set = (key) => (x) => this.edit({ [key]: x.target.value });
    const role = (i, patch) => this.edit({ roles: d.roles.map((r, n) => (n === i ? Object.assign({}, r, patch) : r)) });
    return e('form', { className: 'cal-form', onSubmit: (x) => this.save(x) },
      e('h2', null, d.id ? 'Edit event' : 'New event'),
      field('Name', e('input', { value: d.title, maxLength: 120, required: true, onChange: set('title') })),
      d.id ? null : field('Who sees it', e('select', { value: d.groupId, onChange: set('groupId') },
        e('option', { value: '' }, 'Only me'),
        groups.map((g) => e('option', { key: g.id, value: g.id }, g.name)))),
      e('div', { className: 'two dates' },
        field('Starts', e('input', { type: 'datetime-local', value: d.starts, required: true, onChange: (x) => this.editStart(x.target.value) })),
        field('Ends', e('input', { type: 'datetime-local', value: d.ends, required: true, onChange: set('ends') }))),
      e('div', { className: 'two' },
        field('Repeats', e('select', { value: d.repeat, onChange: set('repeat') },
          Object.keys(REPEATS).map((key) => e('option', { key, value: key }, REPEATS[key].label)))),
        d.repeat !== 'none' ? field('Last date (optional)', e('input', { type: 'date', value: d.until, onChange: set('until') })) : null),
      d.id && d.groupId && (d.repeat !== 'none' || d.starts !== d.firstStarts)
        ? e('div', { className: 'cal-muted' }, 'If you move a repeating event to another day, people have to answer again.')
        : null,
      e('div', { className: 'two' },
        field('Activity', e('select', { value: d.category, onChange: set('category') },
          CATEGORIES.map((c) => e('option', { key: c, value: c }, c[0].toUpperCase() + c.slice(1))))),
        field('Where', e('input', { value: d.place, maxLength: 120, list: 'cal-places', placeholder: 'Place or meeting point', onChange: (x) => this.editPlace(x.target.value) }))),
      e('datalist', { id: 'cal-places' }, places.map((p) => e('option', { key: p, value: p }))),
      field('Details', e('textarea', { value: d.body, maxLength: 4000, onChange: set('body') })),
      d.groupId
        ? e('div', { className: 'cal-form' },
          e('div', { className: 'cal-muted' }, 'Roles (optional). Leave slots empty for no limit.'),
          d.roles.map((r, i) => e('div', { className: 'role', key: i },
            e('input', { value: r.name, maxLength: 60, 'aria-label': 'Role name', placeholder: 'Pilot, medic…', onChange: (x) => role(i, { name: x.target.value }) }),
            e('input', { type: 'number', min: 1, max: 200, value: r.slots, 'aria-label': 'Slots', placeholder: 'Slots', onChange: (x) => role(i, { slots: x.target.value }) }),
            e('button', { type: 'button', className: 'cal-btn', 'aria-label': 'Remove role', onClick: () => this.edit({ roles: d.roles.filter((_, n) => n !== i) }) }, '✕'))),
          d.roles.length < 16
            ? e('div', null, e('button', { type: 'button', className: 'cal-btn', onClick: () => this.edit({ roles: d.roles.concat({ name: '', slots: '' }) }) }, 'Add role'))
            : null)
        : null,
      e('div', { className: 'cal-row' },
        e('button', { type: 'submit', className: 'cal-btn primary', disabled: busy }, d.id ? 'Save changes' : 'Create event'),
        e('button', { type: 'button', className: 'cal-btn', onClick: () => this.setState({ draft: null, error: null }) }, 'Discard')));
  }

  render () {
    const s = this.state;
    const open = !!(s.draft || s.event || s.error || s.notice);
    return e('div', { className: 'cal' + (open ? ' open' : '') },
      e('style', null, CSS),
      e('div', { className: 'cal-main' }, this.renderBar(), s.view === 'list' ? this.renderList() : this.renderGrid()),
      open
        ? e('aside', { className: 'cal-side', 'aria-label': 'Event' },
          s.error ? e('div', { className: 'cal-note bad', role: 'alert' }, s.error) : null,
          s.notice ? e('div', { className: 'cal-note', role: 'status' }, s.notice) : null,
          s.draft ? this.renderForm() : (s.event ? this.renderEvent(s.event) : null),
          s.draft ? null : e('div', null, e('button', { type: 'button', className: 'cal-btn', onClick: () => this.close() }, 'Close')))
        : null);
  }
}

module.exports = Calendar;
module.exports.daysOf = daysOf;
module.exports.eventsOn = eventsOn;
module.exports.emptyDraft = emptyDraft;
module.exports.draftFromEvent = draftFromEvent;
module.exports.payloadOf = payloadOf;
