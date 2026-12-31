'use strict';

/**
 * Game telemetry (Star Citizen Alpha 5.0+) — the setup walkthrough and the
 * live panel (Settings → Game & overlay), plus `TelemetryPrompt`, the
 * one-time dashboard prompt that opens it.
 *
 * Steps: read what telemetry does and agree → turn on Game Telemetry in the
 * game → paste the passphrase → load into the universe. Then it shows what
 * the game is sending. Derived events are shared like Game.log events when
 * the player shares logs; the live view and passphrase stay on this computer
 * (`GET|POST|DELETE /services/star-citizen/telemetry…`).
 */

const React = require('react');

const BASE = '/services/star-citizen/telemetry';
const h = React.createElement;

const STATE_TEXT = {
  idle: ['Not connected', ''],
  connecting: ['Connecting…', ''],
  streaming: ['Receiving telemetry', 'good'],
  waiting: ['Waiting for the game', 'warn'],
  unauthenticated: ['The game refused the passphrase', 'warn'],
  'no-passphrase': ['Needs the passphrase', 'warn'],
  stopped: ['Stopped', '']
};

const EVENT_TEXT = {
  'telemetry:spawn': (e) => 'Spawned' + (e.location ? ` at ${e.location}` : ''),
  'telemetry:respawn': () => 'Respawned',
  'telemetry:death': (e) => 'Died' + (e.location ? ` at ${e.location}` : ''),
  'telemetry:downed': () => 'Downed',
  'telemetry:seat-enter': (e) => 'Took a seat' + (e.vehicle ? ` in ${e.vehicle}` : ''),
  'telemetry:seat-leave': () => 'Left a seat',
  'telemetry:vehicle-enter': (e) => `Controlling ${e.vehicle}`,
  'telemetry:vehicle-exit': (e) => `Left ${e.vehicle}`,
  'telemetry:quantum-start': (e) => 'Quantum travel' + (e.destination ? ` to ${e.destination}` : ''),
  'telemetry:quantum-end': (e) => 'Quantum travel ended' + (e.destination ? ` (${e.destination})` : ''),
  'telemetry:location': (e) => `Now at ${(e.location || []).join(' › ')}`,
  'telemetry:jurisdiction': (e) => e.to ? `Entered ${e.to} jurisdiction` : 'Left jurisdiction',
  'telemetry:crimestat': (e) => `CrimeStat ${e.from} → ${e.to}`,
  'telemetry:uec': (e) => `${e.delta > 0 ? '+' : ''}${Number(e.delta).toLocaleString()} aUEC`,
  'telemetry:contract-tracked': (e) => `Tracking contract: ${e.contract.title}`,
  'telemetry:contract-update': (e) => `${e.contract.title}: ${e.contract.objective || `${e.contract.completed}/${e.contract.total} objectives`}`,
  'telemetry:contract-untracked': (e) => `Stopped tracking ${e.contract.title}`,
  'telemetry:game-state': (e) => `Game: ${e.to}`,
  'telemetry:game-mode': (e) => `Mode: ${e.mode}`
};

async function call (path, opts = {}) {
  const res = await fetch(BASE + path, Object.assign({ headers: { 'Content-Type': 'application/json' } }, opts));
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
  return j;
}

function pct (v) { return v == null ? '—' : `${Math.round(v * 100)}%`; }

class TelemetrySetup extends React.Component {
  constructor (props) {
    super(props);
    this.state = { loading: true, busy: false, error: null, status: null, passphrase: '', agreed: false, address: '' };
    this._timer = null;
  }

  componentDidMount () { this.load(); }
  componentWillUnmount () { clearTimeout(this._timer); this._unmounted = true; }

  async load (opts = {}) {
    clearTimeout(this._timer);
    try {
      const status = await call(opts.probe === false ? '?probe=0' : '');
      if (this._unmounted) return;
      this.setState({ loading: false, status, address: this.state.address || status.settings.address });
    } catch (e) {
      if (this._unmounted) return;
      this.setState({ loading: false, error: e.message });
    }
    // Poll faster while streaming (live panel), slower while waiting on setup.
    const st = this.state.status;
    const streaming = st && st.client && st.client.state === 'streaming';
    this._timer = setTimeout(() => this.load({ probe: !streaming }), streaming ? 1000 : 4000);
  }

  async act (path, body, method = 'POST') {
    this.setState({ busy: true, error: null });
    try {
      const status = await call(path, { method, body: body ? JSON.stringify(body) : undefined });
      this.setState({ busy: false, status, passphrase: '' });
    } catch (e) {
      this.setState({ busy: false, error: e.message });
    }
  }

