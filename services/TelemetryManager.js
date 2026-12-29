'use strict';

/**
 * TelemetryManager — reads Star Citizen's game telemetry service (Alpha 5.0+,
 * `sc.game.telemetry.v1`) and keeps it on this computer.
 *
 * What it does:
 * - streams frames from the game client (`functions/scTelemetryClient.js`)
 *   once the player has agreed to the disclosure and pasted the passphrase;
 * - keeps the latest state as a compact `live` summary (ship, flight,
 *   quantum travel, vitals, location, tracked contract, game state);
 * - turns state changes and the frame's discrete events into a local event
 *   list (spawn / death / downed / seat, vehicle, quantum travel, location,
 *   jurisdiction, contract, CrimeStat, aUEC) and, if the player keeps the
 *   journal on, appends them to day files under
 *   `<store root>/telemetry/journal-YYYY-MM-DD.jsonl` (kept `retentionDays`).
 *
 * Sharing (D-023, amended by the owner): LiveRelay puts each derived event
 * into the general event store, and when the player shares logs (globally
 * or per peer) it joins the SCEventBatch uplink like a Game.log event, as
 * the `telemetry` collection (only the fields in `functions/telemetryShare.js`).
 * This goes beyond the Star Citizen Developer Terms §5. The live summary,
 * the passphrase, and the journal files stay on this computer, and it never
 * triggers game actions (§4). Events carry `source: 'telemetry'` so nothing
 * downstream mistakes them for Game.log evidence.
 *
 * Events: `status`, `live` (summary), `event` (derived event).
 */

const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

const { TelemetryClient, normalizePassphrase, isLoopbackHost, probePort, parseAddress } = require('../functions/scTelemetryClient');
const cfg = require('../functions/scTelemetryConfig');
const { SCHEMA_VERSION, GAME_VERSION } = require('../functions/scTelemetrySchema');

const RECENT_MAX = 200;

function ratio (g) {
  if (!g || !g.max) return null;
  return Math.max(0, Math.min(1, g.current / g.max));
}

function round (n, places = 2) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  const f = 10 ** places;
  return Math.round(n * f) / f;
}

/** Ship warning lights by schema name; only the ones that are lit are kept. */
const WARNINGS = {
  misl: 'Missile incoming',
  hit: 'Taking hits',
  prox: 'Proximity',
  shld: 'Shields',
  pwr: 'Power',
  thr: 'Thrusters',
  wpn: 'Weapons',
  cool: 'Coolers',
  qdrv: 'Quantum drive',
  radr: 'Radar'
};

/**
 * Lit warning lights, most urgent first: `{ id, label, level, flashing }`.
 * @param {Object} [annunciators] VehicleAnnunciator
 * @returns {Array<Object>}
 */
function warnings (annunciators) {
  if (!annunciators) return [];
  const out = [];
  for (const id of Object.keys(WARNINGS)) {
    const m = /^(minor|major)_(flashing|on)$/.exec(String(annunciators[id] || ''));
    if (m) out.push({ id, label: WARNINGS[id], level: m[1], flashing: m[2] === 'flashing' });
  }
  return out.sort((a, b) => (a.level === b.level ? 0 : (a.level === 'major' ? -1 : 1)));
}

function placeName (loc) {
  if (!loc) return null;
  return loc.display_name || loc.id || null;
}

/**
 * Compact, UI-sized view of one frame plus the last contract details seen
 * (the game sends `details` once per revision).
 * @param {Object} frame decoded TelemetryStreamResponse
 * @param {Object} [contract] last `{ revision, details }` (ContractDetails) received
 * @returns {Object}
 */
