'use strict';

/**
 * Home cockpit — what the game is sending right now (Star Citizen 5.0+
 * telemetry): ship, flight, navigation, pilot, contract, and systems.
 *
 * Display only. It reads `GET /services/star-citizen/telemetry/live` once a
 * second while the page is visible and never sends anything to the game.
 * Every card fits its share of the panel: container queries drop the `ck-opt`
 * rows when space is short, so nothing scrolls. With no live reading it shows
 * what to do next above its children (the Home feature list).
 * `only` shows a single card filling its own window (`components/PopOutCard.js`).
 */

const React = require('react');
const { visibleInterval } = require('../functions/visibleInterval');
const view = require('../functions/cockpitView');
const { CARDS, popOut, canPopOut } = require('../functions/popOutCards');
const { EVENT_TEXT } = require('./TelemetrySetup');

const URL_LIVE = '/services/star-citizen/telemetry/live';
const h = React.createElement;

const NOTICE = {
  loading: ['Looking for the game…', null, null],
  setup: ['Live cockpit',
    'See your ship, shields, fuel, vitals, and contract here while you fly. Needs Star Citizen 5.0 and a short setup; it only reads.',
    'Set up'],
  passphrase: ['The game needs its passphrase',
    'Copy the Game Telemetry Passphrase from the game options again; it changes when you regenerate it.',
    'Enter passphrase'],
  waiting: ['Waiting for Star Citizen',
    'The cockpit lights up when the game is running and you have loaded in.',
    'Telemetry settings'],
  menu: ['Connected to Star Citizen',
    'Load into the universe to see your ship and vitals.',
    'Telemetry settings'],
  unavailable: ['The live cockpit is in the desktop app',
    'It reads Star Citizen on the same computer, so a hosted site cannot show it.',
    null],
  signin: ['Sign in to see the live cockpit', null, null]
};

