'use strict';

/**
 * The personal wallet of the unlocked identity, watched through this node's
 * `/bitcoin/*` proxy. Shared by the wallet page and the identity flyout.
 */

const BASE = '/services/star-citizen/bitcoin';

/**
 * Public wallet keys of the unlocked identity, from the desktop shell.
 * @returns {Promise<{ xpub: string, standardXpub: string }|null>}
 */
async function readWalletKeys () {
  const bridge = (typeof window !== 'undefined' && window.electronAPI && window.electronAPI.identity) || null;
  if (!bridge || typeof bridge.get !== 'function') return null;
  try {
    const summary = await bridge.get();
    const wallet = summary && summary.unlocked && summary.wallet;
    if (!wallet || !wallet.segwit || !wallet.segwit.xpub) return null;
    return {
      xpub: String(wallet.segwit.xpub).trim(),
      standardXpub: (wallet.standard && wallet.standard.xpub) || ''
    };
  } catch (_) {
    return null;
  }
}

function walletQuery (keys) {
  const q = `xpub=${encodeURIComponent(keys.xpub)}`;
  return keys.standardXpub ? `${q}&standardXpub=${encodeURIComponent(keys.standardXpub)}` : q;
}

function pickBalanceSats (summary) {
  if (!summary || typeof summary !== 'object') return null;
  const raw = summary.wallet || summary.data || summary;
  if (raw.balanceSats != null) return Number(raw.balanceSats);
  if (raw.confirmedSats != null) return Number(raw.confirmedSats);
  if (raw.balance != null && Number.isFinite(Number(raw.balance))) {
    return Math.round(Number(raw.balance) * 1e8);
  }
  if (raw.summary && raw.summary.trusted != null) {
    return Math.round(Number(raw.summary.trusted) * 1e8);
  }
  return null;
}

/**
 * @returns {Promise<number|null>} Sats, or null when the balance cannot be read now.
 */
async function fetchBalanceSats () {
  const keys = await readWalletKeys();
  if (!keys) return null;
  try {
    const res = await fetch(`${BASE}/wallet?${walletQuery(keys)}`);
    if (!res.ok) return null;
    const json = await res.json();
    const sats = pickBalanceSats(json.data || json);
    return Number.isFinite(sats) ? sats : null;
  } catch (_) {
    return null;
  }
}

module.exports = { BASE, readWalletKeys, walletQuery, pickBalanceSats, fetchBalanceSats };
