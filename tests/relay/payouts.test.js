'use strict';

const test = require('node:test');
const assert = require('node:assert');

const MissionManager = require('../../services/MissionManager');
const PayoutManager = require('../../services/PayoutManager');
const { createIdentity, keyFromIdentity } = require('../../functions/identity');
const { FEDERATION_WITNESS } = require('@fabric/core/types/key').TAGS;
const bitcoin = require('bitcoinjs-lib');
const { fakeRpc } = require('./fixtures/fakeBitcoind');
const { signPayoutPsbtWithIdentity } = require('../../functions/escrowPayoutPsbt');

function sign (identity, message) {
  return keyFromIdentity(identity).signSchnorr(Buffer.from(message), FEDERATION_WITNESS).toString('hex');
}

/** A regtest P2WPKH address for an identity (where the pilot is paid). */
function addressOf (identity) {
  return bitcoin.payments.p2wpkh({
    pubkey: Uint8Array.from(Buffer.from(identity.pubkey, 'hex')),
    network: bitcoin.networks.regtest
  }).address;
}

/** Signer like the desktop's: signs only with the identities it holds. */
function signerFor (...identities) {
  return async (psbt, pubkey) => {
    const id = identities.find((x) => x.pubkey === pubkey);
    return id ? signPayoutPsbtWithIdentity(id, psbt, 'regtest') : null;
  };
}

test('mainnet escrow is refused without explicit override', () => {
  assert.throws(() => new PayoutManager({ network: 'mainnet', rpc: fakeRpc() }), /mainnet escrow is disabled/);
  assert.ok(new PayoutManager({ network: 'mainnet', allowMainnet: true, rpc: fakeRpc() }));
});

test('ledger mode records the obligation without an address', async () => {
  const creator = createIdentity();
  const pm = new PayoutManager({ network: 'regtest' }); // no rpc
  assert.strictEqual(pm.mode, 'ledger');
  const mm = new MissionManager({});
  const m = await mm.createMission({ title: 'IOU', createdBy: creator.pubkey, reward: 42000 });
  const escrow = await pm.createEscrow(m);
  assert.strictEqual(escrow.address, null);
  assert.strictEqual(escrow.amountSats, 42000);
  assert.strictEqual(escrow.status, 'unfunded');
  await assert.rejects(pm.buildPayout(escrow, 'bcrt1qsomewhere'), /ledger mode/);
});

test('full regtest flow: escrow -> fund -> accept -> PSBT -> broadcast', async () => {
  const creator = createIdentity();
  const cosigner = createIdentity();
  const pilot = createIdentity();

  const rpc = fakeRpc();
  const pm = new PayoutManager({ network: 'regtest', rpc, feeSats: 1000 });
  const mm = new MissionManager({});
  pm.attach(mm);

  // 1. Mission with 2-of-2 authorities and an escrow.
  const mission = await mm.createMission({
    title: 'Bounty: Kareah',
    createdBy: creator.pubkey,
    reward: 100000,
    authorities: { keys: [creator.pubkey, cosigner.pubkey], threshold: 2 }
  });
  mission.escrow = await pm.createEscrow(mission);
  mm.store.put('missions', mission.id, mission);
  assert.strictEqual(mission.escrow.status, 'unfunded');
  assert.match(mission.escrow.address, /^bcrt1q/);
  assert.strictEqual(mission.escrow.missionId, mission.id);
  assert.deepStrictEqual(rpc.state.calls[0], { method: 'createmultisig', params: [2, [creator.pubkey, cosigner.pubkey].sort(), 'bech32'] });

  // 2. Payout before funding/acceptance fails.
  await assert.rejects(pm.buildPayout(mission.escrow, 'bcrt1qpilot'), /not payable/);

  // Funding lands on the escrow address.
  // 100k for this mission plus 30k another mission with the same
  // authorities left on the shared escrow address.
  rpc.state.utxos = [{ txid: 'a'.repeat(64), vout: 0, amount: 0.001 }, { txid: 'b'.repeat(64), vout: 1, amount: 0.0003 }];
  const funding = await pm.checkFunding(mission.escrow);
  assert.strictEqual(funding.funded, true);
  assert.strictEqual(mission.escrow.status, 'funded');

  // 3. Lifecycle to accepted claim (k-of-n Schnorr acceptance).
  const app = await mm.applyToMission({ missionId: mission.id, applicantId: pilot.pubkey });
  await mm.decideApplication({ applicationId: app.id, officerId: creator.pubkey, decision: 'accept' });
  const claim = await mm.submitClaim({ missionId: mission.id, claimantId: pilot.pubkey });
  const message = mm.acceptanceMessage(mm.getMission(mission.id), claim);
  await mm.validateClaim({
    claimId: claim.id,
    decision: 'approve',
    signatures: { [creator.pubkey]: sign(creator, message), [cosigner.pubkey]: sign(cosigner, message) }
  });

  const stored = mm.getMission(mission.id);
  assert.strictEqual(stored.status, 'completed');
  assert.strictEqual(stored.escrow.status, 'payable', 'acceptance flips escrow to payable');
  assert.strictEqual(stored.escrow.payee, pilot.pubkey);

  // 4. Build the payout PSBT: only this mission's amount; the rest returns to the escrow.
  const pilotAddress = addressOf(pilot);
  const built = await pm.buildPayout(stored.escrow, pilotAddress);
  assert.strictEqual(built.payoutSats, 100000);
  assert.strictEqual(built.changeSats, 30000 - 1000);
  assert.deepStrictEqual(rpc.state.outputs, [{ [pilotAddress]: 0.001 }, { [stored.escrow.address]: 0.00029 }]);

  // 5. One authority signs: 1 of 2, nothing broadcast yet.
  let paid = null;
  pm.on('payout:paid', (p) => { paid = p; });
  const half = await pm.signPayout(stored.escrow, { signer: signerFor(creator) });
  assert.deepStrictEqual(half.signedBy, [creator.pubkey]);
  assert.strictEqual(half.signatures, 1);
  assert.strictEqual(half.txid, null);
  assert.strictEqual(stored.escrow.status, 'payable');

  // 6. The cosigner signs a copy on their own machine; merging it reaches 2-of-2 and broadcasts.
  const elsewhere = signPayoutPsbtWithIdentity(cosigner, half.psbt, 'regtest');
  assert.strictEqual(elsewhere.signed, 2);
  const result = await pm.signPayout(stored.escrow, { psbt: elsewhere.psbt });
  assert.strictEqual(result.signatures, 2);
  assert.match(result.txid, /^[0-9a-f]{64}$/);
  const tx = bitcoin.Transaction.fromHex(rpc.state.broadcast);
  assert.strictEqual(tx.ins.length, 2);
  assert.strictEqual(tx.ins[0].witness.length, 4, 'P2WSH 2-of-2 witness: empty, two signatures, script');
  assert.strictEqual(stored.escrow.status, 'paid');
  assert.strictEqual(stored.escrow.payoutTxid, result.txid);
  assert.ok(paid);

  // Audit chain (with the embedded acceptance authorization) still verifies.
  assert.strictEqual(mm.verifyAudit(), true);
});

