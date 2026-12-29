'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');

const view = require('../../functions/cockpitView');
const { summarize } = require('../../services/TelemetryManager');
const { shareableTelemetryEvent } = require('../../functions/telemetryShare');

describe('cockpit wording', () => {
  it('formats readings and leaves gaps for missing ones', () => {
    assert.strictEqual(view.percent(0.456), '46%');
    assert.strictEqual(view.percent(null), '—');
    assert.strictEqual(view.distance(9500), '9,500 m');
    assert.strictEqual(view.distance(15230), '15.2 km');
    assert.strictEqual(view.distance(41.2e9), '41.2M km');
    assert.strictEqual(view.distance(null), '—');
    assert.strictEqual(view.duration(192), '3:12');
    assert.strictEqual(view.duration(3725), '1:02:05');
    assert.strictEqual(view.heading(359.7), '000° N');
    assert.strictEqual(view.heading(274), '274° W');
    assert.strictEqual(view.ago(12000), '12 s ago');
    assert.deepStrictEqual([0.25, 0.5, 0.51, null].map(view.level), ['low', 'mid', 'ok', 'none']);
  });

  it('places shield faces in the order the game sends them', () => {
    const four = view.shieldArcs([0.1, 0.2, 0.3, 0.4]);
    assert.deepStrictEqual(four.map((a) => [a.name, a.value, a.centre]),
      [['Front', 0.1, 0], ['Back', 0.2, 180], ['Left', 0.3, 270], ['Right', 0.4, 90]]);
    assert.deepStrictEqual(view.shieldArcs([1, 0.5]).map((a) => a.name), ['Front', 'Back']);
    assert.strictEqual(view.shieldArcs([0.7])[0].name, 'All round');
    assert.strictEqual(view.shieldArcs([], 0.6)[0].value, 0.6);
    assert.deepStrictEqual(view.shieldArcs([], null), []);
  });

  it('picks the panel from the telemetry state and its age', () => {
    const live = { actor: {}, vehicle: null };
    const mode = (s, elapsed) => view.cockpitMode(s, elapsed).mode;
    assert.strictEqual(mode(null), 'loading');
    assert.strictEqual(mode({ consent: false, live, ageMs: 0 }), 'setup');
    assert.strictEqual(mode({ consent: true, state: 'unauthenticated', live, ageMs: 0 }), 'passphrase');
    assert.strictEqual(mode({ consent: true, state: 'waiting', live: null, ageMs: null }), 'waiting');
    assert.strictEqual(mode({ consent: true, state: 'streaming', live: { actor: null, vehicle: null }, ageMs: 0 }), 'menu');
    assert.strictEqual(mode({ consent: true, state: 'streaming', live, ageMs: 100 }), 'live');
    assert.strictEqual(mode({ consent: true, state: 'streaming', live, ageMs: 100 }, 6000), 'stale');
    assert.strictEqual(mode({ consent: true, state: 'waiting', live, ageMs: 100 }), 'stale');
    assert.strictEqual(mode({ consent: true, state: 'waiting', live, ageMs: view.GONE_MS + 1 }), 'waiting');
  });
});

describe('live summary fields for the cockpit', () => {
  const vehicle = (over) => summarize({ vehicle: { state: Object.assign({ name: 'Ship' }, over) } }).vehicle;

  it('lists lit warnings, most urgent first, and skips normal or off systems', () => {
    const v = vehicle({ annunciators: { shld: 'minor_on', misl: 'major_flashing', pwr: 'nominal', qdrv: 'off', radr: 7 } });
    assert.deepStrictEqual(v.warnings, [
      { id: 'misl', label: 'Missile incoming', level: 'major', flashing: true },
      { id: 'shld', label: 'Shields', level: 'minor', flashing: false }
    ]);
    assert.deepStrictEqual(vehicle({}).warnings, []);
  });

  it('reports ground height and climb only near a planet', () => {
    const space = vehicle({ flight: { instruments: { speed: 1, radar_altitude: 0, vertical_speed_indicator: 0 } } });
    assert.strictEqual(space.terrainAltitude, null);
    assert.strictEqual(space.verticalSpeed, null);
    const low = vehicle({ flight: { instruments: { altitude: 900, radar_altitude: 40.4, vertical_speed_indicator: -3 } } });
    assert.strictEqual(low.terrainAltitude, 40);
    assert.strictEqual(low.verticalSpeed, -3);
  });

  it('never lets the new readings onto the uplink', () => {
    const shared = shareableTelemetryEvent({
      kind: 'telemetry:vehicle-enter', ts: new Date().toISOString(), source: 'telemetry', vehicle: 'Ship',
      shieldFaces: [1], warnings: [{ id: 'misl' }], environment: { breathable: true }, boost: {}, terrainAltitude: 5
    });
    for (const key of ['shieldFaces', 'warnings', 'environment', 'boost', 'terrainAltitude']) assert.ok(!(key in shared), key);
  });
});
