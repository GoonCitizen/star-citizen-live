'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');

require('../helpers/installReactStub');
const { textOf, findType, findByClass } = require('../helpers/reactTree');
const { entryFromIntel } = require('../../functions/registerInbox');
const { notificationTarget } = require('../../functions/groupJoinFlow');
const MapPage = require('../../components/MapPage');
const StarMap = require('../../components/StarMap');
const Intel = require('../../components/Intel');
const LocationPage = require('../../components/LocationPage');

const now = Date.now();
const report = {
  id: 'intel-aaaaaaaaaaaaaaaa',
  kind: 'report',
  title: 'Hammerhead camping',
  body: 'Two on the pads',
  category: 'camping',
  threat: 'high',
  tags: ['station'],
  location: { slug: 'cru-l1', name: 'CRU-L1' },
  coords: null,
  subjects: [{ kind: 'org', id: 'EVIL', label: 'EVIL' }],
  ships: ['Hammerhead'],
  count: 2,
  observedAt: new Date(now - 10 * 60e3).toISOString(),
  expiresAt: new Date(now + 60 * 60e3).toISOString(),
  visibility: 'group',
  inbound: true,
  authorHandle: 'Alice',
  pinned: false,
  archived: false
};
const bookmark = {
  id: 'intel-bbbbbbbbbbbbbbbb',
  kind: 'bookmark',
  title: 'Loot cave',
  body: '',
  category: 'cave',
  threat: 'none',
  tags: ['loot'],
  location: { slug: 'daymar', name: 'Daymar' },
  coords: { x: 1, y: 2, z: 3 },
  subjects: [],
  visibility: 'private',
  inbound: false,
  updatedAt: new Date(now).toISOString(),
  pinned: true,
  archived: false
};

describe('Intel view', () => {
  it('renders the threat board with hot spots and current reports', () => {
    const page = new Intel({});
    page.state.records = [report, bookmark];
    page.state.board = {
      reports: [report],
      locations: [{ location: report.location, reports: 1, contacts: 2, threat: 'high', lastSeen: report.observedAt }]
    };
    const text = textOf(page.render());
    assert.match(text, /Threat board/);
    assert.match(text, /Hot spots/);
    assert.match(text, /CRU-L1/);
    assert.match(text, /HIGH/);
    assert.match(text, /\[EVIL\]/);
    assert.match(text, /From group/);
    assert.match(text, /by Alice/);
  });

  it('lists bookmarks with copyable /showlocation coordinates', () => {
    const page = new Intel({});
    page.state.records = [report, bookmark];
    page.state.view = 'bookmark';
    const text = textOf(page.render());
    assert.match(text, /Loot cave/);
    assert.match(text, /Coordinates: x:1\.000 y:2\.000 z:3\.000/);
    assert.match(text, /Private/);
    assert.doesNotMatch(text, /Hammerhead camping/);
    page.state.query = 'nothing-matches';
    assert.match(textOf(page.render()), /\/showlocation/);
  });

  it('opens a report form with ships, count, and expiry', () => {
    const page = new Intel({});
    page.state.draft = Intel.emptyDraft('report');
    const text = textOf(page.render());
    assert.match(text, /New contact report/);
    assert.match(text, /Ships seen/);
    assert.match(text, /Stays current for/);
    const draft = Intel.draftFromRecord(report);
    assert.strictEqual(draft.subjects, '[EVIL]');
    assert.strictEqual(page.payloadFromDraft(draft).location, 'cru-l1');
  });
});

describe('LocationPage intel panel', () => {
  it('shows the place\'s own intel and the top threat', () => {
    const page = new LocationPage({ slug: 'cru-l1' });
    page.state.loading = false;
    page.state.detail = {
      location: { slug: 'cru-l1', name: 'CRU-L1', system: 'Stanton' },
      reports: { recent: [] },
      online: [],
      intel: { reports: [report], bookmarks: [], notes: [], threat: 'high', total: 1 }
    };
    const text = textOf(page.render());
    assert.match(text, /threat HIGH/);
    assert.match(text, /All intel/);
    const [panel] = findType(page.render(), Intel);
    assert.deepStrictEqual(panel.props.scope.location, { slug: 'cru-l1', name: 'CRU-L1', system: 'Stanton' });
    panel.props.onRecords([Object.assign({}, report, { threat: 'low' }), bookmark]);
    assert.match(textOf(page.render()), /threat LOW/);
    panel.props.onRecords([bookmark]);
    assert.doesNotMatch(textOf(page.render()), /threat/);
  });
});

