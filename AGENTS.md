# AGENTS.md — Project context for AI coding assistants
> **This is the canonical, tool-agnostic context file for this repo.** It is the
> single source of truth for AI coding tools. OpenAI's tooling (Codex) reads
> `AGENTS.md`; Claude Code reads `CLAUDE.md`, which simply imports this file. Keep
> project context **here** so the two never drift. (`PROJECT_CONTEXT.md` is a
> legacy pointer to this file as well.)
>
> **Last reviewed against source:** branch `feature/rsi` · 2026-08-20
> (LiveRelay + Fabric Peer uplink is what runs — not the retired `app/` skeleton.
> D-022 delegation / linked signers (supersedes D-013); D-021 Passport v2 sign-in (supersedes D-011); D-020 Fabric Message `parent` hash chain; D-019 GroupOffer opaque `fabric:<frame>`
> shares + group Statechain journal; D-018 Chain of Blocks / consensus modes;
> D-017 opt-in log share / Peers UI; D-016 contract-namespace sidechains /
> Hub ADR-001; D-015 sidechain/Beacon seal; D-014 cumulative history; D-012 application namespaces; D-010 Fabric P2P;
> D-009 Fabric conventions + Network.)
> If you change architecture, commands, or state, update **this file** and the
> reality it describes — not a copy.

### Release posture (owner cut TBD)
- **Humans joining:** [`DEVELOPERS.md`](DEVELOPERS.md) (G00N SQUAD, PERMAFLEET,
  other orgs — fork and still speak Fabric).
- **Gate before PR:** `npm test` (unit + fabric + relay + integration + ui).
- **What runs:** `npm start` / `npm run desktop` → `scripts/node.js` →
  `services/LiveRelay.js` (package `main` is Electron `main.js`).
- **Do not** reopen work against a deleted `app/` tree, invent a ship checklist,
  or treat June-2026 `REVIEW.md` branches as current. Owner names the release cut.
- Coordinated Fabric pins (`@fabric/core`, `@fabric/http`, `@fabric/hub`,
  `@fabric/discord`) move with Hub/core RC work — do not bump casually.
- **Fabric types/services:** LiveRelay composes core `Store`/`Peer`; it does **not**
  subclass Hub. Shared login/link/peering helpers re-export `@fabric/http`.
  Suite map: `@fabric/core` `docs/TYPES_AND_SERVICES.md` (local `~/fabric-clean`).
- **Playnet (hub.fabric.pub + relay.goon.vc):** after Hub is up, Beacon registers
  native `fabric-beacon`. From this tree, with `FABRIC_XPRV` (or `FABRIC_SEED` hex /
  `FABRIC_MNEMONIC` / `~/.fabric/wallet.json`). The local developer environment
  is the production publisher (same config as Hub). Deploy classifies posture
  (`operator` / `adversary` / `ambiguous` / `local`): unclear public-host runs
  from `playnet:deploy-gooncitizen` still treat as operator publish; pure
  adversary posture is refused (use `scripts/adversary-local-probe.js` instead).
  `--local-registry` makes this machine’s Hub the playnet registry: Accept only
  on loopback Hub HTTP, Fabric peers prefer `127.0.0.1:7777` and omit
  `hub.fabric.pub:7777`. **Short-term:** recapture playnet lead on the local
  Hub/GoonCitizen desktops (same `FABRIC_XPRV`). **Long-term:** hand management
  back to `hub.fabric.pub`. Tests assume a Fabric network always exists (local
  desktop mesh, public playnet, or ephemeral loopback hub in CI).
  Desktop Hub + GoonCitizen share suite `FABRIC_XPRV` as
  dominant clients; chaos / noisy-neighbor scripts (`npm run playnet:chaos`,
  `npm run adversary:chaos`) always use **ephemeral** keys and write crash
  reports under `reports/` (never mint Accept as the operator).
  `--accept` tries Hub-issued `FABRIC_HUB_ADMIN_TOKEN` /
  `~/.fabric/hub-admin-token` first, then mints from operator `FABRIC_XPRV`
  (same key as Hub `_rootKey` when aligned).
  `npm run playnet:deploy-gooncitizen -- --production --accept`
  publishes the GoonCitizen application contract to both peers and Accepts it on Hub.
  Local registry cutover: `npm run playnet:deploy-gooncitizen -- --local-registry --accept`.
- **Public relays:** operators of `relay.goon.vc` (nvm 26.15.1 + pm2, Caddy or
  Nginx → loopback HTTP, Peer on the dedicated NIC) read **`docs/PRODUCTION.md`**.

---

## 1. What this project is

A **Node.js service that watches the Star Citizen `Game.log` file (read-only) and
relays gameplay** — logins, missions/objectives, combat-progress, and (on older
game builds) kills — to a **live web dashboard**, an optional **Discord webhook**,
and a small **REST API**. On top of the relay sits an **officer-validated mission
register**: officers post missions/fleet actions (in-game *or* out-of-game),
members apply and do the work, and an officer validates completion. Every register
mutation is recorded in a **hash-chained, tamper-evident audit log**.

The relay also powers an **activity-analytics dashboard** (missions, outcomes,
deaths, sessions and an activity heatmap, sliced by pilot / mission type / month &
year). On every desktop/local start it **cursor-syncs** the live `Game.log` plus
locatable channel `logbackups` (including sibling `LIVE/logbackups` next to the
resolved Game.log, even for custom `SC_LOGFILE` installs) into durable cumulative
history (`stores/gooncitizen/history.json` — under Electron `userData` on
desktop). The header stats and Analyze tab default to **all-time cumulative**
counts (D-014); `npm run backfill` is an optional CLI into the same store.

**One-line summary:** turn the live game log into a Discord/dashboard/API feed,
accumulate verified play history across restarts, and run an officer-validated
mission register with an auditable trail on top.

**Core goals (do not regress — see `DECISIONS.md` D-005, D-007, D-014):** (1) the
officer-validated mission register with an auditable trail; (2) the
activity-analytics dashboard; (3) cumulative durable log history (startup sync +
live tail). New work must protect these.

**Product context for non-technical readers:** `SOLUTION-BRIEF.md`.

### Important reality check (read before touching the parser)
- **Kills are NOT logged in the current game (SC 4.8.0).** CIG removed
  `<Actor Death> CActor::Kill` / `<Vehicle Destruction>` logging after **4.3.0**.
  The kill parser + 💀 dashboard panel + Discord wiring all exist and are
  **format-verified against real ≤4.3.0 logs** (417 real kills), but they only
  fire on historical logs — **not live on 4.8.0**. See `PROGRESS.md` (top entry)
  and the `sc-log-combat-vs-missions` memory.
- What the current log *does* give richly: **missions, objectives, notifications,
  player logins, sessions/builds, and an "Incapacitated:" (player-down) signal.**
  Combat is surfaced indirectly as a **combat-progress proxy** inferred from
  mission objective text (clearly labelled as a proxy, not exact kills).

---

## 2. Origin, attribution & license

- **Forked from:** `martindale/star-citizen-live`, branch `feature/fabric-0.1.0`
  (upstream `GoonCitizen/star-citizen-live`). Package: `@rsi/star-citizen`.
- **License:** **MIT** — keep the original copyright/license notice in files.
- **This fork's direction:** D-002 removed the heavyweight Fabric *transport* from
  the local relay; D-009 brings **Fabric conventions + Network integration** back
  in: `types/` for code, `stores/gooncitizen/` for data (like Hub `stores/hub`),
  peer management, and Schnorr-signed Fabric Peer uplink to network hubs
  (hub.fabric.pub:7777, hub.goon.vc:7777, relay.goon.vc:7777) over the Fabric
  Protocol (D-010).

---

## 3. Build / run / test commands

Requires **Node.js 26.15.1** (see `.nvmrc` / `package.json` `engines`). Desktop /
Fabric mesh paths need **`npm i`** (pins `@fabric/core`, `@fabric/http`,
`@fabric/hub` from Git). **`.npmrc` sets `allow-git=all`** — npm 12+
`allow-git=root` still fails during nested git-dep preparation of commit SHAs.
npm 12 can also leave empty `node_modules/@fabric/{core,http,hub}` next to hashed
checkouts (`.core-*`). `npm test` / `test:ui` / `test:unit` / `test:relay` run
`scripts/ensure-fabric-linked.js` first (sibling `~/fabric-clean` / env overrides).

```bash
npm i                     # Fabric git deps + Electron (dev); needs allow-git=all
npm run setup             # node operator setup (same as the first-launch walkthrough; --help)
npm start                 # LiveRelay → http://localhost:3041/  (dashboard home)
npm run desktop           # Electron shell (Fabric-style; alias: start:desktop)
npm run android:sync         # build dashboard, stage local Node tree, cap sync (see ANDROID.md)
npm run android:run          # install/run on a connected emulator (needs JDK 17 + ANDROID_HOME)
npm run start:android        # SC_MODE=android LiveRelay on loopback (desktop check)
npm test                  # mocha (legacy) + unit + relay + integration + UI
npm run test:unit         # node --test tests/unit + tests/fabric
npm run test:relay        # node --test tests/relay
npm run test:integration  # LiveRelay HTTP / Discord full-flow
npm run test:ui           # dashboard component trees (no browser)
npm run test:browser      # rebuild SPA + Fabric HTTP Sandbox click suite (Chromium)
npm run link:fabric       # repair empty npm 12 `@fabric/{core,http,hub}` dirs (or FABRIC_CORE / FABRIC_HTTP / FABRIC_HUB)
npm run replay /path/to/Game.log
npm run goonstrings                 # GoonStrings status per channel (install / uninstall / build --out)
npm run discord:events -- fetch   # pull Guild Scheduled Events → discordcatalog (needs bot token)
npm run discord:events -- graphic --fetch --png --assets  # G00N week infographic (SVG/HTML/PNG)
npm run discord:roles-guide       # G00N Discord roles HTML guide (+ probe JSON)
npm run probes:publish            # copy reports/probes/*.json → $SC_AGENT_STATIC_ROOT/probes/
npm run build:desktop     # installers for the current OS
npm run build:installers  # Windows x64 + Debian x64 + macOS
npm run build:installers:packed  # same, on npm-pack copies of ../fabric-clean, ../fabric-http, ../hub.fabric.pub
npm run publish:builds    # SPA + dist/ installers + APKs → local Files catalog
npm run publisher:relay -- start|publish|status|stop|reset --dir <dir> …  # isolated publisher relay
npm run deploy:local -- start --network regtest --no-apk  # relay-goon-vc + builds onto a local Hub network
```

