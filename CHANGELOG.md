# Changelog
All notable changes to this project will be documented in this file.

> **Note:** the authoritative, milestone-by-milestone trail (with retros and
> findings) lives in **`PROGRESS.md`**. This file is a high-level summary; the
> entries below the `[0.1.0-dev]` line describe the *original Fabric-based* code,
> most of which was removed in the fabric-free rebuild — treat them as historical.

## [Unreleased] — Fabric-free rebuild (`feature/fabric-free-m1`)
### Added
- **GoonStrings labels missions**, read from your own game files: titles show the
  reputation paid and whether blueprints are awarded (`[100 Rep] [BP]`), and
  descriptions list reputation per organization, cooldown, ships to expect, scenario
  points, and the possible blueprints. Hauling titles say where the run goes. It also
  adds radar signatures to ores, sorts the mining journal by rarity, shows missile
  size, and shortens names that scrolled. Update it from Settings → Game & overlay.

### Changed
- **Telemetry history is kept forever:** the journal no longer loses days older than
  30, telemetry can be stopped without deleting it, and events that can't be saved
  at once are retried. Telemetry that peers share with you is saved too.

### Fixed
- **GoonStrings could not be turned on** ("CRC mismatch unpacking … global.ini"): the
  game's archive uses CRC-32C checksums, and the app checked for the zip kind.
- **Group voice could not connect:** the public Hub stopped accepting the app's call
  setup, and the app ignored the refusal. Setup now goes over the group's own Fabric
  network, sealed to the player it is for. Players who join late see everyone,
  crashed players leave the list after 35 s, the speaking light stays on while the
  key is held, and calls come back after a reload or a lost connection. The voice bar
  says when a call is connecting or blocked. `FABRIC_VOICE_TURN_URLS`,
  `FABRIC_VOICE_TURN_USERNAME`, and `FABRIC_VOICE_TURN_CREDENTIAL` add a relay (TURN)
  server for networks that block direct calls. Every player in a call needs this version.
- **Missed messages:** group and direct messages sent while you were offline arrive
  when you reconnect, up to 30 days back, and Chat marks them "While you were away".
  Any group member who was online passes on the messages as their authors signed
  them; direct messages come from their author. Someone new to a group gets the
  messages since they joined. Both sides need this version.
- **Older messages:** scrolling up in Chat loads earlier messages (it stopped at the
  latest 200), and past 30 days fetches the ones you lack from whoever is online.
- **Group chat names:** a message could be sent in another player's name; its
  author must now be the one who signed it.
- **Dropped peers:** a peer added by address was not dialled again after its
  connection dropped, until the app restarted.
- The installed app shipped without its ship, location, and star map data.
- **Shared notes:** another player could overwrite one of your notes, or sign one in
  someone else's name; a note now counts as its signer's, and only its author can
  revise it. Editing your own note was refused while your identity was unlocked.
  Sharing says so when the note could not be sent.
- **High CPU and a laggy window:** every register change rewrote its whole
  collection at once and kept each past copy in memory, so a few thousand chat
  messages held a core busy and memory kept growing. Changes now share spaced
  writes, no past copies are kept, and chat is grouped by channel once per change.
  The 3D map draws only when something moves (it redrew at 60 fps), and
  display-only refreshes stop while the window is hidden.
- **Signing in to a relay from the app** uses the player's own Fabric identity
  again. After the last `@fabric/core` update a relay saw a separate key made for
  that site, so groups, missions, officer rights, and hosted chat did not
  recognise the player.
- **Payment channels (off by default):** inbound channels need
  `market.channels.payoutAddress`, where this node's balance is paid on close;
  without it they are refused. Channel payments release a document exchange's
  secret again, only when the payment covers the price.
- **Lost records:** a register collection over 2 MiB was no longer saved, and
  intel, linked signers, and group memberships were not loaded at start.
