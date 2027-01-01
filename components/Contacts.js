'use strict';

/**
 * Contacts tab: fellow group members, known peers, and people added by hand,
 * each with a private standing and notes that can be shared. `only` shows one
 * person alone in a popped-out window (`components/PopOutCard.js`).
 */

const React = require('react');
const { readAppHash } = require('../functions/appHash');
const { visibleInterval } = require('../functions/visibleInterval');
const { LEVELS } = require('../functions/contactStanding');
const { popOut, canPopOut } = require('../functions/popOutCards');
const ContactStanding = require('./ContactStanding');
const IdentityNotePanel = require('./IdentityNotePanel');
const Intel = require('./Intel');

const BASE = '/services/star-citizen';
const REFRESH_MS = 30 * 1000;
const PAGE = 200;

const SOURCES = [
  ['all', 'All'],
  ['group', 'Group members'],
  ['peer', 'Peers'],
  ['saved', 'Added']
];

const CSS = `
  .contacts{padding:12px 14px;display:grid;gap:12px;grid-template-columns:minmax(0,1fr) minmax(300px,400px);align-items:start}
  .contacts-panel{background:var(--panel);border:1px solid var(--line);border-radius:12px;min-width:0}
  .contacts-head{padding:12px 14px;border-bottom:1px solid var(--line);display:grid;gap:10px}
  .contacts-head h1{margin:0;font-size:16px}
  .contacts-line{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
  .contacts-line .grow{flex:1 1 150px;min-width:0}
  .contacts input,.contacts-line select{background:var(--bg);border:1px solid var(--line);color:var(--text);
    border-radius:7px;padding:6px 9px;font-size:12.5px;font-family:inherit;box-sizing:border-box}
  .contacts .cstand-slide input{padding:0;border:none;background:none}
  .contacts-btn{background:var(--panel2);border:1px solid var(--line);color:var(--text);border-radius:7px;
    padding:6px 11px;font-size:12px;font-weight:600;font-family:inherit;cursor:pointer;white-space:nowrap;text-decoration:none}
  .contacts-btn.on{border-color:var(--accent);color:var(--accent)}
  .contacts-btn.primary{background:var(--accent);border-color:var(--accent);color:#fff}
  .contacts-btn:disabled{opacity:.45;cursor:default}
  .contacts-row{display:flex;gap:10px;align-items:center;width:100%;background:none;border:none;
    border-bottom:1px solid var(--line);color:var(--text);padding:8px 14px;font:inherit;text-align:left;cursor:pointer}
  .contacts-row:last-child{border-bottom:none}
  .contacts-row:hover{background:rgba(56,139,253,.08)}
  .contacts-row.sel{background:rgba(56,139,253,.14)}
  .contacts-row .who{flex:1;min-width:0;display:grid;gap:2px}
  .contacts-row .nm,.contacts-row .meta{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .contacts-row .nm{font-size:13px;font-weight:600}
  .contacts-row .meta,.contacts-hint{color:var(--muted);font-size:11.5px;line-height:1.5}
  .contacts-dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--line);margin-right:7px}
  .contacts-dot.on{background:var(--good)}
  .contacts-hint{padding:12px 14px}
  .contacts-detail{padding:12px 14px;display:grid;gap:12px;position:sticky;top:12px}
  .contacts-detail h2{margin:0;font-size:15px;overflow-wrap:anywhere}
  .contacts-detail h3{margin:0 0 8px;font-size:13px}
  .contacts-detail .key{color:var(--muted);font-size:11px;overflow-wrap:anywhere;font-family:'Cascadia Code',Consolas,monospace}
  .contacts-detail .contacts-hint{padding:0}
  .contacts-err{color:var(--kill);font-size:12px}
  .contacts-back{display:none}
  .contacts.only{padding:0;grid-template-columns:minmax(0,1fr)}
  .contacts.only .contacts-panel{border:none;border-radius:0}
  @media (max-width:820px){
    .contacts{grid-template-columns:minmax(0,1fr)}
    .contacts.open .contacts-list{display:none}
    .contacts:not(.open) .contacts-side{display:none}
    .contacts-back{display:inline-block;justify-self:start}
    .contacts-detail{position:static}
  }
`;

function shortKey (actor) {
  const s = String(actor || '');
  return s.length > 26 ? s.slice(0, 10) + '…' + s.slice(-6) : s;
}

function displayName (contact) {
  return contact.name || shortKey(contact.actor);
}

