'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { decode, GrpcFrameParser, grpcFrame, encodeVarint } = require('../../functions/scTelemetryProto');
const { normalizePassphrase, parseAddress, isLoopbackHost } = require('../../functions/scTelemetryClient');
const cfg = require('../../functions/scTelemetryConfig');
const settingsStore = require('../../functions/settingsStore');
const { encode } = require('../helpers/scTelemetry');

const FRAME = {
  header: { sequence: 42, game_time_unix_ms: 1766200000000 },
  game: { state: 'in_game', menu_open: false, game_mode: 'SC_Default' },
  actor: {
    vitals: { health: { current: 80, max: 100 }, oxygen: { current: 1, max: 1 }, heart_rate: 72, intoxication_level: -1 },
    state: {
      locomotion: 'seated',
      crew_role: 'pilot',
      uec_balance: 123456,
      operator_mode: 'flight',
      crime_stat: 2,
      player_name: 'TestPilot',
      location: {
        hierarchy: [{ id: 'Stanton', display_name: 'Stanton' }, { id: 'Stanton2', display_name: 'Crusader' }],
        jurisdiction: { id: 'crusader', display_name: 'Crusader Industries' },
        armistice_zone: true
      },
      tracked_contract: { revision: 3, details: { contract_id: 'c-1', title: 'Deliver boxes', current_objective: { text: 'Deliver 3/5 boxes to Area18' }, objectives_completed: 1, objectives_total: 4 } }
    }
  },
  vehicle: {
    state: {
      name: 'RSI Aurora Mk I MR',
      class_name: 'RSI_Aurora_MR',
      type: 'spaceship',
      shields: { level: 0.5, faces: [1, 0.25] },
      health: 0.9,
      quantum_travel: { state: 'traveling', destination: { id: 'arc', display_name: 'ArcCorp' }, eta_seconds: 31, remaining_distance_m: 12345678901 }
    }
  },
  events: { events: [{ type: 'actor_spawn' }] }
};

describe('scTelemetryProto', () => {
  it('decodes a TelemetryStreamResponse with nested messages, enums and defaults', () => {
    const f = decode('TelemetryStreamResponse', encode('TelemetryStreamResponse', FRAME));
    assert.strictEqual(f.header.sequence, 42);
    assert.strictEqual(f.header.game_time_unix_ms, 1766200000000);
    assert.strictEqual(f.game.state, 'in_game');
    assert.strictEqual(f.game.menu_open, false);
    assert.strictEqual(f.game.debug, undefined, 'unset message stays undefined');
    assert.strictEqual(f.actor.state.player_name, 'TestPilot');
    assert.strictEqual(f.actor.state.operator_mode, 'flight');
    assert.strictEqual(f.actor.vitals.intoxication_level, -1, 'negative int32');
    assert.strictEqual(f.actor.vitals.hunger, undefined);
    assert.strictEqual(f.actor.state.seat_name, '', 'proto3 default for a plain string');
    assert.strictEqual(f.actor.state.location.hierarchy[1].display_name, 'Crusader');
    assert.strictEqual(f.actor.state.tracked_contract.details.current_objective.text, 'Deliver 3/5 boxes to Area18');
    assert.strictEqual(f.vehicle.state.quantum_travel.remaining_distance_m, 12345678901);
    assert.deepStrictEqual(f.vehicle.state.shields.faces, [1, 0.25]);
    assert.strictEqual(f.vehicle.state.health.toFixed(2), '0.90');
    assert.deepStrictEqual(f.events.events.map((e) => e.type), ['actor_spawn']);
    assert.strictEqual(f.weapons, undefined);
  });

  it('accepts packed repeated floats and skips unknown fields', () => {
    const shields = Buffer.concat([
      encode('VehicleShields', { level: 0.75, faces: [0.5, 0.5, 1, 1] }, { packed: true }),
      // unknown field 99 (varint) and 98 (length-delimited), as a later patch might add
      encodeVarint((99 << 3) | 0), encodeVarint(7),
      encodeVarint((98 << 3) | 2), encodeVarint(3), Buffer.from('abc')
    ]);
    const s = decode('VehicleShields', shields);
    assert.deepStrictEqual(s.faces, [0.5, 0.5, 1, 1]);
    assert.strictEqual(s.level, 0.75);
  });

  it('keeps unknown enum values numeric and large uint64 as strings', () => {
    const g = decode('GameFrame', encode('GameFrame', { state: 9 }));
    assert.strictEqual(g.state, 9);
    const h = decode('FrameHeader', encode('FrameHeader', { sequence: 2n ** 63n }));
    assert.strictEqual(h.sequence, '9223372036854775808');
  });

  it('frames gRPC messages and parses them back across chunk boundaries', () => {
    const a = encode('FrameHeader', { sequence: 1 });
    const b = encode('FrameHeader', { sequence: 2 });
    const wire = Buffer.concat([grpcFrame(a), grpcFrame(b)]);
    const p = new GrpcFrameParser();
    const out = [...p.push(wire.subarray(0, 3)), ...p.push(wire.subarray(3, 9)), ...p.push(wire.subarray(9))];
    assert.strictEqual(out.length, 2);
    assert.strictEqual(decode('FrameHeader', out[1]).sequence, 2);
    assert.deepStrictEqual(grpcFrame(), Buffer.alloc(5));
    assert.throws(() => new GrpcFrameParser().push(Buffer.from([1, 0, 0, 0, 0])), /compressed/);
  });
});

