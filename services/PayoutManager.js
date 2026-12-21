'use strict';

/**
 * PayoutManager — Bitcoin-unlocked mission rewards.
 *
 * A mission's reward can be escrowed on-chain in a k-of-n multisig address
 * built from the mission's AUTHORITY pubkeys (the same keys whose Schnorr
 * signatures accept the completion claim). Flow:
 *
 *   1. createEscrow(mission)   -> k-of-n P2WSH address (bitcoind createmultisig)
 *   2. (creator funds address) -> checkFunding() confirms via scantxoutset
 *   3. claim accepted (k-of-n Schnorr on the acceptance message, MissionManager)
 *      -> 'payout:unlocked' -> escrow status 'payable'
 *   4. buildPayout()           -> PSBT paying the claimant (authorities sign
 *                                 with their own wallets — keys never touch
 *                                 the server)
 *   5. broadcastPayout(hex)    -> sendrawtransaction
 *
 * Modes:
 *   - LEDGER (no rpc): the obligation + authorization are recorded and
 *     auditable; settlement happens out-of-band.
 *   - BITCOIN (rpc provided): full on-chain flow. Mainnet is refused unless
 *     `allowMainnet: true` — regtest/signet first, by decision.
 *
 * `rpc` is any `(method, params) => Promise<result>` — on goon.vc it wraps
 * the Hub's managed bitcoind (`@fabric/core` Bitcoin `_makeRPCRequest`).
 */

const EventEmitter = require('events');
const { bitcoinRpcClient } = require('../functions/bitcoinRpcClient');
const {
  preparePayoutPsbt,
  combinePayoutPsbts,
  finalizePayoutPsbt
} = require('../functions/escrowPayoutPsbt');

const SATS_PER_BTC = 100000000;
/** Below this a change output is not worth creating; it goes to the payee. */
const DUST_SATS = 546;
const PUBKEY_RE = /^0[23][0-9a-f]{64}$/;

class PayoutManager extends EventEmitter {
  constructor (settings = {}) {
    super();
    this.settings = Object.assign({
      network: 'regtest',      // regtest | signet | testnet | testnet5 | mainnet
      allowMainnet: false,
      rpc: null,               // async (method, params) => result
      feeSats: 500
    }, settings);

    // A URL / { url, cookieFile } config becomes a JSON-RPC client.
    this.settings.rpc = bitcoinRpcClient(this.settings.rpc);

    if (this.settings.network === 'mainnet' && !this.settings.allowMainnet) {
      throw new Error('mainnet escrow is disabled until the flow is proven (set allowMainnet to override)');
    }
  }

  get mode () { return typeof this.settings.rpc === 'function' ? 'bitcoin' : 'ledger'; }

  /**
   * Subscribe to a MissionManager: accepted claims flip escrow to 'payable'.
   * @param {Object} missionManager
   * @param {Object} [hooks]
   * @param {Function} [hooks.resolveGroupWallet] `(groupId) => { address }|null`
   */
  attach (missionManager, hooks = {}) {
    const resolveGroupWallet = typeof hooks.resolveGroupWallet === 'function'
      ? hooks.resolveGroupWallet
      : (typeof this.settings.resolveGroupWallet === 'function' ? this.settings.resolveGroupWallet : null);
    missionManager.on('payout:unlocked', ({ mission, claim, validation }) => {
      const escrow = mission.escrow;
      if (!escrow) return;
      escrow.status = 'payable';
      escrow.missionId = escrow.missionId || mission.id;
      escrow.claimId = claim.id;
      escrow.unlockedAt = validation.validatedAt;
      const groupId = claim && claim.completionGroupId ? String(claim.completionGroupId) : null;
      if (groupId && resolveGroupWallet) {
        try {
          const wallet = resolveGroupWallet(groupId);
          const address = wallet && wallet.address ? String(wallet.address) : null;
          escrow.payeeKind = 'group';
          escrow.payee = groupId;
          escrow.payeeAddress = address;
          escrow.completionGroupId = groupId;
        } catch (e) {
          escrow.payeeKind = 'group';
          escrow.payee = groupId;
          escrow.payeeAddress = null;
          escrow.completionGroupId = groupId;
          escrow.payeeError = (e && e.message) || String(e);
        }
      } else {
        escrow.payeeKind = 'individual';
        escrow.payee = claim.claimantId;
        escrow.payeeAddress = (claim && claim.payoutAddress) || escrow.payeeAddress || null;
        escrow.completionGroupId = null;
      }
      missionManager.store.put('missions', mission.id, mission);
      this.emit('payout:payable', { missionId: mission.id, escrow });
    });
    return this;
  }

