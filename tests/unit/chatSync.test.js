'use strict';

/** Chat catch-up between nodes on a simulated network that can be cut. */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const LiveRelay = require('../../services/LiveRelay');
const ChatSync = require('../../services/ChatSync');
const { createIdentity } = require('../../functions/identity');
const Message = require('@fabric/core/types/message');
const accumulate = require('../../functions/contractMessageAccumulate');

const base = Date.now() - 3600000;

/** A real node whose signed frames go to every other online node. */
function node (name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gc-chatsync-'));
  const svc = new LiveRelay({ port: 0, settingsDir: dir, peers: [], fabric: { enable: false }, discord: { enable: false } });
  const identity = createIdentity();
  const n = { name, dir, svc, identity, online: true };
  return n;
}

async function boot (n, world) {
  n.svc._refreshFabric = n.svc._ensureFabric = async () => n.svc.fabricNetwork; // the network is simulated
  await n.svc.start();
  n.svc.setIdentity(n.identity);
  const net = n.svc._ensureFabricSignerSync();
  Object.defineProperty(net, 'ready', { get: () => true, configurable: true });
  net.status = () => ({ fabricConnected: n.online ? 1 : 0 });
  net.setPeers = net.setRendezvous = () => {};
  const send = (message) => {
    if (!n.online) return message;
    const hex = message.toBuffer().toString('hex');
    const copy = Message.fromBuffer(Buffer.from(hex, 'hex'));
    const body = accumulate.parseContractMessageBody(copy);
    if (!body) return message;
    world.wire.push({ type: body.type, text: JSON.stringify(body.object), object: body.object });
    for (const other of world.nodes) if (other !== n && other.online) hear(other, body, copy.raw.author.toString('hex'), hex);
    return message;
  };
  net._signAndRelay = ((original) => function (type, body, opts) {
    return send(original.call(this, type, body, Object.assign({}, opts, { relay: false })));
  })(net._signAndRelay);
}

function hear (n, body, signer, messageHex) {
  const handlers = n.svc._fabricIngestHandlers();
  const group = n.svc.groupManager.getGroupByContractId(body.contract);
  const meta = { contract: group ? body.contract : null, messageHex, origin: 'mesh' };
  if (/^ChatSync/.test(body.type)) handlers.onChatSync(body.type, body.object, signer, meta);
  else if (body.type === 'GroupChat') handlers.onGroupChat(body.object, signer, meta);
  else if (body.type === 'DirectChat') handlers.onDirectChat(body.object, signer, meta);
}

const say = async (n, channel, body, ts = new Date().toISOString()) => {
  const record = n.svc.chatManager.post({ channel, body, author: n.identity.pubkey, ts });
  await n.svc._publishChat(record);
};
const heard = (n, channel) => n.svc.chatManager.list(channel, { limit: 1000 }).map((m) => m.body);
const settle = async (check, ms = 9000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
};
const quiet = (ms = 2600) => new Promise((resolve) => setTimeout(resolve, ms));
const repliesIn = (world) => world.wire.filter((w) => w.type === ChatSync.REPLY);

/** One group that every named node knows. */
async function groupOf (world, ...members) {
  const owner = members[0];
  const made = await owner.svc.groupManager.createGroup({ name: 'Wing', members: members.map((m) => m.identity.pubkey), threshold: 1 }, owner.identity.pubkey);
  const { definition, group } = owner.svc.groupManager.ensureContract(made.id);
  for (const n of world.nodes) if (n !== owner) n.svc.groupManager.ingestContractPublish(definition, owner.identity.pubkey);
  return { id: made.id, contractId: group.contractId, channel: 'group:' + made.id };
}

/** Four players on a network of their own, so the tests can run side by side. */
async function start (t) {
  const world = { wire: [], nodes: ['ada', 'ben', 'cy', 'eve'].map(node) };
  t.after(async () => {
    for (const n of world.nodes) {
      await n.svc.stop().catch(() => {});
      fs.rmSync(n.dir, { recursive: true, force: true });
    }
  });
  for (const n of world.nodes) await boot(n, world);
  return world;
}

