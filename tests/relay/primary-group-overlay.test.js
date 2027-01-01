'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const LiveRelay = require('../../services/LiveRelay');
const settingsStore = require('../../functions/settingsStore');
const { Store } = require('../../types/Store');
const { createIdentity, pubkeyXOnly } = require('../../functions/identity');

function request (port, method, reqPath, payload) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      method,
      path: reqPath,
      headers: { 'Content-Type': 'application/json' }
    }, (res) => {
      let buf = '';
      res.on('data', (c) => { buf += c; });
      res.on('end', () => {
        let body = null;
        try { body = buf ? JSON.parse(buf) : null; } catch (_) { body = buf; }
        resolve({ status: res.statusCode, body, headers: res.headers });
      });
    });
    req.on('error', reject);
    if (payload) req.write(JSON.stringify(payload));
    req.end();
  });
}

function tmpDir () {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sc-primary-'));
}

test('settingsStore sanitizes primaryGroupId and groupOverlay', async () => {
  const dir = tmpDir();
  const store = new Store({ path: path.join(dir, 'register') });
  await store.start();
  settingsStore.putSetting(store, 'primaryGroupId', 'abcdef0123456789');
  settingsStore.putSetting(store, 'groupOverlay', true);
  const loaded = settingsStore.loadSettings(store);
  assert.strictEqual(loaded.primaryGroupId, 'abcdef0123456789');
  assert.strictEqual(loaded.groupOverlay, true);
  assert.strictEqual(settingsStore.sanitizePrimaryGroupId('bad'), null);
  assert.strictEqual(settingsStore.sanitizePrimaryGroupId(''), null);
  settingsStore.putSetting(store, 'primaryGroupId', null);
  assert.strictEqual(settingsStore.loadSettings(store).primaryGroupId, undefined);
});