const CSS = `
  .ck{display:flex;flex-direction:column;gap:8px;min-height:0;height:100%}
  .ck-bar{display:flex;align-items:center;gap:8px;flex:none;min-width:0;font-size:12px;color:var(--muted);white-space:nowrap;padding-left:4px}
  .ck-dot{width:8px;height:8px;border-radius:50%;background:var(--raw);flex:none}
  .ck-dot.live{background:var(--good);box-shadow:0 0 0 3px rgba(63,185,80,.2)}
  .ck-dot.stale{background:var(--warn)}
  .ck-bar b{color:var(--text)}
  .ck-bar .ck-grow{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}
  .ck-body{flex:1 1 0;min-height:0;position:relative;container-type:size;container-name:cockpit}
  .ck-grid{display:grid;height:100%;gap:10px;grid-template-columns:repeat(3,minmax(0,1fr));grid-template-rows:repeat(2,minmax(0,1fr))}
  .ck.stale .ck-grid{opacity:.5}
  .ck-card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:10px 12px;min-width:0;min-height:0;
    overflow:hidden;display:flex;flex-direction:column;gap:7px;container-type:inline-size}
  .ck-card h3{margin:0;font-size:11.5px;font-weight:600;color:var(--muted);display:flex;gap:8px;align-items:center;flex:none;min-width:0}
  .ck-card h3 .ck-tag{margin-left:auto}
  .ck-tag{font-size:11px;line-height:15px;font-weight:600;padding:1px 7px;border-radius:5px;background:var(--panel2);color:var(--text);white-space:nowrap}
  .ck-tag.warn{background:rgba(210,153,34,.18);color:var(--warn)}
  .ck-tag.bad{background:rgba(248,81,73,.18);color:var(--kill)}
  .ck-tag.good{background:rgba(63,185,80,.15);color:var(--good)}
  .ck-pop{margin:-2px -4px -2px auto;padding:0;width:21px;height:21px;flex:none;border:none;border-radius:5px;background:none;color:var(--muted);
    font-size:13px;line-height:21px;cursor:pointer}
  .ck-tag + .ck-pop{margin-left:0}
  .ck-pop:hover,.ck-pop:focus-visible{background:var(--panel2);color:var(--text)}
  .ck-name{font-size:15px;font-weight:650;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:none}
  .ck-text{font-size:12.5px;color:var(--muted);line-height:1.4;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;flex:none}
  .ck-off{margin:auto;color:var(--muted);font-size:12.5px;text-align:center}
  .ck-ship{display:flex;gap:12px;flex:1;min-height:0;align-items:center}
  .ck-ship svg{height:100%;max-height:190px;max-width:55%;flex:0 1 auto;min-width:0}
  .ck-ship .ck-side{flex:1;min-width:0;display:flex;flex-direction:column;gap:7px}
  .ck-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px 10px;flex:none}
  .ck-stat{min-width:0}
  .ck-stat span{display:block;font-size:11px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .ck-stat b{font-size:14px;font-weight:650;font-variant-numeric:tabular-nums;white-space:nowrap}
  .ck-big{font-size:28px;font-weight:650;line-height:1.05;font-variant-numeric:tabular-nums;white-space:nowrap;flex:none}
  .ck-big small{font-size:12px;font-weight:500;color:var(--muted);margin-left:4px}
  .ck-meter{display:grid;grid-template-columns:62px minmax(0,1fr) 38px;gap:8px;align-items:center;font-size:12px;color:var(--muted);flex:none}
  .ck-meter b{color:var(--text);text-align:right;font-weight:600;font-variant-numeric:tabular-nums}
  .ck-track{height:6px;border-radius:4px;background:var(--panel2);overflow:hidden}
  .ck-track i{display:block;height:100%;border-radius:4px;background:var(--accent)}
  .ck-meter.ck-mid .ck-track i{background:var(--warn)}
  .ck-meter.ck-low .ck-track i{background:var(--kill)}
  .ck-meter.ck-mid b{color:var(--warn)}
  .ck-meter.ck-low b{color:var(--kill)}
  .ck-side .ck-meter{grid-template-columns:minmax(0,1fr) auto;gap:3px 6px}
  .ck-side .ck-track{grid-column:1 / -1;grid-row:2}
  .ck-chips{display:flex;flex-wrap:wrap;gap:5px;min-height:0;overflow:hidden;flex:none;max-height:39px}
  .ck-events{position:absolute;right:0;top:0;z-index:3;width:min(420px,100%);max-height:100%;overflow:auto;background:var(--panel);
    border:1px solid var(--line);border-radius:10px;box-shadow:0 12px 32px rgba(0,0,0,.45);padding:6px 0}
  .ck-events div{display:flex;gap:10px;padding:5px 12px;font-size:12.5px}
  .ck-events time{color:var(--muted);flex:none;font-variant-numeric:tabular-nums}
  .ck-notice{display:flex;align-items:center;gap:14px;flex:none;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:12px 14px}
  .ck-notice div{flex:1;min-width:0}
  .ck-notice b{font-size:14px}
  .ck-notice p{margin:3px 0 0;color:var(--muted);font-size:12.5px;line-height:1.4}
  .ck-rest{flex:1 1 0;min-height:0;overflow:auto}
  @container (max-width:230px){
    .ck-stats{gap:5px 6px}
    .ck-stat b{font-size:12px}
  }
  /* A large window is often a second screen: readable from further away. */
  @container cockpit (min-width:1500px) and (min-height:620px){
    .ck-card > *{zoom:1.4}
  }
  @container cockpit (max-width:640px){
    .ck-grid{grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:repeat(3,minmax(0,1fr));gap:8px}
  }
  @container cockpit (max-height:440px){
    .ck-grid{gap:8px}
    .ck-card{padding:8px 10px;gap:5px}
    .ck-big{font-size:22px}
    .ck-opt{display:none}
    .ck-text{-webkit-line-clamp:1}
    .ck-chips{max-height:17px}
  }
  @container cockpit (max-height:300px){
    .ck-opt2{display:none}
  }
  /* One card has the whole window, so it keeps its rows for longer and grows. */
  .ck.one{gap:0}
  .ck.one .ck-bar{padding:4px 12px}
  .ck.one .ck-body{container-name:cockpit-one}
  .ck.one .ck-grid{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr)}
  @container cockpit-one (max-height:205px){
    .ck-card{padding:8px 10px;gap:5px}
    .ck-big{font-size:22px}
    .ck-opt{display:none}
    .ck-text{-webkit-line-clamp:1}
  }
  @container cockpit-one (max-height:165px){
    .ck-opt2{display:none}
  }
  @container cockpit-one (min-width:480px) and (min-height:340px){
    .ck-card > *{zoom:1.4}
  }
  @container cockpit-one (min-width:720px) and (min-height:500px){
    .ck-card > *{zoom:2}
  }
  @container cockpit (max-width:640px) and (max-height:560px){
    .ck-card{padding:8px 10px;gap:5px}
    .ck-opt,.ck-opt2{display:none}
    .ck-chips{max-height:17px}
  }
`;