  /**
   * Create the escrow record for a mission from its authorities set.
   * BITCOIN mode derives a k-of-n P2WSH address; LEDGER mode records the
   * obligation only.
   * @param {Object} mission Mission with `authorities: { keys, threshold }`.
   * @param {Number} [amountSats] Escrow amount (defaults to mission.reward).
   * @returns {Object} Escrow record (also assigned to mission.escrow by caller).
   */
  async createEscrow (mission, amountSats) {
    const auth = mission.authorities;
    if (!auth || !Array.isArray(auth.keys) || !auth.keys.length) {
      throw new Error('mission has no authorities to escrow against');
    }
    for (const k of auth.keys) {
      if (!PUBKEY_RE.test(k)) throw new Error(`authority key is not a compressed secp256k1 pubkey: ${k}`);
    }
    const sats = Number(amountSats != null ? amountSats : mission.reward) || 0;
    const base = {
      missionId: mission.id || null,
      network: this.settings.network,
      mode: this.mode,
      amountSats: sats,
      threshold: auth.threshold || 1,
      keys: [...auth.keys].sort(),
      status: 'unfunded',
      createdAt: new Date().toISOString()
    };

    if (this.mode === 'ledger') {
      return Object.assign(base, { address: null, note: 'ledger-only obligation; settle out-of-band' });
    }

    // k-of-n P2WSH via bitcoind. Sorted keys => deterministic address.
    const result = await this.settings.rpc('createmultisig', [base.threshold, base.keys, 'bech32']);
    return Object.assign(base, {
      address: result.address,
      redeemScript: result.redeemScript,
      descriptor: result.descriptor || null
    });
  }

  /**
   * Scan an arbitrary address for UTXOs (scantxoutset — no wallet import).
   * @param {string} address
   * @returns {Object} `{ balanceSats, utxos, history }` plus optional `note`
   */
  async scanAddress (address) {
    const addr = String(address || '').trim();
    if (!addr) throw new Error('address required');
    if (this.mode === 'ledger') {
      return { balanceSats: 0, utxos: [], history: [], note: 'ledger mode' };
    }
    const scan = await this.settings.rpc('scantxoutset', ['start', [`addr(${addr})`]]);
    const utxos = ((scan && scan.unspents) || []).map((u) => ({
      txid: u.txid,
      vout: u.vout,
      amountSats: Math.round((Number(u.amount) || 0) * SATS_PER_BTC),
      height: u.height != null ? Number(u.height) : null,
      scriptPubKey: u.scriptPubKey || null
    }));
    const balanceSats = Math.round(((scan && scan.total_amount) || 0) * SATS_PER_BTC);
    // scantxoutset has no spent history — surface UTXOs as receive history.
    const history = utxos.map((u) => ({
      txid: u.txid,
      vout: u.vout,
      amountSats: u.amountSats,
      height: u.height,
      status: 'unspent'
    }));
    return { balanceSats, utxos, history };
  }

  /**
   * Check whether the escrow address holds at least the escrow amount.
   * Uses scantxoutset (no wallet import needed).
   * @returns {{ funded, totalSats, utxos }}
   */
  async checkFunding (escrow) {
    if (this.mode === 'ledger') return { funded: false, totalSats: 0, utxos: [], note: 'ledger mode' };
    if (!escrow || !escrow.address) throw new Error('escrow has no address');
    const scan = await this.scanAddress(escrow.address);
    const utxos = scan.utxos || [];
    const totalSats = scan.balanceSats || 0;
    const funded = totalSats >= (escrow.amountSats || 0) && totalSats > 0;
    if (funded && escrow.status === 'unfunded') {
      escrow.status = 'funded';
      escrow.fundedAt = new Date().toISOString();
      escrow.fundedSats = totalSats;
    }
    return { funded, totalSats, utxos };
  }

