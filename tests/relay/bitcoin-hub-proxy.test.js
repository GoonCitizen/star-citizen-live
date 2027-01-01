'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('http');

const LiveRelay = require('../../services/LiveRelay');
const hubBitcoinProxy = require('../../functions/hubBitcoinProxy');
const { createIdentity } = require('../../functions/identity');

const BASE = '/services/star-citizen';

function request (port, method, reqPath, payload) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      method,
      path: reqPath,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' }
    }, (res) => {
      let buf = '';
      res.on('data', (c) => { buf += c; });
      res.on('end', () => {
        let body = null;
        try { body = buf ? JSON.parse(buf) : null; } catch (_) { body = { raw: buf }; }
        resolve({ status: res.statusCode, body });
      });
    });
    req.on('error', reject);
    if (payload) req.write(JSON.stringify(payload));
    req.end();
  });
}

function startFakeHub (handler) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        let parsed = null;
        try { parsed = body ? JSON.parse(body) : null; } catch (_) { parsed = null; }
        Promise.resolve(handler(req, url, parsed, res)).catch((e) => {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: e.message }));
        });
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, port, origin: `http://127.0.0.1:${port}` });
    });
  });
}

test('hubBitcoinProxy.walletKeysFromIdentity: m/84\' + m/44\' of the account, null while locked', () => {
  const id = createIdentity({ network: 'regtest' });
  const keys = hubBitcoinProxy.walletKeysFromIdentity(id, 'regtest');
  assert.strictEqual(keys.segwitPath, "m/84'/1'/0'");
  assert.strictEqual(keys.standardPath, "m/44'/1'/0'");
  assert.notStrictEqual(keys.xpub, keys.standardXpub);
  const other = hubBitcoinProxy.walletKeysFromIdentity(Object.assign({}, id, { account: 1 }), 'regtest');
  assert.strictEqual(other.segwitPath, "m/84'/1'/1'");
  assert.notStrictEqual(other.xpub, keys.xpub);
  const main = hubBitcoinProxy.walletKeysFromIdentity(id, 'mainnet');
  assert.strictEqual(main.segwitPath, "m/84'/0'/0'");
  assert.strictEqual(hubBitcoinProxy.walletKeysFromIdentity({ pubkey: id.pubkey }, 'regtest'), null);
  assert.strictEqual(hubBitcoinProxy.walletKeysFromIdentity(null, 'regtest'), null);
});

test('hubBitcoinProxy.deriveReceiveAddress: SegWit account xpub → bcrt1 on regtest', () => {
  const id = createIdentity({ network: 'regtest' });
  const keys = hubBitcoinProxy.walletKeysFromIdentity(id, 'regtest');
  const got = hubBitcoinProxy.deriveReceiveAddress(keys.xpub, 0, 'regtest');
  assert.ok(got);
  assert.match(got.address, /^bcrt1q/);
  assert.strictEqual(got.index, 0);
  const next = hubBitcoinProxy.deriveReceiveAddress(keys.xpub, 1, 'regtest');
  assert.notStrictEqual(next.address, got.address);
  assert.strictEqual(hubBitcoinProxy.deriveReceiveAddress('', 0, 'regtest'), null);
});

test('bitcoin.enable false → /bitcoin/* returns 503', async () => {
  const svc = new LiveRelay({
    port: 0,
    missions: { enable: false },
    fabric: { enable: false },
    bitcoin: { enable: false, hub: 'http://127.0.0.1:9' }
  });
  await svc.start();
  const port = svc.server.address().port;
  try {
    const res = await request(port, 'GET', `${BASE}/bitcoin/status`);
    assert.strictEqual(res.status, 503);
    assert.match(String(res.body.error || ''), /turned off/i);
  } finally {
    await svc.stop();
  }
});