describe('chat catch-up', { concurrency: true }, () => {
it('gets group messages from a member who was there, after their author left', async (t) => {
  const world = await start(t);
  const [ada, ben, cy, eve] = world.nodes;
  const group = await groupOf(world, ada, ben, cy);
  await say(ada, group.channel, 'before');
  assert.deepEqual(heard(cy, group.channel), ['before']);
  cy.online = false;
  await say(ada, group.channel, 'form up at Port Tressler');
  ada.online = false;
  cy.online = true;
  cy.svc.chatSync.sync();
  assert.ok(await settle(() => heard(cy, group.channel).length === 2));
  const row = cy.svc.chatManager.list(group.channel).at(-1);
  assert.equal(row.body, 'form up at Port Tressler');
  assert.ok(row.lateAt);
  assert.equal(row.author.slice(-64), ada.identity.pubkey.slice(-64));
  // Nobody else on the way can read it, and an outsider gets no answer.
  for (const w of repliesIn(world)) assert.doesNotMatch(w.text, /Tressler/);
  world.wire = [];
  await quiet();
  eve.svc.fabricNetwork.publishChatSync(group.contractId, ChatSync.REQUEST, { requestId: 'x', since: 0, have: [], follow: true });
  await quiet();
  assert.equal(repliesIn(world).length, 0);
});

it('sends what was written while cut off, and only once', async (t) => {
  const world = await start(t);
  const [ada, ben, cy] = world.nodes;
  const group = await groupOf(world, ada, ben, cy);
  ada.online = false;
  await say(ada, group.channel, 'written offline');
  ada.online = true;
  ada.svc.chatSync.sync();
  assert.ok(await settle(() => [ben, cy].every((n) => heard(n, group.channel).includes('written offline'))));
  world.wire = [];
  for (const n of world.nodes) n.svc.chatSync.sync();
  await quiet();
  assert.equal(repliesIn(world).length, 0, 'nothing more to send');
});

it('shows a new member only what was said since they joined', async (t) => {
  const world = await start(t);
  const [ada, ben, cy] = world.nodes;
  const group = await groupOf(world, ada, ben);
  await say(ada, group.channel, 'old business', new Date(base).toISOString());
  cy.online = false;
  const change = await ada.svc.groupManager.addMember(group.id, cy.identity.pubkey, ada.identity.pubkey);
  assert.ok(change);
  for (const n of [ben, cy]) n.svc.groupManager.ingestJournalBatch(await batchOf(ada, group), ada.identity.pubkey);
  assert.ok(cy.svc.groupManager.isMember(group.id, cy.identity.pubkey));
  await say(ada, group.channel, 'welcome', new Date(Date.now() + 1000).toISOString());
  cy.online = true;
  cy.svc.chatSync.sync();
  assert.ok(await settle(() => heard(cy, group.channel).length > 0));
  await quiet();
  assert.deepEqual(heard(cy, group.channel), ['welcome']);
  // A second add, as for a new role, is not a second joining.
  const since = () => ada.svc.chatSync._memberSince(ada.svc.groupManager.getGroup(group.id), cy.identity.pubkey);
  const joined = since();
  assert.ok(joined > base);
  await quiet(50);
  await ada.svc.groupManager.addMember(group.id, cy.identity.pubkey, ada.identity.pubkey, { role: 'signer' });
  assert.equal(since(), joined);
  assert.equal(ada.svc.chatSync._memberSince(ada.svc.groupManager.getGroup(group.id), ben.identity.pubkey), 0);
});

async function batchOf (n, group) {
  const { buildJournalBatch } = require('../../functions/groupStatechain');
  const { signGroupStateTip } = require('../../functions/groupStateSigning');
  const { definition } = n.svc.groupManager.ensureContract(group.id);
  const batch = buildJournalBatch(n.svc.registerStore, group.contractId, definition, 1);
  const tip = signGroupStateTip(n.identity, group.contractId, batch.tipClock, batch.stateDigest);
  batch.signatures = { [tip.pubkey]: tip.signature };
  return batch;
}

it('carries a long absence in few messages', async (t) => {
  const world = await start(t);
  const [ada, ben, cy] = world.nodes;
  const group = await groupOf(world, ada, ben, cy);
  cy.online = false;
  for (let i = 0; i < 150; i++) await say(i % 2 ? ada : ben, group.channel, `line ${i} ` + 'x'.repeat(100), new Date(base + i * 1000).toISOString());
  world.wire = [];
  cy.online = true;
  cy.svc.chatSync.sync();
  assert.ok(await settle(() => heard(cy, group.channel).length === 150, 25000), `${heard(cy, group.channel).length} of 150`);
  assert.deepEqual(heard(cy, group.channel).map((b) => Number(b.split(' ')[1])), Array.from({ length: 150 }, (_, i) => i));
  assert.ok(repliesIn(world).length < 40, `${repliesIn(world).length} replies`);
  for (const w of repliesIn(world)) assert.ok(w.text.length < 60000, String(w.text.length));
});

it('brings direct messages from their author, whoever connects last', async (t) => {
  const world = await start(t);
  const [ada, ben, , eve] = world.nodes;
  const dm = require('../../services/ChatManager').dmChannelKey(ada.identity.pubkey, ben.identity.pubkey);
  ben.online = false;
  await say(ada, dm, 'psst');
  ben.online = true;
  ben.svc.chatSync.sync();
  assert.ok(await settle(() => heard(ben, dm).includes('psst')));
  // Ben was online all along; Ada comes back with something written meanwhile.
  ada.online = false;
  await say(ada, dm, 'still there?');
  ada.online = true;
  ada.svc.chatSync.sync();
  assert.ok(await settle(() => heard(ben, dm).includes('still there?')));
  assert.deepEqual(heard(eve, dm), []);
  for (const w of repliesIn(world)) assert.doesNotMatch(w.text, /psst|still there/);
});

it('refuses words put in someone else\'s mouth', async (t) => {
  const world = await start(t);
  const [ada, ben, cy] = world.nodes;
  const group = await groupOf(world, ada, ben, cy);
  const forged = { id: 'x', groupId: group.id, contractId: group.contractId, author: ada.identity.pubkey, body: 'forged', ts: new Date().toISOString() };
  cy.svc.fabricNetwork.publishGroupChat(group.contractId, forged);
  assert.deepEqual(heard(ben, group.channel), [], 'live');
  ben.svc.chatSync._takeDirect({ channel: require('../../services/ChatManager').dmChannelKey(ada.identity.pubkey, ben.identity.pubkey), body: 'forged', ts: forged.ts }, cy.identity.pubkey);
  assert.equal(ben.svc.chatManager.count(), 0, 'direct');
});

const DAY = 86400000;
const daysAgo = (days, n = 0) => new Date(Date.now() - days * DAY + n * 1000).toISOString();

it('fetches messages older than the catch-up when someone scrolls back', async (t) => {
  const world = await start(t);
  const [ada, ben, cy] = world.nodes;
  const group = await groupOf(world, ada, ben, cy);
  cy.online = false;
  for (let i = 0; i < 3; i++) await say(ada, group.channel, `spring ${i}`, daysAgo(90, i));
  for (let i = 0; i < 3; i++) await say(ben, group.channel, `summer ${i}`, daysAgo(40, i));
  await say(ada, group.channel, 'recent', daysAgo(1));
  cy.online = true;
  cy.svc.chatSync.sync();
  assert.ok(await settle(() => heard(cy, group.channel).length));
  await quiet();
  assert.deepEqual(heard(cy, group.channel), ['recent'], 'nothing old by itself');
  // Up to 60 days ago, then the rest.
  world.wire = [];
  assert.deepEqual(await cy.svc.chatSync.older(group.channel, Date.now() - 60 * DAY), { connected: true, added: 3 });
  assert.deepEqual(heard(cy, group.channel), ['spring 0', 'spring 1', 'spring 2', 'recent']);
  for (const w of repliesIn(world)) assert.doesNotMatch(w.text, /spring/);
  assert.equal(repliesIn(world).length, 1, 'one member answers');
  assert.equal((await cy.svc.chatSync.older(group.channel, Date.now() - DAY)).added, 3);
  assert.equal((await cy.svc.chatSync.older(group.channel, Date.now() - DAY)).added, 0);
  const row = cy.svc.chatManager.list(group.channel)[0];
  assert.equal(row.lateAt, undefined, 'not marked as missed');
  ada.online = ben.online = cy.online = false;
  assert.deepEqual(await cy.svc.chatSync.older(group.channel, Date.now()), { connected: false, added: 0 });
});

it('scrolls back in direct messages, and never past joining a group', async (t) => {
  const world = await start(t);
  const [ada, ben, cy, eve] = world.nodes;
  const dm = require('../../services/ChatManager').dmChannelKey(ada.identity.pubkey, ben.identity.pubkey);
  const other = require('../../services/ChatManager').dmChannelKey(cy.identity.pubkey, ben.identity.pubkey);
  const group = await groupOf(world, ada, ben);
  ben.online = cy.online = false;
  await say(ada, dm, 'long ago', daysAgo(200));
  await say(cy, other, 'another talk', daysAgo(200));
  await say(ada, group.channel, 'old business', daysAgo(200));
  ben.online = cy.online = true;
  await ada.svc.groupManager.addMember(group.id, eve.identity.pubkey, ada.identity.pubkey);
  eve.svc.groupManager.ingestJournalBatch(await batchOf(ada, group), ada.identity.pubkey);
  const [direct, late] = await Promise.all([
    ben.svc.chatSync.older(dm, Date.now()), eve.svc.chatSync.older(group.channel, Date.now())
  ]);
  assert.equal(direct.added, 1);
  assert.deepEqual(heard(ben, dm), ['long ago']);
  assert.deepEqual(heard(ben, other), [], 'only the conversation asked for');
  assert.equal(late.added, 0);
});
});
