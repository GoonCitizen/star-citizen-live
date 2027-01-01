'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const LiveRelay = require('../../services/LiveRelay');
const intel = require('../../functions/intel');
const { createIdentity } = require('../../functions/identity');

const BASE = '/services/star-citizen';

function request (port, method, reqPath, payload) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      method,
      path: reqPath,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' }
    }, (res) => {
      let buf = '';
      res.on('data', (c) => { buf += c; });
      res.on('end', () => {
        let body = null;
        if (buf) {
          try { body = JSON.parse(buf); } catch (_) { body = buf; }
        }
        resolve({ status: res.statusCode, body });
      });
    });
    req.on('error', reject);
    if (payload) req.write(JSON.stringify(payload));
    req.end();
  });
}

async function withRelay (fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-intel-'));
  const svc = new LiveRelay({
    port: 0,
    listen: true,
    mode: 'relay',
    settingsDir: dir,
    fabric: { enable: false, listen: false, port: 0, peers: [] },
    missions: { enable: false },
    discord: { enable: false }
  });
  await svc.start();
  try {
    await fn(svc, svc.server.address().port);
  } finally {
    await svc.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('intel routes', () => {
  it('creates, lists, parses, boards, edits, exports, imports, and deletes', async () => {
    const bob = createIdentity();
    await withRelay(async (svc, port) => {
      svc.setIdentity(bob);
      const meta = await request(port, 'GET', `${BASE}/intel/meta`);
      assert.strictEqual(meta.status, 200);
      assert.ok(meta.body.data.kinds.includes('bookmark'));

      const bm = await request(port, 'POST', `${BASE}/intel`, {
        kind: 'bookmark',
        location: 'cru-l1',
        coords: 'Coordinates: x:100 y:0 z:0',
        tags: 'loot'
      });
      assert.strictEqual(bm.status, 200, JSON.stringify(bm.body));
      assert.strictEqual(bm.body.data.author, bob.pubkey);
      const slug = bm.body.data.location.slug;

      const bad = await request(port, 'POST', `${BASE}/intel`, { kind: 'bookmark', title: 'x' });
      assert.strictEqual(bad.status, 400);

      const rep = await request(port, 'POST', `${BASE}/intel`, {
        kind: 'report', location: slug, threat: 'high', count: 2, subjects: '@Pirate'
      });
      assert.strictEqual(rep.status, 200, JSON.stringify(rep.body));

      const parsed = await request(port, 'POST', `${BASE}/intel/coordinates`, { text: 'x:0 y:0 z:0' });
      assert.strictEqual(parsed.status, 200);
      assert.strictEqual(parsed.body.data.nearby[0].id, bm.body.data.id);
      assert.strictEqual(parsed.body.data.nearby[0].distance, '100 m');
      const unparsed = await request(port, 'POST', `${BASE}/intel/coordinates`, { text: 'nope' });
      assert.strictEqual(unparsed.status, 400);

      const list = await request(port, 'GET', `${BASE}/intel?kind=report&subject=%40Pirate`);
      assert.deepStrictEqual(list.body.data.map((r) => r.id), [rep.body.data.id]);

      const board = await request(port, 'GET', `${BASE}/intel/board`);
      assert.strictEqual(board.body.data.locations[0].threat, 'high');

      const loc = await request(port, 'GET', `${BASE}/locations/${encodeURIComponent(slug)}`);
      assert.strictEqual(loc.status, 200);
      assert.strictEqual(loc.body.data.intel.bookmarks.length, 1);
      assert.strictEqual(loc.body.data.intel.threat, 'high');

      const edited = await request(port, 'PUT', `${BASE}/intel/${bm.body.data.id}`, { title: 'Loot cave' });
      assert.strictEqual(edited.body.data.revision, 2);

      const search = await request(port, 'GET', `${BASE}/search?q=loot%20cave`);
      if (search.status === 200) {
        const hits = (search.body && search.body.data && search.body.data.hits) || [];
        assert.ok(hits.some((h) => h.kind === 'intel'), JSON.stringify(search.body).slice(0, 300));
      }

      const exp = await request(port, 'GET', `${BASE}/intel/export?mine=1`);
      assert.strictEqual(exp.body.records.length, 2);
      const imp = await request(port, 'POST', `${BASE}/intel/import`, exp.body);
      assert.strictEqual(imp.body.data.imported, 2);

      const del = await request(port, 'DELETE', `${BASE}/intel/${bm.body.data.id}`);
      assert.strictEqual(del.status, 200);
      const gone = await request(port, 'GET', `${BASE}/intel/${bm.body.data.id}`);
      assert.strictEqual(gone.status, 404);
    });
  });

  it('shares with a group and ingests members’ shares, refusing outsiders and spoofed authors', async () => {
    const alice = createIdentity();
    const bob = createIdentity();
    const eve = createIdentity();
    await withRelay(async (svc, port) => {
      svc.setIdentity(bob);
      const group = await svc.groupManager.createGroup({
        name: 'Recon', members: [alice.pubkey], visibility: 'private'
      }, bob.pubkey);

      const note = await request(port, 'POST', `${BASE}/intel`, { kind: 'note', title: 'Hint', body: 'Back door' });
      const shared = await request(port, 'POST', `${BASE}/intel/${note.body.data.id}/share`, { groupId: group.id });
      assert.strictEqual(shared.status, 200, JSON.stringify(shared.body));
      assert.strictEqual(shared.body.data.record.visibility, 'group');
      const noGroup = await request(port, 'POST', `${BASE}/intel/${note.body.data.id}/share`, { groupId: 'nope' });
      assert.strictEqual(noGroup.status, 404);

      const theirs = {
        type: intel.SHARE_TYPE,
        intelId: 'intel-' + 'ab'.repeat(8),
        kind: 'report',
        revision: 1,
        groupId: group.id,
        author: alice.pubkey,
        title: 'Blockade',
        threat: 'critical',
        observedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 3600e3).toISOString()
      };
      // Signed by someone else than the author: dropped.
      assert.strictEqual(svc._ingestIntelShare(theirs, eve.pubkey, { contract: group.contractId }), null);
      const ok = svc._ingestIntelShare(theirs, alice.pubkey, { contract: group.contractId });
      assert.ok(ok && ok.record && ok.record.inbound);

      const board = await request(port, 'GET', `${BASE}/intel/board`);
      assert.ok(board.body.data.reports.some((r) => r.title === 'Blockade'));

      // A received record cannot be edited here, but can be pinned and removed.
      const edit = await request(port, 'PUT', `${BASE}/intel/${theirs.intelId}`, { title: 'Mine now' });
      assert.strictEqual(edit.status, 403);
      const pin = await request(port, 'PUT', `${BASE}/intel/${theirs.intelId}`, { pinned: true });
      assert.strictEqual(pin.status, 200);
      assert.strictEqual(pin.body.data.pinned, true);

      const notes = svc.registerStore.all('inbox') || [];
      assert.ok(notes.some((row) => row.kind === 'IntelShare'));

      const retract = svc._ingestIntelShare(Object.assign({}, theirs, { revision: 2, retracted: true }),
        alice.pubkey, { contract: group.contractId });
      assert.strictEqual(retract.retracted, true);
      const gone = await request(port, 'GET', `${BASE}/intel/${theirs.intelId}`);
      assert.strictEqual(gone.status, 404);
    });
  });
});
