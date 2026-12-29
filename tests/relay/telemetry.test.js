'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const { TelemetryClient } = require('../../functions/scTelemetryClient');
const TelemetryManager = require('../../services/TelemetryManager');
const LiveRelay = require('../../services/LiveRelay');
const { startMockService } = require('../helpers/scTelemetry');

const SERVICE_PATH = '/sc.game.telemetry.v1.GameTelemetryService/TelemetryStream';

function waitFor (fn, ms = 3000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      let v;
      try { v = fn(); } catch (_) {}
      if (v) return resolve(v);
      if (Date.now() - start > ms) return reject(new Error('timed out'));
      setTimeout(tick, 10);
    };
    tick();
  });
}

function frame (seq, over = {}) {
  return Object.assign({
    header: { sequence: seq, game_time_unix_ms: 1766200000000 + seq * 50 },
    game: { state: 'in_game', game_mode: 'SC_Default' },
    actor: {
      vitals: { health: { current: 100, max: 100 } },
      state: { locomotion: 'on_foot', uec_balance: 1000, player_name: 'TestPilot', location: { hierarchy: [{ id: 'Stanton', display_name: 'Stanton' }, { id: 'Area18', display_name: 'Area18' }] } }
    }
  }, over);
}

const SCRIPT = [
  frame(1, { events: { events: [{ type: 'actor_spawn' }] } }),
  frame(2, {
    actor: {
      vitals: { health: { current: 100, max: 100 } },
      state: {
        locomotion: 'seated',
        uec_balance: 1000,
        player_name: 'TestPilot',
        location: { hierarchy: [{ id: 'Stanton', display_name: 'Stanton' }, { id: 'Area18', display_name: 'Area18' }] },
        tracked_contract: { revision: 1, details: { contract_id: 'c1', title: 'Deliver boxes', objectives_total: 2 } }
      }
    },
    vehicle: { state: { name: 'Drake Cutter', class_name: 'DRAK_Cutter', quantum_travel: { state: 'idle' } } }
  }),
  frame(3, {
    actor: {
      vitals: { health: { current: 100, max: 100 } },
      state: {
        locomotion: 'seated',
        uec_balance: 1500,
        player_name: 'TestPilot',
        location: { hierarchy: [{ id: 'Stanton', display_name: 'Stanton' }, { id: 'Crusader', display_name: 'Crusader' }] },
        tracked_contract: { revision: 1 } // details only once per revision
      }
    },
    vehicle: { state: { name: 'Drake Cutter', quantum_travel: { state: 'traveling', destination: { id: 'ArcCorp', display_name: 'ArcCorp' }, eta_seconds: 20 } } }
  })
];

test('TelemetryClient streams frames with the Bearer passphrase', async () => {
  const mock = await startMockService({ passphrase: 'MySecret123', frames: SCRIPT });
  const client = new TelemetryClient({ address: mock.address, getPassphrase: () => 'MySecret123' });
  const frames = [];
  client.on('frame', (f) => frames.push(f));
  try {
    client.start();
    await waitFor(() => frames.length >= 3);
    assert.strictEqual(client.status.state, 'streaming');
    assert.deepStrictEqual(frames.map((f) => f.header.sequence), [1, 2, 3]);
    assert.strictEqual(frames[2].vehicle.state.quantum_travel.destination.display_name, 'ArcCorp');
    assert.strictEqual(mock.calls[0].path, SERVICE_PATH);
    assert.strictEqual(mock.calls[0].authorization, 'Bearer MySecret123');
    assert.strictEqual(mock.calls[0].contentType, 'application/grpc');
  } finally {
    client.stop();
    await mock.close();
  }
});

test('TelemetryClient stops on UNAUTHENTICATED and waits on UNAVAILABLE', async () => {
  const mock = await startMockService({ passphrase: 'right' });
  const client = new TelemetryClient({ address: mock.address, getPassphrase: () => 'wrong' });
  try {
    client.start();
    await waitFor(() => client.status.state === 'unauthenticated');
    const calls = mock.calls.length;
    await new Promise((r) => setTimeout(r, 1300));
    assert.strictEqual(mock.calls.length, calls, 'no retry with the refused passphrase');

    mock.setPassphrase(null);
    client.getPassphrase = () => 'right';
    client.start();
    await waitFor(() => client.status.state === 'waiting' && client.status.code === 14);
    assert.ok(client.status.retryInMs > 0);
  } finally {
    client.stop();
    await mock.close();
  }

  const none = new TelemetryClient({ getPassphrase: () => null });
  none.start();
  assert.strictEqual(none.status.state, 'no-passphrase');
});