- **Two-player missions and payouts across nodes:** a group's Share invite (open,
  no invitee) now admits the player who accepts it on the inviter's node too;
  members open private group pages and see DMs without a session on desktop;
  mission applications and their accept / reject travel the mesh
  (`MissionApplication`, `MissionApplicationDecision`), so a pilot on another
  node can be accepted and claim; an empty fleet made on a group page reaches
  members.
- **Escrow payouts:** the claimant can give a payout address with the
  completion; **Pay out** signs the escrow PSBT with the unlocked authority
  identity (desktop main process) and broadcasts at threshold, or returns the
  partly signed PSBT for the other authorities. A payout spends only the
  mission's amount; any surplus on the shared escrow address returns to it.
  `payouts.rpc` (or `SC_PAYOUTS_RPC`) accepts a bitcoind URL or cookie file.

### Added
- **Ships**: stats for every ship and ground vehicle, opened with **Browse ships** on the
  Fleets page or from any ship in a fleet. Sort by speed, cargo, guns, shields, or price;
  a ship's page lists its size, crew, flight, quantum, firepower, defence, and cost, and
  every component it comes with. **Components** covers guns, shields, power plants,
  coolers, quantum drives, radars, missiles, and more, with where to buy them and which
  ships carry them. Both are in the main search bar ("polaris", "s3 military shield") and
  work in Offline Mode. Data for game version 5.0.0 from the Star Citizen Wiki API.
- The ship list for fleets and presence gained 30 ships. No earlier name was lost, and a
  name shared with a special edition ("polaris") now means the plain ship.

### Changed
- **Wallet joined the rest of the app** and left the menu. The identity menu shows your
  personal balance (and which test network it is on); it opens your wallet. **Groups**
  has a **Treasuries** view with every group's vault and withdrawals, and **Missions**
  an **Escrows** filter with the payout status, cancelled missions included. Escrow and
  payout notices open their mission. The identity menu is shorter: online state and
  status text share a row.
- **Network moved into Settings, and the live feed to Home:** Settings → Network holds
  the connection options, Peers, and (Advanced mode) Messages. **Live feed** is a Home
  view, and fills Home while the game is not sending live readings; the feature list
  is under **Features**. Old `#network…`, `#live`, and `#peers` links still work. In
  Offline Mode the feed shows only this computer's Game.log.
- **Fleets moved into Groups:** the Groups page switches between Groups and Fleets, and
  going back returns to the group you had open. Every fleet feature and old fleet link
  still works. Offline Mode hides Groups, so there Fleets stays in the menu. **Open** on a
  fleet on a group's own page works again.
- **Intel moved into the rest of the app** and no longer has its own tab. **Map** has
  an Intel view with everything, lists current threats, and rings them on the system
  map. Location pages, contacts, and group pages show and add the records that
  concern them. Old Intel links still work, and an intel notification opens the record.
- **Linked signers (D-022, supersedes D-013):** linking Passport, a Hub, or
  another GoonCitizen is now delegation — signed Fabric frames (link offer,
  grant, revoke, request, result) per `@fabric/core` `docs/DELEGATION.md`.
  Each app keeps its own key and message store. **Linked signers** (`#signers`;
  old `#devices` links redirect) shows or takes an invitation, both screens
  match a six-digit code, and the player picks what the other app may do. A
  linked signer's signing request lands in Notifications with Sign / Decline
  and never signs on its own. This relay hosts the keyless rendezvous
  (`/delegations`) and mailbox (`/services/delegation/mailbox`). Removed:
  `/device-links`, `fabric://link`, `IdentityCrossSign`, `/identity/cross-sign`,
  the local signer routes (`/services/fabric/identity|sign|link`), and the
  device-link modal. Existing links don't carry over; link again once.
- **Passport v2 sign-in (D-021, supersedes D-011):** relays sign players in with
  Passport challenges for pinned origins, redeemed once into an HttpOnly session
  cookie; desktop and Android sign in to a relay as native clients. The desktop
  local signer answers `PASSPORT_SIGN_REQUEST`s behind a native dialog after a
  six-digit pairing. Removed `fabric://login` (and its Android intent filter),
  `/sessions/:id/signatures`, and the delegation token. Each account now has an
  identity key (`m/44'/F'/n'/0/0`), a wallet (`m/84'` receive, `m/44'` watched),
  and a cosigner key (`m/87'`) under one sealed master key; identity files from
  before this change are restored from the seed.