- `npm run build:installers:packed` — `scripts/build-installers-packed.sh`. Swaps
  `node_modules/@fabric/{core,http,hub}` for `npm pack` file lists of
  `FABRIC_CORE` / `FABRIC_HTTP` / `FABRIC_HUB` (default the sibling checkouts),
  builds (`-- <npm script>`, default `build:installers`), then restores the
  installed copies. A linked Hub would otherwise pack its binaries and its own
  `node_modules`. Builds without `FABRIC_MNEMONIC` / `FABRIC_XPRV` / `FABRIC_SEED`.
- `npm run publisher:relay` — `scripts/publisher-relay.js` +
  `functions/publisherRelay.js`. A LiveRelay that publishes this tree's builds
  (pinned) into its own Files catalog for a set of Hubs to list through Fabric
  inventory: a local network's relay.goon.vc (`start --fresh` empties the
  catalog first). It
  never loads `.env`, `settings/local.js`, or `~/.fabric`: own key
  (`<dir>/key.json`, 0600, kept by `reset` unless `--keys`), `HOME` in `<dir>`,
  no `FABRIC_*` / `SC_*` / `DISCORD_*` / `GOON_*` env, Discord and Bitcoin off,
  no Game.log, loopback HTTP + Fabric, only the `--peer`s. Runs on
  `--fabric-core` / `--fabric-http` (else `FABRIC_CORE` / `FABRIC_HTTP`, else
  siblings) through a resolver hook. `--json` prints one JSON result on stdout.
  Documents over core `MAX_DOCUMENT_BLOBS` get no blob pack (listed, not
  fetchable); the debug APK is, so local networks publish with `--no-apk`.
- `npm run deploy:local` — `scripts/deploy-local.js`. GoonCitizen's part of a
  local Fabric network that the Hub's own deploy (`hub.fabric.pub`
  `npm run deploy -- --network <n> --local start`) brought up. It reads that
  `FabricLocalNetworkProfile` (`--profile`, else
  `<hub>/stores/local-network/<network>/network-profile.json`, `<hub>` =
  `--hub`, `FABRIC_HUB`, or `../hub.fabric.pub`). Then it runs `relay-goon-vc`
  in `stores/local-network/<network>/relay-goon-vc/`, peered with the
  profile's Hubs (`signer: true`) on the ports one past its instances. It
  publishes the builds (`npm run build:installers:packed` first) and checks
  that every Hub lists them (`RefreshDocumentMarket` / `ListDocumentOffers`).
  `status` / `stop` / `reset [--keys]` manage the relay.

- `npm run goonstrings` — `scripts/goonstrings.js`. **GoonStrings**, a
  readability pack for the game's `global.ini` (same idea as MrKraken's
  StarStrings, none of its strings — StarStrings has no license). Labels are
  computed from the player's own `global.ini` and `Game2.dcb`, unpacked read-only from
  `Data.p4k` (`functions/p4k.js`: ZIP64, zstd, CRC-32C), so the pack always matches the
  installed build (`functions/goonStrings.js`): components `Mil/1/D Tundra`
  (class/size/grade from the item description), missiles `[EM2] …` (tracking
  signal and size), `Raw X` → `X (Raw)`, `Heph (Raw)`, `[!]` illegal substances,
  ore signatures and the mining journal by rarity (`functions/miningStrings.js`).
  Contracts come from the DataCore database (`functions/dataCore.js` reads it,
  `functions/missionFacts.js` / `missionShips.js` pull out the facts,
  `functions/missionLabels.js` words them): titles get `[100 Rep] [BP]`,
  descriptions reputation per organization, cooldown, ships to expect, scenario
  points, and blueprints. Contracts the game marks not for release are used only
  when a text has no others. The build runs on a worker thread
  (`functions/goonStringsBuild.js`); when the database cannot be read, items are
  still labelled and `contractsError` says why. Bump `RULES_VERSION` when the
  output changes. `functions/goonStringsInstall.js`
  finds channel folders (installs + the tailed Game.log's folder), reports
  `not-installed` / `foreign` / `current` / `outdated` (game patch or rules bump:
  marker key `GoonStrings_Build=r<rules> src=<crc>:<size> data=<crc>:<size>` vs the p4k entries) /
  `modified` / `needs-config` (user.cfg lacks `g_language = english`), and
  installs/updates/uninstalls. It writes only
  `<channel>/data/Localization/english/global.ini` and the `g_language` line of
  `<channel>/user.cfg`; what it replaced is backed up under
  `stores/gooncitizen/goonstrings/` and restored on uninstall. Routes:
  `GET …/strings`, `POST …/strings/install|uninstall { dir | channel }`
  (desktop only; 400 on `SC_MODE=server` / Android). Settings → Game & overlay
  → GoonStrings; LiveRelay logs a warning at start when an install is outdated.
  Subcommands: `status` (default), `install` (alias `update`), `uninstall`,
  `build --out <file>`; flags `--channel`, `--dir`, `--source <base.ini>`,
  `--no-configure`, `--rules`, `--json`.
- **Node operator setup (proposed D-024):** first launch, after the identity
  exists, `components/NodeSetup.js` walks the player through configuring the
  node: Welcome → System → Node (preset: player / org / relay / private) →
  Game → Network → Sharing → Integrations → Review. It inherits Hub's
  first-time setup (which Sensemaker also inherits): the
  `GET /services/setup/checks` route and `{ id, label, required, ok, detail }`
  rows, Hub's own Fabric-environment and Tor checks loaded from the installed
  `@fabric/hub` (`functions/hubSetup.js`), and apply-once semantics (409 unless
  `force`). Answers are settings (`functions/nodeSetup.js`, canonicalized by
  `settingsStore.putSetting`); the marker is Store setting `nodeSetup`. Apply
  goes live through `LiveRelay#_applySettingLive` (shared with
  `PUT /settings/:name`). The Discord token goes to `discord.secrets.json`;
  telemetry consent stays in its own walkthrough. `npm run setup`
  (`scripts/setup.js`) asks the same questions in a terminal, through the
  running app when there is one, else straight into the Store; `--yes`,
  `--json`, `--dry-run`, `--force`, `--check`, `--desktop`. Settings → General
  → Run setup again. Local nodes only. See `docs/NODE-SETUP.md`.
- **Intel (location bookmarks, contact reports, intel notes):** no tab of its
  own; the **Map** tab's Intel view (`#map?view=intel&id=`, old `#intel` links
  still open it) manages everything, and current threats are listed beside the
  map and ringed on it. `components/Intel.js` with a `scope` is the short list
  on location pages, contacts with a known Star Citizen handle, and group pages
  (where adding one also shares it with that group). Register Store collection
  `intel` (`functions/intel.js`). `bookmark` = a catalog place (`locationCatalog`)
  and/or coordinates pasted from the game's `/showlocation`
  (`Coordinates: x:… y:… z:…`; an optional `Zone:` names the parent place),
  with category and tags; Copy writes the same format back. `report` = a
  contact report (who: `@Handle` / `[ORGSID]` subjects, ships, count, threat
  `none…critical`, seen at); it stays on the **threat board** for 2 h unless
  `ttlMinutes` / `expiresAt` says otherwise, then drops off (pinned reports
  are kept; `pruneExpired` drops others a week past expiry). `note` = free
  intel on a place, handle, org, or ship. Records are private to this node
  until the author shares one with a Federation group: `IntelShare` on that
  Group's contract (`GroupShare` kind, not frozen into genesis
  `messageTypes`, like `NoteShare`). Members ingest it only from the signer
  who authored it and only while they are in the group tree; the higher
  revision wins, an edit of a shared record re-publishes, and deleting it
  publishes a `retracted` share. Received records can be pinned, archived,
  or removed locally (pin / archive never bump the revision), not edited.
  Location pages show the place's bookmarks, current reports, notes, and top
  threat (`GET …/locations/:slug` `intel`); app search indexes intel
  (`#map?view=intel&id=`); received shares land in Notifications (`IntelShare`).
  Export / Import move an `IntelBundle` (imports become fresh private
  records of the importer). Hosted / shared-LAN viewers see only their own
  records and those shared with their groups. Routes:
  `GET|POST …/intel`, `GET …/intel/board|meta|export`,
  `POST …/intel/coordinates|import`, `GET|PUT|PATCH|DELETE …/intel/:id`,
  `POST …/intel/:id/share`, `GET …/intel/:id/nearby`.
- **Network and live feed:** neither has a menu item. The feed is the Home view `feed`
  (`Dashboard#renderLiveFeed`; it also sits under the cockpit notice when the game is
  not sending). Settings → Network holds Connection, Peers (`components/Peers.js`), and
  Messages (Advanced). `resolveHash` still returns `network` for `#network/peers` and
  the like: it opens Settings over the current page and is never `state.tab`. On
  Android, ⚙ → **Network and peers** opens it. Offline Mode keeps the feed, local only.
- **Knowledge base** (`data/knowledge/*.json`, `functions/knowledge.js`,
  `components/Knowledge.js`): one self-describing file per reference collection, with its
  stats, units, table columns, and records. The API (`GET …/knowledge`,
  `/knowledge/:collection`, `/knowledge/:collection/:slug`), the main search, and the page
  read whatever is there. To add one (mining tools, say): write its file in
  `scripts/refresh-knowledge.js` and add its key to `KNOWLEDGE_TABS` in `Dashboard.js`.
  Refresh after a game patch: `npm run refresh:knowledge && npm run refresh:ships`. The
  page must keep crediting and linking the Star Citizen Wiki API; no artwork or lore text.
- **Wallet has no menu item.** `#wallet` is the personal wallet only, opened from the
  balance in the identity flyout (`Dashboard#renderWalletBalance`; helpers in
  `functions/personalWallet.js`, asked for when the flyout opens, at most every 30
  seconds). Every group's vault is Groups → **Treasuries** (`components/Treasuries.js`,
  `#treasuries`); every escrow is Missions → **Escrows** (`#missions?view=escrows`).
