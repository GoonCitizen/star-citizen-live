# Node operator setup

The first time GoonCitizen starts on a computer it walks the player through
setting up their node. The same questions run in a terminal with
`npm run setup`. Every answer is an ordinary setting; Settings changes any of
them later, and Settings → General → **Run setup again** reopens the
walkthrough from what is saved.

Status: proposed (DECISIONS.md D-024). Staged, not committed.

## Where it comes from

Hub's first-time setup is the reference (`@fabric/hub` Onboarding and
`hub setup`), and Sensemaker inherits it. GoonCitizen does not subclass Hub,
so it inherits the parts that carry over:

| Hub | GoonCitizen |
|-----|-------------|
| `IS_CONFIGURED` in `stores/hub/STATE` | `nodeSetup` record in the register Store's `settings` (`{ version, configuredAt, skippedAt, preset }`) |
| Welcome → System → Node → Bitcoin → … | Welcome → System → Node → Game → Network → Sharing → Integrations → Review |
| `GET /services/setup/checks`, rows `{ id, label, required, ok, detail }` | Same route and rows (`functions/nodeSetupChecks.js`) |
| Hub's Fabric environment and Tor checks (`functions/hubSystemChecks.js`) | Loaded from the installed `@fabric/hub` (`functions/hubSetup.js`) |
| `POST /settings` once, 403 when configured | `POST /services/star-citizen/setup` once, 409 unless `force: true` |
| `hub setup` (prompts, `--yes`, `--json`; through the running Hub, else STATE) | `npm run setup` (same pattern; through the running app, else the Store) |

Not carried over: Bitcoin Core and Core Lightning (Hub requires them;
GoonCitizen's wallet is optional and set in `settings/local.js`), the admin
token (loopback is the unlocked identity here; remote writes need a Passport
session), and Hub's `SetupSystemChecks` React component (it is JSX on
Semantic UI, which the GoonCitizen bundle does not load; GoonCitizen renders
the same rows itself).

Hub exports `components/SetupSystemChecks` but not
`functions/hubSystemChecks` yet. `functions/hubSetup.js` loads it from the
package folder and falls back to plain rows without Hub. Exporting it from
Hub would remove that.

## The walkthrough

It opens after the identity exists (`components/Onboarding.js`) on a local
node that was never set up and never skipped (`components/NodeSetup.js`,
`NodeSetupGate`). Hosted relays (`SC_MODE=server`) are configured by their
environment and never show it.

1. **Welcome**: what setup does. **Not now** hides it until Settings.
2. **System**: the checks. Only the settings store (and, outside Electron,
   Node.js 26) is required; the rest says what works.
3. **Node**: a preset, a name on the network, an RSI handle.
   - *Player* (default): nothing shared.
   - *Org operator*: Discord bot, Discord catalog shared with your groups.
   - *Public node*: announced on the mesh, through the rendezvous hubs, or
     dialed directly when you add a public host.
   - *Offline*: Offline Mode on.
4. **Game** (desktop): Game.log path and channel, or find them.
5. **Network**: Offline Mode, the public hubs, Fabric port, public host,
   announcing, LAN dashboard.
6. **Sharing**: log events, presence, playtimes, Discord catalog, sealed group
   chat, notifications. All off unless the preset turned one on.
7. **Integrations**: Discord bot (app id, channel, token), snapshots, start at
   login, identity auto-lock, and a game telemetry question.
8. **Review**: every setting that changes, before anything is saved. Apply.

Rules the plan follows (`functions/nodeSetup.js`):

- Values go through `settingsStore.putSetting`, so setup can't save anything
  the Settings page wouldn't.
- Values equal to the built-in default are not saved, and neither is the
  platform's start-at-login default.
- Turning the public hubs off saves an empty roster and marks them offered
  first, so neither start-up nor the next peer refresh adds them back.
- Announcing needs something to announce through: a public host, or at
  least one rendezvous node. The defaults are relay.goon.vc, hub.goon.vc and
  hub.fabric.pub while the public hubs stay on; a peer marked "Use as a
  rendezvous" on the Peers tab counts too.
- The Discord token goes to `discord.secrets.json` (0600) and never comes back
  in a response or the CLI output.
- Game telemetry consent is never given here. "Set it up after this" opens
  the telemetry walkthrough (D-023), where the player agrees; "Not for me"
  retires its dashboard prompt.
- Apply makes each change live through the same code as `PUT /settings/:name`
  (`LiveRelay#_applySettingLive`). Fabric is refreshed and the Discord bot
  restarted once per apply. A Game.log or channel change needs a restart.

## `npm run setup`

```bash
npm run setup
```

```bash
npm run setup -- --yes --preset org --name Neorion --discord-app-id 123456789012345678 --discord-token-stdin < token.txt
```

```bash
npm run setup -- --check
```

- With GoonCitizen running at `--url` (default `http://127.0.0.1:3041`),
  setup uses its checks, preview, and apply, so changes are live.
- Otherwise it opens the settings store (`--store`, `SC_SETTINGS_DIR`, this
  checkout's `stores/`, or `--desktop` for the desktop app's) and the app
  reads it on its next start. A store in use by a running app is refused.
- `--dry-run` shows the plan. `--force` runs again on a node that is set up.
  `--json` prints one JSON result. `npm run setup -- --help` lists every
  answer flag.

## Routes

`GET /services/setup/checks`, `GET /services/star-citizen/setup`,
`POST /services/star-citizen/setup[/preview|/skip]`. See
`docs/API-SURFACES.md`.

## Tests

`tests/unit/nodeSetup.test.js`, `tests/relay/nodeSetup.test.js`,
`tests/relay/setupCli.test.js`, `tests/ui/node-setup.test.js`.
