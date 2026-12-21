'use strict';

/**
 * Approving a mission completion from the desktop app: the relay builds the
 * acceptance message and the shell's local signer signs it with the
 * authority key. Before this, the dashboard called a removed
 * `identity.signMessage` bridge and always failed with "Approval needs the
 * desktop app (identity signing)".
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const LiveRelay = require('../../services/LiveRelay');
const { createIdentity, pubkeysMatch } = require('../../functions/identity');
const { signMissionAcceptance } = require('../../functions/missionAcceptanceSign');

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

/** Same shape as main.js: sign only with a local identity matching `pubkey`. */
function shellSigner (identities) {
  return (message, pubkey) => {
    const id = identities.find((x) => pubkeysMatch(x.pubkey, pubkey));
    if (!id) return null;
    return signMissionAcceptance(id, message);
  };
}

async function claimedMission (mm, authority, claimant) {
  const m = await mm.createMission({
    title: 'Escort the hauler',
    type: 'fleet-action',
    reward: 0,
    createdBy: authority.pubkey,
    authorities: { keys: [authority.pubkey], threshold: 1 }
  });
  const app = await mm.applyToMission({ missionId: m.id, applicantId: claimant, message: 'on it' });
  await mm.decideApplication({ applicationId: app.id, officerId: authority.pubkey, decision: 'accept' });
  const claim = await mm.submitClaim({ missionId: m.id, claimantId: claimant, note: 'done' });
  return { m, claim };
}

test('desktop approval: the relay signs the acceptance with the local authority key', async () => {
  const publishing = createIdentity();
  const unlocked = createIdentity();
  const claimant = createIdentity().pubkey;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gc-mission-approve-'));
  const port = 25000 + Math.floor(Math.random() * 2000);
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
    const mm = service.missionManager;

    // No shell signer (e.g. a CLI relay): approval is refused, nothing completes.
    const first = await claimedMission(mm, unlocked, claimant);
    const refused = await request(port, 'POST', `${BASE}/claims/${first.claim.id}/validate`,
      { decision: 'approve', officerId: unlocked.pubkey });
    assert.notStrictEqual(refused.status, 200, JSON.stringify(refused.body));
    assert.match(JSON.stringify(refused.body), /authority signature/);
    assert.strictEqual(mm.getMission(first.m.id).status, 'assigned');

    // Desktop shell signer attached: the same request approves.
    service.setLocalAcceptanceSigner(shellSigner([unlocked, publishing]));
    const ok = await request(port, 'POST', `${BASE}/claims/${first.claim.id}/validate`,
      { decision: 'approve', officerId: unlocked.pubkey });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
    assert.strictEqual(mm.getMission(first.m.id).status, 'completed');

    // A mission whose authority is the publishing (.env) key also approves.
    const second = await claimedMission(mm, publishing, claimant);
    const ok2 = await request(port, 'POST', `${BASE}/claims/${second.claim.id}/validate`, { decision: 'approve' });
    assert.strictEqual(ok2.status, 200, JSON.stringify(ok2.body));
    assert.strictEqual(mm.getMission(second.m.id).status, 'completed');

    // A mission with a foreign authority is not signed by local keys.
    const stranger = createIdentity();
    const third = await claimedMission(mm, stranger, claimant);
    const refused2 = await request(port, 'POST', `${BASE}/claims/${third.claim.id}/validate`, { decision: 'approve' });
    assert.notStrictEqual(refused2.status, 200);
    assert.strictEqual(mm.getMission(third.m.id).status, 'assigned');
  } finally {
    await service.stop();
  }
});