- **Fleets:** a view of the **Groups** page (switch at its top; `components/Fleet.js`,
  `#fleet?id=`, old `#fleets?id=`), not a menu item. Dashboard keeps `fleet` as its own
  tab key, so links, search hits, and the Home card open it directly. Offline Mode hides
  Groups; there Fleets takes its place in the menu, because fleets are local play.
- **Calendar (events, answers, reminders):** dashboard **Calendar** tab
  (`components/Calendar.js`, `#calendar?id=&on=`). `services/CalendarManager.js`
  over register collections `calendarevents` / `calendarresponses`
  (`functions/calendarEvents.js`; dates and repeats in `calendarTime.js`, which
  keeps wall-clock time in the event's zone). An event is personal (never sent)
  or belongs to one Federation group; the group cannot change later. Answers are
  per person and occurrence; a full role puts the rest on standby in the order
  they took it, worked out the same way on every node. `GroupShare` kinds
  `CalendarEventShare`, `CalendarResponseShare`, `CalendarSyncRequest`: a share
  counts only when its signer is the author / responder **and** a member of the
  group whose contract carried it; the higher revision wins. Nothing is queued:
  on connect a node re-sends its own current records and asks its groups for
  theirs, so catching up needs the author (or responder) online at the same
  time. Reminders (`EventReminder` inbox rows, desktop toast) come 15 minutes
  before and at the start, for personal events and those answered *going*; the
  app must be running. Discord scheduled events are read every 30 minutes while
  the bot is ready, shown read-only, never written.
  Routes: `GET|POST …/calendar`, `GET|PUT|DELETE …/calendar/:id`,
  `POST …/calendar/:id/response`.
- **Contacts (people, standings):** dashboard **Contacts** tab
  (`components/Contacts.js`, `#contacts?id=`). `functions/contacts.js` derives
  one row per person on every read from the viewer's Federation groups, known
  Fabric identities (peer list, presence, profiles, aliases), and people added
  by hand; linked signers and linked Discord users are one row
  (`LiveRelay#_personKeys`). Only the operator's decision is stored (register
  collection `contacts`: standing, name, added), one record per owner.
  **Standing** is EVE-style, −10…+10 with one decimal
  (`functions/contactStanding.js`; excellent / good / neutral / bad /
  terrible); `null` is "not set", which is not neutral. Standings are private:
  never published, never in `DeviceDataShare`. `components/ContactStanding.js`
  also sits on profiles and Chat hover cards. The desktop overlay map uses the
  operator's standing before any score on a peer's own presence (bad → wary,
  terrible → hostile). Notes are the identity notes below, shared from Contacts
  to a group or a person; a share is attributed to its signer, and only a
  note's author may revise it. Not the same as an Intel "contact report".
  Routes: `GET|POST …/contacts`, `GET|PUT|DELETE …/contacts/:id`.
- **Pop-out cards:** each cockpit card and the contact card open in a window of
  their own (`#card?name=ship`, `#card?name=contact&id=…`; names in
  `functions/popOutCards.js`, page `components/PopOutCard.js`). On desktop
  `services/PopOutCards.js` runs frameless windows dragged by their bar;
  **Pin** keeps one on top, holds it in place, and reopens it at the next start.
  Places are the register record `settings/popOutCards`, deliberately outside
  the settings allowlist (it names contacts). A display that is unplugged gets
  its cards back when it returns. Card windows use `preload-card.js` (pin and
  close only), never `preload.js`. A browser gets a plain popup, without Pin.
- **Game telemetry (SC Alpha 5.0+, proposed D-023):** `services/TelemetryManager.js`
  reads the game client's local gRPC service `sc.game.telemetry.v1`
  (`127.0.0.1:2942`, `authorization: Bearer <passphrase>`) through Node `http2`
  plus `functions/scTelemetry{Schema,Proto,Client,Config}.js` (no new deps).
  Opt-in walkthrough in Settings → Game & overlay → **Game telemetry**
  (`components/TelemetrySetup.js`; a one-time `TelemetryPrompt` on the
  dashboard): agree to the disclosure → turn on Game Telemetry in Options ›
  Comms, FOIP, VR & Head Tracking → paste the passphrase (or use a channel's
  `user.cfg` line, read-only) → load in. Store setting `telemetry` (not
  settable via `PUT /settings`); passphrase in `telemetry.secrets.json` (0600).
  Live summary + derived events (`source: 'telemetry'`) + optional
  journal `telemetry/journal-*.jsonl` (kept forever; only "Stop and delete" removes it).
  What peers share is kept forever in `telemetry-shared/` (`services/SharedTelemetry.js`). Derived events join the general event
  store (`state.telemetry`) and, when the player shares logs (`shareLogsGlobal`
  or per-peer `shareLogs`), the `SCEventBatch` uplink as the `telemetry`
  collection; peers ingest them under the field whitelist in
  `functions/telemetryShare.js` (D-023 amended; departs from SDK licence §5).
  The live summary, passphrase, and journal files stay local; not sent to
  Discord / `GameStateSnapshot` / group shares / linked signers, not folded
  into Game.log history; never calls `TriggerGameAction` (licence §4). Routes
  `GET|POST|DELETE /services/star-citizen/telemetry[/live|journal|shared|consent|dismiss|stop|passphrase|settings|reconnect]`
  (desktop only). Home shows the live summary (`components/Cockpit.js`,
  `functions/cockpitView.js`): display only, never shared. Schema tables adapt CIG's `.proto` under the Star Citizen
  Developer Terms (`docs/licenses/`), not MIT. See `docs/STAR-CITIZEN-TELEMETRY.md`.
- `npm run discord:events` — `scripts/discord-events.js` + `functions/discordScheduledEvents.js`.
  Uses `DISCORD_BOT_TOKEN` or Electron `stores/gooncitizen/discord.secrets.json`
  (auto-detects `~/Library/Application Support/@rsi/star-citizen/…`). Persists
  into Fabric Store `discordcatalog` as `guild-events:<guildId>` (default G00N
  SQUAD `1190527980120850493`). Subcommands: `fetch`, `list`, `get`,
  `categorize` (day theme vs timed vs special), `resolve <id>…`, `graphic`
  (1920×1080 SVG/HTML infographic; `--fetch` refreshes from Discord, `--png`
  screenshots via Chrome, `--assets` copies into `assets/`). If the
  desktop LevelDB is locked, pass `--register stores/gooncitizen/register`.
  Also writes agent probe JSON under `reports/probes/` (and into
  `$SC_AGENT_STATIC_ROOT/probes/` when set — live URL
  `https://relay.goon.vc/probes/` after nginx/Caddy is updated).
  Re-render the shareable week board:
`npm run discord:events -- graphic --fetch --png --assets` (or
`--from-json reports/discord-scheduled-events.json`). Alliance parallel:
`npm run discord:events -- graphic --brand permafleet --png --assets`
  (writes `permafleet-schedule.*` with org chips).
- `npm run discord:roles-guide` — `scripts/goon-squad-roles-guide.js` +
  `functions/goonSquadRolesGuide.js`. Prefers local GoonCitizen
  `GET /services/star-citizen/discord/guilds/<id>/roles?counts=1` (LiveRelay),
  then Discord REST, then cached `reports/probes/goon-squad-discord-roster.json`.
  Writes `reports/goon-squad-roles.html` (+ `assets/` with `--assets`) and probe
  `goon-squad-roles.json`. Ladder taxonomy matches `goon.vc/contracts/roles.dot`.
- `npm run probes:publish` — `functions/agentProbeExport.js` /
  `scripts/publish-agent-probes.js`. Copies local probe dumps to the relay
  static document root. Adversary probes (`scripts/adversary-local-probe.js`)
  use the same export path. Index: `reports/probes/index.json`.
- `npm test` layers: **unit** (`tests/unit`, `tests/fabric`) for leaf functions;
  **relay** (`tests/relay`) for LiveRelay + parser + register; **integration**
  (`tests/integration`) for HTTP / Discord / lookup flows; **UI** (`tests/ui`)
  for dashboard component trees without a browser (React stub). **Browser**
  (`npm run test:browser` → `tests/browser`) is opt-in Chromium, same
  `@fabric/http/types/sandbox` harness as Hub `tests/browser.interface.test.js`:
  it starts LiveRelay, clicks header tabs and in-page controls (Groups, Missions,
  Chat, Files 📌 pin, profile, search). Not part of default `npm test`.
- `npm start` → `scripts/node.js` → `services/LiveRelay.js`. Auto-detects the SC
  install across drives/channels and tails the freshest `Game.log` (read-only).
- Store root: **`stores/gooncitizen/`** — same shape as Hub `stores/hub`. Missions,
  groups, and operator settings live in the **`register/` Fabric Store** (LevelDB).
  GoonCitizen `types/Store.js` **composes** `@fabric/core` Store and persists
  collections at `/collections/<name>` (`store.fabric`). A put is written with
  others made close together (`flush()` / `stop()` write now), straight to Level:
  core `Store.set` keeps every past value in memory. Over 1.5 MiB a collection
  adds `/collectionparts/<name>/<n>`. **A new collection must be listed in
  `COLLECTIONS`**, or it is empty after a restart. Display-only dashboard polls
  use `functions/visibleInterval.js`. Cumulative gameplay
  history is **`history.json`** + **`log-cursors.json`** beside
  it (D-014). Type code: `types/Store.js`, `functions/cumulativeHistory.js`,
  `functions/logCorpus.js` (discover all own logs; `GET …/corpus`). Auto-detect
  covers Windows install drives and Linux/macOS Wine/Proton `drive_c` prefixes
  (`functions/locate.js`).   Feed **Import logs** browses folders and/or hand-picks individual `*.log`
  files (`GET …/fs`, `POST …/corpus/import`) persisted as settings
  `corpusDirs` + `corpusFiles` (`functions/fsBrowser.js`); desktop uses
  native folder/file pickers. Cumulative history also folds QT hops, incap,
  and CrimeStat. Analyze builds a Fabric Merkle **Activity Tree**
  (`GET …/activity-tree`) and can publish `GroupActivityTree` into a Group
  Contract Statechain (`POST …/activity-tree/publish`).
