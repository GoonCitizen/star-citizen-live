'use strict';

/**
 * Dashboard Map tab: the continuous UniverseMap browser, and the Intel view
 * (`#map?view=intel&id=`; old `#intel` links open it too). Current threats are
 * listed beside the map and ringed on it.
 */

const React = require('react');
const UniverseMap = require('./UniverseMap');
const Intel = require('./Intel');
const { readAppHash, setAppHash } = require('../functions/appHash');

const BASE = '/services/star-citizen';

function locationHref (slug) {
  const s = String(slug || '').trim();
  if (!s) return null;
  return '/locations/' + encodeURIComponent(s);
}

const CSS = `
  .mmap{padding:12px 14px;display:grid;gap:14px}
  .mmap-views{display:flex;gap:6px;padding:12px 14px 0}
  .mmap-view{background:var(--panel2);border:1px solid var(--line);color:var(--muted);border-radius:7px;
    padding:5px 14px;font-size:12.5px;font-family:inherit;cursor:pointer}
  .mmap-view.on{color:var(--text);border-color:var(--accent)}
  .mmap-more{justify-self:start;background:none;border:none;padding:0;color:var(--accent);font:inherit;font-size:12.5px;cursor:pointer}
  .mmap-hero{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:18px 20px}
  .mmap-hero h1{margin:0 0 6px;font-size:18px}
  .mmap-hero .sub{color:var(--muted);font-size:13px;line-height:1.55;max-width:62em}
  .mmap-grid{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(240px,0.8fr);gap:12px;align-items:start}
  @media(max-width:900px){.mmap-grid{grid-template-columns:1fr}}
  .mmap-panel{background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:hidden}
  .mmap-panel h2{font-size:13px;margin:0;padding:12px 14px;border-bottom:1px solid var(--line);font-weight:600}
  .mmap-panel .body{padding:12px 14px;display:grid;gap:10px}
  .mmap-search{width:100%;background:var(--bg);border:1px solid var(--line);color:var(--text);
    border-radius:8px;padding:7px 10px;font-size:13px;font-family:inherit;box-sizing:border-box}
  .mmap-search:focus{outline:none;border-color:var(--accent)}
  .mmap-list{list-style:none;margin:0;padding:0;display:grid;gap:4px;max-height:42vh;overflow:auto}
  .mmap-row{display:flex;gap:8px;align-items:baseline;width:100%;text-align:left;background:var(--bg);
    border:1px solid var(--line);border-radius:8px;padding:8px 10px;color:var(--text);cursor:pointer;font:inherit}
  .mmap-row:hover{border-color:var(--accent)}
  .mmap-row .n{font-size:13px;font-weight:600;flex:1;min-width:0}
  .mmap-row .meta{color:var(--muted);font-size:11.5px}
  .mmap-empty{color:var(--muted);font-size:12.5px;line-height:1.5}
  .mmap-err{background:rgba(248,81,73,.12);color:var(--kill);border-radius:7px;padding:8px 10px;font-size:13px}
`;

function openLocation (pt) {
  if (typeof window === 'undefined') return;
  const token = (pt && (pt.slug || pt.token || pt.name)) || pt;
  const href = locationHref(token) ||
    (token ? '/locations/' + encodeURIComponent(String(token)) : null);
  if (href) window.location.href = href;
}

function systemCodeFromLoc (loc, fallback) {
  const sys = String((loc && loc.system) || fallback || 'STANTON')
    .replace(/\s+system$/i, '')
    .toUpperCase();
  if (sys === 'STANTON' || sys === 'PYRO' || sys === 'NYX') return sys;
  return fallback || 'STANTON';
}

/** Which view the address asks for. */
function viewFromHash () {
  const { path, query } = readAppHash();
  const intel = path === 'intel' || (path === 'map' && query.view === 'intel');
  return { view: intel ? 'intel' : 'map', recordId: (intel && query.id) || null };
}

class MapPage extends React.Component {
  constructor (props) {
    super(props);
    this.state = {
      query: '',
      locations: [],
      reports: [],
      threats: [],
      view: this.props.intel ? viewFromHash().view : 'map',
      recordId: viewFromHash().recordId,
      error: null,
      mapFocus: {
        scale: 'galaxy',
        system: 'STANTON',
        body: null,
        bodyName: null
      }
    };
    this._searchTimer = null;
    this._hash = typeof window === 'undefined' ? '' : window.location.hash;
    this._onHash = () => this.followHash();
  }

