# Star Citizen game telemetry (Alpha 5.0+)

Star Citizen Alpha 5.0 added a local gRPC service in the game client,
`sc.game.telemetry.v1.GameTelemetryService`. GoonCitizen reads it, after the
player walks through setup, and keeps what it reads **on that computer**.

GoonCitizen is an unofficial, independent project. It is not endorsed or
supported by Roberts Space Industries or Cloud Imperium Games.

## Sources

- **CIG's public example:** the Star Citizen SDK, `cig-oss/starcitizen-sdk`
  (game version Alpha 5.0.0, schema `sc.game.telemetry.v1`, crates and
  Telemetry Viewer 0.2.0). Read for this work: `docs/telemetry-service.md`
  (options, console variables, passphrase, status codes, frames),
  `crates/sc-telemetry-proto/proto/sc/game/telemetry/v1/{api,types}.proto`,
  `SCHEMAS.md` (compatibility), and `LICENSE`.
- **Community clients** (read for their approach; none of their code is here):
  - `scpages/telemetry` (GPL-3.0): a Windows tray app that speaks gRPC over
    plain HTTP/2 with hand-written framing, and a web app that pools several
    players' telemetry into groups. GoonCitizen uses the same zero-dependency
    transport idea. It does **not** pool players: SDK licence §5 forbids that.
  - `Ganjy92/HoloPiP` (MIT): a local dashboard. Its notes on 5.0.4 behaviour
    are useful: gauges differ in scale (oxygen 0–1, health 0–100, so always
    use `current / max`), weapon and seat names are internal ids, and the
    clock in the menu isn't synced.
  - `SpartanWolf723/sc-telemetry-api`: field notes from before the SDK. Its
    claim of "no token" is out of date: the 5.0 service needs the passphrase.

## What the player does (the walkthrough)

Settings → Game & overlay → **Game telemetry**. The dashboard also shows a
one-time prompt ("Set up" / "Not now") until the player sets it up or
dismisses it.

1. **Read and agree.** What is read, what it's used for, where it is kept
   (on this computer, the journal until they delete it), that it is read-only, the limits, and
   that the project is unofficial. The SDK licence §4 requires this before use.
2. **Turn on Game Telemetry in the game:** Options › Comms, FOIP, VR & Head
   Tracking, scroll to the end, set **Game Telemetry** to Yes. Leave **Game
   Telemetry Actions** on No and **Local Services Access** on Local Only.
   GoonCitizen sees that this step is done when the port answers, or when a
   channel's `user.cfg` sets `server.game.telemetry.enabled = 1`.
3. **Paste the passphrase:** click **Game Telemetry Passphrase** in the same
   tab and paste it. If a channel's `user.cfg` sets
   `server.game.telemetry.passphrase`, the player can press "Use the
   passphrase in <channel> user.cfg" instead.
4. **Load into the universe.** Frames start once the player has spawned.

When the player clicks **Regenerate** in the game, the stream closes with
`UNAUTHENTICATED`. GoonCitizen stops retrying, since repeated wrong
passphrases trip `RESOURCE_EXHAUSTED` for every client, and goes back to step 3.

## What it collects

`services/TelemetryManager.js` keeps:

- **`live`**: a compact summary of the latest frame, updated about four times
  a second. It covers the game state and mode, the pilot name, locomotion,
  crew role, operator mode, aUEC, CrimeStat, location hierarchy,
  jurisdiction, armistice, vitals, and the tracked contract (title, giver,
  objective, progress, deadline). It also covers the ship (name, class,
  manufacturer, type, hull, shields, master mode, landed, speed, altitude,
  heading, fuel, G), quantum travel (state, destination, ETA, distance),
  weapons (preset, ready count, countermeasures), shield faces, warning
  lights, boost, height above ground and climb (near a planet), quantum spool
  and calibration, outside temperature / radiation / breathable air, and debug figures when the
  player turns Debug Info on (fps, GPU, ping, server fps, shard).
- **Events** (`source: 'telemetry'`): the frame's own events (`spawn`,
  `death`, `downed`, `respawn`, `seat-enter`, `seat-leave`) and changes worked
  out from consecutive frames. Those are `vehicle-enter` / `vehicle-exit`,
  `quantum-start` / `quantum-end`, `location`, `jurisdiction`, `crimestat`,
  `uec` (with delta), `contract-tracked` / `contract-update` /
  `contract-untracked`, `game-state`, and `game-mode`. The game sends contract
  details once per revision, so the manager keeps the last details it received.
- **Journal** (on by default; the player can turn it off): the events as day
  files, `<store root>/telemetry/journal-YYYY-MM-DD.jsonl` (directory 0700,
  files 0600). Kept forever: only "Stop and delete" removes them. An event that
  can't be written waits in memory and goes out with the next one. Live readings
  (`live`) are not journaled.

## Home cockpit

Home shows the `live` summary as six cards: ship, flight, navigation, pilot,
contract, and systems (`components/Cockpit.js`, wording and states in
`functions/cockpitView.js`). It reads `GET …/telemetry/live` once a second
while the page is visible and is display only: it never sends anything to the
game (§4). A reading older than 5 seconds is dimmed with its age, and dropped
after 5 minutes. Before setup, or while the game is closed, Home says what to
do next above the feature list. Nothing in the cockpit is shared. Each card can be
popped out into its own window and pinned on another display (`AGENTS.md`,
**Pop-out cards**).

## Sharing (D-023, amended)