- **Home fits the window** (`body.home-fill`): the cockpit fills `.home-stage`;
  activity views and the feature list open over it as `.home-sheet`, filters as
  `.home-popover`. Add Home features as a view or control there, never as another
  stacked panel; `tests/browser/home-cockpit.test.js` fails on a page scrollbar.
- Dashboard home lists features along the top. **Feed** is a chat-style stream
  (`GET …/monitor` → `feed` / `GET …/feed`) merging parsed Game.log events,
  peer `SCEventBatch` collections, global/group/Discord chat, mission broadcasts,
  identity notes, local-tag membership, and other register inbox events
  (mission shares/updates, note shares/updates);
  type/from chips default to All with optional keyword filter. Chat uses Hub message types
  (`ChatMessage` records): **`global`** is the **public mesh shoutbox** —
  cleartext Fabric `P2P_CHAT_MESSAGE` with a raw UTF-8 text body (no JSON /
  handle on the wire; relays can read — by design). Each **`group:<id>`**
  channel is `GroupChat` under that Group's Federation `CONTRACT_MESSAGE`
  (`contracts/gooncitizenGroup.js`); opt-in **`groupChatSeal`** (recommended)
  is sealed **wave 1** confidential messaging for future contract work. Model:
  `@fabric/core/docs/MESH_CHAT.md`. Nicknames broadcast separately as
  **`P2P_PEER_ALIAS`** (UTF-8). Local posts publish over the Fabric Peer;
  remotes arrive via Peer ingest (`services/ChatManager.js` +
  `services/FabricNetwork.js`). The dedicated Chat tab remains; **global
  shoutbox is also always available** via a floating dock on other tabs
  (`components/GlobalChatDock.js`). The header tabs row (under the identity chip)
  has **Search local data…** (`components/AppSearch.js`, `GET …/search`) over
  local packs (`chat.catalog` / `chat.messages` / `profile.playtimes` / `profile.files`) plus
  notes, groups, missions, fleets, peers, chat, inbox, and library. Ctrl/Cmd+K
  focuses it. Hits are `<a href>` so open-in-new-tab works. Every hit opens a dedicated collection page (`/profiles/:id`,
  `/groups/:id`, `/missions/:id`, `/files/:id`, or `/collections/:kind/:id`). Discord people
  get `/profiles/discord:<id>` (same chrome as Fabric, with an identity rollup
  of linked keys). Hash jumps (Chat channel, people query) remain as actions
  on that page. The members rail has **Search people…**
  (`functions/chatPeopleSearch.js`) across the current channel plus the
  Discord world-view catalog and Federation groups (extras under **Also in
  world view**). Hover cards list **common Discord servers** and **common
  Fabric groups**, and **identity notes** can be shared to a Federation group
  or a peer (`Share with this person` on Fabric identities — `NoteShare` /
  `NoteUpdate`, not frozen into genesis). Channel search stays on the left
  rail. Operators set an optional **local profile**
  (Identity; Store keys `nickname` + `profile` `{ bio, scHandle }`) — nickname
  is `P2P_PEER_ALIAS`, richer fields publish as GoonCitizen `PeerProfile`;
  Peers → **Inspect** shows `GET /peers/:id` (alias/profile/pubkey). On Android
  the identity chip and header ⚙ open **Keys / Linked signers / Security / Privacy** pages
  (`components/Account.js`) instead of the Identity and Settings overlay modals.
  Hub Bitcoin (personal wallet / associated funds) is desktop-only. **Profiles** (`GET …/profiles/:id`) accept a
  Fabric pubkey, `discord:<snowflake>`, or future `platform:id`
  (`functions/identityActor.js`); linked Discord ↔ Fabric identities and
  linked signers (mutual `identity` grants) roll up on one actor page. **When you fly** is on the
  operator’s own profile (identity chip → **My profile**): the local weekday×hour
  heatmap plus a **Publish when I fly** checkbox (`sharePlaytimes`, default off).
  Publishing gossips a compact grid (`profile.playtimes`) on Federation
  `GroupDataShare` — not this machine’s heatmap painted onto someone else’s handle. **Published files** pin to a profile with 📌 (`POST …/files/:id/pin`,
  dedicated page `/files/:id`): a compact `profile.files` listing (name / size / price /
  merkle root — not blob bytes) gossips on the same pack envelope so group members see it
  on `GET …/profiles/:id`. A local developer install is the **application publisher**:
  `npm run publish:builds -- --pin` posts installers/APKs into this node’s Files catalog
  and pins them so Federation members see builds on that profile. Profiles expose only
  **shared** social data — advertised connection strings (`pubkey@host:port` via
  `fabricAdvertiseHost`) and opted-in statistics (playtimes / pinned files), never this
  machine’s unshared heatmap or catalog. Canonical actor id is the Fabric pubkey when linked, otherwise
  `discord:<id>` (or another `platform:id`). Mission creators can **Broadcast** an open mission
  (`POST …/missions/:id/broadcast` with `{ scope, groupId }` — network-wide
  GoonCitizen `MissionBroadcast`, or group-scoped `GroupShare` on the Group
  Federation contract); receivers get a pending offer with desktop + in-app
  **Accept** (apply) / **Ignore**, gated by `notifyMissionBroadcasts` (group
  scope is membership-filtered on receive via `isInGroupTree`). Many orgs
  install the app; **Groups** are Hub-aligned **Federation contracts**
  (optional `parentId` subgroups) with `contractId`, `GroupChange`, and
  Hub-shaped `FederationContractInvite` — the sharing boundary across the
  mesh, not a single hard-coded org. The **Groups** page is Chat-like: selecting
  a group opens its thread. The ⚙ on the group header opens settings
  (primary color, nested channel, share, primary group, visibility). Pin a
  message with the 📌 on that row; Chat’s header control left of ⚙ opens a
  drawer of pinned messages in the current channel
  (`POST …/chat/messages/:id/pin`; group channels also overlay ids on
  `GroupChange` `update` `pinnedMessages` so members converge — members may
  patch that field only). Channel shortcuts (`pinnedChannels`:
  `discord:<id>` / `group:<id>` via `GroupChange` `update`) still surface
  first in the Chat rail and are edited on the group page. Pin groups in
  the local sidebar, share fleets into
  the group Statechain log (`FleetShare`), and **+ Channel** (creates a
  Federation group — optional `parentId` subgroup — then that `group:<id>`
  chat). The group **Log** tab lists synchronized journal events; each row has
  **Data** (journal payload) and **Fabric** (opens `/collections/fabric-message/:hash`
  when `fabricMessage.hash` is present). Journal `fabricMessage.hex` is a
  bit-identical AMP frame; collect / restore / replay those frames as a
  `FabricMessageCollection` (`Block.messages` in `@fabric/core`). Durable outbound AMP frames set header `parent` to the previous
  `Message.id` (D-020); ping/session/peering stay genesis zeros. Collection
  records expose `id` / `parent`; `merkleRoot` is a Bitcoin-style Tree over
  sorted frame ids. `GET …/fabric/messages?format=collection` exports the local peer
  ring the same way. Group
  **creators** set channel shortcuts; members pin messages and share fleets. The
  Groups tab also has **Local tags**:
  operator-only lists of Discord members and Fabric identities (`GET|POST
  …/local-groups`) plus private **identity notes** (`GET|POST …/notes`) that
  can be shared to a Federation group or a peer as GoonCitizen `NoteShare` /
  `NoteUpdate` (not frozen into genesis `messageTypes`). **Share** copies an opaque
  `fabric:` `GroupShare`/`GroupOffer` Message (D-019) for **public** groups
  (recipients Import…; a pending row lands in **Notifications** to Apply / Join).
  A clip is one signed AMP frame as core `encodeFabricUri` writes it
  (`fabric:` + base64url) and is read only through core `decodeFabricUri`
  (body hash and author signature checked); there is no encoding setting and
  no raw hex/base64 paste. HTTP takes and returns `protocolUrl` only
  (`messageHex` stays internal storage).
  **Private** Share copies a clipboard-only Federation join invite (not mesh-flooded);
  both Share and Invite clips stamp `expiresAt` (default **7 days**; override with
  `expiresInDays` / `ttlMs` / `expiresAt` on the POST). Expired clips return **410**
  on Import and on Accept. A targeted **Invite** from Members signs once and relays
  **those same AMP bytes** as the copied `fabric:` clip; ingest and Accept are
  gated to `inviteePubkey`. Join requests,
  shares, and invite responses are actionable on `#notifications`. Each group’s
  local Statechain journals applications / decisions / `GroupChange` and
  folds deterministic `GoonCitizenGroupState` (D-016). A header **notification bell** opens the
  dedicated Notifications history page (`#notifications`). Desktop
  notifications for chat are controlled in Settings (`notifyDesktop`,
  `notifyChatGlobal`, `notifyChatGroups`, `notifyWhenFocused`) and shown via
  Electron IPC or the browser Notification API. The Electron window menu bar
  is hidden (tray + in-app chrome only).
- **Wallet / missions:** each group's wallet is a core **named federation**
  (`@fabric/core/types/federation`, `services/GroupWallets.js`): the group's
  signers (`validators`, not readers) + threshold form the descriptor, its hash
  is the federation id, and every member derives the same Taproot vault
  (`GET …/groups/:id/wallet`; earlier vaults from before a signer change stay
  listed under `previous` and spendable). Any signer requests a withdrawal
  (`POST …/groups/:id/withdrawals { destinationAddress, amountSats, feeSats,
  federationId? }` — one vault coin, found by scan, or `txid` / `fundedTxHex`)
  and signs it; the others sign with `POST …/withdrawals/:id/signatures`; at
  the threshold any member's node finalizes and broadcasts (payouts RPC, else
  Hub `/services/bitcoin/broadcast`). The messages are core
  `FederationWithdrawalRequest` / `Signature` / `Broadcast` / `Sync` under the
  federation id — the same frames Hub and Passport members use. Mainnet
  refused unless `payouts.allowMainnet`. Mission rewards are escrowed to the
  authorities' P2WSH multisig, submit-completion (claim) → approve-completion
  (BIP340 Schnorr over the acceptance message) → escrow `payable` → payout
  PSBT. Ledger mode by default; `settings.payouts.rpc` connects bitcoind
  (regtest/signet; mainnet refused per D-008). Personal Hub Bitcoin
  (`settings.bitcoin.enable`) proxies `/services/star-citizen/bitcoin/*` to
  Hub HTTP — the app’s Hub-shaped API. Personal **Send** on the Wallet panel
  stays behind a button (receive / faucet / history stay visible); **Advanced
  constructor** opens `/wallet/construct` for multiple outputs, fee preview,
  change address, and watch UTXOs (Hub still spends one destination per POST).
  Operator admin token for Hub-wallet send is resolved server-side only
  (`FABRIC_HUB_ADMIN_TOKEN`, `bitcoin.adminToken`, `bitcoin.adminTokenFile`,
  `~/.fabric/hub-admin-token`, or playnet mesh discover); the UI never holds it.