function summarize (frame, contract = null) {
  const game = frame.game || {};
  const out = {
    sequence: frame.header ? frame.header.sequence : null,
    gameTime: frame.header && typeof frame.header.game_time_unix_ms === 'number' && frame.header.game_time_unix_ms > 1e12
      ? new Date(frame.header.game_time_unix_ms).toISOString()
      : null,
    game: { state: game.state || null, menuOpen: !!game.menu_open, mode: game.game_mode || null },
    actor: null,
    vehicle: null,
    weapons: null,
    debug: null
  };
  if (game.debug) {
    const d = game.debug;
    out.debug = {
      fps: round(d.fps, 1),
      gpuMs: round(d.gpu_ms, 1),
      pingMs: d.network ? round(d.network.ping_ms, 0) : null,
      serverFps: d.server ? round(d.server.fps, 1) : null,
      shard: d.shard_name || d.shard_id || null
    };
  }
  if (frame.actor) {
    const a = frame.actor;
    const st = a.state || {};
    const v = a.vitals || {};
    const loc = st.location || null;
    out.actor = {
      player: st.player_name || null,
      locomotion: st.locomotion || null,
      crewRole: st.crew_role && st.crew_role !== 'unspecified' ? st.crew_role : null,
      operatorMode: st.operator_mode || null,
      uec: st.uec_balance,
      crimeStat: st.crime_stat || 0,
      location: loc && loc.hierarchy && loc.hierarchy.length ? loc.hierarchy.map(placeName) : [],
      jurisdiction: loc ? placeName(loc.jurisdiction) : null,
      armistice: loc ? !!loc.armistice_zone : false,
      vitals: {
        health: round(ratio(v.health)),
        oxygen: round(ratio(v.oxygen)),
        hunger: round(ratio(v.hunger)),
        thirst: round(ratio(v.thirst)),
        bodyTemperature: v.body_temperature ? round(v.body_temperature.current, 1) : null,
        heartRate: round(v.heart_rate, 0),
        intoxication: v.intoxication_level || 0
      },
      environment: a.environment ? {
        temperature: round(a.environment.external_temperature, 0),
        radiationRate: round(a.environment.ambient_radiation_rate, 1),
        breathable: !!a.environment.breathable_atmosphere
      } : null,
      contract: st.tracked_contract
        ? Object.assign({ revision: contract ? contract.revision : st.tracked_contract.revision }, contract && contract.details ? {
            id: contract.details.contract_id || null,
            title: contract.details.title || null,
            giver: contract.details.giver_name || null,
            objective: contract.details.current_objective ? contract.details.current_objective.text : null,
            completed: contract.details.objectives_completed,
            total: contract.details.objectives_total,
            endsAt: typeof contract.details.ends_at_unix_ms === 'number' ? new Date(contract.details.ends_at_unix_ms).toISOString() : null
          } : {})
        : null
    };
  }
  if (frame.vehicle && frame.vehicle.state) {
    const vs = frame.vehicle.state;
    const fl = vs.flight || {};
    const ins = fl.instruments || {};
    const qt = vs.quantum_travel || null;
    out.vehicle = {
      name: vs.name || vs.class_name || null,
      className: vs.class_name || null,
      manufacturer: vs.manufacturer || null,
      type: vs.type || null,
      health: round(vs.health),
      shields: vs.shields ? round(vs.shields.level) : null,
      // Front, back, left, right; 1 (bubble), 2 or 4 entries.
      shieldFaces: vs.shields ? (vs.shields.faces || []).map((f) => round(f)) : [],
      warnings: warnings(vs.annunciators),
      masterMode: vs.master_mode ? vs.master_mode.mode : null,
      landed: fl.state ? !!fl.state.is_landed : null,
      speed: round(ins.speed, 1),
      altitude: round(ins.altitude, 0),
      heading: round(ins.heading, 0),
      hydrogen: round(ins.hydrogen_fuel),
      quantumFuel: round(ins.quantum_fuel),
      gForce: ins.g_meter ? round(ins.g_meter.current, 1) : null,
      // The game always sends these two; they mean something only near a planet.
      terrainAltitude: typeof ins.altitude === 'number' ? round(ins.radar_altitude, 0) : null,
      verticalSpeed: typeof ins.altitude === 'number' ? round(ins.vertical_speed_indicator, 1) : null,
      boost: ins.boost ? { engaged: !!ins.boost.engaged, reserves: round(ins.boost.reserves), critical: !!ins.boost.critical } : null,
      quantum: qt ? {
        state: qt.state,
        spool: round(qt.spool_ratio),
        calibration: round(qt.calibration_ratio),
        destination: placeName(qt.destination),
        etaSeconds: round(qt.eta_seconds, 0),
        remainingKm: typeof qt.remaining_distance_m === 'number' ? round(qt.remaining_distance_m / 1000, 0) : null
      } : null
    };
  }
  if (frame.weapons) {
    const w = frame.weapons;
    out.weapons = {
      preset: w.preset_name || `Group ${(w.preset_index || 0) + 1}`,
      count: w.weapons.length,
      ready: w.weapons.filter((x) => x.ready_to_fire).length,
      countermeasures: w.countermeasures.map((c) => ({ type: c.type, amount: c.amount }))
    };
  }
  return out;
}

const GAME_EVENT_KIND = {
  actor_spawn: 'telemetry:spawn',
  actor_dead: 'telemetry:death',
  actor_enter_seat: 'telemetry:seat-enter',
  actor_leave_seat: 'telemetry:seat-leave',
  actor_respawn: 'telemetry:respawn',
  actor_downed: 'telemetry:downed'
};

