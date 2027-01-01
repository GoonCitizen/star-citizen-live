## Classes

<dl>
<dt><a href="#Group">Group</a></dt>
<dd></dd>
<dt><a href="#Mission">Mission</a> ⇐ <code>Entity</code></dt>
<dd><p>Represents a Mission in the Star Citizen universe.
Missions can be accepted by signing with secp256k1 or Musig2 multisig.</p>
</dd>
<dt><a href="#MissionApplication">MissionApplication</a> ⇐ <code>Entity</code></dt>
<dd><p>Represents an application to accept a Mission.</p>
</dd>
<dt><a href="#Store">Store</a></dt>
<dd></dd>
<dt><a href="#ChatManager">ChatManager</a></dt>
<dd></dd>
<dt><a href="#FabricNetwork">FabricNetwork</a></dt>
<dd></dd>
<dt><a href="#GoonDelegation">GoonDelegation</a></dt>
<dd></dd>
<dt><a href="#GroupWallets">GroupWallets</a></dt>
<dd></dd>
<dt><a href="#MarketManager">MarketManager</a></dt>
<dd></dd>
<dt><a href="#MissionManager">MissionManager</a></dt>
<dd></dd>
<dt><a href="#SnapshotManager">SnapshotManager</a></dt>
<dd></dd>
<dt><a href="#StarCitizen">StarCitizen</a> ⇐ <code>Hub</code></dt>
<dd><p>Core service for Star Citizen.
Provides a Fabric-compatible declarative API with Discord integration.</p>
</dd>
<dt><a href="#TelemetryManager">TelemetryManager</a></dt>
<dd></dd>
</dl>

## Constants

<dl>
<dt><a href="#crypto">crypto</a></dt>
<dd><p>Group — a member-created unit backed by a k-of-n Schnorr multisig of <strong>signers</strong>.</p>
<p><code>members</code> = all participants (readers + signers).
<code>validators</code> = signers&#39; identity keys (proposedPolicy.validators); tip / threshold.
Read-only members are in <code>members</code> but not <code>validators</code>.</p>
<p>The group&#39;s Fabric Federation is the core descriptor
(<code>Federation.buildDescriptor</code>) over the signers&#39; cosigner keys, built by
<code>services/GroupWallets#descriptor</code>. Identity keys never hold funds, so this
type only checks k-of-n identity attestations, with core&#39;s stateless
federation-witness verifier.</p>
</dd>
<dt><a href="#fs">fs</a></dt>
<dd><p>Store — keyed-collection persistence for the mission register + groups.</p>
<p>Composes <code>@fabric/core</code> <a href="#Store">Store</a> (<code>this.fabric</code>). Named collections are
stored at Fabric paths <code>/collections/&lt;name&gt;</code> via <code>fabric.set</code> / <code>fabric.get</code>
(not raw Level key blobs). The sync façade (<code>get</code> / <code>put</code> / <code>all</code> / <code>count</code> /
<code>del</code>) keeps MissionManager / GroupManager simple.</p>
<p>Data lives under the named store root <code>stores/gooncitizen/</code> (Hub-style);
the register LevelDB is <code>stores/gooncitizen/register</code>.</p>
<p>Call <code>await store.start()</code> before reads that must see prior sessions, and
<code>await store.stop()</code> on shutdown so pending writes flush.</p>
<p>Memory-only when <code>path</code> is null (tests) — no Fabric Store is constructed.</p>
</dd>
<dt><a href="#crypto">crypto</a></dt>
<dd><p>ChatManager — org chat brought forward from the Hub, on the Fabric Store.</p>
<p>Message types follow hub.fabric.pub conventions:</p>
<ul>
<li>stored records are <code>@type: &#39;ChatMessage&#39;</code></li>
<li><code>global</code> rides Fabric <code>P2P_CHAT_MESSAGE</code> (D-010)</li>
<li><code>group:&lt;groupId&gt;</code> rides <code>GroupChat</code> under that Group&#39;s Federation
<code>CONTRACT_MESSAGE</code> namespace (Groups-as-Federations)</li>
</ul>
<p>Channels:</p>
<ul>
<li><code>global</code>            — network chat on this node (all local viewers)</li>
<li><code>group:&lt;groupId&gt;</code>   — dedicated channel per group / subgroup, members
                  only in hosted mode (the local relay shows your groups)</li>
<li><code>discord:&lt;id&gt;</code>      — bridged Discord guild thread (local bot; not Fabric mesh)</li>
<li><code>discord:dm:&lt;uid&gt;</code>  — Discord user DM (bot↔user; local bot loopback allowed)</li>
</ul>
<p>Ids are content-derived (channel + author + body + ts), so merging the
same message from multiple paths (local post, peer push, peer pull) is
idempotent — the same convergence rule as the event uplink.</p>
</dd>
<dt><a href="#DIRECT_CHAT_TYPE">DIRECT_CHAT_TYPE</a></dt>
<dd><p>GoonCitizen CONTRACT_MESSAGE body type for 1:1 chat (mesh).</p>
</dd>
<dt><a href="#EventEmitter">EventEmitter</a></dt>
<dd><p>FabricNetwork — local <code>@fabric/core</code> Peer for GoonCitizen peering.</p>
<p>Wire Messages:</p>
<ul>
<li>P2P_CHAT_MESSAGE     — network-wide <code>global</code> chat (Peer auto-relays)</li>
<li>CONTRACT_MESSAGE     — GoonCitizen app types + per-Group Federation types,
                   plus core named-federation bodies (group wallets)</li>