describe('scTelemetryClient helpers', () => {
  it('validates passphrases as the service documents', () => {
    assert.strictEqual(normalizePassphrase('  MySecret123 '), 'MySecret123');
    assert.strictEqual(normalizePassphrase(''), null);
    assert.strictEqual(normalizePassphrase('x'.repeat(129)), null);
    assert.strictEqual(normalizePassphrase('tab\there'), null);
    assert.strictEqual(normalizePassphrase('ünïcode'), null);
  });

  it('parses addresses and recognizes loopback', () => {
    assert.deepStrictEqual(parseAddress(''), { host: '127.0.0.1', port: 2942 });
    assert.deepStrictEqual(parseAddress('192.168.1.5:3000'), { host: '192.168.1.5', port: 3000 });
    assert.deepStrictEqual(parseAddress('[::1]:2942'), { host: '::1', port: 2942 });
    assert.throws(() => parseAddress('host:80'), /1024/);
    assert.ok(isLoopbackHost('127.0.0.1'));
    assert.ok(!isLoopbackHost('192.168.1.5'));
  });
});

describe('scTelemetryConfig', () => {
  it('reads the telemetry console variables from user.cfg (read-only)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-tel-'));
    const text = [
      '-- my settings',
      'g_language = english',
      'server.game.telemetry.enabled = 1',
      'Server.Game.Telemetry.Passphrase = MySecret123',
      'server.game.telemetry.debug.displayinfo 1 ; console form',
      'grpc.client.server.port = 2950'
    ].join('\r\n');
    fs.writeFileSync(path.join(dir, 'user.cfg'), text);
    const c = cfg.readUserCfgTelemetry(dir);
    assert.strictEqual(c.enabled, true);
    assert.strictEqual(c.passphrase, 'MySecret123');
    assert.strictEqual(c.debug, true);
    assert.strictEqual(c.actions, null);
    assert.strictEqual(c.port, 2950);
    assert.strictEqual(cfg.publicUserCfg(c).passphrase, undefined, 'never sent to clients');
    assert.strictEqual(cfg.publicUserCfg(c).hasPassphrase, true);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'user.cfg'), 'utf8'), text, 'user.cfg untouched');
    assert.strictEqual(cfg.readUserCfgTelemetry(path.join(dir, 'missing')).exists, false);
  });

  it('stores the passphrase 0600 outside the Fabric Store and clears it', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-tel-'));
    assert.strictEqual(cfg.writePassphrase(dir, 'MySecret123'), true);
    assert.strictEqual(cfg.readPassphrase(dir), 'MySecret123');
    if (process.platform !== 'win32') {
      assert.strictEqual(fs.statSync(path.join(dir, cfg.SECRETS_FILE)).mode & 0o777, 0o600);
    }
    assert.throws(() => cfg.writePassphrase(dir, 'bad\u0001'), /printable/);
    assert.strictEqual(cfg.writePassphrase(dir, null), false);
    assert.strictEqual(cfg.readPassphrase(dir), null);
  });

  it('sanitizes the telemetry setting and checks consent against the disclosure version', () => {
    const s = cfg.sanitizeTelemetrySettings({ acceptedAt: 'nope', address: 'bad address!', journal: 0, passphrase: 'leak' });
    assert.deepStrictEqual(s, { acceptedAt: null, disclosureVersion: null, address: '127.0.0.1:2942', journal: true, promptDismissedAt: null });
    assert.strictEqual(cfg.sanitizeTelemetrySettings({ journal: false }).journal, false);
    assert.ok(!cfg.hasConsent({ acceptedAt: new Date().toISOString(), disclosureVersion: cfg.DISCLOSURE_VERSION - 1 }));
    assert.ok(cfg.hasConsent({ acceptedAt: new Date().toISOString(), disclosureVersion: cfg.DISCLOSURE_VERSION }));
    assert.ok(settingsStore.ALLOWED_KEYS.includes('telemetry'));
  });

  it('marks the first unfinished walkthrough step current', () => {
    const steps = cfg.setupSteps({ consent: true, serviceSeen: false, hasPassphrase: true, clientState: 'waiting' });
    assert.deepStrictEqual(steps.map((s) => [s.id, s.done, s.current]), [
      ['consent', true, false],
      ['enable', false, true],
      ['passphrase', true, false],
      ['connect', false, false]
    ]);
    const refused = cfg.setupSteps({ consent: true, serviceSeen: true, hasPassphrase: true, clientState: 'unauthenticated' });
    assert.strictEqual(refused.find((s) => s.current).id, 'passphrase');
    assert.ok(cfg.setupSteps({ consent: true, serviceSeen: true, hasPassphrase: true, clientState: 'streaming' }).every((s) => s.done));
  });
});

module.exports = { FRAME };