/**
 * Events from one frame: the frame's own discrete events plus changes
 * against the previous summary.
 * @param {Object} prev previous summary (or null)
 * @param {Object} next this frame's summary
 * @param {Object} frame decoded frame
 * @returns {Array<Object>} events without `ts`
 */
function diffEvents (prev, next, frame) {
  const out = [];
  const push = (kind, data) => out.push(Object.assign({ kind, source: 'telemetry' }, data));
  for (const ev of (frame.events && frame.events.events) || []) {
    const kind = GAME_EVENT_KIND[ev.type];
    if (kind) push(kind, { vehicle: next.vehicle ? next.vehicle.name : null, location: next.actor ? next.actor.location.slice(-1)[0] || null : null });
  }
  if (!prev) return out;
  if (prev.game.state !== next.game.state) push('telemetry:game-state', { from: prev.game.state, to: next.game.state });
  if (prev.game.mode !== next.game.mode && next.game.mode) push('telemetry:game-mode', { mode: next.game.mode });

  const pv = prev.vehicle ? prev.vehicle.name : null;
  const nv = next.vehicle ? next.vehicle.name : null;
  if (pv !== nv) {
    if (pv) push('telemetry:vehicle-exit', { vehicle: pv });
    if (nv) push('telemetry:vehicle-enter', { vehicle: nv, className: next.vehicle.className, manufacturer: next.vehicle.manufacturer });
  }
  const pq = prev.vehicle && prev.vehicle.quantum ? prev.vehicle.quantum.state : null;
  const nq = next.vehicle && next.vehicle.quantum ? next.vehicle.quantum.state : null;
  if (pq !== 'traveling' && nq === 'traveling') {
    push('telemetry:quantum-start', { vehicle: nv, destination: next.vehicle.quantum.destination, etaSeconds: next.vehicle.quantum.etaSeconds });
  }
  if (pq === 'traveling' && nq !== 'traveling') {
    push('telemetry:quantum-end', { vehicle: pv, destination: prev.vehicle.quantum.destination });
  }

  const pa = prev.actor;
  const na = next.actor;
  if (pa && na) {
    const pl = pa.location.join(' › ');
    const nl = na.location.join(' › ');
    if (nl && pl !== nl) push('telemetry:location', { location: na.location });
    if (pa.jurisdiction !== na.jurisdiction) push('telemetry:jurisdiction', { from: pa.jurisdiction, to: na.jurisdiction, armistice: na.armistice });
    if (pa.crimeStat !== na.crimeStat) push('telemetry:crimestat', { from: pa.crimeStat, to: na.crimeStat, jurisdiction: na.jurisdiction });
    if (typeof pa.uec === 'number' && typeof na.uec === 'number' && pa.uec !== na.uec) {
      push('telemetry:uec', { from: pa.uec, to: na.uec, delta: na.uec - pa.uec });
    }
    const pc = pa.contract;
    const nc = na.contract;
    if (nc && nc.title && (!pc || pc.revision !== nc.revision)) {
      const isNew = !pc || !pc.title || pc.id !== nc.id || pc.title !== nc.title;
      push(isNew ? 'telemetry:contract-tracked' : 'telemetry:contract-update', {
        contract: { id: nc.id, title: nc.title, giver: nc.giver, objective: nc.objective, completed: nc.completed, total: nc.total }
      });
    }
    if (pc && pc.title && !nc) push('telemetry:contract-untracked', { contract: { id: pc.id, title: pc.title } });
  }
  return out;
}

class TelemetryManager extends EventEmitter {
  /**
   * @param {Object} opts
   * @param {string} [opts.settingsDir] store root (passphrase file + journal)
   * @param {function(): Object} opts.loadSettings read the stored `telemetry` setting
   * @param {function(Object): void} opts.saveSettings persist it
   * @param {function(): Array<{channel: string, dir: string}>} [opts.findChannels]
   * @param {number} [opts.retentionDays] journal day files kept (default 30)
   */
  constructor (opts = {}) {
    super();
    this.settingsDir = opts.settingsDir || null;
    this._loadSettings = typeof opts.loadSettings === 'function' ? opts.loadSettings : () => ({});
    this._saveSettings = typeof opts.saveSettings === 'function' ? opts.saveSettings : () => {};
    this._findChannels = typeof opts.findChannels === 'function' ? opts.findChannels : () => [];
    this.retentionDays = opts.retentionDays || 30;
    this.client = null;
    this.live = null;
    this.recent = [];
    this._contract = null;
    this._lastLiveEmit = 0;
    this._started = false;
  }

  get settings () {
    return cfg.sanitizeTelemetrySettings(this._loadSettings());
  }

