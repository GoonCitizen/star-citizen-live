'use strict';

/**
 * Publish GoonCitizen CONTRACT_PUBLISH to playnet peers, then optionally Accept on a Hub.
 *
 * Canonical location: star-citizen-live (this repo). Hub may ship a thin overlay
 * that shells here — prefer running from this tree.
 *
 * Usage:
 *   npm run playnet:deploy-gooncitizen -- [--accept] [--production] [--hub <url>] [peer…]
 *   npm run publish:gooncitizen -- …   (alias)
 *
 * Env:
 *   FABRIC_XPRV                 preferred operator key (same across Fabric suite)
 *   FABRIC_SEED                 raw BIP32 seed hex (legacy: mnemonic or xprv string)
 *   FABRIC_MNEMONIC             BIP39 phrase
 *   FABRIC_HUB_RPC_URL          default http://127.0.0.1:8080
 *   FABRIC_HUB_ADMIN_TOKEN      optional --accept fallback (else mint from operator key / ~/.fabric/hub-admin-token)
 *   FABRIC_PLAYNET_PEERS
 *   FABRIC_PLAYNET_PRODUCTION=1   same as --production (hub.fabric.pub + relay.goon.vc)
 */

const path = require('path');
const Message = require('@fabric/core/types/message');
const Peer = require('@fabric/core/types/peer');
const {
  gooncitizenContractDefinition,
  gooncitizenContractId
} = require('../contracts/gooncitizen');
const {
  loadPeerKeySettings,
  listAcceptAdminTokenCandidates,
  classifyPlaynetPosture,
  planLocalHubRegistryTakeover,
  assertLocalRegistryTakeoverSafe,
  preflightOperatorAlignment,
  acceptTrackedWithTokenCascade,
  hubRpcBase,
  productionPlaynetTarget,
  playnetRegistryProblems,
  LOCAL_HUB_HTTP_DEFAULT,
  LOCAL_HUB_PEER_DEFAULT,
  hubRpc,
  playnetPeers,
  waitForPeerConnections
} = require('../functions/playnetDeploy');
const {
  loadRepoDotEnv,
  loadFabricHomeEnv
} = require('../functions/fabricEnvIdentity');

loadRepoDotEnv();
loadFabricHomeEnv();

function printHelp () {
  console.log(`Usage:
  npm run playnet:deploy-gooncitizen -- [--accept] [--hub <url>] [--production] [--hold-ms <n>] [peer…]

  --accept           Call AcceptTrackedApplicationContract after publish
  --hub <url>        Hub HTTP base (default FABRIC_HUB_RPC_URL / http://127.0.0.1:8080)
  --production       Target https://hub.fabric.pub and hub.fabric.pub:7777,relay.goon.vc:7777
                     Local machine uses the same FABRIC_XPRV config as Hub (operator publish).
  --local-registry   Local Hub takes over as playnet registry: Accept only on loopback
                     Hub HTTP; Fabric peers prefer 127.0.0.1:7777 and omit hub.fabric.pub.
  --hold-ms <n>      Keep peer up after publish (default 4000)
  --check-only       Skip publish; only print contract id + ListTracked status
  --adversary        Mark posture adversarial (does not change targets; for probes/CI)

Env: FABRIC_XPRV (preferred), FABRIC_SEED / FABRIC_MNEMONIC. --accept tries Hub
     admin tokens in order: FABRIC_HUB_ADMIN_TOKEN / ~/.fabric/hub-admin-token,
     then mint from operator FABRIC_XPRV (same key as Hub _rootKey when aligned).
     FABRIC_PLAYNET_PEERS, FABRIC_PLAYNET_PRODUCTION=1
`);
}

async function listTracked (baseUrl) {
  try {
    return await hubRpc('ListTrackedApplicationContracts', {}, { baseUrl });
  } catch (e) {
    return { error: e.message || String(e) };
  }
}

function summarizeTracked (list, contractId) {
  const pending = (list && list.pending) || (list && list.result && list.result.pending) || [];
  const accepted = (list && list.accepted) || (list && list.result && list.result.accepted) || [];
  const hitAccepted = accepted.find((e) => e && String(e.contractId || e.id || '') === contractId) || null;
  const hitPending = pending.find((e) => e && String(e.contractId || e.id || '') === contractId) || null;
  const hit = hitAccepted || hitPending;
  return {
    pendingCount: Array.isArray(pending) ? pending.length : null,
    acceptedCount: Array.isArray(accepted) ? accepted.length : null,
    entry: hit,
    status: hitAccepted ? 'accepted' : (hitPending ? 'pending' : 'missing')
  };
}

async function readJson (url, body) {
  const res = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json', Accept: 'application/json' } : { Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000)
  });
  if (!res.ok) throw new Error(`${url} HTTP ${res.status}`);
  return res.json();
}

/**
 * hub.fabric.pub and hub.goon.vc as registries. A split here is not a launch.
 * @returns {Promise<string[]>}
 */
