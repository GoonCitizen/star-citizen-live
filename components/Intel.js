'use strict';

/**
 * Intel — location bookmarks, contact reports, and intel notes. The full
 * manager is the Map tab's Intel view (`#map?view=intel&id=`). With a `scope`
 * it is a short list of what is known about one place (`location`), one player
 * (`subject`), or one group (`group`), where new records start filled in.
 *
 * Records stay on this node until shared with a Federation group
 * (`POST …/intel/:id/share`). Bookmarks take the coordinates the game copies
 * with `/showlocation`; reports expire (threat board shows current ones).
 */

const React = require('react');

const BASE = '/services/star-citizen';

const KIND_TABS = [
  ['board', 'Threat board'],
  ['bookmark', 'Bookmarks'],
  ['report', 'Contact reports'],
  ['note', 'Notes']
];

/** Records shown on a place, contact, or group before "Show all". */
const SCOPED_ROWS = 4;

const KIND_LABEL = { bookmark: 'Bookmark', report: 'Contact report', note: 'Intel note' };

const THREATS = ['none', 'low', 'medium', 'high', 'critical'];
const CATEGORIES = {
  bookmark: ['landing', 'outpost', 'cave', 'derelict', 'wreck', 'bunker', 'mining',
    'salvage', 'trade', 'refuel', 'hideout', 'ambush', 'landmark', 'other'],
  report: ['hostile', 'pirate', 'interdiction', 'blockade', 'camping', 'friendly',
    'neutral', 'security', 'other'],
  note: ['general', 'person', 'org', 'location', 'ship', 'trade', 'other']
};

const CSS = `
  .intel{padding:12px 14px;display:grid;gap:14px}
  .intel-hero{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:16px 18px;
    display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end;justify-content:space-between}
  .intel-hero h1{margin:0 0 4px;font-size:18px}
  .intel-hero .sub{color:var(--muted);font-size:12.5px;line-height:1.5;max-width:60em}
  .intel-tabs{display:flex;gap:6px;flex-wrap:wrap}
  .intel-tab{background:var(--panel2);border:1px solid var(--line);color:var(--text);border-radius:7px;
    padding:6px 12px;font-size:12.5px;font-weight:600;cursor:pointer}
  .intel-tab.on{border-color:var(--accent);color:var(--accent)}
  .intel-bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
  .intel-bar input,.intel-bar select{background:var(--bg);border:1px solid var(--line);color:var(--text);
    border-radius:7px;padding:6px 9px;font-size:12.5px;font-family:inherit}
  .intel-bar input[type=search]{flex:1;min-width:180px}
  .intel-btn{background:var(--panel2);border:1px solid var(--line);color:var(--text);border-radius:7px;
    padding:6px 11px;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap}
  .intel-btn.primary{background:var(--accent);border-color:var(--accent);color:#fff}
  .intel-btn.danger{color:var(--kill)}
  .intel-btn:disabled{opacity:.45;cursor:default}
  .intel-panel{background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:hidden}
  .intel-panel h2{font-size:13px;margin:0;padding:11px 14px;border-bottom:1px solid var(--line);font-weight:600}
  .intel-panel .body{padding:12px 14px;display:grid;gap:8px}
  .intel-form{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr))}
  .intel-form label{display:grid;gap:4px;font-size:11.5px;color:var(--muted)}
  .intel-form .wide{grid-column:1/-1}
  .intel-form input,.intel-form select,.intel-form textarea{background:var(--bg);border:1px solid var(--line);
    color:var(--text);border-radius:7px;padding:7px 9px;font-size:12.5px;font-family:inherit;box-sizing:border-box;width:100%}
  .intel-form textarea{min-height:70px;resize:vertical}
  .intel-hits{border:1px solid var(--line);border-radius:7px;background:var(--bg);max-height:150px;overflow:auto}
  .intel-hit{padding:6px 9px;font-size:12px;cursor:pointer;border-bottom:1px solid #20262f}
  .intel-hit:hover{background:rgba(56,139,253,.08)}
  .intel-row{background:var(--bg);border:1px solid var(--line);border-radius:9px;padding:10px 12px;display:grid;gap:6px}
  .intel-row.sel{border-color:var(--accent)}
  .intel-row .top{display:flex;gap:8px;flex-wrap:wrap;align-items:baseline}
  .intel-row .t{font-weight:700;font-size:13.5px}
  .intel-row .meta{color:var(--muted);font-size:11.5px}
  .intel-row .b{font-size:12.5px;line-height:1.5;white-space:pre-wrap}
  .intel-row a{color:var(--accent);text-decoration:none}
  .intel-row .acts{display:flex;gap:6px;flex-wrap:wrap}
  .intel-chip{font-size:10.5px;font-weight:700;padding:2px 7px;border-radius:5px;letter-spacing:.02em;
    background:rgba(56,139,253,.15);color:var(--accent)}
  .intel-chip.muted{background:var(--panel2);color:var(--muted)}
  .intel-threat-none{background:var(--panel2);color:var(--muted)}
  .intel-threat-low{background:rgba(63,185,80,.15);color:#3fb950}
  .intel-threat-medium{background:rgba(210,153,34,.18);color:#d29922}
  .intel-threat-high{background:rgba(248,81,73,.16);color:var(--kill)}
  .intel-threat-critical{background:var(--kill);color:#fff}
  .intel-coords{font-family:'Cascadia Code',Consolas,monospace;font-size:11.5px;color:var(--muted)}
  .intel-err{background:rgba(248,81,73,.12);color:var(--kill);border-radius:7px;padding:8px 10px;font-size:12.5px}
  .intel-ok{background:rgba(63,185,80,.12);color:#3fb950;border-radius:7px;padding:8px 10px;font-size:12.5px}
  .intel-loc a{color:var(--accent);text-decoration:none}
  .intel-hint{color:var(--muted);font-size:12px;line-height:1.5}
  .intel-board{display:grid;gap:8px;grid-template-columns:repeat(auto-fill,minmax(230px,1fr))}
  .intel.scoped{padding:0;gap:8px}
  .intel.scoped .intel-panel{border-radius:9px}
  .intel-loc{background:var(--bg);border:1px solid var(--line);border-radius:9px;padding:10px 12px;display:grid;gap:4px}
`;