- **Files (this node’s catalog):** gated by **`settings.documents.enable`**
  in `settings/local.js` (off by default in `settings/example.js`). The dashboard
  **Files** tab is **Advanced mode only**. Every node keeps its own catalog in the
  Fabric Store `documents` collection (blobs under `stores/gooncitizen/documents/`)
  — **not** hub.fabric.pub / Hub JSON-RPC. The Files page **New file** button
  opens create; **Query peers** sends Fabric `P2P_INVENTORY_REQUEST` to connected
  peers (`POST …/documents/inventory`) and lists published remote files with peer
  attribution and sats prices (`documentoffers`). **New file** accepts a disk
  picker (plus UTF-8 text). Local rows can **Sync to my linked signers**
  (`POST …/files/:id/cluster-sync`) so identity-cluster siblings receive
  `account.files` metadata and `P2P_FILE_SEND` bytes — not a public listing.
  File detail shows **Offers** for
  the same id/sha256, cheapest first (`GET …/documents/:id` `offers`,
  `GET …/documents/offers?documentId=`). Chat (and the global dock) **📎 attach**
  always writes that local catalog at `documents.defaultPriceSats` (default **716**)
  then posts a ChatMessage with a `fabric-doc:` wire line
  (`functions/chatAttachment.js`, `functions/localDocuments.js`). Discord / bridged
  channels get the caption only (the bot relays as itself); the Fabric record keeps
  the file. LiveRelay `/services/star-citizen/documents/*` lists / creates / publishes
  locally (`POST` may use loopback `filePath` for repo build artifacts).
  `npm run publish:builds` posts `assets/index.html`, `dist/` installers, and
  Android APKs into that catalog as Fabric `DocumentBlobIndex` packs (AMP-sized
  `P2P_FILE_SEND` blobs — ~24 KiB raw per blob under core's 32 KiB body cap;
  `functions/deviceDataSync.js` budgets also derive from `@fabric/core/constants`). `--pin` / `--pin-to-profile` also 📌 pins each row onto
  this node’s profile so Federation members see the publisher’s builds. List price is **size-based** (`documents.satsPerKiB`,
  default 1 sat/KiB, floored at `defaultPriceSats`) so storage and transfer
  scale with bytes; `--price` is a flat override. Every paid price — the
  document and each blob of a pack — is at least core `HTLC_MINIMUM_SATS`
  (716, the smallest HTLC that settles on Bitcoin mainnet;
  `functions/documentBlobPrice.js`), so packed installers cost ≥ 716 × blobs;
  0 publishes free. Chat POST may include `{ file: { contentBase64, name, mime }, purchasePriceSats }`.
  Slash-command pop-out (`/file`, `/price`, `/lookup`, `/help`) is extensible via
  `SLASH_COMMANDS`. `/lookup` starts a GoonCitizen LookupRequest→Claim→Response
  race: peers build a master local report (players, public groups/fleets, peer
  aliases, Discord guild/user catalog, local tag names) and race to post the chat reply.
- **Discord bot (`@fabric/discord`):** Settings / env configure app id, token,
  channel. On bot ready (and on `GET …/discord/guilds?refresh=1`) LiveRelay
  fetches guilds, channels, and a **bounded** member list from Discord (the API
  will not return a full roster for large guilds), persists ids via `syncGuilds`,
  and **accumulates** guild/channel/member snapshots **and channel messages** in
  the Fabric Store (`discordcatalog`) across refreshes, inbound Discord traffic,
  and group gossip — so a bot operator can still **browse collected data if
  Discord is down**. Operators share compact **packs** with Federation groups they
  belong to (`GroupDataShare` on the group contract — not frozen into genesis
  `messageTypes`; Settings → Discord → “Share group data…”; default on). Canonical
  packs are `chat.catalog` / `chat.messages` with a **`platform`** field (Discord
  first) plus opt-in `profile.playtimes` and `profile.files`. Aliases `discord.catalog` /
  `discord.messages` and legacy `DiscordCatalogShare` still ingest. Unknown packs
  are dropped so later chat platforms, bots, and apps join the same world view.
  Chat **storage keys stay** `discord:` / `discord:dm:` until another platform is
  wired. Peers **without Discord application credentials** merge shares from group
  members and still see guilds + stored messages on Chat ⚙
  (`GET …/world-view`, `GET …/discord/guilds`). Chat lists **one flattened
  channel rail** (`functions/chatChannelList.js`): Fabric, Discord, and **bridged**
  rows. A Federation group that pins a Discord channel is both a Fabric channel
  and a Discord channel — even when the local bot relays as itself. Storage keys
  stay `discord:` / `discord:dm:`. The rail and Bot settings show **you** vs
  **bot** permission chips (`functions/discordChannelAccess.js`): listen-only or
  a locked identity (you cannot chat) separately from missing View/Send
  (the bot cannot chat), plus a history warning when the bot cannot read.
  Catalog rows carry a compact `bot: { view, send, readHistory, attach }`
  snapshot from discord.js `permissionsFor`. Unlocked identities post through the local bot
  (`POST …/chat/messages` with `channel=discord:<id>` or the Fabric `group:<id>`
  key for a bridged row). Operators
  **link Discord ↔ Fabric** by generating a one-time code (`POST …/discord/link`)
  then posting `!link <code>` from their Discord account; `!unlink` clears it.
  Linked authors resolve to the Fabric pubkey in Chat (profile / DM). The
  dedicated Discord page (left rail **Bot settings** + top-right ⚙) enumerates
  guilds/channels/users, sets the announce channel, hosts the link-code UI, and
  a **Network** tab for co-membership exploration (who shares which servers the
  bot can see — Discord Friends are not available to bots; Fabric `!link`
  overlays show on people). Chat hover cards show the same overlap for the
  person under the cursor (common Discord servers + common Fabric groups)
  (`GET …/discord/guilds`, `GET …/world-view`, `GET …/discord/guilds/:id/channels`,
  `GET …/discord/guilds/:id/members`, `GET …/discord/channels/:id`,
  `GET|POST|DELETE …/discord/link`). Chat also supports **in-app Discord DMs**
  (`discord:dm:<userId>`): Message on a Discord member (including the local bot)
  opens a DM thread; DMing the local bot uses a loopback path so it works even
  when you run the bot. Inbound Discord DMs land on the same keys. Inbound Discord
  **commands** on the
  announce channel still publish GoonCitizen `CONTRACT_MESSAGE` bodies
  **DiscordRequest → DiscordClaim (first-wins) → DiscordResponse** so
  multiple operators of the same Discord application do not double-reply.
  Auditors seed the sequence from the Fabric message log (**View tree** on any
  Discord frame, or `GET …/fabric/messages/tree?requestId=`). Helpers:
  `functions/discordContract.js`, `functions/discordGuildCatalog.js`,
  `functions/discordCatalogAccumulate.js`, `functions/groupDataSync.js`,
  `functions/chatPlatform.js`,   `functions/profilePlaytimes.js`,
  `functions/profileFiles.js`,
  `functions/discordIdentityLink.js`, `functions/chatPeopleSearch.js`,
  `functions/identityNotes.js`, `functions/appSearch.js`,
  `functions/localDocuments.js`, `functions/chatChannelList.js`. Store collection `datasync` holds
  `profile.playtimes` / `profile.files` folds (`GET …/profiles/:pubkey` `playtimes` / `files`;
  pin with 📌 on `/files/:id`).
- **Peers (D-010 / D-017):** each node runs a Fabric Peer on **port 7777**
  (`fabric.port`); default seeds are `hub.fabric.pub:7777`, `hub.goon.vc:7777`
  (the same Hub under a second name), and `relay.goon.vc:7777` (removable; a
  saved empty list is respected). A saved roster gets each new default seed
  once (`seedsOffered` in the Store), so removing it later sticks. Peering is
  AMP/`Message` over TCP/NOISE — not HTTPS uplink. The hubs selectively relay
  relevant Fabric messages. Desktop listens for `P2P_PEERING_OFFER` /
  `P2P_PEER_GOSSIP`, fills open slots (`Peer._fillPeerSlots`), and may
  auto-roster discovered non-hub peers (`discovered: true`, logs off).
  `broadcastPeering` publishes `P2P_PEERING_OFFER`s naming **rendezvous
  nodes** (`rendezvous.hubs`): roster peers with `rendezvous: true`, on by
  default for relay.goon.vc, hub.goon.vc and hub.fabric.pub (Peers →
  "Use as a rendezvous" per peer; `FabricNetwork.DEFAULT_RENDEZVOUS`). A
  receiver of an offer with no direct address dials one of them (unless it
  already shares one) and reaches the announcer through its relay. Optional
  `fabricAdvertiseHost` adds a direct dial address to the offer. Peers UI also
  **observes** Hub HTTP `GET /services/peering` on each hub (TCP + WebRTC
  registration counts — browser mesh is not dialed from desktop). Parsed log
  events (`SCEventBatch` / `GameStateSnapshot`) are **opt-in**: default
  `shareLogsGlobal` off, or per-peer `shareLogs` on the Peers tab. Chat and
  mission broadcasts always publish when the peer is up.
