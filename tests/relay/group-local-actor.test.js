'use strict';

/**
 * Desktop relay with two local keys: a publishing identity (`.env`
 * FABRIC_XPRV) and a different identity unlocked in the UI. Groups the UI
 * creates belong to the unlocked key, so loopback group routes without a
 * session must act as that key, not 403 the creator.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const LiveRelay = require('../../services/LiveRelay');
const { createIdentity, pubkeysMatch } = require('../../functions/identity');

const BASE = '/services/star-citizen';

function request (port, method, reqPath, payload) {
  return new Promise((resolve, reject) => {
    const headers = { 'Content-Type': 'application/json' };
    const req = http.request({ host: '127.0.0.1', port, method, path: reqPath, headers }, (res) => {
      let buf = '';
      res.on('data', (c) => { buf += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: buf ? JSON.parse(buf) : null }));
    });
    req.on('error', reject);
    if (payload) req.write(JSON.stringify(payload));
    req.end();
  });
}

test('loopback group and chat routes act as the unlocked identity when it differs from the publishing identity', async () => {
  const publishing = createIdentity();
  const unlocked = createIdentity();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gc-local-actor-'));
  const port = 23000 + Math.floor(Math.random() * 2000);
  const service = new LiveRelay({
    port,
    mode: 'relay',
    logfile: path.join(dir, 'missing.log'),
    settingsDir: dir,
    missions: { enable: true, dir: path.join(dir, 'register') },
    fabric: { enable: false, listen: false, peers: [] },
    discord: { enable: false },
    uplink: { enable: false }
  });
  await service.start();
  try {
    service.setIdentity(publishing, { unlockedPubkey: unlocked.pubkey });

    const created = await request(port, 'POST', `${BASE}/groups`, {
      name: 'Local actor test',
      visibility: 'public',
      creator: unlocked.pubkey
    });
    assert.strictEqual(created.status, 200, JSON.stringify(created.body));
    const id = created.body.data.id;
    assert.strictEqual(created.body.data.creator, unlocked.pubkey);

    const proposals = await request(port, 'GET', `${BASE}/groups/${id}/proposals`);
    assert.strictEqual(proposals.status, 200, JSON.stringify(proposals.body));

    const applications = await request(port, 'GET', `${BASE}/groups/${id}/applications`);
    assert.strictEqual(applications.status, 200, JSON.stringify(applications.body));

    const share = await request(port, 'POST', `${BASE}/groups/${id}/share`, { relay: false });
    assert.strictEqual(share.status, 200, JSON.stringify(share.body));
    assert.strictEqual(share.body.type, 'GroupShare');

    // A group owned by the publishing identity still works for it.
    const own = await request(port, 'POST', `${BASE}/groups`, {
      name: 'Publisher group',
      visibility: 'private',
      creator: publishing.pubkey
    });
    assert.strictEqual(own.status, 200, JSON.stringify(own.body));
    const ownShare = await request(port, 'POST', `${BASE}/groups/${own.body.data.id}/share`, { relay: false });
    assert.strictEqual(ownShare.status, 200, JSON.stringify(ownShare.body));

    // Applying to someone else's public group applies as the unlocked key.
    const stranger = createIdentity();
    const theirs = await service.groupManager.createGroup({ name: 'Their group', visibility: 'public' }, stranger.pubkey);
    const applied = await request(port, 'POST', `${BASE}/groups/${theirs.id}/applications`, { message: 'o7' });
    assert.strictEqual(applied.status, 200, JSON.stringify(applied.body));
    assert.ok(pubkeysMatch(applied.body.data.applicantId, unlocked.pubkey), applied.body.data.applicantId);

    // Chat posts are authored by the key the UI shows ("Message as …").
    const globalPost = await request(port, 'POST', `${BASE}/chat/messages`, { channel: 'global', body: 'o7' });
    assert.strictEqual(globalPost.status, 200, JSON.stringify(globalPost.body));
    assert.ok(pubkeysMatch(globalPost.body.data.author, unlocked.pubkey), globalPost.body.data.author);

    const groupPost = await request(port, 'POST', `${BASE}/chat/messages`, { channel: `group:${id}`, body: 'squad o7' });
    assert.strictEqual(groupPost.status, 200, JSON.stringify(groupPost.body));
    assert.ok(pubkeysMatch(groupPost.body.data.author, unlocked.pubkey), groupPost.body.data.author);

    // In a group only the publishing identity belongs to, it authors instead.
    const ownPost = await request(port, 'POST', `${BASE}/chat/messages`, { channel: `group:${own.body.data.id}`, body: 'hq' });
    assert.strictEqual(ownPost.status, 200, JSON.stringify(ownPost.body));
    assert.ok(pubkeysMatch(ownPost.body.data.author, publishing.pubkey), ownPost.body.data.author);
    assert.ok(!pubkeysMatch(ownPost.body.data.author, unlocked.pubkey));
  } finally {
    await service.stop();
  }
});