  renderDelete (st, label) {
    return h('button', {
      className: 'st-btn ghost',
      disabled: this.state.busy,
      onClick: () => {
        const since = st.historySince ? ` since ${st.historySince}` : '';
        if (typeof window === 'undefined' || window.confirm(`Stop reading telemetry, forget the passphrase and delete all telemetry history${since}? This can't be undone.`)) this.act('', null, 'DELETE');
      }
    }, label);
  }

  renderConsent (st) {
    return h('div', { className: 'tm-step' },
      h('p', { className: 'd' },
        'Star Citizen Alpha 5.0 can stream your own game state to programs on this computer: ship, flight instruments, fuel, quantum travel, shields, your character\'s vitals, location and jurisdiction, CrimeStat, aUEC balance, and the contract you track.'),
      h('ul', { className: 'd', style: { margin: '6px 0 8px 18px' } },
        h('li', null, 'Used for: a live panel here and, if you keep it on, a journal of what happened (deaths, quantum jumps, contracts, aUEC changes) for your own history.'),
        h('li', null, 'Shared like your Game.log events: if you share logs with peers (Settings → Peers, globally or per peer), the events above (deaths, seats, ships, quantum jumps, location, jurisdiction, CrimeStat, aUEC changes, tracked contract) go to those peers, who keep them permanently: deleting your history here does not delete their copies. With log sharing off, nothing leaves this computer. The live panel and your passphrase never leave it.'),
        h('li', null, 'The journal (stores/gooncitizen/telemetry/) is kept until you delete it. Turn it off, stop, or press Stop and delete, at any time.'),
        h('li', null, 'Read-only: GoonCitizen never sends game actions. Leave Game Telemetry Actions off in the game.'),
        h('li', null, 'Limits: the game sends this only while you are loaded in, and CIG may change the fields in any patch. Kills are not part of it.'),
        h('li', null, 'Unofficial and independent: not endorsed or supported by Roberts Space Industries or Cloud Imperium Games. Support and privacy questions: the GoonCitizen issue tracker.')
      ),
      h('label', { style: { display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, marginBottom: 8 } },
        h('input', { type: 'checkbox', checked: this.state.agreed, onChange: (e) => this.setState({ agreed: e.target.checked }) }),
        'I understand and want GoonCitizen to read my game telemetry'),
      h('button', { className: 'st-btn', disabled: !this.state.agreed || this.state.busy, onClick: () => this.act('/consent', { accept: true }) }, 'Continue'),
      st.historySince ? h('div', { className: 'st-row', style: { marginTop: 8 } },
        h('span', { className: 'd' }, `Your telemetry history since ${st.historySince} is still on this computer.`),
        this.renderDelete(st, 'Delete history')) : null
    );
  }

  renderEnable (st) {
    const cfgOn = st.channels.filter((c) => c.userCfg && c.userCfg.enabled);
    return h('div', { className: 'tm-step' },
      h('ol', { className: 'd', style: { margin: '0 0 8px 18px' } },
        h('li', null, 'Start Star Citizen (Alpha 5.0 or later).'),
        h('li', null, 'Open Options › Comms, FOIP, VR & Head Tracking and scroll to the end.'),
        h('li', null, 'Set Game Telemetry to Yes. Leave Game Telemetry Actions on No, and Local Services Access on Local Only.')
      ),
      h('div', { className: 'd' },
        st.listening ? 'The telemetry service is answering on ' + st.settings.address + '.'
          : cfgOn.length ? `user.cfg in ${cfgOn.map((c) => c.channel).join(', ')} turns it on; start the game.`
            : `Waiting for the game on ${st.settings.address}…`)
    );
  }

  renderPassphrase (st) {
    const fromCfg = st.channels.filter((c) => c.userCfg && c.userCfg.hasPassphrase);
    const refused = st.client && st.client.state === 'unauthenticated';
    return h('div', { className: 'tm-step' },
      h('div', { className: 'd', style: { marginBottom: 6 } },
        refused
          ? 'The game refused the saved passphrase (it changes when you click Regenerate). Copy it again.'
          : 'In the same options tab, click Game Telemetry Passphrase to copy it, then paste it here. It is saved on this computer only.'),
      h('div', { className: 'st-row' },
        h('input', {
          type: 'password',
          autoComplete: 'off',
          placeholder: 'Game Telemetry Passphrase',
          value: this.state.passphrase,
          maxLength: 128,
          style: { flex: 1, background: 'var(--bg)', border: '1px solid var(--line)', color: 'var(--text)', borderRadius: 7, padding: '6px 8px' },
          onChange: (e) => this.setState({ passphrase: e.target.value })
        }),
        h('button', { className: 'st-btn', disabled: !this.state.passphrase.trim() || this.state.busy, onClick: () => this.act('/passphrase', { passphrase: this.state.passphrase }) }, 'Save')
      ),
      fromCfg.map((c) => h('button', {
        key: c.dir,
        className: 'st-btn ghost',
        style: { marginTop: 6 },
        disabled: this.state.busy,
        onClick: () => this.act('/passphrase', { fromUserCfg: c.dir })
      }, `Use the passphrase in ${c.channel} user.cfg`))
    );
  }