test('bitcoin.enable true → status/wallet/receive/transactions/send via mock Hub', async () => {
  const id = createIdentity({ network: 'regtest' });
  const keys = hubBitcoinProxy.walletKeysFromIdentity(id, 'regtest');
  const xq = `xpub=${encodeURIComponent(keys.xpub)}&standardXpub=${encodeURIComponent(keys.standardXpub)}`;
  const fake = await startFakeHub((req, url, body, res) => {
    const json = (code, obj) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    if (req.method === 'OPTIONS' && url.pathname === '/') {
      return json(200, {
        '@type': 'ApplicationResourceContract',
        name: 'hub.fabric.pub',
        services: {
          peering: { endpointBasePath: '/services/peering' },
          faucet: {
            kind: 'BitcoinFaucet',
            source: 'beacon',
            network: 'regtest',
            endpointBasePath: '/services/bitcoin/faucet',
            method: 'POST',
            available: true,
            funded: true,
            balanceSats: 500000,
            maxAmountSats: 1000000,
            defaultAmountSats: 10000
          }
        }
      });
    }
    if (req.method === 'GET' && url.pathname === '/services/bitcoin') {
      return json(200, { available: true, status: 'ONLINE', network: 'regtest' });
    }
    if (req.method === 'GET' && url.pathname === '/services/bitcoin/xpub') {
      assert.strictEqual(url.searchParams.get('xpub'), keys.xpub);
      assert.strictEqual(url.searchParams.get('standardXpub'), keys.standardXpub);
      return json(200, { balanceSats: 12345, confirmedSats: 12345, unconfirmedSats: 0 });
    }
    if (req.method === 'GET' && url.pathname === '/services/bitcoin/xpub/transactions') {
      return json(200, {
        network: 'regtest',
        transactions: [{ txid: 'ab'.repeat(32), confirmations: 1, ourAmount: 0.0001 }]
      });
    }
    if (req.method === 'GET' && url.pathname === '/services/bitcoin/xpub/utxos') {
      assert.ok(url.searchParams.get('xpub'));
      return json(200, {
        network: 'regtest',
        utxos: [{ txid: 'ab'.repeat(32), vout: 0, amountSats: 12345 }]
      });
    }
    if (req.method === 'POST' && url.pathname === '/payments') {
      assert.ok(body && body.adminToken === 'test-admin');
      assert.ok(body.to);
      return json(200, { txid: 'cd'.repeat(32), amountSats: body.amountSats });
    }
    if (req.method === 'POST' && url.pathname === '/services/bitcoin/faucet') {
      assert.ok(body && body.address);
      return json(200, {
        status: 'success',
        network: 'regtest',
        source: 'beacon',
        faucet: {
          txid: 'ef'.repeat(32),
          destination: body.address,
          amountSats: body.amountSats || 10000
        }
      });
    }
    return json(404, { error: 'not found', path: url.pathname });
  });

  const svc = new LiveRelay({
    port: 0,
    missions: { enable: false },
    fabric: { enable: false },
    bitcoin: {
      enable: true,
      hub: fake.origin,
      network: 'regtest',
      adminToken: 'test-admin'
    }
  });
  await svc.start();
  const port = svc.server.address().port;
  try {
    const settings = await request(port, 'GET', '/settings');
    assert.strictEqual(settings.status, 200);
    assert.strictEqual(settings.body.runtime.bitcoin.enable, true);
    assert.strictEqual(settings.body.runtime.bitcoin.hub, fake.origin);

    const status = await request(port, 'GET', `${BASE}/bitcoin/status`);
    assert.strictEqual(status.status, 200);
    assert.strictEqual(status.body.data.status, 'ONLINE');

    const wallet = await request(port, 'GET',
      `${BASE}/bitcoin/wallet?${xq}`);
    assert.strictEqual(wallet.status, 200);
    assert.strictEqual(wallet.body.data.balanceSats, 12345);

    const recv = await request(port, 'GET',
      `${BASE}/bitcoin/receive?${xq}&index=0`);
    assert.strictEqual(recv.status, 200);
    assert.match(recv.body.data.address, /^bcrt1/);

    const txs = await request(port, 'GET',
      `${BASE}/bitcoin/transactions?${xq}`);
    assert.strictEqual(txs.status, 200);
    assert.strictEqual(txs.body.data.transactions.length, 1);

    const utxos = await request(port, 'GET',
      `${BASE}/bitcoin/utxos?${xq}`);
    assert.strictEqual(utxos.status, 200);
    assert.strictEqual(utxos.body.data.utxos.length, 1);
    assert.strictEqual(utxos.body.data.utxos[0].amountSats, 12345);

    const faucetDisc = await request(port, 'GET', `${BASE}/bitcoin/faucet`);
    assert.strictEqual(faucetDisc.status, 200);
    assert.strictEqual(faucetDisc.body.data.available, true);
    assert.strictEqual(faucetDisc.body.data.faucet.source, 'beacon');
    assert.strictEqual(faucetDisc.body.data.faucet.balanceSats, 500000);

    const faucetPull = await request(port, 'POST', `${BASE}/bitcoin/faucet`, {
      address: recv.body.data.address,
      amountSats: 2500
    });
    assert.strictEqual(faucetPull.status, 200);
    assert.ok(faucetPull.body.data.faucet.txid);

    const send = await request(port, 'POST', `${BASE}/bitcoin/send`, {
      to: recv.body.data.address,
      amountSats: 1000,
      xpub: keys.xpub
    });
    assert.strictEqual(send.status, 200);
    assert.ok(send.body.data.txid);
  } finally {
    await svc.stop();
    await new Promise((r) => fake.server.close(r));
  }
});

test('faucet discovery hidden when Hub OPTIONS omits faucet (signet/mainnet style)', async () => {
  const fake = await startFakeHub((req, url, _body, res) => {
    const json = (code, obj) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    if (req.method === 'OPTIONS' && url.pathname === '/') {
      return json(200, {
        '@type': 'ApplicationResourceContract',
        name: 'hub.fabric.pub',
        services: { peering: { endpointBasePath: '/services/peering' } }
      });
    }
    return json(404, { error: 'not found' });
  });

  const discovered = await hubBitcoinProxy.discoverFaucet({
    hub: fake.origin,
    network: 'regtest'
  });
  assert.strictEqual(discovered.available, false);
  assert.strictEqual(discovered.reason, 'faucet_not_advertised');

  const signet = await hubBitcoinProxy.discoverFaucet({
    hub: fake.origin,
    network: 'signet'
  });
  assert.strictEqual(signet.available, false);
  assert.strictEqual(signet.reason, 'network_not_regtest');

  await new Promise((r) => fake.server.close(r));
});

test('faucetFromOptionsDocument rejects mainnet advertisements', () => {
  assert.strictEqual(hubBitcoinProxy.faucetFromOptionsDocument({
    services: {
      faucet: {
        available: true,
        network: 'mainnet',
        endpointBasePath: '/services/bitcoin/faucet'
      }
    }
  }), null);
  assert.ok(hubBitcoinProxy.faucetFromOptionsDocument({
    services: {
      faucet: {
        available: true,
        network: 'regtest',
        endpointBasePath: '/services/bitcoin/faucet',
        balanceSats: 1
      }
    }
  }));
});