  componentDidMount () {
    this.loadBrowse('');
    this.loadReports();
    this.loadThreats();
    window.addEventListener('hashchange', this._onHash);
  }

  // Search and the Map button replace the address without a hashchange event.
  componentDidUpdate (prev) {
    this.followHash();
    if (this.props.intel && !prev.intel) {
      this.setState(viewFromHash());
      this.loadThreats();
    }
  }

  followHash () {
    if (window.location.hash === this._hash) return;
    this._hash = window.location.hash;
    const path = readAppHash().path;
    if (path !== 'map' && path !== 'intel') return;
    const next = viewFromHash();
    if (next.view === 'map') this.loadThreats();
    this.setState(next);
  }

  showView (view) {
    setAppHash('map', view === 'map' ? {} : { view });
  }

  async loadThreats () {
    if (!this.props.intel) return;
    try {
      const res = await fetch(`${BASE}/intel/board`, { cache: 'no-store' });
      const j = res.ok ? await res.json() : {};
      this.setState({ threats: (j.data && j.data.locations) || [] });
    } catch (_) {
      this.setState({ threats: [] });
    }
  }

  componentWillUnmount () {
    window.removeEventListener('hashchange', this._onHash);
    if (this._searchTimer) clearTimeout(this._searchTimer);
  }

  onQuery (value) {
    this.setState({ query: value });
    if (this._searchTimer) clearTimeout(this._searchTimer);
    this._searchTimer = setTimeout(() => this.loadBrowse(value), 180);
  }