function meter (name, value, extra) {
  return h('div', { className: `ck-meter ck-${view.level(value)}${extra ? ' ' + extra : ''}` },
    h('span', null, name),
    h('span', { className: 'ck-track' }, h('i', { style: { width: `${Math.round((value || 0) * 100)}%` } })),
    h('b', null, view.percent(value)));
}

function stat (name, value, extra) {
  return h('div', { className: 'ck-stat' + (extra ? ' ' + extra : '') }, h('span', null, name), h('b', null, value));
}

function tag (text, tone) { return h('span', { className: 'ck-tag' + (tone ? ' ' + tone : ''), key: text }, text); }

/** Arc of `sweep` degrees around `centre` (clockwise from the top) on the shield ring. */
function arcPath (centre, sweep, r) {
  const at = (deg) => {
    const a = (deg - 90) * Math.PI / 180;
    return `${(60 + r * Math.cos(a)).toFixed(2)} ${(60 + r * Math.sin(a)).toFixed(2)}`;
  };
  return `M ${at(centre - sweep / 2)} A ${r} ${r} 0 ${sweep > 180 ? 1 : 0} 1 ${at(centre + sweep / 2)}`;
}

const TONE = { ok: 'var(--accent)', mid: 'var(--warn)', low: 'var(--kill)', none: 'var(--line)' };

function shieldRing (vehicle) {
  const arcs = view.shieldArcs(vehicle.shieldFaces, vehicle.shields);
  const label = `Hull ${view.percent(vehicle.health)}` +
    arcs.map((a) => `, ${a.name.toLowerCase()} shield ${view.percent(a.value)}`).join('');
  return h('svg', { viewBox: '0 0 120 120', role: 'img', 'aria-label': label },
    h('title', null, label),
    ...arcs.map((a) => h('path', { key: a.name + 't', d: arcPath(a.centre, a.sweep, 52), fill: 'none', stroke: 'var(--panel2)', strokeWidth: 7 })),
    // The lit part shrinks towards the middle of its face as the shield drops.
    ...arcs.filter((a) => a.value > 0.005).map((a) => h('path', {
      key: a.name, d: arcPath(a.centre, a.sweep * a.value, 52), fill: 'none', stroke: TONE[view.level(a.value)], strokeWidth: 7
    })),
    // Four faces fit their numbers inside the ring; fewer are read from the meter.
    ...(arcs.length === 4 ? arcs.map((a) => {
      const rad = (a.centre - 90) * Math.PI / 180;
      return h('text', {
        key: a.name + 'n', x: 60 + 36 * Math.cos(rad), y: 63.5 + 37 * Math.sin(rad), textAnchor: 'middle', fontSize: 10, fill: 'var(--muted)'
      }, Math.round(a.value * 100));
    }) : []),
    h('text', { x: 60, y: 61, textAnchor: 'middle', fontSize: 16, fontWeight: 650, fill: vehicle.health !== null && vehicle.health <= 0.25 ? 'var(--kill)' : 'var(--text)' }, view.percent(vehicle.health)),
    h('text', { x: 60, y: 72, textAnchor: 'middle', fontSize: 9, fill: 'var(--muted)' }, 'hull'));
}