- **Passport sign-in (D-021, supersedes D-011):** LiveRelay mounts Passport v2
  (`functions/liveRelayPassport.js` on `@fabric/http` `passportRelyingParty` +
  `passportHttp`; spec `@fabric/core` `docs/PASSPORT.md`) so `relay.goon.vc`
  (or any `SC_MODE=server` deploy) signs players in without a Hub in front:
  `POST /sessions/challenges` (pinned origins: `https://<FABRIC_PUBLIC_HOST>`,
  `settings.passport.origins`, and loopback on the relay's port except on a
  `SC_MODE=server` relay that has a public origin) → Passport over
  a `MessagePort` → `POST /sessions { assertion }` → HttpOnly `fabric.session`
  cookie, bound to the `fabric.passport` cookie set with the challenge;
  `GET|DELETE /sessions/current`. Sessions last 8 h, in memory. The hosted
  dashboard signs in with `components/PassportSignIn.js`. Desktop and Android
  sign in to a relay themselves as native clients
  (`functions/fabricLoginClient.js`, IPC `identity.signInToRelay`:
  `X-Fabric-Native: 1`, binding secret in `X-Fabric-Binding`, Bearer token kept
  in memory; signer `gooncitizen`; `identity: 'main'`, the player's own key,
  as Passport defaults to on allowlisted Hubs; elsewhere it answers with a key
  per site). No `fabric://login`, no
  `/sessions/:id/signatures`, no `delegationToken`.
  **Client capability chrome:** `functions/goonCitizenClientEnvironment.js`
  probes `GET /services/peering` (or ships) — **not** `/settings` (unmounted on
  hosted). Static origins and unauthenticated hosted visitors hide Import /
  Settings / Wallet / session tabs behind a sign-in prompt; native clients
  attach their Bearer via `functions/dashboardAuthHeaders.js`.
- **Linked signers (D-022, supersedes D-013):** a delegation protocol built
  only from Fabric Messages (`@fabric/core` `docs/DELEGATION.md`;
  `services/GoonDelegation.js` on core `types/delegation`). Each participant —
  this app, Passport, a Hub, another GoonCitizen — keeps its own key and its
  own frames (register Store collection `delegations`); nothing is copied
  between them. **Pairing:** Passport on this computer pairs over the
  loopback delegate (`@fabric/http` `fabricDelegate`: `GET /services/delegation`,
  `POST /services/delegation/links` and `…/requests`; Passport `Origin` only,
  Chrome ids in `FABRIC_PASSPORT_EXTENSION_IDS` / `settings.delegation.extensionIds`;
  the native dialog `functions/fabricSignApprovalDialog.js`, Decline by
  default, confirms). Anyone else pairs through a rendezvous: **Linked
  signers** (`#signers`; `components/LinkedSigners.js`) shows an invitation
  (a `DELEGATION_LINK_OFFER` `fabric:` frame, QR + copy) or takes one (paste,
  or the header QR scanner; IPC `delegation-invitation`), the offer names an
  allowlisted Hub (`https://relay.goon.vc` by default), and both screens show
  a six-digit code the player matches before either side grants anything.
  **Grants** are signed `DELEGATION_GRANT` frames with scopes: `identity` (act
  as this player: mutual identity grants make one actor), `passport` (answer
  Passport sign-ins; each still asks first), `message` (send signing
  requests). A `DELEGATION_REVOKE` ends one (Revoke / Unlink). **Requests:** a
  linked signer's `DELEGATION_REQUEST` (loopback, or a mailbox on the Hubs in
  `settings.delegation.mailboxes`, polled every 30 s) never signs on its own:
  it becomes a Notifications row (`DelegationRequest`, Sign / Decline) and a
  desktop toast, and Sign answers with a `DELEGATION_RESULT`. Routes:
  `GET|POST /services/star-citizen/delegation[/invitations[/accept] |
  /pairing/confirm|cancel | /requests/:hash/sign|decline |
  /grants/:hash/revoke | /signers/:pubkey/unlink]` (session; locked → 503).
  This relay also hosts the keyless rendezvous (`/delegations`) and mailbox
  (`/services/delegation/mailbox`) for others (`functions/delegationRendezvous.js`);
  on `SC_MODE=server` it hosts only, linking no signers of its own. Since
  loopback writes act as the unlocked identity, `_handle` refuses
  `/services/star-citizen/*` writes from another web origin without a Bearer
  (403 `FOREIGN_ORIGIN`, `isForeignBrowserWrite`). `fabric:` group shares
  are read with core `decodeFabricUri`, so a tampered signed share is
  refused. **Who is who:** `functions/identityCluster.js` unions keys over
  mutual unrevoked `identity` grants (`ingest(uri)`); every grant and revoke
  is gossiped as GoonCitizen `DelegationShare` so the mesh folds the same
  actor. **Account sync:** once two keys are one player, each node gossips a
  compact `DeviceDataShare` (profile, groups, notes, local tags, bounded
  chat, `account.stats` counts, plus `account.peers` LAN RFC1918 /
  `advertiseHost` dial hints and Hub WebRTC origins — no seeds/tokens) as a
  Fabric `CONTRACT_MESSAGE`, stored and replayed as a
  `FabricMessageCollection` (`functions/clusterSync.js`). The header **data
  sync** chip (Sync now re-publishes; **Manage linked signers** opens
  `#signers`) and the Linked signers page show per-app counts (notes, groups,
  tags, chat, files, Game.log files, missions, sessions). Opt-in Files **Sync
  to my linked signers** adds `account.files` metadata (id / sha256 / name /
  mime / size — no bytes); blobs follow as `P2P_FILE_SEND` once the sibling
  TCP session is up. LiveRelay registers those LAN hints on Hub
  `RegisterWebRTCPeer` (coordinator, not ICE) and TCP-dials allowlisted
  siblings from `ListWebRTCPeers`. A sibling applies a share only when its
  signer is in the same identity cluster. `GET|POST …/identity/cluster/sync`
  exports or ingests the collection (session); `{ mesh: true }` re-registers
  on Hub. See `DECISIONS.md` D-022 and `ANDROID.md`.
- **Android:** Capacitor shell (`vc.goon.android`) around a **local LiveRelay +
  Fabric Peer** (`SC_MODE=android`). Capacitor-NodeJS loads `nodejs/index.js`,
  which always calls `main()` so loopback HTTP, the JSON register store, and Peer
  actually start. Native LevelDB is skipped (Capacitor Node 18 cannot load
  `classic-level`); chat/groups/missions persist as JSON and the Peer uses a JS
  Level shim. The APK loads the bundled dashboard and trusts
  `http://127.0.0.1:3041` first; remote application traffic is Fabric
  (D-010), not HTTPS to `relay.goon.vc`. Own seed; first-run is a full-screen
  create / restore (BIP39 or xprv) / backup-import flow (optional master-seed
  wizard for one seed → Bitcoin xprv + per-device xprvs), then dedicated
  **Keys / Linked signers / Security / Privacy** pages (`#keys`, `#signers`, `#security`,
  `#privacy`) instead
  of the Identity and Settings overlay modals. The identity chip and header ⚙
  open those pages. A header **QR scanner** (Play code scanner on device, camera
  overlay on desktop) opens a signer invitation (`fabric:` `DELEGATION_LINK_OFFER`) shown by
  the other app. The password-sealed identity blob is wrapped in Android
  Keystore AES-256-GCM (`FabricKeyStore`, app-private `files/identity.wrapped`);
  Preferences / `localStorage` are migration-only; Auto Backup is off. D-021/D-022
  HTTPS is pairing rendezvous and mailbox only. See `ANDROID.md`.

### Environment variables (config; secrets via env only)
| Var | Purpose |
|-----|---------|
| `SC_LOGFILE` | Force an exact `Game.log` path (highest priority). |
| `SC_CHANNEL` | Force a channel, e.g. `HOTFIX` (when auto-detect ties). |
| `SC_SEED` | Pre-fill the monitor from a different log on start. |
| `DISCORD_WEBHOOK_URL` | Optional webhook mirror (fallback if no bot). |
| `DISCORD_BOT_TOKEN` | Local `@fabric/discord` bot token. |
| `DISCORD_APP_ID` / `DISCORD_APP_SECRET` | Discord application id / OAuth client secret. |
| `DISCORD_CHANNEL_ID` | Default announce channel snowflake for bot embeds. When set, inbound Fabric DiscordRequest coordination is limited to that channel. |
| `SC_OFFICERS` | Comma-separated officer allowlist for the mission register. |
| `SC_REGISTER_DIR` | Fabric Store (LevelDB) for ALL internal storage — missions, groups, operator settings. Default: `stores/gooncitizen/register` (CLI) / `<userData>/stores/gooncitizen/register` (desktop). |
| `SC_SETTINGS_DIR` | Named Fabric store root. Default: `stores/gooncitizen`. |
| `SC_MODE` | `server` = public/hosted API (signed writes, no Game.log). Fabric Peer is **on** unless `SC_FABRIC=0` (seeds such as `relay.goon.vc`). HTTP via `scripts/node.js` defaults to loopback behind Caddy. `android` = mobile node (loopback HTTP, Fabric Peer, no Game.log). Unset = desktop/local relay. |
| `SC_FABRIC` | `0` disables the Fabric Peer. Unset/`1` = listen (required for a public seed). |
| `FABRIC_XPRV` | Preferred operator extended private key (suite-wide). Process env wins over `~/.fabric/wallet.json`. |
| `FABRIC_SEED` | Raw BIP32 seed **hex** (16–64 bytes; BIP39 PBKDF2 output is 64). Legacy: mnemonic or `xprv…` string. |
| `FABRIC_MNEMONIC` | BIP39 word phrase. |
| `FABRIC_PASSWORD` | Unlocks a sealed `~/.fabric/wallet.json`. |
| `FABRIC_HUB_ADMIN_TOKEN` | Hub operator token for `--accept` / wallet spend. Else `FABRIC_HUB_ADMIN_TOKEN_FILE` or `~/.fabric/hub-admin-token`. |
| `FABRIC_PORT` | Fabric Peer listen port (default 7777). Wins over `settings/local.js` `fabric.port`. On the shared production host, 7777 is Hub + this relay; other apps use 7778+. |
| `FABRIC_INTERFACE` / `FABRIC_PEER_INTERFACE` | Fabric Peer bind address (default `0.0.0.0`). Dedicated `relay.goon.vc` NIC: `65.21.231.149`. |
| `FABRIC_PUBLIC_HOST` / `FABRIC_ADVERTISE_HOST` | Hostname for peering offers / self-dial filter (`relay.goon.vc` on that host). Legacy alias: `SC_FABRIC_PUBLIC_HOST` (mapped at boot). |
| `FABRIC_HUB_INTERFACE` / `INTERFACE` / `FABRIC_HTTP_INTERFACE` | HTTP dashboard bind. Desktop default loopback unless shared mode. `SC_MODE=server` via `scripts/node.js` also defaults loopback (`127.0.0.1`) for Caddy; set this to the public NIC only for bare HTTP. Legacy aliases: `SC_HTTP_HOST` / `SC_HTTP_INTERFACE` (mapped at boot via `functions/goonCitizenEnvAliases.js`). |

