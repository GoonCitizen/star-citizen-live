'use strict';

/**
 * The personal balance in the identity flyout, and where the rest of the old
 * Wallet page went, in a real browser. The Hub's answers are stubbed.
 * Set WALLET_SHOTS=<dir> to keep screenshots.
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const path = require('path');

const { startSandbox, injectDesktopIdentity, gotoReady, waitForMainUI, waitForSelector, clickTab, clickByText, sleep } = require('../helpers/sandbox');
const { startLiveRelayForSandbox, stopLiveRelayForSandbox } = require('../helpers/liveRelaySandbox');
const { createIdentity } = require('../../functions/identity');

const STAR = '/services/star-citizen';

describe('Wallet around the app', { timeout: 180000 }, () => {
  let ctx; let sandbox; let page; const errors = [];
  const shot = async (name) => {
    if (process.env.WALLET_SHOTS) await page.screenshot({ path: path.join(process.env.WALLET_SHOTS, `${name}.png`) });
  };
  const until = async (check, what) => {
    for (let i = 0; i < 80; i++) {
      if (await Promise.resolve(check()).catch(() => false)) return;
      await sleep(100);
    }
    assert.fail('timed out: ' + what);
  };
  const text = (selector) => page.$eval(selector, (el) => el.textContent);
  const openFlyout = async () => {
    await page.$eval('button.idchip', (el) => el.click());
    assert.ok(await waitForSelector(page, '.id-flyout', 4000));
  };
  const post = async (url, body) => {
    const res = await fetch(`${ctx.origin}${STAR}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const json = await res.json();
    assert.ok(res.ok, `${url}: ${JSON.stringify(json)}`);
    return json.data;
  };

  before(async () => {
    ctx = await startLiveRelayForSandbox({ payouts: { enable: true, ledger: true, network: 'regtest' } });
    // The second vault has no address until its other signer unlocks.
    await ctx.svc.groupManager.createGroup({ name: 'First Wing', members: [], threshold: 1 }, ctx.identity.pubkey);
    await ctx.svc.groupManager.createGroup({ name: 'Second Wing', members: [createIdentity().pubkey], threshold: 1 }, ctx.identity.pubkey);
    const mission = await post('/missions', { title: 'Paid escort', reward: 900, authorities: [ctx.identity.pubkey] });
    await post(`/missions/${mission.id}/escrow`, { amountSats: 900, actor: ctx.identity.pubkey });
    await post('/missions', { title: 'Free patrol' });
    ctx.svc.telemetryManager.dismissPrompt();
    await post('/setup/skip', {});
    sandbox = await startSandbox();
    page = sandbox.browser;
    page.on('pageerror', (e) => errors.push(e.message));
    await injectDesktopIdentity(page, ctx.identity.pubkey);
    await page.evaluateOnNewDocument(() => {
      const { identity } = window.electronAPI;
      const get = identity.get;
      identity.get = async () => Object.assign(await get(), { wallet: { segwit: { xpub: 'xpub-segwit' }, standard: { xpub: 'xpub-standard' } } });
      const real = window.fetch.bind(window);
      window.balanceSats = 1234567;
      window.walletAsks = [];
      const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      window.fetch = async (url, opts) => {
        const [, route] = String(url).match(/\/star-citizen\/bitcoin\/(\w+)/) || [];
        if (!route) return real(url, opts);
        if (route === 'wallet') window.walletAsks.push(String(url));
        if (route === 'wallet' && window.balanceSats === null) return json({ error: 'Hub is not reachable' }, 502);
        return json({
          status: { data: { available: true, network: 'regtest' } },
          wallet: { data: { balanceSats: window.balanceSats } },
          receive: { data: { address: 'bcrt1qreceive', path: "m/84'/1'/0'/0/0" } },
          transactions: { data: { transactions: [{ txid: 'ab'.repeat(32), confirmations: 3, amountSats: 1234567 }] } }
        }[route] || {});
      };
    });
    await page.setViewport({ width: 1280, height: 820 });
    await gotoReady(page, ctx.origin + '/');
    assert.ok(await waitForMainUI(page, 25000));
  });
  after(async () => {
    if (sandbox) await sandbox.stop();
    await stopLiveRelayForSandbox(ctx);
  });

  it('shows the balance in the flyout and opens the personal wallet from it', async () => {
    await until(() => page.$eval('button.idchip', (el) => el.classList.contains('on')), 'the identity is unlocked');
    assert.strictEqual(await page.evaluate(() => window.walletAsks.length), 0, 'the Hub is not asked before the flyout opens');
    await openFlyout();
    await until(async () => /regtest.*1,234,567 sats/.test(await text('.id-wallet')), 'the balance');
    assert.match(await page.evaluate(() => window.walletAsks[0]), /xpub=xpub-segwit&standardXpub=xpub-standard/);
    await shot('flyout');
    const cut = await page.evaluate(() => Array.from(document.querySelectorAll('.id-flyout, .id-flyout *')).filter((el) => el.scrollWidth > el.clientWidth + 1 && el.clientWidth && !/INPUT|SELECT|OPTION/.test(el.tagName)).map((el) => el.className));
    assert.deepStrictEqual(cut, []);
    await page.$eval('.id-wallet', (el) => el.click());
    await until(async () => /1,234,567 sats/.test(await text('.wa-panel')), 'the wallet page');
    assert.ok(/bcrt1qreceive/.test(await text('.wa-panel')) && /Recent activity/.test(await text('.wa-panel')));
    assert.strictEqual(await page.evaluate(() => window.location.hash), '#wallet');
    assert.strictEqual(await page.$('.id-flyout'), null);
    await shot('wallet');
  });

  it('keeps the presence controls working on their shared rows', async () => {
    await openFlyout();
    await page.select('.id-flyout select', 'online');
    await until(() => page.$eval('button.idchip .id-dot', (el) => el.classList.contains('on')), 'online');
    await page.focus('.id-flyout .ff-inline input');
    await page.keyboard.type('On patrol');
    await page.keyboard.press('Enter');
    await until(async () => /On patrol/.test(await text('button.idchip')), 'the status text');
    await page.focus('.id-flyout .sp-wrap input');
    await page.keyboard.type('polaris');
    await until(() => page.$$eval('.id-flyout .sp-hit', (els) => els.length > 0 && els.every((el) => /Polaris/.test(el.textContent)) && (els[0].click(), true)), 'the ship is found');
    await until(() => page.$eval('.id-flyout .sp-wrap input', (el) => /Polaris · manual/.test(el.placeholder)), 'the ship is set');
    await shot('flyout-filled');
    await page.keyboard.press('Tab');
    await page.$eval('header h1', (el) => el.click());
    await until(async () => !(await page.$('.id-flyout')), 'closes');
  });

  it('has every group vault in Groups', async () => {
    assert.ok(await clickTab(page, 'Groups', '.header-nav button.tab'));
    assert.ok(await clickTab(page, 'Treasuries', '.group-views button.tab'));
    await until(() => page.$$eval('.wa-group-btc', (els) => els.length === 2 && /bcrt1p/.test(els[0].textContent) && /Waiting for 1 signer/.test(els[1].textContent)), 'both vaults');
    assert.ok(/First Wing/.test(await text('.wa-wrap')) && /Second Wing/.test(await text('.wa-wrap')));
    await shot('treasuries');
    await clickByText(page, 'Second Wing', 'a.wa-name');
    await until(async () => /Second Wing/.test(await text('.gp-head')) && /Wallet/.test(await text('.gp-tab.on')), 'its own Wallet tab');
  });

  it('has every escrow in Missions, from the wallet too', async () => {
    await page.evaluate(() => { window.location.hash = 'wallet'; });
    assert.ok(await waitForSelector(page, 'a[href="#missions?view=escrows"]', 8000));
    await page.$eval('a[href="#missions?view=escrows"]', (el) => el.click());
    await until(async () => /Payouts ledger/.test(await text('.mi-backend')), 'the payout status');
    const wrap = await text('.mi-wrap');
    assert.ok(/Escrows \(1\)/.test(wrap) && /Paid escort/.test(wrap) && !/Free patrol/.test(wrap));
    await shot('escrows');
    await clickByText(page, 'All (2)', '.mi-filter button');
    await until(async () => /Free patrol/.test(await text('.mi-wrap')), 'every mission again');
  });

  it('says so when the balance cannot be read, and fits a phone', async () => {
    await page.evaluate(() => { window.balanceSats = null; });
    await page.setViewport({ width: 390, height: 760 });
    await gotoReady(page, ctx.origin + '/?again');
    await page.evaluate(() => { window.balanceSats = null; });
    await until(() => page.$eval('button.idchip', (el) => el.classList.contains('on')), 'unlocked');
    await openFlyout();
    await until(async () => /Unavailable/.test(await text('.id-wallet')), 'unavailable');
    const box = await page.$eval('.id-flyout', (el) => { const r = el.getBoundingClientRect(); return [r.left, r.right, window.innerWidth]; });
    await shot('flyout-phone');
    assert.ok(box[0] >= 0 && box[1] <= box[2], box.join());
    assert.deepStrictEqual(errors, []);
  });
});