class Cockpit extends React.Component {
  constructor (props) {
    super(props);
    this.state = { status: null, blocked: null, at: 0, now: 0, showEvents: false };
    this._ticks = 0;
  }

  componentDidMount () {
    this.load();
    this._stop = visibleInterval(() => this.tick(), 1000);
  }

  componentWillUnmount () {
    this._unmounted = true;
    if (this._stop) this._stop();
  }

  /** Every second while the game is sending, every fifth otherwise. */
  tick () {
    this._ticks++;
    const s = this.state.status;
    if ((s && s.state === 'streaming') || this._ticks % 5 === 0) return this.load();
    if (s && s.live) this.setState({ now: Date.now() });
    return null;
  }

  async load () {
    if (this._loading) return;
    this._loading = true;
    try {
      const res = await fetch(URL_LIVE, { cache: 'no-store' });
      if (this._unmounted) return;
      if (res.ok) {
        const status = await res.json();
        const now = Date.now();
        if (!this._unmounted) this.setState({ status, blocked: null, at: now, now });
      } else if (res.status === 400 || res.status === 401) {
        this.setState({ status: null, blocked: res.status === 401 ? 'signin' : 'unavailable' });
      }
    } catch (_) {
      // The node is restarting: the last reading ages into "last seen".
      if (!this._unmounted) this.setState({ now: Date.now() });
    } finally {
      this._loading = false;
    }
  }

  renderNotice (mode) {
    const [title, text, button] = NOTICE[mode];
    return h('div', { className: 'ck' },
      h('div', { className: 'ck-notice', role: 'status' },
        h('div', null, h('b', null, title), text ? h('p', null, text) : null),
        button && this.props.onSetup ? h('button', { type: 'button', className: 'btn', onClick: this.props.onSetup }, button) : null),
      h('div', { className: 'ck-rest' }, this.props.children));
  }

  card (name, badge, ...children) {
    const { only } = this.props;
    return h('section', { className: 'ck-card', 'aria-label': name },
      // The window's own title bar already names a lone card.
      only && !badge ? null : h('h3', null, only ? null : name, badge || null,
        !only && canPopOut()
          ? h('button', {
            type: 'button',
            className: 'ck-pop',
            title: 'Pop out into its own window',
            'aria-label': `Pop out ${name}`,
            onClick: () => { popOut(name.toLowerCase()).catch(() => {}); }
          }, '⧉')
          : null),
      ...children);
  }

  renderOnly (live, mode, ageMs) {
    const { title } = CARDS[this.props.only];
    return h('div', { className: `ck one ${mode}` },
      mode === 'stale'
        ? h('div', { className: 'ck-bar' }, h('span', { className: 'ck-dot stale' }), h('b', null, `Last seen ${view.ago(ageMs)}`))
        : null,
      h('div', { className: 'ck-body' }, h('div', { className: 'ck-grid' }, this[`render${title}`](live))));
  }

  renderShip (live) {
    const v = live.vehicle;
    if (!v) {
      const on = live.actor && live.actor.locomotion;
      return this.card('Ship', null, h('div', { className: 'ck-off' }, on === 'eva' ? 'In open space, no ship' : 'Not at the controls of a ship'));
    }
    const mode = v.masterMode && v.masterMode !== 'unspecified'
      ? tag(v.masterMode === 'scm' ? 'SCM' : view.words(v.masterMode)) : null;
    return this.card('Ship', mode,
      h('div', { className: 'ck-name', title: v.name || undefined }, v.name || 'Unknown ship'),
      h('div', { className: 'ck-ship' },
        shieldRing(v),
        h('div', { className: 'ck-side' },
          v.shields === null ? stat('Shields', 'None') : meter('Shields', v.shields),
          meter('Hull', v.health),
          v.boost ? meter('Boost', v.boost.reserves, 'ck-opt2') : null)));
  }