Settings ⚙ **Offline Mode** (`offlineMode`, default off) stops Fabric, Discord, voice, LAN, Hub wallet and document calls, and linked-signer pairing and mailboxes, and hides Chat, Groups, Network, Wallet, Files, and share chrome. Saved share preferences stay in the Store and apply again when the switch is off.

Snapshot settings (Settings ⚙ → Snapshots; stored in the Fabric Store, applied
live): `snapshotsEnabled` (opt-in, default off), `snapshotIntervalSeconds`
(default 10, min 2), `snapshotAutoPurge` (default on), `snapshotMaxMB` (default
256). Reduced-size JPEGs live under `stores/gooncitizen/snapshots/`; metadata in
the Store `snapshots` collection; browse them on the dashboard **Library** tab.
Capture requires the desktop app (screenshot-desktop + nativeImage downscale).

Settings can also come from `settings/local.js` (copy `settings/example.js`).
**Never commit secrets** — `settings/local.js`, `settings/auth.txt`, and `.env`
are gitignored. See §7.

---

## 4. Project structure

### Active code (this is what runs)
| Path | Role |
|------|------|
| `scripts/node.js` | CLI/server entry → constructs `LiveRelay`. |
| `main.js` | Electron desktop entry (`package.json` `main`). |
| `services/LiveRelay.js` | The service: log tail, REST + dashboard, register, Chat, Groups, Discord, Peers, Fabric uplink. |
| `functions/parser.js` | Rule-based SC 4.x `Game.log` parser (`verified` flags — see §6). |
| `functions/locate.js` | `resolveLogFile()` — install/channel auto-detect (Windows + Wine/Proton prefixes). |
| `types/Store.js` | Fabric Store composition; register collections under `stores/gooncitizen/`. |
| `services/MissionManager.js` | Officer-validated mission register + hash-chained audit. |
| `services/GroupManager.js` | Federation groups, invites, `GroupChange`, pinned channels, statechain. |
| `services/ChatManager.js` | Global / group / Discord / DM chat records. |
| `services/FabricNetwork.js` | Fabric Peer ingest/publish (chat, aliases, shares, presence). |
| `components/` | Dashboard React UI (Chat, Groups, Missions, Peers, CollectionRecord, …). Android Keys / Linked signers / Security / Privacy: `components/Account.js`, `components/LinkedSigners.js`. |
| `functions/identityActor.js` | Fabric / Discord / platform actor ids + identity rollup. |
| `functions/popOutCards.js` | Which cards pop out, and window placement across displays. |
| `services/CalendarManager.js` | Calendar: personal / group events, answers, sync, reminders, Discord events (`functions/calendarEvents.js`, `calendarTime.js`). |
| `functions/contacts.js` | Contacts: group members + peers + added people, private standings (`contactStanding.js`). |
| `functions/intel.js` | Intel records: location bookmarks (`/showlocation` coordinates), contact reports + threat board, intel notes, `IntelShare`. |
| `functions/collectionRecords.js` | `/collections/:kind/:id` loader + first-class path aliases. |
| `functions/transactionConstruct.js` | Wallet send draft / `/wallet/construct` preview (Hub one-output sends). |
| `contracts/` | GoonCitizen group / application message contracts. |
| `settings/example.js` | Config template → copy to `settings/local.js` (gitignored). |
| `tests/{unit,fabric,relay,integration,ui}/` | Current test layout (`npm test`). |

### Legacy / reference only (do not treat as the running service)
- `services/StarCitizen.js`, `types/StarCitizenAPI.js`, `components/Interface.js` —
  original Fabric Hub path; kept for history / mocha smoke only.
- The old Fabric-free **`app/`** skeleton (`app/server.js`, `app/ui.html`, …) is
  **gone** — do not recreate it or cite it as the live API.

### API surfaces (IPC vs HTTP vs Fabric)
Which wire to use is **[`docs/API-SURFACES.md`](docs/API-SURFACES.md)** — not
`API.md` (stale JSDoc). Short rules:

- **IPC** (`preload.js` / Android `electronAPI` polyfill) — seed, unlock, sign,
  native dialogs, `fabric:` prompts. `electronAPI.fabric` is in-process Peer
  helpers (cluster snapshot, delivery receipt) — not a second
  register API. Not chat/groups/missions.
- **HTTP** (`LiveRelay._handle`) — dashboard + register. Base
  `/services/star-citizen`. Hub-shaped `/sessions`, `/delegations`,
  `/services/delegation/mailbox`, `/services/peering` on the same process so Passport can treat
  `relay.goon.vc` like a Hub. Loopback uses the unlocked identity; hosted /
  non-loopback shared bind needs Bearer (`functions/httpRemoteAuth.js`).
  Desktop SPA prefers Fabric helpers when the Peer already owns the job
  (`docs/API-SURFACES.md` Fabric-first).
- **Fabric Peer** (`FabricNetwork`, `:7777` AMP/NOISE) — gossip after this node
  accepted a local command (D-010). UI does not speak AMP except via
  `electronAPI.fabric`.
- **Not this process:** Hub JSON-RPC / WebRTC. Bitcoin wallet HTTP is a **proxy**
  to Hub. Discord I/O is the bot gateway; Fabric only coordinates multi-operator
  replies (`DiscordRequest` / Claim / Response).

---

## 5. Current state — what works vs. what's next

**Built (see §3 for the live product surface; keep `npm test` green):**
- Read-only live log monitoring with **auto-detect** of install/channel, plus
  **offline replay**. Survives the game rotating/recreating `Game.log`
  (session tracking).
- Rule-based parser: logins, sessions/build/hardware, level/mode loads, missions,
  objectives, notifications (HUD vs. mission split), mission-type classification,
  player-down (incapacitation) detection, and a combat-progress proxy.
- **Current-build (4.8.0) death + mission lifecycle:** `player:death` (corpse
  `body_01_noMagicPocket` marker), `mission:start` and `mission:end`
  (CompletionType: Complete/Abandon/Fail/Deactivate). Kills are still parsed but
  dormant on the current game (only ≤4.3.0 logged them — §1).
- **Activity-analytics dashboard** (Home): KPI strip, outcome donut, mission-type
  bars, pilot leaderboard, **month/year add-remove slicer**; the **When you fly**
  heatmap lives on the operator’s own profile (identity chip → My profile) with a
  publish checkbox. Served by `GET …/analytics` from **cumulative**
  history (plus in-flight active missions). Header counts are all-time by default;
  `counts.session` on `/monitor` is this-process only.
- **Cumulative log history (D-014):** `functions/cumulativeHistory.js` + startup
  `_syncCumulativeHistory()` — byte cursors in `log-cursors.json`, compact records
  in `history.json` under the store root. Live tail and peer `SCEventBatch`
  deaths/mission ends fold into the same store. Optional CLI: `npm run backfill`.
- **Hub sidechain / Beacon seal (D-015 / D-016 / D-018):** clients publish
  `GameStateSnapshot`; `relay.goon.vc` aggregates into `/services/rsi` **and**
  `/namespaces/<gooncitizenContractId>` on Hub `sidechain/STATE` so each Beacon
  epoch seals a public `stateDigest` + `sidechain/SNAPSHOTS` (Fabric sidechain document;
  Hub ADR-001). Gossip event firehose uses `@fabric/core` **Chain** of **Blocks**
  (`consensus: 'gossip'`) via `functions/eventChain.js` for append/merge/split/replay;
  Beacon epochs use `consensus: 'federation'` (Elements-style signed blocks) on the
  same Chain type. Groups persist Statechain STATE+JOURNAL in the Fabric Store
  collection `groupsidechains` via `functions/groupStatechain.js` (no direct `fs`).
  Helpers: `functions/gooncitizenGameState.js`. Public HTML at `goon.vc` is a
  site zipper (not a Hub); sidechain seal stays on Hub / this relay.
- Kill / vehicle-destruction parsing — **format-verified on real ≤4.3.0 logs**,
  wired to the dashboard 💀 panel + Discord, but dormant on the current game (§1).
- Live dashboard + REST API + optional Discord webhook embeds + **Discord bot bridge**.
- **Mission register (M5):** full lifecycle (open → apply → accept → claim →
  officer validate → completed | reject/cancel), officer allowlist, and a
  hash-chained tamper-evident audit log, exposed over REST. The register also
  **collects Game.log missions** (`source: 'gamelog'`) from live tail +
  cumulative history — evidence rows (reward 0); officer posts remain the
  payout path.
- **Groups / Chat / Peers / desktop** — Federation groups, pinned channels, Fabric
  Peer chat, site login, Electron installers (`npm run build:desktop`).

**Next (owner-prioritised — do not invent a ship list):**
- Owner names the **release cut** (desktop installer vs `relay.goon.vc` vs both).
- Historical milestone labels in `PROGRESS.md` (M4 VPS, M5.3 Discord role hooks,
  M6 signed audit) remain backlog unless the owner re-activates them — Discord bot
  bridging and packaging already exist in some form on this branch.
- Keep docs honest: `CONTINUE.md` / parts of `PROGRESS.md` still describe the
  retired M1 `app/` path; prefer **this file §3–§4** over those until refreshed.