async function productionRegistryProblems () {
  const origins = [
    ['hub.fabric.pub', 'https://hub.fabric.pub'],
    ['hub.goon.vc', 'https://hub.goon.vc']
  ];
  const hubs = [];
  for (const [name, origin] of origins) {
    try {
      const [att, btc, block1] = await Promise.all([
        readJson(`${origin}/services/peering/attestation`),
        readJson(`${origin}/services/bitcoin`),
        readJson(`${origin}/services/bitcoin`, { jsonrpc: '2.0', id: 1, method: 'getblockhash', params: [1] })
      ]);
      const claim = att.claim || {};
      hubs.push({
        name,
        pubkey: att.issuer && att.issuer.publicKeyHex,
        federationPubkey: claim.federationPubkey,
        block1: block1 && block1.result
      });
    } catch (err) {
      hubs.push({ name, error: err.message || String(err) });
    }
  }
  const problems = playnetRegistryProblems(hubs);
  for (const hub of hubs) {
    if (hub.error) problems.push(`${hub.name} registry check failed: ${hub.error}`);
  }
  return problems;
}

function loadContract () {
  const contractId = gooncitizenContractId();
  const definition = gooncitizenContractDefinition();
  return {
    source: path.join(__dirname, '..', 'contracts', 'gooncitizen.js'),
    contractId,
    definition
  };
}