/** Filter and order rows for display. */
function visibleContacts (contacts, opts = {}) {
  const words = String(opts.query || '').toLowerCase().split(/\s+/).filter(Boolean);
  const rows = (contacts || []).filter((c) => {
    if (opts.source && opts.source !== 'all' && !c.sources.includes(opts.source)) return false;
    if (opts.level === 'unset' ? c.level : (opts.level && c.level !== opts.level)) return false;
    const text = [c.name, c.scHandle, c.pubkey].concat(c.aliases, c.groups.map((g) => g.name))
      .filter(Boolean).join(' ').toLowerCase();
    return words.every((w) => text.includes(w));
  });
  if (opts.sort === 'name') return rows;
  if (opts.sort === 'online') return rows.sort((a, b) => Number(b.online) - Number(a.online));
  const rank = (c) => (c.standing === null ? -Infinity : c.standing);
  return rows.sort((a, b) => (rank(a) === rank(b) ? 0 : rank(b) - rank(a)));
}

class Contacts extends React.Component {
  constructor (props) {
    super(props);
    const hash = readAppHash();
    this.state = {
      contacts: [],
      loaded: false,
      selected: props.only || (hash.path === 'contacts' && hash.query.id) || null,
      query: '',
      source: 'all',
      level: '',
      sort: 'standing',
      limit: PAGE,
      adding: false,
      addActor: '',
      addHandle: '',
      rename: null,
      busy: false,
      error: null
    };
    this._stop = null;
    this._gone = false;
    this._edits = 0;
    this._channel = null;
  }

  componentDidMount () {
    this.load();
    this._stop = visibleInterval(() => this.load(), REFRESH_MS);
    // A popped-out card and the tab show each other's changes at once.
    if (typeof window.BroadcastChannel === 'function') {
      this._channel = new window.BroadcastChannel('gooncitizen-contacts');
      this._channel.onmessage = () => this.load();
    }
  }

  componentWillUnmount () {
    this._gone = true;
    if (this._stop) this._stop();
    if (this._channel) this._channel.close();
    this._channel = null;
  }

  /** Tell this person's other windows that something changed. */
  announce () {
    if (this._channel) this._channel.postMessage('changed');
  }

  componentDidUpdate () {
    const contact = this.props.onName ? this.selectedContact() : null;
    const name = contact && displayName(contact);
    if (!name || name === this._named) return;
    this._named = name;
    this.props.onName(name);
  }

  async api (path, method, json) {
    const init = { cache: 'no-store', method: method || 'GET' };
    if (json) {
      init.headers = { 'Content-Type': 'application/json' };
      init.body = JSON.stringify(json);
    }
    const res = await fetch(BASE + path, init);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
    return body.data;
  }

  async load () {
    const edits = this._edits;
    try {
      const contacts = await this.api('/contacts');
      // A list read before an edit finished would show the old standing again.
      if (!this._gone && edits === this._edits) this.setState({ contacts, loaded: true, error: null });
    } catch (e) {
      if (!this._gone) this.setState({ loaded: true, error: e.message || String(e) });
    }
  }

  replace (contact) {
    this._edits += 1;
    this.setState((s) => ({
      contacts: s.contacts.some((c) => c.actor === contact.actor)
        ? s.contacts.map((c) => (c.actor === contact.actor ? contact : c))
        : s.contacts.concat(contact)
    }));
    this.announce();
  }

  async act (fn) {
    this.setState({ busy: true, error: null });
    try {
      await fn();
      this._edits += 1;
      this.announce();
      if (!this._gone) this.setState({ busy: false });
      await this.load();
    } catch (e) {
      if (!this._gone) this.setState({ busy: false, error: e.message || String(e) });
    }
  }

  add () {
    return this.act(async () => {
      const contact = await this.api('/contacts', 'POST', {
        actor: this.state.addActor.trim(), handle: this.state.addHandle.trim() || undefined
      });
      this.setState({ adding: false, addActor: '', addHandle: '', selected: contact.actor });
    });
  }

  saveName (contact) {
    return this.act(async () => {
      await this.api('/contacts/' + encodeURIComponent(contact.actor), 'PUT', { handle: this.state.rename.trim() || null });
      this.setState({ rename: null });
    });
  }

  remove (contact) {
    return this.act(() => this.api('/contacts/' + encodeURIComponent(contact.actor), 'DELETE'));
  }

  selectedContact () {
    const id = this.state.selected;
    if (!id) return null;
    return this.state.contacts.find((c) => c.actor === id || c.pubkey === id || c.aliases.includes(id)) || null;
  }

