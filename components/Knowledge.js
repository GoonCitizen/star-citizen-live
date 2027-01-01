'use strict';

/**
 * Knowledge — a reference collection (`#ships`, `#components`) as a table, and
 * one record with all of its stats (`#ships?id=rsi-polaris`). What to show comes
 * from the collection's own description (`functions/knowledge.js`), so this
 * page also fits collections added later. Opened from Fleets and the search bar.
 */

const React = require('react');
const { readAppHash } = require('../functions/appHash');

const BASE = '/services/star-citizen/knowledge';
const h = React.createElement;

const CSS = `
  .kn{padding:12px 14px;display:grid;gap:12px;min-width:0;grid-template-columns:minmax(0,1fr)}
  .kn-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
  .kn-bar a.tab{text-decoration:none}
  .kn-bar input[type=search],.kn-bar select{background:var(--panel);border:1px solid var(--line);color:var(--text);border-radius:7px;
    padding:7px 10px;font-size:12.5px}
  .kn-bar input[type=search]{flex:1 1 200px;max-width:340px;min-width:0}
  .kn-bar label{display:flex;gap:6px;align-items:center;font-size:12.5px;color:var(--muted);cursor:pointer}
  .kn-note{color:var(--muted);font-size:12px;line-height:1.5}
  .kn-note a,.kn a.kn-link{color:var(--accent);text-decoration:none}
  .kn-note a:hover,.kn a.kn-link:hover{text-decoration:underline}
  .kn-panel{background:var(--panel);border:1px solid var(--line);border-radius:12px;min-width:0}
  .kn-panel h2{font-size:13px;margin:0;padding:11px 14px;border-bottom:1px solid var(--line);font-weight:600}
  .kn-scroll{overflow-x:auto}
  .kn-table{width:100%;border-collapse:collapse;font-size:12.5px;font-variant-numeric:tabular-nums}
  .kn-table th,.kn-table td{padding:7px 10px;text-align:left;border-bottom:1px solid var(--line);white-space:nowrap}
  .kn-table .num{text-align:right}
  .kn-table tr:last-child td{border-bottom:none}
  .kn-table tbody tr:hover td{background:var(--panel2)}
  .kn-table th button{background:none;border:none;color:var(--muted);font:inherit;font-weight:600;cursor:pointer;padding:0}
  .kn-table th button:hover,.kn-table th[aria-sort] button{color:var(--text)}
  .kn-table .first{position:sticky;left:0;background:var(--panel);white-space:normal;min-width:130px}
  .kn-table .first a{color:var(--text);font-weight:600;text-decoration:none}
  .kn-table .first a:hover{color:var(--accent)}
  .kn-table .first span{display:block;color:var(--muted);font-size:11.5px}
  .kn-head{padding:16px 18px}
  .kn-head h1{margin:0 0 4px;font-size:20px}
  .kn-groups{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));align-items:start}
  .kn-stats{margin:0;padding:8px 14px 10px}
  .kn-stats div{display:flex;justify-content:space-between;gap:14px;padding:4px 0;font-size:12.5px}
  .kn-stats dt{color:var(--muted)}
  .kn-stats dd{margin:0;text-align:right;font-weight:600;font-variant-numeric:tabular-nums}
  .kn-stats dd small{color:var(--muted);font-weight:500}
  .kn-fit{padding:6px 14px 12px;display:grid;gap:4px 24px;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));align-items:start}
  .kn-fit section{padding-top:6px}
  .kn-fit h3{margin:0 0 3px;font-size:11.5px;color:var(--muted);font-weight:600}
  .kn-fit p{margin:0;font-size:12.5px;padding:2px 0}
  .kn-fit small{color:var(--muted)}
  .kn-empty{padding:18px;color:var(--muted);font-size:13px}
`;

const href = (collection, slug) => `#${collection}` + (slug ? `?id=${encodeURIComponent(slug)}` : '');

function formatStat (stat, value) {
  if (value == null) return '—';
  if (stat && stat.key === 'size' && typeof value === 'number') return `S${value}`;
  return typeof value === 'number' ? value.toLocaleString(undefined, { maximumFractionDigits: 3 }) : String(value);
}

/** Rows in the chosen order; records without the stat always come last. */
function sortRecords (records, key, down) {
  const read = (r) => (key === 'name' ? r.name : r.stats[key]);
  // "2–3" crew sorts with the numbers.
  const comparable = (value) => (typeof value === 'string' && /^\d+–\d+$/.test(value) ? parseInt(value, 10) : value);
  return records.slice().sort((a, b) => {
    const x = comparable(read(a)); const y = comparable(read(b));
    if (x == null || y == null) return (x == null) - (y == null) || a.name.localeCompare(b.name);
    const order = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
    return (down ? -order : order) || a.name.localeCompare(b.name);
  });
}

