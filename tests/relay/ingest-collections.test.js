'use strict';

const test = require('node:test');
const assert = require('node:assert');

const LiveRelay = require('../../services/LiveRelay');

test('quantum and crimestat batches land in state', () => {
  const svc = new LiveRelay({
    port: 0,
    missions: { enable: false },
    fabric: { enable: false },
    discord: { enable: false },
    logfile: null
  });
  const quantum = svc._ingestEvent('peer', 'quantum', {
    kind: 'quantum:select',
    player: 'pilot',
    destination: 'Port Tressler',
    timestamp: '2026-12-01T00:00:00.000Z'
  });
  const crime = svc._ingestEvent('peer', 'crimestat', {
    kind: 'player:crimestat',
    player: 'pilot',
    rating: 2,
    timestamp: '2026-12-01T00:00:01.000Z'
  });
  assert.equal(quantum.created, true);
  assert.equal(crime.created, true);
  assert.equal(svc.state.quantum[quantum.id].destination, 'Port Tressler');
  assert.equal(svc.state.crimestat[crime.id].rating, 2);
  const again = svc._ingestEvent('peer', 'quantum', {
    kind: 'quantum:select',
    player: 'pilot',
    destination: 'Port Tressler',
    timestamp: '2026-12-01T00:00:00.000Z'
  });
  assert.equal(again.created, false);
  assert.equal(again.id, quantum.id);
});