  renderLive (st) {
    const live = st.live;
    if (!live) return h('div', { className: 'd' }, 'Load into the universe; telemetry starts once you have spawned.');
    const rows = [];
    const row = (k, v) => { if (v !== null && v !== undefined && v !== '') rows.push(h('div', { key: k, className: 'tm-kv' }, h('span', null, k), h('b', null, String(v)))); };
    row('Game', [live.game.state, live.game.mode].filter(Boolean).join(' · '));
    if (live.actor) {
      const a = live.actor;
      row('Pilot', a.player);
      row('Location', a.location.join(' › '));
      row('Jurisdiction', a.jurisdiction ? a.jurisdiction + (a.armistice ? ' (armistice)' : '') : null);
      row('Health · O₂', `${pct(a.vitals.health)} · ${pct(a.vitals.oxygen)}`);
      row('aUEC', typeof a.uec === 'number' ? a.uec.toLocaleString() : a.uec);
      if (a.crimeStat) row('CrimeStat', a.crimeStat);
      if (a.contract && a.contract.title) row('Contract', `${a.contract.title}${a.contract.objective ? ' — ' + a.contract.objective : ''}`);
    }
    if (live.vehicle) {
      const v = live.vehicle;
      row('Ship', v.name);
      row('Speed', v.speed != null ? `${v.speed} m/s` : null);
      row('Hull · Shields', `${pct(v.health)} · ${pct(v.shields)}`);
      row('Fuel H₂ · QT', `${pct(v.hydrogen)} · ${pct(v.quantumFuel)}`);
      if (v.quantum && v.quantum.state === 'traveling') row('Quantum', `${v.quantum.destination || '…'}${v.quantum.etaSeconds != null ? ` in ${v.quantum.etaSeconds}s` : ''}`);
    }
    if (live.debug) row('Performance', [live.debug.fps != null ? `${live.debug.fps} fps` : null, live.debug.pingMs != null ? `${live.debug.pingMs} ms` : null, live.debug.shard].filter(Boolean).join(' · '));
    return h('div', null, rows);
  }

  renderEvents (st) {
    if (!st.events || !st.events.length) return null;
    return h('div', { style: { marginTop: 8 } },
      h('div', { className: 'd', style: { marginBottom: 4 } }, 'Recent'),
      st.events.slice(-8).reverse().map((e, i) => h('div', { key: e.ts + i, className: 'd', style: { fontSize: 12 } },
        new Date(e.ts).toLocaleTimeString(), ' — ', (EVENT_TEXT[e.kind] || (() => e.kind))(e)))
    );
  }

  renderOptions (st) {
    return h('div', { style: { marginTop: 10 } },
      h('label', { style: { display: 'flex', gap: 8, alignItems: 'center', fontSize: 12.5, marginBottom: 6 } },
        h('input', { type: 'checkbox', checked: st.settings.journal, disabled: this.state.busy, onChange: (e) => this.act('/settings', { journal: e.target.checked }) }),
        'Keep a journal of telemetry events on this computer' + (st.historySince ? ` (since ${st.historySince}, kept until you delete it)` : ' (kept until you delete it)')),
      st.remoteAddress ? h('div', { className: 'st-note' }, `Reading telemetry from ${st.settings.address}, not this computer. The game does not encrypt this connection: anyone on the network path can read the passphrase and your telemetry.`) : null,
      h('details', null,
        h('summary', { className: 'd' }, 'Address'),
        h('div', { className: 'st-row', style: { marginTop: 6 } },
          h('input', {
            value: this.state.address,
            style: { flex: 1, background: 'var(--bg)', border: '1px solid var(--line)', color: 'var(--text)', borderRadius: 7, padding: '6px 8px' },
            onChange: (e) => this.setState({ address: e.target.value })
          }),
          h('button', { className: 'st-btn ghost', disabled: this.state.busy, onClick: () => this.act('/settings', { address: this.state.address }) }, 'Save'))
      ),
      h('div', { className: 'st-row', style: { marginTop: 8 } },
        h('button', { className: 'st-btn ghost', disabled: this.state.busy, onClick: () => this.act('/reconnect', {}) }, 'Reconnect'),
        h('button', { className: 'st-btn ghost', disabled: this.state.busy, title: 'Stop reading and forget the passphrase; your history stays', onClick: () => this.act('/stop', {}) }, 'Stop'),
        this.renderDelete(st, 'Stop and delete'))
    );
  }