  renderFlight (live) {
    const v = live.vehicle;
    if (!v) return this.card('Flight', null, h('div', { className: 'ck-off' }, 'No flight readings'));
    const badge = v.landed ? tag('Landed') : (v.boost && v.boost.engaged ? tag('Boosting', 'good') : null);
    return this.card('Flight', badge,
      h('div', { className: 'ck-big' }, view.whole(v.speed), h('small', null, 'm/s')),
      h('div', { className: 'ck-stats' },
        stat('Heading', view.heading(v.heading)),
        stat('Altitude', view.distance(v.altitude)),
        stat('G-force', v.gForce === null ? '—' : `${v.gForce.toFixed(1)} g`),
        v.altitude === null ? null : stat('Above ground', view.distance(v.terrainAltitude), 'ck-opt'),
        v.altitude === null || v.verticalSpeed === null ? null : stat('Climb', `${v.verticalSpeed > 0 ? '+' : ''}${view.whole(v.verticalSpeed)} m/s`, 'ck-opt')),
      meter('Hydrogen', v.hydrogen),
      v.quantumFuel === null ? null : meter('Quantum', v.quantumFuel));
  }

  renderNavigation (live) {
    const a = live.actor || {};
    const q = (live.vehicle && live.vehicle.quantum) || null;
    const place = a.location || [];
    const travelling = q && q.state === 'traveling';
    const busy = q && (travelling || q.destination || q.state === 'aligning' || q.state === 'cooldown');
    return this.card('Navigation', a.armistice ? tag('Armistice zone', 'good') : null,
      h('div', { className: 'ck-name', title: place.join(' › ') || undefined }, place.length ? place[place.length - 1] : 'Unknown location'),
      place.length > 1 ? h('div', { className: 'ck-text ck-opt' }, place.slice(0, -1).join(' › ')) : null,
      h('div', { className: 'ck-text' }, a.jurisdiction ? `${a.jurisdiction} jurisdiction` : 'No jurisdiction'),
      busy
        ? h('div', { className: 'ck-stats' },
          stat(q.destination ? 'Quantum to' : 'Quantum drive', q.destination ? h('span', { className: 'ck-dest', title: q.destination, style: { color: 'var(--text)', fontSize: 14 } }, q.destination) : view.words(q.state)),
          stat('Arrives in', view.duration(q.etaSeconds)),
          stat('Remaining', view.distance(q.remainingKm === null ? null : q.remainingKm * 1000)))
        : h('div', { className: 'ck-text ck-opt2' }, q ? 'No quantum destination set' : 'No quantum drive'),
      busy && !travelling ? meter('Spool', q.spool, 'ck-opt') : null,
      busy && !travelling ? meter('Calibrate', q.calibration, 'ck-opt') : null);
  }

  renderPilot (live) {
    const a = live.actor;
    if (!a) return this.card('Pilot', null, h('div', { className: 'ck-off' }, 'No pilot readings'));
    const v = a.vitals;
    const e = a.environment;
    return this.card('Pilot', a.crimeStat ? tag(`CrimeStat ${a.crimeStat}`, 'bad') : null,
      h('div', { className: 'ck-name' }, a.player || 'Pilot'),
      meter('Health', v.health),
      meter('Oxygen', v.oxygen),
      meter('Food', v.hunger, 'ck-opt2'),
      meter('Water', v.thirst, 'ck-opt2'),
      h('div', { className: 'ck-stats ck-opt' },
        stat('Heart rate', v.heartRate ? `${v.heartRate} bpm` : '—'),
        stat('Body', v.bodyTemperature === null ? '—' : `${v.bodyTemperature} °C`),
        e ? stat('Outside air', e.breathable ? 'Safe' : 'Unsafe') : null));
  }

  renderContract (live) {
    const a = live.actor;
    const c = a && a.contract;
    const funds = a && a.uec !== undefined && a.uec !== null ? tag(`${Number(a.uec).toLocaleString('en-US')} aUEC`) : null;
    if (!c) return this.card('Contract', funds, h('div', { className: 'ck-off' }, 'No contract tracked in the game'));
    const left = c.endsAt && live.gameTime ? (Date.parse(c.endsAt) - Date.parse(live.gameTime)) / 1000 : null;
    return this.card('Contract', funds,
      h('div', { className: 'ck-name', title: c.title || undefined }, c.title || 'Tracked contract'),
      c.giver ? h('div', { className: 'ck-text ck-opt' }, c.giver) : null,
      c.objective ? h('div', { className: 'ck-text', title: c.objective }, c.objective) : null,
      h('div', { className: 'ck-stats' },
        c.total ? stat('Objectives', `${c.completed || 0} of ${c.total}`) : null,
        left === null ? null : stat('Time left', left > 0 ? view.duration(left) : 'Expired')));
  }