  renderRow (c, selected) {
    const meta = [
      c.name ? null : 'No name yet',
      c.groups.length ? c.groups.map((g) => g.name).join(', ') : null,
      c.sources.includes('peer') ? 'Peer' : null,
      c.online && c.ship && c.ship.name ? c.ship.name : null,
      c.noteCount ? `${c.noteCount} note${c.noteCount === 1 ? '' : 's'}` : null
    ].filter(Boolean).join(' · ');
    return React.createElement('button', {
      key: c.actor,
      type: 'button',
      className: 'contacts-row' + (selected === c ? ' sel' : ''),
      'aria-current': selected === c ? 'true' : undefined,
      onClick: () => this.setState({ selected: c.actor, rename: null, error: null })
    },
    ContactStanding.standingMark(c.standing),
    React.createElement('span', { className: 'who' },
      React.createElement('span', { className: 'nm' },
        React.createElement('span', {
          className: 'contacts-dot' + (c.online ? ' on' : ''), title: c.online ? 'Online' : 'Offline'
        }),
        displayName(c)),
      React.createElement('span', { className: 'meta' }, meta || 'Added by you')));
  }

  renderAdd () {
    return React.createElement('form', {
      className: 'contacts-line',
      onSubmit: (e) => { e.preventDefault(); this.add(); }
    },
    React.createElement('input', {
      className: 'grow',
      value: this.state.addActor,
      placeholder: 'Fabric public key or Discord user ID',
      'aria-label': 'Fabric public key or Discord user ID',
      onChange: (e) => this.setState({ addActor: e.target.value })
    }),
    React.createElement('input', {
      className: 'grow',
      value: this.state.addHandle,
      placeholder: 'Name (optional)',
      'aria-label': 'Name',
      onChange: (e) => this.setState({ addHandle: e.target.value })
    }),
    React.createElement('button', {
      type: 'submit', className: 'contacts-btn primary', disabled: this.state.busy || !this.state.addActor.trim()
    }, 'Add'));
  }

  renderDetail (c) {
    const only = !!this.props.only;
    if (!c && only) {
      return React.createElement('div', { className: 'contacts-hint' },
        this.state.error || (this.state.loaded ? 'This person is no longer in your contacts.' : 'Loading…'));
    }
    if (!c) {
      return React.createElement('div', { className: 'contacts-hint' },
        'Choose someone to set a standing or write a note.');
    }
    const { rename, busy } = this.state;
    const people = this.state.contacts
      .filter((p) => p !== c && p.pubkey)
      .map((p) => ({ pubkey: p.pubkey, name: displayName(p) }));
    const names = {};
    for (const p of this.state.contacts) for (const key of p.aliases) names[key] = displayName(p);
    return React.createElement('div', { className: 'contacts-detail' },
      only ? null : React.createElement('button', {
        type: 'button', className: 'contacts-btn contacts-back', onClick: () => this.setState({ selected: null })
      }, '← All contacts'),
      React.createElement('div', null,
        React.createElement('h2', null, displayName(c)),
        c.scHandle && c.scHandle !== c.name
          ? React.createElement('div', { className: 'contacts-hint' }, 'Star Citizen handle: ' + c.scHandle)
          : null,
        c.groups.length
          ? React.createElement('div', { className: 'contacts-hint' }, 'Groups: ' + c.groups.map((g) => g.name).join(', '))
          : null,
        c.aliases.map((key) => React.createElement('div', { key, className: 'key' }, key))),
      React.createElement(ContactStanding, {
        key: 'standing:' + c.actor,
        actor: c.actor,
        contact: c,
        onChange: (next) => this.replace(next)
      }),
      React.createElement('div', { className: 'contacts-hint' }, 'Only you see this standing.'),
      rename !== null
        ? React.createElement('form', {
          className: 'contacts-line', onSubmit: (e) => { e.preventDefault(); this.saveName(c); }
        },
        React.createElement('input', {
          className: 'grow',
          value: rename,
          autoFocus: true,
          'aria-label': 'Your name for this contact',
          placeholder: 'Your name for them (blank: theirs)',
          onChange: (e) => this.setState({ rename: e.target.value })
        }),
        React.createElement('button', { type: 'submit', className: 'contacts-btn primary', disabled: busy }, 'Save'),
        React.createElement('button', {
          type: 'button', className: 'contacts-btn', onClick: () => this.setState({ rename: null })
        }, 'Cancel'))
        : React.createElement('div', { className: 'contacts-line' },
          only ? null : React.createElement('a', {
            className: 'contacts-btn', href: '/profiles/' + encodeURIComponent(c.pubkey || c.actor)
          }, 'Profile'),
          !only && canPopOut()
            ? React.createElement('button', {
              type: 'button',
              className: 'contacts-btn',
              title: 'Open this card in its own window',
              onClick: () => { popOut('contact', c.actor).catch(() => {}); }
            }, 'Pop out')
            : null,
          React.createElement('button', {
            type: 'button', className: 'contacts-btn', onClick: () => this.setState({ rename: c.handle || '' })
          }, 'Rename'),
          c.saved
            ? React.createElement('button', {
              type: 'button',
              className: 'contacts-btn',
              disabled: busy,
              title: 'Clears the standing and your name for them. Notes are kept.',
              onClick: () => this.remove(c)
            }, 'Remove')
            : null),
      React.createElement(IdentityNotePanel, {
        key: 'notes:' + c.actor,
        actor: c.actor,
        handle: c.name,
        compact: false,
        hideTags: true,
        sharePeople: people,
        offlineMode: this.props.offlineMode === true,
        nameFor: (key) => names[key] || shortKey(key),
        onChange: () => { this.announce(); this.load(); }
      }),
      // Reports name players by their game handle, so there is nothing to look up without one.
      c.scHandle && !only
        ? React.createElement('div', null,
          React.createElement('h3', null, 'Seen in the verse'),
          React.createElement(Intel, { key: 'intel:' + c.actor, scope: { subject: '@' + c.scHandle } }))
        : null);
  }