Derived events go into the general event store (`state.telemetry`, counted
as `telemetry` in session counts). When the player shares logs, globally or
with chosen peers (Settings → Peers), they ride the same `SCEventBatch`
uplink as Game.log events, as the `telemetry` collection, and peers keep
them forever (`services/SharedTelemetry.js`): day files
`<store root>/telemetry-shared/shared-YYYY-MM-DD.jsonl`, each event once, apart
from the player's own journal, so "Stop and delete" leaves them. Anyone on the
network can send events, so at most 20,000 new ones per sender per day are saved. Turning sharing on also sends the recorded journal (newest 1000).

Only these fields travel, sent or received (`functions/telemetryShare.js`):
kind, time, player handle, ship name / class / manufacturer, quantum
destination and ETA, location names, game state and mode, jurisdiction and
armistice, CrimeStat from/to, aUEC from/to/delta, and the tracked contract
(id, title, giver, objective, progress). Never positions, vitals, ship
systems, the passphrase, or the live summary.

With log sharing off, nothing leaves the computer. Telemetry is not folded
into Game.log history, Analyze, or the mission register, and it is not sent
to Discord, `GameStateSnapshot`, `GroupDataShare`, or linked-signer
`DeviceDataShare`. Telemetry events are inferred/telemetry data, never
officer-validated evidence (D-005).

The disclosure (version 2) says this; consent given to version 1 is asked
again. **This goes beyond SDK licence §5** (see Licence below): it was the
owner's decision, recorded in D-023.

## Wire

- Default `127.0.0.1:2942` (`grpc.client.server.port`), cleartext HTTP/2.
- `POST /sc.game.telemetry.v1.GameTelemetryService/TelemetryStream`,
  `content-type: application/grpc`, `te: trailers`,
  `authorization: Bearer <passphrase>`, body = an empty gRPC frame (5 zero
  bytes). The response is length-prefixed `TelemetryStreamResponse` messages
  (about 20 a second), then trailers carrying `grpc-status`.
- Status codes: `UNAUTHENTICATED` (16) means a missing, wrong or regenerated
  passphrase. `RESOURCE_EXHAUSTED` (8) follows a burst of wrong passphrases
  (wait about 1 s). `UNAVAILABLE` (14) means the game has no passphrase yet.
- `TriggerGameAction` and `ListTriggerableActions` are **not used**. Under
  licence §4, every action must be one the player deliberately starts, and a
  display update must never trigger one. Any future feature that sends
  actions needs an owner decision and an explicit button per action.

Code: `functions/scTelemetrySchema.js` (field tables),
`functions/scTelemetryProto.js` (protobuf decoder + gRPC framing),
`functions/scTelemetryClient.js` (stream, reconnect, status),
`functions/scTelemetryConfig.js` (consent setting, passphrase file, user.cfg,
steps), `services/TelemetryManager.js`, `components/TelemetrySetup.js`.

## HTTP (desktop only; 400 on `SC_MODE=server` and Android)

| Route | Does |
|---|---|
| `GET /services/star-citizen/telemetry[?probe=0]` | Status, walkthrough `steps`, `prompt`, `live`, recent `events`, `channels` with their user.cfg flags. Never returns the passphrase. |
| `GET …/telemetry/live` | `consent`, `state`, `ageMs`, `live`, recent `events`. No port probe and no user.cfg reads, for a one-second refresh. |
| `GET …/telemetry/journal?limit=&before=` | Journal events, newest last; `before` (ISO time, inclusive) reads further back. |
| `GET …/telemetry/shared?limit=&before=` | Events peers shared, newest last. |
| `POST …/telemetry/consent { accept: true }` | Agree to the current disclosure (`DISCLOSURE_VERSION`). |
| `POST …/telemetry/dismiss` | Hide the dashboard prompt. |
| `POST …/telemetry/stop` | Stop: withdraw consent and forget the passphrase, keep the journal. |
| `POST …/telemetry/passphrase { passphrase }` or `{ fromUserCfg: <channel dir> }` | Save the passphrase (`telemetry.secrets.json`, 0600) and connect. |
| `POST …/telemetry/settings { address?, journal? }` | Change the address or turn the journal on or off. |
| `POST …/telemetry/reconnect` | Retry now. |
| `DELETE …/telemetry` | Stop and delete: withdraw consent, forget the passphrase, delete the journal. |

The Store setting `telemetry` (`{ acceptedAt, disclosureVersion, address,
journal, promptDismissedAt }`) can't be set with `PUT /settings/telemetry`,
so consent only comes from the walkthrough.

## Compatibility

`SCHEMAS.md`: inside `v1`, patches may add, deprecate, or reserve fields; a
breaking change becomes `v2`. The decoder skips unknown fields and keeps
unknown enum values as numbers, so additions within `v1` don't break it. A
build without the service answers `UNIMPLEMENTED`; GoonCitizen then says it
needs Alpha 5.0 or later. Update `scTelemetrySchema.js` from the SDK release
for the game version, and keep the revision note at the top of that file.

## Licence

The schema tables in `functions/scTelemetrySchema.js` adapt CIG's `.proto`
files under the **Star Citizen Developer Terms and Licence**
(`docs/licenses/StarCitizen-Developer-Terms.txt`), not this repository's MIT
licence. In short:

- Free, non-commercial Star Citizen projects only. No fees, paywalls, or paid
  features.
- §4: the player controls each action, only the player's own data is shown,
  and before installation the tool explains what it does, its limits, and its
  data use, with a support and privacy contact.
- §5: process only what the chosen function needs, and keep telemetry on the
  player's device unless the documentation permits a transfer and the player
  enables it. No pooling across players, tracking, or profiling. GoonCitizen's
  log-share sharing of telemetry events (D-023 amended) departs from this.
- Mark the project as unofficial and independent.
- Developers who connect a tool to the game must be 18+ and accept the terms.
