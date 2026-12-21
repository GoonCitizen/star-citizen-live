'use strict';

/**
 * Bitcoin Core JSON-RPC client from configuration, for mission escrow payouts.
 *
 * `settings.payouts.rpc` may be:
 *   - a function `(method, params) => Promise<result>` (used as is),
 *   - a URL string `http://user:password@127.0.0.1:18443[/wallet/name]`,
 *   - an object `{ url, username, password, cookieFile, wallet }`; a
 *     `cookieFile` (bitcoind `.cookie`) is read on every call, so a restarted
 *     bitcoind is picked up.
 * Env `SC_PAYOUTS_RPC` supplies the URL form.
 */

const fs = require('fs');
const os = require('os');
const http = require('http');
const https = require('https');

/**
 * @param {Function|string|Object|null} config
 * @param {Object} [opts]
 * @param {number} [opts.timeoutMs=30000]
 * @returns {Function|null} `(method, params) => Promise<result>`, or null when unset
 */
function bitcoinRpcClient (config, opts = {}) {
  if (typeof config === 'function') return config;
  if (!config) return null;
  const cfg = typeof config === 'string' ? { url: config } : Object.assign({}, config);
  if (!cfg.url) throw new Error('payouts.rpc needs a url (http://user:password@host:port)');
  const url = new URL(cfg.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('payouts.rpc url must be http(s)');
  }
  const username = cfg.username != null ? String(cfg.username) : decodeURIComponent(url.username || '');
  const password = cfg.password != null ? String(cfg.password) : decodeURIComponent(url.password || '');
  const path = cfg.wallet
    ? `/wallet/${encodeURIComponent(cfg.wallet)}`
    : (url.pathname && url.pathname !== '/' ? url.pathname : '/');
  const timeoutMs = Number(opts.timeoutMs) || 30000;
  const transport = url.protocol === 'https:' ? https : http;
  let id = 0;

  const cookieFile = cfg.cookieFile ? String(cfg.cookieFile).replace(/^~(?=$|\/)/, os.homedir()) : null;
  const auth = () => {
    if (cookieFile) return fs.readFileSync(cookieFile, 'utf8').trim();
    if (username || password) return `${username}:${password}`;
    return null;
  };

  const rpc = (method, params) => new Promise((resolve, reject) => {
    let credentials;
    try { credentials = auth(); } catch (e) { return reject(new Error(`bitcoind cookie unreadable: ${e.message}`)); }
    const body = JSON.stringify({ jsonrpc: '1.0', id: ++id, method, params: params || [] });
    const headers = { 'Content-Type': 'text/plain', 'Content-Length': Buffer.byteLength(body) };
    if (credentials) headers.Authorization = 'Basic ' + Buffer.from(credentials).toString('base64');
    const req = transport.request({
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path,
      method: 'POST',
      headers
    }, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { buf += c; });
      res.on('end', () => {
        if (res.statusCode === 401) return reject(new Error('bitcoind refused the RPC credentials'));
        let json;
        try { json = JSON.parse(buf); } catch (_) {
          return reject(new Error(`bitcoind answered HTTP ${res.statusCode} without JSON`));
        }
        if (json.error) return reject(new Error(json.error.message || String(json.error)));
        resolve(json.result);
      });
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`bitcoind did not answer ${method} in ${timeoutMs} ms`)));
    req.on('error', (e) => reject(e.code === 'ECONNREFUSED'
      ? new Error(`bitcoind is not reachable at ${url.host}`)
      : e));
    req.end(body);
  });
  rpc.endpoint = `${url.protocol}//${url.host}${path}`;
  return rpc;
}

module.exports = { bitcoinRpcClient };
