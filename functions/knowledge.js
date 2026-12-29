'use strict';

/**
 * The knowledge base: reference collections in data/knowledge/*.json.
 *
 * A file is one collection (`ships`, `components`, later mining tools and
 * more) and describes itself: label, stats with units, table columns, and
 * records `{ slug, name, category, manufacturer, stats, fitted }`. Adding a
 * file adds a collection to the API and to search; `scripts/refresh-knowledge.js`
 * writes them. A record's `fitted` rows name records of `components`.
 */

const fs = require('fs');
const path = require('path');
const shipCatalog = require('./shipCatalog');

const DIRECTORY = path.join(__dirname, '..', 'data', 'knowledge');

let _collections = null;

function haystackOf (collection, record) {
  const { size, grade } = record.stats;
  const catalog = collection === 'ships' ? shipCatalog.resolveShip(record.slug) : null;
  return [
    record.name, record.slug, record.category, record.manufacturer, record.stats.role, record.stats.class, record.stats.gunType,
    typeof size === 'number' ? `s${size} size ${size}` : size, grade && `grade ${grade}`,
    ...(record.former || []), ...((catalog && catalog.aliases) || []), ...((catalog && catalog.codes) || [])
  ].filter(Boolean).join(' ').toLowerCase();
}

function load () {
  if (_collections) return _collections;
  let files = [];
  try { files = fs.readdirSync(DIRECTORY).filter((name) => name.endsWith('.json')); } catch (_) { /* none shipped */ }
  const loaded = [];
  for (const name of files) {
    try {
      const file = JSON.parse(fs.readFileSync(path.join(DIRECTORY, name), 'utf8'));
      if (file.type !== 'GoonCitizenKnowledge' || !Array.isArray(file.records)) continue;
      const bySlug = new Map();
      for (const record of file.records) {
        bySlug.set(record.slug, record);
        for (const slug of record.former || []) bySlug.set(slug, record);
      }
      loaded.push(Object.assign(file, { bySlug, text: new Map(file.records.map((r) => [r, haystackOf(file.collection, r)])) }));
    } catch (_) { /* one bad file does not hide the others */ }
  }
  loaded.sort((a, b) => (a.order || 99) - (b.order || 99));
  _collections = new Map(loaded.map((c) => [c.collection, c]));
  return _collections;
}

/** What the pages need to know about a collection, without its records. */
function describe (c) {
  const categories = {};
  for (const record of c.records) categories[record.category] = (categories[record.category] || 0) + 1;
  return {
    collection: c.collection,
    label: c.label,
    singular: c.singular,
    count: c.records.length,
    categories: Object.keys(categories).sort().map((name) => ({ name, count: categories[name] })),
    stats: c.stats,
    gameVersion: c.gameVersion,
    source: c.source,
    generatedAt: c.generatedAt
  };
}

function collections () {
  return Array.from(load().values(), describe);
}

/**
 * Rows for a table: names, and only the stats its columns show.
 * @param {string} collection
 * @param {Object} [opts]
 * @param {string} [opts.category]
 * @returns {Object|null}
 */
function list (collection, opts = {}) {
  const c = load().get(collection);
  if (!c) return null;
  const columns = (c.categoryColumns && c.categoryColumns[opts.category]) || c.columns;
  return Object.assign(describe(c), {
    columns,
    records: c.records.filter((r) => !opts.category || r.category === opts.category).map((r) => ({
      slug: r.slug,
      name: r.name,
      category: r.category,
      manufacturer: r.manufacturer,
      edition: r.edition === true,
      stats: Object.fromEntries(columns.filter((key) => key in r.stats).map((key) => [key, r.stats[key]]))
    }))
  });
}

/**
 * One record in full. Ships also answer to their former names and short aliases.
 * @param {string} collection
 * @param {string} slug
 * @returns {Object|null}
 */
function get (collection, slug) {
  const c = load().get(collection);
  if (!c) return null;
  const key = String(slug || '').trim().toLowerCase();
  let record = c.bySlug.get(key);
  if (!record && collection === 'ships') {
    const ship = shipCatalog.resolveShip(key);
    record = ship && c.bySlug.get(ship.slug);
  }
  if (!record) return null;
  const fittedTo = collection !== 'components' ? [] : Array.from(load().values()).flatMap((other) =>
    other.records.flatMap((r) => (r.fitted || []).filter((f) => f.slug === record.slug)
      .map((f) => ({ collection: other.collection, slug: r.slug, name: r.name, count: f.count, edition: r.edition === true }))));
  return Object.assign(describe(c), { record, fittedTo });
}

/**
 * The best matches of each collection for the main search bar.
 * @param {string} query
 * @param {Object} [opts]
 * @param {number} [opts.limit] Per collection
 * @returns {object[]}
 */
function search (query, opts = {}) {
  const raw = String(query || '').trim().toLowerCase();
  const terms = raw.split(/[\s,]+/).filter(Boolean);
  if (!terms.length) return [];
  const limit = opts.limit || 8;
  const rank = (r) => {
    const name = r.name.toLowerCase();
    return (name === raw ? 0 : (name.startsWith(raw) ? 1 : (name.includes(raw) ? 2 : 3))) + (r.edition ? 0.5 : 0);
  };
  return Array.from(load().values()).flatMap((c) => c.records
    .filter((r) => terms.every((term) => c.text.get(r).includes(term)))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
    .slice(0, limit)
    .map((r) => ({
      collection: c.collection,
      singular: c.singular,
      slug: r.slug,
      name: r.name,
      detail: [
        typeof r.stats.size === 'number' ? `S${r.stats.size}` : null,
        r.stats.grade ? `Grade ${r.stats.grade}` : null,
        r.stats.role || r.category, r.manufacturer
      ].filter(Boolean).join(' · '),
      haystack: c.text.get(r)
    })));
}

module.exports = { DIRECTORY, collections, list, get, search };
