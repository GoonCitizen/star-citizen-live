'use strict';

/**
 * Peer document offers, on Hub's shared definition
 * (`@fabric/hub/functions/documentInventoryMarket`).
 *
 * The storage State is Hub's: the `documentoffers` map at Fabric path
 * `/collections/documentoffers`, keyed by `<documentId>:<peerKey>`. This
 * node keeps it in its register `Store` (same collection, same path). The
 * functions below keep their store-first call shape for existing callers:
 * they read the map from the store, let Hub compute the change, and apply
 * Hub's RFC 6902 operations with `store.put` / `store.del`.
 *
 * Local catalog remains `functions/localDocuments.js`.
 */

const market = require('@fabric/hub/functions/documentInventoryMarket');

const { COLLECTION } = market;

/**
 * The offers State map, read from a register Store.
 * @param {Object} store `{ all(name) }`
 * @returns {Object} map of offer id → row
 */
function offersMap (store) {
  if (!store || typeof store.all !== 'function') return {};
  const map = {};
  for (const row of store.all(COLLECTION)) {
    if (row && row.id) map[row.id] = row;
  }
  return map;
}

/**
 * Apply Hub's offer patch (`remove` / `add` at `/collections/documentoffers/<id>`).
 * @param {Object} store `{ put(name, id, rec), del(name, id) }`
 * @param {Array<Object>} patch
 */
function applyOffersPatch (store, patch) {
  const prefix = market.STATE_PATH + '/';
  for (const op of (Array.isArray(patch) ? patch : [])) {
    if (!op || typeof op.path !== 'string' || !op.path.startsWith(prefix)) continue;
    const id = op.path.slice(prefix.length).replace(/~1/g, '/').replace(/~0/g, '~');
    if (op.op === 'remove') store.del(COLLECTION, id);
    else if (op.op === 'add' || op.op === 'replace') store.put(COLLECTION, id, op.value);
  }
}

function list (store) {
  return market.listOffers(offersMap(store));
}

function replacePeerOffers (store, peer, items, opts = {}) {
  if (!store || typeof store.put !== 'function') return [];
  const patch = [];
  const saved = market.replacePeerOffers(offersMap(store), peer, items, Object.assign({}, opts, { patch }));
  applyOffersPatch(store, patch);
  return saved;
}

function offersForDocument (opts = {}) {
  const { store, ...rest } = opts;
  return market.offersForDocument(Object.assign({ map: offersMap(store) }, rest));
}

function remoteDocument (store, documentId, opts = {}) {
  return market.remoteDocument(offersMap(store), documentId, opts);
}

function mergeCatalog (localDocs, offers, opts = {}) {
  return market.mergeCatalog(localDocs, offers, Object.assign({ sortBy: 'created' }, opts));
}

module.exports = {
  COLLECTION,
  STATE_PATH: market.STATE_PATH,
  offersMap,
  applyOffersPatch,
  normalizeDocumentId: market.normalizeDocumentId,
  peerKeyFromHex: market.peerKeyFromHex,
  priceSats: market.priceSats,
  formatPrice: market.formatPrice,
  peerLabel: market.peerLabel,
  inventoryItemsFromLocal: market.inventoryItemsFromLocal,
  itemsFromInventoryMessage: market.itemsFromInventoryMessage,
  normalizeInventoryItem: market.normalizeInventoryItem,
  list,
  replacePeerOffers,
  localOffer: market.localOffer,
  sortOffersByPrice: market.sortOffersByPrice,
  offersForDocument,
  mergeCatalog,
  omitPrivateMarketFields: market.omitPrivateMarketFields,
  remoteDocument,
  replyInventory: market.replyInventory,
  requestConnectedInventories: market.requestConnectedInventories
};
