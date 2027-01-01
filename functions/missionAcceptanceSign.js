'use strict';

/**
 * Sign a mission acceptance message (`MissionManager#acceptanceMessage`) the
 * way `Group#verifyMultiSignature` checks it: BIP340 over the message bytes
 * under core's federation-witness tag.
 * @module functions/missionAcceptanceSign
 */

const Key = require('@fabric/core/types/key');
const { keyFromIdentity } = require('./identity');

const ACCEPTANCE_TAG = Key.TAGS.FEDERATION_WITNESS;

/**
 * @param {object} identity Unlocked identity (xprv / mnemonic) or a Key
 * @param {string} message Canonical acceptance message
 * @returns {{ pubkey: string, signature: string }}
 */
function signMissionAcceptance (identity, message) {
  if (typeof message !== 'string' || !message) throw new Error('acceptance message required');
  const key = identity && typeof identity.signSchnorr === 'function' ? identity : keyFromIdentity(identity);
  const signature = key.signSchnorr(Buffer.from(message, 'utf8'), ACCEPTANCE_TAG);
  return { pubkey: key.pubkey, signature: Buffer.from(signature).toString('hex') };
}

module.exports = { ACCEPTANCE_TAG, signMissionAcceptance };
