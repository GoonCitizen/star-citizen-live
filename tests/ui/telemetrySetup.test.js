'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');

require('../helpers/installReactStub');
const { textOf } = require('../helpers/reactTree');
const TelemetrySetup = require('../../components/TelemetrySetup');
const { setupSteps } = require('../../functions/scTelemetryConfig');

function status (over = {}) {
  const s = Object.assign({
    consent: false,
    hasPassphrase: false,
    listening: false,
    remoteAddress: false,
    settings: { address: '127.0.0.1:2942', journal: true },
    client: { state: 'idle' },
    channels: [],
    live: null,
    events: []
  }, over);
  s.steps = setupSteps({ consent: s.consent, serviceSeen: s.listening, hasPassphrase: s.hasPassphrase, clientState: s.client.state });
  return s;
}

function render (st) {
  const p = new TelemetrySetup({});
  p.state.loading = false;
  p.state.status = st;
  return textOf(p.render());
}

describe('TelemetrySetup walkthrough', () => {
  it('starts with the disclosure: what, where it stays, limits, unofficial', () => {
    const text = render(status());
    assert.ok(text.includes('Game telemetry'));
    assert.ok(text.includes('Shared like your Game.log events'));
    assert.ok(text.includes('With log sharing off, nothing leaves this computer'));
    assert.ok(text.includes('Read-only'));
    assert.ok(text.includes('Unofficial and independent'));
    assert.ok(text.includes('Continue'));
  });

  it('keeps history until the player deletes it, and says so', () => {
    assert.ok(render(status()).includes('kept until you delete it'));
    const stopped = render(status({ historySince: '2026-12-21' }));
    assert.ok(stopped.includes('history since 2026-12-21 is still on this computer'));
    assert.ok(stopped.includes('Delete history'));
  });

  it('then explains where the switch is in the game', () => {
    const text = render(status({ consent: true }));
    assert.ok(text.includes('Comms, FOIP, VR & Head Tracking'));
    assert.ok(text.includes('Leave Game Telemetry Actions on No'));
    assert.ok(text.includes('Waiting for the game'));
  });

  it('asks for the passphrase and offers the one in user.cfg', () => {
    const text = render(status({
      consent: true,
      listening: true,
      channels: [{ channel: 'LIVE', dir: '/sc/LIVE', userCfg: { enabled: true, hasPassphrase: true } }]
    }));
    assert.ok(text.includes('Game Telemetry Passphrase'));
    assert.ok(text.includes('Use the passphrase in LIVE user.cfg'));
  });

  it('says when the game refused the passphrase', () => {
    const text = render(status({ consent: true, listening: true, hasPassphrase: true, client: { state: 'unauthenticated' } }));
    assert.ok(text.includes('refused the saved passphrase'));
  });

  it('shows live data and recent events once streaming', () => {
    const text = render(status({
      consent: true,
      listening: true,
      hasPassphrase: true,
      client: { state: 'streaming' },
      live: {
        game: { state: 'in_game', mode: 'SC_Default' },
        actor: { player: 'TestPilot', location: ['Stanton', 'Crusader'], jurisdiction: null, armistice: false, vitals: { health: 0.8, oxygen: 1 }, uec: 1500, crimeStat: 0, contract: null },
        vehicle: { name: 'Drake Cutter', speed: 120, health: 1, shields: 0.5, hydrogen: 0.9, quantumFuel: 0.4, quantum: { state: 'traveling', destination: 'ArcCorp', etaSeconds: 20 } },
        debug: null
      },
      events: [{ ts: new Date().toISOString(), kind: 'telemetry:quantum-start', destination: 'ArcCorp' }]
    }));
    assert.ok(text.includes('Receiving telemetry'));
    assert.ok(text.includes('Drake Cutter'));
    assert.ok(text.includes('Stanton › Crusader'));
    assert.ok(text.includes('Quantum travel to ArcCorp'));
    assert.ok(text.includes('Stop and delete'));
  });

  it('warns when reading from another computer', () => {
    const text = render(status({ consent: true, listening: true, hasPassphrase: true, remoteAddress: true, client: { state: 'streaming' } }));
    assert.ok(text.includes('does not encrypt'));
  });
});