  render () {
    const s = this.state;
    const st = s.status;
    let body;
    if (s.loading) body = h('div', { className: 'd' }, 'Checking…');
    else if (!st) body = null;
    else {
      const current = (st.steps.find((x) => x.current) || {}).id;
      const [label, tone] = STATE_TEXT[st.client.state] || [st.client.state, ''];
      body = h(React.Fragment, null,
        h('ol', { className: 'tm-steps', style: { margin: '6px 0 10px 18px', fontSize: 12.5 } },
          st.steps.map((x) => h('li', { key: x.id, style: { color: x.done ? 'var(--good)' : (x.current ? 'var(--text)' : 'var(--muted)'), fontWeight: x.current ? 600 : 400 } },
            (x.done ? '✓ ' : '') + x.title))),
        current === 'consent' ? this.renderConsent(st) : null,
        current === 'enable' ? this.renderEnable(st) : null,
        current === 'passphrase' ? this.renderPassphrase(st) : null,
        st.consent && current !== 'passphrase' && st.hasPassphrase
          ? h('div', { className: 'st-row', style: { justifyContent: 'space-between', margin: '4px 0 8px' } },
            h('span', { style: { color: tone ? `var(--${tone})` : 'var(--muted)', fontSize: 12 } }, label),
            st.client.message && st.client.state !== 'streaming' ? h('span', { className: 'd', style: { fontSize: 12 } }, st.client.message) : null)
          : null,
        st.consent && st.hasPassphrase ? this.renderLive(st) : null,
        st.consent ? this.renderEvents(st) : null,
        st.consent ? this.renderOptions(st) : null
      );
    }
    return h('div', { className: 'st-sec', id: 'settings-telemetry' },
      h('h3', null, 'Game telemetry'),
      h('div', { className: 'd' }, 'Live ship, character and contract data from Star Citizen Alpha 5.0 or later, read from the game on this computer.'),
      s.error ? h('div', { className: 'st-err' }, s.error) : null,
      body
    );
  }
}

/**
 * One-time dashboard prompt: shown until the player sets telemetry up or
 * says not now. Desktop only (the route answers 400 elsewhere → hidden).
 */
class TelemetryPrompt extends React.Component {
  constructor (props) {
    super(props);
    this.state = { show: false };
  }

  async componentDidMount () {
    try {
      const st = await call('?probe=0');
      if (st.prompt) this.setState({ show: true });
    } catch (_) { /* not available here */ }
  }

  async dismiss () {
    this.setState({ show: false });
    try { await call('/dismiss', { method: 'POST', body: '{}' }); } catch (_) {}
  }

  render () {
    if (!this.state.show) return null;
    return h('div', {
      className: 'tm-prompt',
      role: 'status',
      style: { position: 'fixed', right: 16, bottom: 16, zIndex: 40, maxWidth: 340, background: 'var(--panel, var(--bg))', border: '1px solid var(--line)', borderRadius: 10, padding: '12px 14px', boxShadow: '0 6px 24px rgba(0,0,0,.35)' }
    },
    h('strong', null, 'New in Star Citizen 5.0: game telemetry'),
    h('div', { className: 'd', style: { margin: '6px 0 10px', fontSize: 12.5 } },
      'Let GoonCitizen read your ship, vitals, location and contract live from the game. Its events are shared only if you share your logs. Setup takes a minute.'),
    h('div', { className: 'st-row' },
      h('button', { className: 'st-btn', onClick: () => { this.setState({ show: false }); if (this.props.onSetup) this.props.onSetup(); } }, 'Set up'),
      h('button', { className: 'st-btn ghost', onClick: () => this.dismiss() }, 'Not now'))
    );
  }
}

module.exports = TelemetrySetup;
module.exports.TelemetryPrompt = TelemetryPrompt;
module.exports.STATE_TEXT = STATE_TEXT;
module.exports.EVENT_TEXT = EVENT_TEXT;