  /**
   * Build the payout PSBT: escrow UTXOs -> payee address (minus fee).
   * The mission's authorities sign it with their own wallets
   * (walletprocesspsbt / HWW / Sparrow), then broadcastPayout() sends it.
   * @param {Object} escrow Funded, payable escrow.
   * @param {String} toAddress Claimant payout address.
   * @returns {{ psbt, inputSats, payoutSats, toAddress }}
   */
  async buildPayout (escrow, toAddress) {
    if (this.mode === 'ledger') throw new Error('ledger mode has no on-chain payout');
    const dest = toAddress || (escrow && escrow.payeeAddress) || null;
    if (!dest) throw new Error('toAddress required');
    if (escrow.status !== 'payable') throw new Error(`escrow is ${escrow.status}, not payable (claim must be accepted first)`);

    const { utxos, totalSats } = await this.checkFunding(escrow);
    if (!utxos.length) throw new Error('escrow address has no UTXOs');
    const fee = this.settings.feeSats || 500;
    // Missions with the same authorities share one escrow address, so pay
    // only this mission's amount and return the rest to the escrow.
    const owed = Number(escrow.amountSats) > 0 ? Number(escrow.amountSats) : totalSats;
    let payoutSats = Math.min(owed, totalSats - fee);
    let changeSats = totalSats - fee - payoutSats;
    if (changeSats > 0 && changeSats < DUST_SATS) {
      payoutSats += changeSats;
      changeSats = 0;
    }
    if (payoutSats <= 0) throw new Error('escrow balance does not cover the fee');

    const inputs = utxos.map((u) => ({ txid: u.txid, vout: u.vout }));
    const outputs = [{ [dest]: payoutSats / SATS_PER_BTC }];
    if (changeSats > 0) outputs.push({ [escrow.address]: changeSats / SATS_PER_BTC });
    const bare = await this.settings.rpc('createpsbt', [inputs, outputs]);
    // Add witnessUtxo + witnessScript so authority keys can sign in place.
    const psbt = escrow.redeemScript
      ? preparePayoutPsbt({ psbt: bare, utxos, redeemScript: escrow.redeemScript, network: escrow.network || this.settings.network })
      : bare;
    escrow.payoutPsbt = psbt;
    escrow.payoutAddress = dest;
    return { psbt, inputSats: totalSats, payoutSats, changeSats, toAddress: dest, redeemScript: escrow.redeemScript, payeeKind: escrow.payeeKind || 'individual' };
  }

  /**
   * Add authority signatures to the payout PSBT and broadcast it once the
   * escrow threshold is met.
   * @param {Object} escrow Payable escrow with a built `payoutPsbt`.
   * @param {Object} [opts]
   * @param {Function} [opts.signer] `(psbtBase64, pubkey) => { psbt }|null` — signs
   *   with a local authority key (keys never reach this service).
   * @param {string} [opts.psbt] A copy signed elsewhere, merged in.
   * @returns {Promise<Object>} `{ psbt, signatures, threshold, signedBy, txid }`
   */
  async signPayout (escrow, opts = {}) {
    if (this.mode === 'ledger') throw new Error('ledger mode has no on-chain payout');
    if (!escrow || escrow.status !== 'payable') {
      throw new Error(`escrow is ${escrow && escrow.status}, not payable`);
    }
    if (!escrow.payoutPsbt) throw new Error('build the payout first');
    const network = escrow.network || this.settings.network;
    let psbt = escrow.payoutPsbt;
    if (opts.psbt) psbt = combinePayoutPsbts(psbt, opts.psbt, network);
    const signedBy = [];
    if (typeof opts.signer === 'function') {
      for (const key of escrow.keys || []) {
        const out = await opts.signer(psbt, key);
        if (out && out.psbt && out.signed) {
          psbt = out.psbt;
          signedBy.push(key);
        }
      }
    }
    escrow.payoutPsbt = psbt;
    const threshold = escrow.threshold || 1;
    const done = finalizePayoutPsbt(psbt, threshold, network);
    if (!done.complete) {
      return { psbt, signatures: done.signatures, threshold, signedBy, txid: null };
    }
    const { txid } = await this.broadcastPayout(escrow, done.txHex);
    return { psbt, signatures: done.signatures, threshold, signedBy, txid };
  }

  /**
   * Broadcast the authority-signed payout transaction.
   * @param {Object} escrow Escrow record (status flips to 'paid').
   * @param {String} signedTxHex Fully signed raw transaction hex.
   * @returns {{ txid }}
   */
  async broadcastPayout (escrow, signedTxHex) {
    if (this.mode === 'ledger') throw new Error('ledger mode has no on-chain payout');
    if (!signedTxHex) throw new Error('signedTxHex required');
    const txid = await this.settings.rpc('sendrawtransaction', [signedTxHex]);
    escrow.status = 'paid';
    escrow.paidAt = new Date().toISOString();
    escrow.payoutTxid = txid;
    this.emit('payout:paid', { escrow, txid });
    return { txid };
  }
}

module.exports = PayoutManager;