  render () {
    const s = this.state;
    const rows = visibleContacts(s.contacts, s);
    const selected = this.selectedContact();
    if (this.props.only) {
      return React.createElement('div', { className: 'contacts open only' },
        React.createElement('style', null, Contacts.CSS),
        React.createElement('div', { className: 'contacts-panel contacts-side' },
          s.error && selected ? React.createElement('div', { className: 'contacts-err contacts-hint', role: 'alert' }, s.error) : null,
          this.renderDetail(selected)));
    }
    return React.createElement('div', { className: 'contacts' + (selected ? ' open' : '') },
      React.createElement('style', null, Contacts.CSS),
      React.createElement('div', { className: 'contacts-panel contacts-list' },
        React.createElement('div', { className: 'contacts-head' },
          React.createElement('div', { className: 'contacts-line' },
            React.createElement('h1', { className: 'grow' }, 'Contacts'),
            React.createElement('button', {
              type: 'button', className: 'contacts-btn', 'aria-expanded': s.adding, onClick: () => this.setState({ adding: !s.adding })
            }, s.adding ? 'Cancel' : 'Add contact')),
          s.adding ? this.renderAdd() : null,
          React.createElement('div', { className: 'contacts-line' },
            SOURCES.map(([key, label]) => React.createElement('button', {
              key,
              type: 'button',
              className: 'contacts-btn' + (s.source === key ? ' on' : ''),
              'aria-pressed': s.source === key,
              onClick: () => this.setState({ source: key, limit: PAGE })
            }, label + ' ' + (key === 'all' ? s.contacts : s.contacts.filter((c) => c.sources.includes(key))).length))),
          React.createElement('div', { className: 'contacts-line' },
            React.createElement('input', {
              type: 'search',
              className: 'grow',
              value: s.query,
              placeholder: 'Search name, handle, group, or key',
              'aria-label': 'Search contacts',
              onChange: (e) => this.setState({ query: e.target.value, limit: PAGE })
            }),
            React.createElement('select', {
              value: s.level,
              'aria-label': 'Filter by standing',
              onChange: (e) => this.setState({ level: e.target.value, limit: PAGE })
            },
            React.createElement('option', { value: '' }, 'Any standing'),
            LEVELS.map((l) => React.createElement('option', { key: l.key, value: l.key }, l.label)),
            React.createElement('option', { value: 'unset' }, 'Not set')),
            React.createElement('select', {
              value: s.sort, 'aria-label': 'Sort contacts', onChange: (e) => this.setState({ sort: e.target.value })
            },
            React.createElement('option', { value: 'standing' }, 'Best standing first'),
            React.createElement('option', { value: 'online' }, 'Online first'),
            React.createElement('option', { value: 'name' }, 'By name'))),
          s.error ? React.createElement('div', { className: 'contacts-err', role: 'alert' }, s.error) : null),
        rows.slice(0, s.limit).map((c) => this.renderRow(c, selected)),
        rows.length > s.limit
          ? React.createElement('div', { className: 'contacts-hint' },
            React.createElement('button', {
              type: 'button', className: 'contacts-btn', onClick: () => this.setState({ limit: s.limit + PAGE })
            }, `Show more (${rows.length - s.limit} left)`))
          : null,
        rows.length
          ? null
          : React.createElement('div', { className: 'contacts-hint' }, !s.loaded
            ? 'Loading contacts…'
            : (s.contacts.length
              ? 'No contacts match.'
              : 'No contacts yet. Group members and peers appear here on their own, or add someone by key.'))),
      React.createElement('div', { className: 'contacts-panel contacts-side' }, this.renderDetail(selected)));
  }
}

Contacts.CSS = CSS + '\n' + ContactStanding.CSS + '\n' + IdentityNotePanel.CSS;
Contacts.visibleContacts = visibleContacts;

module.exports = Contacts;
