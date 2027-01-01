# Progress & Retrospective Log
A running, plain-English trail of what's been done, what we learned, and what's
next. Each milestone closes with a short retro. Newest at the top.

> **Planning (2026-06-13):** direction set for the next phase — see `SOLUTION-BRIEF.md`
> (product overview), `DECISIONS.md` → **D-005**, and `DESIGN-missions-mvp.md` (M5
> technical plan). Next build: **M4** (deploy) → **M5** (officer-validated mission
> register) → **M6** (roles + signed audit).

---

## GoonStrings: missions from the game's own database
**Date:** 2026-12-30 · branch `feature/passport` (owner commits)

GoonStrings now reads `Game2.dcb` as well as `global.ini`, so contracts show what
they pay in reputation and blueprints. Compared with StarStrings on the same build
(5.0.0 / 13486822), reputation per organization agrees on nearly every contract; the
rest differ because StarStrings also counts versions the game marks not for release.
Cooldowns: where the game has a contract's cooldown switched off but a time is left
in the data, StarStrings shows the time and GoonStrings does not. Radar signatures
are not in the game files, so those are a table of players' measurements.

---

## Announcing through rendezvous nodes (no public host needed)
**Date:** 2026-12-21 · branch `feature/rsi` (staged; owner commits)

Setup could not finish with the Public node preset: announcing required
`fabricAdvertiseHost`. Peering offers now name rendezvous nodes (relay.goon.vc,
hub.goon.vc, hub.fabric.pub by default, plus any roster peer marked "Use as a
rendezvous" on the Peers tab), and a public host is optional. A receiver of
a host-less offer dials a named rendezvous unless it already shares one.
Setup, Announce now, and Settings → Privacy use the same rule.

**Tested:** unit (setup rule), relay (offer payload, rendezvous ingest,
per-peer flag over HTTP and persisted, setup preview/apply, CLI).
**Not tested:** two NATed nodes reaching each other through a live hub.

---

## Game telemetry shared with the logs (D-023 amended)
**Date:** 2026-12-21 · branch `feature/rsi` (staged; owner commits)

Derived telemetry events now go into the general event store and, when the
player shares logs, the same `SCEventBatch` uplink as Game.log events (the
`telemetry` collection, whitelisted fields). Peers ingest and keep them.
The disclosure moved to version 2, so earlier consent is asked again.

**Tested:** unit (field whitelist) and relay (stored locally, queued only
with sharing on, peer rows reduced to the whitelist, never re-gossiped).
**Not tested:** two live nodes exchanging telemetry over Fabric.

**Retro.** This was an owner decision against SDK licence §5 (no transfer
RSI's docs permit; peers keeping events is pooling); D-023 records it.

---

## Node operator setup (first launch + `npm run setup`)
**Date:** 2026-12-20 · branch `feature/rsi` (staged; owner commits)

A first-launch walkthrough configures the node after the identity is created:
system checks, a preset, name and handle, Game.log, network, sharing,
integrations, then a review of every change. `npm run setup` does the same in
a terminal, through the running app or straight into the Store. It inherits
Hub's setup: the `/services/setup/checks` route and rows, Hub's own Fabric and
Tor checks, and apply-once. Per-setting live apply moved into
`LiveRelay#_applySettingLive` so `PUT /settings/:name` and setup share it.

**Tested:** unit, relay (HTTP + CLI against a running relay and an offline
Store), and UI tests. **Not tested:** the walkthrough in the packaged desktop
app or on Android, and `--desktop` against a real desktop store.

**Retro.** The plan must write `seedsOffered` before `peers`: the peer refresh
after a roster write would otherwise add the public hubs back. An unsaved
roster and a saved empty one mean different things and must compare unequal.

---

## Star Citizen 5.0 game telemetry (setup walkthrough, local only)
**Date:** 2026-12-20 · branch `feature/rsi` (staged; owner commits)

Desktop reads Alpha 5.0's `sc.game.telemetry.v1` service after a four-step
walkthrough (disclosure → turn on in game → passphrase → load in), with a
one-time dashboard prompt. It keeps a live summary and a local journal (kept forever since 2026-12-30)
of derived events (spawn/death/downed, vehicle, quantum travel, location,
jurisdiction, CrimeStat, aUEC, contract). Nothing leaves the computer and no
game actions are sent (proposed D-023). Zero new dependencies: `http2` plus a
schema-table protobuf decoder. Tested against a mock service that follows the
SDK docs (`tests/relay/telemetry.test.js`). **Not yet run against a live 5.0
client.**

---

## Linked signers (delegation) replace device links
**Date:** 2026-10-30 · branch `feature/passport-v2` (staged; owner commits)

Hard cutover across `@fabric/core`, `@fabric/http`, Hub, Passport, and this
app (D-022). Linking is delegation: an invitation (`DELEGATION_LINK_OFFER`), a
six-digit code matched on both screens, then grants with scopes (`identity`,
`passport`, `message`) and revokes — all signed Fabric frames each app keeps
in its own store (`services/GoonDelegation.js`). Signing requests from a
linked signer become Notifications rows with Sign / Decline. The identity
cluster now folds mutual `identity` grants (`functions/identityCluster.js`),
gossiped as `DelegationShare`; `DeviceDataShare` account sync is gated on it
as before. User copy says "linked signers" / "apps", not "devices".

**Retro:** the tests that still used the old cross-sign helpers had been
failing at load, which hid a real bug: `PassportSignIn` called the removed
`passportStatus`; it now awaits `probePassport` (the `PASSPORT_HELLO`
handshake). The relay fixture identities in `tests/relay/fixtures` still
expect pre-`m/7777'` pubkeys and fail against current core; that predates this
change and needs its own fixture refresh.

---

## When you fly on own profile
**Date:** 2026-08-21 · branch `feature/rsi`

The Home **When you fly** heatmap is now on the operator’s own profile
(identity chip → **My profile**), visible only when viewing yourself. A
**Publish when I fly** checkbox (`sharePlaytimes`, still default off) gossips
the compact weekday×hour grid to Federation groups. Other profiles still show
only a pack they opted to share. Identity / Peers inspect cards point at that
profile instead of embedding the local heatmap.

---

## Group voice PTT rebind + overlay
**Date:** 2026-08-21 · branch `feature/rsi`

Chat ⚙ now has a **Voice** tab: enable/disable push-to-talk, rebind the hold
key (default **Shift+Tab**). Desktop polls OS key state so PTT hold works while
Star Citizen is focused. The primary-group overlay shows joined voice status
and uses a more transparent panel so it does not cover the game.

---

## Group voice join (unlocked wallet vs FABRIC_XPRV)
**Date:** 2026-08-21 · branch `feature/rsi`

Join voice was 403 `forbidden: members only` for groups created from the
dashboard whenever `FABRIC_XPRV` owned LiveRelay `_identity`. Create/Share use
the unlocked wallet Bearer session (or `d.creator`); voice join used only the
process key and skipped `Authorization`. Join now tries the session, the
unlocked wallet pubkey, and the publishing identity (identity-cluster aware)
and the Join control sends the same Bearer token as Groups/Chat.

---

## Group invitations (same Fabric message + destination key)
**Date:** 2026-08-21 · branch `feature/rsi`

Network GroupOffer / FederationContractInvite frames are the same signed AMP
bytes as the clipboard `fabric:` clip (sign once, relay that Message). Direct
invites set `inviteePubkey`: only that identity can ingest or Accept. Accept
adds the member locally, publishes GroupChange (`via: FederationContractInvite`),
and the inviter applies that change when they hold the matching outbound invite
so roster + Statechain converge.

---

## Group voice (PTT + Hub WebRTC)
**Date:** 2026-08-21 · branch `feature/rsi`

Opt-in per Federation group (not the shoutbox). Join from Chat / Groups /
the group page. Bottom-left **active voice** bar (mute, Shift+Tab PTT,
deafen, leave) while joined. Presence is `GroupVoiceJoin` / `Leave` /
`Speaking` on the group contract — not genesis, not Statechain. ICE/SDP goes
to public Hub `https://hub.fabric.pub` (`RegisterWebRTCPeer` /
`SendWebRTCSignal`, `fabric-webrtc-v2`). Audio is renderer `RTCPeerConnection`
(Opus). LiveRelay does not host ICE. Discord voice remains a later bridge.

---

## Fabric Message parents (D-020)
**Date:** 2026-08-20 · branch `feature/rsi`

Durable outbound AMP frames now set header `parent` to the previous signed
`Message.id` (`FabricNetwork._signMessage`). Ping, session, and peering stay
genesis zeros. Inbound zeros still accepted. Log summaries expose `frameId` /
`parent`; group journals store the same. Core `Tree` (`sortLeaves: true`) plus
collection `merkleRoot` / `walkParentChain` give Bitcoin-style inclusion and
adjacent-leaf non-inclusion proofs. Follow-up: per-journal tips, Hub/http
originate, then fail-closed ingest once the mesh emits parents.

---

## Downstream intel desk (Groups as orgs, local.js)
**Date:** 2026-08-16 · branch `feature/rsi`

[`docs/INTELLIGENCE.md`](docs/INTELLIGENCE.md) — Federation Groups are the org;
`settings/local.js` (`defaultGroupMessageId`, `name`, Discord as *your* bot,
`fabric.peers`) is the whitelabel. Copy [`settings/example.js`](settings/example.js).

---

## Application basis doc (LiveRelay vs Hub)
**Date:** 2026-08-16 · branch `feature/rsi`

[`docs/APPLICATION.md`](docs/APPLICATION.md) catalogs the reusable artifacts
(frozen genesis, Group Federation contracts, LiveRelay composition, login /
device-link, packaging) so a second app or competing org starts here instead of
subclassing Hub or a blank Peer. Linked from `DEVELOPERS.md`.

---

## Per-device sync inventory chips ✅
**Date:** 2026-08-15 · branch `feature/rsi`

The Devices page now shows counts on each paired card: notes, groups, local tags,
chat, opted-in files, Game.log files (`history.meta.files`), missions, and
sessions. This node's totals come from the Store + cumulative history; a sibling
shows the last inbound `DeviceDataShare` (`account.stats` plus pack lengths).
No Game.log lines ride the share — counts only. Snapshot field:
`GET /identity/cluster/sync` `inventory.local` / `outbound` / `inbound`.

## Dedicated Devices page + Hub WebRTC coordinator ✅
**Date:** 2026-08-15 · branch `feature/rsi`

Device-link has a dedicated **Devices** manager (`#devices`, `components/LinkedDevices.js`)
on Android and desktop. Pairing stays `fabric://link`. After that, both sides must
publish Fabric `IdentityCrossSign` (one-way shows **waiting-cross-sign** — that is
why DeviceDataShare did not fire from a single gossip). Node LiveRelay then
registers LAN `:7777` candidates on Hub `RegisterWebRTCPeer` (coordinator, not ICE)
and TCP-dials allowlisted siblings from `ListWebRTCPeers`. Golden egg remains
`DeviceDataShare` over the Fabric Protocol. Coordinator origin is
`https://hub.fabric.pub` (`functions/clusterMesh.js`); `relay.goon.vc` stays pairing
rendezvous. Tests: `tests/unit/clusterMesh.test.js`, `tests/unit/clusterDevices.test.js`,
`tests/ui/linked-devices.test.js`.

## Files disk upload + identity-cluster file sync ✅
**Date:** 2026-08-15 · branch `feature/rsi`

The Files create form accepts a disk picker in addition to the UTF-8 textarea
(`contentBase64` POST, 32 MiB UI cap). Each local catalog row can **Sync to my
devices** (`POST …/files/:id/cluster-sync`). That flag rides `DeviceDataShare`
`account.files` as metadata only; bytes copy to other keys in the same identity
cluster as `P2P_FILE_SEND` after LAN/advertise TCP lands. Not a public listing
and not profile pin.

## Cluster sync (DeviceDataShare + LAN dial + collection replay) ✅
**Date:** 2026-08-15 · branch `feature/rsi`

After identity-link, one actor's devices share account data as
`DeviceDataShare` CONTRACT_MESSAGE frames inside a `FabricMessageCollection`
(`functions/clusterSync.js`). The `account.peers` pack advertises RFC1918
`host:port` plus `fabricAdvertiseHost` so a phone and desktop on the same LAN
TCP-dial `:7777` (no /24 scan). Hub seeds still relay when NAT blocks LAN;
Passport / Hub browser uses Hub WebRTC (`webrtc-hub` last). Session HTTP:
`GET|POST /identity/cluster/sync`. Tests: `tests/unit/clusterSync.test.js`,
`tests/relay/device-data-share.test.js`, `tests/relay/identity-cluster-http.test.js`.

## Fabric Message collections (AMP hex replay) ✅
**Date:** 2026-08-15 · branch `feature/rsi`

Canonical share format for contract journals, Discord `GroupDataShare` packs,
and peer catch-up is an ordered list of bit-identical AMP frames
(`Message.toBuffer()` hex) — not JSON application objects. Core helper
`@fabric/core/functions/fabricMessageCollection` (CLI `npm run messages`);
GoonCitizen re-exports it, stores `hex` on the Fabric message ring, and
exports `GET …/fabric/messages?format=collection`. Tests: core
`tests/functions.fabricMessageCollection.js`, GoonCitizen
`tests/unit/fabricMessageCollection.test.js`.

## 🔒 Hosted HTTP privacy gates + suite test lock ✅
**Date:** 2026-08-14 · branch `feature/rsi`

Audit H1–H7 / M1–M6 on hosted `SC_MODE=server` are gated: missing session is
anonymous (never `_identity.pubkey`); notes, local tags, Discord link, gameplay
GETs, documents, snapshots, settings, offers, and private groups stay behind
`_requireSession` / `_requestViewer`. `shareDiscordCatalog` defaults off.
`/lookup` omits local tags. Non-loopback HTTP bind warns
(`functions/httpBindWarning.js`). Tests: `tests/relay/privacy-http-auth.test.js`.
Staged write-up: `reports/security-privacy-audit-2026-08-14.md` (not a commit).
Suite PR-comment locks live in each repo’s `docs/OUTSTANDING.md`. Remaining:
DirectChat / `P2P_FORWARD`, login redeem possession proof (http), mesh flood
limits. Production HTTP must still be loopback-behind-Caddy.

## 📣 Call for developers (G00N / PERMAFLEET / other orgs)
**Date:** 2026-08-14 · branch `feature/rsi`

Staged a public contributor call: [`DEVELOPERS.md`](DEVELOPERS.md) (GitHub
[`CONTRIBUTING.md`](CONTRIBUTING.md) + issue templates). Two audiences — G00N
SQUAD and PERMAFLEET to staff the node we fly; other orgs (including
competitors) to fork, rebrand, and still speak Fabric. Not a ship list. PRs
stay on `feature/rsi`.

---

## 🔗 Fabric pins after discord `eac4633` ✅
**Date:** 2026-08-14 · branch `feature/rsi`

`npm run report:install` against GitHub `feature/rsi`: core `488a87da1`
([#185](https://github.com/FabricLabs/fabric/pull/185)), http `5161e76`, hub
`4c1cd14` ([#15](https://github.com/FabricLabs/hub.fabric.pub/pull/15)), discord
`eac4633` ([#2](https://github.com/FabricLabs/fabric-discord/pull/2): OAuth
callback 501). Core / http / hub SHAs unchanged. Local IdentityCrossSign copy
still matches core `_normPubkey`.

## 🔗 Stale hub NIC `:7778` dials (live rsi-error.log) ✅
**Date:** 2026-08-14 · branch `feature/rsi`

Production RSI err log was mostly `ECONNREFUSED` to `65.21.231.149:7778` /
`65.21.231.166:7778` (historical port plan), not a pm2 crash loop. Canonicalize
now maps those dedicated IPs to `relay.goon.vc` / `hub.fabric.pub` on `:7777`
and still drops self. Live snapshot: [downstream.agents.md](https://relay.goon.vc/downstream.agents.md).

## 🔗 Fabric pins after Hub `4c1cd14` / http `5161e76` / core `488a87da1` ✅
**Date:** 2026-08-14 · branch `feature/rsi`

`npm run report:install` against GitHub `feature/rsi`: core `488a87da1`
([#185](https://github.com/FabricLabs/fabric/pull/185)), http `5161e76`, hub
`4c1cd14` ([#15](https://github.com/FabricLabs/hub.fabric.pub/pull/15)), discord
`f8708e27`. Local IdentityCrossSign copy matches core `_normPubkey`. Hub cluster
keys are hex-only.

## 🔗 Fabric pins after Hub `da0d16f` / http `270ebbb` / core #185 ✅
**Date:** 2026-08-14 · branch `feature/rsi`

`npm run report:install` against GitHub `feature/rsi`: core `ab0acf77b`
([#185](https://github.com/FabricLabs/fabric/pull/185)), http `270ebbb`, hub
`da0d16f`, discord `f8708e27`. Dashboard keeps a local browser-safe
IdentityCrossSign copy (core now ships the same strings). Device-link responder
fetch uses http `deviceLinkHeaders`. Shared-mode write gate and production
relay docs unchanged.

## 🔗 Fabric pins after Hub / http / core RSI tips ✅
**Date:** 2026-08-14 · branch `feature/rsi`

`npm run report:install` against GitHub `feature/rsi`: core `4d7351ee3`, http
`f88da9c`, hub `3cc43d1`, discord `f8708e27`. IdentityCrossSign stays local
(core still omits those files). Shared-mode write gate and production relay
docs unchanged.

## 🔗 Public relay operators + server-mode Fabric Peer ✅
**Date:** 2026-08-14 · branch `feature/rsi`

`docs/PRODUCTION.md` (nvm 24.15 + pm2 + Caddy or Nginx) for `relay.goon.vc`. `SC_MODE=server`
now keeps a Fabric Peer unless `SC_FABRIC=0`, seeds hubs minus self
(`FABRIC_PUBLIC_HOST`), and binds HTTP loopback by default so Caddy/Nginx cannot inherit
the unlocked-identity write path. Templates: `deploy/env.relay.goon.vc.example`,
`deploy/ecosystem.config.cjs`, `deploy/Caddyfile.example`, `deploy/nginx-relay.example.conf`.

## 🔗 Fabric pins + shared-mode write gate ✅
**Date:** 2026-08-14 · branch `feature/rsi`

Re-pin to suite tips Hub is running: core `39bfbcb7b`, http `17abf49`, hub
`c4efe57`, discord `f8708e27`. Non-loopback `httpSharedMode` writes now require
a Schnorr/Bearer session (`functions/httpRemoteAuth.js`) so LAN clients cannot
speak as the unlocked identity. Loopback desktop path unchanged. Unauth GETs on
a shared bind remain an information leak.

## 🔗 Fabric pins + LiveRelay RSI cut ✅
**Date:** 2026-08-13 · branch `feature/rsi`

`npm i --allow-git=all` against GitHub `feature/rsi` tips: core `3745041e`, http
`e167d8e`, hub `5441f838`, discord `f8708e27`. `functions/identityCluster.js`
re-exports `@fabric/hub`; `identityCrossSign.js` stays local (browser-safe).
`npm test` green (fabric + unit + relay + integration + ui). Playnet after Hub
is up: `npm run playnet:deploy-gooncitizen -- --production --accept`.

---

## 📝 AGENTS.md sync — LiveRelay is what runs (docs) ✅
**Date:** 2026-08-13 · branch `feature/rsi`

Evaluated multi-repo “release posture” AGENTS updates. Highest leverage was local:
`AGENTS.md` §4/§10 still pointed at a deleted **`app/`** Fabric-free skeleton and
claimed Fabric was gone, while §3 already described LiveRelay + Fabric Peer.
Surgical fix: Release posture block, §4 structure → `LiveRelay` / `functions/parser`,
softened §5 milestones, deps convention, §10 ground truths (D-002 vs D-009/D-010),
and `REVIEW.md` dated findings. Hub/core AGENTS rewrites deferred. **Owner still
needs to name the release cut** before AGENTS can list real ship blockers.

---

## 🔎 Sourced issuer→type fallback — type-"Other" 45% → 14% ✅
**Date:** 2026-06-19 · branch `feature/faction-dimension`

Researched GitHub + the web (SC Wiki API, starcitizen.tools, StarStrings — logged in
`REFERENCES.md`) to classify the issuer-only generator codenames that had no activity
verb. Added a sourced `FACTION_TYPES` fallback in `missionType()`: when the activity
rules don't match, fall back to the contract issuer (CleanAir→Event, Vaughn→Bounty,
InterSec/Foxwell→Mercenary/Defense, Shubin→Mining, Hockrow/Adagio/TarPits→Recovery,
FTL→Hauling, UnitedWayfarersClub→new "Support"). `Unaffiliated`/`GoblinG` left as Other
(no authoritative source — no guessing). After re-backfill: **type-"Other" fell from
~45% to 14%** (3,857 missions), the residue being genuinely issuer-only/no-generator.
Tagged "verified ~4.8.0" — SC content is patch-volatile. Suite green (**57 tests**).

---

## 🏷️ Faction dimension — "By faction" panel + slicer ✅
**Date:** 2026-06-19 · branch `feature/faction-dimension`

Split the contract **issuer** out as its own dimension instead of cramming faction
names into the activity-type list. `missionFaction(generator)` takes the generator
codename's leading token (`<Faction>_<Activity>`) and prettifies it (`HockrowAgency`
→ "Hockrow Agency"); `Unknown` when no generator was captured. Added:
- **"By faction" panel** (outcome-segmented bars per contractor — CleanAir, Adagio,
  HeadHunters, InterSec…) + a **faction multi-select slicer**; clicking a row filters.
- Faction now flows through `scripts/backfill.js` → `stores/history.json` and the
  `/analytics` payload (history + live), and cross-filters every panel.
- Also folded the **safe activity patterns** into `missionType()` (StationAssault/
  ShipWaveAttack/HeadHunters → Bounty; MissingPerson → Recovery; Courier → Hauling),
  shrinking type-"Other" without overloading it — the org-name generators are now
  explained by the faction view rather than dumped in "Other".

Zero deps, JS syntax-checked, suite green (**56 tests**, incl. `missionFaction` +
new type-pattern cases). History re-backfilled to populate faction.

Reworked the Analyze slicers from single-select to **multi-select**: pilot, mission
type, and outcome are now Sets (toggle several at once; "All" clears). Period gained
a **from→to range chooser** (two dropdowns) replacing the fixed per-year toggle, and
the month chips remain as fine multi-select toggles. Clicking the donut, a type bar,
or a pilot row now toggles that value in its multi-select (cross-filter). The
**Pilot comparison** scorecard now respects the pilot multi-select, so you can
compare a chosen subset of pilots ("compare by user"). Every panel + the
vs-prior-period deltas recompute client-side. Pure UI; JS syntax-checked; zero deps;
suite green (**55 tests**). Merged to trunk on owner instruction.

---

## ⚖️ Pilot-comparison panel + branch ready for review ✅
**Date:** 2026-06-19 · branch `feature/death-and-mission-lifecycle`

Added a **Pilot comparison** scorecard to the Analyze tab — per-pilot completion
rate (with bar), missions, sessions, deaths and deaths/session, side by side over
the selected months/type (ignores the single-pilot filter; needs ≥2 pilots). With
the backfill corpus it's real now (DeadMan1227 / Fadingdoughnut0 / Kersa). Pure
client SVG/HTML, no server change. Suite green (**55 tests**).

This closes out the analytics feature set on this branch. Flagged for review in
`REVIEW.md` (proposed merge into `feature/fabric-free-m1`, the fork trunk — no
`main` exists on the remote). Owner opens the PR + merges after Codex's pass
(`gh` isn't installed here, so the PR is opened from the browser/owner side).

---

## 🗄️ Historic backfill + month/year time slicer ✅
**Date:** 2026-06-19 · branch `feature/death-and-mission-lifecycle`

The Analyze tab now spans **real history**, not just the current session. Added
`npm run backfill` (`scripts/backfill.js`): it scans saved logs (the game's own
`logbackups` across channels + any `./Gamelogs` corpus), attributes each to its
pilot via the login handle, and writes a compact `stores/history.json` (gitignored)
— only ended missions, deaths, sessions and a per-month day×hour activity histogram,
never raw lines, so it stays small over gigabytes. First run: **1,525 logs /
85.7M lines → 3,843 missions, 2,980 deaths, 3 pilots (DeadMan1227, Fadingdoughnut0,
Kersa), 10 months (Aug 2025–Jun 2026)**.

The server loads that history on start and `GET …/analytics` now returns the merged
history+live dataset (availableMonths, missions, deaths, sessions, heatcells, pilots).
The dashboard's time control became a **month/year add-remove selector** — toggle
whole years or individual months; every panel + the vs-prior-period deltas recompute
client-side. Suite green (**55 tests**, incl. a backfill unit test). The corpus
makes the multi-pilot leaderboard real *now* — a preview of the org-wide view (M4).
Note: `history.json` aggregates other members' uploaded logs and is **gitignored**
(never pushed).

---

## 📊 "Analyze" dashboard tab — slice-and-dice activity view ✅
**Date:** 2026-06-18 · branch `feature/death-and-mission-lifecycle`

Added a second dashboard tab (Live feed / Analyze) for analysing activity, backed
by a new pre-aggregating `GET …/analytics?days=N` endpoint (real in-memory data,
zero deps). Panels: KPI strip (active pilots, sessions, missions done, completion
rate, deaths, each with a vs-previous-period delta), a **when-you-fly heatmap**
(day × hour from real log timestamps), a **mission-outcome donut**, a
**by-type stacked bar**, and a **pilot leaderboard**. Power-BI-style **slicers**
(time / pilot / mission type / outcome) cross-filter every panel, and clicking a
donut slice, a type bar, or a pilot row acts as a slicer too. Honest empty states
where data is thin. Verified live: real LIVE session rendered (Kersa, 3 missions,
4.4k-event heatmap). Suite green (**54 tests**). Still **local-player only** until
the org-wide relay (M4) — the pilot slicer is already wired for it.

---

## 🩸 Current-build DEATH signal + mission lifecycle parser rules (branch) ✅
**Date:** 2026-06-17 · branch `feature/death-and-mission-lifecycle`

A live test ("someone killed me earlier — did you get that?") exposed a gap: on
4.8.0 the death produced **no kill line** (removed after 4.3.0) **and no
`Incapacitated:` line** — so the relay missed it. Investigation (incl. a sub-agent
sweep of the 525-file corpus) found the reliable current-build signals:

- **Local-player DEATH** — when you die, your corpse spawns and the game lists your
  gear for recovery. The **first** line of that ~30-line burst is always the body:
  `<Adding non kept item [CSCActorCorpseUtils::PopulateItemPortForItemRecoveryEntitlement]> Item 'body_01_noMagicPocket_<id>'`.
  Keying on `body_01_noMagicPocket` = exactly **one event per death**, and it does
  **not** match later corpse-*loot* bursts (those start with gear) → no double-count.
  VERIFIED across 4.7.175→4.8.180 (3 players). New rule `player:death`.
- **Mission lifecycle** — `<CSCPlayerMissionLog::MissionStartCommsNotification>`
  (ContractId + MissionId) = **accepted/started** → `mission:start`; `<EndMission>
  … CompletionType[…] Player[…]` = authoritative **outcome** → `mission:end`.
  CompletionType vocab (corpus): **Complete 1043 / Abandon 292 / Fail 98 /
  Deactivate 20**.

**Built (this branch):** the three parser rules **+ full service/REST/UI wiring**
(owner go-ahead given 2026-06-17). Service now has a `deaths` collection
(`GET …/deaths`), `missionStats()`, mission-lifecycle fields on `…/missiongroups`,
and `deaths`/`missionStats` in `…/monitor`; the dashboard shows a deaths counter, a
mission-outcome summary, and per-mission status badges. **Validated on real backups**
via the `logbackups` archive (SC keeps the previous `Game.log` per launch): replaying
real 4.8.0 sessions detects the deaths (incl. the live-tested 2026-06-16 04:49:59
death) and Complete/Abandon/Fail outcomes. Tests: parser (5) + a real-format replay
fixture + API checks — suite green (**53 tests**). See `DESIGN-mission-dashboard.md`.
Honest scope unchanged: **local-player only** + self-reported — the officer register
stays the source of truth (D-005).

---

## ⚠️ Correction — kill logging was REMOVED after SC 4.3.0 (not in current game) ✅
**Date:** 2026-06-14

Double-checked the "verified kills" against build versions (good catch — they could
have been an old-version artifact). They were: **all 417 kills are from 4.2.1 / 4.3.0**
(Aug–Sep 2025). Mapped all 26 builds in the corpus — **4.3.2, 4.4, 4.5, 4.6, 4.7, 4.8 →
ZERO kills across ~290 files.** Scanned the largest 4.7/4.8 sessions: 0 `CActor::Kill`,
0 `killed by`, 0 reformatted variant — yet **1,660** combat-mission refs + **3,125**
`CSCActorCorpseUtils` corpse-creation lines (combat + deaths happened, kills not logged).
Corroborated by DeadMan-4.7.0 and Kersa-4.8.0 (both zero).

**Conclusion:** CIG removed/moved `CActor::Kill` + `<Vehicle Destruction>` logging after
4.3.0. **The live kill feed does NOT work on the current game (4.8.0).** The parser rules
stay (they parse historical ≤4.3.0 logs correctly; `verified:true` = format-confirmed, not
a current-availability claim). The 💀 Kills panel + Discord wiring remain — they'll only
fire on ≤4.3.0 logs (e.g. historical analysis). This **supersedes** the "headline feature
live" entry below. Lesson: "verified on real data" must be qualified by game version.

---

## 🎯 Kill feed VERIFIED on real member data — headline feature live ✅
**Date:** 2026-06-14

A 3rd member's corpus (**Fadingdoughnut0**: 332 files / 9.6 GB, builds 4.2.x–4.8.0,
Aug 2025–Jun 2026) finally contained client-involved combat. Full scan: 5 files with
kills; our parser caught **all 417** `<Actor Death> CActor::Kill` lines (414 kills +
3 deaths, 394 NPC victims; damage types Bullet/ElectricArc/Explosion/TakeDown/
VehicleDestruction/Crash/Melee/Suicide) **+ 16 `<Vehicle Destruction>`** lines
(shipName: `DRAK_Corsair` → "Corsair").

- Flipped `kill` + `vehicle:destroy` rules to **`verified:true`**. Tests updated (45 pass).
- Corrected memory, both briefs, and `REFERENCES.md`.

The original headline feature — **kills → dashboard 💀 panel / Discord** — is real for
member-involved combat (your kills, deaths, ship destructions). Third-party kills
remain unlogged (SC 4.0.2).

---

## Kills wired end-to-end — ready to test ✅
**Date:** 2026-06-14

Wired the kill path so it lights up the instant a real client-involved kill line arrives:
- `app/server.js` — enriched the kill record: `killerNpc`/`victimNpc` (via `isNPC`),
  `weaponClass`, ids, and **`involves`** (kill / death / other, relative to the session
  player). Kills included in the `/monitor` feed.
- Discord — upgraded `_discordKill` embed (⚔️ Kill / 💀 Death, NPC tags, weapon/zone/type).
- `app/ui.html` — a dedicated **💀 Kills** panel (killer → victim, NPC tags, weapon · type).
- `test/fixtures/sample-combat.log` — committed sample (un-ignored in `.gitignore`) +
  a service test. Tests 44 → **45**.

**Validated live:** seeding the sample shows 3 kills — 2 NPC kills (`Bullet` +
`VehicleDestruction`) and 1 PvP death — correctly classified. **To test for real:** a
member runs the relay and gets/takes a kill; on a confirmed real line, flip the
kill/vehicle rules `verified:false` → `true`.

---

## Finding — kills ARE loggable (for the running player); earlier conclusion corrected ✅
**Date:** 2026-06-14

Researched the SC GitHub ecosystem (see `REFERENCES.md`) and reconciled our "kills
are never logged" conclusion against the **maintained** all-slain parser
(DimmaDont/all-slain, 2025). Its code comment: *"4.0.2 no longer reports kills that
don't involve the client player."* So since SC 4.0.2 the client log records
`<Actor Death> CActor::Kill` **only for kills involving the running player** (your
kills, your deaths) — not third-party kills. The format **matches our dormant
kill/vehicle rules**, and our parser passes all-slain's test lines (FPS = damage type
`Bullet`; ship = `VehicleDestruction`). Our corpora (Kersa hangar + DeadMan 193 logs)
contained **no client-involved kills** (mining/defense/incap-without-death) — hence 0.

**Corrected:** parser comment, the `sc-log-combat-vs-missions` memory, both briefs
(`.md` + `.docx`), and `REFERENCES.md`. Tests 43 → **44** (added the ship-kill
`VehicleDestruction` variant).

**Next:** capture a real member combat session (a kill or a death by the running
player) to flip the kill/vehicle rules `verified:false` → `true`. A kill feed for a
member's own kills + deaths is achievable.

---

## M3.14 — Mission-type classification (generator → category) ✅
**Date:** 2026-06-14

**Why:** to filter the feed by mission type (the earlier "operations" idea). The
`CLocalMissionPhaseMarker` line links a runtime MissionId to its generator/template
name — the bridge to typing a grouped mission.

**What shipped:**
- `app/parser.js` — `mission:marker` rule (MissionId → generator name) and a
  `missionType()` classifier mapping real codenames to categories (Bounty,
  Mercenary/Defense, Hauling, Recovery, Mining, FPS/Facility, Sabotage, Event,
  Other). Built from the Kersa 4.8.0 + DeadMan 4.7.0 corpus; editable.
- `app/server.js` — markers attach `generator` + `type` to the grouped mission;
  `missionGroups` exposes both. `app/ui.html` — the Missions panel badge shows the type.
- Tests: 40 → **43**.

**Validated:** a 120,330-line 4.7.0 session classified 30 missions as
20 Mining / 6 Mercenary-Defense / 4 Other (e.g. Shubin_ResourceGathering_ShipMining
→ Mining, EckhartSecurity_DefendShip → Mercenary/Defense).

---

## M3.13 — Player-down (incapacitation) detection ✅
**Date:** 2026-06-14

**Why:** an export of 193 logs (657 MB) from a second player (DeadMan1227, SC 4.7.0)
reconfirmed kills are never logged — but surfaced a NEW signal Kersa's logs lacked:
the **"Incapacitated:" notification** (617 occurrences, one per down event). It is
the nearest combat-outcome the client log provides.

**What shipped:**
- `app/parser.js` — `player:incap` rule (SHUDEvent notification beginning
  "Incapacitated:"), placed before the generic hud:notification rule.
- `app/server.js` — `incaps` collection + `/incaps` endpoint + count; routed and
  attributed to the session's player handle; optional `announceIncaps` Discord
  embed (off). UI: a "downs" counter.
- `test/api.test.js` — now binds an **ephemeral port** (port 0) to avoid clashes.
- Tests: 37 → **39**.

**Note / bug fixed:** the new field was first named `this._handle`, which shadowed
the `_handle` HTTP method (instance property hid the prototype method → only the
server-starting test failed). Renamed to `_sessionHandle`.

**Validated:** replaying a real 79,516-line 4.7.0 session detected 2 downs,
attributed to DeadMan1227.

---

## M5.2 — Mission register REST API ✅
**Date:** 2026-06-13

**What shipped (DESIGN-missions-mvp.md §5):** wired the register flow into
`app/server.js` — `POST /missions/:id/apply`, `GET /missions/:id/applications`,
`POST /applications/:id/decision`, `POST /missions/:id/claim`,
`POST /claims/:id/validate`, `POST /missions/:id/cancel`, plus read endpoints
`/applications`, `/claims`, `/validations`, `/audit`. A shared error mapper returns
**403** (officer-forbidden), **404** (not found), else **400**; existing
`/missions` create/list/detail unchanged.

**Tests:** 36 → **37** (HTTP integration test: full create→apply→accept→claim→
validate flow + the 403/404 guards, on port 3199).

**Validated:** live demo over the running server (port 3041) ran an out-of-game
"Tactical Strike Group Alpha" through to completed with a 5-entry audit chain.

**Next:** M5.3 — Discord bot (slash commands + the Scheduled-Events hook); needs
the product-owner Discord decisions. M4 (hosting) can run in parallel.

---

## M5.1 — Mission register: store + model + audit chain ✅
**Date:** 2026-06-13

**What shipped (implements D-005 / DESIGN-missions-mvp.md §3–4, §9):**
- `app/store.js` — tiny keyed-collection store; in-memory by default, optional
  file persistence (`dir`). Zero deps; swappable for node:sqlite at deploy.
- `services/MissionManager.js` — stub → real register. Full lifecycle (open →
  apply → accept → assigned → claim → officer validate → completed | reject/cancel),
  officer allowlist (permissive bootstrap when empty), CompletionClaims with
  EvidenceRefs, and a **hash-chained audit log** (`verifyAudit()`); keeps the old
  method names/events so the rest of the service is unchanged.
- `app/server.js` — `/missions` route returns plain records (no toJSON); 403 on
  officer-forbidden create; optional `SC_REGISTER_DIR` / `SC_OFFICERS` env.
- Tests: 31 → **36** (lifecycle, bad-transition guards, officer enforcement,
  audit tamper-detection).

**Validated:** end-to-end demo ran an **out-of-game fleet action** through
create→apply→accept→claim→validate→completed with an intact audit trail; live
service boots cleanly on the real manager.

**Next:** M5.2 (REST routes for the full flow + officer checks), then M5.3
(Discord bot) — needs the product-owner decisions in SOLUTION-BRIEF §7.

---

## M3.12 — Combat progress proxy (inferred from mission objectives) ✅
**Date:** 2026-06-13

**Why:** SC 4.8.0 does not log NPC ship kills (confirmed repeatedly). The closest
signal is mission objective progress that implies combat ("Defeat Hostile Ships",
"Waves Defeated"). Make that a first-class, clearly-labelled proxy — not claimed
as exact kills.

**What shipped:**
- `app/server.js` — `COMBAT_OBJECTIVE` detector; combat objectives are marked
  (`objective.combat=true`), collected into a `combatlog` stream, and emit
  `combat:progress`. New `/combat` endpoint + `combat` count; optional
  `announceCombat` Discord embed (⚔️, off by default).
- `app/ui.html` — a "combat" counter (tooltip: inferred from missions) and a ⚔️
  marker on combat objectives in the Missions panel.
- Tests: 30 → **31**.

**Validated:** replaying a real combat-mission log produced 65 combat-progress
entries ("Defeat Hostile Ships", "Waves Defeated"). Honest limitation: only fires
when a mission frames combat in its objective text; nothing for free-flight kills.

---

## M3.11 — Group missions by MissionId (objectives nested) ✅
**Date:** 2026-06-12

**Why:** `missionlog` was a flat list of disconnected mission lines. The runtime
MissionId GUID ties one mission instance together (see MissionId note in M3.10),
so we can present real missions instead of loose events.

**What shipped:**
- `app/server.js` — `_indexMission()` builds `missionGroups` keyed by MissionId;
  `objectiveId` is the join key (notifications carry MissionId+ObjectiveId,
  objective updates carry ObjectiveId+latest text). New `missionGroups` getter,
  `/missiongroups` endpoint, `missions` count, and `missions` array in `/monitor`.
- `app/ui.html` — a "🎯 Missions" panel renders each mission with its objectives
  nested; the header "missions" counter now reflects grouped missions.
- Tests: 29 → **30**.

**Validated:** replaying a real mission log produced 4 grouped missions, incl. a
delivery contract with its objectives nested ("Deliver 0/6 SCU of Quartz" → "…to
Teasa Spaceport").

---

## M3.10 — Split general HUD notifications out of missions ✅
**Date:** 2026-06-12

**Why:** every `SHUDEvent_OnNotification` was classified `mission:notification`,
but most are general HUD notices (zone/jurisdiction/tutorial) with an all-zero
MissionId — not mission items (spotted on the dashboard).

**What shipped:**
- `app/parser.js` — `mission:notification` now requires a NON-zero MissionId; a
  new `hud:notification` rule catches the rest (zero/absent MissionId).
- `app/server.js` — `hud:notification` routes to a new `notifications` collection
  (+ `/notifications` endpoint, count, `notification` event); missions stay clean.
- Tests: 27 → **29**.

**Validated:** active session now reads missions=2, notifications=15 (the zone
notices moved out of missions).

**MissionId note (researched):** the log's MissionId is a per-instance runtime
GUID — confirmed it spans multiple lines of one mission instance (e.g. 10/7/7
lines per GUID across logs), so it's useful for INTERNAL correlation (grouping a
mission's objectives/notifications/lifecycle), but it is NOT published anywhere
and can't be looked up externally. External enrichment (SCMDB/SC-Wiki/UEX) keys
off the contract TEMPLATE name, not the GUID.

---

## M3.9 — Distinct-player roster vs. login events ✅
**Date:** 2026-06-12

**Why:** the `players` count was counting login *events* (a relog showed as 2
players). Looking ahead to a multi-relay (Fabric) build we want "who is playing"
(distinct handles) separate from "how many logins/sessions".

**What shipped:**
- `app/server.js` — `recordPlayer()` keys players by handle (distinct roster with
  `firstSeen`/`lastSeen`/`logins`); a separate `logins` collection keeps every
  login event. `player:join` now fires once per distinct handle; `player:login`
  on every login. New `/logins` endpoint; `logins` count in `/monitor` + status.
  POST `/players` deduped by handle too (for future remote relays).
- `app/ui.html` — "players" is now the distinct count; login total on hover.
- Tests: 26 → **27**.

**Validated:** real data now reads `players=1` (Kersa) with logins tracked
separately (was showing 2 for one player).

---

## M3.8 — Auto-detect install + channel (LIVE/PTU/EPTU/HOTFIX/TECH-PREVIEW) ✅
**Date:** 2026-06-12

**Why:** players install on different drives/paths and run different channels; a
single hard-coded `SC_LOGFILE` doesn't travel. (User has HOTFIX, LIVE, and
TECH-PREVIEW side by side, across 10 drives.)

**What shipped:**
- `app/locate.js` — `resolveLogFile()` scans drive roots × known install
  sub-paths × channels, and picks the channel whose `Game.log` is **most recently
  modified** (the one being played); ties favour test channels. Honours
  `SC_LOGFILE` (exact) and `SC_CHANNEL` (force) overrides. Pure-ish + injectable
  fs for tests.
- `app/server.js` — startup auto-resolves the log (logs the choice), pre-seeds
  from it by default; `channel` tracked on the service + each session and exposed
  via `/monitor` + status.
- `app/ui.html` — header shows the active channel alongside the build.
- Tests: 20 → **26** (6 locator tests).

**Validated:** `node app/server.js` with **zero config** auto-picked
`HOTFIX -> …\StarCitizen\HOTFIX\Game.log`, seeded it, and tailed it; `SC_CHANNEL`
override resolves correctly.

---

## M3.7 — Game-session tracking + restart-aware live monitoring ✅
**Date:** 2026-06-12

**Why:** the game moves the old `Game.log` to `logbackups/` and creates a fresh,
smaller file on every launch — a naive tail sits at the old byte offset and misses
the new session. Verified the rotation behavior and the `Log started on …` header.

**What shipped:**
- `app/parser.js` — `session:start` rule (from `Log started on <date>`).
- `app/server.js` — replaced the `tail` dependency with a self-contained read-only
  **poller**: when the file shrinks/recreates it resets to byte 0, re-reads the new
  header, and emits `session:restart`; `session:start` builds a per-launch session
  record (`this.sessions`) and resets `this.session` so build/hardware re-stamps.
  Seed now runs before the poller (starts at EOF) to avoid double-reading.
- `app/ui.html` — a "sessions" counter; `/monitor` + status expose `sessions`.
- `package.json` — dropped the now-unused optional `tail` dependency (**zero deps**).
- Tests: 18 → **20**.

**Validated:** monitor restarted, detected the current session (a fresh 06:43 log,
proving a real restart was picked up); live line count climbed (700 → 710).

---

## M3.6 — Validated community reference; folded in the verifiable bits ✅
**Date:** 2026-06-12

**Validated** the Ozy311/greluc `Game.log` reference against the real 4.8.0 log
(`Branch: sc-alpha-4.8.0-hotfix`). Its four headline combat tags (`<Actor Death>`,
`<Vehicle Destruction>`, `<Actor stall>`, `<[ActorState] Corpse>`) have **zero**
matches here — they're from older ~4.0–4.2 builds (SC-Kill-Monitor archived Nov 2025).

**Folded in (verified by tests on real strings):**
- `shipName()` — ship-ID prettifier (1166 hits; `RSI_Aurora_Mk2_…` → "Aurora Mk2").
- `parseSessionInfo()` — stamps each session with build/hardware (Branch, Changelist,
  FileVersion, CPU, RAM, GPU VRAM); exposed via `/monitor` + status + UI header.
- `isNPC()` — NPC indicator list, with bare `PU_` **excluded** (it matches cosmetic
  items like `PU_Protos_Head`, not NPCs).

**Kept for later:** the dormant `kill`/`vehicle:destroy` rules were upgraded to the
reference's fuller regexes but remain `verified:false` — they'll capture full detail
if a future build/mode ever writes those tags again. Tests: 14 → **18**.

---

## M3.5 — Mission/objective tracking (verified on real combat-mission log) ✅
**Date:** 2026-06-12

**Key finding (validated against a real combat-mission session):** the client
`Game.log` does **not** record explicit PVE/NPC ship kills — the word "kill"
never appears and the documented `CActor::Kill` / `<Vehicle Destruction>` formats
are absent. Combat is only visible *indirectly* via mission objective progress.
The mission/contract layer, however, is logged richly.

**What shipped (additive — nothing removed):**
- `app/parser.js` — three **verified** rules: `mission:contract`
  (`GenerateLocationProperty … contract:`), `mission:objective`
  (`CMissionLogEntry::UpdateActiveObjective` → id + on-screen Text), and
  `mission:notification` (`SHUDEvent_OnNotification` → text + MissionId/ObjectiveId).
- `app/server.js` — new `missionlog` collection + `/missionlog` endpoint, routes
  + `mission:event`/`mission:objective` emits, optional `announceMissions` Discord
  embed (off by default), and the monitor now surfaces mission activity.
- `app/ui.html` — panel relabeled “Mission & combat activity”, missions counter.
- Tests: 10 → **14** (3 parser + 1 service routing, all on real log lines).

**Retro:** Real data redirected the headline feature from a PVE kill feed (not
possible from the client log) to **live mission tracking** — which advances the
missions/contracts goal (M5) on verified ground. The unverified combat rules stay
in place for PvP/actor-death logs, which may still use the documented format.

---

## M3 — Real log parser + event detection + Discord wiring ✅ (combat pending)
**Date:** 2026-06-08

**What shipped:**
- `app/parser.js` — a rule-based parser for the SC 4.x log format
  (`<timestamp> [Notice] <EventType> …`). Classifies lines and extracts fields.
- `app/server.js` — now routes parsed events into the right collections
  (kills → kills, logins → players, vehicle destruction → vehicles), emits
  specific events (`kill`, `player:join`, `vehicle:destroy`), and posts optional
  Discord embeds (off by default).

**Validated against your real Game.log (read-only):**
- **VERIFIED** events: player login (`Handle[Kersa]`), character status, level
  loads (6), game-mode creation (6). All parse correctly.
- 0 kills detected — correct, this was a hangar session with no combat.

**Honest status on combat events:**
- Kill and vehicle-destruction parsing is built to the **documented SC 4.x
  format** and is covered by tests, but is flagged `verified: false` in the code
  because we have **not** confirmed it against a real combat log yet.
- A speculative quantum-travel rule was **removed** — "Quantum" appears in ~15,000
  lines (component names), so it produced false positives. It'll be re-added only
  with a confirmed `<Quantum Travel>` line format.

**Retro:** The parser cleanly separates verified vs unverified rules, so it's
honest about what it actually knows. **Open dependency for the headline feature:
a Game.log captured during combat** (kills/ship destruction) to confirm those
patterns. Until then, kill→Discord is wired but unproven on real data.

---

## M2 — Replay script + automated tests ✅
**Date:** 2026-06-08

**What shipped:**
- `scripts/replay.js` — feeds a saved Game.log through the live pipeline and
  prints a tally of detected events. (`npm run replay <path>`)
- `test/parser.test.js`, `test/service.test.js` — 10 tests using Node's built-in
  test runner (**no install needed**). (`npm test`)
- `package.json` rewired: `start` runs the Fabric-free service, `npm install` now
  pulls **only 1 optional package** (was ~400 MB of Fabric). Original Fabric entry
  kept as `start:fabric` (deprecated).

**Validated:** `npm test` → 10/10 pass. `npm install` → 0.4s, 1 package.

**Retro:** Using the built-in test runner sidesteps the install fragility that
plagued the spike. Everything stays runnable with zero setup.

---

## M1 — "It's alive": Fabric-free service skeleton ✅
**Date:** 2026-06-08

- `app/server.js` boots with zero dependencies, serves health + collection +
  mission endpoints, and replays logs. Verified: health endpoint returns JSON;
  replayed the real 27,712-line Game.log into 13,964 activities.

---

## Up next

- **M3-combat (blocked on input):** get a Game.log recorded during combat; confirm
  the kill / vehicle-destruction patterns; turn on a real kills→Discord demo.
- **M4 — Deploy to the VPS:** stand up the always-on service (provider + DB +
  deploy). See D-003.
- **M5 — Contracts MVP:** create/list/apply/approve missions via API/Discord,
  backed by a small database.
- **M6+:** Discord roles for approvals, signed audit trail, polish.
- **Packaging (cross-platform) — required:** ship the relay as a one-click install on
  **Windows (.exe, Node SEA)** AND **Linux** (self-contained binary + install script /
  optional .deb/AppImage; the central service installs as a Linux **systemd** service).
  The Linux relay must add **Proton/Wine `Game.log` detection** (Steam compatdata /
  Lutris prefixes) — `app/locate.js` currently scans Windows drives only (see TODO there).
  Trust: Windows Authenticode signing + Linux GPG signing, VirusTotal, SHA-256 checksums.
  See `SOLUTION-BRIEF.md` / `Permafleet-Solution-Brief.docx` §8.

> Cadence: one milestone per iteration, each ending with a demo, a retro note
> here, and a quick re-prioritization.
