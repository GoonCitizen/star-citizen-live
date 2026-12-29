'use strict';

/** Two real nodes: an event posted while alone reaches the other on connect, and answers come back. */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');

const { tmpDir } = require('../helpers/liveRelaySandbox');
const LiveRelay = require('../../services/LiveRelay');
const { createIdentity } = require('../../functions/identity');

async function waitFor (fn, what, timeoutMs = 40000) {
  for (const end = Date.now() + timeoutMs; Date.now() < end;) {
    const v = await fn();
    if (v) return v;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('timed out waiting for ' + what);
}

test('group events and answers travel between nodes, and catch up on connect', { timeout: 200000 }, async () => {
  const [alice, bob] = [createIdentity(), createIdentity()];
  const port = 23000 + Math.floor(Math.random() * 3000);
  const dirs = [tmpDir('sc-cal-a-'), tmpDir('sc-cal-b-')];
  const node = (dir, listen, peers) => new LiveRelay({
    port: 0, settingsDir: dir, peers, missions: { enable: true }, discord: { enable: false },
    fabric: { enable: true, listen: true, port: listen, peers: [], peersDb: null, relayAppMessages: true }
  });
  const a = node(dirs[0], port, []);
  const b = node(dirs[1], port + 3001, [{ address: `127.0.0.1:${port}`, enabled: true }]);
  const asAlice = { actor: alice.pubkey, trusted: true };
  const asBob = { actor: bob.pubkey, trusted: true };
  try {
    await a.start();
    a.setIdentity(alice);
    const group = await a.groupManager.createGroup({ name: 'Mesh Wing', members: [bob.pubkey], threshold: 1 }, alice.pubkey);
    // Bob already belongs; only the calendar is new to his node.
    await b.start();
    b.registerStore.put('groups', group.id, JSON.parse(JSON.stringify(a.groupManager.getGroup(group.id))));
    await b.groupManager.start();
    assert.ok(b.groupManager.getGroupByContractId(group.contractId), 'bob knows the group');

    const startsAt = new Date(Date.now() + 3600000).toISOString();
    const made = await a.calendarManager.create(asAlice, { title: 'Posted alone', startsAt, groupId: group.id, roles: [{ name: 'Gunner', slots: 1 }] });
    assert.strictEqual(made.published, false);
    const { id, roles: [gunner] } = made.event;

    b.setIdentity(bob);
    await waitFor(() => { try { return b.calendarManager.get(id, asBob); } catch (_) { return null; } }, 'the event at bob');

    const answer = await b.calendarManager.respond(id, asBob, { occurrence: 'once', answer: 'going', roleId: gunner.id });
    assert.strictEqual(answer.published, true);
    await waitFor(() => a.calendarManager.get(id, asAlice).roster.roles[0].going.some((p) => p.actor === bob.pubkey), 'the answer at alice');

    await a.calendarManager.cancel(id, asAlice);
    await waitFor(() => b.calendarManager.get(id, asBob).cancelled, 'the cancellation at bob');
  } finally {
    await b.stop();
    await a.stop();
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
  }
});
