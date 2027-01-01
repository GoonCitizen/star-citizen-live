'use strict';

/**
 * Real calls: two browsers with fake microphones, two nodes on a Fabric mesh,
 * and a third node in between that must not learn their addresses. Late join,
 * held key, reload, crash, and a lost network. VOICE_SHOTS=<dir> keeps a screenshot.
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { startSandbox, injectDesktopIdentity, gotoReady, waitForMainUI, sleep } = require('../helpers/sandbox');
const { tmpDir } = require('../helpers/liveRelaySandbox');
const LiveRelay = require('../../services/LiveRelay');
const { createIdentity } = require('../../functions/identity');

const BASE = '/services/star-citizen';

describe('Group voice calls', { timeout: 240000 }, () => {
  const meshPort = 30000 + Math.floor(Math.random() * 2000);
  const errors = [];
  /** Every frame the node in the middle carried. */
  const carried = [];
  let sandbox; let groupId; let a; let b; let middle;

  const until = async (check, what, ms = 20000) => {
    const end = Date.now() + ms;
    let last;
    while (Date.now() < end) {
      last = await Promise.resolve().then(check).catch((e) => e);
      if (last && !(last instanceof Error)) return last;
      await sleep(150);
    }
    assert.fail(`timed out: ${what} (${last instanceof Error ? last.message : JSON.stringify(last)}; carried ${carried.length})`);
  };
  const post = async (who, route, body = {}) => {
    const res = await fetch(who.origin + BASE + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const json = await res.json();
    assert.ok(res.ok, `${route}: ${JSON.stringify(json)}`);
    return json.data;
  };
  const startNode = async (who) => {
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
    await fetch(`${who.origin}${BASE}/setup/skip`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    await until(() => who.svc.fabricNetwork && who.svc.fabricNetwork.ready, 'the Fabric peer');
    if (who === middle) {
      const relayed = middle.svc.fabricNetwork.peer.relayFrom;
      middle.svc.fabricNetwork.peer.relayFrom = function (origin, message, ...rest) {
        carried.push(message.toBuffer().toString('latin1'));
        return relayed.call(this, origin, message, ...rest);
      };
    }
  };
  const openPage = async (who) => {
    // Its own context: each player has their own storage.
    const context = await sandbox.browser.browser().createBrowserContext();
    who.page = await context.newPage();
    who.page.on('pageerror', (e) => errors.push(e.message));
    await who.page.evaluateOnNewDocument(() => {
      const Real = window.RTCPeerConnection;
      window.calls = [];
      window.RTCPeerConnection = function (...args) { const pc = new Real(...args); window.calls.push(pc); return pc; };
    });
    await injectDesktopIdentity(who.page, who.identity.pubkey);
    await gotoReady(who.page, who.origin + '/');
    assert.ok(await waitForMainUI(who.page, 25000));
  };
  /** Open calls, and how much sound has come in over them. */
  const heard = (who) => who.page.evaluate(async () => {
    const open = window.calls.filter((pc) => pc.connectionState === 'connected');
    let energy = 0;
    for (const pc of open) (await pc.getStats()).forEach((s) => { if (s.type === 'inbound-rtp') energy += s.totalAudioEnergy || 0; });
    return { open: open.length, energy };
  });
  const connected = (who) => until(async () => (await heard(who)).open === 1, 'a connected call');
  const members = (who) => who.svc.groupManager && require('../../functions/groupVoice').listMembers(who.svc._voiceState.rooms[groupId]);
  const talk = (who, held) => who.page.evaluate((down) => {
    const button = document.querySelector('.avp-btn.ptt');
    button.dispatchEvent(new PointerEvent(down ? 'pointerdown' : 'pointerup', { bubbles: true }));
  }, held);
  const hearsTalk = async (listener, speaker) => {
    const quiet = (await heard(listener)).energy;
    await sleep(700);
    assert.ok((await heard(listener)).energy - quiet < 1e-4, 'silent until the key is held');
    await talk(speaker, true);
    await until(async () => (await heard(listener)).energy - quiet > 1e-3, 'their voice');
    await talk(speaker, false);
  };

  before(async () => {
    middle = { identity: createIdentity(), dir: tmpDir('gc-voice-m-'), port: meshPort + 22 };
    await startNode(middle);
    a = { identity: createIdentity(), dir: tmpDir('gc-voice-a-'), port: meshPort, dial: middle.port };
    b = { identity: createIdentity(), dir: tmpDir('gc-voice-b-'), port: meshPort + 11, dial: middle.port };
    await startNode(b);
    await startNode(a);
    await until(() => a.svc.fabricNetwork.status().fabricConnected && b.svc.fabricNetwork.status().fabricConnected, 'the mesh');
    const group = await post(a, '/groups', { name: 'Voice wing', members: [a.identity.pubkey], threshold: 1, creator: a.identity.pubkey });
    groupId = group.id;
    await until(() => b.svc.groupManager.getGroup(groupId), 'the group');
    await post(a, `/groups/${groupId}/members`, { pubkey: b.identity.pubkey, actor: a.identity.pubkey });
    await until(() => b.svc.groupManager.getGroup(groupId).members.includes(b.identity.pubkey), 'the membership');
    sandbox = await startSandbox({
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required',
        '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows']
    });
  });
  after(async () => {
    if (sandbox) await sandbox.stop();
    for (const who of [a, b, middle]) {
      if (who && who.svc) await who.svc.stop().catch(() => {});
      if (who) fs.rmSync(who.dir, { recursive: true, force: true });
    }
  });

  it('connects someone whose app was closed when the other joined', async () => {
    await b.svc.stop();
    await openPage(a);
    await post(a, `/groups/${groupId}/voice/join`, { handle: 'Ada' });
    await sleep(500);
    await startNode(b);
    await until(() => b.svc.fabricNetwork.status().fabricConnected, 'the mesh again', 40000);
    await openPage(b);
    const joined = Date.now();
    await post(b, `/groups/${groupId}/voice/join`, { handle: 'Ben' });
    await until(() => members(b).length === 2 && members(a).length === 2, 'both in both lists');
    await connected(a);
    await connected(b);
    await until(async () => (await b.page.$$eval('.avp-dot', (dots) => dots.map((d) => d.title).join())) === 'Ada,Ben', 'both named', 2000);
    for (const who of [a, b]) assert.strictEqual(await who.page.evaluate(() => window.calls.length), 1, 'on the first try');
    console.log(`# connected in ${Date.now() - joined} ms`);
  });

  it('shows the node in the middle no addresses', () => {
    const setup = carried.filter((frame) => frame.includes('GroupVoiceSignal'));
    assert.ok(setup.length >= 2, `offer and answer went through it (${setup.length} of ${carried.length})`);
    assert.ok(setup.length < 12, `in few messages (${setup.length})`);
    for (const frame of setup) assert.doesNotMatch(frame, /candidate|ice-ufrag|v=0/);
  });

  it('carries the voice only while the key is held, and keeps the light on', async () => {
    await hearsTalk(b, a);
    await hearsTalk(a, b);
    await talk(a, true);
    await until(() => members(b)[0].speaking, 'the light');
    for (let i = 0; i < 14; i++) {
      await sleep(500);
      assert.ok(members(b)[0].speaking, `still lit after ${(i + 1) / 2} s`);
    }
    if (process.env.VOICE_SHOTS) await b.page.screenshot({ path: path.join(process.env.VOICE_SHOTS, 'voice.png') });
    await talk(a, false);
    await until(() => !members(b)[0].speaking, 'the light to go out', 2000);
  });

  it('reconnects after either page reloads', async () => {
    for (const [reloaded, other] of [[a, b], [b, a]]) {
      await gotoReady(reloaded.page, reloaded.origin + '/');
      await connected(reloaded);
      await connected(other);
      await hearsTalk(other, reloaded);
    }
  });

  it('forgets a crashed member, and takes them back', async () => {
    await b.page.goto('about:blank');
    clearInterval(b.svc._voiceTimer);
    Object.values(a.svc._voiceState.rooms[groupId].members)
      .find((m) => m.handle === 'Ben').seenAt -= 36000;
    await until(() => members(a).length === 1, 'one member');
    await until(() => a.page.$$eval('.avp-dot', (dots) => dots.length === 1), 'one dot');
    b.svc._voiceState = require('../../functions/groupVoice').emptyRooms();
    await gotoReady(b.page, b.origin + '/');
    await post(b, `/groups/${groupId}/voice/join`, { handle: 'Ben' });
    await connected(b);
    await hearsTalk(a, b);
  });

  it('keeps the call when the network drops, and connects new ones after it', async () => {
    await middle.svc.stop();
    await until(() => a.page.$eval('.avp-err', (el) => /Not connected to other players/.test(el.textContent)), 'the notice', 40000);
    assert.strictEqual((await heard(a)).open, 1, 'the open call goes on');
    await startNode(middle);
    await until(() => [a, b].every((w) => w.svc.fabricNetwork.status().fabricConnected), 'the network again', 60000);
    await post(b, '/voice/leave');
    await until(async () => (await heard(a)).open === 0, 'no call');
    await post(b, `/groups/${groupId}/voice/join`, { handle: 'Ben' });
    await connected(a);
    await until(() => a.page.$$eval('.avp-err', (els) => els.length === 0), 'no notice');
  });

  it('cleans up after leaving, with no page errors', async () => {
    await post(a, '/voice/leave');
    await until(() => members(b).length === 1, 'one member');
    await post(b, '/voice/leave');
    await until(async () => (await heard(a)).open + (await heard(b)).open === 0, 'closed calls');
    assert.deepStrictEqual(errors, []);
  });
});
