'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');

const { shareableTelemetryEvent, telemetryUplinkRows, KINDS } = require('../../functions/telemetryShare');

describe('telemetryShare', () => {
  it('keeps only the shared fields', () => {
    const out = shareableTelemetryEvent({
      kind: 'telemetry:quantum-start',
      source: 'telemetry',
      ts: '2026-12-21T01:02:03.000Z',
      vehicle: 'Drake Cutter',
      destination: 'ArcCorp',
      etaSeconds: 42,
      position: { x: 1, y: 2, z: 3 },
      passphrase: 'secret',
      vitals: { health: 1 }
    }, { player: 'Neorion' });
    assert.deepStrictEqual(out, {
      kind: 'telemetry:quantum-start',
      timestamp: '2026-12-21T01:02:03.000Z',
      player: 'Neorion',
      vehicle: 'Drake Cutter',
      destination: 'ArcCorp',
      etaSeconds: 42
    });
  });

  it('keeps contracts, locations and numeric or text from/to', () => {
    const c = shareableTelemetryEvent({
      kind: 'telemetry:contract-update',
      timestamp: '2026-12-21T00:00:00Z',
      contract: { id: 'c1', title: 'Deliver boxes', completed: 1, total: 2, reward: 9000 }
    });
    assert.deepStrictEqual(c.contract, { id: 'c1', title: 'Deliver boxes', completed: 1, total: 2 });
    const u = shareableTelemetryEvent({ kind: 'telemetry:uec', timestamp: '2026-12-21T00:00:00Z', from: 1000, to: 1500, delta: 500 });
    assert.deepStrictEqual([u.from, u.to, u.delta], [1000, 1500, 500]);
    const l = shareableTelemetryEvent({ kind: 'telemetry:location', timestamp: '2026-12-21T00:00:00Z', location: ['Stanton', 'ArcCorp', 'Area18\u0000'] });
    assert.deepStrictEqual(l.location, ['Stanton', 'ArcCorp', 'Area18']);
  });

  it('refuses anything that is not a telemetry event', () => {
    assert.strictEqual(shareableTelemetryEvent({ kind: 'player:death', timestamp: '2026-12-21T00:00:00Z' }), null);
    assert.strictEqual(shareableTelemetryEvent({ kind: 'telemetry:death' }), null, 'needs a time');
    assert.strictEqual(shareableTelemetryEvent(null), null);
    assert.ok(KINDS.has('telemetry:downed'));
  });

  it('builds bounded uplink rows', () => {
    const events = [];
    for (let i = 0; i < 5; i++) events.push({ kind: 'telemetry:spawn', ts: new Date(Date.UTC(2026, 11, 21, 0, i)).toISOString() });
    events.push({ kind: 'nope', ts: '2026-12-21T00:00:00Z' });
    const rows = telemetryUplinkRows(events, { player: 'P', max: 3 });
    assert.strictEqual(rows.length, 3);
    assert.ok(rows.every((r) => r.collection === 'telemetry' && r.data.player === 'P'));
    assert.strictEqual(rows[2].data.timestamp, '2026-12-21T00:04:00.000Z');
  });
});