  _save (patch) {
    const next = cfg.sanitizeTelemetrySettings(Object.assign({}, this.settings, patch));
    this._saveSettings(next);
    return next;
  }

  get consent () { return cfg.hasConsent(this.settings); }

  get journalDir () {
    return this.settingsDir ? path.join(this.settingsDir, 'telemetry') : null;
  }

  /** Start streaming when the player has agreed and a passphrase is stored. */
  start () {
    this._started = true;
    this._pruneJournal();
    this._sync();
    return this;
  }

  stop () {
    this._started = false;
    if (this.client) {
      this.client.removeAllListeners();
      this.client.stop();
      this.client = null;
    }
  }

  _sync () {
    const ready = this._started && this.consent && !!cfg.readPassphrase(this.settingsDir);
    if (!ready) {
      if (this.client) { this.client.removeAllListeners(); this.client.stop(); this.client = null; }
      return;
    }
    const address = this.settings.address;
    if (this.client && this.client._addressString === address) {
      if (!this.client._running) this.client.start();
      return;
    }
    if (this.client) { this.client.removeAllListeners(); this.client.stop(); }
    const client = new TelemetryClient({ address, getPassphrase: () => cfg.readPassphrase(this.settingsDir) });
    client._addressString = address;
    client.on('status', (s) => this.emit('status', s));
    client.on('debug', (m) => this.emit('debug', m));
    client.on('frame', (frame) => this._onFrame(frame));
    this.client = client;
    client.start();
  }

  _onFrame (frame) {
    const st = frame.actor && frame.actor.state;
    if (st && st.tracked_contract) {
      if (st.tracked_contract.details) this._contract = { revision: st.tracked_contract.revision, details: st.tracked_contract.details };
    } else if (frame.actor) {
      this._contract = null;
    }
    // The game sends ContractDetails once per revision: keep the last one, and
    // report the revision of the details held so an update fires when they land.
    const next = summarize(frame, this._contract);
    const events = diffEvents(this.live, next, frame);
    this.live = Object.assign(next, { receivedAt: new Date().toISOString() });
    for (const ev of events) this._record(ev);
    const now = Date.now();
    if (now - this._lastLiveEmit >= 250) { // the game sends ~20 Hz; listeners need far less
      this._lastLiveEmit = now;
      this.emit('live', this.live);
    }
  }

  _record (ev) {
    const event = Object.assign({ ts: new Date().toISOString() }, ev);
    this.recent.push(event);
    if (this.recent.length > RECENT_MAX) this.recent.splice(0, this.recent.length - RECENT_MAX);
    this.emit('event', event);
    if (this.settings.journal && this.journalDir) {
      try {
        fs.mkdirSync(this.journalDir, { recursive: true, mode: 0o700 });
        const file = path.join(this.journalDir, `journal-${event.ts.slice(0, 10)}.jsonl`);
        fs.appendFileSync(file, JSON.stringify(event) + '\n', { mode: 0o600 });
      } catch (e) {
        this.emit('debug', `[TELEMETRY] journal write failed: ${e.message}`);
      }
    }
  }