test('TelemetryManager needs consent + passphrase, derives local events, journals, and revokes', async () => {
  const mock = await startMockService({ passphrase: 'MySecret123', frames: SCRIPT });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-telemetry-'));
  let stored = { address: mock.address };
  const tm = new TelemetryManager({
    settingsDir: dir,
    loadSettings: () => stored,
    saveSettings: (v) => { stored = v; }
  });
  try {
    tm.start();
    assert.strictEqual(tm.client, null, 'nothing runs before consent');
    assert.throws(() => tm.setPassphrase({ passphrase: 'MySecret123' }), /Agree/);
    let st = await tm.status({ probe: false });
    assert.strictEqual(st.prompt, true);
    assert.strictEqual(st.steps.find((s) => s.current).id, 'consent');

    tm.accept();
    assert.strictEqual(tm.client, null, 'still waiting for the passphrase');
    tm.setPassphrase({ passphrase: 'MySecret123' });
    await waitFor(() => tm.recent.some((e) => e.kind === 'telemetry:quantum-start'));

    const kinds = tm.recent.map((e) => e.kind);
    for (const k of ['telemetry:spawn', 'telemetry:vehicle-enter', 'telemetry:contract-tracked', 'telemetry:location', 'telemetry:uec', 'telemetry:quantum-start']) {
      assert.ok(kinds.includes(k), `${k} in ${kinds.join(', ')}`);
    }
    assert.ok(tm.recent.every((e) => e.source === 'telemetry'));
    assert.strictEqual(tm.recent.find((e) => e.kind === 'telemetry:uec').delta, 500);
    assert.strictEqual(tm.live.actor.contract.title, 'Deliver boxes', 'contract details kept across frames');
    assert.strictEqual(tm.live.vehicle.quantum.destination, 'ArcCorp');

    st = await tm.status({ probe: false });
    assert.strictEqual(st.client.state, 'streaming');
    assert.ok(st.steps.every((s) => s.done));
    assert.ok(!JSON.stringify(st).includes('MySecret123'), 'status never carries the passphrase');
    assert.ok(!JSON.stringify(stored).includes('MySecret123'), 'setting never carries the passphrase');

    const journal = tm.journal();
    assert.ok(journal.length >= 6);
    assert.ok(journal.some((e) => e.kind === 'telemetry:quantum-start'));

    tm.revoke();
    assert.strictEqual(tm.consent, false);
    assert.strictEqual(fs.existsSync(path.join(dir, 'telemetry')), false, 'journal deleted');
    assert.strictEqual(fs.existsSync(path.join(dir, 'telemetry.secrets.json')), false, 'passphrase forgotten');
    assert.strictEqual(tm.live, null);
  } finally {
    tm.stop();
    await mock.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function request (port, method, reqPath, payload) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: reqPath, headers: { 'Content-Type': 'application/json' } }, (res) => {
      let buf = '';
      res.on('data', (c) => { buf += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: buf ? JSON.parse(buf) : null }));
    });
    req.on('error', reject);
    if (payload) req.write(JSON.stringify(payload));
    req.end();
  });
}