test('escrow requires authority pubkeys', async () => {
  const pm = new PayoutManager({ network: 'regtest', rpc: fakeRpc() });
  await assert.rejects(pm.createEscrow({ id: 'x', reward: 1, authorities: null }), /no authorities/);
  await assert.rejects(pm.createEscrow({ id: 'x', reward: 1, authorities: { keys: ['nope'], threshold: 1 } }), /not a compressed/);
});

test('signPayout refuses when no local key is an escrow key', async () => {
  const creator = createIdentity();
  const pilot = createIdentity();
  const stranger = createIdentity();
  const rpc = fakeRpc();
  const pm = new PayoutManager({ network: 'regtest', rpc, feeSats: 500 });
  const mm = new MissionManager({});
  pm.attach(mm);
  const mission = await mm.createMission({ title: 'Solo', createdBy: creator.pubkey, reward: 20000 });
  mission.escrow = await pm.createEscrow(mission);
  mm.store.put('missions', mission.id, mission);
  rpc.state.utxos = [{ txid: 'c'.repeat(64), vout: 0, amount: 0.0002 }];
  const app = await mm.applyToMission({ missionId: mission.id, applicantId: pilot.pubkey });
  await mm.decideApplication({ applicationId: app.id, officerId: creator.pubkey, decision: 'accept' });
  const claim = await mm.submitClaim({ missionId: mission.id, claimantId: pilot.pubkey, payoutAddress: addressOf(pilot) });
  await mm.validateClaim({
    claimId: claim.id,
    decision: 'approve',
    signatures: { [creator.pubkey]: sign(creator, mm.acceptanceMessage(mm.getMission(mission.id), claim)) }
  });
  const stored = mm.getMission(mission.id);
  assert.strictEqual(stored.escrow.payeeAddress, addressOf(pilot), 'claimant payout address becomes the payee');
  const built = await pm.buildPayout(stored.escrow);
  assert.strictEqual(built.payoutSats, 20000 - 500, 'fee comes out of the payout when there is no surplus');
  const none = await pm.signPayout(stored.escrow, { signer: signerFor(stranger) });
  assert.strictEqual(none.signatures, 0);
  assert.strictEqual(none.txid, null);
  const done = await pm.signPayout(stored.escrow, { signer: signerFor(creator) });
  assert.match(done.txid, /^[0-9a-f]{64}$/);
});

test('submitClaim rejects a payout address that is not a Bitcoin address', async () => {
  const creator = createIdentity();
  const mm = new MissionManager({});
  const m = await mm.createMission({ title: 'Own', createdBy: creator.pubkey, reward: 1 });
  await assert.rejects(mm.submitClaim({ missionId: m.id, claimantId: creator.pubkey, payoutAddress: 'my wallet' }), /not a Bitcoin address/);
});

test('payouts.rpc accepts a bitcoind URL', async () => {
  const http = require('http');
  let seen = null;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen = { auth: req.headers.authorization, path: req.url, body: JSON.parse(body) };
      res.end(JSON.stringify({ result: { address: 'bcrt1qx', redeemScript: '00' }, error: null, id: seen.body.id }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const port = server.address().port;
    const pm = new PayoutManager({ network: 'regtest', rpc: `http://gc:p%40ss@127.0.0.1:${port}/wallet/escrow` });
    assert.strictEqual(pm.mode, 'bitcoin');
    const out = await pm.settings.rpc('createmultisig', [1, ['02' + '1'.repeat(64)], 'bech32']);
    assert.strictEqual(out.address, 'bcrt1qx');
    assert.strictEqual(seen.path, '/wallet/escrow');
    assert.strictEqual(seen.body.method, 'createmultisig');
    assert.strictEqual(seen.auth, 'Basic ' + Buffer.from('gc:p@ss').toString('base64'));
  } finally {
    server.close();
  }
});