  _journalFiles () {
    const dir = this.journalDir;
    if (!dir || !fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((f) => /^journal-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort();
  }

  _pruneJournal () {
    const cutoff = new Date(Date.now() - this.retentionDays * 86400000).toISOString().slice(0, 10);
    for (const f of this._journalFiles()) {
      if (f.slice(8, 18) < cutoff) {
        try { fs.unlinkSync(path.join(this.journalDir, f)); } catch (_) {}
      }
    }
  }

  /**
   * Journal events, newest last.
   * @param {Object} [opts]
   * @param {number} [opts.limit] default 500
   * @returns {Array<Object>}
   */
  journal (opts = {}) {
    const limit = Math.max(1, Math.min(5000, Number(opts.limit) || 500));
    const out = [];
    for (const f of this._journalFiles().reverse()) {
      const lines = fs.readFileSync(path.join(this.journalDir, f), 'utf8').split('\n').filter(Boolean);
      for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
        try { out.push(JSON.parse(lines[i])); } catch (_) {}
      }
      if (out.length >= limit) break;
    }
    return out.reverse();
  }

  /**
   * Everything the setup walkthrough and the live panel need. Never includes
   * a passphrase.
   * @param {Object} [opts]
   * @param {boolean} [opts.probe] check whether the port answers (default true)
   */
  async status (opts = {}) {
    const settings = this.settings;
    const channels = this._findChannels().map((c) => ({
      channel: c.channel,
      dir: c.dir,
      userCfg: cfg.publicUserCfg(cfg.readUserCfgTelemetry(c.dir))
    }));
    const clientState = this._clientState();
    const listening = opts.probe === false ? null : await probePort({ address: settings.address });
    const cfgOn = channels.some((c) => c.userCfg && c.userCfg.enabled === true);
    const hasPassphrase = !!cfg.readPassphrase(this.settingsDir);
    const host = parseAddress(settings.address).host;
    return {
      type: 'TelemetryStatus',
      schema: { version: SCHEMA_VERSION, game: GAME_VERSION },
      disclosureVersion: cfg.DISCLOSURE_VERSION,
      consent: this.consent,
      settings,
      remoteAddress: !isLoopbackHost(host),
      hasPassphrase,
      client: this.client ? Object.assign({}, this.client.status, { frames: this.client.frames, lastFrameAt: this.client.lastFrameAt ? new Date(this.client.lastFrameAt).toISOString() : null }) : { state: clientState },
      listening,
      channels,
      steps: cfg.setupSteps({ consent: this.consent, serviceSeen: listening === true || cfgOn, hasPassphrase, clientState }),
      prompt: !this.consent && !settings.promptDismissedAt,
      live: this.live,
      events: this.recent.slice(-50)
    };
  }

  _clientState () {
    if (this.client) return this.client.status.state;
    return this.consent && !cfg.readPassphrase(this.settingsDir) ? 'no-passphrase' : 'idle';
  }

  /**
   * The live summary alone, for a display that refreshes every second:
   * no port probe and no user.cfg reads. Stays on this computer.
   * @returns {Object}
   */
  liveStatus () {
    const received = this.live ? Date.parse(this.live.receivedAt) : NaN;
    return {
      type: 'TelemetryLive',
      consent: this.consent,
      state: this._clientState(),
      ageMs: Number.isFinite(received) ? Math.max(0, Date.now() - received) : null,
      live: this.live,
      events: this.recent.slice(-30)
    };
  }

  /** The player agreed to the disclosure. */
  accept () {
    this._save({ acceptedAt: new Date().toISOString(), disclosureVersion: cfg.DISCLOSURE_VERSION, promptDismissedAt: null });
    this._sync();
  }

  /** Hide the dashboard prompt without setting anything up. */
  dismissPrompt () {
    this._save({ promptDismissedAt: new Date().toISOString() });
  }

  /**
   * Store the passphrase, pasted or read from a channel's user.cfg on the
   * player's request, then (re)connect.
   * @param {Object} d
   * @param {string} [d.passphrase]
   * @param {string} [d.fromUserCfg] channel dir whose user.cfg holds it
   */
  setPassphrase (d = {}) {
    if (!this.consent) throw new Error('Agree to the telemetry disclosure first.');
    let value = null;
    if (d.fromUserCfg) {
      const channel = this._findChannels().find((c) => c.dir === d.fromUserCfg);
      if (!channel) throw new Error('Pick one of the Star Citizen installs found on this computer.');
      value = cfg.readUserCfgTelemetry(channel.dir).passphrase;
      if (!value) throw new Error(`No ${cfg.CVARS.passphrase} line in ${path.join(channel.dir, 'user.cfg')}.`);
    } else {
      value = normalizePassphrase(String(d.passphrase || ''));
      if (!value) throw new Error('Paste the passphrase from the game: Options > Comms, FOIP, VR & Head Tracking > Game Telemetry Passphrase.');
    }
    cfg.writePassphrase(this.settingsDir, value);
    if (this.client) this.client.restart();
    this._sync();
  }

  /**
   * @param {Object} patch `{ address?, journal? }`
   */
  update (patch = {}) {
    const next = {};
    if (patch.address !== undefined) {
      parseAddress(patch.address); // throws on a bad address
      next.address = patch.address;
    }
    if (patch.journal !== undefined) next.journal = patch.journal !== false;
    this._save(next);
    this._sync();
  }

  /** Retry the connection now. */
  reconnect () {
    if (this.client) this.client.restart();
    else this._sync();
  }

  /**
   * Withdraw consent: stop, forget the passphrase, delete the journal and
   * everything held in memory.
   */
  revoke () {
    this.stop();
    this._started = true;
    if (this.settingsDir) cfg.writePassphrase(this.settingsDir, null);
    if (this.journalDir && fs.existsSync(this.journalDir)) fs.rmSync(this.journalDir, { recursive: true, force: true });
    this.live = null;
    this.recent = [];
    this._contract = null;
    this._save({ acceptedAt: null, disclosureVersion: null, promptDismissedAt: new Date().toISOString() });
  }
}

module.exports = TelemetryManager;
module.exports.summarize = summarize;
module.exports.diffEvents = diffEvents;