  async loadBrowse (query) {
    try {
      const params = new URLSearchParams();
      params.set('limit', '48');
      if (query) params.set('q', query);
      const res = await fetch(`${BASE}/locations?${params}`, { cache: 'no-store' });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || res.statusText);
      const rows = Array.isArray(j.data) ? j.data : [];
      this.setState({ locations: rows, error: null });
    } catch (e) {
      this.setState({ error: e.message || String(e) });
    }
  }

  async loadReports () {
    try {
      const res = await fetch(`${BASE}/locations/reports?limit=24`, { cache: 'no-store' });
      if (res.status === 401) {
        this.setState({ reports: [] });
        return;
      }
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || res.statusText);
      const rows = Array.isArray(j.data) ? j.data : [];
      this.setState({ reports: rows });
    } catch (_) {
      this.setState({ reports: [] });
    }
  }

  focusMap (partial) {
    this.setState({
      mapFocus: Object.assign({}, this.state.mapFocus, partial || {})
    });
  }

  onSearchHit (loc) {
    if (!loc) return;
    const system = systemCodeFromLoc(loc, this.state.mapFocus.system);
    if (/Planet|Moon|Star/i.test(loc.type || '')) {
      this.focusMap({
        scale: 'body',
        system,
        body: loc.name || loc.slug,
        bodyName: loc.name || loc.slug
      });
      return;
    }
    if (loc.parent) {
      this.focusMap({
        scale: 'body',
        system,
        body: loc.parent,
        bodyName: loc.parent
      });
      return;
    }
    openLocation(loc);
  }

  renderViews () {
    if (!this.props.intel) return null;
    const { view, threats } = this.state;
    return React.createElement('div', { className: 'mmap-views' },
      [['map', 'Map'], ['intel', 'Intel' + (threats.length ? ` (${threats.length})` : '')]].map(([key, label]) =>
        React.createElement('button', {
          key,
          type: 'button',
          className: 'mmap-view' + (view === key ? ' on' : ''),
          'aria-pressed': view === key,
          title: key === 'intel' ? 'Bookmarks, contact reports, and notes' : undefined,
          onClick: () => this.showView(key)
        }, label)));
  }

  renderThreats () {
    if (!this.props.intel) return null;
    const threats = this.state.threats;
    return React.createElement('section', { className: 'mmap-panel' },
      React.createElement('h2', null, 'Current threats'),
      React.createElement('div', { className: 'body' },
        threats.length
          ? React.createElement('ul', { className: 'mmap-list' },
            threats.slice(0, 6).map((row, i) => React.createElement('li', { key: row.location ? row.location.slug : 'unknown-' + i },
              React.createElement('button', {
                type: 'button',
                className: 'mmap-row',
                onClick: () => (row.location ? openLocation(row.location) : this.showView('intel'))
              },
              React.createElement('span', { className: 'n' }, row.location ? row.location.name : 'Unknown location'),
              React.createElement('span', { className: 'meta' },
                [row.threat === 'none' ? null : row.threat, `${row.reports} report${row.reports === 1 ? '' : 's'}`]
                  .filter(Boolean).join(' · '))))))
          : React.createElement('div', { className: 'mmap-empty' }, 'No current contact reports.'),
        React.createElement('button', {
          type: 'button', className: 'mmap-more', onClick: () => this.showView('intel')
        }, 'Reports, bookmarks, and notes →')));
  }

  render () {
    const q = this.state.query;
    if (this.props.intel && this.state.view === 'intel') {
      return React.createElement('div', null,
        this.renderViews(),
        React.createElement(Intel, { recordId: this.state.recordId }));
    }
    return React.createElement('div', null, this.renderViews(), React.createElement('div', { className: 'mmap' },
      React.createElement('section', { className: 'mmap-hero' },
        React.createElement('h1', null, 'Map'),
        React.createElement('div', { className: 'sub' },
          'One continuous browser from the universe down to a planetary surface: click a system, then a star or planet, then a POI. Zoom out to step back. Surfaces and starfields are procedural / CC0 — not RSI art.')
      ),
      this.state.error
        ? React.createElement('div', { className: 'mmap-err' }, this.state.error)
        : null,
      React.createElement('div', { className: 'mmap-grid' },
        React.createElement('section', { className: 'mmap-panel' },
          React.createElement('h2', null, 'Universe map'),
          React.createElement('div', { className: 'body' },
            React.createElement(UniverseMap, {
              height: 400,
              threats: this.state.threats,
              focus: this.state.mapFocus,
              onNavigate: (nav) => this.focusMap(nav),
              onOpenLocation: (pt) => openLocation(pt)
            })
          )
        ),
        React.createElement('div', { style: { display: 'grid', gap: 12 } },
          this.renderThreats(),
          React.createElement('section', { className: 'mmap-panel' },
            React.createElement('h2', null, 'Find a location'),
            React.createElement('div', { className: 'body' },
              React.createElement('input', {
                className: 'mmap-search',
                type: 'search',
                placeholder: 'Area18, CRU-L1, Daymar…',
                value: q,
                onChange: (e) => this.onQuery(e.target.value)
              }),
              this.state.locations.length
                ? React.createElement('ul', { className: 'mmap-list' },
                  this.state.locations.map((loc) => React.createElement('li', { key: loc.slug },
                    React.createElement('button', {
                      type: 'button',
                      className: 'mmap-row',
                      onClick: () => this.onSearchHit(loc)
                    },
                    React.createElement('span', { className: 'n' }, loc.name || loc.slug),
                    React.createElement('span', { className: 'meta' },
                      [loc.system, loc.type].filter(Boolean).join(' · '))
                    )
                  )))
                : React.createElement('div', { className: 'mmap-empty' },
                  q ? 'No catalog matches.' : 'Loading catalog…')
            )
          ),
          React.createElement('section', { className: 'mmap-panel' },
            React.createElement('h2', null, 'Recent on this node'),
            React.createElement('div', { className: 'body' },
              this.state.reports.length
                ? React.createElement('ul', { className: 'mmap-list' },
                  this.state.reports.map((row) => React.createElement('li', { key: row.slug },
                    React.createElement('button', {
                      type: 'button',
                      className: 'mmap-row',
                      onClick: () => openLocation(row)
                    },
                    React.createElement('span', { className: 'n' }, row.name || row.slug),
                    React.createElement('span', { className: 'meta' },
                      (row.playerCount || 0) + ' player' + (row.playerCount === 1 ? '' : 's'))
                    )
                  )))
                : React.createElement('div', { className: 'mmap-empty' },
                  'No location reports yet. QT in-game or share presence with peers — this node keeps a local log of who was where.')
            )
          )
        )
      )
    ));
  }
}

MapPage.CSS = CSS;
MapPage.openLocation = openLocation;

module.exports = MapPage;
