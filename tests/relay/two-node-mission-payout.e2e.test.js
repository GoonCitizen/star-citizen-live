'use strict';

/**
 * Two desktop nodes on one Fabric mesh, driven with the dashboard's own
 * requests (no session; each node acts as its unlocked identity):
 *
 *   Alice shares a group invite (open — no invitee) → Bob imports and accepts
 *   → both rosters list Bob and Bob can open the private group page
 *   → Alice posts a group mission with an escrowed reward → Bob applies on
 *   his node → Alice accepts on hers → Bob claims with his payout address →
 *   Alice approves → Alice's Pay out signs the escrow and broadcasts.
 *
 * Before: the inviter's node refused the open-invite join; private group
 * pages answered 403 to their own members; applications and their decisions
 * never left the node they were made on, so a remote pilot could not claim;
 * and the payout PSBT could not be signed in the app.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const bitcoin = require('bitcoinjs-lib');

const LiveRelay = require('../../services/LiveRelay');
const { fixtureIdentity } = require('./fixtures/identities');
const { fakeRpc } = require('./fixtures/fakeBitcoind');
const { shareClipboardText } = require('../../functions/groupJoinFlow');
const { signMissionAcceptance } = require('../../functions/missionAcceptanceSign');
const { signPayoutPsbtWithIdentity } = require('../../functions/escrowPayoutPsbt');
const { pubkeysMatch } = require('../../functions/identity');

const BASE = '/services/star-citizen';

function request (port, method, reqPath, payload) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port, method, agent: false, path: BASE + reqPath, headers: { 'Content-Type': 'application/json' }
    }, (res) => {
      let buf = '';
      res.on('data', (c) => { buf += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: buf ? JSON.parse(buf) : null }));
    });
    req.on('error', reject);
    if (payload) req.write(JSON.stringify(payload));
    req.end();
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor (fn, label, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = await fn();
    if (v) return v;
    await sleep(100);
  }
  throw new Error('waitFor timeout: ' + label);
}

async function startNode (identity, { fabricPort, peers = [], rpc }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-2node-'));
  const node = new LiveRelay({
    port: 0,
    settingsDir: dir,
    logfile: path.join(dir, 'Game.log'),
    peers: peers.map((address) => ({ address, enabled: true })),
    missions: { enable: true },
    discord: { enable: false },
    uplink: { enable: false },
    fabric: { enable: true, listen: true, port: fabricPort, peers: [], peersDb: null, relayAppMessages: true },
    payouts: { enable: true, network: 'regtest', rpc, feeSats: 500 }
  });
  await node.start();
  node.setIdentity(identity);
  // Same hooks main.js installs: sign only with the local identity.
  node.setLocalAcceptanceSigner((message, pubkey) => (
    pubkeysMatch(identity.pubkey, pubkey) ? signMissionAcceptance(identity, message) : null));
  node.setLocalPayoutSigner((psbt, pubkey, network) => (
    pubkeysMatch(identity.pubkey, pubkey) ? signPayoutPsbtWithIdentity(identity, psbt, network) : null));
  await waitFor(() => node.fabricNetwork && node.fabricNetwork.ready, 'fabric ready');
  return { node, dir, port: node.server.address().port };
}

async function stopNode (row) {
  if (!row) return;
  try {
    if (row.node.server && typeof row.node.server.closeAllConnections === 'function') row.node.server.closeAllConnections();
    await row.node.stop();
  } catch (_) { /* stopped */ }
  fs.rmSync(row.dir, { recursive: true, force: true });
}

