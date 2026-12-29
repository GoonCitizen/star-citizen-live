'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');

const { Store } = require('../../types/Store');
const intel = require('../../functions/intel');

describe('intel', () => {
  it('parses /showlocation clipboard output and looser pastes', () => {
    const c = intel.parseCoordinates('Coordinates: x:-18962176011.734146 y:-2664968564.009644 z:4469.000000');
    assert.deepStrictEqual([c.x, c.y, c.z], [-18962176011.734146, -2664968564.009644, 4469]);
    const loose = intel.parseCoordinates('x: 1.5, y: -2, z: 3e2');
    assert.deepStrictEqual([loose.x, loose.y, loose.z], [1.5, -2, 300]);
    const bare = intel.parseCoordinates('10 20 30');
    assert.deepStrictEqual([bare.x, bare.y, bare.z], [10, 20, 30]);
    const zoned = intel.parseCoordinates('Zone: Stanton1 Coordinates: x:1 y:2 z:3');
    assert.strictEqual(zoned.zone, 'Stanton1');
    assert.strictEqual(intel.parseCoordinates('hello'), null);
    assert.strictEqual(intel.parseCoordinates('1 2'), null);
    assert.strictEqual(intel.parseCoordinates({ x: 1, y: 2 }), null);
  });

  it('formats distances the way the HUD scales them', () => {
    assert.strictEqual(intel.formatDistance(512), '512 m');
    assert.strictEqual(intel.formatDistance(4200), '4.20 km');
    assert.strictEqual(intel.formatDistance(2.5e6), '2.50 Mm');
    assert.strictEqual(intel.formatDistance(1.2e10), '12.00 Gm');
    assert.strictEqual(intel.distanceMeters({ x: 0, y: 0, z: 0 }, { x: 3, y: 4, z: 0 }), 5);
    assert.match(intel.formatCoordinates({ x: 1, y: 2, z: 3 }), /^Coordinates: x:1\.000 y:2\.000 z:3\.000$/);
  });

  it('reads RSI handles, org SIDs, and typed subjects', () => {
    const subjects = intel.sanitizeSubjects('@Bad_Guy, [evil], ship:Hammerhead, Plain-Handle, @Bad_Guy');
    assert.deepStrictEqual(subjects.map((s) => s.kind + ':' + s.id),
      ['rsi:Bad_Guy', 'org:EVIL', 'ship:Hammerhead', 'rsi:Plain-Handle']);
  });

  it('creates a bookmark on a catalog place with coordinates and tags', () => {
    const store = new Store();
    const b = intel.createRecord(store, {
      kind: 'bookmark',
      location: 'cru-l1',
      coords: 'Coordinates: x:1 y:2 z:3',
      category: 'cave',
      tags: 'Loot, #night, loot'
    });
    assert.strictEqual(b['@type'], 'IntelRecord');
    assert.strictEqual(b.visibility, 'private');
    assert.ok(b.location && b.location.slug);
    assert.strictEqual(b.title, b.location.name);
    assert.deepStrictEqual(b.tags, ['loot', 'night']);
    assert.strictEqual(b.category, 'cave');
    assert.throws(() => intel.createRecord(store, { kind: 'bookmark', title: 'nowhere' }), /location or coordinates/);
    assert.throws(() => intel.createRecord(store, { kind: 'spy' }), /kind/);
    assert.throws(() => intel.createRecord(store, {
      kind: 'bookmark', title: 'x', coords: 'nope'
    }), /coordinates not recognized/);
  });

  it('expires contact reports and rolls them up on the threat board', () => {
    const store = new Store();
    const hot = intel.createRecord(store, {
      kind: 'report',
      location: 'cru-l1',
      threat: 'high',
      count: 3,
      ships: 'Hammerhead',
      subjects: '[EVIL]',
      body: 'Camping the station'
    });
    assert.ok(new Date(hot.expiresAt) > new Date());
    const old = intel.createRecord(store, {
      kind: 'report',
      title: 'Old',
      location: 'cru-l1',
      threat: 'critical',
      observedAt: new Date(Date.now() - 5 * 3600 * 1000).toISOString()
    });
    assert.strictEqual(intel.isActive(old), false);
    const board = intel.threatBoard(store);
    assert.deepStrictEqual(board.reports.map((r) => r.id), [hot.id]);
    assert.strictEqual(board.locations[0].threat, 'high');
    assert.strictEqual(board.locations[0].contacts, 3);
    assert.strictEqual(intel.listRecords(store, { subject: 'org:evil' }).length, 1);
    assert.strictEqual(intel.listRecords(store, { minThreat: 'critical' }).length, 1);
    assert.strictEqual(intel.listRecords(store, { q: 'camping hammerhead' }).length, 1);
    const sum = intel.summarizeLocation(store, hot.location.slug);
    assert.strictEqual(sum.reports.length, 1);
    assert.strictEqual(sum.threat, 'high');
    assert.strictEqual(intel.pruneExpired(store, { olderThanMs: 0 }), 1);
    assert.strictEqual(intel.getRecord(store, old.id), null);
  });

  it('updates with revisions and finds nearest bookmarks', () => {
    const store = new Store();
    const a = intel.createRecord(store, { kind: 'bookmark', title: 'A', coords: { x: 0, y: 0, z: 0 } });
    intel.createRecord(store, { kind: 'bookmark', title: 'Far', coords: { x: 1e7, y: 0, z: 0 } });
    intel.createRecord(store, { kind: 'bookmark', title: 'Near', coords: { x: 500, y: 0, z: 0 } });
    const near = intel.nearest(store, a, { excludeId: a.id });
    assert.deepStrictEqual(near.map((r) => r.title), ['Near', 'Far']);
    assert.strictEqual(near[0].distance, '500 m');
    const up = intel.updateRecord(store, a.id, { title: 'A2', pinned: true });
    assert.strictEqual(up.revision, 2);
    assert.strictEqual(intel.updateRecord(store, a.id, { pinned: true }).revision, 2);
    assert.strictEqual(intel.listRecords(store, { kind: 'bookmark' })[0].id, a.id);
    intel.updateRecord(store, a.id, { archived: true });
    assert.ok(!intel.listRecords(store).some((r) => r.id === a.id));
    assert.ok(intel.listRecords(store, { includeArchived: true }).some((r) => r.id === a.id));
  });

  it('shares, ingests a higher revision, refuses other authors, and retracts', () => {
    const mine = new Store();
    const theirs = new Store();
    const rec = intel.createRecord(mine, { kind: 'note', title: 'Hint', body: 'Use the back door', author: 'alice' });
    intel.markShared(mine, rec.id, { groupId: 'g1' });
    const payload = intel.buildSharePayload(intel.getRecord(mine, rec.id));
    assert.strictEqual(payload.type, intel.SHARE_TYPE);
    const got = intel.ingestShare(theirs, payload, 'alice');
    assert.strictEqual(got.record.inbound, true);
    assert.strictEqual(got.record.shareGroupId, 'g1');

    const edited = intel.updateRecord(mine, rec.id, { body: 'Use the side door' });
    const up = intel.ingestShare(theirs, intel.buildSharePayload(edited), 'alice');
    assert.strictEqual(up.record.body, 'Use the side door');

    const spoof = intel.ingestShare(theirs, Object.assign({}, intel.buildSharePayload(edited), {
      author: 'mallory', revision: 99, body: 'lies'
    }), 'mallory');
    assert.strictEqual(spoof.record.body, 'Use the side door');

    const gone = intel.ingestShare(theirs, intel.buildSharePayload(edited, { retracted: true }), 'alice');
    assert.strictEqual(gone.retracted, true);
    assert.strictEqual(intel.getRecord(theirs, rec.id), null);
  });

  it('enforces privacy for hosted viewers', () => {
    const store = new Store();
    const a = intel.createRecord(store, { kind: 'note', title: 'Private', author: 'alice' });
    const b = intel.createRecord(store, { kind: 'note', title: 'Group', author: 'alice' });
    intel.markShared(store, b.id, { groupId: 'g1' });
    const bob = intel.listRecords(store, { enforcePrivacy: true, viewer: 'bob', groupIds: ['g1'] });
    assert.deepStrictEqual(bob.map((r) => r.id), [b.id]);
    assert.strictEqual(intel.listRecords(store, { enforcePrivacy: true }).length, 0);
    assert.strictEqual(intel.recordVisibleTo(intel.getRecord(store, a.id), 'alice'), true);
  });

  it('exports and imports bundles as fresh private records', () => {
    const src = new Store();
    intel.createRecord(src, { kind: 'bookmark', title: 'Cave', coords: '1 2 3', author: 'alice' });
    const bundle = intel.exportBundle(src);
    assert.strictEqual(bundle['@type'], intel.BUNDLE_TYPE);
    const dst = new Store();
    const out = intel.importBundle(dst, JSON.parse(JSON.stringify(bundle)).records.concat([{ kind: 'bogus' }]),
      { author: 'bob' });
    assert.strictEqual(out.imported, 1);
    assert.strictEqual(out.skipped, 1);
    assert.strictEqual(out.records[0].author, 'bob');
    assert.notStrictEqual(out.records[0].id, bundle.records[0].id);
    assert.throws(() => intel.importBundle(dst, { nope: true }), /records required/);
  });
});