### Added
- **Calendar:** plan events for yourself or a group, in month, week, and list views.
  Group events can have roles with slots; members answer going, maybe, or can't make
  it, and a full role keeps a standby line that moves up when someone leaves. Events
  can repeat, and one date can be cancelled alone. You are reminded 15 minutes before
  and at the start. Your Discord server's scheduled events show alongside.
- **Pop-out cards:** each cockpit card and the contact card open in a window of their
  own to drag to another display. **Pin** keeps one on top, holds it in place, and
  reopens it there at the next start.
- **Contacts:** a tab with your fellow group members, known peers, and anyone you
  add by key. Set a standing from −10 to +10 for each (EVE-style, one click or a
  slider), also from profiles and Chat hover cards. Standings stay on this
  computer, and colour the overlay map ahead of any score a peer sends. Notes on a
  contact can be shared with a group or a person.
- **Live cockpit on Home:** with game telemetry on, Home shows your ship, shields
  by side, flight, navigation, vitals, contract, and warnings, refreshed every
  second. It only reads, and the readings stay on your computer. Home now fits the
  window: Overview, Missions, Quantum, Pilots, Features, and Filters open over the
  cockpit from the toolbar, and each figure in the stat row opens its details.
- **Group voice:** Opt-in Federation-group voice with push-to-talk (**Shift+Tab**,
  rebindable from Chat ⚙ → Voice or Settings → Voice). Uncheck Push-to-talk for
  voice activity. Desktop captures the bind while another app is focused (hold
  via OS key-state poll). Overlay shows joined voice status with a lighter HUD
  so the game stays visible. Audio stays in the renderer and goes
  directly between players. Active-voice bar is bottom-left on
  `--chrome-inset`. Join uses the unlocked wallet session (and, on desktop, that
  wallet even when `FABRIC_XPRV` is the process publishing identity) so a group
  you created is not 403 `forbidden: members only`.
- **Shareable invitation expiry:** Group **Share** (`GroupOffer`) and private **Invite**
  (`FederationContractInvite`) clips stamp `expiresAt`, defaulting to **7 days**.
  Import and Accept return **410** when the clip is past that stamp. POST
  `/groups/:id/share` and `/groups/:id/invites` accept `expiresInDays`, `ttlMs`,
  or `expiresAt`. Legacy clips without the field still ingest.
- **Group invitations:** Mesh Invite / Share relays the **same signed Fabric
  Message** as the copied `fabric:` clip (no re-sign). Direct invites gate
  ingest and Accept to `inviteePubkey`; Accept adds the member and journals
  GroupChange so both nodes update roster + Statechain.
- **Linux `.desktop` association:** Root `desktopName` is `vc.goon.desktop` (same as `appId` / `WM_CLASS`) with `build.linux.syncDesktopName`.
- **GoonCitizen lettermark:** Desktop (`assets/icon.png` / `.ico` / `.icns`), tray glyphs, Android launcher, and dashboard favicons use serif lowercase **gc** on royal purple `#4C1D95`. Regenerate with `npm run make:icons` (`scripts/render-gooncitizen-icon.js`). Hub / goon.vc keep Fabric **f**.
- **Downstream intel desk:** `docs/INTELLIGENCE.md` — Groups as orgs;
  `settings/local.js` whitelabel (`defaultGroupMessageId`, Discord, peers).
- **Application basis:** `docs/APPLICATION.md` — why fork LiveRelay (contracts,
  Groups, login, packaging) rather than Hub or a blank Peer.
- **Files disk upload + cluster sync:** the Files create form accepts a disk
  picker (plus the UTF-8 textarea). Local catalog rows can **Sync to my devices**
  (`POST …/files/:id/cluster-sync`); `DeviceDataShare` `account.files` carries
  metadata and `P2P_FILE_SEND` copies bytes to identity-cluster siblings.