function formatWhen (iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString();
}

function relative (iso, now) {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const diff = Math.round(((now || Date.now()) - t) / 60000);
  const abs = Math.abs(diff);
  const unit = abs < 60 ? `${abs}m` : (abs < 48 * 60 ? `${Math.round(abs / 60)}h` : `${Math.round(abs / 1440)}d`);
  return diff >= 0 ? `${unit} ago` : `in ${unit}`;
}

function formatCoordinates (c) {
  if (!c) return '';
  const f = (v) => Number(v).toFixed(3);
  return `Coordinates: x:${f(c.x)} y:${f(c.y)} z:${f(c.z)}`;
}

function locationHref (slug) {
  return slug ? '/locations/' + encodeURIComponent(slug) : null;
}

function subjectText (s) {
  if (!s) return '';
  if (s.kind === 'org') return `[${s.id}]`;
  if (s.kind === 'rsi') return `@${s.id}`;
  return `${s.kind}:${s.id}`;
}

function toLocalInput (iso) {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function emptyDraft (kind) {
  return {
    id: null,
    kind,
    title: '',
    body: '',
    category: CATEGORIES[kind][0],
    threat: kind === 'report' ? 'medium' : 'none',
    tags: '',
    subjects: '',
    location: null,
    locationQuery: '',
    coords: '',
    ships: '',
    count: '',
    observedAt: toLocalInput(null),
    ttlMinutes: '120'
  };
}

function draftFromRecord (rec) {
  return {
    id: rec.id,
    kind: rec.kind,
    title: rec.title || '',
    body: rec.body || '',
    category: rec.category || CATEGORIES[rec.kind][0],
    threat: rec.threat || 'none',
    tags: (rec.tags || []).join(', '),
    subjects: (rec.subjects || []).map(subjectText).join(', '),
    location: rec.location || null,
    locationQuery: '',
    coords: rec.coords ? formatCoordinates(rec.coords) : '',
    ships: (rec.ships || []).join(', '),
    count: rec.count ? String(rec.count) : '',
    observedAt: toLocalInput(rec.observedAt),
    ttlMinutes: ''
  };
}

function sharedNotice (data) {
  return data && data.published ? 'Shared with the group'
    : 'Not sent yet: the Fabric network is not running. Press Re-share once it is.';
}

class Intel extends React.Component {
  constructor (props) {
    super(props);
    this.state = {
      view: 'board',
      records: [],
      board: { reports: [], locations: [] },
      groups: [],
      query: '',
      tag: '',
      showArchived: false,
      draft: null,
      locHits: [],
      parsed: null,
      nearby: null,
      selectedId: props.recordId || null,
      loaded: false,
      signedOut: false,
      showAll: false,
      shareFor: null,
      shareGroupId: '',
      busy: false,
      error: null,
      ok: null
    };
    this._locTimer = null;
    this._fileRef = React.createRef();
    this._reveal = !!props.recordId; // open the linked record once, not on every reload
  }

  componentDidMount () {
    this.load();
  }

  componentDidUpdate (prev) {
    if (this.props.recordId === prev.recordId || !this.props.recordId) return;
    this._reveal = true;
    this.setState({ selectedId: this.props.recordId }, () => this.load());
  }

  componentWillUnmount () {
    this._gone = true;
    if (this._locTimer) clearTimeout(this._locTimer);
  }

  async api (path, opts = {}) {
    const init = Object.assign({ cache: 'no-store' }, opts);
    if (opts.json !== undefined) {
      init.method = opts.method || 'POST';
      init.headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
      init.body = JSON.stringify(opts.json);
      delete init.json;
    }
    const res = await fetch(BASE + path, init);
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error((j && j.error) || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return j;
  }

  async load () {
    try {
      const scope = this.props.scope || null;
      const qs = new URLSearchParams();
      if (this.state.showArchived) qs.set('archived', '1');
      if (scope && scope.location) {
        qs.set('location', scope.location.slug);
        qs.set('active', '1');
      }
      if (scope && scope.subject) qs.set('subject', scope.subject);
      if (scope && scope.group) qs.set('groupId', scope.group.id);
      const [list, board, groups] = await Promise.all([
        this.api('/intel?' + qs.toString()),
        scope ? { data: null } : this.api('/intel/board'),
        this.api('/groups').catch(() => ({ data: [] }))
      ]);
      if (this._gone) return;
      const records = list.data || [];
      const patch = {
        records,
        board: board.data || { reports: [], locations: [] },
        groups: Array.isArray(groups.data) ? groups.data : [],
        loaded: true,
        error: null
      };
      const reveal = this._reveal;
      this._reveal = false;
      if (reveal) {
        const sel = records.find((r) => r.id === this.state.selectedId);
        // Clear the filters too, or they could hide the record that was opened.
        if (sel) Object.assign(patch, { view: sel.kind, query: '', tag: '' });
        else patch.error = 'That record is no longer here. It may have been deleted, archived, or retracted.';
      }
      if (this.props.onRecords) this.props.onRecords(records);
      this.setState(patch, () => {
        if (!reveal || typeof document === 'undefined') return;
        const row = document.querySelector('.intel-row.sel');
        if (row) row.scrollIntoView({ block: 'center' });
      });
    } catch (e) {
      if (this._gone) return;
      if (e.status === 401) this.setState({ loaded: true, signedOut: true });
      else this.setState({ loaded: true, error: e.message || String(e) });
    }
  }

  visibleRecords () {
    const view = this.state.view;
    const terms = String(this.state.query || '').toLowerCase().split(/\s+/).filter(Boolean);
    const tag = String(this.state.tag || '').trim().toLowerCase();
    return (this.state.records || []).filter((r) => {
      if (view !== 'board' && r.kind !== view) return false;
      if (tag && !(r.tags || []).includes(tag)) return false;
      if (!terms.length) return true;
      const h = [r.title, r.body, r.category, r.threat, r.location && r.location.name,
        (r.tags || []).join(' '), (r.subjects || []).map(subjectText).join(' '),
        (r.ships || []).join(' ')].join(' ').toLowerCase();
      return terms.every((t) => h.includes(t));
    });
  }

  allTags () {
    const set = new Set();
    for (const r of this.state.records || []) for (const t of r.tags || []) set.add(t);
    return [...set].sort();
  }

  startNew (kind) {
    const scope = this.props.scope || {};
    const draft = emptyDraft(kind);
    if (scope.location) draft.location = scope.location;
    if (scope.subject) draft.subjects = scope.subject;
    this.setState({ draft, parsed: null, locHits: [], ok: null, error: null });
  }

  editRecord (rec) {
    this.setState({ draft: draftFromRecord(rec), parsed: null, locHits: [], ok: null, error: null });
  }

  patchDraft (patch) {
    this.setState({ draft: Object.assign({}, this.state.draft, patch) });
  }

  searchLocations (q) {
    this.patchDraft({ locationQuery: q });
    if (this._locTimer) clearTimeout(this._locTimer);
    if (!q || q.length < 2) {
      this.setState({ locHits: [] });
      return;
    }
    this._locTimer = setTimeout(async () => {
      try {
        const j = await this.api('/locations?q=' + encodeURIComponent(q) + '&limit=12');
        this.setState({ locHits: (j.data || []).slice(0, 12) });
      } catch (_) {
        this.setState({ locHits: [] });
      }
    }, 180);
  }

  pickLocation (loc) {
    this.setState({
      draft: Object.assign({}, this.state.draft, {
        location: { slug: loc.slug, name: loc.name, system: loc.system || null },
        locationQuery: ''
      }),
      locHits: []
    });
  }

  async parseCoords () {
    const text = this.state.draft && this.state.draft.coords;
    if (!text) return;
    try {
      const j = await this.api('/intel/coordinates', { json: { text } });
      const d = j.data || {};
      const patch = { parsed: d };
      if (d.zone && this.state.draft && !this.state.draft.location) {
        patch.draft = Object.assign({}, this.state.draft, {
          location: { slug: d.zone.slug, name: d.zone.name, system: d.zone.system || null }
        });
      }
      this.setState(Object.assign(patch, { error: null }));
    } catch (e) {
      this.setState({ parsed: null, error: e.message || String(e) });
    }
  }

  payloadFromDraft (d) {
    const p = {
      kind: d.kind,
      title: d.title,
      body: d.body,
      category: d.category,
      threat: d.threat,
      tags: d.tags,
      subjects: d.subjects,
      location: d.location ? d.location.slug : null,
      coords: d.coords ? d.coords : null
    };
    if (d.kind === 'report') {
      p.ships = d.ships;
      p.count = d.count ? Number(d.count) : null;
      if (d.observedAt) {
        const t = new Date(d.observedAt);
        if (!Number.isNaN(t.getTime())) p.observedAt = t.toISOString();
      }
      if (d.ttlMinutes) p.ttlMinutes = Number(d.ttlMinutes);
    }
    return p;
  }

  async saveDraft () {
    const d = this.state.draft;
    if (!d) return;
    this.setState({ busy: true, error: null, ok: null });
    try {
      const payload = this.payloadFromDraft(d);
      const group = this.props.scope && this.props.scope.group;
      let ok = d.id ? 'Saved' : `${KIND_LABEL[d.kind]} added`;
      if (d.id) {
        delete payload.kind;
        await this.api('/intel/' + encodeURIComponent(d.id), { method: 'PUT', json: payload });
      } else {
        const made = await this.api('/intel', { json: payload });
        if (group) {
          // The record exists now: a second press of the button must not add it again.
          this.setState({ draft: null, parsed: null });
          try {
            const sent = await this.api('/intel/' + encodeURIComponent(made.data.id) + '/share', { json: { groupId: group.id } });
            ok = sharedNotice(sent.data);
          } catch (e) {
            throw new Error(`Saved, but not shared: ${e.message || e}. It is private in Map → Intel; share it from there.`);
          }
        }
      }
      this.setState({ busy: false, draft: null, parsed: null, view: d.kind, ok });
      await this.load();
    } catch (e) {
      this.setState({ busy: false, error: e.message || String(e) });
    }
  }

  async setFlag (rec, patch) {
    try {
      await this.api('/intel/' + encodeURIComponent(rec.id), { method: 'PUT', json: patch });
      await this.load();
    } catch (e) {
      this.setState({ error: e.message || String(e) });
    }
  }

  async remove (rec) {
    const msg = rec.inbound
      ? 'Remove this shared record from this node? The author keeps it.'
      : (rec.visibility === 'group'
        ? 'Delete this record and retract it from the group it was shared with?'
        : 'Delete this record?');
    if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm(msg)) return;
    try {
      await this.api('/intel/' + encodeURIComponent(rec.id), { method: 'DELETE' });
      this.setState({ ok: 'Deleted' });
      await this.load();
    } catch (e) {
      this.setState({ error: e.message || String(e) });
    }
  }

  async share () {
    const rec = this.state.shareFor;
    const groupId = this.state.shareGroupId;
    if (!rec || !groupId) return;
    this.setState({ busy: true, error: null, ok: null });
    try {
      const j = await this.api('/intel/' + encodeURIComponent(rec.id) + '/share', { json: { groupId } });
      this.setState({ busy: false, shareFor: null, ok: sharedNotice(j.data) });
      await this.load();
    } catch (e) {
      this.setState({ busy: false, error: e.message || String(e) });
    }
  }

  async showNearby (rec) {
    try {
      const j = await this.api('/intel/' + encodeURIComponent(rec.id) + '/nearby');
      this.setState({ nearby: { id: rec.id, rows: j.data || [] } });
    } catch (e) {
      this.setState({ error: e.message || String(e) });
    }
  }

  copyCoords (rec) {
    const text = formatCoordinates(rec.coords);
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) navigator.clipboard.writeText(text);
      this.setState({ ok: 'Coordinates copied' });
    } catch (_) {
      this.setState({ ok: text });
    }
  }

  async exportBundle () {
    try {
      const bundle = await this.api('/intel/export?mine=1');
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `gooncitizen-intel-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (e) {
      this.setState({ error: e.message || String(e) });
    }
  }

  async importFile (file) {
    if (!file) return;
    try {
      const text = await file.text();
      const bundle = JSON.parse(text);
      const j = await this.api('/intel/import', { json: bundle });
      const d = j.data || {};
      this.setState({ ok: `Imported ${d.imported || 0} record(s)${d.skipped ? `, skipped ${d.skipped}` : ''}` });
      await this.load();
    } catch (e) {
      this.setState({ error: 'Import failed: ' + (e.message || String(e)) });
    }
  }

  renderThreat (threat) {
    if (!threat || threat === 'none') return null;
    return React.createElement('span', { className: 'intel-chip intel-threat-' + threat }, threat.toUpperCase());
  }

  renderRecord (rec) {
    const e = React.createElement;
    const now = Date.now();
    const expired = rec.kind === 'report' && rec.expiresAt && new Date(rec.expiresAt).getTime() <= now;
    const locLink = rec.location
      ? e('a', { href: locationHref(rec.location.slug) }, rec.location.name || rec.location.slug)
      : null;
    const when = rec.kind === 'report'
      ? `seen ${relative(rec.observedAt, now)}${rec.expiresAt ? (expired ? ' · expired' : ` · expires ${relative(rec.expiresAt, now)}`) : ''}`
      : `updated ${relative(rec.updatedAt, now)}`;
    const nearby = this.state.nearby && this.state.nearby.id === rec.id ? this.state.nearby.rows : null;
    return e('div', {
      className: 'intel-row' + (this.state.selectedId === rec.id ? ' sel' : ''),
      key: rec.id
    },
    e('div', { className: 'top' },
      rec.pinned ? e('span', { className: 'intel-chip' }, '📌') : null,
      this.props.scope ? e('span', { className: 'intel-chip muted' }, KIND_LABEL[rec.kind]) : null,
      e('span', { className: 't' }, rec.title),
      e('span', { className: 'intel-chip muted' }, rec.category),
      this.renderThreat(rec.threat),
      rec.kind === 'report' && rec.count ? e('span', { className: 'intel-chip muted' }, `×${rec.count}`) : null,
      rec.visibility === 'group'
        ? e('span', { className: 'intel-chip' }, rec.inbound ? 'From group' : 'Shared')
        : e('span', { className: 'intel-chip muted' }, 'Private'),
      rec.archived ? e('span', { className: 'intel-chip muted' }, 'Archived') : null
    ),
    e('div', { className: 'meta' },
      locLink, locLink ? ' · ' : null,
      when,
      rec.inbound && (rec.authorHandle || rec.author)
        ? ` · by ${rec.authorHandle || String(rec.author).slice(0, 10)}`
        : null
    ),
    rec.coords
      ? e('div', { className: 'intel-coords' }, formatCoordinates(rec.coords),
        ' ', e('button', { type: 'button', className: 'intel-btn', onClick: () => this.copyCoords(rec) }, 'Copy'))
      : null,
    (rec.subjects && rec.subjects.length) || (rec.ships && rec.ships.length)
      ? e('div', { className: 'meta' },
        [(rec.subjects || []).map(subjectText).join(', '), (rec.ships || []).join(', ')]
          .filter(Boolean).join(' · '))
      : null,
    rec.body ? e('div', { className: 'b' }, rec.body) : null,
    rec.tags && rec.tags.length
      ? e('div', { className: 'meta' }, rec.tags.map((t) => '#' + t).join(' '))
      : null,
    e('div', { className: 'acts' },
      !rec.inbound ? e('button', { type: 'button', className: 'intel-btn', onClick: () => this.editRecord(rec) }, 'Edit') : null,
      e('button', { type: 'button', className: 'intel-btn', onClick: () => this.setFlag(rec, { pinned: !rec.pinned }) },
        rec.pinned ? 'Unpin' : 'Pin'),
      e('button', { type: 'button', className: 'intel-btn', onClick: () => this.setFlag(rec, { archived: !rec.archived }) },
        rec.archived ? 'Restore' : 'Archive'),
      !rec.inbound
        ? e('button', {
          type: 'button',
          className: 'intel-btn',
          onClick: () => this.setState({
            shareFor: rec,
            shareGroupId: rec.shareGroupId || ((this.state.groups[0] && this.state.groups[0].id) || '')
          })
        }, rec.visibility === 'group' ? 'Re-share' : 'Share…')
        : null,
      rec.coords ? e('button', { type: 'button', className: 'intel-btn', onClick: () => this.showNearby(rec) }, 'Nearby') : null,
      e('button', { type: 'button', className: 'intel-btn danger', onClick: () => this.remove(rec) },
        rec.inbound ? 'Remove' : 'Delete')
    ),
    this.state.shareFor && this.state.shareFor.id === rec.id ? this.renderShare() : null,
    nearby
      ? e('div', { className: 'intel-hint' },
        nearby.length
          ? nearby.map((n) => e('div', { key: n.id }, `${n.distance} — ${n.title}${n.location ? ' (' + n.location.name + ')' : ''}`))
          : 'No other records with coordinates yet.')
      : null
    );
  }

  renderShare () {
    const e = React.createElement;
    const groups = this.state.groups || [];
    if (!groups.length) {
      return e('div', { className: 'intel-hint' }, 'Join or create a Federation group (Groups tab) to share intel.');
    }
    return e('div', { className: 'intel-bar' },
      e('select', {
        value: this.state.shareGroupId,
        onChange: (ev) => this.setState({ shareGroupId: ev.target.value })
      }, groups.map((g) => e('option', { key: g.id, value: g.id }, g.name || g.id))),
      e('button', {
        type: 'button',
        className: 'intel-btn primary',
        disabled: this.state.busy || !this.state.shareGroupId,
        onClick: () => this.share()
      }, 'Share with group'),
      e('button', { type: 'button', className: 'intel-btn', onClick: () => this.setState({ shareFor: null }) }, 'Cancel')
    );
  }

  renderForm () {
    const e = React.createElement;
    const d = this.state.draft;
    if (!d) return null;
    const field = (label, child, wide, key) => e('label', { className: wide ? 'wide' : null, key }, label, child);
    const input = (key, props = {}) => e('input', Object.assign({
      value: d[key] == null ? '' : d[key],
      onChange: (ev) => this.patchDraft({ [key]: ev.target.value })
    }, props));
    const parsed = this.state.parsed;
    return e('section', { className: 'intel-panel' },
      e('h2', null, (d.id ? 'Edit ' : 'New ') + KIND_LABEL[d.kind].toLowerCase()),
      e('div', { className: 'body' },
        e('div', { className: 'intel-form' },
          field('Title', input('title', {
            placeholder: d.kind === 'report' ? 'e.g. Hammerhead camping the station' : 'e.g. Cave with good loot'
          }), true),
          field('Location',
            e('div', null,
              d.location
                ? e('div', { className: 'intel-bar' },
                  e('b', null, d.location.name || d.location.slug),
                  d.location.system ? e('span', { className: 'intel-hint' }, d.location.system) : null,
                  e('button', { type: 'button', className: 'intel-btn', onClick: () => this.patchDraft({ location: null }) }, 'Clear'))
                : e('input', {
                  value: d.locationQuery,
                  placeholder: 'Search the starmap…',
                  onChange: (ev) => this.searchLocations(ev.target.value)
                }),
              this.state.locHits.length
                ? e('div', { className: 'intel-hits' }, this.state.locHits.map((loc) =>
                  e('div', { className: 'intel-hit', key: loc.slug, onClick: () => this.pickLocation(loc) },
                    loc.name, loc.system ? ` · ${loc.system}` : '', loc.parent ? ` · ${loc.parent}` : '')))
                : null)),
          field('Category', e('select', {
            value: d.category,
            onChange: (ev) => this.patchDraft({ category: ev.target.value })
          }, CATEGORIES[d.kind].map((c) => e('option', { key: c, value: c }, c)))),
          field('Threat', e('select', {
            value: d.threat,
            onChange: (ev) => this.patchDraft({ threat: ev.target.value })
          }, THREATS.map((t) => e('option', { key: t, value: t }, t)))),
          d.kind !== 'note'
            ? field('Coordinates (paste /showlocation)',
              e('div', { className: 'intel-bar' },
                input('coords', { placeholder: 'Coordinates: x:… y:… z:…', onBlur: () => this.parseCoords() }),
                e('button', { type: 'button', className: 'intel-btn', onClick: () => this.parseCoords() }, 'Check')),
              true)
            : null,
          parsed
            ? e('div', { className: 'intel-hint wide' },
              parsed.formatted,
              parsed.zone ? ` · near ${parsed.zone.name}` : '',
              parsed.nearby && parsed.nearby.length
                ? ` · closest saved: ${parsed.nearby[0].title} (${parsed.nearby[0].distance})`
                : '')
            : null,
          d.kind === 'report'
            ? [
                field('Ships seen', input('ships', { placeholder: 'Hammerhead, Cutlass Black' }), false, 'ships'),
                field('How many', input('count', { type: 'number', min: 0, max: 999 }), false, 'count'),
                field('Seen at', input('observedAt', { type: 'datetime-local' }), false, 'seen'),
                field('Stays current for (minutes)', input('ttlMinutes', {
                  type: 'number', min: 1, placeholder: d.id ? 'unchanged' : '120'
                }), false, 'ttl')
              ]
            : null,
          field('Players / orgs', input('subjects', { placeholder: '@Handle, [ORGSID]' })),
          field('Tags', input('tags', { placeholder: 'loot, night, fps' })),
          field('Notes', e('textarea', {
            value: d.body,
            onChange: (ev) => this.patchDraft({ body: ev.target.value }),
            placeholder: 'What should the next pilot know?'
          }), true)
        ),
        e('div', { className: 'intel-bar' },
          e('button', {
            type: 'button',
            className: 'intel-btn primary',
            disabled: this.state.busy,
            onClick: () => this.saveDraft()
          }, d.id ? 'Save' : (this.props.scope && this.props.scope.group ? 'Add and share' : 'Add')),
          e('button', { type: 'button', className: 'intel-btn', onClick: () => this.setState({ draft: null, parsed: null }) }, 'Cancel'))
      )
    );
  }

  renderBoard () {
    const e = React.createElement;
    const board = this.state.board || { reports: [], locations: [] };
    const now = Date.now();
    return e('div', { style: { display: 'grid', gap: '14px' } },
      e('section', { className: 'intel-panel' },
        e('h2', null, 'Hot spots'),
        e('div', { className: 'body' },
          board.locations.length
            ? e('div', { className: 'intel-board' }, board.locations.map((row, i) =>
              e('div', { className: 'intel-loc', key: (row.location && row.location.slug) || 'unknown-' + i },
                e('div', { className: 'top' },
                  row.location
                    ? e('a', { href: locationHref(row.location.slug) }, e('b', null, row.location.name))
                    : e('b', null, 'Unknown location'),
                  ' ', this.renderThreat(row.threat)),
                e('div', { className: 'intel-hint' },
                  `${row.reports} report(s) · ${row.contacts} contact(s) · last ${relative(row.lastSeen, now)}`))))
            : e('div', { className: 'intel-hint' },
              'No current contact reports. File one when you spot trouble; it stays on the board for two hours unless you say otherwise.'))),
      e('section', { className: 'intel-panel' },
        e('h2', null, 'Current reports'),
        e('div', { className: 'body' },
          board.reports.length
            ? board.reports.map((r) => this.renderRecord(r))
            : e('div', { className: 'intel-hint' }, 'Nothing current.')))
    );
  }

  /** What is known about one place, player, or group, shown on their own page. */
  renderScoped () {
    const e = React.createElement;
    const { records, loaded, signedOut, showAll, draft } = this.state;
    const { scope } = this.props;
    if (signedOut) {
      return e('div', { className: 'intel scoped' }, e('style', null, CSS),
        e('div', { className: 'intel-hint' }, 'Sign in to see bookmarks, reports, and notes.'));
    }
    const rows = showAll ? records : records.slice(0, SCOPED_ROWS);
    // A bookmark is a place; it says nothing about a person.
    const kinds = scope.subject ? ['report', 'note'] : ['bookmark', 'report', 'note'];
    return e('div', { className: 'intel scoped' },
      e('style', null, CSS),
      draft ? null : e('div', { className: 'intel-bar' }, kinds.map((k) => e('button', {
        key: k, type: 'button', className: 'intel-btn', onClick: () => this.startNew(k)
      }, '+ ' + KIND_LABEL[k]))),
      this.state.error ? e('div', { className: 'intel-err', role: 'alert' }, this.state.error) : null,
      this.state.ok ? e('div', { className: 'intel-ok', role: 'status' }, this.state.ok) : null,
      this.renderForm(),
      rows.map((r) => this.renderRecord(r)),
      records.length > rows.length
        ? e('button', { type: 'button', className: 'intel-btn', onClick: () => this.setState({ showAll: true }) },
          `Show all ${records.length}`)
        : null,
      loaded && !records.length && !draft && !this.state.error
        ? e('div', { className: 'intel-hint' }, scope.group
          ? 'Nothing shared with this group yet.'
          : 'Nothing recorded yet. Only you see what you add until you share it with a group.')
        : null);
  }

  render () {
    if (this.props.scope) return this.renderScoped();
    const e = React.createElement;
    const view = this.state.view;
    const rows = view === 'board' ? [] : this.visibleRecords();
    const tags = this.allTags();
    return e('div', { className: 'intel' },
      e('style', null, CSS),
      e('section', { className: 'intel-hero' },
        e('div', null,
          e('h1', null, 'Intel'),
          e('div', { className: 'sub' },
            'Bookmarks, contact reports, and notes. Everything stays on this computer until you share it with a group.')),
        e('div', { className: 'intel-bar' },
          e('button', { type: 'button', className: 'intel-btn primary', onClick: () => this.startNew('bookmark') }, '+ Bookmark'),
          e('button', { type: 'button', className: 'intel-btn primary', onClick: () => this.startNew('report') }, '+ Contact report'),
          e('button', { type: 'button', className: 'intel-btn primary', onClick: () => this.startNew('note') }, '+ Note'))),
      this.state.error ? e('div', { className: 'intel-err' }, this.state.error) : null,
      this.state.ok ? e('div', { className: 'intel-ok' }, this.state.ok) : null,
      this.renderForm(),
      e('div', { className: 'intel-tabs' }, KIND_TABS.map(([k, label]) =>
        e('button', {
          type: 'button',
          key: k,
          className: 'intel-tab' + (view === k ? ' on' : ''),
          onClick: () => this.setState({ view: k })
        }, label + (k !== 'board' ? ` (${(this.state.records || []).filter((r) => r.kind === k).length})` : '')))),
      view === 'board'
        ? this.renderBoard()
        : e('section', { className: 'intel-panel' },
          e('div', { className: 'body' },
            e('div', { className: 'intel-bar' },
              e('input', {
                type: 'search',
                value: this.state.query,
                placeholder: 'Search title, place, @handle, [ORG], ship…',
                onChange: (ev) => this.setState({ query: ev.target.value })
              }),
              tags.length
                ? e('select', { value: this.state.tag, onChange: (ev) => this.setState({ tag: ev.target.value }) },
                  e('option', { value: '' }, 'All tags'),
                  tags.map((t) => e('option', { key: t, value: t }, '#' + t)))
                : null,
              e('label', { className: 'intel-hint' },
                e('input', {
                  type: 'checkbox',
                  checked: this.state.showArchived,
                  onChange: (ev) => this.setState({ showArchived: ev.target.checked }, () => this.load())
                }), ' Archived'),
              e('button', { type: 'button', className: 'intel-btn', onClick: () => this.exportBundle() }, 'Export'),
              e('button', {
                type: 'button',
                className: 'intel-btn',
                onClick: () => this._fileRef.current && this._fileRef.current.click()
              }, 'Import'),
              e('input', {
                type: 'file',
                accept: 'application/json,.json',
                ref: this._fileRef,
                style: { display: 'none' },
                onChange: (ev) => {
                  const f = ev.target.files && ev.target.files[0];
                  ev.target.value = '';
                  this.importFile(f);
                }
              })),
            rows.length
              ? rows.map((r) => this.renderRecord(r))
              : e('div', { className: 'intel-hint' },
                view === 'bookmark'
                  ? 'No bookmarks yet. In game, type /showlocation in chat, then paste the copied coordinates into a new bookmark.'
                  : (view === 'report' ? 'No contact reports.' : 'No intel notes.'))))
    );
  }
}

/** The worst threat among current reports. */
Intel.topThreat = (records) => THREATS[Math.max(0, ...(records || [])
  .filter((r) => r.kind === 'report').map((r) => THREATS.indexOf(r.threat)))];
Intel.CSS = CSS;
Intel.formatCoordinates = formatCoordinates;
Intel.draftFromRecord = draftFromRecord;
Intel.emptyDraft = emptyDraft;

module.exports = Intel;
