'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { Store, collectionPath, collectionPartPath } = require('../../types/Store');

describe('GoonCitizen Store ↔ Fabric Store', () => {
  it('memory mode has no fabric instance and still supports sync put/get', () => {
    const store = new Store({ path: null });
    assert.equal(store.fabric, null);
    store.put('groups', 'g1', { id: 'g1', name: 'Wing' });
    assert.deepEqual(store.get('groups', 'g1'), { id: 'g1', name: 'Wing' });
    assert.equal(store.count('groups'), 1);
  });

  it('composes Fabric Store and persists /collections/* across reopen', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-store-'));
    const registerDir = path.join(dir, 'register');
    const store = new Store({ path: registerDir });
    await store.start();
    assert.ok(store.fabric, 'exposes underlying Fabric Store');
    assert.equal(collectionPath('missions'), '/collections/missions');

    store.put('missions', 'm1', { id: 'm1', title: 'Salvage' });
    store.put('groupsidechains', 'ab'.repeat(32), {
      id: 'ab'.repeat(32),
      clock: 1,
      content: { hello: true },
      journal: { entries: [] }
    });
    await store.flush();
    await store.stop();

    const reopened = new Store({ path: registerDir });
    await reopened.start();
    assert.ok(reopened.fabric);
    assert.equal(reopened.get('missions', 'm1').title, 'Salvage');
    assert.equal(reopened.get('groupsidechains', 'ab'.repeat(32)).clock, 1);

    const fromFabric = await reopened.fabric.get('/collections/missions');
    assert.ok(fromFabric && fromFabric.m1);
    assert.equal(fromFabric.m1.title, 'Salvage');

    await reopened.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('migrates legacy bare Level collection keys onto /collections/<name>', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-store-leg-'));
    const registerDir = path.join(dir, 'register');
    const FabricStore = require('@fabric/core/types/store');
    const fabric = new FabricStore({
      name: '@gooncitizen/register',
      path: registerDir,
      persistent: true,
      verbosity: 0
    });
    await fabric.start();
    await fabric.db.put('missions', JSON.stringify({ legacy: { id: 'legacy', title: 'Old' } }));
    await fabric.stop();

    const store = new Store({ path: registerDir });
    await store.start();
    assert.equal(store.get('missions', 'legacy').title, 'Old');
    const pathMap = await store.fabric.get('/collections/missions');
    assert.equal(pathMap.legacy.title, 'Old');
    await store.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('persists collections as JSON when json: true', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-store-json-'));
    const registerDir = path.join(dir, 'register');
    const store = new Store({ path: registerDir, json: true });
    await store.start();
    assert.equal(store.fabric, null);
    store.put('groups', 'g1', { id: 'g1', name: 'Wing' });
    await store.flush();
    await store.stop();

    const reopened = new Store({ path: registerDir, json: true });
    await reopened.start();
    assert.equal(reopened.get('groups', 'g1').name, 'Wing');
    await reopened.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('Store write cost', () => {
  async function withStore (fn) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-store-w-'));
    const registerDir = path.join(dir, 'register');
    const store = new Store({ path: registerDir });
    await store.start();
    try {
      await fn(store, registerDir);
    } finally {
      await store.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  async function reopened (registerDir, fn) {
    const store = new Store({ path: registerDir });
    await store.start();
    try { await fn(store); } finally { await store.stop(); }
  }

  it('coalesces a burst of puts and keeps the last value', async () => {
    await withStore(async (store, registerDir) => {
      let writes = 0;
      const write = store._writeCollection.bind(store);
      store._writeCollection = (name) => { writes += 1; return write(name); };
      for (let i = 0; i < 200; i++) store.put('chatmessages', 'm' + i, { id: 'm' + i, body: 'x' });
      store.put('chatmessages', 'm0', { id: 'm0', body: 'last' });
      await store.stop();
      assert.ok(writes <= 3, 'writes: ' + writes);
      await reopened(registerDir, async (again) => {
        assert.equal(again.count('chatmessages'), 200);
        assert.equal(again.get('chatmessages', 'm0').body, 'last');
      });
    });
  });

  it('keeps no past values in the core Store', async () => {
    await withStore(async (store) => {
      const size = () => JSON.stringify(store.fabric._state || {}).length;
      const before = size();
      for (let i = 0; i < 20; i++) {
        store.put('chatmessages', 'm' + i, { id: 'm' + i, body: 'x'.repeat(2000) });
        await store.flush();
      }
      assert.ok(size() - before < 2000, 'grew ' + (size() - before));
    });
  });

  it('persists a collection over the 2 MiB value cap, and drops parts when it shrinks', async () => {
    await withStore(async (store, registerDir) => {
      const body = 'x'.repeat(1000);
      for (let i = 0; i < 5000; i++) store.put('chatmessages', 'm' + i, { id: 'm' + i, body });
      await store.stop();
      await reopened(registerDir, async (again) => {
        assert.equal(again.count('chatmessages'), 5000);
        for (let i = 10; i < 5000; i++) again.del('chatmessages', 'm' + i);
      });
      await reopened(registerDir, async (again) => {
        assert.equal(again.count('chatmessages'), 10);
        assert.equal(await again._readRecords(collectionPartPath('chatmessages', 0)), null);
      });
    });
  });

  it('loads every collection the services write', async () => {
    const names = ['intel', 'delegations', 'delegationshares', 'delegationmailbox', 'groupmemberships'];
    await withStore(async (store, registerDir) => {
      for (const name of names) store.put(name, 'a', { id: 'a' });
      await store.stop();
      await reopened(registerDir, async (again) => {
        for (const name of names) assert.ok(again.get(name, 'a'), name);
      });
    });
  });
});

describe('ChatManager channel index', () => {
  it('follows new, edited and removed messages', () => {
    const ChatManager = require('../../services/ChatManager');
    const store = new Store({ path: null });
    const chat = new ChatManager({ store });
    const put = (id, channel, ts, body = id) => store.put('chatmessages', id, { id, channel, ts, body });
    put('b', 'global', '2026-01-02');
    put('a', 'global', '2026-01-01');
    put('c', 'discord:1', '2026-01-03');
    assert.deepEqual(chat.list('global').map((m) => m.id), ['a', 'b']);
    assert.deepEqual(chat.list('global', { since: '2026-01-01' }).map((m) => m.id), ['b']);
    assert.equal(chat._byChannel(), chat._byChannel(), 'kept while nothing changes');
    put('a', 'global', '2026-01-01', 'edited');
    assert.equal(chat.list('global')[0].body, 'edited');
    store.del('chatmessages', 'b');
    assert.deepEqual(chat.list('global').map((m) => m.id), ['a']);
  });
});