- **Fabric Message parents (D-020):** durable outbound AMP frames chain
  `parent` to the previous `Message.id`. Session/peering/ping stay genesis
  zeros. Log + journal rows store `frameId` / `parent`.
### Changed
- **Group wallets are core named federations** (`@fabric/core/types/federation`, `services/GroupWallets.js`). A group's signers and threshold form the federation descriptor, and every member derives the same Taproot vault and federation id — the ones Hub and Passport derive. Any signer requests a withdrawal (`POST /groups/:id/withdrawals { destinationAddress, amountSats, feeSats }`) and signs it; the others sign with `POST /groups/:id/withdrawals/:id/signatures`, and the node that reaches the threshold broadcasts. The messages are core `FederationWithdrawal*` / `FederationSync` frames under the federation id. Earlier vaults stay listed and spendable after a signer change. Mainnet is refused unless `payouts.allowMainnet`. Removed: the `Policy` spend-ladder address (`functions/groupSpendLadder.js`, `Group.spendLadder`), the legacy P2WSH group address and `PayoutManager#multisigAddress`, and the `…/witness` / `…/finalize` routes, which never built a transaction. Coins sent to an old ladder address are not spendable through GoonCitizen. Mission escrows stay P2WSH.
- **Electron 44.9.3** (from `^43.1.1`, now exact, same as Hub) and **electron-builder 26.18.0** (exact). Desktop builds need macOS 13 or later. Login items no longer pass `openAsHidden` (removed in 44). macOS login launches are detected through `app.getLoginItemSettings().wasOpenedAtLogin`, and `path` is only passed on Windows and Linux, which still get `--hidden`.
- **Bitcoin libraries:** `bitcoinjs-lib@7.0.4`, `bip32@5.0.1`, `ecpair@3.0.2`, matching `@fabric/core` and Hub. `hubBitcoinProxy` already wraps derived public keys in `Buffer.from`, so receive-address derivation is unchanged.
- **Node 26.12.1:** `.nvmrc` and `engines.node` move from `24.15.0` to `26.12.1`, matching `@fabric/core`, `@fabric/http`, and Hub (the Oct 21 security release; 26 becomes LTS on 2026-10-28). Public relays: `nvm install 26.12.1`, `nvm alias default 26.12.1`, and restart pm2 with
  `--interpreter "$(nvm which 26.12.1)"` (`docs/PRODUCTION.md`). The Android APK still
  embeds Capacitor-NodeJS's Node 18 runtime; only the build machine moves.
- **When you fly:** the Home heatmap tab moved to the operator’s own profile
  (identity chip → **My profile**), with a **Publish when I fly** checkbox
  (`sharePlaytimes`) to gossip the weekday×hour grid to Federation groups.
- **npm git deps:** pin `@fabric/core` / `@fabric/http` / `@fabric/hub` and set
  **`.npmrc` `allow-git=all`** so nested Hub→http→core git preparation works under
  npm 12+ (`allow-git=root` still refuses commit-SHA fetches).
- **Removed the Fabric/p2p framework** and rebuilt the core as a zero-dependency
  Node.js service (`app/server.js`). `npm start` now runs the Fabric-free service;
  the old Fabric entry is kept as `npm run start:fabric` (deprecated). (D-002)
### Added
- **Call for developers:** `DEVELOPERS.md` / `CONTRIBUTING.md` — G00N SQUAD,
  PERMAFLEET, and other orgs invited to contribute or fork onto the Fabric
  Network (GitHub issue templates under `.github/ISSUE_TEMPLATE/`).
- **Live monitoring** with auto-detection of install/channel + offline replay
  (`app/locate.js`, `app/server.js`, `scripts/replay.js`), session/restart tracking.
- **Real SC 4.x log parser** (`app/parser.js`): logins, sessions/build, missions,
  objectives, notifications, mission-type classification, player-down detection,
  combat-progress proxy, and version-verified kill/vehicle rules (dormant on 4.8.0).
