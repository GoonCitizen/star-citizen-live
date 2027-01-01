'use strict';

/** A configured peer whose connection drops is dialled again. */

const { it } = require('node:test');
const assert = require('node:assert/strict');
const FabricNetwork = require('../../services/FabricNetwork');

function setup (t, connections = {}, ids = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: 1e6 });
  const network = new FabricNetwork({ enable: false });
  const dialled = [];
  network.settings.peers = ['10.0.0.9:7777'];
  network._peer = { connections, _addressToId: ids, _upsertPeerRegistry () {}, _connect: (address) => dialled.push(address) };
  return { network, dialled };
}

it('spaces out tries at a peer that stays away, and starts over once it was back', (t) => {
  const { network, dialled } = setup(t);
  const run = (seconds) => { for (let i = 0; i < seconds / 20; i++) { network.redialPeers(); t.mock.timers.tick(20000); } };
  run(600);
  assert.equal(dialled.length, 7); // 0, 20, 60, 140, 260, 380, 500 s
  network._peer.connections['10.0.0.9:7777'] = {};
  run(20);
  assert.equal(dialled.length, 7);
  delete network._peer.connections['10.0.0.9:7777'];
  run(20);
  assert.equal(dialled.length, 8);
});

it('leaves a player alone who is connected from their side', (t) => {
  const { network, dialled } = setup(t, { '10.0.0.9:50123': {} }, { '10.0.0.9:7777': 'key', '10.0.0.9:50123': 'key' });
  network.redialPeers();
  assert.deepEqual(dialled, []);
});