test('GET overlay/primary-group returns members + ships for primary group', async () => {
  const alice = createIdentity();
  const bob = createIdentity();
  const dir = tmpDir();
  const svc = new LiveRelay({
    port: 0,
    settingsDir: dir,
    missions: { enable: true, officers: [alice.pubkey] },
    peers: [],
    fabric: { enable: false }
  });
  await svc.start();
  svc.setIdentity(alice);
  const port = svc.server.address().port;

  try {
    const empty = await request(port, 'GET', '/services/star-citizen/overlay/primary-group');
    assert.strictEqual(empty.status, 200);
    assert.strictEqual(empty.body.data.groupId, null);

    const created = await svc.groupManager.createGroup({
      name: 'Overlay Wing',
      members: [bob.pubkey],
      threshold: 1
    }, alice.pubkey);
    assert.ok(created && created.id);

    await request(port, 'PUT', '/settings/primaryGroupId', { value: created.id });
    await request(port, 'PUT', '/settings/groupOverlay', { value: true });

    // Seed peer presence for bob (x-only key as wire authors often are).
    const xBob = pubkeyXOnly(bob.pubkey);
    svc._indexPeerPresence(xBob, {
      online: true,
      nickname: 'BobPilot',
      ship: { name: 'Aurora MR', slug: 'aurora-mr', type: 'Starter' },
      location: { name: 'Area18', slug: 'area18', system: 'Stanton' },
      destination: { name: 'CRU-L1 Ambitious Dream Station', slug: 'cru-l1-ambitious-dream-station' },
      lastEventAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });

    const overlay = await request(port, 'GET', '/services/star-citizen/overlay/primary-group');
    assert.strictEqual(overlay.status, 200);
    assert.strictEqual(overlay.body.data.groupId, created.id);
    assert.strictEqual(overlay.body.data.name, 'Overlay Wing');
    assert.strictEqual(overlay.body.data.overlayEnabled, true);
    assert.ok(Array.isArray(overlay.body.data.members));
    assert.ok(overlay.body.data.members.length >= 2);
    const bobRow = overlay.body.data.members.find((m) => m.pubkey === bob.pubkey || m.nickname === 'BobPilot');
    assert.ok(bobRow, 'bob should appear in overlay roster');
    assert.strictEqual(bobRow.online, true);
    assert.strictEqual(bobRow.ship.name, 'Aurora MR');
    assert.ok(bobRow.ship.type || bobRow.shipType, 'ship type should be present');
    assert.ok(bobRow.location && /Area18/i.test(bobRow.location.name), 'member location');
    assert.equal(overlay.body.data.owner, true);
    assert.ok(overlay.body.data.voice);
    assert.equal(overlay.body.data.voice.joined, false);
    assert.ok(overlay.body.data.composition);
    assert.ok(overlay.body.data.composition.ships.some((r) => r.n === 'Aurora MR'));
    assert.ok(overlay.body.data.map && Array.isArray(overlay.body.data.map.bodies));
    const bobDot = (overlay.body.data.map.members || []).find((m) => m.label === 'BobPilot');
    assert.ok(bobDot, 'bob should be plotted on the overlay map');
    assert.equal(bobDot.mark, 'primary');

    const html = await request(port, 'GET', '/overlay');
    assert.strictEqual(html.status, 200);
    assert.match(String(html.headers['content-type'] || ''), /text\/html/);
    assert.match(String(html.body), /shipType|ship\.type|\.type/);
    assert.match(String(html.body), /overlay-off/);
    assert.match(String(html.body), /Composition|composition/);
    assert.match(String(html.body), /id="voice"|Voice · not joined/);
    assert.match(String(html.body), /#3fb950/);
    assert.match(String(html.body), /#58a6ff/);
    assert.match(String(html.body), /#f85149/);
  } finally {
    await svc.stop();
  }
});

test('overlay primary-group is not hard-gated on membership', async () => {
  const alice = createIdentity();
  const bob = createIdentity();
  const outsider = createIdentity();
  const dir = tmpDir();
  const svc = new LiveRelay({
    port: 0,
    settingsDir: dir,
    missions: { enable: true, officers: [alice.pubkey] },
    peers: [],
    fabric: { enable: false }
  });
  await svc.start();
  const port = svc.server.address().port;

  try {
    const created = await svc.groupManager.createGroup({
      name: 'Closed Wing',
      members: [bob.pubkey],
      threshold: 1
    }, alice.pubkey);
    await request(port, 'PUT', '/settings/primaryGroupId', { value: created.id });
    await request(port, 'PUT', '/settings/groupOverlay', { value: true });

    // Local identity is not a member — HUD must still list the roster.
    svc.setIdentity(outsider);
    svc._indexPeerPresence(bob.pubkey, {
      online: true,
      nickname: 'BobPilot',
      ship: { name: 'Cutlass Black', slug: 'cutlass-black' },
      updatedAt: new Date().toISOString()
    });

    const overlay = await request(port, 'GET', '/services/star-citizen/overlay/primary-group');
    assert.strictEqual(overlay.status, 200);
    assert.strictEqual(overlay.body.data.groupId, created.id);
    assert.ok(Array.isArray(overlay.body.data.members));
    assert.ok(overlay.body.data.members.length >= 2, 'roster should not be blanked');
    assert.notStrictEqual(overlay.body.data.error, 'you are not a member of the primary group');
    assert.strictEqual(overlay.body.data.memberOfPrimary, false);
    assert.match(String(overlay.body.data.warning || ''), /not listed/i);
    const bobRow = overlay.body.data.members.find((m) => m.nickname === 'BobPilot' || m.pubkey === bob.pubkey);
    assert.ok(bobRow);
    assert.strictEqual(bobRow.online, true);
    assert.ok(bobRow.ship && bobRow.ship.name);
  } finally {
    await svc.stop();
  }
});

test('overlay map colors primary, member groups, and hostiles', async () => {
  const alice = createIdentity();
  const bob = createIdentity();
  const carol = createIdentity();
  const dave = createIdentity();
  const eve = createIdentity();
  const frank = createIdentity();
  const grace = createIdentity();
  const dir = tmpDir();
  const svc = new LiveRelay({
    port: 0,
    settingsDir: dir,
    missions: { enable: true, officers: [alice.pubkey] },
    peers: [],
    fabric: { enable: false }
  });
  await svc.start();
  svc.setIdentity(alice);
  const port = svc.server.address().port;

  try {
    const primary = await svc.groupManager.createGroup({
      name: 'Primary Wing',
      members: [bob.pubkey],
      threshold: 1
    }, alice.pubkey);
    await svc.groupManager.createGroup({
      name: 'Squadron',
      members: [carol.pubkey],
      threshold: 1,
      parentId: primary.id
    }, alice.pubkey);
    await svc.groupManager.createGroup({
      name: 'Other Org',
      members: [dave.pubkey],
      threshold: 1
    }, alice.pubkey);
    await request(port, 'PUT', '/settings/primaryGroupId', { value: primary.id });

    svc._indexPeerPresence(bob.pubkey, {
      online: true,
      nickname: 'BobPilot',
      reputation: -90,
      location: { name: 'Area18', slug: 'area18', system: 'Stanton' },
      updatedAt: new Date().toISOString()
    });
    svc._indexPeerPresence(carol.pubkey, {
      online: true,
      nickname: 'CarolPilot',
      location: { name: 'Daymar', slug: 'daymar', system: 'Stanton' },
      updatedAt: new Date().toISOString()
    });
    svc._indexPeerPresence(dave.pubkey, {
      online: true,
      nickname: 'DavePilot',
      location: { name: 'Area18', slug: 'area18', system: 'Stanton' },
      updatedAt: new Date().toISOString()
    });
    svc._indexPeerPresence(eve.pubkey, {
      online: true,
      nickname: 'EveRaider',
      reputation: -80,
      location: { name: 'Daymar', slug: 'daymar', system: 'Stanton' },
      updatedAt: new Date().toISOString()
    });
    svc._indexPeerPresence(frank.pubkey, {
      online: true,
      nickname: 'FrankWary',
      reputation: -12,
      location: { name: 'Area18', slug: 'area18', system: 'Stanton' },
      updatedAt: new Date().toISOString()
    });
    svc._indexPeerPresence(grace.pubkey, {
      online: true,
      nickname: 'GraceNeutral',
      reputation: 40,
      location: { name: 'Daymar', slug: 'daymar', system: 'Stanton' },
      updatedAt: new Date().toISOString()
    });

    const overlay = await request(port, 'GET', '/services/star-citizen/overlay/primary-group');
    assert.strictEqual(overlay.status, 200);
    const dots = overlay.body.data.map.members || [];
    const mark = (name) => {
      const row = dots.find((m) => m.label === name);
      return row ? row.mark : null;
    };
    assert.equal(mark('BobPilot'), 'primary');
    assert.equal(mark('CarolPilot'), 'member');
    assert.equal(mark('DavePilot'), 'member');
    assert.equal(mark('EveRaider'), 'hostile');
    assert.equal(mark('FrankWary'), 'wary');
    assert.equal(mark('GraceNeutral'), null);
    assert.ok(overlay.body.data.members.some((m) => m.nickname === 'BobPilot'));
    assert.equal(overlay.body.data.members.some((m) => m.nickname === 'CarolPilot'), false);
  } finally {
    await svc.stop();
  }
});