test('two nodes: open invite join, cross-node mission, claim, approve, pay out', { timeout: 120000 }, async () => {
  const alice = fixtureIdentity('alice');
  const bob = fixtureIdentity('bob');
  const rpc = fakeRpc();
  const fabricPort = 23000 + Math.floor(Math.random() * 3000);
  const started = [];
  try {
    const B = await startNode(bob, { fabricPort, rpc });
    started.push(B);
    const A = await startNode(alice, { fabricPort: fabricPort + 9, peers: [`127.0.0.1:${fabricPort}`], rpc });
    started.push(A);
    await waitFor(() => A.node.fabricNetwork.status().fabricConnected >= 1 &&
      B.node.fabricNetwork.status().fabricConnected >= 1, 'peered');

    // Group: Alice creates, Shares an open invite; Bob imports and accepts.
    let r = await request(A.port, 'POST', '/groups', { name: 'Wing', members: [], threshold: 1, visibility: 'private', creator: alice.pubkey });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const group = r.body.data;
    r = await request(A.port, 'POST', `/groups/${group.id}/invites`, { relay: false, note: 'Join Wing' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const clip = shareClipboardText(Object.assign({ visibility: 'private' }, r.body.data));
    assert.match(clip, /^fabric:/);
    r = await request(B.port, 'POST', '/groups/share/ingest', { protocolUrl: clip });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const invite = r.body.data.invite;
    assert.strictEqual(invite.inviteePubkey || null, null, 'Share makes an open invite');
    r = await request(B.port, 'POST', `/groups/${encodeURIComponent(group.id)}/invites/${encodeURIComponent(invite.inviteId)}/accept`, {});
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));

    const hasBob = (n) => {
      const g = n.groupManager.findGroup(group.id);
      return g && g.members.some((m) => pubkeysMatch(m, bob.pubkey));
    };
    await waitFor(() => hasBob(A.node), "inviter's roster lists the open-invite joiner");
    assert.ok(hasBob(B.node));
    r = await request(B.port, 'GET', `/groups/${group.id}`);
    assert.strictEqual(r.status, 200, 'a member opens the private group page without a session');
    assert.strictEqual(r.body.data.role, 'member');
    r = await request(A.port, 'GET', `/groups/${group.id}`);
    assert.strictEqual(r.body.data.role, 'creator');

    // A DM shows up in the recipient's channel list (no session on desktop).
    const dm = require('../../services/ChatManager').dmChannelKey(alice.pubkey, bob.pubkey);
    r = await request(A.port, 'POST', '/chat/messages', { channel: dm, body: 'hi bob' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    await waitFor(async () => {
      const x = await request(B.port, 'GET', '/chat/channels');
      return (x.body.data || []).some((c) => c.key === dm);
    }, 'DM listed for Bob');

    // A fleet made on the group page starts empty and still reaches members.
    r = await request(A.port, 'POST', '/fleets', { custom: true, name: 'Wing fleet', ships: [], visibility: 'groups', groupIds: [group.id] });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const fleetId = r.body.data.id || r.body.data.fleetId;
    r = await request(A.port, 'POST', `/fleets/${fleetId}/share`, { visibility: 'groups', groupIds: [group.id], includeExport: true });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    await waitFor(async () => {
      const x = await request(B.port, 'GET', `/groups/${group.id}/fleets`);
      return x.status === 200 && (x.body.data || []).some((f) => (f.fleetId || f.id) === fleetId);
    }, 'empty group fleet reaches Bob');

    // Mission: group authorities, escrowed reward, funded.
    const members = A.node.groupManager.findGroup(group.id).members;
    r = await request(A.port, 'POST', '/missions', {
      title: 'Haul quantanium',
      reward: 50000,
      groupId: group.id,
      createdBy: alice.pubkey,
      authorities: { keys: members, threshold: 1 }
    });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const mission = r.body.data;
    r = await request(A.port, 'POST', `/missions/${mission.id}/escrow`, { amountSats: 50000, actor: alice.pubkey });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    rpc.state.utxos = [{ txid: 'd'.repeat(64), vout: 0, amount: 0.0005 }];

    r = await request(A.port, 'POST', `/missions/${mission.id}/broadcast`, { scope: 'group', groupId: group.id });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    await waitFor(() => B.node.missionManager.getMission(mission.id), 'mission reaches Bob');

    // Bob applies on his node; the application reaches Alice; her accept reaches Bob.
    r = await request(B.port, 'POST', `/missions/${mission.id}/apply`, { applicantId: bob.pubkey });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const app = await waitFor(async () => {
      const x = await request(A.port, 'GET', `/missions/${mission.id}/applications`);
      return (x.body.data || []).find((a) => a.applicantId === bob.pubkey);
    }, 'application reaches the creator');
    assert.strictEqual(app.id, r.body.data.id, 'same application id on both nodes');
    r = await request(A.port, 'POST', `/applications/${app.id}/decision`, { decision: 'accept', officerId: alice.pubkey });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    await waitFor(() => {
      const m = B.node.missionManager.getMission(mission.id);
      return m && (m.participantIds || []).includes(bob.pubkey);
    }, "accept makes Bob a participant on his node");

    // Bob claims with his payout address; Alice approves.
    const bobAddress = bitcoin.payments.p2wpkh({
      pubkey: Uint8Array.from(Buffer.from(bob.pubkey, 'hex')),
      network: bitcoin.networks.regtest
    }).address;
    r = await request(B.port, 'POST', `/missions/${mission.id}/claim`, { claimantId: bob.pubkey, note: 'delivered', payoutAddress: bobAddress });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const claim = await waitFor(() => A.node.missionManager.store.get('claims', r.body.data.id), 'claim reaches Alice');
    assert.strictEqual(claim.payoutAddress, bobAddress);
    r = await request(A.port, 'POST', `/claims/${claim.id}/validate`, { decision: 'approve', officerId: alice.pubkey });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));

    // Pay out: one click signs with Alice's key (1-of-2) and broadcasts.
    r = await request(A.port, 'GET', `/missions/${mission.id}/escrow`);
    assert.strictEqual(r.body.data.status, 'payable');
    assert.strictEqual(r.body.data.payeeAddress, bobAddress);
    r = await request(A.port, 'POST', `/missions/${mission.id}/payout`, { sign: true });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.type, 'Payout');
    assert.match(r.body.data.txid, /^[0-9a-f]{64}$/);
    const tx = bitcoin.Transaction.fromHex(rpc.state.broadcast);
    const paidTo = bitcoin.address.fromOutputScript(tx.outs[0].script, bitcoin.networks.regtest);
    assert.strictEqual(paidTo, bobAddress);
    assert.strictEqual(Number(tx.outs[0].value), 50000 - 500);

    // Bob cannot sign Alice's escrow from his node (no escrow there, nor key).
    r = await request(B.port, 'POST', `/missions/${mission.id}/payout`, { sign: true });
    assert.notStrictEqual(r.status, 200);

    // The "payout unlocked" inbox item is resolved once paid.
    const inbox = (await request(A.port, 'GET', '/inbox')).body.data || [];
    assert.ok(!inbox.some((x) => x.kind === 'WalletPayout' && x.status === 'pending'), 'no pending payout left');
    await waitFor(() => {
      const m = B.node.missionManager.getMission(mission.id);
      return m && m.status === 'completed';
    }, 'Bob sees the mission completed');
  } finally {
    await sleep(200);
    for (const row of started.reverse()) await stopNode(row);
  }
});