function filterRecords (records, query, editions) {
  const terms = query.toLowerCase().split(/[\s,]+/).filter(Boolean);
  return records.filter((r) => {
    if (r.edition && !editions) return false;
    const text = [r.name, r.category, r.manufacturer, ...Object.values(r.stats).filter((v) => typeof v === 'string')].join(' ').toLowerCase();
    return terms.every((term) => text.includes(term));
  });
}

class Knowledge extends React.Component {
  constructor (props) {
    super(props);
    this.state = { all: [], list: null, detail: null, id: this.idFromHash(), error: null, query: '', category: '', editions: false, sort: 'name', down: false };
  }

  idFromHash () {
    const { path, query } = readAppHash();
    return (path === this.props.collection && query.id) || null;
  }

  componentDidMount () {
    this._onHash = () => this.open(this.idFromHash());
    window.addEventListener('hashchange', this._onHash);
    this.get('').then((all) => this.setState({ all })).catch(() => { /* the tabs only */ });
    this.open(this.state.id);
  }

  componentWillUnmount () {
    window.removeEventListener('hashchange', this._onHash);
    this._gone = true;
  }

  async get (route) {
    const res = await fetch(BASE + route);
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || res.statusText);
    return json.data;
  }

  /** Show one record, or the table. The table is read once per category. */
  async open (id) {
    this.setState({ id, error: null });
    if (!id) {
      if (!this.state.list) this.loadList(this.state.category);
      return;
    }
    try {
      const detail = await this.get(`/${this.props.collection}/${encodeURIComponent(id)}`);
      if (!this._gone && this.state.id === id) this.setState({ detail });
    } catch (e) {
      if (!this._gone && this.state.id === id) this.setState({ detail: null, error: e.message });
    }
  }

  async loadList (category) {
    this.setState({ category });
    try {
      const list = await this.get(`/${this.props.collection}` + (category ? `?category=${encodeURIComponent(category)}` : ''));
      if (this._gone || this.state.category !== category) return;
      const kept = this.state.sort === 'name' || list.columns.includes(this.state.sort);
      this.setState(Object.assign({ list, error: null }, kept ? {} : { sort: 'name', down: false }));
    } catch (e) {
      if (!this._gone) this.setState({ error: e.message });
    }
  }

  /** Numbers start with the highest, names with A. */
  sortBy (key) {
    const { sort, down, list } = this.state;
    const numeric = key !== 'name' && list.records.some((r) => typeof r.stats[key] === 'number');
    this.setState(sort === key ? { down: !down } : { sort: key, down: numeric });
  }

  renderNav () {
    const { collection } = this.props;
    return h('div', { className: 'kn-bar' },
      h('a', { className: 'kn-link kn-note', href: '#fleet' }, '‹ Fleets'),
      this.state.all.map((c) => h('a', {
        key: c.collection,
        className: 'tab' + (c.collection === collection ? ' on' : ''),
        'aria-current': c.collection === collection ? 'page' : undefined,
        href: href(c.collection)
      }, c.label)));
  }

  renderSource (about) {
    return h('div', { className: 'kn-note' },
      `Game version ${about.gameVersion}, collected ${String(about.generatedAt).slice(0, 10)}. Prices are reported by players and change often. Data: `,
      h('a', { href: about.source.url, target: '_blank', rel: 'noopener noreferrer' }, about.source.name),
      '. Unofficial fan data, not from Cloud Imperium.');
  }

  renderList () {
    const { list, query, category, editions, sort, down } = this.state;
    if (!list) return h('div', { className: 'kn-panel kn-empty' }, 'Loading…');
    const stats = new Map(list.stats.map((s) => [s.key, s]));
    const rows = sortRecords(filterRecords(list.records, query, editions), sort, down);
    const hidden = editions ? 0 : filterRecords(list.records, query, true).length - rows.length;
    const numeric = new Set(list.columns.filter((key) => key !== 'size' && list.records.some((r) => typeof r.stats[key] === 'number')));
    const heading = (key, label, className) => h('th', {
      key, className, scope: 'col', 'aria-sort': sort === key ? (down ? 'descending' : 'ascending') : undefined
    }, h('button', { type: 'button', onClick: () => this.sortBy(key) }, label, sort === key ? (down ? ' ↓' : ' ↑') : ''));
    return h(React.Fragment, null,
      h('div', { className: 'kn-bar' },
        h('input', {
          type: 'search', value: query, placeholder: `Filter ${list.label.toLowerCase()}…`, 'aria-label': `Filter ${list.label.toLowerCase()}`,
          onChange: (e) => this.setState({ query: e.target.value })
        }),
        h('select', { value: category, 'aria-label': 'Category', onChange: (e) => this.loadList(e.target.value) },
          h('option', { value: '' }, `All (${list.count})`),
          list.categories.map((c) => h('option', { key: c.name, value: c.name }, `${c.name} (${c.count})`))),
        list.records.some((r) => r.edition)
          ? h('label', null, h('input', { type: 'checkbox', checked: editions, onChange: (e) => this.setState({ editions: e.target.checked }) }), 'Special editions')
          : null,
        h('span', { className: 'kn-note' }, `${rows.length} shown` + (hidden ? `, ${hidden} special edition${hidden === 1 ? '' : 's'} hidden` : ''))),
      h('div', { className: 'kn-panel kn-scroll' },
        rows.length
          ? h('table', { className: 'kn-table' },
            h('thead', null, h('tr', null,
              heading('name', 'Name', 'first'),
              list.columns.map((key) => {
                const stat = stats.get(key) || { label: key };
                return heading(key, stat.label + (stat.unit ? ` (${stat.unit})` : ''), numeric.has(key) ? 'num' : '');
              }))),
            h('tbody', null, rows.map((r) => h('tr', { key: r.slug },
              h('td', { className: 'first' },
                h('a', { href: href(list.collection, r.slug) }, r.name),
                h('span', null, [r.manufacturer, category ? null : r.category].filter(Boolean).join(' · '))),
              list.columns.map((key) => h('td', { key, className: numeric.has(key) ? 'num' : '' }, formatStat(stats.get(key), r.stats[key])))))))
          : h('div', { className: 'kn-empty' }, 'Nothing matches this filter.')),
      this.renderSource(list));
  }

  renderFitted (record) {
    const groups = new Map();
    for (const f of record.fitted || []) groups.set(f.category, (groups.get(f.category) || []).concat(f));
    if (!groups.size) return null;
    return h('div', { className: 'kn-panel' },
      h('h2', null, 'Fitted as standard'),
      h('div', { className: 'kn-fit' }, Array.from(groups, ([category, rows]) => h('section', { key: category },
        h('h3', null, category),
        rows.map((f) => h('p', { key: f.slug || f.name },
          `${f.count} × `,
          f.slug ? h('a', { className: 'kn-link', href: href('components', f.slug) }, f.name) : f.name,
          f.size != null ? h('small', null, ` S${f.size}`) : null))))));
  }

  renderFittedTo (rows) {
    if (!rows.length) return null;
    const plain = rows.filter((r) => !r.edition);
    const editions = rows.length - plain.length;
    return h('div', { className: 'kn-panel' },
      h('h2', null, 'Comes with'),
      h('div', { className: 'kn-fit' }, plain.map((r) => h('p', { key: r.collection + r.slug },
        h('a', { className: 'kn-link', href: href(r.collection, r.slug) }, r.name),
        r.count > 1 ? h('small', null, ` × ${r.count}`) : null)),
      editions ? h('p', null, h('small', null, `and ${editions} special edition${editions === 1 ? '' : 's'}`)) : null));
  }

  renderDetail () {
    const { id, detail, error } = this.state;
    const back = h('a', { className: 'kn-link kn-note', href: href(this.props.collection) }, `‹ All ${this.props.collection}`);
    if (error) return h(React.Fragment, null, back, h('div', { className: 'kn-panel kn-empty' }, `${error}: ${id}`));
    if (!detail || !detail.record) return h('div', { className: 'kn-panel kn-empty' }, 'Loading…');
    const { record } = detail;
    const groups = new Map();
    for (const stat of detail.stats) {
      if (record.stats[stat.key] != null) groups.set(stat.group, (groups.get(stat.group) || []).concat(stat));
    }
    return h(React.Fragment, null,
      back,
      h('div', { className: 'kn-panel kn-head' },
        h('h1', null, record.name),
        h('div', { className: 'kn-note' }, [record.manufacturer, record.category].filter(Boolean).join(' · '))),
      h('div', { className: 'kn-groups' }, Array.from(groups, ([name, stats]) => h('div', { className: 'kn-panel', key: name },
        h('h2', null, name),
        h('dl', { className: 'kn-stats' }, stats.map((stat) => h('div', { key: stat.key },
          h('dt', null, stat.label),
          h('dd', null, formatStat(stat, record.stats[stat.key]), stat.unit ? h('small', null, ' ' + stat.unit) : null))))))),
      this.renderFitted(record),
      this.renderFittedTo(detail.fittedTo || []),
      this.renderSource(detail));
  }

  render () {
    const { id, error } = this.state;
    return h('div', { className: 'kn' },
      this.renderNav(),
      id ? this.renderDetail() : (error ? h('div', { className: 'kn-panel kn-empty' }, error) : this.renderList()));
  }
}

Knowledge.CSS = CSS;
Knowledge.sortRecords = sortRecords;
Knowledge.filterRecords = filterRecords;
Knowledge.formatStat = formatStat;

module.exports = Knowledge;
