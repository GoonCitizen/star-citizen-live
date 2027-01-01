'use strict';

/**
 * Fake bitcoind for escrow payout tests: createmultisig / scantxoutset /
 * createpsbt / sendrawtransaction with real scripts and PSBTs (bitcoinjs), so
 * payouts can be signed, finalized and decoded without a node.
 */

const bitcoin = require('bitcoinjs-lib');

/** Fake bitcoind: createmultisig / scantxoutset / createpsbt / sendrawtransaction, with real scripts. */
function fakeRpc (state = {}) {
  state.calls = [];
  state.utxos = state.utxos || [];
  const net = bitcoin.networks.regtest;
  const rpc = async (method, params) => {
    state.calls.push({ method, params });
    switch (method) {
      case 'createmultisig': {
        const pubkeys = params[1].map((k) => Uint8Array.from(Buffer.from(k, 'hex')));
        const redeem = bitcoin.payments.p2ms({ m: params[0], pubkeys, network: net });
        const p2wsh = bitcoin.payments.p2wsh({ redeem, network: net });
        state.escrowScript = Buffer.from(p2wsh.output).toString('hex');
        return { address: p2wsh.address, redeemScript: Buffer.from(redeem.output).toString('hex') };
      }
      case 'scantxoutset': {
        const unspents = state.utxos.map((u) => Object.assign({ scriptPubKey: state.escrowScript }, u));
        return { unspents, total_amount: unspents.reduce((sum, u) => sum + u.amount, 0) };
      }
      case 'createpsbt': {
        const psbt = new bitcoin.Psbt({ network: net });
        for (const i of params[0]) psbt.addInput({ hash: i.txid, index: i.vout });
        for (const o of params[1]) {
          const [address, btc] = Object.entries(o)[0];
          psbt.addOutput({ address, value: BigInt(Math.round(btc * 1e8)) });
        }
        state.outputs = params[1];
        return psbt.toBase64();
      }
      case 'sendrawtransaction':
        state.broadcast = params[0];
        return bitcoin.Transaction.fromHex(params[0]).getId();
      default:
        throw new Error(`unexpected rpc: ${method}`);
    }
  };
  rpc.state = state;
  return rpc;
}

module.exports = { fakeRpc };