test('mission application decisions only count from the mission creator or an authority', async () => {
  const alice = fixtureIdentity('alice');
  const bob = fixtureIdentity('bob');
  const carol = fixtureIdentity('carol');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-appdec-'));
  const node = new LiveRelay({
    port: 0, settingsDir: dir, logfile: path.join(dir, 'Game.log'),
    missions: { enable: true }, discord: { enable: false }, uplink: { enable: false }, fabric: { enable: false }
  });
  await node.start();
  try {
    const mission = { id: 'mission-x', title: 'X', status: 'open', reward: 0, createdBy: alice.pubkey, participantIds: [] };
    const application = { id: 'application-x', missionId: mission.id, applicantId: bob.pubkey, message: '' };
    // A forged application (signed by someone else) is dropped.
    assert.strictEqual(node._ingestMissionApplication(carol.pubkey, { application, mission }).skipped, 'signer-mismatch');
    assert.strictEqual(node._ingestMissionApplication(bob.pubkey, { application, mission }).created, true);
    const decision = { applicationId: application.id, officerId: carol.pubkey, decision: 'accept' };
    assert.strictEqual(node._ingestMissionApplicationDecision(alice.pubkey, { decision }).skipped, 'signer-mismatch');
    assert.strictEqual(node._ingestMissionApplicationDecision(carol.pubkey, { decision }).skipped, 'not-authority');
    const ok = node._ingestMissionApplicationDecision(alice.pubkey, { decision: Object.assign({}, decision, { officerId: alice.pubkey }) });
    assert.strictEqual(ok.created, true);
    assert.ok(node.missionManager.getMission(mission.id).participantIds.includes(bob.pubkey));
  } finally {
    await node.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