test('LiveRelay telemetry walkthrough over HTTP', async () => {
  const mock = await startMockService({ passphrase: 'MySecret123', frames: SCRIPT });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-telemetry-http-'));
  const svc = new LiveRelay({
    port: 0,
    settingsDir: path.join(root, 'store'),
    logfile: path.join(root, 'missing.log'),
    missions: { enable: false },
    fabric: { enable: false },
    peers: []
  });
  await svc.start();
  const port = svc.server.address().port;
  const base = '/services/star-citizen/telemetry';
  try {
    let r = await request(port, 'GET', `${base}?probe=0`);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.consent, false);
    assert.strictEqual(r.body.prompt, true);

    r = await request(port, 'PUT', '/settings/telemetry', { value: { acceptedAt: new Date().toISOString(), disclosureVersion: 1 } });
    assert.strictEqual(r.status, 400, 'consent only through the walkthrough');

    r = await request(port, 'POST', `${base}/consent`, {});
    assert.strictEqual(r.status, 400);
    r = await request(port, 'POST', `${base}/consent`, { accept: true });
    assert.strictEqual(r.body.consent, true);

    r = await request(port, 'POST', `${base}/settings`, { address: mock.address });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    r = await request(port, 'POST', `${base}/passphrase`, { passphrase: '' });
    assert.strictEqual(r.status, 400);
    r = await request(port, 'POST', `${base}/passphrase`, { passphrase: 'MySecret123' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.hasPassphrase, true);

    await waitFor(() => svc.telemetryManager.live && svc.telemetryManager.live.vehicle);
    r = await request(port, 'GET', `${base}?probe=0`);
    assert.strictEqual(r.body.client.state, 'streaming');
    assert.ok(!JSON.stringify(r.body).includes('MySecret123'));

    r = await request(port, 'GET', `${base}/live`);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.state, 'streaming');
    assert.strictEqual(r.body.live.vehicle.name, 'Drake Cutter');
    assert.ok(r.body.ageMs >= 0);
    assert.ok(!JSON.stringify(r.body).includes('MySecret123'));

    r = await request(port, 'GET', `${base}/journal?limit=5`);
    assert.strictEqual(r.status, 200);
    assert.ok(r.body.data.length > 0 && r.body.data.length <= 5);

    r = await request(port, 'DELETE', base);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.consent, false);
    assert.strictEqual(r.body.hasPassphrase, false);
    assert.strictEqual(r.body.prompt, false, 'stays dismissed after Stop and delete');
  } finally {
    await svc.stop();
    await mock.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('telemetry routes are refused on hosted relays', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-telemetry-srv-'));
  const svc = new LiveRelay({ port: 0, mode: 'server', settingsDir: path.join(root, 'store'), missions: { enable: false }, fabric: { enable: false }, peers: [] });
  assert.strictEqual(svc.telemetryManager, null);
  fs.rmSync(root, { recursive: true, force: true });
});

test('telemetry events join the general store and the log-share uplink only when sharing is on', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-telemetry-share-'));
  const svc = new LiveRelay({
    port: 0,
    settingsDir: path.join(root, 'store'),
    logfile: path.join(root, 'missing.log'),
    missions: { enable: false },
    fabric: { enable: false },
    peers: []
  });
  await svc.start();
  try {
    svc._sessionHandle = 'TestPilot';
    svc._shareLogsGlobal = false;
    svc._startFabricFlush();
    const queued = () => svc._uplinkQueue.filter((e) => e.collection === 'telemetry');

    svc.telemetryManager.emit('event', { kind: 'telemetry:vehicle-enter', source: 'telemetry', ts: '2026-12-21T01:00:00.000Z', vehicle: 'Drake Cutter', className: 'DRAK_Cutter' });
    const rows = Object.values(svc.state.telemetry);
    assert.strictEqual(rows.length, 1, 'stored like any Game.log event');
    assert.strictEqual(rows[0].player, 'TestPilot');
    assert.strictEqual(rows[0].source, 'local');
    assert.strictEqual(svc._sessionCounts().telemetry, 1);
    assert.strictEqual(queued().length, 0, 'not shared while log sharing is off');

    svc._shareLogsGlobal = true;
    svc._identity = svc._identity || { pubkey: '02' + 'cd'.repeat(32) }; // sharing needs an unlocked identity
    svc.telemetryManager.emit('event', { kind: 'telemetry:quantum-start', source: 'telemetry', ts: '2026-12-21T01:01:00.000Z', vehicle: 'Drake Cutter', destination: 'ArcCorp', etaSeconds: 30, position: { x: 1 } });
    assert.strictEqual(queued().length, 1, 'shared once log sharing is on');
    assert.strictEqual(queued()[0].data.destination, 'ArcCorp');
    assert.ok(!('position' in queued()[0].data), 'only the shared fields travel');

    // A peer's telemetry row is ingested through the SCEventBatch path,
    // reduced to the shared fields, and never re-queued for gossip.
    const before = queued().length;
    const peer = '02' + 'ab'.repeat(32);
    const r = svc._ingestEvent(peer, 'telemetry', { kind: 'telemetry:death', timestamp: '2026-12-21T01:02:00Z', player: 'Wingman', vitals: { health: 0 } });
    assert.strictEqual(r.created, true);
    const theirs = svc.state.telemetry[r.id];
    assert.strictEqual(theirs.source, peer);
    assert.strictEqual(theirs.player, 'Wingman');
    assert.ok(!('vitals' in theirs));
    assert.strictEqual(queued().length, before);
    assert.throws(() => svc._ingestEvent(peer, 'telemetry', { kind: 'player:death', timestamp: '2026-12-21T01:02:00Z' }), /not a telemetry event/);
  } finally {
    await svc.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