  renderSystems (live) {
    const v = live.vehicle;
    const w = live.weapons;
    if (!v && !w) return this.card('Systems', null, h('div', { className: 'ck-off' }, 'No ship systems'));
    const lit = (v && v.warnings) || [];
    return this.card('Systems', v ? (lit.length ? tag(`${lit.length} warning${lit.length === 1 ? '' : 's'}`, lit[0].level === 'major' ? 'bad' : 'warn') : tag('All normal', 'good')) : null,
      lit.length
        ? h('div', { className: 'ck-chips', title: lit.map((x) => x.label).join(', ') }, lit.map((x) => tag(`⚠ ${x.label}`, x.level === 'major' ? 'bad' : 'warn')))
        : null,
      w
        ? h('div', { className: 'ck-stats' },
          stat('Ready to fire', `${w.ready} of ${w.count}`),
          ...w.countermeasures.map((c) => stat(c.type === 'decoy' ? 'Decoys' : (c.type === 'noise' ? 'Noise' : 'Countermeasures'), view.whole(c.amount))))
        : h('div', { className: 'ck-text' }, 'No weapons readings'),
      w && w.preset ? h('div', { className: 'ck-text ck-opt' }, `Weapon group: ${w.preset}`) : null);
  }

  renderEvents (events) {
    return h('div', { className: 'ck-events', role: 'region', 'aria-label': 'Recent game events' },
      events.length
        ? events.slice().reverse().map((e, i) => h('div', { key: `${e.ts}-${i}` },
          h('time', null, new Date(e.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })),
          h('span', null, EVENT_TEXT[e.kind] ? EVENT_TEXT[e.kind](e) : e.kind)))
        : h('div', null, 'Nothing has happened yet'));
  }

  render () {
    const { status, blocked, at, now, showEvents } = this.state;
    if (blocked) return this.renderNotice(blocked);
    const { mode, ageMs } = view.cockpitMode(status, now - at);
    if (mode !== 'live' && mode !== 'stale') return this.renderNotice(mode);
    const live = status.live;
    if (this.props.only) return this.renderOnly(live, mode, ageMs);
    const events = status.events || [];
    const debug = live.debug;
    return h('div', { className: `ck ${mode}` },
      h('div', { className: 'ck-bar' },
        h('span', { className: `ck-dot ${mode}` }),
        h('b', null, mode === 'live' ? 'Live' : `Last seen ${view.ago(ageMs)}`),
        h('span', { className: 'ck-grow' }, [
          live.game.menuOpen ? 'Menu open' : null,
          debug && debug.fps !== null ? `${Math.round(debug.fps)} fps` : null,
          debug && debug.serverFps !== null ? `server ${Math.round(debug.serverFps)} fps` : null,
          debug && debug.pingMs !== null ? `${debug.pingMs} ms ping` : null
        ].filter(Boolean).join(' · ')),
        h('button', {
          type: 'button',
          className: 'btn' + (showEvents ? ' on' : ''),
          'aria-expanded': showEvents ? 'true' : 'false',
          onClick: () => this.setState({ showEvents: !showEvents })
        }, 'Recent events'),
        this.props.onSetup
          ? h('button', { type: 'button', className: 'btn', onClick: this.props.onSetup }, 'Telemetry settings')
          : null),
      h('div', { className: 'ck-body' },
        h('div', { className: 'ck-grid' },
          this.renderShip(live), this.renderFlight(live), this.renderNavigation(live),
          this.renderPilot(live), this.renderContract(live), this.renderSystems(live)),
        showEvents ? this.renderEvents(events) : null));
  }
}

Cockpit.CSS = CSS;

module.exports = Cockpit;