<li>CONTRACT_PUBLISH     — GoonCitizen genesis + per-Group Federation genesis</li>
</ul>
<p>Durable outbound frames set AMP <code>parent</code> to the previous signed <code>Message.id</code>
(D-020). Ping / session / peering stay genesis zeros.</p>
<p>Lazy-requires Peer/Message so memory-only unit tests stay light.</p>
</dd>
<dt><del><a href="#DEFAULT_SEED">DEFAULT_SEED</a></del></dt>
<dd></dd>
<dt><a href="#DEFAULT_MAX_PEERS">DEFAULT_MAX_PEERS</a></dt>
<dd><p>Default TCP peer cap (matches @fabric/core MAX_PEERS soft default for slot fill).</p>
</dd>
<dt><a href="#PARENT_CHAIN_SKIP">PARENT_CHAIN_SKIP</a></dt>
<dd><p>Session / slot-fill frames keep genesis parent (zeros). Durable application
frames chain <a href="Message#parent">Message#parent</a> to this node&#39;s previous signed frame id.</p>
</dd>
<dt><a href="#APP_RELAY_TYPES">APP_RELAY_TYPES</a></dt>
<dd><p>App <code>type</code> values under GoonCitizen / Group CONTRACT_MESSAGE (ingest catalog).</p>
</dd>
<dt><a href="#isKnownAppRelayType">isKnownAppRelayType</a></dt>
<dd><p>True when <code>appType</code> is a known GoonCitizen / Group contract body type.</p>
</dd>
<dt><a href="#EventEmitter">EventEmitter</a></dt>
<dd><p>GoonCitizen as a delegation participant (<code>@fabric/core</code> docs/DELEGATION.md).</p>
<p>GoonCitizen keeps its own <code>Delegation</code>: the player&#39;s identity key and its
frames in the register Store (collection <code>delegations</code>). Nothing is shared
with the signers it links to; each keeps its own key and its own record.</p>
<ul>
<li><strong>Linking.</strong> Passport on this computer pairs over the loopback delegate
(<code>@fabric/http</code> fabricDelegate; the native dialog confirms the code).
Anyone else pairs through a rendezvous: this app shows an invitation, or
takes one, and the player matches the six-digit code in the dashboard
before either side grants anything.</li>
<li><strong>Requests.</strong> A linked signer&#39;s <code>DELEGATION_REQUEST</code> (loopback or a
mailbox) never signs on its own: it becomes a register inbox row
(<code>DelegationRequest</code>) with Sign and Decline, and a desktop toast.</li>
<li><strong>Who is who.</strong> Mutual <code>identity</code> grants make one actor; every grant and
revoke this app holds is handed to the relay (<code>identity</code>), which feeds
the identity cluster and gossips them as <code>DelegationShare</code>.</li>
</ul>
</dd>
<dt><a href="#crypto">crypto</a></dt>
<dd><p>GroupManager — member-created groups with k-of-n Schnorr multisig,
optional nested subgroups (<code>parentId</code>), public/private visibility,
custom page slugs, and join applications.</p>
<p>Groups are the sharing boundary across many GoonCitizen installations
on the Fabric mesh (not a single global &quot;org&quot;).</p>
<p>Group pages live at <code>/groups/:id</code> (or <code>/groups/:slug</code> when a custom slug
is set). Public groups can be shared; visitors apply to join; the creator
accepts or rejects. Private groups are members-only.</p>
<p>Persistence: uses <code>types/Store.js</code> (composes <code>@fabric/core</code> Store;
<code>/collections/*</code> paths) under
<code>stores/gooncitizen/register</code> (Hub-style named store root).</p>
</dd>
<dt><a href="#EventEmitter">EventEmitter</a></dt>
<dd><p>Group wallets — each Group&#39;s signers form a named Fabric federation
(<code>@fabric/core</code> <code>types/federation</code>): the same descriptor, Taproot vault,
withdrawal PSBT, and member messages as Hub and Passport, so a group
wallet is a federation any Fabric member software can verify and sign for.</p>
<p>The validators are the signers&#39; cosigner keys (<code>m/87&#39;/B&#39;/n&#39;/0/0</code>), which
each signer ties to their identity with a <code>cosigner.set</code> GroupChange
(<code>functions/groupCosigner.js</code>) — never identity keys. A group shows no
vault until every signer has one for the wallet&#39;s network. Federation
messages are signed by the cosigner key.</p>
<p>Changing a group&#39;s signers or threshold makes a new descriptor (new
federation id and vault). Every descriptor seen for a group is kept, so
coins left on an earlier vault can still be withdrawn by its signers.</p>
<p>Group membership is GoonCitizen&#39;s own (GroupChange); federation invites
and responses are not used here. A one-key signer change is announced
with core&#39;s <code>FederationMembership</code> (<code>Federation.membershipMessage</code>),
signed by a signer of the federation it replaces, so every member can
check the new vault against <code>Federation.successor</code>. Withdrawal requests,
signatures, broadcast notices, membership, and sync travel as
<code>CONTRACT_MESSAGE</code> under the federation id.</p>
</dd>
<dt><a href="#http">http</a></dt>
<dd><p>Star Citizen Live — LiveRelay (dashboard, register, Fabric Peer ingest).</p>
<p>Entry: <code>scripts/node.js</code> (<code>npm start</code>). Desktop: <code>main.js</code>.
Game.log is read-only. Fabric git deps are required (<code>npm i</code>).</p>
<p>Features: collections, REST, live log tail (read-only) and offline replay,
Game.log parsing (<code>functions/parser.js</code>), optional Discord, missions/groups/
chat, and a Fabric Peer (D-009 / D-010).</p>
<p>It edits NOTHING in the Star Citizen installation — the log is only ever read.</p>
</dd>
<dt><a href="#SESSION_LOG_CAP">SESSION_LOG_CAP</a></dt>
<dd><p>Rolling cap for raw session log/activity maps (history.json is the archive).</p>
</dd>
<dt><a href="#SESSION_EVENT_CAP">SESSION_EVENT_CAP</a></dt>
<dd><p>Rolling cap for classified session collections filled by seed + live tail.</p>
</dd>
<dt><a href="#MONITOR_MISSION_CAP">MONITOR_MISSION_CAP</a></dt>
<dd><p>Newest Game.log mission groups on GET /monitor (full register is /missions).</p>
</dd>
<dt><a href="#SEED_MAX_BYTES">SEED_MAX_BYTES</a></dt>
<dd><p>Seed the Live tab from the tail of the current Game.log, not the whole file.</p>
</dd>
<dt><a href="#crypto">crypto</a></dt>
<dd><p>MissionManager — the org mission register (M5.1).</p>
<p>Implements D-005: a centralized, OFFICER-VALIDATED register. Lifecycle:
  open --apply--&gt; (applications) --officer accept / joinMission--&gt; assigned
       (many accepted participants; mission stays open for more joins)
       --claim(any participant)--&gt; pending claims
       --authorities approve ONE claim--&gt; completed (+ other pending → superseded)
       --authorities reject claim--&gt; mission stays assigned (re-claim allowed)
  open|assigned --officer cancel--&gt; cancelled</p>
<p>Claims may be individual or name a completionGroupId (group wallet payee).</p>
<p>Every mutation appends a hash-chained AuditEntry (tamper-evident; M6 adds
officer signatures over each entry). Backed by types/Store.js (in-memory
or <code>@fabric/core</code> Store / LevelDB under <code>stores/</code> when a path is configured).
Keeps the method names/events the rest of the code already uses
(createMission/getMission/missions, start/stop) so nothing else breaks.</p>
<p>Officer model: settings.officers is an allowlist of actor ids. If EMPTY and
<code>requireOfficers</code> is false, the register runs in permissive &quot;bootstrap&quot; mode
(everyone is an officer) for local desktop before roles are set. Hosted
<code>SC_MODE=server</code> sets <code>requireOfficers: true</code> so an empty allowlist denies
all officer mutations (set <code>SC_OFFICERS</code>).</p>
<p>Optional <code>settings.isGroupMember(groupId, pubkey)</code> gates completionGroupId.</p>
</dd>
<dt><a href="#EventEmitter">EventEmitter</a></dt>
<dd><p>PayoutManager — Bitcoin-unlocked mission rewards.</p>
<p>A mission&#39;s reward can be escrowed on-chain in a k-of-n multisig address
built from the mission&#39;s AUTHORITY pubkeys (the same keys whose Schnorr
signatures accept the completion claim). Flow:</p>
<ol>
<li>createEscrow(mission)   -&gt; k-of-n P2WSH address (bitcoind createmultisig)</li>
<li>(creator funds address) -&gt; checkFunding() confirms via scantxoutset</li>
<li>claim accepted (k-of-n Schnorr on the acceptance message, MissionManager)
-&gt; &#39;payout:unlocked&#39; -&gt; escrow status &#39;payable&#39;</li>
<li>buildPayout()           -&gt; PSBT paying the claimant (authorities sign
                       with their own wallets — keys never touch
                       the server)</li>
<li>broadcastPayout(hex)    -&gt; sendrawtransaction</li>
</ol>
<p>Modes:</p>
<ul>
<li>LEDGER (no rpc): the obligation + authorization are recorded and
auditable; settlement happens out-of-band.</li>
<li>BITCOIN (rpc provided): full on-chain flow. Mainnet is refused unless
<code>allowMainnet: true</code> — regtest/signet first, by decision.</li>
</ul>
<p><code>rpc</code> is any <code>(method, params) =&gt; Promise&lt;result&gt;</code> — on goon.vc it wraps
the Hub&#39;s managed bitcoind (<code>@fabric/core</code> Bitcoin <code>_makeRPCRequest</code>).</p>
</dd>
<dt><a href="#DUST_SATS">DUST_SATS</a></dt>
<dd><p>Below this a change output is not worth creating; it goes to the payee.</p>
</dd>
<dt><a href="#fs">fs</a></dt>
<dd><p>SnapshotManager — periodic screen snapshots of player activity.</p>
<p>Captures a reduced-size JPEG on a configurable interval (default 10 s,
opt-in) so a future image analyzer can parse gameplay the log does not
cover. Image files live under the named Fabric store root
(<code>stores/gooncitizen/snapshots/</code>); metadata records live in the shared
Fabric Store <code>snapshots</code> collection ({ id, ts, file, bytes, width,
height }). Auto-purge deletes the oldest snapshots once the library
exceeds a disk cap, keeping requirements low.</p>
<p>The capture function is injected by the host (Electron main uses
<code>screenshot-desktop</code> + <code>nativeImage</code> downscaling); without one — pure
browser/server sessions — the manager stays idle.</p>
</dd>
<dt><a href="#fs">fs</a></dt>
<dd><p>TelemetryManager — reads Star Citizen&#39;s game telemetry service (Alpha 5.0+,
<code>sc.game.telemetry.v1</code>) and keeps it on this computer.</p>
<p>What it does:</p>
<ul>
<li>streams frames from the game client (<code>functions/scTelemetryClient.js</code>)
once the player has agreed to the disclosure and pasted the passphrase;</li>
<li>keeps the latest state as a compact <code>live</code> summary (ship, flight,
quantum travel, vitals, location, tracked contract, game state);</li>
<li>turns state changes and the frame&#39;s discrete events into a local event
list (spawn / death / downed / seat, vehicle, quantum travel, location,
jurisdiction, contract, CrimeStat, aUEC) and, if the player keeps the
journal on, appends them to day files under
<code>&lt;store root&gt;/telemetry/journal-YYYY-MM-DD.jsonl</code> (kept <code>retentionDays</code>).</li>
</ul>
<p>What it never does (Star Citizen Developer Terms §4–5): send telemetry off
this device (no Fabric gossip, Discord, relay snapshot, cluster sync or
group share reads from here), pool it with other players, or trigger game
actions. Events carry <code>source: &#39;telemetry&#39;</code> so nothing downstream can
mistake them for Game.log evidence.</p>
<p>Events: <code>status</code>, <code>live</code> (summary), <code>event</code> (derived event).</p>
</dd>
</dl>

## Functions

<dl>
<dt><a href="#dmChannelKey">dmChannelKey()</a></dt>
<dd><p>Deterministic DM channel key for two Fabric pubkeys.</p>
</dd>
<dt><a href="#parseDmChannel">parseDmChannel()</a></dt>
<dd><p>Parse <code>dm:&lt;pkA&gt;:&lt;pkB&gt;</code> → <code>{ a, b }</code> or null.</p>
</dd>
<dt><a href="#attachAppHandlers">attachAppHandlers(peer, handlers, [opts])</a></dt>
<dd><p>Subscribe app handlers to a Fabric Peer using its native message events.</p>
<p>Namespaces:</p>
<ul>
<li>GoonCitizen contract id → MissionCreated / MissionBroadcast / SCEventBatch</li>
<li>Group Federation contracts → GroupChat / GroupChange / GroupShare / invites
(by typed app message, and/or <code>handlers.isKnownGroupContract(id)</code>)</li>
</ul>
</dd>
<dt><a href="#registerKv">registerKv(registerStore, [collection])</a> ⇒ <code>Object</code></dt>
<dd><p><code>{ get, set }</code> over one register Store collection.</p>
</dd>
<dt><a href="#payoutAddressOf">payoutAddressOf(value)</a> ⇒ <code>string</code> | <code>null</code></dt>
<dd><p>The claimant&#39;s payout address, or null when absent or not address-shaped
(bech32 / base58; bitcoind checks it again when the payout is built).</p>
</dd>
<dt><a href="#summarize">summarize(frame, [contract])</a> ⇒ <code>Object</code></dt>
<dd><p>Compact, UI-sized view of one frame plus the last contract details seen
(the game sends <code>details</code> once per revision).</p>
</dd>
<dt><a href="#diffEvents">diffEvents(prev, next, frame)</a> ⇒ <code>Array.&lt;Object&gt;</code></dt>
<dd><p>Events from one frame: the frame&#39;s own discrete events plus changes
against the previous summary.</p>
</dd>
</dl>

## Typedefs

<dl>
<dt><a href="#StarCitizenActivity">StarCitizenActivity</a> : <code>Object</code></dt>
<dd></dd>
<dt><a href="#StarCitizenPlayer">StarCitizenPlayer</a> : <code>Object</code></dt>
<dd></dd>
<dt><a href="#StarCitizenVehicle">StarCitizenVehicle</a> : <code>Object</code></dt>
<dd></dd>
<dt><a href="#StarCitizenKill">StarCitizenKill</a> : <code>Object</code></dt>
<dd></dd>
<dt><a href="#StarCitizenLogEntry">StarCitizenLogEntry</a> : <code>Object</code></dt>
<dd></dd>
<dt><a href="#DiscordConfig">DiscordConfig</a> : <code>Object</code></dt>
<dd></dd>
<dt><a href="#StarCitizenSettings">StarCitizenSettings</a> : <code>Object</code></dt>
<dd></dd>
</dl>

## Interfaces

<dl>
<dt><a href="#StarCitizenAPI">StarCitizenAPI</a></dt>
<dd><p>Declarative API interface for Star Citizen Live service.</p>
<p>This interface defines the properties and methods exposed by the
StarCitizen service for programmatic access to game data.</p>
</dd>
</dl>

<a name="StarCitizenAPI"></a>

## StarCitizenAPI
Declarative API interface for Star Citizen Live service.

This interface defines the properties and methods exposed by the
StarCitizen service for programmatic access to game data.

**Kind**: global interface  

* [StarCitizenAPI](#StarCitizenAPI)
    * [.activities](#StarCitizenAPI+activities) ⇒ [<code>Array.&lt;StarCitizenActivity&gt;</code>](#StarCitizenActivity)
    * [.players](#StarCitizenAPI+players) ⇒ [<code>Array.&lt;StarCitizenPlayer&gt;</code>](#StarCitizenPlayer)
    * [.vehicles](#StarCitizenAPI+vehicles) ⇒ [<code>Array.&lt;StarCitizenVehicle&gt;</code>](#StarCitizenVehicle)
    * [.kills](#StarCitizenAPI+kills) ⇒ [<code>Array.&lt;StarCitizenKill&gt;</code>](#StarCitizenKill)
    * [.logs](#StarCitizenAPI+logs) ⇒ [<code>Array.&lt;StarCitizenLogEntry&gt;</code>](#StarCitizenLogEntry)
    * [.status](#StarCitizenAPI+status) ⇒ <code>String</code>
    * [.postToDiscord(payload)](#StarCitizenAPI+postToDiscord) ⇒ <code>Promise.&lt;Response&gt;</code>
    * [.announceActivity(activity)](#StarCitizenAPI+announceActivity) ⇒ <code>Promise.&lt;Response&gt;</code>
    * [.screenshot()](#StarCitizenAPI+screenshot) ⇒ <code>Promise.&lt;Buffer&gt;</code>
    * [.start()](#StarCitizenAPI+start) ⇒ [<code>Promise.&lt;StarCitizenAPI&gt;</code>](#StarCitizenAPI)
    * [.stop()](#StarCitizenAPI+stop) ⇒ [<code>Promise.&lt;StarCitizenAPI&gt;</code>](#StarCitizenAPI)

<a name="StarCitizenAPI+activities"></a>

### starCitizenAPI.activities ⇒ [<code>Array.&lt;StarCitizenActivity&gt;</code>](#StarCitizenActivity)
Get all activities.

**Kind**: instance property of [<code>StarCitizenAPI</code>](#StarCitizenAPI)  
**Returns**: [<code>Array.&lt;StarCitizenActivity&gt;</code>](#StarCitizenActivity) - Array of activities  
<a name="StarCitizenAPI+players"></a>

### starCitizenAPI.players ⇒ [<code>Array.&lt;StarCitizenPlayer&gt;</code>](#StarCitizenPlayer)
Get all players.

**Kind**: instance property of [<code>StarCitizenAPI</code>](#StarCitizenAPI)  
**Returns**: [<code>Array.&lt;StarCitizenPlayer&gt;</code>](#StarCitizenPlayer) - Array of players  
<a name="StarCitizenAPI+vehicles"></a>

### starCitizenAPI.vehicles ⇒ [<code>Array.&lt;StarCitizenVehicle&gt;</code>](#StarCitizenVehicle)
Get all vehicles.

**Kind**: instance property of [<code>StarCitizenAPI</code>](#StarCitizenAPI)  
**Returns**: [<code>Array.&lt;StarCitizenVehicle&gt;</code>](#StarCitizenVehicle) - Array of vehicles  
<a name="StarCitizenAPI+kills"></a>

### starCitizenAPI.kills ⇒ [<code>Array.&lt;StarCitizenKill&gt;</code>](#StarCitizenKill)
Get all kills.

**Kind**: instance property of [<code>StarCitizenAPI</code>](#StarCitizenAPI)  
**Returns**: [<code>Array.&lt;StarCitizenKill&gt;</code>](#StarCitizenKill) - Array of kill events  
<a name="StarCitizenAPI+logs"></a>

### starCitizenAPI.logs ⇒ [<code>Array.&lt;StarCitizenLogEntry&gt;</code>](#StarCitizenLogEntry)
Get all log entries.

**Kind**: instance property of [<code>StarCitizenAPI</code>](#StarCitizenAPI)  
**Returns**: [<code>Array.&lt;StarCitizenLogEntry&gt;</code>](#StarCitizenLogEntry) - Array of log entries  
<a name="StarCitizenAPI+status"></a>

### starCitizenAPI.status ⇒ <code>String</code>
Get service status.

**Kind**: instance property of [<code>StarCitizenAPI</code>](#StarCitizenAPI)  
**Returns**: <code>String</code> - Current status ('STOPPED', 'STARTING', 'STARTED', 'STOPPING')  
<a name="StarCitizenAPI+postToDiscord"></a>

### starCitizenAPI.postToDiscord(payload) ⇒ <code>Promise.&lt;Response&gt;</code>
Post a message to Discord via webhook.

**Kind**: instance method of [<code>StarCitizenAPI</code>](#StarCitizenAPI)  
**Returns**: <code>Promise.&lt;Response&gt;</code> - Fetch response  

| Param | Type | Description |
| --- | --- | --- |
| payload | <code>Object</code> | Discord webhook payload |
| [payload.embeds] | <code>Array.&lt;Object&gt;</code> | Array of Discord embeds |

<a name="StarCitizenAPI+announceActivity"></a>

### starCitizenAPI.announceActivity(activity) ⇒ <code>Promise.&lt;Response&gt;</code>
Announce an activity to the configured authority.

**Kind**: instance method of [<code>StarCitizenAPI</code>](#StarCitizenAPI)  
**Returns**: <code>Promise.&lt;Response&gt;</code> - Fetch response  

| Param | Type | Description |
| --- | --- | --- |
| activity | [<code>StarCitizenActivity</code>](#StarCitizenActivity) | Activity to announce |

<a name="StarCitizenAPI+screenshot"></a>

### starCitizenAPI.screenshot() ⇒ <code>Promise.&lt;Buffer&gt;</code>
Take a screenshot of the current display.

**Kind**: instance method of [<code>StarCitizenAPI</code>](#StarCitizenAPI)  
**Returns**: <code>Promise.&lt;Buffer&gt;</code> - Screenshot image buffer  
<a name="StarCitizenAPI+start"></a>

### starCitizenAPI.start() ⇒ [<code>Promise.&lt;StarCitizenAPI&gt;</code>](#StarCitizenAPI)
Start the service.
Begins monitoring the game log and starts HTTP server if configured.

**Kind**: instance method of [<code>StarCitizenAPI</code>](#StarCitizenAPI)  
**Returns**: [<code>Promise.&lt;StarCitizenAPI&gt;</code>](#StarCitizenAPI) - Returns this for chaining  
**Emits**: <code>event:ready When service is fully started</code>, <code>event:error If an error occurs during startup</code>  
<a name="StarCitizenAPI+stop"></a>

### starCitizenAPI.stop() ⇒ [<code>Promise.&lt;StarCitizenAPI&gt;</code>](#StarCitizenAPI)
Stop the service.
Stops monitoring the game log and stops HTTP server if running.

**Kind**: instance method of [<code>StarCitizenAPI</code>](#StarCitizenAPI)  
**Returns**: [<code>Promise.&lt;StarCitizenAPI&gt;</code>](#StarCitizenAPI) - Returns this for chaining  
**Emits**: <code>event:stopped When service is fully stopped</code>  
<a name="Group"></a>

## Group
**Kind**: global class  

* [Group](#Group)
    * [new Group(data)](#new_Group_new)
    * [.includes()](#Group+includes) ⇒ <code>Boolean</code>
    * [.isSigner()](#Group+isSigner) ⇒ <code>Boolean</code>
    * [.isReader()](#Group+isReader)
    * [.verifyMultiSignature(multiSig, [threshold])](#Group+verifyMultiSignature) ⇒ <code>boolean</code>

<a name="new_Group_new"></a>

### new Group(data)

| Param | Type | Description |
| --- | --- | --- |
| data | <code>Object</code> | Group data. |

<a name="Group+includes"></a>

### group.includes() ⇒ <code>Boolean</code>
**Kind**: instance method of [<code>Group</code>](#Group)  
**Returns**: <code>Boolean</code> - True when `pubkey` is a member (reader or signer).  
<a name="Group+isSigner"></a>

### group.isSigner() ⇒ <code>Boolean</code>
**Kind**: instance method of [<code>Group</code>](#Group)  
**Returns**: <code>Boolean</code> - True when pubkey is a signing validator.  
<a name="Group+isReader"></a>

### group.isReader()
Member but not a signer.

**Kind**: instance method of [<code>Group</code>](#Group)  
<a name="Group+verifyMultiSignature"></a>

### group.verifyMultiSignature(multiSig, [threshold]) ⇒ <code>boolean</code>
Verify a k-of-n multisignature from the **signers**' identity keys
(BIP340 under core's federation-witness tag).

**Kind**: instance method of [<code>Group</code>](#Group)  

| Param | Type | Description |
| --- | --- | --- |
| multiSig | <code>Object</code> | `{ message, signatures: { <pubkey>: <hex|Buffer> } }` |
| [threshold] | <code>number</code> | Defaults to the group threshold |

<a name="Mission"></a>

## Mission ⇐ <code>Entity</code>
Represents a Mission in the Star Citizen universe.
Missions can be accepted by signing with secp256k1 or Musig2 multisig.

**Kind**: global class  
**Extends**: <code>Entity</code>  

* [Mission](#Mission) ⇐ <code>Entity</code>
    * [new Mission(data)](#new_Mission_new)
    * [.meetsRequirements(player)](#Mission+meetsRequirements) ⇒ <code>Boolean</code>
    * [.isExpired()](#Mission+isExpired) ⇒ <code>Boolean</code>
    * [.isOpen()](#Mission+isOpen) ⇒ <code>Boolean</code>
    * [.isMultisig()](#Mission+isMultisig) ⇒ <code>Boolean</code>
    * [.getRequiredSignatures()](#Mission+getRequiredSignatures) ⇒ <code>Number</code>
    * [.hasEnoughSignatures()](#Mission+hasEnoughSignatures) ⇒ <code>Boolean</code>
    * [.generateContractCommitment()](#Mission+generateContractCommitment) ⇒ <code>String</code>
    * [.toJSON()](#Mission+toJSON) ⇒ <code>Object</code>

<a name="new_Mission_new"></a>

### new Mission(data)
Create a Mission instance.


| Param | Type | Description |
| --- | --- | --- |
| data | <code>Object</code> | Mission data. |
| data.id | <code>String</code> | Unique mission identifier. |
| data.title | <code>String</code> | Mission title. |
| data.description | <code>String</code> | Mission description. |
| data.type | <code>String</code> | Mission type (e.g., 'bounty', 'cargo', 'exploration'). |
| data.reward | <code>Number</code> | Reward amount in UEC. |
| data.status | <code>String</code> | Mission status ('open', 'assigned', 'completed', 'failed'). |
| data.requirements | <code>Object</code> | Mission requirements. |
| [data.requirements.minReputation] | <code>Number</code> | Minimum reputation required. |
| [data.requirements.skills] | <code>Array.&lt;String&gt;</code> | Required skills. |
| [data.requirements.vehicleType] | <code>String</code> | Required vehicle type. |
| data.location | <code>Object</code> | Mission location. |
| data.location.system | <code>String</code> | Star system. |
| data.location.planet | <code>String</code> | Planet or station. |
| data.contract | <code>Object</code> | Contract configuration. |
| data.contract.type | <code>String</code> | 'single' or 'multisig'. |
| [data.contract.requiredSignatures] | <code>Number</code> | Required signatures for multisig. |
| [data.contract.authorizedSigners] | <code>Array.&lt;String&gt;</code> | Authorized signer public keys. |
| data.issuer | <code>String</code> | Mission issuer ID. |
| [data.assignee] | <code>String</code> | Current assignee ID. |
| data.expiresAt | <code>Number</code> | Expiration timestamp. |
| data.createdAt | <code>Number</code> | Creation timestamp. |

<a name="Mission+meetsRequirements"></a>

### mission.meetsRequirements(player) ⇒ <code>Boolean</code>
Check if a player meets the mission requirements.

**Kind**: instance method of [<code>Mission</code>](#Mission)  
**Returns**: <code>Boolean</code> - Whether player meets requirements.  

| Param | Type | Description |
| --- | --- | --- |
| player | <code>Object</code> | Player data. |

<a name="Mission+isExpired"></a>

### mission.isExpired() ⇒ <code>Boolean</code>
Check if the mission is expired.

**Kind**: instance method of [<code>Mission</code>](#Mission)  
**Returns**: <code>Boolean</code> - Whether mission is expired.  
<a name="Mission+isOpen"></a>

### mission.isOpen() ⇒ <code>Boolean</code>
Check if mission can accept more applications.

**Kind**: instance method of [<code>Mission</code>](#Mission)  
**Returns**: <code>Boolean</code> - Whether mission is open for applications.  
<a name="Mission+isMultisig"></a>

### mission.isMultisig() ⇒ <code>Boolean</code>
Check if mission requires multisig.

**Kind**: instance method of [<code>Mission</code>](#Mission)  
**Returns**: <code>Boolean</code> - Whether mission requires multiple signatures.  
<a name="Mission+getRequiredSignatures"></a>

### mission.getRequiredSignatures() ⇒ <code>Number</code>
Get required number of signatures.

**Kind**: instance method of [<code>Mission</code>](#Mission)  
**Returns**: <code>Number</code> - Required signature count.  
<a name="Mission+hasEnoughSignatures"></a>

### mission.hasEnoughSignatures() ⇒ <code>Boolean</code>
Check if signature threshold is met.

**Kind**: instance method of [<code>Mission</code>](#Mission)  
**Returns**: <code>Boolean</code> - Whether enough signatures have been collected.  
<a name="Mission+generateContractCommitment"></a>

### mission.generateContractCommitment() ⇒ <code>String</code>
Generate a contract commitment for signing.

**Kind**: instance method of [<code>Mission</code>](#Mission)  
**Returns**: <code>String</code> - Hex-encoded contract hash.  
<a name="Mission+toJSON"></a>

### mission.toJSON() ⇒ <code>Object</code>
Convert mission to JSON.

**Kind**: instance method of [<code>Mission</code>](#Mission)  
**Returns**: <code>Object</code> - Mission data.  
<a name="MissionApplication"></a>

## MissionApplication ⇐ <code>Entity</code>
Represents an application to accept a Mission.

**Kind**: global class  
**Extends**: <code>Entity</code>  

* [MissionApplication](#MissionApplication) ⇐ <code>Entity</code>
    * [new MissionApplication(data)](#new_MissionApplication_new)
    * [.isMultisig()](#MissionApplication+isMultisig) ⇒ <code>Boolean</code>
    * [.isApproved()](#MissionApplication+isApproved) ⇒ <code>Boolean</code>
    * [.isPending()](#MissionApplication+isPending) ⇒ <code>Boolean</code>
    * [.approve()](#MissionApplication+approve)
    * [.reject(reason)](#MissionApplication+reject)
    * [.toJSON()](#MissionApplication+toJSON) ⇒ <code>Object</code>

<a name="new_MissionApplication_new"></a>

### new MissionApplication(data)
Create a MissionApplication instance.


| Param | Type | Description |
| --- | --- | --- |
| data | <code>Object</code> | Application data. |
| data.missionId | <code>String</code> | Mission ID being applied to. |
| data.applicantId | <code>String</code> | Combined public key (hex). Single secp256k1   or Musig2-aggregated key — same opaque format as any other public key in the   system; not a separate player/handle identity. |
| data.signature | <code>String</code> | Application signature. |
| [data.message] | <code>String</code> | Optional message from applicant. |
| data.status | <code>String</code> | Application status ('pending', 'approved', 'rejected'). |
| [data.multisigData] | <code>Object</code> | Musig2 multisig data if applicable. |
| [data.multisigData.participantKeys] | <code>Array.&lt;String&gt;</code> | Participant public keys. |
| [data.multisigData.aggregatedKey] | <code>String</code> | Aggregated public key. |
| [data.multisigData.nonces] | <code>Array.&lt;Object&gt;</code> | Musig2 nonces. |
| data.createdAt | <code>Number</code> | Application timestamp. |

<a name="MissionApplication+isMultisig"></a>

### missionApplication.isMultisig() ⇒ <code>Boolean</code>
Check if application is for multisig.

**Kind**: instance method of [<code>MissionApplication</code>](#MissionApplication)  
**Returns**: <code>Boolean</code> - Whether this is a multisig application.  
<a name="MissionApplication+isApproved"></a>

### missionApplication.isApproved() ⇒ <code>Boolean</code>
Check if application is approved.

**Kind**: instance method of [<code>MissionApplication</code>](#MissionApplication)  
**Returns**: <code>Boolean</code> - Whether application is approved.  
<a name="MissionApplication+isPending"></a>

### missionApplication.isPending() ⇒ <code>Boolean</code>
Check if application is pending.

**Kind**: instance method of [<code>MissionApplication</code>](#MissionApplication)  
**Returns**: <code>Boolean</code> - Whether application is pending.  
<a name="MissionApplication+approve"></a>

### missionApplication.approve()
Approve the application.

**Kind**: instance method of [<code>MissionApplication</code>](#MissionApplication)  
<a name="MissionApplication+reject"></a>

### missionApplication.reject(reason)
Reject the application.

**Kind**: instance method of [<code>MissionApplication</code>](#MissionApplication)  

| Param | Type | Description |
| --- | --- | --- |
| reason | <code>String</code> | Rejection reason. |

<a name="MissionApplication+toJSON"></a>

### missionApplication.toJSON() ⇒ <code>Object</code>
Convert application to JSON.

**Kind**: instance method of [<code>MissionApplication</code>](#MissionApplication)  
**Returns**: <code>Object</code> - Application data.  
<a name="Store"></a>

## Store
**Kind**: global class  

* [Store](#Store)
    * [new Store([opts])](#new_Store_new)
    * [._fabric](#Store+_fabric) : <code>Object</code> \| <code>null</code>
    * [.fabric](#Store+fabric)
    * [.start()](#Store+start)
    * [.flush()](#Store+flush)
    * [._migrateLegacyJson()](#Store+_migrateLegacyJson)
    * [._takeLegacySettingsJson()](#Store+_takeLegacySettingsJson) ⇒ <code>Object</code> \| <code>null</code>
    * [._loadCollection()](#Store+_loadCollection)
    * [.del()](#Store+del)

<a name="new_Store_new"></a>

### new Store([opts])

| Param | Type | Description |
| --- | --- | --- |
| [opts] | <code>Object</code> |  |
| [opts.path] | <code>String</code> \| <code>null</code> | LevelDB path for `@fabric/core` Store. |
| [opts.dir] | <code>String</code> \| <code>null</code> | Alias for `path` (legacy register API). |
| [opts.json] | <code>boolean</code> | Persist collections as JSON files (Android /   Node-mobile — skip native Level). |

<a name="Store+_fabric"></a>

### store.\_fabric : <code>Object</code> \| <code>null</code>
**Kind**: instance property of [<code>Store</code>](#Store)  
<a name="Store+fabric"></a>

### store.fabric
Underlying `@fabric/core` Store (null in memory-only mode or before start).

**Kind**: instance property of [<code>Store</code>](#Store)  
<a name="Store+start"></a>

### store.start()
Open the Fabric Store (if configured) and load collections into memory.
Idempotent — safe when MissionManager and GroupManager share one instance.

**Kind**: instance method of [<code>Store</code>](#Store)  
<a name="Store+flush"></a>

### store.flush()
Flush pending Fabric writes (also called from stop).

**Kind**: instance method of [<code>Store</code>](#Store)  
<a name="Store+_migrateLegacyJson"></a>

### store.\_migrateLegacyJson()
Transitional: import legacy per-collection JSON beside the register dir once.
Not used for steady-state persistence.

**Kind**: instance method of [<code>Store</code>](#Store)  
<a name="Store+_takeLegacySettingsJson"></a>

### store.\_takeLegacySettingsJson() ⇒ <code>Object</code> \| <code>null</code>
One-time pickup of the pre-Fabric-Store operator `settings.json`.

**Kind**: instance method of [<code>Store</code>](#Store)  
<a name="Store+_loadCollection"></a>

### store.\_loadCollection()
Load one collection map from Fabric path `/collections/<name>`.
Migrates legacy bare Level keys (`missions`, …) once onto that path.

**Kind**: instance method of [<code>Store</code>](#Store)  
<a name="Store+del"></a>

### store.del()
Remove one record from a collection. Returns true when it existed.

**Kind**: instance method of [<code>Store</code>](#Store)  
<a name="ChatManager"></a>

## ChatManager
**Kind**: global class  

* [ChatManager](#ChatManager)
    * [new ChatManager(opts)](#new_ChatManager_new)
    * _instance_
        * [._shareableChannel(channel)](#ChatManager+_shareableChannel) ⇒ <code>boolean</code>
        * [.canAccess()](#ChatManager+canAccess)
        * [.dmPeerOf()](#ChatManager+dmPeerOf)
        * [.channelsFor()](#ChatManager+channelsFor)
        * [.openDm()](#ChatManager+openDm) ⇒ <code>Object</code>
        * [.post(data)](#ChatManager+post)
        * [.ingest()](#ChatManager+ingest) ⇒ <code>Object</code>
        * [.get(id)](#ChatManager+get) ⇒ <code>object</code> \| <code>null</code>
        * [.setPinned(id, [opts])](#ChatManager+setPinned) ⇒ <code>object</code>
        * [.list(channel, [opts])](#ChatManager+list)
    * _static_
        * [.groupIdOf()](#ChatManager.groupIdOf)
        * [.idOf()](#ChatManager.idOf)

<a name="new_ChatManager_new"></a>

### new ChatManager(opts)

| Param | Type | Description |
| --- | --- | --- |
| opts | <code>Object</code> |  |
| opts.store | <code>Object</code> | Shared Fabric Store. |
| [opts.groupManager] | <code>Object</code> | For channel membership. |

<a name="ChatManager+_shareableChannel"></a>

### chatManager.\_shareableChannel(channel) ⇒ <code>boolean</code>
Channel shape DeviceDataShare may replay even before the local group
contract lands (cluster-gated ingest only).

**Kind**: instance method of [<code>ChatManager</code>](#ChatManager)  

| Param | Type |
| --- | --- |
| channel | <code>\*</code> | 

<a name="ChatManager+canAccess"></a>

### chatManager.canAccess()
May `viewer` read/post this channel? Global: anyone. Group channels:
members only when enforcing (hosted mode); locally the relay is the
player's own node, so their groups are already the visible set.
DM channels: only the two participant pubkeys.
Discord `discord:<channelId>` / `discord:dm:<userId>` threads: local node
always; hosted requires an authenticated viewer.

**Kind**: instance method of [<code>ChatManager</code>](#ChatManager)  
<a name="ChatManager+dmPeerOf"></a>

### chatManager.dmPeerOf()
Other participant in a DM channel for `viewer`, or null.

**Kind**: instance method of [<code>ChatManager</code>](#ChatManager)  
<a name="ChatManager+channelsFor"></a>

### chatManager.channelsFor()
Channels visible to a viewer: global, group channels, plus DM threads
that already have messages involving the viewer.

**Kind**: instance method of [<code>ChatManager</code>](#ChatManager)  
<a name="ChatManager+openDm"></a>

### chatManager.openDm() ⇒ <code>Object</code>
Ensure a DM channel descriptor exists in the channel list (even with 0 msgs).

**Kind**: instance method of [<code>ChatManager</code>](#ChatManager)  
<a name="ChatManager+post"></a>

### chatManager.post(data)
Post a message. The id is content-derived so the same message merged
from any path converges. Returns the stored record.
Optional `attachment` (DocumentPublish) is encoded into the wire body for
global UTF-8 chat and stored as a structured field for UI / group payloads.

**Kind**: instance method of [<code>ChatManager</code>](#ChatManager)  

| Param | Type | Description |
| --- | --- | --- |
| data | <code>Object</code> | Message fields (`channel`, `body`, `author`, optional `handle` / `ts` / `attachment`). |

<a name="ChatManager+ingest"></a>

### chatManager.ingest() ⇒ <code>Object</code>
Ingest a ChatMessage pushed by a remote relay (signed batch). The signer
must be the author — nobody relays words into someone else's mouth.

**Kind**: instance method of [<code>ChatManager</code>](#ChatManager)  
<a name="ChatManager+get"></a>

### chatManager.get(id) ⇒ <code>object</code> \| <code>null</code>
Stored ChatMessage by id, or null.

**Kind**: instance method of [<code>ChatManager</code>](#ChatManager)  

| Param | Type |
| --- | --- |
| id | <code>string</code> | 

<a name="ChatManager+setPinned"></a>

### chatManager.setPinned(id, [opts]) ⇒ <code>object</code>
Toggle this node's pin flag on a stored message.

**Kind**: instance method of [<code>ChatManager</code>](#ChatManager)  

| Param | Type |
| --- | --- |
| id | <code>string</code> | 
| [opts] | <code>Object</code> | 
| [opts.pinned] | <code>boolean</code> | 
| [opts.actor] | <code>string</code> | 

<a name="ChatManager+list"></a>

### chatManager.list(channel, [opts])
Messages in a channel, ascending by ts.

**Kind**: instance method of [<code>ChatManager</code>](#ChatManager)  

| Param | Type | Description |
| --- | --- | --- |
| channel | <code>String</code> | Channel key. |
| [opts] | <code>Object</code> | { since (ISO ts, exclusive), limit } |

<a name="ChatManager.groupIdOf"></a>

### ChatManager.groupIdOf()
`group:<id>` → groupId, or null for non-group channels.

**Kind**: static method of [<code>ChatManager</code>](#ChatManager)  
<a name="ChatManager.idOf"></a>

### ChatManager.idOf()
Deterministic id for a message payload (mirror of post()).

**Kind**: static method of [<code>ChatManager</code>](#ChatManager)  
<a name="FabricNetwork"></a>

## FabricNetwork
**Kind**: global class  

* [FabricNetwork](#FabricNetwork)
    * [new FabricNetwork([settings])](#new_FabricNetwork_new)
    * _instance_
        * [._groupContractIds](#FabricNetwork+_groupContractIds) : <code>Set</code>
        * [.ready](#FabricNetwork+ready)
        * [.messageLog](#FabricNetwork+messageLog)
        * [.setGroupContractKnown(contractId, [known])](#FabricNetwork+setGroupContractKnown)
        * [.setKnownGroupContracts()](#FabricNetwork+setKnownGroupContracts)
        * [.recordMessage(direction, messageOrBuffer, [meta])](#FabricNetwork+recordMessage)
        * [.connectedAddresses()](#FabricNetwork+connectedAddresses)
        * [._signAndRelay(vectorType, body, [opts])](#FabricNetwork+_signAndRelay)
        * [.signContractMessage(contractId, type, object, [opts])](#FabricNetwork+signContractMessage)
        * [.relaySignedMessage(message, [opts])](#FabricNetwork+relaySignedMessage) ⇒ <code>object</code>
        * [.encodeOpaqueMessage(message)](#FabricNetwork+encodeOpaqueMessage) ⇒ <code>Object</code>
        * [._wrapPeerConnect(peer)](#FabricNetwork+_wrapPeerConnect) ⇒ <code>void</code>
        * [._wrapPeeringCandidateEnqueue(peer)](#FabricNetwork+_wrapPeeringCandidateEnqueue) ⇒ <code>void</code>
        * [._sanitizePeerCandidates(peer)](#FabricNetwork+_sanitizePeerCandidates) ⇒ <code>void</code>
        * [._ingestPeeringEvent(ev, kind)](#FabricNetwork+_ingestPeeringEvent)
        * [.fillPeerSlots()](#FabricNetwork+fillPeerSlots) ⇒ <code>number</code>
        * [.dialClusterCandidates(addresses, [meta])](#FabricNetwork+dialClusterCandidates) ⇒ <code>Array.&lt;string&gt;</code>
        * [.maybePublishPeeringOffer([opts])](#FabricNetwork+maybePublishPeeringOffer)
        * [.publishPeeringOffer([opts])](#FabricNetwork+publishPeeringOffer)
        * [.publishGroupContract(definition)](#FabricNetwork+publishGroupContract)
        * [.publishChat(record)](#FabricNetwork+publishChat)
        * [.publishPeerAlias(nickname)](#FabricNetwork+publishPeerAlias)
        * [.publishPeerProfile(profile)](#FabricNetwork+publishPeerProfile)
        * [.publishFleetShare(shareObject)](#FabricNetwork+publishFleetShare)
        * [.publishPeerPresence(presenceObject)](#FabricNetwork+publishPeerPresence)
        * [.publishDirectChat(payload)](#FabricNetwork+publishDirectChat)
        * [.publishNoteShare(payload)](#FabricNetwork+publishNoteShare)
        * [.publishDelegationShare(payload)](#FabricNetwork+publishDelegationShare)
        * [.publishDeviceDataShare(payload)](#FabricNetwork+publishDeviceDataShare)
        * [.publishGroupDataShare(contractId, payload)](#FabricNetwork+publishGroupDataShare)
        * [.publishDiscordCatalogShare(contractId, payload)](#FabricNetwork+publishDiscordCatalogShare)
        * [.lookupPeerRegistry(address)](#FabricNetwork+lookupPeerRegistry) ⇒ <code>Object</code> \| <code>null</code>
        * [.publishDiscordRequest(payload)](#FabricNetwork+publishDiscordRequest)
        * [.publishDiscordClaim(payload)](#FabricNetwork+publishDiscordClaim)
        * [.publishDiscordResponse(payload)](#FabricNetwork+publishDiscordResponse)
        * [.publishLookupRequest(payload)](#FabricNetwork+publishLookupRequest)
        * [.publishLookupClaim(payload)](#FabricNetwork+publishLookupClaim)
        * [.publishLookupResponse(payload)](#FabricNetwork+publishLookupResponse)
        * [.publishGameStateSnapshot(snapshot, [opts])](#FabricNetwork+publishGameStateSnapshot)
        * [.publishGroupChat(contractId, payload)](#FabricNetwork+publishGroupChat)
        * [.publishGroupVoice(contractId, type, payload)](#FabricNetwork+publishGroupVoice)
        * [.publishMessageReceived(contractId, payload)](#FabricNetwork+publishMessageReceived)
        * [.publishMessageReceipt(contractId, payload, [opts])](#FabricNetwork+publishMessageReceipt)
        * [.publishGroupChange(contractId, payload)](#FabricNetwork+publishGroupChange)
        * [.publishGroupChangeProposal(contractId, payload)](#FabricNetwork+publishGroupChangeProposal)
        * [.publishGroupChangeVote(contractId, payload)](#FabricNetwork+publishGroupChangeVote)
        * [.publishGroupJournalRequest(contractId, [opts])](#FabricNetwork+publishGroupJournalRequest)
        * [.publishGroupJournalBatch(contractId, batch)](#FabricNetwork+publishGroupJournalBatch)
        * [.publishGroupStateJournal(contractId, tip)](#FabricNetwork+publishGroupStateJournal)
        * [.publishGroupShare(contractId, payload)](#FabricNetwork+publishGroupShare)
        * [.publishGroupActivityTree(contractId, payload)](#FabricNetwork+publishGroupActivityTree)
        * [.publishFederationInvite(contractId, invite)](#FabricNetwork+publishFederationInvite)
        * [.publishFederationInviteResponse(contractId, response)](#FabricNetwork+publishFederationInviteResponse)
        * [.requestPeerInventories()](#FabricNetwork+requestPeerInventories) ⇒ <code>Object</code>
        * [.replyDocumentInventory(originName, items)](#FabricNetwork+replyDocumentInventory) ⇒ <code>boolean</code>
        * [.sendCatalogFile(peerAddress, buffer, [opts])](#FabricNetwork+sendCatalogFile) ⇒ <code>number</code>
        * [.sendCatalogFileToAddresses(addresses, buffer, [opts])](#FabricNetwork+sendCatalogFileToAddresses) ⇒ <code>number</code>
        * [.publishMarketArtifact(type, object)](#FabricNetwork+publishMarketArtifact)
        * [.publishWatchtowerAppointment(appointment, [opts])](#FabricNetwork+publishWatchtowerAppointment) ⇒ <code>object</code>
        * [.publishFederationMessage(body, [opts])](#FabricNetwork+publishFederationMessage) ⇒ <code>Object</code>
    * _static_
        * [.connectionMatchesAddress(connectionId, rosterAddress)](#FabricNetwork.connectionMatchesAddress)

<a name="new_FabricNetwork_new"></a>

### new FabricNetwork([settings])

| Param | Type |
| --- | --- |
| [settings] | <code>Object</code> | 

<a name="FabricNetwork+_groupContractIds"></a>

### fabricNetwork.\_groupContractIds : <code>Set</code>
**Kind**: instance property of [<code>FabricNetwork</code>](#FabricNetwork)  
<a name="FabricNetwork+ready"></a>

### fabricNetwork.ready
Whether the Peer is up and has identity key material.

**Kind**: instance property of [<code>FabricNetwork</code>](#FabricNetwork)  
<a name="FabricNetwork+messageLog"></a>

### fabricNetwork.messageLog
Shared Fabric wire-message ring buffer (advanced UI).

**Kind**: instance property of [<code>FabricNetwork</code>](#FabricNetwork)  
<a name="FabricNetwork+setGroupContractKnown"></a>

### fabricNetwork.setGroupContractKnown(contractId, [known])
Register (or forget) a group Federation contract id for ingest routing.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Default |
| --- | --- | --- |
| contractId | <code>string</code> |  | 
| [known] | <code>boolean</code> | <code>true</code> | 

<a name="FabricNetwork+setKnownGroupContracts"></a>

### fabricNetwork.setKnownGroupContracts()
Replace the known group-contract id set (e.g. after loading groups).

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  
<a name="FabricNetwork+recordMessage"></a>

### fabricNetwork.recordMessage(direction, messageOrBuffer, [meta])
Record a Fabric AMP Message (instance or wire buffer) in the advanced log.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type |
| --- | --- |
| direction | <code>&#x27;in&#x27;</code> \| <code>&#x27;out&#x27;</code> | 
| messageOrBuffer | <code>object</code> \| <code>Buffer</code> | 
| [meta] | <code>Object</code> | 
| [meta.peer] | <code>string</code> \| <code>null</code> | 
| [meta.via] | <code>string</code> \| <code>null</code> | 

<a name="FabricNetwork+connectedAddresses"></a>

### fabricNetwork.connectedAddresses()
Connected Fabric addresses (connection map keys, typically host:port).

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  
<a name="FabricNetwork+_signAndRelay"></a>

### fabricNetwork.\_signAndRelay(vectorType, body, [opts])
Sign a Message and optionally relay to peers. Sign-only works with an
unlocked identity even when the peer is not listening yet.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type |
| --- | --- |
| vectorType | <code>string</code> | 
| body | <code>object</code> \| <code>string</code> | 
| [opts] | <code>Object</code> | 
| [opts.to] | <code>Array.&lt;string&gt;</code> | 
| [opts.relay] | <code>boolean</code> | 
| [opts.key] | <code>object</code> | 

<a name="FabricNetwork+signContractMessage"></a>

### fabricNetwork.signContractMessage(contractId, type, object, [opts])
Sign a CONTRACT_MESSAGE without requiring peer ready (clipboard / share).

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type |
| --- | --- |
| contractId | <code>string</code> | 
| type | <code>string</code> | 
| object | <code>object</code> | 
| [opts] | <code>Object</code> | 
| [opts.relay] | <code>boolean</code> | 

<a name="FabricNetwork+relaySignedMessage"></a>

### fabricNetwork.relaySignedMessage(message, [opts]) ⇒ <code>object</code>
Relay an already-signed AMP Message (same bytes as a clipboard `fabric:` clip).
Does not re-sign. Used so mesh GroupOffer / FederationContractInvite frames
are bit-identical to Import… paste.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  
**Returns**: <code>object</code> - message  

| Param | Type | Description |
| --- | --- | --- |
| message | <code>object</code> | Fabric Message |
| [opts] | <code>Object</code> |  |
| [opts.to] | <code>Array.&lt;string&gt;</code> |  |
| [opts.relay] | <code>boolean</code> |  |
| [opts.record] | <code>boolean</code> | When false, skip a second message-log row |

<a name="FabricNetwork+encodeOpaqueMessage"></a>

### fabricNetwork.encodeOpaqueMessage(message) ⇒ <code>Object</code>
Encode a signed Message as a `fabric:` share.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type |
| --- | --- |
| message | <code>object</code> | 

<a name="FabricNetwork+_wrapPeerConnect"></a>

### fabricNetwork.\_wrapPeerConnect(peer) ⇒ <code>void</code>
Core `Peer.start` / `_fillPeerSlots` call `_connect` with registry keys.
Canonicalize so `65.21.231.149:7778` cannot TCP-dial a closed port.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type |
| --- | --- |
| peer | <code>object</code> | 

<a name="FabricNetwork+_wrapPeeringCandidateEnqueue"></a>

### fabricNetwork.\_wrapPeeringCandidateEnqueue(peer) ⇒ <code>void</code>
Core Peer enqueues gossip itself; wrap so stale `:7778` hubs and self IPs never queue.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type |
| --- | --- |
| peer | <code>object</code> | 

<a name="FabricNetwork+_sanitizePeerCandidates"></a>

### fabricNetwork.\_sanitizePeerCandidates(peer) ⇒ <code>void</code>
Drop or rewrite candidates already sitting in the Peer queue (peersDb / gossip).

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type |
| --- | --- |
| peer | <code>object</code> | 

<a name="FabricNetwork+_ingestPeeringEvent"></a>

### fabricNetwork.\_ingestPeeringEvent(ev, kind)
Enqueue host:port from offer/gossip and dial open slots.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type |
| --- | --- |
| ev | <code>Object</code> | 
| [ev.message] | <code>object</code> | 
| kind | <code>&#x27;offer&#x27;</code> \| <code>&#x27;gossip&#x27;</code> | 

<a name="FabricNetwork+fillPeerSlots"></a>

### fabricNetwork.fillPeerSlots() ⇒ <code>number</code>
Dial queued peering candidates into open connection slots.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  
**Returns**: <code>number</code> - remaining candidate count  
<a name="FabricNetwork+dialClusterCandidates"></a>

### fabricNetwork.dialClusterCandidates(addresses, [meta]) ⇒ <code>Array.&lt;string&gt;</code>
TCP-dial cluster siblings from `account.peers` (LAN / advertise). Skips
self, loopback (unless allowed), and network hubs. WebRTC is a browser
Bridge path — this Node Peer does not signal Hub WebRTC.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  
**Returns**: <code>Array.&lt;string&gt;</code> - queued `host:port`  

| Param | Type |
| --- | --- |
| addresses | <code>Array.&lt;string&gt;</code> | 
| [meta] | <code>Object</code> | 
| [meta.pubkey] | <code>string</code> | 
| [meta.allowLoopback] | <code>boolean</code> | 

<a name="FabricNetwork+maybePublishPeeringOffer"></a>

### fabricNetwork.maybePublishPeeringOffer([opts])
When under capacity and advertise host + opt-in broadcast are set, publish
P2P_PEERING_OFFER so hubs / peers can gossip this node into open slots.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| [opts] | <code>Object</code> |  |
| [opts.force] | <code>boolean</code> | Skip throttle; still requires advertise host.   When force=true, skips broadcastPeering gate (Announce now). |

<a name="FabricNetwork+publishPeeringOffer"></a>

### fabricNetwork.publishPeeringOffer([opts])
Force one P2P_PEERING_OFFER (Announce now). Requires advertise host.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Default |
| --- | --- | --- |
| [opts] | <code>Object</code> |  | 
| [opts.force] | <code>boolean</code> | <code>true</code> | 

<a name="FabricNetwork+publishGroupContract"></a>

### fabricNetwork.publishGroupContract(definition)
Publish a Group Federation genesis (CONTRACT_PUBLISH).

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| definition | <code>Object</code> | From [groupContractDefinition](groupContractDefinition) |

<a name="FabricNetwork+publishChat"></a>

### fabricNetwork.publishChat(record)
Publish a chat record as first-class `P2P_CHAT_MESSAGE` (global only on
the LiveRelay path; group chat uses [#publishGroupChat](#publishGroupChat)).
Wire body = raw UTF-8 message text only (no JSON / handle). Author is AMP signature.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| record | <code>Object</code> | ChatManager record |

<a name="FabricNetwork+publishPeerAlias"></a>

### fabricNetwork.publishPeerAlias(nickname)
Broadcast personal nickname as first-class `P2P_PEER_ALIAS` (UTF-8 body).

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type |
| --- | --- |
| nickname | <code>string</code> | 

<a name="FabricNetwork+publishPeerProfile"></a>

### fabricNetwork.publishPeerProfile(profile)
Broadcast local social profile under the GoonCitizen contract namespace.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| profile | <code>object</code> | from [buildLocalProfile](buildLocalProfile) |

<a name="FabricNetwork+publishFleetShare"></a>

### fabricNetwork.publishFleetShare(shareObject)
Broadcast a personal Starjump fleet under the GoonCitizen contract.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| shareObject | <code>object</code> | from [buildFleetShareObject](buildFleetShareObject) |

<a name="FabricNetwork+publishPeerPresence"></a>

### fabricNetwork.publishPeerPresence(presenceObject)
Broadcast local online presence + current ship under the GoonCitizen contract.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| presenceObject | <code>object</code> | from [buildPresenceShareObject](buildPresenceShareObject) |

<a name="FabricNetwork+publishDirectChat"></a>

### fabricNetwork.publishDirectChat(payload)
Publish a 1:1 DirectChat under the GoonCitizen contract namespace.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| payload | <code>Object</code> | DirectChat fields (`channel`, `peerA`, `peerB`, `author`, `body`, optional `handle` / `ts` / `id`). |

<a name="FabricNetwork+publishNoteShare"></a>

### fabricNetwork.publishNoteShare(payload)
Publish an identity note share or update under the GoonCitizen namespace.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| payload | <code>Object</code> | NoteShare / NoteUpdate fields |

<a name="FabricNetwork+publishDelegationShare"></a>

### fabricNetwork.publishDelegationShare(payload)
Relay one identity grant or revoke frame under GoonCitizen.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| payload | <code>Object</code> |  |
| payload.frame | <code>string</code> | `fabric:` `DELEGATION_GRANT` or `DELEGATION_REVOKE` |

<a name="FabricNetwork+publishDeviceDataShare"></a>

### fabricNetwork.publishDeviceDataShare(payload)
Gossip a cluster-gated account snapshot to linked signers.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| payload | <code>Object</code> | DeviceDataShare fields |

<a name="FabricNetwork+publishGroupDataShare"></a>

### fabricNetwork.publishGroupDataShare(contractId, payload)
Publish pack-typed group data on a Federation contract (chat catalogs /
messages, opt-in play times; unknown packs are dropped by receivers).

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| contractId | <code>string</code> |  |
| payload | <code>Object</code> | GroupDataShare fields |

<a name="FabricNetwork+publishDiscordCatalogShare"></a>

### fabricNetwork.publishDiscordCatalogShare(contractId, payload)
Publish a compact Discord guild catalog under a Group Federation contract.
Wraps into GroupDataShare (legacy DiscordCatalogShare type is still ingested).

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| contractId | <code>string</code> |  |
| payload | <code>Object</code> | DiscordCatalogShare or GroupDataShare fields |

<a name="FabricNetwork+lookupPeerRegistry"></a>

### fabricNetwork.lookupPeerRegistry(address) ⇒ <code>Object</code> \| <code>null</code>
Look up a peer registry entry by Fabric address (best-effort).

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type |
| --- | --- |
| address | <code>string</code> | 

<a name="FabricNetwork+publishDiscordRequest"></a>

### fabricNetwork.publishDiscordRequest(payload)
Discord bot coordination — inbound user request (GoonCitizen namespace).

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| payload | <code>Object</code> | DiscordRequest object |

<a name="FabricNetwork+publishDiscordClaim"></a>

### fabricNetwork.publishDiscordClaim(payload)
Discord bot coordination — exclusive claim (first-wins).

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| payload | <code>Object</code> | DiscordClaim object |

<a name="FabricNetwork+publishDiscordResponse"></a>

### fabricNetwork.publishDiscordResponse(payload)
Discord bot coordination — handler outcome / Discord reply record.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| payload | <code>Object</code> | DiscordResponse object |

<a name="FabricNetwork+publishLookupRequest"></a>

### fabricNetwork.publishLookupRequest(payload)
Chat `/lookup` coordination — public listing query (GoonCitizen namespace).

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| payload | <code>Object</code> | LookupRequest object |

<a name="FabricNetwork+publishLookupClaim"></a>

### fabricNetwork.publishLookupClaim(payload)
Chat `/lookup` — exclusive claim (first-wins).

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| payload | <code>Object</code> | LookupClaim object |

<a name="FabricNetwork+publishLookupResponse"></a>

### fabricNetwork.publishLookupResponse(payload)
Chat `/lookup` — winner's reply payload.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| payload | <code>Object</code> | LookupResponse object |

<a name="FabricNetwork+publishGameStateSnapshot"></a>

### fabricNetwork.publishGameStateSnapshot(snapshot, [opts])
Publish a compact cumulative game-state snapshot for Hub sidechain sync.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| snapshot | <code>Object</code> | from functions/gooncitizenGameState.buildGameStateSnapshot |
| [opts] | <code>Object</code> | Optional Fabric addresses; omit to broadcast |
| [opts.to] | <code>Array.&lt;string&gt;</code> |  |

<a name="FabricNetwork+publishGroupChat"></a>

### fabricNetwork.publishGroupChat(contractId, payload)
**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| contractId | <code>string</code> | Group Federation contract id |
| payload | <code>Object</code> | GroupChat object |

<a name="FabricNetwork+publishGroupVoice"></a>

### fabricNetwork.publishGroupVoice(contractId, type, payload)
Ephemeral group voice: presence, and call setup sealed to one member. Not journaled.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| contractId | <code>string</code> |  |
| type | <code>string</code> | GroupVoiceJoin | GroupVoiceLeave | GroupVoiceSpeaking |
| payload | <code>Object</code> |  |

<a name="FabricNetwork+publishMessageReceived"></a>

### fabricNetwork.publishMessageReceived(contractId, payload)
Phase-1 delivery ACK — Fabric CONTRACT_MESSAGE under the group contract.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| contractId | <code>string</code> |  |
| payload | <code>Object</code> | { messageId, receivedAt?, chatMessageId? } |

<a name="FabricNetwork+publishMessageReceipt"></a>

### fabricNetwork.publishMessageReceipt(contractId, payload, [opts])
Phase-2 delivery receipt — Fabric CONTRACT_MESSAGE (stored + relayed like GroupChat).

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| contractId | <code>string</code> |  |
| payload | <code>Object</code> | { messageId, receiptAt?, receiptSig?, chatMessageId? } |
| [opts] | <code>Object</code> | forwarded to `_publishContractMessage` / `_signAndRelay` |
| [opts.relay] | <code>boolean</code> |  |

<a name="FabricNetwork+publishGroupChange"></a>

### fabricNetwork.publishGroupChange(contractId, payload)
**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| contractId | <code>string</code> |  |
| payload | <code>Object</code> | GroupChange object |

<a name="FabricNetwork+publishGroupChangeProposal"></a>

### fabricNetwork.publishGroupChangeProposal(contractId, payload)
**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| contractId | <code>string</code> |  |
| payload | <code>Object</code> | GroupChangeProposal object |

<a name="FabricNetwork+publishGroupChangeVote"></a>

### fabricNetwork.publishGroupChangeVote(contractId, payload)
**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| contractId | <code>string</code> |  |
| payload | <code>Object</code> | GroupChangeVote object |

<a name="FabricNetwork+publishGroupJournalRequest"></a>

### fabricNetwork.publishGroupJournalRequest(contractId, [opts])
Request missing Statechain journal rows from peers that know this contract.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type |
| --- | --- |
| contractId | <code>string</code> | 
| [opts] | <code>Object</code> | 
| [opts.fromClock] | <code>number</code> | 
| [opts.groupId] | <code>string</code> | 

<a name="FabricNetwork+publishGroupJournalBatch"></a>

### fabricNetwork.publishGroupJournalBatch(contractId, batch)
Reply with replayable journal entries + tip Schnorr signatures.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| contractId | <code>string</code> |  |
| batch | <code>object</code> | GroupJournalBatch body |

<a name="FabricNetwork+publishGroupStateJournal"></a>

### fabricNetwork.publishGroupStateJournal(contractId, tip)
Publish a tip attestation (stateDigest + member Schnorr signatures).

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| contractId | <code>string</code> |  |
| tip | <code>object</code> | GroupStateJournal body |

<a name="FabricNetwork+publishGroupShare"></a>

### fabricNetwork.publishGroupShare(contractId, payload)
**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| contractId | <code>string</code> |  |
| payload | <code>Object</code> | GroupShare object `{ kind, object, … }` |

<a name="FabricNetwork+publishGroupActivityTree"></a>

### fabricNetwork.publishGroupActivityTree(contractId, payload)
Publish a Merkle activity tree into a Group Contract namespace.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| contractId | <code>string</code> |  |
| payload | <code>Object</code> | GroupActivityTree body (root, digests, counts, …) |

<a name="FabricNetwork+publishFederationInvite"></a>

### fabricNetwork.publishFederationInvite(contractId, invite)
**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| contractId | <code>string</code> |  |
| invite | <code>Object</code> | FederationContractInvite fields/object |

<a name="FabricNetwork+publishFederationInviteResponse"></a>

### fabricNetwork.publishFederationInviteResponse(contractId, response)
**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type | Description |
| --- | --- | --- |
| contractId | <code>string</code> |  |
| response | <code>Object</code> | FederationContractInviteResponse fields/object |

<a name="FabricNetwork+requestPeerInventories"></a>

### fabricNetwork.requestPeerInventories() ⇒ <code>Object</code>
Ask every connected Fabric peer for their published document catalog.
Replies arrive as `inventoryResponse` / handler `onInventoryResponse`.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  
<a name="FabricNetwork+replyDocumentInventory"></a>

### fabricNetwork.replyDocumentInventory(originName, items) ⇒ <code>boolean</code>
Reply to `P2P_INVENTORY_REQUEST` with this node's published catalog items.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type |
| --- | --- |
| originName | <code>string</code> | 
| items | <code>Array.&lt;object&gt;</code> | 

<a name="FabricNetwork+sendCatalogFile"></a>

### fabricNetwork.sendCatalogFile(peerAddress, buffer, [opts]) ⇒ <code>number</code>
Push a catalog blob as AMP-sized `P2P_FILE_SEND` frames to one TCP peer.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  
**Returns**: <code>number</code> - frames written  

| Param | Type |
| --- | --- |
| peerAddress | <code>string</code> | 
| buffer | <code>Buffer</code> | 
| [opts] | <code>Object</code> | 
| [opts.documentId] | <code>string</code> | 

<a name="FabricNetwork+sendCatalogFileToAddresses"></a>

### fabricNetwork.sendCatalogFileToAddresses(addresses, buffer, [opts]) ⇒ <code>number</code>
Send a catalog blob to every currently connected address in `addresses`.

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type |
| --- | --- |
| addresses | <code>Array.&lt;string&gt;</code> | 
| buffer | <code>Buffer</code> | 
| [opts] | <code>Object</code> | 

<a name="FabricNetwork+publishMarketArtifact"></a>

### fabricNetwork.publishMarketArtifact(type, object)
Publish a market artifact (`AvailabilityCommitment` / `AvailabilityResponse`
/ `FraudProof`) under the Fabric document-market namespace shared with Hub
`services/challenge.js` (`SHA256('fabric-document-market')`).

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type |
| --- | --- |
| type | <code>string</code> | 
| object | <code>object</code> | 

<a name="FabricNetwork+publishWatchtowerAppointment"></a>

### fabricNetwork.publishWatchtowerAppointment(appointment, [opts]) ⇒ <code>object</code>
File a signed `WatchtowerAppointment` with peered Fabric nodes under the
watchtower contract (`sha256('fabric-watchtower')`).

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  
**Returns**: <code>object</code> - signed Message  

| Param | Type |
| --- | --- |
| appointment | <code>object</code> | 
| [opts] | <code>object</code> | 

<a name="FabricNetwork+publishFederationMessage"></a>

### fabricNetwork.publishFederationMessage(body, [opts]) ⇒ <code>Object</code>
Sign and relay a named-federation body (`@fabric/core` `Federation`
message builders) as-is, so Hub and Passport members read the same frame.
Signed even when the peer is down (relayed once it is up via sync).

**Kind**: instance method of [<code>FabricNetwork</code>](#FabricNetwork)  
**Returns**: <code>Object</code> - signed Message  

| Param | Type | Description |
| --- | --- | --- |
| body | <code>Object</code> | Federation message (`contract` = federation id) |
| [opts] | <code>Object</code> |  |

<a name="FabricNetwork.connectionMatchesAddress"></a>

### FabricNetwork.connectionMatchesAddress(connectionId, rosterAddress)
True when `connectionId` matches a roster address (exact or host match).

**Kind**: static method of [<code>FabricNetwork</code>](#FabricNetwork)  

| Param | Type |
| --- | --- |
| connectionId | <code>string</code> | 
| rosterAddress | <code>string</code> | 

<a name="GoonDelegation"></a>

## GoonDelegation
**Kind**: global class  

* [GoonDelegation](#GoonDelegation)
    * [new GoonDelegation(settings)](#new_GoonDelegation_new)
    * [.pubkey](#GoonDelegation+pubkey)
    * [.mailboxes](#GoonDelegation+mailboxes)
    * [.take(frame, [origin])](#GoonDelegation+take) ⇒ <code>Promise.&lt;object&gt;</code>
    * [.pollMailboxes()](#GoonDelegation+pollMailboxes) ⇒ <code>Promise.&lt;number&gt;</code>
    * [.pending()](#GoonDelegation+pending) ⇒ <code>Promise.&lt;Array.&lt;object&gt;&gt;</code>
    * [.answer(hash, action, [options])](#GoonDelegation+answer) ⇒ <code>Promise.&lt;{status: number, json: object}&gt;</code>
    * [.signers()](#GoonDelegation+signers) ⇒ <code>Promise.&lt;object&gt;</code>
    * [.revoke(hash)](#GoonDelegation+revoke) ⇒ <code>Promise.&lt;object&gt;</code>
    * [.unlink(pubkey)](#GoonDelegation+unlink) ⇒ <code>Promise.&lt;{ok: true, revoked: Array.&lt;string&gt;}&gt;</code>
    * [.pairing()](#GoonDelegation+pairing) ⇒ <code>object</code> \| <code>null</code>
    * [.invite(hub)](#GoonDelegation+invite) ⇒ <code>Promise.&lt;object&gt;</code>
    * [.accept(invitation)](#GoonDelegation+accept) ⇒ <code>Promise.&lt;object&gt;</code>
    * [.confirm(scopesRaw)](#GoonDelegation+confirm) ⇒ <code>Promise.&lt;object&gt;</code>
    * [.cancelPairing()](#GoonDelegation+cancelPairing) ⇒ <code>Promise.&lt;{ok: true}&gt;</code>
    * [.identityFrames()](#GoonDelegation+identityFrames) ⇒ <code>Promise.&lt;Array.&lt;string&gt;&gt;</code>

<a name="new_GoonDelegation_new"></a>

### new GoonDelegation(settings)

| Param | Type | Default | Description |
| --- | --- | --- | --- |
| settings | <code>Object</code> |  |  |
| settings.key | <code>Object</code> |  | The player's identity key (private). |
| settings.network | <code>string</code> |  |  |
| [settings.registerStore] | <code>Object</code> |  | Register Store; in memory when omitted. |
| settings.getAccount | <code>function</code> |  | `({ network, account }) => account|null`. |
| [settings.approve] | <code>function</code> |  | `(prompt) => Promise<boolean>` native dialog; loopback pairing needs it. |
| [settings.loopback] | <code>boolean</code> | <code>true</code> | Answer Passport on this computer. |
| [settings.mailboxes] | <code>Array.&lt;string&gt;</code> |  | Hub origins whose mailboxes this app reads. |
| [settings.extensionIds] | <code>Array.&lt;string&gt;</code> |  | Chrome Passport ids. |
| [settings.allowlist] | <code>Object</code> |  | Options for `isAllowedFabricHub` (`extra`). |
| [settings.fetch] | <code>function</code> |  |  |
| [settings.now] | <code>function</code> |  |  |

<a name="GoonDelegation+pubkey"></a>

### goonDelegation.pubkey
Compressed pubkey of the player's delegation identity.

**Kind**: instance property of [<code>GoonDelegation</code>](#GoonDelegation)  
<a name="GoonDelegation+mailboxes"></a>

### goonDelegation.mailboxes
Hub origins this app pairs through and reads mail from.

**Kind**: instance property of [<code>GoonDelegation</code>](#GoonDelegation)  
<a name="GoonDelegation+take"></a>

### goonDelegation.take(frame, [origin]) ⇒ <code>Promise.&lt;object&gt;</code>
A frame addressed to this player arrived (a mailbox on this relay, or
one this app read).

**Kind**: instance method of [<code>GoonDelegation</code>](#GoonDelegation)  

| Param | Type | Description |
| --- | --- | --- |
| frame | <code>string</code> \| <code>Buffer</code> |  |
| [origin] | <code>string</code> | Mailbox the frame came from (results go back there). |

<a name="GoonDelegation+pollMailboxes"></a>

### goonDelegation.pollMailboxes() ⇒ <code>Promise.&lt;number&gt;</code>
Read every mailbox once.

**Kind**: instance method of [<code>GoonDelegation</code>](#GoonDelegation)  
**Returns**: <code>Promise.&lt;number&gt;</code> - frames taken  
<a name="GoonDelegation+pending"></a>

### goonDelegation.pending() ⇒ <code>Promise.&lt;Array.&lt;object&gt;&gt;</code>
Requests waiting for the player, oldest first.

**Kind**: instance method of [<code>GoonDelegation</code>](#GoonDelegation)  
<a name="GoonDelegation+answer"></a>

### goonDelegation.answer(hash, action, [options]) ⇒ <code>Promise.&lt;{status: number, json: object}&gt;</code>
The player signs or declines a request; the requester gets the result
from the mailbox it asked through (or from loopback, where Passport polls).

**Kind**: instance method of [<code>GoonDelegation</code>](#GoonDelegation)  

| Param | Type |
| --- | --- |
| hash | <code>string</code> | 
| action | <code>&#x27;sign&#x27;</code> \| <code>&#x27;decline&#x27;</code> | 
| [options] | <code>Object</code> | 

<a name="GoonDelegation+signers"></a>

### goonDelegation.signers() ⇒ <code>Promise.&lt;object&gt;</code>
Linked signers: pairings and grants both ways, plus identity-linked keys.

**Kind**: instance method of [<code>GoonDelegation</code>](#GoonDelegation)  
<a name="GoonDelegation+revoke"></a>

### goonDelegation.revoke(hash) ⇒ <code>Promise.&lt;object&gt;</code>
Withdraw a grant the player made; the grantee finds the revocation in the mailboxes.

**Kind**: instance method of [<code>GoonDelegation</code>](#GoonDelegation)  

| Param | Type |
| --- | --- |
| hash | <code>string</code> | 

<a name="GoonDelegation+unlink"></a>

### goonDelegation.unlink(pubkey) ⇒ <code>Promise.&lt;{ok: true, revoked: Array.&lt;string&gt;}&gt;</code>
Withdraw every grant the player gave one signer.

**Kind**: instance method of [<code>GoonDelegation</code>](#GoonDelegation)  

| Param | Type |
| --- | --- |
| pubkey | <code>string</code> | 

<a name="GoonDelegation+pairing"></a>

### goonDelegation.pairing() ⇒ <code>object</code> \| <code>null</code>
The pairing in progress, for the dashboard (no nonces).

**Kind**: instance method of [<code>GoonDelegation</code>](#GoonDelegation)  
<a name="GoonDelegation+invite"></a>

### goonDelegation.invite(hub) ⇒ <code>Promise.&lt;object&gt;</code>
Show an invitation on a Hub; the other side takes it and both match the code.

**Kind**: instance method of [<code>GoonDelegation</code>](#GoonDelegation)  
**Returns**: <code>Promise.&lt;object&gt;</code> - the pairing view  

| Param | Type |
| --- | --- |
| hub | <code>string</code> | 

<a name="GoonDelegation+accept"></a>

### goonDelegation.accept(invitation) ⇒ <code>Promise.&lt;object&gt;</code>
Take an invitation another signer shows.

**Kind**: instance method of [<code>GoonDelegation</code>](#GoonDelegation)  
**Returns**: <code>Promise.&lt;object&gt;</code> - the pairing view  

| Param | Type | Description |
| --- | --- | --- |
| invitation | <code>string</code> | `fabric:` link offer |

<a name="GoonDelegation+confirm"></a>

### goonDelegation.confirm(scopesRaw) ⇒ <code>Promise.&lt;object&gt;</code>
The player matched the code: grant what they chose, then take the other side's grant.

**Kind**: instance method of [<code>GoonDelegation</code>](#GoonDelegation)  
**Returns**: <code>Promise.&lt;object&gt;</code> - the pairing view  

| Param | Type |
| --- | --- |
| scopesRaw | <code>Array.&lt;string&gt;</code> | 

<a name="GoonDelegation+cancelPairing"></a>

### goonDelegation.cancelPairing() ⇒ <code>Promise.&lt;{ok: true}&gt;</code>
Stop the pairing in progress and close its link on the Hub.

**Kind**: instance method of [<code>GoonDelegation</code>](#GoonDelegation)  
<a name="GoonDelegation+identityFrames"></a>

### goonDelegation.identityFrames() ⇒ <code>Promise.&lt;Array.&lt;string&gt;&gt;</code>
Every identity grant and revoke this app holds, as `fabric:` frames (to gossip).

**Kind**: instance method of [<code>GoonDelegation</code>](#GoonDelegation)  
<a name="GroupWallets"></a>

## GroupWallets
**Kind**: global class  

* [GroupWallets](#GroupWallets)
    * [new GroupWallets(settings)](#new_GroupWallets_new)
    * [.cosignerOf(group, member)](#GroupWallets+cosignerOf) ⇒ <code>string</code> \| <code>null</code>
    * [.missingCosigners(group)](#GroupWallets+missingCosigners) ⇒ <code>Array.&lt;string&gt;</code>
    * [.descriptor(group)](#GroupWallets+descriptor) ⇒ <code>Object</code> \| <code>null</code>
    * [.federation(group)](#GroupWallets+federation) ⇒ <code>Object</code> \| <code>null</code>
    * [.federations(group)](#GroupWallets+federations) ⇒ <code>Array.&lt;Object&gt;</code>
    * [.wallet(group, [viewer])](#GroupWallets+wallet) ⇒ <code>Object</code>
    * [.withdrawals(groupId)](#GroupWallets+withdrawals) ⇒ <code>Array.&lt;Object&gt;</code>
    * [.view(w)](#GroupWallets+view) ⇒ <code>Object</code>
    * [.request(group, actor, opts)](#GroupWallets+request) ⇒ <code>Promise.&lt;Object&gt;</code>
    * [.approve(group, requestId, actor, [opts])](#GroupWallets+approve) ⇒ <code>Promise.&lt;Object&gt;</code>
    * [.receive(body, signer)](#GroupWallets+receive) ⇒ <code>Promise.&lt;boolean&gt;</code>
    * [.pendingMemberships(groupId)](#GroupWallets+pendingMemberships) ⇒ <code>Array.&lt;Object&gt;</code>
    * [._knownFederation()](#GroupWallets+_knownFederation)

<a name="new_GroupWallets_new"></a>

### new GroupWallets(settings)

| Param | Type | Default | Description |
| --- | --- | --- | --- |
| settings | <code>Object</code> |  |  |
| settings.store | <code>Object</code> |  | Register store (`get` / `put` / `all`) |
| [settings.network] | <code>string</code> \| <code>function</code> | <code>&quot;&#x27;regtest&#x27;&quot;</code> | Bitcoin network name, or `() => name` |
| [settings.allowMainnet] | <code>boolean</code> | <code>false</code> | Allow withdrawals on mainnet |
| [settings.maxFeeSats] | <code>number</code> | <code>100000</code> | Highest withdrawal fee this node signs |
| [settings.signingKey] | <code>function</code> |  | `(network) => Key|null` — the unlocked local   cosigner key for the wallet network |
| [settings.publish] | <code>function</code> |  | `(body) => void` — send a federation message |
| [settings.chain] | <code>Object</code> |  | `{ scan(address), rawTransaction(txid, { height }), broadcast(txHex) }` |
| [settings.groups] | <code>function</code> |  | `() => Array<Group>` — this node's groups, to recognise   the current federation of a group whose wallet was never opened here |

<a name="GroupWallets+cosignerOf"></a>

### groupWallets.cosignerOf(group, member) ⇒ <code>string</code> \| <code>null</code>
A member's cosigner key for the wallet network.

**Kind**: instance method of [<code>GroupWallets</code>](#GroupWallets)  

| Param | Type | Description |
| --- | --- | --- |
| group | <code>Object</code> |  |
| member | <code>string</code> | Identity pubkey. |

<a name="GroupWallets+missingCosigners"></a>

### groupWallets.missingCosigners(group) ⇒ <code>Array.&lt;string&gt;</code>
Signers that have not published a cosigner key for the wallet network.

**Kind**: instance method of [<code>GroupWallets</code>](#GroupWallets)  
**Returns**: <code>Array.&lt;string&gt;</code> - identity pubkeys  

| Param | Type |
| --- | --- |
| group | <code>Object</code> | 

<a name="GroupWallets+descriptor"></a>

### groupWallets.descriptor(group) ⇒ <code>Object</code> \| <code>null</code>
Canonical federation descriptor for a group's current signers.

**Kind**: instance method of [<code>GroupWallets</code>](#GroupWallets)  
**Returns**: <code>Object</code> \| <code>null</code> - descriptor, or null when the group has no signers
  or a signer has no cosigner key yet  

| Param | Type | Description |
| --- | --- | --- |
| group | <code>Object</code> | Group (or its JSON) |

<a name="GroupWallets+federation"></a>

### groupWallets.federation(group) ⇒ <code>Object</code> \| <code>null</code>
The group's current federation, remembered so its vault stays spendable
after the signers change.

**Kind**: instance method of [<code>GroupWallets</code>](#GroupWallets)  

| Param | Type |
| --- | --- |
| group | <code>Object</code> | 

<a name="GroupWallets+federations"></a>

### groupWallets.federations(group) ⇒ <code>Array.&lt;Object&gt;</code>
Every federation this node has seen for a group, current first.

**Kind**: instance method of [<code>GroupWallets</code>](#GroupWallets)  

| Param | Type |
| --- | --- |
| group | <code>Object</code> | 

<a name="GroupWallets+wallet"></a>

### groupWallets.wallet(group, [viewer]) ⇒ <code>Object</code>
Wallet view: current vault plus earlier ones.

**Kind**: instance method of [<code>GroupWallets</code>](#GroupWallets)  

| Param | Type | Default | Description |
| --- | --- | --- | --- |
| group | <code>Object</code> |  |  |
| [viewer] | <code>string</code> | <code>null</code> | pubkey of the viewer (for `viewerIsSigner`) |

<a name="GroupWallets+withdrawals"></a>

### groupWallets.withdrawals(groupId) ⇒ <code>Array.&lt;Object&gt;</code>
Withdrawals for a group, newest first (without the funding transaction).

**Kind**: instance method of [<code>GroupWallets</code>](#GroupWallets)  

| Param | Type |
| --- | --- |
| groupId | <code>string</code> | 

<a name="GroupWallets+view"></a>

### groupWallets.view(w) ⇒ <code>Object</code>
Public view of a withdrawal record.

**Kind**: instance method of [<code>GroupWallets</code>](#GroupWallets)  

| Param | Type |
| --- | --- |
| w | <code>Object</code> | 

<a name="GroupWallets+request"></a>

### groupWallets.request(group, actor, opts) ⇒ <code>Promise.&lt;Object&gt;</code>
Request a withdrawal from one of the group's vaults. Any signer of that
vault may ask; the request is signed by this node right away when the
requester is the unlocked local identity.

**Kind**: instance method of [<code>GroupWallets</code>](#GroupWallets)  
**Returns**: <code>Promise.&lt;Object&gt;</code> - withdrawal view  

| Param | Type | Description |
| --- | --- | --- |
| group | <code>Object</code> |  |
| actor | <code>string</code> | requester identity pubkey |
| opts | <code>Object</code> | `{ destinationAddress, amountSats, feeSats, federationId?, fundedTxHex?, txid?, vout? }` |

<a name="GroupWallets+approve"></a>

### groupWallets.approve(group, requestId, actor, [opts]) ⇒ <code>Promise.&lt;Object&gt;</code>
Add a signer's signatures to a pending withdrawal. Without `signatures`
the unlocked local cosigner key signs (it must be `actor`'s).

**Kind**: instance method of [<code>GroupWallets</code>](#GroupWallets)  
**Returns**: <code>Promise.&lt;Object&gt;</code> - withdrawal view  

| Param | Type | Description |
| --- | --- | --- |
| group | <code>Object</code> |  |
| requestId | <code>string</code> |  |
| actor | <code>string</code> | signer identity pubkey |
| [opts] | <code>Object</code> | `{ signatures? }` from [Federation.signWithdrawal](Federation.signWithdrawal) |

<a name="GroupWallets+receive"></a>

### groupWallets.receive(body, signer) ⇒ <code>Promise.&lt;boolean&gt;</code>
Handle a federation `CONTRACT_MESSAGE` body from the mesh.

**Kind**: instance method of [<code>GroupWallets</code>](#GroupWallets)  
**Returns**: <code>Promise.&lt;boolean&gt;</code> - true when the message was for one of our group federations  

| Param | Type | Description |
| --- | --- | --- |
| body | <code>Object</code> |  |
| signer | <code>string</code> | verified frame author |

<a name="GroupWallets+pendingMemberships"></a>

### groupWallets.pendingMemberships(groupId) ⇒ <code>Array.&lt;Object&gt;</code>
Signer changes announced by a signer that this node's group state does
not show yet.

**Kind**: instance method of [<code>GroupWallets</code>](#GroupWallets)  

| Param | Type |
| --- | --- |
| groupId | <code>string</code> | 

<a name="GroupWallets+_knownFederation"></a>

### groupWallets.\_knownFederation()
Stored federation, else the current federation of one of this node's groups.

**Kind**: instance method of [<code>GroupWallets</code>](#GroupWallets)  
<a name="MarketManager"></a>

## MarketManager
**Kind**: global class  

* [MarketManager](#MarketManager)
    * [new MarketManager([settings])](#new_MarketManager_new)
    * [.agentEnabled](#MarketManager+agentEnabled) ⇒ <code>boolean</code>
    * [.channelsEnabled](#MarketManager+channelsEnabled) ⇒ <code>boolean</code>
    * [.attach(deps)](#MarketManager+attach)
    * [._ensureAgent()](#MarketManager+_ensureAgent) ⇒ <code>MarketAgent</code> \| <code>null</code>
    * [.start()](#MarketManager+start)
    * [.agentStatus()](#MarketManager+agentStatus) ⇒ <code>Object</code>
    * [.agentWant(body)](#MarketManager+agentWant)
    * [.agentForget(documentId)](#MarketManager+agentForget)
    * [.agentConfigure(body)](#MarketManager+agentConfigure)
    * [.persist()](#MarketManager+persist) ⇒ <code>object</code> \| <code>null</code>
    * [.ingestInventoryResponse(ev)](#MarketManager+ingestInventoryResponse) ⇒ <code>Array.&lt;object&gt;</code>
    * [.chunkIndex([filter])](#MarketManager+chunkIndex) ⇒ <code>Object.&lt;string, Array.&lt;object&gt;&gt;</code>
    * [.planFor()](#MarketManager+planFor)
    * [._ensureChannels()](#MarketManager+_ensureChannels) ⇒ <code>object</code> \| <code>null</code>
    * [.fileWatchtowerAppointment(appointment)](#MarketManager+fileWatchtowerAppointment) ⇒ <code>object</code> \| <code>null</code>
    * [.ingestChannelMessage(body, [meta])](#MarketManager+ingestChannelMessage) ⇒ <code>object</code> \| <code>null</code>
    * [.onBitcoinBlock(payload)](#MarketManager+onBitcoinBlock) ⇒ <code>object</code> \| <code>null</code>
    * [.channelsStatus()](#MarketManager+channelsStatus) ⇒ <code>object</code>
    * [.channelOpen(body)](#MarketManager+channelOpen)
    * [.ingestFraudProof(body, [ctx])](#MarketManager+ingestFraudProof) ⇒ <code>object</code>
    * [.providerPubkey()](#MarketManager+providerPubkey)
    * [.commitAvailability(opts)](#MarketManager+commitAvailability) ⇒ <code>object</code>
    * [.onAvailabilityChallenge(challenge, [opts])](#MarketManager+onAvailabilityChallenge) ⇒ <code>object</code> \| <code>null</code>
    * [.publishWrongfulPenalty(challenge, response, [penalty], [ctx])](#MarketManager+publishWrongfulPenalty) ⇒ <code>object</code>

<a name="new_MarketManager_new"></a>

### new MarketManager([settings])

| Param | Type | Default | Description |
| --- | --- | --- | --- |
| [settings] | <code>Object</code> |  |  |
| [settings.store] | <code>object</code> |  | GoonCitizen `types/Store` instance. |
| [settings.persistDebounceMs] | <code>number</code> | <code>2000</code> |  |
| [settings.book] | <code>object</code> |  | `DocumentBook` settings (alpha, hopPenaltyMs, weights). |

<a name="MarketManager+agentEnabled"></a>

### marketManager.agentEnabled ⇒ <code>boolean</code>
**Kind**: instance property of [<code>MarketManager</code>](#MarketManager)  
<a name="MarketManager+channelsEnabled"></a>

### marketManager.channelsEnabled ⇒ <code>boolean</code>
**Kind**: instance property of [<code>MarketManager</code>](#MarketManager)  
<a name="MarketManager+attach"></a>

### marketManager.attach(deps)
Late-bind the Fabric Peer (LiveRelay starts it after construction) and the
Hub-proxied Bitcoin settings used to fund purchases.

**Kind**: instance method of [<code>MarketManager</code>](#MarketManager)  

| Param | Type | Description |
| --- | --- | --- |
| deps | <code>Object</code> | `{ peer?: Function|Object, bitcoin?: Object }` |

<a name="MarketManager+_ensureAgent"></a>

### marketManager.\_ensureAgent() ⇒ <code>MarketAgent</code> \| <code>null</code>
Build the core budget agent once. Refuses mainnet.

**Kind**: instance method of [<code>MarketManager</code>](#MarketManager)  
<a name="MarketManager+start"></a>

### marketManager.start()
Start the budget agent scheduler when enabled.

**Kind**: instance method of [<code>MarketManager</code>](#MarketManager)  
<a name="MarketManager+agentStatus"></a>

### marketManager.agentStatus() ⇒ <code>Object</code>
**Kind**: instance method of [<code>MarketManager</code>](#MarketManager)  
**Returns**: <code>Object</code> - agent status or `{ available: false }`.  
<a name="MarketManager+agentWant"></a>

### marketManager.agentWant(body)
**Kind**: instance method of [<code>MarketManager</code>](#MarketManager)  

| Param | Type | Description |
| --- | --- | --- |
| body | <code>Object</code> | `{ documentId, merkleRootHex?, blobTotal?, maxSats? }` |

<a name="MarketManager+agentForget"></a>

### marketManager.agentForget(documentId)
**Kind**: instance method of [<code>MarketManager</code>](#MarketManager)  

| Param | Type |
| --- | --- |
| documentId | <code>string</code> | 

<a name="MarketManager+agentConfigure"></a>

### marketManager.agentConfigure(body)
**Kind**: instance method of [<code>MarketManager</code>](#MarketManager)  

| Param | Type | Description |
| --- | --- | --- |
| body | <code>Object</code> | `{ budgetSats?, perPlanMaxSats?, proximityWeight? }` |

<a name="MarketManager+persist"></a>

### marketManager.persist() ⇒ <code>object</code> \| <code>null</code>
Write the signable telemetry record to the Store now.

**Kind**: instance method of [<code>MarketManager</code>](#MarketManager)  
<a name="MarketManager+ingestInventoryResponse"></a>

### marketManager.ingestInventoryResponse(ev) ⇒ <code>Array.&lt;object&gt;</code>
Fold one `P2P_INVENTORY_RESPONSE` into the book (telemetry + chunk index).

**Kind**: instance method of [<code>MarketManager</code>](#MarketManager)  
**Returns**: <code>Array.&lt;object&gt;</code> - rows upserted  

| Param | Type | Description |
| --- | --- | --- |
| ev | <code>Object</code> | `{ message, origin, latencyMs?, hops?, signerPubkeyHex? }` |

<a name="MarketManager+chunkIndex"></a>

### marketManager.chunkIndex([filter]) ⇒ <code>Object.&lt;string, Array.&lt;object&gt;&gt;</code>
Chunk locator: blob hash → providers, optionally narrowed by document / root.

**Kind**: instance method of [<code>MarketManager</code>](#MarketManager)  

| Param | Type |
| --- | --- |
| [filter] | <code>Object</code> | 

<a name="MarketManager+planFor"></a>

### marketManager.planFor()
Cheapest ranked per-blob plan for one document (see `DocumentBook#pickBlobPlan`).

**Kind**: instance method of [<code>MarketManager</code>](#MarketManager)  
<a name="MarketManager+_ensureChannels"></a>

### marketManager.\_ensureChannels() ⇒ <code>object</code> \| <code>null</code>
Channel registry keyed by this node's Fabric key; bodies gossip as
`CONTRACT_MESSAGE` under the document-market namespace (no new opcode).

**Kind**: instance method of [<code>MarketManager</code>](#MarketManager)  
**Returns**: <code>object</code> \| <code>null</code> - core `ChannelBook`  
<a name="MarketManager+fileWatchtowerAppointment"></a>

### marketManager.fileWatchtowerAppointment(appointment) ⇒ <code>object</code> \| <code>null</code>
Keep a filing from a client this node has registered.

**Kind**: instance method of [<code>MarketManager</code>](#MarketManager)  

| Param | Type |
| --- | --- |
| appointment | <code>object</code> | 

<a name="MarketManager+ingestChannelMessage"></a>

### marketManager.ingestChannelMessage(body, [meta]) ⇒ <code>object</code> \| <code>null</code>
Route an inbound `Channel*` body from the Fabric contract stream.

**Kind**: instance method of [<code>MarketManager</code>](#MarketManager)  

| Param | Type | Description |
| --- | --- | --- |
| body | <code>object</code> |  |
| [meta] | <code>object</code> | `{ sellerId }` |

<a name="MarketManager+onBitcoinBlock"></a>

### marketManager.onBitcoinBlock(payload) ⇒ <code>object</code> \| <code>null</code>
New chain tip (Hub Bitcoin status poll or host hook): refresh the book's
tip, tick expiries, and classify any supplied transactions — a stale
counterparty commitment yields a justice tx and a gossiped `FraudProof`.
Supply `blockHeaderHex` + `txids` (the block the transactions confirmed in)
so the proof carries an SPV inclusion artifact third parties can verify.

**Kind**: instance method of [<code>MarketManager</code>](#MarketManager)  

| Param | Type | Description |
| --- | --- | --- |
| payload | <code>object</code> | `{ height, txHexes?, blockHeaderHex?, txids?, destinationAddress? }` |

<a name="MarketManager+channelsStatus"></a>

### marketManager.channelsStatus() ⇒ <code>object</code>
**Kind**: instance method of [<code>MarketManager</code>](#MarketManager)  
<a name="MarketManager+channelOpen"></a>

### marketManager.channelOpen(body)
Open a channel as funder (operator). Caller supplies the funding tx hex.

**Kind**: instance method of [<code>MarketManager</code>](#MarketManager)  

| Param | Type | Description |
| --- | --- | --- |
| body | <code>object</code> | `{ remotePubkey, fundedTxHex, capacitySats, expireAfter, localAddress, remoteAddress, feeSats?, aliases? }` |

<a name="MarketManager+ingestFraudProof"></a>

### marketManager.ingestFraudProof(body, [ctx]) ⇒ <code>object</code>
Verify a peer-relayed `FraudProof` and penalize the offender in the local
book (core `DocumentBook#ingestFraudProof`). Reputation stays local.

**Kind**: instance method of [<code>MarketManager</code>](#MarketManager)  
**Returns**: <code>object</code> - verdict  

| Param | Type | Description |
| --- | --- | --- |
| body | <code>object</code> |  |
| [ctx] | <code>object</code> | `{ epoch }` |

<a name="MarketManager+providerPubkey"></a>

### marketManager.providerPubkey()
x-only provider pubkey (hex) this node answers challenges for, or null.

**Kind**: instance method of [<code>MarketManager</code>](#MarketManager)  
<a name="MarketManager+commitAvailability"></a>

### marketManager.commitAvailability(opts) ⇒ <code>object</code>
Sign an `AvailabilityCommitment` for a tree this node serves and publish it
as a `CONTRACT_MESSAGE` (via the injected `publish(type, object)`).

**Kind**: instance method of [<code>MarketManager</code>](#MarketManager)  
**Returns**: <code>object</code> - signed commitment  

| Param | Type | Description |
| --- | --- | --- |
| opts | <code>object</code> | `{ merkleRootHex, blobTotal, publisherPubkey, fromEpoch, untilEpoch, depositAddress?, depositTxid? }` |

<a name="MarketManager+onAvailabilityChallenge"></a>

### marketManager.onAvailabilityChallenge(challenge, [opts]) ⇒ <code>object</code> \| <code>null</code>
Answer an `AvailabilityChallenge` addressed to this provider from the local
catalog (`localTree(merkleRootHex)` → `{ blobHashes, bytesFor(i) }`).

**Kind**: instance method of [<code>MarketManager</code>](#MarketManager)  
**Returns**: <code>object</code> \| <code>null</code> - signed response, or null when not ours / not held  

| Param | Type | Description |
| --- | --- | --- |
| challenge | <code>object</code> | signed artifact |
| [opts] | <code>object</code> | `{ epoch }` |

<a name="MarketManager+publishWrongfulPenalty"></a>

### marketManager.publishWrongfulPenalty(challenge, response, [penalty], [ctx]) ⇒ <code>object</code>
Counter-proof when this provider is penalized despite a valid response.
The penalty's `prevouts` let verifiers check the penalty leaf and both
signatures; `ctx` is this node's chain view showing the penalty confirmed.

**Kind**: instance method of [<code>MarketManager</code>](#MarketManager)  
**Returns**: <code>object</code> - `FraudProof` body (also published)  

| Param | Type | Default | Description |
| --- | --- | --- | --- |
| challenge | <code>object</code> |  |  |
| response | <code>object</code> |  |  |
| [penalty] | <code>object</code> | <code></code> | `{ txHex, txid?, prevouts: [{ scriptHex, valueSats }], anchor? }` (spent outputs in input order). `anchor` is the publisher's `AvailabilityReceipt` or trusted `EpochAttestation`s showing the response existed by the deadline. |
| [ctx] | <code>object</code> |  | `{ txConfirmed(txid, depth) }` or `{ headerKnown(blockHash), confirmations(blockHash) }` |

<a name="MissionManager"></a>

## MissionManager
**Kind**: global class  

* [MissionManager](#MissionManager)
    * [new MissionManager([settings])](#new_MissionManager_new)
    * [._ensureParticipants()](#MissionManager+_ensureParticipants)
    * [._isJoinable()](#MissionManager+_isJoinable)
    * [.createMission(data)](#MissionManager+createMission) ⇒ [<code>Mission</code>](#Mission)
    * [.ingestRemote(data)](#MissionManager+ingestRemote) ⇒ <code>Object</code>
    * [.upsertFromGameLog(data)](#MissionManager+upsertFromGameLog) ⇒ <code>Object</code>
    * [.ingestApplication()](#MissionManager+ingestApplication)
    * [.ingestApplicationDecision()](#MissionManager+ingestApplicationDecision)
    * [.ingestClaim()](#MissionManager+ingestClaim)
    * [.ingestValidation()](#MissionManager+ingestValidation)
    * [.ingestCancel()](#MissionManager+ingestCancel)
    * [._normalizeAuthorities()](#MissionManager+_normalizeAuthorities)
    * [.getMission(missionId)](#MissionManager+getMission) ⇒ [<code>Mission</code>](#Mission) \| <code>null</code>
    * [.getMissionApplications(missionId)](#MissionManager+getMissionApplications) ⇒ [<code>Array.&lt;MissionApplication&gt;</code>](#MissionApplication)
    * [.joinMission(data)](#MissionManager+joinMission) ⇒ <code>Object</code>
    * [.acceptanceMessage(mission, claim)](#MissionManager+acceptanceMessage) ⇒ <code>String</code>
    * [.verifyAcceptance()](#MissionManager+verifyAcceptance) ⇒ <code>Boolean</code>
    * [.submitApplication(applicationData)](#MissionManager+submitApplication) ⇒ [<code>Promise.&lt;MissionApplication&gt;</code>](#MissionApplication)
    * [.verifySignature(message, signature, publicKey, [multisigData])](#MissionManager+verifySignature) ⇒ <code>Promise.&lt;Boolean&gt;</code>
    * [.verifySecp256k1Signature(message, signature, publicKey)](#MissionManager+verifySecp256k1Signature) ⇒ <code>Boolean</code>
    * [.verifyMusig2Signature(message, signature, multisigData)](#MissionManager+verifyMusig2Signature) ⇒ <code>Promise.&lt;Boolean&gt;</code>
    * [.approveApplication(applicationId)](#MissionManager+approveApplication) ⇒ [<code>Promise.&lt;MissionApplication&gt;</code>](#MissionApplication)
    * [.rejectApplication(applicationId, reason)](#MissionManager+rejectApplication) ⇒ [<code>Promise.&lt;MissionApplication&gt;</code>](#MissionApplication)
    * [.completeMission(missionId, completionData)](#MissionManager+completeMission) ⇒ [<code>Promise.&lt;Mission&gt;</code>](#Mission)
    * [.failMission(missionId, reason)](#MissionManager+failMission) ⇒ [<code>Promise.&lt;Mission&gt;</code>](#Mission)
    * [.getApplicantApplications(applicantId)](#MissionManager+getApplicantApplications) ⇒ [<code>Array.&lt;MissionApplication&gt;</code>](#MissionApplication)

<a name="new_MissionManager_new"></a>

### new MissionManager([settings])
Create a MissionManager instance.


| Param | Type | Description |
| --- | --- | --- |
| [settings] | <code>Object</code> | Configuration settings. |

<a name="MissionManager+_ensureParticipants"></a>

### missionManager.\_ensureParticipants()
Ensure participantIds exists; seed from legacy assigneeId.

**Kind**: instance method of [<code>MissionManager</code>](#MissionManager)  
<a name="MissionManager+_isJoinable"></a>

### missionManager.\_isJoinable()
Mission still accepts joiners / claims (not terminal).

**Kind**: instance method of [<code>MissionManager</code>](#MissionManager)  
<a name="MissionManager+createMission"></a>

### missionManager.createMission(data) ⇒ [<code>Mission</code>](#Mission)
Create a new mission.

**Kind**: instance method of [<code>MissionManager</code>](#MissionManager)  
**Returns**: [<code>Mission</code>](#Mission) - Created mission.  

| Param | Type | Description |
| --- | --- | --- |
| data | <code>Object</code> | Mission data. |

<a name="MissionManager+ingestRemote"></a>

### missionManager.ingestRemote(data) ⇒ <code>Object</code>
Upsert a mission received from a peer broadcast. Skips the local officer
allowlist — the remote creator's pubkey is the provenance. Does not
clobber an already-assigned/completed local copy.

**Kind**: instance method of [<code>MissionManager</code>](#MissionManager)  

| Param | Type | Description |
| --- | --- | --- |
| data | <code>Object</code> | Mission snapshot from the wire. |

<a name="MissionManager+upsertFromGameLog"></a>

### missionManager.upsertFromGameLog(data) ⇒ <code>Object</code>
Upsert a Game.log / cumulative-history mission into the register.
Does not require an officer — the log is provenance (D-005: evidence only;
reward stays 0; no escrow). Never clobbers a user/peer-posted mission that
already occupies the same id with a non-gamelog source.

**Kind**: instance method of [<code>MissionManager</code>](#MissionManager)  

| Param | Type | Description |
| --- | --- | --- |
| data | <code>Object</code> | Snapshot from functions/gameLogMissionRegister |

<a name="MissionManager+ingestApplication"></a>

### missionManager.ingestApplication()
Upsert a remote application (self-authored by the applicant). Idempotent by id.

**Kind**: instance method of [<code>MissionManager</code>](#MissionManager)  
<a name="MissionManager+ingestApplicationDecision"></a>

### missionManager.ingestApplicationDecision()
Apply a remote officer/authority decision on an application. Idempotent.

**Kind**: instance method of [<code>MissionManager</code>](#MissionManager)  
<a name="MissionManager+ingestClaim"></a>

### missionManager.ingestClaim()
Upsert a remote completion claim (self-authored by a participant). Idempotent.

**Kind**: instance method of [<code>MissionManager</code>](#MissionManager)  
<a name="MissionManager+ingestValidation"></a>

### missionManager.ingestValidation()
Apply a remote claim validation. When the mission has an authorities set
and the decision is approve, the k-of-n Schnorr acceptance is re-verified
here (defense in depth) and preserved in the audit authorization. Idempotent.

**Kind**: instance method of [<code>MissionManager</code>](#MissionManager)  
<a name="MissionManager+ingestCancel"></a>

### missionManager.ingestCancel()
Apply a remote mission cancel. Idempotent.

**Kind**: instance method of [<code>MissionManager</code>](#MissionManager)  
<a name="MissionManager+_normalizeAuthorities"></a>

### missionManager.\_normalizeAuthorities()
Normalize the authorities field: `{ keys: [pubkey…], threshold }` or null.

**Kind**: instance method of [<code>MissionManager</code>](#MissionManager)  
<a name="MissionManager+getMission"></a>

### missionManager.getMission(missionId) ⇒ [<code>Mission</code>](#Mission) \| <code>null</code>
Get a mission by ID.

**Kind**: instance method of [<code>MissionManager</code>](#MissionManager)  
**Returns**: [<code>Mission</code>](#Mission) \| <code>null</code> - Mission instance or null.  

| Param | Type | Description |
| --- | --- | --- |
| missionId | <code>String</code> | Mission ID. |

<a name="MissionManager+getMissionApplications"></a>

### missionManager.getMissionApplications(missionId) ⇒ [<code>Array.&lt;MissionApplication&gt;</code>](#MissionApplication)
Get applications for a mission.

**Kind**: instance method of [<code>MissionManager</code>](#MissionManager)  
**Returns**: [<code>Array.&lt;MissionApplication&gt;</code>](#MissionApplication) - Mission applications.  

| Param | Type | Description |
| --- | --- | --- |
| missionId | <code>String</code> | Mission ID. |

<a name="MissionManager+joinMission"></a>

### missionManager.joinMission(data) ⇒ <code>Object</code>
Join a mission as an accepted participant (broadcast Accept / openSignup).
Idempotent when already a participant.

**Kind**: instance method of [<code>MissionManager</code>](#MissionManager)  
**Returns**: <code>Object</code> - Accepted application record  

| Param | Type |
| --- | --- |
| data | <code>Object</code> | 

<a name="MissionManager+acceptanceMessage"></a>

### missionManager.acceptanceMessage(mission, claim) ⇒ <code>String</code>
Deterministic message the mission's authorities must sign to accept a
completion claim (and release any escrowed payout).

**Kind**: instance method of [<code>MissionManager</code>](#MissionManager)  
**Returns**: <code>String</code> - Canonical acceptance message.  

| Param | Type | Description |
| --- | --- | --- |
| mission | <code>Object</code> | Mission record. |
| claim | <code>Object</code> | Claim record. |

<a name="MissionManager+verifyAcceptance"></a>

### missionManager.verifyAcceptance() ⇒ <code>Boolean</code>
Verify a k-of-n acceptance against the mission's authorities set.
Signers sign `acceptanceMessage(mission, claim)` bytes with BIP340
Schnorr; only authority pubkeys count.

**Kind**: instance method of [<code>MissionManager</code>](#MissionManager)  
<a name="MissionManager+submitApplication"></a>

### missionManager.submitApplication(applicationData) ⇒ [<code>Promise.&lt;MissionApplication&gt;</code>](#MissionApplication)
Submit an application to accept a mission.

**Kind**: instance method of [<code>MissionManager</code>](#MissionManager)  
**Returns**: [<code>Promise.&lt;MissionApplication&gt;</code>](#MissionApplication) - Created application.  

| Param | Type | Description |
| --- | --- | --- |
| applicationData | <code>Object</code> | Application data. |
| applicationData.missionId | <code>String</code> | Mission ID. |
| applicationData.applicantId | <code>String</code> | Combined public key (hex). |
| applicationData.signature | <code>String</code> | Application signature. |
| [applicationData.multisigData] | <code>Object</code> | Musig2 data if applicable. |

<a name="MissionManager+verifySignature"></a>

### missionManager.verifySignature(message, signature, publicKey, [multisigData]) ⇒ <code>Promise.&lt;Boolean&gt;</code>
Verify a signature (single or multisig).

**Kind**: instance method of [<code>MissionManager</code>](#MissionManager)  
**Returns**: <code>Promise.&lt;Boolean&gt;</code> - Verification result.  

| Param | Type | Default | Description |
| --- | --- | --- | --- |
| message | <code>String</code> |  | Message hash to verify. |
| signature | <code>String</code> |  | Signature to verify. |
| publicKey | <code>String</code> |  | Public key for single sig. |
| [multisigData] | <code>Object</code> | <code></code> | Musig2 data for multisig. |

<a name="MissionManager+verifySecp256k1Signature"></a>

### missionManager.verifySecp256k1Signature(message, signature, publicKey) ⇒ <code>Boolean</code>
Verify a single secp256k1 signature.

**Kind**: instance method of [<code>MissionManager</code>](#MissionManager)  
**Returns**: <code>Boolean</code> - Verification result.  

| Param | Type | Description |
| --- | --- | --- |
| message | <code>String</code> | Message hash. |
| signature | <code>String</code> | Signature hex. |
| publicKey | <code>String</code> | Public key hex. |

<a name="MissionManager+verifyMusig2Signature"></a>

### missionManager.verifyMusig2Signature(message, signature, multisigData) ⇒ <code>Promise.&lt;Boolean&gt;</code>
Verify a Musig2 multisig signature.

**Kind**: instance method of [<code>MissionManager</code>](#MissionManager)  
**Returns**: <code>Promise.&lt;Boolean&gt;</code> - Verification result.  

| Param | Type | Description |
| --- | --- | --- |
| message | <code>String</code> | Message hash. |
| signature | <code>String</code> | Aggregated signature. |
| multisigData | <code>Object</code> | Musig2 data. |

<a name="MissionManager+approveApplication"></a>

### missionManager.approveApplication(applicationId) ⇒ [<code>Promise.&lt;MissionApplication&gt;</code>](#MissionApplication)
Approve an application.

**Kind**: instance method of [<code>MissionManager</code>](#MissionManager)  
**Returns**: [<code>Promise.&lt;MissionApplication&gt;</code>](#MissionApplication) - Approved application.  

| Param | Type | Description |
| --- | --- | --- |
| applicationId | <code>String</code> | Application ID. |

<a name="MissionManager+rejectApplication"></a>

### missionManager.rejectApplication(applicationId, reason) ⇒ [<code>Promise.&lt;MissionApplication&gt;</code>](#MissionApplication)
Reject an application.

**Kind**: instance method of [<code>MissionManager</code>](#MissionManager)  
**Returns**: [<code>Promise.&lt;MissionApplication&gt;</code>](#MissionApplication) - Rejected application.  

| Param | Type | Description |
| --- | --- | --- |
| applicationId | <code>String</code> | Application ID. |
| reason | <code>String</code> | Rejection reason. |

<a name="MissionManager+completeMission"></a>

### missionManager.completeMission(missionId, completionData) ⇒ [<code>Promise.&lt;Mission&gt;</code>](#Mission)
Complete a mission.

**Kind**: instance method of [<code>MissionManager</code>](#MissionManager)  
**Returns**: [<code>Promise.&lt;Mission&gt;</code>](#Mission) - Completed mission.  

| Param | Type | Description |
| --- | --- | --- |
| missionId | <code>String</code> | Mission ID. |
| completionData | <code>Object</code> | Completion data. |

<a name="MissionManager+failMission"></a>

### missionManager.failMission(missionId, reason) ⇒ [<code>Promise.&lt;Mission&gt;</code>](#Mission)
Fail a mission.

**Kind**: instance method of [<code>MissionManager</code>](#MissionManager)  
**Returns**: [<code>Promise.&lt;Mission&gt;</code>](#Mission) - Failed mission.  

| Param | Type | Description |
| --- | --- | --- |
| missionId | <code>String</code> | Mission ID. |
| reason | <code>String</code> | Failure reason. |

<a name="MissionManager+getApplicantApplications"></a>

### missionManager.getApplicantApplications(applicantId) ⇒ [<code>Array.&lt;MissionApplication&gt;</code>](#MissionApplication)
Get applications by applicant.

**Kind**: instance method of [<code>MissionManager</code>](#MissionManager)  
**Returns**: [<code>Array.&lt;MissionApplication&gt;</code>](#MissionApplication) - Applicant's applications.  

| Param | Type | Description |
| --- | --- | --- |
| applicantId | <code>String</code> | Combined public key (hex). |

<a name="SnapshotManager"></a>

## SnapshotManager
**Kind**: global class  

* [SnapshotManager](#SnapshotManager)
    * [new SnapshotManager(opts)](#new_SnapshotManager_new)
    * [.active](#SnapshotManager+active)
    * [.setCapture()](#SnapshotManager+setCapture)
    * [.configure()](#SnapshotManager+configure)
    * [.snap()](#SnapshotManager+snap)
    * [.list()](#SnapshotManager+list)
    * [.stats()](#SnapshotManager+stats)
    * [.imagePath()](#SnapshotManager+imagePath)
    * [.purge()](#SnapshotManager+purge) ⇒ <code>Number</code>
    * [.purgeAll()](#SnapshotManager+purgeAll)

<a name="new_SnapshotManager_new"></a>

### new SnapshotManager(opts)

| Param | Type | Description |
| --- | --- | --- |
| opts | <code>Object</code> |  |
| opts.store | <code>Object</code> | Shared Fabric Store. |
| opts.dir | <code>String</code> \| <code>null</code> | Directory for image files (null = disabled). |
| [opts.capture] | <code>function</code> | async () => { buffer, width, height }. |

<a name="SnapshotManager+active"></a>

### snapshotManager.active
True when snapshots can actually be taken right now.

**Kind**: instance property of [<code>SnapshotManager</code>](#SnapshotManager)  
<a name="SnapshotManager+setCapture"></a>

### snapshotManager.setCapture()
Provide (or clear) the platform capture function; re-evaluates the timer.

**Kind**: instance method of [<code>SnapshotManager</code>](#SnapshotManager)  
<a name="SnapshotManager+configure"></a>

### snapshotManager.configure()
Apply configuration (from operator settings). Values are clamped;
missing keys keep their current value.

**Kind**: instance method of [<code>SnapshotManager</code>](#SnapshotManager)  
<a name="SnapshotManager+snap"></a>

### snapshotManager.snap()
Take one snapshot now: capture → write JPEG → record metadata → purge.

**Kind**: instance method of [<code>SnapshotManager</code>](#SnapshotManager)  
<a name="SnapshotManager+list"></a>

### snapshotManager.list()
Snapshot metadata, newest first.

**Kind**: instance method of [<code>SnapshotManager</code>](#SnapshotManager)  
<a name="SnapshotManager+stats"></a>

### snapshotManager.stats()
Aggregate stats for the settings/library UI.

**Kind**: instance method of [<code>SnapshotManager</code>](#SnapshotManager)  
<a name="SnapshotManager+imagePath"></a>

### snapshotManager.imagePath()
Absolute path for a snapshot's image file, or null.

**Kind**: instance method of [<code>SnapshotManager</code>](#SnapshotManager)  
<a name="SnapshotManager+purge"></a>

### snapshotManager.purge() ⇒ <code>Number</code>
Auto-purge: delete oldest snapshots until total size fits the disk cap.

**Kind**: instance method of [<code>SnapshotManager</code>](#SnapshotManager)  
**Returns**: <code>Number</code> - How many snapshots were removed.  
<a name="SnapshotManager+purgeAll"></a>

### snapshotManager.purgeAll()
Delete every snapshot (Library "Clear all").

**Kind**: instance method of [<code>SnapshotManager</code>](#SnapshotManager)  
<a name="StarCitizen"></a>

## StarCitizen ⇐ <code>Hub</code>
Core service for Star Citizen.
Provides a Fabric-compatible declarative API with Discord integration.

**Kind**: global class  
**Extends**: <code>Hub</code>  
**Properties**

| Name | Type | Description |
| --- | --- | --- |
| activities | <code>Array</code> | Collection of activities from the game log. |
| players | <code>Array</code> | Collection of known players. |
| vehicles | <code>Array</code> | Collection of known vehicles. |
| logs | <code>Array</code> | Collection of log entries. |
| kills | <code>Array</code> | Collection of kill events. |
| discord | <code>Object</code> | Discord integration instance. |


* [StarCitizen](#StarCitizen) ⇐ <code>Hub</code>
    * [new StarCitizen([settings])](#new_StarCitizen_new)
    * [.postToDiscord(payload)](#StarCitizen+postToDiscord) ⇒ <code>Promise.&lt;Response&gt;</code>
    * [.getUIConfig()](#StarCitizen+getUIConfig) ⇒ <code>Object</code> \| <code>null</code>

<a name="new_StarCitizen_new"></a>

### new StarCitizen([settings])
Create an instance of the Star Citizen service.

**Returns**: [<code>StarCitizen</code>](#StarCitizen) - A new instance of the Star Citizen service.  

| Param | Type | Default | Description |
| --- | --- | --- | --- |
| [settings] | <code>Object</code> |  | Configuration for this instance. |
| [settings.logfile] | <code>Object</code> | <code>C:/Program Files/Roberts Space Industries/StarCitizen/LIVE/Game.log</code> | Path to the log file for Star Citizen. |
| [settings.discord] | <code>Object</code> |  | Discord configuration. |
| [settings.discord.webhook] | <code>String</code> |  | Discord webhook URL for posting updates. |
| [settings.discord.channel] | <code>String</code> |  | Discord channel ID for posting updates. |
| [settings.discord.enable] | <code>Boolean</code> | <code>false</code> | Enable Discord integration. |

<a name="StarCitizen+postToDiscord"></a>

### starCitizen.postToDiscord(payload) ⇒ <code>Promise.&lt;Response&gt;</code>
Post a message to Discord via webhook.

**Kind**: instance method of [<code>StarCitizen</code>](#StarCitizen)  
**Returns**: <code>Promise.&lt;Response&gt;</code> - The fetch response.  

| Param | Type | Description |
| --- | --- | --- |
| payload | <code>Object</code> | The Discord webhook payload. |

<a name="StarCitizen+getUIConfig"></a>

### starCitizen.getUIConfig() ⇒ <code>Object</code> \| <code>null</code>
Get UI component configuration for Sensemaker integration.
Services can override this method to declare their UI components.

**Kind**: instance method of [<code>StarCitizen</code>](#StarCitizen)  
**Returns**: <code>Object</code> \| <code>null</code> - UI component configuration or null  
<a name="TelemetryManager"></a>

## TelemetryManager
**Kind**: global class  

* [TelemetryManager](#TelemetryManager)
    * [new TelemetryManager(opts)](#new_TelemetryManager_new)
    * [.start()](#TelemetryManager+start)
    * [.journal([opts])](#TelemetryManager+journal) ⇒ <code>Array.&lt;Object&gt;</code>
    * [.status([opts])](#TelemetryManager+status)
    * [.accept()](#TelemetryManager+accept)
    * [.dismissPrompt()](#TelemetryManager+dismissPrompt)
    * [.setPassphrase(d)](#TelemetryManager+setPassphrase)
    * [.update(patch)](#TelemetryManager+update)
    * [.reconnect()](#TelemetryManager+reconnect)
    * [.revoke()](#TelemetryManager+revoke)

<a name="new_TelemetryManager_new"></a>

### new TelemetryManager(opts)

| Param | Type | Description |
| --- | --- | --- |
| opts | <code>Object</code> |  |
| [opts.settingsDir] | <code>string</code> | store root (passphrase file + journal) |
| opts.loadSettings | <code>function</code> | read the stored `telemetry` setting |
| opts.saveSettings | <code>function</code> | persist it |
| [opts.findChannels] | <code>function</code> |  |
| [opts.retentionDays] | <code>number</code> | journal day files kept (default 30) |

<a name="TelemetryManager+start"></a>

### telemetryManager.start()
Start streaming when the player has agreed and a passphrase is stored.

**Kind**: instance method of [<code>TelemetryManager</code>](#TelemetryManager)  
<a name="TelemetryManager+journal"></a>

### telemetryManager.journal([opts]) ⇒ <code>Array.&lt;Object&gt;</code>
Journal events, newest last.

**Kind**: instance method of [<code>TelemetryManager</code>](#TelemetryManager)  

| Param | Type | Description |
| --- | --- | --- |
| [opts] | <code>Object</code> |  |
| [opts.limit] | <code>number</code> | default 500 |

<a name="TelemetryManager+status"></a>

### telemetryManager.status([opts])
Everything the setup walkthrough and the live panel need. Never includes
a passphrase.

**Kind**: instance method of [<code>TelemetryManager</code>](#TelemetryManager)  

| Param | Type | Description |
| --- | --- | --- |
| [opts] | <code>Object</code> |  |
| [opts.probe] | <code>boolean</code> | check whether the port answers (default true) |

<a name="TelemetryManager+accept"></a>

### telemetryManager.accept()
The player agreed to the disclosure.

**Kind**: instance method of [<code>TelemetryManager</code>](#TelemetryManager)  
<a name="TelemetryManager+dismissPrompt"></a>

### telemetryManager.dismissPrompt()
Hide the dashboard prompt without setting anything up.

**Kind**: instance method of [<code>TelemetryManager</code>](#TelemetryManager)  
<a name="TelemetryManager+setPassphrase"></a>

### telemetryManager.setPassphrase(d)
Store the passphrase, pasted or read from a channel's user.cfg on the
player's request, then (re)connect.

**Kind**: instance method of [<code>TelemetryManager</code>](#TelemetryManager)  

| Param | Type | Description |
| --- | --- | --- |
| d | <code>Object</code> |  |
| [d.passphrase] | <code>string</code> |  |
| [d.fromUserCfg] | <code>string</code> | channel dir whose user.cfg holds it |

<a name="TelemetryManager+update"></a>

### telemetryManager.update(patch)
**Kind**: instance method of [<code>TelemetryManager</code>](#TelemetryManager)  

| Param | Type | Description |
| --- | --- | --- |
| patch | <code>Object</code> | `{ address?, journal? }` |

<a name="TelemetryManager+reconnect"></a>

### telemetryManager.reconnect()
Retry the connection now.

**Kind**: instance method of [<code>TelemetryManager</code>](#TelemetryManager)  
<a name="TelemetryManager+revoke"></a>

### telemetryManager.revoke()
Withdraw consent: stop, forget the passphrase, delete the journal and
everything held in memory.

**Kind**: instance method of [<code>TelemetryManager</code>](#TelemetryManager)  
<a name="crypto"></a>

## crypto
Group — a member-created unit backed by a k-of-n Schnorr multisig of **signers**.

`members` = all participants (readers + signers).
`validators` = signers' identity keys (proposedPolicy.validators); tip / threshold.
Read-only members are in `members` but not `validators`.

The group's Fabric Federation is the core descriptor
(`Federation.buildDescriptor`) over the signers' cosigner keys, built by
`services/GroupWallets#descriptor`. Identity keys never hold funds, so this
type only checks k-of-n identity attestations, with core's stateless
federation-witness verifier.

**Kind**: global constant  
<a name="fs"></a>

## fs
Store — keyed-collection persistence for the mission register + groups.

Composes `@fabric/core` [Store](#Store) (`this.fabric`). Named collections are
stored at Fabric paths `/collections/<name>` via `fabric.set` / `fabric.get`
(not raw Level key blobs). The sync façade (`get` / `put` / `all` / `count` /
`del`) keeps MissionManager / GroupManager simple.

Data lives under the named store root `stores/gooncitizen/` (Hub-style);
the register LevelDB is `stores/gooncitizen/register`.

Call `await store.start()` before reads that must see prior sessions, and
`await store.stop()` on shutdown so pending writes flush.

Memory-only when `path` is null (tests) — no Fabric Store is constructed.

**Kind**: global constant  
<a name="crypto"></a>

## crypto
ChatManager — org chat brought forward from the Hub, on the Fabric Store.

Message types follow hub.fabric.pub conventions:
  - stored records are `@type: 'ChatMessage'`
  - `global` rides Fabric `P2P_CHAT_MESSAGE` (D-010)
  - `group:<groupId>` rides `GroupChat` under that Group's Federation
    `CONTRACT_MESSAGE` namespace (Groups-as-Federations)

Channels:
  - `global`            — network chat on this node (all local viewers)
  - `group:<groupId>`   — dedicated channel per group / subgroup, members
                          only in hosted mode (the local relay shows your groups)
  - `discord:<id>`      — bridged Discord guild thread (local bot; not Fabric mesh)
  - `discord:dm:<uid>`  — Discord user DM (bot↔user; local bot loopback allowed)

Ids are content-derived (channel + author + body + ts), so merging the
same message from multiple paths (local post, peer push, peer pull) is
idempotent — the same convergence rule as the event uplink.

**Kind**: global constant  
<a name="DIRECT_CHAT_TYPE"></a>

## DIRECT\_CHAT\_TYPE
GoonCitizen CONTRACT_MESSAGE body type for 1:1 chat (mesh).

**Kind**: global constant  
<a name="EventEmitter"></a>

## EventEmitter
FabricNetwork — local `@fabric/core` Peer for GoonCitizen peering.

Wire Messages:
  - P2P_CHAT_MESSAGE     — network-wide `global` chat (Peer auto-relays)
  - CONTRACT_MESSAGE     — GoonCitizen app types + per-Group Federation types,
                           plus core named-federation bodies (group wallets)
  - CONTRACT_PUBLISH     — GoonCitizen genesis + per-Group Federation genesis

Durable outbound frames set AMP `parent` to the previous signed `Message.id`
(D-020). Ping / session / peering stay genesis zeros.

Lazy-requires Peer/Message so memory-only unit tests stay light.

**Kind**: global constant  
<a name="DEFAULT_SEED"></a>

## ~~DEFAULT\_SEED~~
***Prefer DEFAULT_SEEDS — first network hub seed.***

**Kind**: global constant  
<a name="DEFAULT_MAX_PEERS"></a>

## DEFAULT\_MAX\_PEERS
Default TCP peer cap (matches @fabric/core MAX_PEERS soft default for slot fill).

**Kind**: global constant  
<a name="PARENT_CHAIN_SKIP"></a>

## PARENT\_CHAIN\_SKIP
Session / slot-fill frames keep genesis parent (zeros). Durable application
frames chain [Message#parent](Message#parent) to this node's previous signed frame id.

**Kind**: global constant  
<a name="APP_RELAY_TYPES"></a>

## APP\_RELAY\_TYPES
App `type` values under GoonCitizen / Group CONTRACT_MESSAGE (ingest catalog).

**Kind**: global constant  
<a name="isKnownAppRelayType"></a>

## isKnownAppRelayType
True when `appType` is a known GoonCitizen / Group contract body type.

**Kind**: global constant  
<a name="EventEmitter"></a>

## EventEmitter
GoonCitizen as a delegation participant (`@fabric/core` docs/DELEGATION.md).

GoonCitizen keeps its own `Delegation`: the player's identity key and its
frames in the register Store (collection `delegations`). Nothing is shared
with the signers it links to; each keeps its own key and its own record.

- **Linking.** Passport on this computer pairs over the loopback delegate
  (`@fabric/http` fabricDelegate; the native dialog confirms the code).
  Anyone else pairs through a rendezvous: this app shows an invitation, or
  takes one, and the player matches the six-digit code in the dashboard
  before either side grants anything.
- **Requests.** A linked signer's `DELEGATION_REQUEST` (loopback or a
  mailbox) never signs on its own: it becomes a register inbox row
  (`DelegationRequest`) with Sign and Decline, and a desktop toast.
- **Who is who.** Mutual `identity` grants make one actor; every grant and
  revoke this app holds is handed to the relay (`identity`), which feeds
  the identity cluster and gossips them as `DelegationShare`.

**Kind**: global constant  
<a name="crypto"></a>

## crypto
GroupManager — member-created groups with k-of-n Schnorr multisig,
optional nested subgroups (`parentId`), public/private visibility,
custom page slugs, and join applications.

Groups are the sharing boundary across many GoonCitizen installations
on the Fabric mesh (not a single global "org").

Group pages live at `/groups/:id` (or `/groups/:slug` when a custom slug
is set). Public groups can be shared; visitors apply to join; the creator
accepts or rejects. Private groups are members-only.

Persistence: uses `types/Store.js` (composes `@fabric/core` Store;
`/collections/*` paths) under
`stores/gooncitizen/register` (Hub-style named store root).

**Kind**: global constant  
<a name="EventEmitter"></a>

## EventEmitter
Group wallets — each Group's signers form a named Fabric federation
(`@fabric/core` `types/federation`): the same descriptor, Taproot vault,
withdrawal PSBT, and member messages as Hub and Passport, so a group
wallet is a federation any Fabric member software can verify and sign for.

The validators are the signers' cosigner keys (`m/87'/B'/n'/0/0`), which
each signer ties to their identity with a `cosigner.set` GroupChange
(`functions/groupCosigner.js`) — never identity keys. A group shows no
vault until every signer has one for the wallet's network. Federation
messages are signed by the cosigner key.

Changing a group's signers or threshold makes a new descriptor (new
federation id and vault). Every descriptor seen for a group is kept, so
coins left on an earlier vault can still be withdrawn by its signers.

Group membership is GoonCitizen's own (GroupChange); federation invites
and responses are not used here. A one-key signer change is announced
with core's `FederationMembership` (`Federation.membershipMessage`),
signed by a signer of the federation it replaces, so every member can
check the new vault against `Federation.successor`. Withdrawal requests,
signatures, broadcast notices, membership, and sync travel as
`CONTRACT_MESSAGE` under the federation id.

**Kind**: global constant  
<a name="http"></a>

## http
Star Citizen Live — LiveRelay (dashboard, register, Fabric Peer ingest).

Entry: `scripts/node.js` (`npm start`). Desktop: `main.js`.
Game.log is read-only. Fabric git deps are required (`npm i`).

Features: collections, REST, live log tail (read-only) and offline replay,
Game.log parsing (`functions/parser.js`), optional Discord, missions/groups/
chat, and a Fabric Peer (D-009 / D-010).

It edits NOTHING in the Star Citizen installation — the log is only ever read.

**Kind**: global constant  
<a name="SESSION_LOG_CAP"></a>

## SESSION\_LOG\_CAP
Rolling cap for raw session log/activity maps (history.json is the archive).

**Kind**: global constant  
<a name="SESSION_EVENT_CAP"></a>

## SESSION\_EVENT\_CAP
Rolling cap for classified session collections filled by seed + live tail.

**Kind**: global constant  
<a name="MONITOR_MISSION_CAP"></a>

## MONITOR\_MISSION\_CAP
Newest Game.log mission groups on GET /monitor (full register is /missions).

**Kind**: global constant  
<a name="SEED_MAX_BYTES"></a>

## SEED\_MAX\_BYTES
Seed the Live tab from the tail of the current Game.log, not the whole file.

**Kind**: global constant  
<a name="crypto"></a>

## crypto
MissionManager — the org mission register (M5.1).

Implements D-005: a centralized, OFFICER-VALIDATED register. Lifecycle:
  open --apply--> (applications) --officer accept / joinMission--> assigned
       (many accepted participants; mission stays open for more joins)
       --claim(any participant)--> pending claims
       --authorities approve ONE claim--> completed (+ other pending → superseded)
       --authorities reject claim--> mission stays assigned (re-claim allowed)
  open|assigned --officer cancel--> cancelled

Claims may be individual or name a completionGroupId (group wallet payee).

Every mutation appends a hash-chained AuditEntry (tamper-evident; M6 adds
officer signatures over each entry). Backed by types/Store.js (in-memory
or `@fabric/core` Store / LevelDB under `stores/` when a path is configured).
Keeps the method names/events the rest of the code already uses
(createMission/getMission/missions, start/stop) so nothing else breaks.

Officer model: settings.officers is an allowlist of actor ids. If EMPTY and
`requireOfficers` is false, the register runs in permissive "bootstrap" mode
(everyone is an officer) for local desktop before roles are set. Hosted
`SC_MODE=server` sets `requireOfficers: true` so an empty allowlist denies
all officer mutations (set `SC_OFFICERS`).

Optional `settings.isGroupMember(groupId, pubkey)` gates completionGroupId.

**Kind**: global constant  
<a name="EventEmitter"></a>

## EventEmitter
PayoutManager — Bitcoin-unlocked mission rewards.

A mission's reward can be escrowed on-chain in a k-of-n multisig address
built from the mission's AUTHORITY pubkeys (the same keys whose Schnorr
signatures accept the completion claim). Flow:

  1. createEscrow(mission)   -> k-of-n P2WSH address (bitcoind createmultisig)
  2. (creator funds address) -> checkFunding() confirms via scantxoutset
  3. claim accepted (k-of-n Schnorr on the acceptance message, MissionManager)
     -> 'payout:unlocked' -> escrow status 'payable'
  4. buildPayout()           -> PSBT paying the claimant (authorities sign
                                with their own wallets — keys never touch
                                the server)
  5. broadcastPayout(hex)    -> sendrawtransaction

Modes:
  - LEDGER (no rpc): the obligation + authorization are recorded and
    auditable; settlement happens out-of-band.
  - BITCOIN (rpc provided): full on-chain flow. Mainnet is refused unless
    `allowMainnet: true` — regtest/signet first, by decision.

`rpc` is any `(method, params) => Promise<result>` — on goon.vc it wraps
the Hub's managed bitcoind (`@fabric/core` Bitcoin `_makeRPCRequest`).

**Kind**: global constant  
<a name="DUST_SATS"></a>

## DUST\_SATS
Below this a change output is not worth creating; it goes to the payee.

**Kind**: global constant  
<a name="fs"></a>

## fs
SnapshotManager — periodic screen snapshots of player activity.

Captures a reduced-size JPEG on a configurable interval (default 10 s,
opt-in) so a future image analyzer can parse gameplay the log does not
cover. Image files live under the named Fabric store root
(`stores/gooncitizen/snapshots/`); metadata records live in the shared
Fabric Store `snapshots` collection ({ id, ts, file, bytes, width,
height }). Auto-purge deletes the oldest snapshots once the library
exceeds a disk cap, keeping requirements low.

The capture function is injected by the host (Electron main uses
`screenshot-desktop` + `nativeImage` downscaling); without one — pure
browser/server sessions — the manager stays idle.

**Kind**: global constant  
<a name="fs"></a>

## fs
TelemetryManager — reads Star Citizen's game telemetry service (Alpha 5.0+,
`sc.game.telemetry.v1`) and keeps it on this computer.

What it does:
- streams frames from the game client (`functions/scTelemetryClient.js`)
  once the player has agreed to the disclosure and pasted the passphrase;
- keeps the latest state as a compact `live` summary (ship, flight,
  quantum travel, vitals, location, tracked contract, game state);
- turns state changes and the frame's discrete events into a local event
  list (spawn / death / downed / seat, vehicle, quantum travel, location,
  jurisdiction, contract, CrimeStat, aUEC) and, if the player keeps the
  journal on, appends them to day files under
  `<store root>/telemetry/journal-YYYY-MM-DD.jsonl` (kept `retentionDays`).

What it never does (Star Citizen Developer Terms §4–5): send telemetry off
this device (no Fabric gossip, Discord, relay snapshot, cluster sync or
group share reads from here), pool it with other players, or trigger game
actions. Events carry `source: 'telemetry'` so nothing downstream can
mistake them for Game.log evidence.

Events: `status`, `live` (summary), `event` (derived event).

**Kind**: global constant  
<a name="dmChannelKey"></a>

## dmChannelKey()
Deterministic DM channel key for two Fabric pubkeys.

**Kind**: global function  
<a name="parseDmChannel"></a>

## parseDmChannel()
Parse `dm:<pkA>:<pkB>` → `{ a, b }` or null.

**Kind**: global function  
<a name="attachAppHandlers"></a>

## attachAppHandlers(peer, handlers, [opts])
Subscribe app handlers to a Fabric Peer using its native message events.

Namespaces:
  - GoonCitizen contract id → MissionCreated / MissionBroadcast / SCEventBatch
  - Group Federation contracts → GroupChat / GroupChange / GroupShare / invites
    (by typed app message, and/or `handlers.isKnownGroupContract(id)`)

**Kind**: global function  

| Param | Type | Description |
| --- | --- | --- |
| peer | <code>Object</code> | Fabric Peer instance |
| handlers | <code>Object</code> |  |
| [opts] | <code>Object</code> |  |
| [opts.relay] | <code>boolean</code> |  |

<a name="registerKv"></a>

## registerKv(registerStore, [collection]) ⇒ <code>Object</code>
`{ get, set }` over one register Store collection.

**Kind**: global function  

| Param | Type | Description |
| --- | --- | --- |
| registerStore | <code>object</code> | `types/Store.js` |
| [collection] | <code>string</code> |  |

<a name="payoutAddressOf"></a>

## payoutAddressOf(value) ⇒ <code>string</code> \| <code>null</code>
The claimant's payout address, or null when absent or not address-shaped
(bech32 / base58; bitcoind checks it again when the payout is built).

**Kind**: global function  

| Param | Type |
| --- | --- |
| value | <code>\*</code> | 

<a name="summarize"></a>

## summarize(frame, [contract]) ⇒ <code>Object</code>
Compact, UI-sized view of one frame plus the last contract details seen
(the game sends `details` once per revision).

**Kind**: global function  

| Param | Type | Default | Description |
| --- | --- | --- | --- |
| frame | <code>Object</code> |  | decoded TelemetryStreamResponse |
| [contract] | <code>Object</code> | <code></code> | last `{ revision, details }` (ContractDetails) received |

<a name="diffEvents"></a>

## diffEvents(prev, next, frame) ⇒ <code>Array.&lt;Object&gt;</code>
Events from one frame: the frame's own discrete events plus changes
against the previous summary.

**Kind**: global function  
**Returns**: <code>Array.&lt;Object&gt;</code> - events without `ts`  

| Param | Type | Description |
| --- | --- | --- |
| prev | <code>Object</code> | previous summary (or null) |
| next | <code>Object</code> | this frame's summary |
| frame | <code>Object</code> | decoded frame |

<a name="StarCitizenActivity"></a>

## StarCitizenActivity : <code>Object</code>
**Kind**: global typedef  
**Properties**

| Name | Type | Description |
| --- | --- | --- |
| id | <code>String</code> | Unique identifier for the activity |
| type | <code>String</code> | Type of activity (e.g., 'StarCitizenLogEntry', 'MissionComplete') |
| actor | <code>Object</code> | The actor performing the activity |
| actor.id | <code>String</code> | Actor ID |
| [actor.name] | <code>String</code> | Actor name |
| object | <code>Object</code> | The object of the activity |
| object.id | <code>String</code> | Object ID |
| [object.content] | <code>String</code> | Object content |
| target | <code>String</code> | Target path of the activity |
| timestamp | <code>String</code> | ISO timestamp of the activity |

<a name="StarCitizenPlayer"></a>

## StarCitizenPlayer : <code>Object</code>
**Kind**: global typedef  
**Properties**

| Name | Type | Description |
| --- | --- | --- |
| id | <code>String</code> | Unique identifier for the player |
| name | <code>String</code> | Player name |
| timestamp | <code>String</code> | ISO timestamp when player was registered |
| [metadata] | <code>Object</code> | Additional player metadata |

<a name="StarCitizenVehicle"></a>

## StarCitizenVehicle : <code>Object</code>
**Kind**: global typedef  
**Properties**

| Name | Type | Description |
| --- | --- | --- |
| id | <code>String</code> | Unique identifier for the vehicle |
| name | <code>String</code> | Vehicle name |
| [type] | <code>String</code> | Vehicle type (e.g., 'fighter', 'transport') |
| [owner] | <code>String</code> | Owner player ID |
| timestamp | <code>String</code> | ISO timestamp when vehicle was registered |

<a name="StarCitizenKill"></a>

## StarCitizenKill : <code>Object</code>
**Kind**: global typedef  
**Properties**

| Name | Type | Description |
| --- | --- | --- |
| id | <code>String</code> | Unique identifier for the kill event |
| killer | <code>String</code> | Name or ID of the killer |
| victim | <code>String</code> | Name or ID of the victim |
| [weapon] | <code>String</code> | Weapon used for the kill |
| timestamp | <code>String</code> | ISO timestamp of the kill event |

<a name="StarCitizenLogEntry"></a>

## StarCitizenLogEntry : <code>Object</code>
**Kind**: global typedef  
**Properties**

| Name | Type | Description |
| --- | --- | --- |
| id | <code>String</code> | Unique identifier for the log entry |
| timestamp | <code>String</code> | Timestamp from the log file |
| parts | <code>Array.&lt;String&gt;</code> | Parsed parts of the log entry |
| [content] | <code>String</code> | Raw log content |

<a name="DiscordConfig"></a>

## DiscordConfig : <code>Object</code>
**Kind**: global typedef  
**Properties**

| Name | Type | Description |
| --- | --- | --- |
| enable | <code>Boolean</code> | Whether Discord integration is enabled |
| [webhook] | <code>String</code> | Discord webhook URL |
| [channel] | <code>String</code> | Discord channel ID |
| announceActivities | <code>Boolean</code> | Whether to announce activities to Discord |
| announceKills | <code>Boolean</code> | Whether to announce kills to Discord |
| announcePlayerJoins | <code>Boolean</code> | Whether to announce player joins to Discord |

<a name="StarCitizenSettings"></a>

## StarCitizenSettings : <code>Object</code>
**Kind**: global typedef  
**Properties**

| Name | Type | Description |
| --- | --- | --- |
| [name] | <code>String</code> | Service name |
| [authority] | <code>String</code> | Authority URL for announcements |
| [logfile] | <code>String</code> | Path to Star Citizen game log file |
| [http] | <code>Object</code> | HTTP server configuration |
| [http.enable] | <code>Boolean</code> | Whether to enable HTTP server |
| [http.port] | <code>Number</code> | HTTP server port |
| [discord] | [<code>DiscordConfig</code>](#DiscordConfig) | Discord integration configuration |

