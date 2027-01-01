'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const LiveRelay = require('../../services/LiveRelay');
const p4k = require('../../functions/p4k');
const { makeP4k } = require('../helpers/fakeP4k');

function request (port, method, reqPath, payload) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: reqPath, headers: { 'Content-Type': 'application/json' } }, (res) => {
      let buf = '';
      res.on('data', (c) => { buf += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: buf ? JSON.parse(buf) : null }));
    });
    req.on('error', reject);
    if (payload) req.write(JSON.stringify(payload));
    req.end();
  });
}

test('GoonStrings status / install / uninstall over HTTP', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-goonstrings-'));
  const dir = path.join(root, 'StarCitizen', 'LIVE');
  fs.mkdirSync(dir, { recursive: true });
  makeP4k(path.join(dir, 'Data.p4k'), [{
    name: p4k.GLOBAL_INI_ENTRY,
    data: Buffer.from('item_NameCOOL_X=Tundra\nitem_DescCOOL_X=Item Type: Cooler\\nSize: 1\\nGrade: D\\nClass: Military\n')
  }]);
  fs.writeFileSync(path.join(dir, 'Game.log'), '');

  const svc = new LiveRelay({
    port: 0,
    settingsDir: path.join(root, 'store'),
    logfile: path.join(dir, 'Game.log'),
    missions: { enable: false },
    fabric: { enable: false },
    peers: []
  });
  await svc.start();
  const port = svc.server.address().port;
  try {
    const before = await request(port, 'GET', '/services/star-citizen/strings');
    assert.strictEqual(before.status, 200, JSON.stringify(before.body));
    const live = before.body.channels.find((c) => c.dir === dir);
    assert.ok(live, 'detects the channel of the tailed Game.log');
    assert.strictEqual(live.state, 'not-installed');

    const bad = await request(port, 'POST', '/services/star-citizen/strings/install', { dir: root });
    assert.strictEqual(bad.status, 400);

    const inst = await request(port, 'POST', '/services/star-citizen/strings/install', { dir });
    assert.strictEqual(inst.status, 200, JSON.stringify(inst.body));
    assert.strictEqual(inst.body.status.state, 'current');
    assert.match(fs.readFileSync(path.join(dir, 'data', 'Localization', 'english', 'global.ini'), 'utf8'), /Mil\/1\/D Tundra/);
    assert.match(fs.readFileSync(path.join(dir, 'user.cfg'), 'utf8'), /g_language = english/);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'Game.log'), 'utf8'), '', 'Game.log untouched');

    const un = await request(port, 'POST', '/services/star-citizen/strings/uninstall', { dir });
    assert.strictEqual(un.status, 200, JSON.stringify(un.body));
    assert.strictEqual(un.body.status.state, 'not-installed');
  } finally {
    await svc.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
