'use strict';

/**
 * Mission escrow payout PSBTs (P2WSH k-of-n over the mission authorities'
 * identity keys).
 *
 * bitcoind `createpsbt` leaves inputs bare; {@link preparePayoutPsbt} adds
 * each input's `witnessUtxo` and the escrow's `witnessScript` so a key holder
 * can sign. {@link signPayoutPsbt} signs every input with one private key
 * (main process only); {@link finalizePayoutPsbt} returns the transaction hex
 * once `threshold` authorities have signed.
 */

const bitcoin = require('bitcoinjs-lib');
const ecc = require('tiny-secp256k1');
const { ECPairFactory } = require('ecpair');

const ECPair = ECPairFactory(ecc);
bitcoin.initEccLib(ecc);

const SATS_PER_BTC = 100000000;

/**
 * @param {string} name regtest | signet | testnet | testnet4 | testnet5 | mainnet
 * @returns {Object} bitcoinjs network
 */
function networkFor (name) {
  const n = String(name || 'regtest').toLowerCase();
  if (n === 'regtest') return bitcoin.networks.regtest;
  if (n === 'mainnet' || n === 'bitcoin' || n === 'main') return bitcoin.networks.bitcoin;
  return bitcoin.networks.testnet;
}

function hexBytes (hex) {
  return Uint8Array.from(Buffer.from(String(hex || ''), 'hex'));
}

/**
 * Add witness data to a bare payout PSBT.
 * @param {Object} opts
 * @param {string} opts.psbt Base64 PSBT from `createpsbt`.
 * @param {Array<Object>} opts.utxos Escrow UTXOs `{ txid, vout, amountSats, scriptPubKey }`.
 * @param {string} opts.redeemScript Escrow witness script (hex, from `createmultisig`).
 * @param {string} [opts.network]
 * @returns {string} Base64 PSBT
 */
function preparePayoutPsbt ({ psbt, utxos, redeemScript, network }) {
  if (!redeemScript) throw new Error('escrow has no redeem script');
  const net = networkFor(network);
  const p = bitcoin.Psbt.fromBase64(String(psbt), { network: net });
  const witnessScript = hexBytes(redeemScript);
  const script = bitcoin.payments.p2wsh({ redeem: { output: witnessScript }, network: net }).output;
  p.txInputs.forEach((input, i) => {
    const txid = Buffer.from(input.hash).reverse().toString('hex');
    const u = (utxos || []).find((x) => x.txid === txid && Number(x.vout) === input.index);
    if (!u) throw new Error(`no escrow UTXO for input ${txid}:${input.index}`);
    if (u.scriptPubKey && Buffer.from(script).toString('hex') !== String(u.scriptPubKey).toLowerCase()) {
      throw new Error(`input ${txid}:${input.index} is not the escrow address`);
    }
    const update = {};
    if (!p.data.inputs[i].witnessUtxo) update.witnessUtxo = { script, value: BigInt(u.amountSats) };
    if (!p.data.inputs[i].witnessScript) update.witnessScript = witnessScript;
    if (Object.keys(update).length) p.updateInput(i, update);
  });
  return p.toBase64();
}

/**
 * Sign every input this key belongs to.
 * @param {string} psbt Base64 PSBT (prepared).
 * @param {Uint8Array} privateKey 32-byte secp256k1 private key.
 * @param {string} [network]
 * @returns {{ psbt: string, pubkey: string, signed: number }}
 */
function signPayoutPsbt (psbt, privateKey, network) {
  const net = networkFor(network);
  const p = bitcoin.Psbt.fromBase64(String(psbt), { network: net });
  const pair = ECPair.fromPrivateKey(Uint8Array.from(privateKey), { network: net });
  const pubkey = Buffer.from(pair.publicKey).toString('hex');
  let signed = 0;
  p.data.inputs.forEach((input, i) => {
    const ws = input.witnessScript ? Buffer.from(input.witnessScript).toString('hex') : '';
    if (!ws.includes(pubkey)) return;
    const already = (input.partialSig || []).some((s) => Buffer.from(s.pubkey).toString('hex') === pubkey);
    if (already) return;
    p.signInput(i, pair);
    signed++;
  });
  return { psbt: p.toBase64(), pubkey, signed };
}

/**
 * Sign with a Fabric identity's key (the key mission authorities are named by).
 * @param {Object} identity Unlocked identity (`xprv`).
 * @param {string} psbt
 * @param {string} [network]
 * @returns {{ psbt: string, pubkey: string, signed: number }}
 */
function signPayoutPsbtWithIdentity (identity, psbt, network) {
  const { keyFromIdentity } = require('./identity');
  const key = keyFromIdentity(identity);
  if (!key || !key.private) throw new Error('identity has no private key');
  return signPayoutPsbt(psbt, key.private, network);
}

/**
 * Merge partial signatures from another copy of the same PSBT.
 * @param {string} a Base64 PSBT
 * @param {string} b Base64 PSBT
 * @param {string} [network]
 * @returns {string}
 */
function combinePayoutPsbts (a, b, network) {
  const net = networkFor(network);
  const p = bitcoin.Psbt.fromBase64(String(a), { network: net });
  p.combine(bitcoin.Psbt.fromBase64(String(b), { network: net }));
  return p.toBase64();
}

/**
 * Fewest signatures on any input.
 * @param {string} psbt
 * @param {string} [network]
 * @returns {number}
 */
function payoutSignatureCount (psbt, network) {
  const p = bitcoin.Psbt.fromBase64(String(psbt), { network: networkFor(network) });
  if (!p.data.inputs.length) return 0;
  return Math.min(...p.data.inputs.map((x) => (x.partialSig || []).length));
}

/**
 * Finalize and extract when every input has `threshold` signatures.
 * @param {string} psbt
 * @param {number} threshold
 * @param {string} [network]
 * @returns {{ complete: boolean, signatures: number, txHex: string|null, txid: string|null }}
 */
function finalizePayoutPsbt (psbt, threshold, network) {
  const net = networkFor(network);
  const p = bitcoin.Psbt.fromBase64(String(psbt), { network: net });
  const signatures = p.data.inputs.length
    ? Math.min(...p.data.inputs.map((x) => (x.partialSig || []).length))
    : 0;
  if (signatures < (Number(threshold) || 1)) return { complete: false, signatures, txHex: null, txid: null };
  p.finalizeAllInputs();
  const tx = p.extractTransaction();
  return { complete: true, signatures, txHex: tx.toHex(), txid: tx.getId() };
}

module.exports = {
  SATS_PER_BTC,
  networkFor,
  preparePayoutPsbt,
  signPayoutPsbt,
  signPayoutPsbtWithIdentity,
  combinePayoutPsbts,
  payoutSignatureCount,
  finalizePayoutPsbt
};