- **Live dashboard** (`app/ui.html`) + expanded REST API.
- **Officer-validated mission register** (`services/MissionManager.js`,
  `app/store.js`): full lifecycle + officer allowlist + hash-chained audit log,
  exposed over REST. (D-005)
- Test suite on Node's built-in runner (`test/*.test.js`, 45 tests).
- Tool-agnostic AI-assistant context: `AGENTS.md` (canonical), `CLAUDE.md`
  (imports it), `PROJECT_CONTEXT.md` (pointer).

---

## [0.1.0-RC1] - 2025-12-05 — *historical (Fabric-based)*
### Added

## [0.1.0-dev] - 2024-12-05
### Added
#### Declarative API
- Declarative properties on service instances: `activities`, `players`, `vehicles`, `kills`, `logs`, `status`
- Type definitions for all API entities in `types/StarCitizenAPI.js`
- Comprehensive test suite for declarative API in `tests/declarative-api.js`

#### Discord Integration
- Discord webhook integration for game event announcements
- Configurable announcement types (activities, kills, player joins)
- Rich embed support with color coding and timestamps
- `postToDiscord()` method for custom Discord messages
- Automatic Discord wiring when enabled in settings
- Event handlers for Discord announcements: `_handleActivityForDiscord`, `_handleKillForDiscord`, `_handlePlayerJoinForDiscord`

#### HTTP Endpoints
- RESTful endpoints for all resource collections
- `GET /services/star-citizen` - Service status and statistics
- `GET /services/star-citizen/activities` - List activities
- `POST /services/star-citizen/activities` - Create activity
- `GET /services/star-citizen/players` - List players
- `POST /services/star-citizen/players` - Register player
- `GET /services/star-citizen/vehicles` - List vehicles
- `POST /services/star-citizen/vehicles` - Register vehicle
- `GET /services/star-citizen/kills` - List kills
- `POST /services/star-citizen/kills` - Register kill
- `GET /services/star-citizen/messages` - List messages
- `POST /services/star-citizen/messages` - Create message

#### State Management
- Extended state to include `activities`, `kills` collections
- Proper state initialization with all collection types
- State commit on all collection updates

#### Events
- New event types: `kill`, `player:join`, `ready`, `stopped`
- Enhanced `activity` event with proper structure
- Event-driven Discord integration

#### Documentation
- Comprehensive README with features and usage examples
- API.md with complete API documentation
- INTEGRATION.md guide for Discord, Fabric, and Sensemaker integration
- Example code in `examples/discord-integration.js`
- Example code in `examples/declarative-api.js`
- Settings example file in `settings/example.js`
- Environment variable example in `.env.example` (would be created)

#### Configuration
- Discord configuration in settings
- Environment variable support for Discord webhook
- Configurable announcement flags
- HTTP enable/disable flag

#### Developer Experience
- Test suite for declarative API
- JSDoc comments throughout codebase
- Type definitions for better IDE support
- .gitignore for clean repository

### Changed
- Updated package.json with new dependencies (cross-fetch, lodash.merge)
- Updated package.json keywords to include Discord and gaming
- Enhanced service description to mention Discord integration
- Improved log change handler to store activities
- Enhanced HTTP request handlers to return structured responses
- Updated start/stop methods with better logging and error handling

### Fixed
- Activities now properly stored when log changes occur
- Proper status management throughout lifecycle
- HTTP handler for kills now uses correct method signature
- State properties now safely handle undefined collections

## [0.0.1] - Previous
### Added
- Initial Star Citizen log monitoring
- Basic HTTP server
- Fabric Hub integration
- Log parsing
- Screenshot capability
- Activity announcements to authority

[0.1.0-dev]: https://github.com/GoonCitizen/star-citizen-live/compare/v0.0.1...HEAD
[0.0.1]: https://github.com/GoonCitizen/star-citizen-live/releases/tag/v0.0.1