describe('Intel about one place, player, or group', () => {
  it('lists every kind and starts new records filled in', () => {
    const place = new Intel({ scope: { location: report.location } });
    place.state.records = [report, bookmark];
    place.state.loaded = true;
    const text = textOf(place.render());
    assert.match(text, /Hammerhead camping/);
    assert.match(text, /Loot cave/);
    assert.match(text, /\+ Bookmark/);
    assert.doesNotMatch(text, /Threat board/);
    place.startNew('report');
    assert.deepStrictEqual(place.state.draft.location, report.location);

    const player = new Intel({ scope: { subject: '@Alice' } });
    assert.doesNotMatch(textOf(player.render()), /\+ Bookmark/);
    player.startNew('note');
    assert.strictEqual(player.payloadFromDraft(player.state.draft).subjects, '@Alice');
  });

  it('keeps long lists short until asked, and asks visitors to sign in', () => {
    const list = new Intel({ scope: { subject: '@Alice' } });
    list.state.records = [1, 2, 3, 4, 5, 6].map((n) => Object.assign({}, report, { id: 'intel-' + n, title: 'Sighting ' + n }));
    assert.doesNotMatch(textOf(list.render()), /Sighting 5/);
    assert.match(textOf(list.render()), /Show all 6/);
    list.state.showAll = true;
    assert.match(textOf(list.render()), /Sighting 6/);
    list.state.signedOut = true;
    assert.match(textOf(list.render()), /Sign in/);
  });

  it('adds once and says so when sharing with the group fails', async () => {
    const page = new Intel({ scope: { group: { id: 'g1', name: 'Wing' } } });
    const calls = [];
    page.api = async (path) => {
      calls.push(path);
      if (path.endsWith('/share')) throw new Error('Unlock your identity to share intel');
      return { data: { id: 'intel-new' } };
    };
    page.startNew('note');
    assert.match(textOf(page.render()), /Add and share/);
    await page.saveDraft();
    assert.deepStrictEqual(calls, ['/intel', '/intel/intel-new/share']);
    assert.strictEqual(page.state.draft, null);
    assert.match(page.state.error, /not shared.*Unlock/);
  });
});

describe('Intel without its own menu item', () => {
  it('is offered on Map to the operator only, and marked on the star map', () => {
    const threats = [{ location: report.location, reports: 2, contacts: 2, threat: 'high' }];
    const map = new MapPage({ intel: true });
    map.state.threats = threats;
    assert.match(textOf(map.render()), /Intel \(1\).*Current threats.*CRU-L1.*high · 2 reports/s);
    map.state.view = 'intel';
    assert.strictEqual(findType(map.render(), Intel).length, 1);

    const visitor = new MapPage({});
    visitor.state.view = 'intel';
    assert.strictEqual(findType(visitor.render(), Intel).length, 0);
    assert.doesNotMatch(textOf(visitor.render()), /Intel|threats/);

    const star = new StarMap({ system: 'STANTON', threats });
    star.state.layout = { system: {}, bodies: [], hotspots: [], locations: [{ slug: 'cru-l1', name: 'CRU-L1', nx: 0.5, ny: 0.5 }] };
    assert.strictEqual(findByClass(star.renderSvg(), 'smap-threat').length, 1);
  });

  it('opens a shared record from its notification', () => {
    const row = entryFromIntel(Object.assign({ shareGroupId: 'g1' }, report), 'inbound', 'peer');
    assert.deepStrictEqual(notificationTarget(row), { hash: 'map?view=intel&id=' + report.id });
  });
});