- **Inherit contract / Federation navigation from Hub** (follow-up, needs owner
  go-ahead and a Hub pin bump). Hub is now upstream for it (Hub `AGENTS.md`,
  "Contract and federation navigation"): framework-free `@fabric/hub/functions/`
  `federationView`, `fabricMessageView`, `contractJournalView`,
  `collectionRecords`, `hubContractsClient` (plus `federationVault`,
  `federationRegistry`, `federationContractInvite`). The plan: replace this
  tree's own copies (`functions/collectionRecords.js`, group wallet / withdrawal
  rows, the group Log journal rows) with those, extending `collectionRecords.KINDS` with group, mission,
  person, location; keep GoonCitizen's React components and Statechain data.
  `federationView.vaultRows` / `signerList` already read a group wallet as
  `GET …/groups/:id/wallet` serves it (`address`, `keys`, `previous`).

---

## 6. Conventions

- **Style:** CommonJS (`require`/`module.exports`), `'use strict'`, 2-space indent,
  semicolons, single quotes. Match the surrounding file.
- **Dependencies:** Fabric mesh + desktop paths intentionally depend on
  `@fabric/core` / `@fabric/http` / `@fabric/hub` / `@fabric/discord` (Git pins).
  Do **not** add new runtime deps without a strong reason. Prefer Node built-ins
  for leaf helpers. New suites use Node's built-in runner; mocha remains for a
  few legacy Hub construction tests.
- **The log is read-only, always.** Never write to or modify the SC install,
  with one exception: GoonStrings, on the player's explicit Install, writes
  `data/Localization/english/global.ini` and the `g_language` line of
  `user.cfg` in that channel folder (backed up, undone by Uninstall).
  Game.log and Data.p4k are only ever read.
- **Parser honesty — `verified` flag:** every parser rule is tagged `verified:true`
  (confirmed against a real `Game.log`) or `verified:false` (built from
  documented/community format, not yet confirmed). **Do not flip a rule to
  `verified:true` without a real matching log line.** "Verified on real data" must
  be qualified by **game version** (a rule can be verified on 4.3.0 yet not fire on
  4.8.0). Don't invent log formats — feed real `Game.log` lines.
- **Tests alongside code.** Add or extend suites under `tests/unit`,
  `tests/fabric`, `tests/relay`, `tests/integration`, and `tests/ui` (legacy mocha:
  `tests/mission-system.js`, `tests/rsi.stream.js`). Keep `npm test` green.
- **The mission register is the source of truth, not the log.** The log relay is
  *supporting evidence* only — a human officer validates completion (D-005).

---

## 7. Secrets handling

No live webhook/token is committed. Provide secrets via **environment variables**
(or a gitignored `settings/local.js` / `.env`). `.gitignore` already covers
`settings/local.js`, `settings/auth.txt`, `.env`, `node_modules/`, `stores/`,
`reports/`, and `*.log` (so a personal `Game.log` dropped in the folder is never
committed; `test/fixtures/*.log` is the one allow-listed exception). **Never paste a
Discord webhook into a tracked file.**

---

## 8. Documentation map (where the rest of the context lives)

| Doc | What it is |
|-----|------------|
| `AGENTS.md` (this file) / `CLAUDE.md` | Canonical AI-assistant context (CLAUDE.md imports this). |
| `DEVELOPERS.md` / `CONTRIBUTING.md` | Call for G00N SQUAD, PERMAFLEET, and other orgs (fork + Fabric mesh). |
| `docs/APPLICATION.md` | Why LiveRelay is the application basis (artifacts vs Hub / core / blank Peer). |
| `docs/INTELLIGENCE.md` | Downstream orgs: Groups as the org, `settings/local.js` whitelabel. |
| `docs/NODE-SETUP.md` | First-launch node operator setup and `npm run setup` (inherits Hub's setup). |
| `docs/STAR-CITIZEN-TELEMETRY.md` | SC 5.0 game telemetry: sources, walkthrough, data handling, wire, SDK licence. |
| `docs/PRODUCTION.md` | Public relay operators (`relay.goon.vc`): nvm 26.15.1, pm2, Caddy or Nginx, Peer bind. |
| `@fabric/core` `docs/TYPES_AND_SERVICES.md` | Suite `types/` + `services/` layering (core / http / Hub / Passport / this app). |
| `CONTINUE.md` | Quick-start — **partially stale** (still describes M1 `app/`); prefer §3. |
| `PROGRESS.md` | Milestone + retrospective trail (newest first). The live status log. |
| `DECISIONS.md` | ADRs — the *why* (D-001…D-024; note D-002 amended by D-009/D-010). |
| `SOLUTION-BRIEF.md` | Plain-English product brief for org leadership. |
| `DESIGN-missions-mvp.md` | Technical design for the mission register (M5). |
| `DESIGN-distributed.md` | Design-only: optional federated/decentralized future (D-004). |
| `DESIGN-event-convergence.md` | How to merge many players' event streams into one org-wide view (transport-agnostic; for M4 + future Fabric). |
| `REFERENCES.md` | Catalog of reusable SC open-source projects + log-format findings. |
| `BACKLOG.md` | Idea backlog (not an authorised ship list). |
| `SPIKE-LOG-tier0-boot.md` | The spike that proved Fabric was too heavy. |
| `MOBILE-SETUP.md` | Mobile/remote access notes (second computers — not the Android APK). |
| `ANDROID.md` | Local-first Android node (LiveRelay + Fabric Peer), identity clusters, sideload. |
| `START-HERE-claude-code.md` | Beginner walkthrough for running this in Claude Code. |
| `README.md` | Public-facing readme (call + current run commands; details in AGENTS §3). |
| `docs/API-SURFACES.md` | Runtime map: IPC vs HTTP vs Fabric vs Discord vs Hub RPC. |
| `API.md` | ⚠️ Stale legacy-Fabric JSDoc — use `docs/API-SURFACES.md` + LiveRelay. |
| `CHANGELOG.md` | Keep-a-changelog file; see `PROGRESS.md` for the real milestone trail. |
| `REVIEW.md` | Async AI collaboration log — historical reviews stay dated; owner authorises work. |

When picking up work, read **AGENTS.md §3–§4 → `docs/API-SURFACES.md` (if the
change is a wire) → PROGRESS.md (newest) → DECISIONS.md** first. Do not treat
`CONTINUE.md` as authoritative until refreshed. Human contributors (G00N SQUAD,
PERMAFLEET, other orgs) start at **`DEVELOPERS.md`**.

---

## 9. Working across Claude Code and OpenAI Codex (tool-agnostic)

This repo is set up so work can move freely between AI coding tools:
- **`AGENTS.md`** (this file) is the canonical context — Codex and other
  AGENTS-aware tools read it automatically.
- **`CLAUDE.md`** imports this file (`@AGENTS.md`), so Claude Code gets the exact
  same context with no duplication.
- **`PROJECT_CONTEXT.md`** is a thin pointer to this file for humans/tools that
  look for it.

**Rule for any tool:** put durable project context in **`AGENTS.md`** only. Do not
fork context into `CLAUDE.md`/`PROJECT_CONTEXT.md` — they intentionally just point
here, so the three can never disagree.

---

## 10. AI collaboration & the human-control model (READ FIRST if you are an AI agent)

This repo is worked by **multiple AI tools** (Claude Code, OpenAI Codex) under one
human product owner (**Neorion**). The rules below are binding for any AI agent.

**Control stays with the product owner. Always.**
- The owner decides **what gets developed**. AI agents are **advisors and
  reviewers** — they **propose**, they do not decide.
- **Do NOT merge to `main`.** Do not build features, refactor broadly, or change
  behaviour **without the owner's explicit go-ahead** in that thread.
- Surface work as **branches + pull requests + committed docs** for the owner to
  review and approve. Small, reversible, well-described changes.
- A review or suggestion is **advisory**, not authorisation to implement it.

**How Claude Code and Codex collaborate (async, via GitHub):**
- The shared channel is **`REVIEW.md`** (committed markdown) and **PR comments** —
  not a live connection. One agent writes findings; the other reads on next pull
  and responds in the same doc; the owner records decisions there.
- Keep the exchange factual and cite files/lines. Don't re-litigate settled
  decisions — check `DECISIONS.md` (D-001…D-022) and `PROGRESS.md` first.

**Ground truths — do not "rediscover" or contradict without new evidence:**
- **D-002** removed the heavyweight Fabric *transport* from the local relay so
  the Game.log path stays simple. **D-009 / D-010** bring Fabric *conventions*
  and a Schnorr-signed **Peer uplink** back (Hub seeds, Chat, Groups, shares).
  Do not claim “Fabric is gone” or reopen a deleted `app/` Fabric-free skeleton.
  Officer-validated register remains core (D-005).
- **Kill logging:** present only in SC **≤ 4.3.0**; CIG removed it after 4.3.0 —
  **not in the current game (4.8.0)**. Verified across 3 players' logs. The kill
  rules parse *historical* logs only. (See `PROGRESS.md` / the combat memory.)
- **Honesty rule:** label **validated** (officer/real-log) vs **inferred**
  (telemetry/proxy); never overclaim. Qualify "verified on real data" by game
  version. Secrets via env only (bot token, never a user token); never commit them.
- `npm test` runs mocha (legacy Fabric Hub construction) plus `node --test` over
  `tests/unit`, `tests/fabric`, `tests/relay`, `tests/integration`, and `tests/ui`.

**Working practice — sub-agents for big batches:** for heavy read/analysis work
(large `Game.log` corpora under `Gamelogs/`, broad multi-repo research), delegate
to a **sub-agent** (its own context window) that returns a **summary**, rather than
reading gigabytes into the main thread. Adopted as the default for big batches.

**Active docs:** prefer this file’s **Release posture** + §3–§4. `REVIEW.md` holds
dated collaboration notes; June-2026 `app/` review requests are **historical** —
not the current work order unless the owner re-opens them.

## Fabric ecosystem workflow (shared)
This repo is **6 of 6 — @rsi/star-citizen (depends on core, http, discord, hub)** in the Fabric dependency order. Before installing or testing, read [docs/agents/](docs/agents/README.md):
- **Install** with `npm run report:install` (fresh lock, latest Git pins; log in `reports/install.log`).
- **Strictly serial:** one install or test run at a time across all Fabric repos, top down (core → http → discord → hub → passport → star-citizen). Stop on upstream failure.
- **Consolidate** into common APIs; Core messaging stays free of HTTP, HTTP is an adapter ([API_CONSOLIDATION.md](docs/agents/API_CONSOLIDATION.md)).
