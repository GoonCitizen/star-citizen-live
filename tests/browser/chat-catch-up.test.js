'use strict';

/**
 * Three nodes on a real Fabric mesh. One is closed while the others talk, and
 * reads what it missed in the browser after it opens again.
 * CHAT_SHOTS=<dir> keeps a screenshot.
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { startSandbox, injectDesktopIdentity, gotoReady, waitForMainUI, sleep } = require('../helpers/sandbox');
const { tmpDir } = require('../helpers/liveRelaySandbox');
const LiveRelay = require('../../services/LiveRelay');
const ChatManager = require('../../services/ChatManager');
const { createIdentity } = require('../../functions/identity');

const BASE = '/services/star-citizen';

describe('Chat catch-up between real nodes', { timeout: 200000 }, () => {
  const port = 33000 + Math.floor(Math.random() * 2000);
  let sandbox; let ada; let ben; let cy; let group; let channel; let dm;

  const until = async (check, what, ms = 25000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await check()) return;
      await sleep(150);
    }
    assert.fail('timed out: ' + what);
  };
  const post = async (who, route, body) => {
    const res = await fetch(who.origin + BASE + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const json = await res.json();
    assert.ok(res.ok, `${route}: ${JSON.stringify(json)}`);
    return json.data;
  };
  const links = (who) => who.svc.fabricNetwork.status().fabricConnected;
  const bodies = (who, key) => who.svc.chatManager.list(key).map((m) => m.body);
  const start = async (who) => {
    who.svc = new LiveRelay({
      port: 0,
      settingsDir: who.dir,
      logfile: path.join(who.dir, 'none.log'),
      discord: { enable: false },
      peers: who.dial ? [{ address: `127.0.0.1:${who.dial}`, enabled: true }] : [],
      fabric: { enable: true, listen: true, port: who.port, peers: [], peersDb: null, relayAppMessages: true }
    });
    await who.svc.start();
    who.svc.telemetryManager.dismissPrompt();
    who.svc.setIdentity(who.identity);
    who.origin = `http://127.0.0.1:${who.svc.server.address().port}`;
    await post(who, '/setup/skip', {});
    await until(() => who.svc.fabricNetwork && who.svc.fabricNetwork.ready, 'the Fabric peer');
    if (who.dial) await until(() => links(who), 'the mesh');
  };

  before(async () => {
    const player = (name, at, dial) => ({ identity: createIdentity(), dir: tmpDir(`gc-catchup-${name}-`), port: port + at, dial });
    ben = player('ben', 0);
    ada = player('ada', 11, port);
    cy = player('cy', 22, port);
    await start(ben);
    await start(ada);
    await start(cy);
    const all = [ada, ben, cy];
    group = await post(ada, '/groups', { name: 'Catch-up wing', members: [ada.identity.pubkey], threshold: 1, creator: ada.identity.pubkey });
    channel = 'group:' + group.id;
    dm = ChatManager.dmChannelKey(ben.identity.pubkey, cy.identity.pubkey);
    for (const who of [ben, cy]) {
      await until(() => who.svc.groupManager.getGroup(group.id), 'the group');
      await post(ada, `/groups/${group.id}/members`, { pubkey: who.identity.pubkey, actor: ada.identity.pubkey });
    }
    await until(() => all.every((w) => w.svc.groupManager.getGroup(group.id).members.length === 3), 'the members');
    await post(ada, '/chat/messages', { channel, body: 'Everyone here?' });
    await until(() => bodies(cy, channel).length === 1, 'the live message');
  });
  after(async () => {
    if (sandbox) await sandbox.stop();
    for (const who of [ada, ben, cy]) {
      if (who && who.svc) await who.svc.stop().catch(() => {});
      if (who) fs.rmSync(who.dir, { recursive: true, force: true });
    }
  });

  it('delivers what a closed app missed, though its author has gone', async () => {
    await cy.svc.stop();
    await post(ada, '/chat/messages', { channel, body: 'Form up at Port Tressler.' });
    await post(ada, '/chat/messages', { channel, body: 'Bring medical supplies.' });
    await post(ben, '/chat/messages', { channel: dm, body: 'Can you bring the Cutlass?' });
    await until(() => bodies(ben, channel).length === 3, 'the messages at Ben');
    await ada.svc.stop();
    await start(cy);
    await until(() => bodies(cy, channel).length === 3, 'the group messages');
    await until(() => bodies(cy, dm).length === 1, 'the direct message');
    assert.deepStrictEqual(bodies(cy, channel), ['Everyone here?', 'Form up at Port Tressler.', 'Bring medical supplies.']);
  });

  it('marks them in Chat', async () => {
    sandbox = await startSandbox();
    const page = sandbox.browser;
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await injectDesktopIdentity(page, cy.identity.pubkey);
    await page.evaluateOnNewDocument((key) => sessionStorage.setItem('gc.chat.channel', key), channel);
    await gotoReady(page, cy.origin + '/');
    assert.ok(await waitForMainUI(page, 25000));
    await page.evaluate(() => [...document.querySelectorAll('button, a')].find((el) => /^(💬 )?Chat$/.test(el.textContent.trim())).click());
    const read = () => page.$$eval('.chat-msg, .chat-late', (rows) => rows.map((r) => r.className.split(' ')[0] === 'chat-late' ? '--' + r.textContent : r.querySelector('.b').textContent));
    await until(async () => (await read()).length === 4, 'the messages on the page', 8000);
    assert.deepStrictEqual(await read(), ['Everyone here?', '--While you were away', 'Form up at Port Tressler.', 'Bring medical supplies.']);
    if (process.env.CHAT_SHOTS) await page.screenshot({ path: path.join(process.env.CHAT_SHOTS, 'chat-catch-up.png') });
    assert.deepStrictEqual(errors, []);
  });

  it('scrolls back past thirty days, to messages only others have', async () => {
    const page = sandbox.browser;
    // Ben has a long history that Cy never saw.
    const day = 86400000;
    const old = await post(ben, '/groups', { name: 'Old wing', members: [ben.identity.pubkey, cy.identity.pubkey], threshold: 1, creator: ben.identity.pubkey });
    const channel = 'group:' + old.id;
    await until(() => cy.svc.groupManager.getGroup(old.id), 'the old group');
    for (const body of ['one', 'two', 'three']) await post(ben, '/chat/messages', { channel, body });
    await until(() => bodies(cy, channel).length === 3, 'the live messages');
    for (let i = 0; i < 160; i++) {
      const record = ben.svc.chatManager.post({ channel, body: `log ${i}`, author: ben.identity.pubkey, ts: new Date(Date.now() - 200 * day + i * day).toISOString() });
      if (i === 0) await cy.svc.stop();
      await ben.svc._publishChat(record);
    }
    await start(cy);
    await page.evaluateOnNewDocument((key) => sessionStorage.setItem('gc.chat.channel', key), channel);
    await gotoReady(page, cy.origin + '/');
    assert.ok(await waitForMainUI(page, 25000));
    await page.evaluate(() => [...document.querySelectorAll('button, a')].find((el) => /^(💬 )?Chat$/.test(el.textContent.trim())).click());
    const shown = () => page.$$eval('.chat-msg .b', (els) => els.map((el) => el.textContent));
    await until(async () => (await shown()).length === 3, 'the recent messages', 8000);
    await page.evaluate(() => document.querySelector('.chat-older button').click());
    await until(async () => (await shown()).length > 3, 'older messages', 12000);
    const first = await shown();
    assert.strictEqual(first.at(-4), 'log 159', 'the newest of the old ones come first');
    // From here the wheel is enough. What is being read stays where it is.
    for (let turn = 0; turn < 8 && (await shown()).length < 163; turn++) {
      const had = (await shown()).length;
      const spot = await page.evaluate(() => {
        const box = document.querySelector('.chat-msgs');
        box.scrollTop = 40;
        const row = document.querySelector('.chat-msg');
        return { id: row.dataset.messageId, y: row.getBoundingClientRect().top };
      });
      await until(async () => (await shown()).length > had, 'more on scrolling up', 12000);
      const y = await page.evaluate((id) => document.querySelector(`[data-message-id="${id}"]`).getBoundingClientRect().top, spot.id);
      assert.ok(Math.abs(y - spot.y) < 60, `moved by ${y - spot.y}`);
    }
    assert.deepStrictEqual((await shown()).slice(0, 160), Array.from({ length: 160 }, (_, i) => `log ${i}`));
    assert.match(await page.$eval('.chat-msg .t', (el) => el.textContent), /\d.*, \d\d:\d\d$/, 'old messages show their date');
    if (process.env.CHAT_SHOTS) await page.screenshot({ path: path.join(process.env.CHAT_SHOTS, 'chat-older.png') });
    await sleep(3500);
    assert.strictEqual((await shown()).length, 163, 'a refresh keeps them');
    await page.evaluate(() => { document.querySelector('.chat-msgs').scrollTop = 0; });
    await until(() => page.evaluate(() => /No older messages for you/.test((document.querySelector('.chat-older') || {}).textContent)), 'the end', 12000);
  });
});