async function main () {
  const argv = process.argv.slice(2);
  if (argv.includes('-h') || argv.includes('--help')) {
    printHelp();
    process.exit(0);
  }

  let doAccept = false;
  let checkOnly = false;
  let localRegistry = process.env.FABRIC_PLAYNET_LOCAL_REGISTRY === '1' ||
    process.env.FABRIC_PLAYNET_LOCAL_REGISTRY === 'true';
  let production = process.env.FABRIC_PLAYNET_PRODUCTION === '1' ||
    process.env.FABRIC_PLAYNET_PRODUCTION === 'true';
  let hubUrl = hubRpcBase();
  let holdMs = Number(process.env.FABRIC_DEPLOY_HOLD_MS || 4000);
  const positional = [];

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--accept') doAccept = true;
    else if (a === '--check-only') checkOnly = true;
    else if (a === '--production') production = true;
    else if (a === '--local-registry') localRegistry = true;
    else if (a === '--adversary') { /* classified via classifyPlaynetPosture(argv) */ }
    else if (a === '--hub') hubUrl = String(argv[++i] || '').replace(/\/$/, '');
    else if (a === '--hold-ms') holdMs = Number(argv[++i] || holdMs);
    else if (!a.startsWith('-')) positional.push(a);
    else {
      console.error('Unknown flag:', a);
      printHelp();
      process.exit(1);
    }
  }

  let registryPlan = null;
  if (localRegistry) {
    registryPlan = planLocalHubRegistryTakeover({
      argv,
      hubUrl: (hubUrl && hubUrl !== hubRpcBase()) ? hubUrl : LOCAL_HUB_HTTP_DEFAULT,
      localPeer: LOCAL_HUB_PEER_DEFAULT,
      includeRelay: true,
      extraPeers: positional
    });
    assertLocalRegistryTakeoverSafe(registryPlan);
    hubUrl = registryPlan.registryHubUrl;
    if (!positional.length) positional.push(...registryPlan.fabricPeers);
    console.log('[playnet:deploy] local-registry takeover', {
      hub: registryPlan.registryHubUrl,
      peers: registryPlan.fabricPeers,
      acceptAllowed: registryPlan.accept.allowed,
      steps: registryPlan.steps.length
    });
  } else if (production) {
    const prod = productionPlaynetTarget();
    if (!process.env.FABRIC_HUB_RPC_URL && !process.env.FABRIC_HUB_URL &&
        hubUrl === hubRpcBase()) {
      hubUrl = prod.hubUrl;
    }
    if (!positional.length && !process.env.FABRIC_PLAYNET_PEERS &&
        !process.env.FABRIC_FLUSH_PEERS) {
      positional.push(...prod.peers);
    }
  }

  const peers = playnetPeers(positional);
  const posture = classifyPlaynetPosture({
    argv,
    script: 'deploy',
    peers,
    httpTarget: hubUrl
  });
  console.log('[playnet:deploy] posture', {
    posture: posture.posture,
    treatAsOperatorPublish: posture.treatAsOperatorPublish,
    treatAsAdversary: posture.treatAsAdversary,
    reasons: posture.reasons
  });
  if (posture.posture === 'ambiguous') {
    console.warn('[playnet:deploy] ambiguous posture — treating as operator publish (local config = production publisher)');
  }
  if (posture.treatAsAdversary && !posture.treatAsOperatorPublish) {
    throw new Error('Refusing deploy in adversary posture. Drop --adversary / ADV_PRODUCTION, or use scripts/adversary-local-probe.js');
  }
  if (localRegistry && registryPlan) {
    assertLocalRegistryTakeoverSafe(Object.assign({}, registryPlan, { posture }));
  }

  let registryProblems = [];
  if (production) {
    registryProblems = await productionRegistryProblems();
    if (registryProblems.length) {
      console.error('[playnet:deploy] public Hubs are not one registry:');
      for (const problem of registryProblems) console.error('[playnet:deploy]  - ' + problem);
    }
  }

  const gc = loadContract();
  console.log('[playnet:deploy] GoonCitizen', {
    source: gc.source,
    contractId: gc.contractId,
    name: gc.definition && gc.definition.name,
    version: gc.definition && gc.definition.version
  });

  const before = await listTracked(hubUrl);
  console.log('[playnet:deploy] tracked before', summarizeTracked(before, gc.contractId));

  if (checkOnly) {
    process.exit(registryProblems.length ? 1 : 0);
  }
  if (registryProblems.length) {
    throw new Error('refusing to publish on a split playnet');
  }

  const peerKey = loadPeerKeySettings();
  if (!peerKey) {
    throw new Error('FABRIC_XPRV (preferred) or FABRIC_SEED / FABRIC_MNEMONIC required');
  }

  const alignment = await preflightOperatorAlignment(peerKey, { baseUrl: hubUrl });
  console.log('[playnet:deploy] operator alignment', {
    aligned: alignment.aligned,
    known: alignment.known,
    local: alignment.localPubkeyPrefix,
    hub: alignment.hubPubkeyPrefix,
    error: alignment.error || undefined
  });
  if (alignment.known && !alignment.aligned) {
    console.warn('[playnet:deploy] local FABRIC_XPRV pubkey ≠ Hub network identity — Accept will try stored Hub admin token before mint');
  }

  const peer = new Peer({
    listen: false,
    networking: true,
    peers,
    key: peerKey,
    peersDb: null
  });
  peer.on('error', (err) => console.error('[playnet:deploy] peer error', err && err.message ? err.message : err));
  peer.on('warning', (w) => console.warn('[playnet:deploy] warning', w));

  await peer.start();
  console.log('[playnet:deploy] local pubkey', peer.key && peer.key.pubkey);
  console.log('[playnet:deploy] dialing', peers);

  const conns = await waitForPeerConnections(peer, {
    timeoutMs: Number(process.env.FABRIC_PLAYNET_WAIT_MS || 20000)
  });
  console.log('[playnet:deploy] connections', conns);
  if (!conns.length) {
    await peer.stop();
    throw new Error('no Fabric peer connections — cannot publish');
  }

  const msg = Message.fromLegacyBody('CONTRACT_PUBLISH', gc.definition).signWithKey(peer.key);
  if (typeof peer.broadcast === 'function') {
    peer.broadcast(msg.toBuffer());
  } else if (typeof peer.relayFrom === 'function') {
    peer.relayFrom(null, msg);
  } else {
    for (const id of conns) {
      if (peer.connections[id] && typeof peer.connections[id]._writeFabric === 'function') {
        peer.connections[id]._writeFabric(msg.toBuffer());
      }
    }
  }
  console.log('[playnet:deploy] CONTRACT_PUBLISH sent', { contractId: gc.contractId, peers: conns.length });

  const acceptCandidates = doAccept
    ? listAcceptAdminTokenCandidates(peerKey, { derivedKey: peer.key, persist: true })
    : [];

  await new Promise((r) => setTimeout(r, holdMs));
  await peer.stop();

  await new Promise((r) => setTimeout(r, 1000));
  const mid = await listTracked(hubUrl);
  console.log('[playnet:deploy] tracked after publish', summarizeTracked(mid, gc.contractId));

  if (doAccept) {
    if (!acceptCandidates.length) {
      throw new Error('--accept needs FABRIC_XPRV (to mint) or FABRIC_HUB_ADMIN_TOKEN');
    }
    console.log('[playnet:deploy] accept candidates', acceptCandidates.map((c) => ({
      source: c.source,
      pubkey: c.pubkeyPrefix
    })));
    const accepted = await acceptTrackedWithTokenCascade({
      contractId: gc.contractId,
      baseUrl: hubUrl,
      candidates: acceptCandidates
    });
    console.log('[playnet:deploy] AcceptTrackedApplicationContract', {
      ok: accepted.ok,
      source: accepted.source || null,
      attempts: accepted.attempts,
      result: accepted.accept || null
    });
    if (!accepted.ok) {
      throw new Error(accepted.error || 'AcceptTrackedApplicationContract failed');
    }

    try {
      const side = await hubRpc('GetContractSidechainState', { contractId: gc.contractId }, { baseUrl: hubUrl });
      console.log('[playnet:deploy] contract sidechain', {
        clock: side && side.clock,
        stateDigest: side && side.stateDigest,
        version: side && side.version
      });
    } catch (e) {
      console.warn('[playnet:deploy] GetContractSidechainState:', e.message || e);
    }
  }

  const after = await listTracked(hubUrl);
  console.log('[playnet:deploy] tracked final', summarizeTracked(after, gc.contractId));
  console.log('[playnet:deploy] done');
}

main().catch((err) => {
  console.error('[playnet:deploy]', err && err.message ? err.message : err);
  process.exit(1);
});
