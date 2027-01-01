'use strict';

/**
 * Settings → Network and the live feed on Home, in a real browser.
 * Set NETWORK_SHOTS=<dir> to keep screenshots.
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const path = require('path');

const {
  startSandbox, injectDesktopIdentity, gotoReady, waitForMainUI, waitForBodyText, waitForSelector, openSettingsSection, clickByText, fillByPlaceholder, sleep
} = require('../helpers/sandbox');
const { startLiveRelayForSandbox, stopLiveRelayForSandbox } = require('../helpers/liveRelaySandbox');

const STAR = '/services/star-citizen';
const FEED = [
  { id: 'l1', ts: '2026-12-29T10:00:03Z', source: 'local', category: 'mission', label: 'mission', who: 'Me', body: 'Bounty accepted', raw: '<Bounty> raw line', hasRaw: true },
  { id: 'l2', ts: '2026-12-29T10:00:02Z', source: 'local', category: 'combat', label: 'death', who: 'Me', body: 'Died near Daymar' },
  { id: 'p1', ts: '2026-12-29T10:00:01Z', source: 'peer', category: 'mission', label: 'mission', who: 'Wingmate', body: 'Cargo run done' }
].concat(Array.from({ length: 60 }, (_, i) => ({ id: `x${i}`, ts: '2026-12-29T09:00:00Z', source: 'local', category: 'log', body: `older line ${i}` })));

describe('Network in Settings, live feed on Home', { timeout: 180000 }, () => {
  let ctx; let sandbox; let page; let group; const errors = [];
  const shot = async (name) => {
    if (process.env.NETWORK_SHOTS) await page.screenshot({ path: path.join(process.env.NETWORK_SHOTS, `${name}.png`) });
  };
  const until = async (check, what) => {
    for (let i = 0; i < 80; i++) {
      if (await Promise.resolve(check()).catch(() => false)) return;
      await sleep(100);
    }
    assert.fail('timed out: ' + what);
  };
  const count = (selector) => page.$$eval(selector, (els) => els.length);
  const text = (selector) => page.$eval(selector, (el) => el.textContent);
  const open = async (hash) => {
    await page.goto('about:blank');
    await gotoReady(page, `${ctx.origin}/${hash}`);
    assert.ok(await waitForMainUI(page, 25000));
  };
  const onPart = (label) => until(async () => (await text('.st-tab.on')) === label, `Settings → Network → ${label}`);
  const close = () => page.$eval('.st-x', (el) => el.click());
  const pageScrolls = () => page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight + 1);
  const chip = (row, label) => page.evaluate((r, l) => {
    const line = Array.from(document.querySelectorAll('.live-filters .slrow')).find((el) => el.querySelector('.flab') && el.querySelector('.flab').textContent === r);
    Array.from(line.querySelectorAll('.chip')).find((el) => el.textContent === l).click();
  }, row, label);

  before(async () => {
    ctx = await startLiveRelayForSandbox();
    group = await ctx.svc.groupManager.createGroup({ name: 'First Wing', members: [], threshold: 1 }, ctx.identity.pubkey);
    sandbox = await startSandbox();
    page = sandbox.browser;
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => d.accept());
    await injectDesktopIdentity(page, ctx.identity.pubkey);
    await page.evaluateOnNewDocument((items) => {
      const real = window.fetch.bind(window);
      window.fetch = async (url, opts) => {
        const res = await real(url, opts);
        if (!/\/star-citizen\/monitor/.test(String(url)) || !res.ok) return res;
        const body = await res.json();
        body.feed = Object.assign({}, body.feed, { items });
        return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
      };
    }, FEED);
    ctx.svc.telemetryManager.dismissPrompt();
    await fetch(`${ctx.origin}${STAR}/setup/skip`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    await page.setViewport({ width: 1280, height: 820 });
    await open('');
  });
  after(async () => {
    if (sandbox) await sandbox.stop();
    await stopLiveRelayForSandbox(ctx);
  });

  it('shows the feed on Home with its filters, raw lines, and My logs', async () => {
    const tabs = await page.$$eval('.header-nav button.tab', (els) => els.map((el) => el.textContent.trim()));
    assert.ok(!tabs.includes('Network'), tabs.join());
    await until(async () => (await count('.ck-rest .live-msg')) === 62, 'local events only at first');
    await shot('home-feed');
    await chip('from', 'All');
    await until(async () => (await count('.live-msg')) === 63, 'peers too');
    await chip('type', 'Missions');
    await until(async () => (await count('.live-msg')) === 2, 'missions only');
    await fillByPlaceholder(page, 'filter by keyword(s), comma-separated…', 'cargo');
    await until(async () => (await count('.live-msg')) === 1, 'keyword');
    await fillByPlaceholder(page, 'filter by keyword(s), comma-separated…', 'bounty');
    await until(() => clickByText(page, 'Raw log', '.live-msg .rawtog'), 'raw toggle');
    assert.ok(await waitForSelector(page, '.live-msg .rawline', 3000));
    assert.ok(await clickByText(page, 'My logs…', '.live-stream button'));
    assert.ok(await waitForBodyText(page, /Import logs/, 4000));
    await page.evaluate(() => document.querySelector('.gc-modal h2 .btn').click());
  });

  it('keeps every part of Network in Settings', async () => {
    assert.ok(await openSettingsSection(page, 'Network'));
    await onPart('Connection');
    for (const wanted of ['Advertise host', 'Announce open peer slots', 'Share logs to global', 'Allow LAN access']) assert.ok((await text('.st-content')).includes(wanted), wanted);
    await shot('settings-connection');
    assert.ok(await clickByText(page, 'Peers', '.st-tab'));
    assert.ok(await waitForSelector(page, '.st-content .pr-panel', 8000));
    assert.ok(await fillByPlaceholder(page, 'hub.fabric.pub:7777 or pubkey@host:port', '127.0.0.1:17777'));
    await until(() => page.evaluate(() => {
      const b = Array.from(document.querySelectorAll('.pr-btn')).find((el) => el.textContent.trim() === 'Add peer');
      if (b.disabled) return false;
      b.click();
      return true;
    }), 'Add peer is ready');
    await until(async () => /127\.0\.0\.1:17777/.test(await text('.pr-wrap')), 'the peer is listed');
    await shot('settings-peers');
    const sideways = await page.$eval('.st-content', (el) => el.scrollWidth - el.clientWidth);
    assert.ok(sideways <= 1, `Peers is cut off by ${sideways}px`);
    assert.strictEqual(await count('.st-tab'), 2, 'Messages needs Advanced mode');
    await clickByText(page, 'General', '.st-nav-item');
    await page.evaluate(() => Array.from(document.querySelectorAll('.st-sec label')).find((l) => /Enable advanced mode/.test(l.textContent)).querySelector('input').click());
    await clickByText(page, 'Network', '.st-nav-item');
    assert.ok(await clickByText(page, 'Messages', '.st-tab'));
    assert.ok(await waitForSelector(page, '.st-content .fm-panel', 8000));
    await shot('settings-messages');
    await close();
  });

  it('opens old links, and closing returns to the page behind', async () => {
    // One full load of each kind; the rest change the address in place.
    let loads = 1;
    const visit = (hash) => (loads-- > 0 ? open(hash) : page.evaluate((h) => { window.location.hash = h; }, hash));
    for (const [hash, part] of [['#network/peers', 'Peers'], ['#peers', 'Peers'], ['#network/settings', 'Connection'], ['#network/messages', 'Messages']]) {
      await visit(hash);
      await onPart(part);
      await close();
      await until(async () => (await count('.st-overlay')) === 0, 'closes');
    }
    loads = 1;
    for (const hash of ['#live', '#feed', '#network']) {
      await visit(hash);
      assert.ok(await waitForSelector(page, '.home-sheet.feed .live-stream', 8000), hash);
      assert.strictEqual(await page.evaluate(() => window.location.hash), '');
      await page.$eval('.home-sheet-close', (el) => el.click());
    }
    const address = `#groups?id=${encodeURIComponent(group.id)}&tab=log`;
    await open(address);
    await until(async () => /First Wing/.test(await text('.gp-head')), 'the group opens');
    for (let i = 0; i < 2; i++) { // The same link works twice.
      await page.evaluate(() => { window.location.hash = 'network/peers'; });
      await onPart('Peers');
      await close();
      assert.strictEqual(await page.evaluate(() => window.location.hash), address);
      assert.ok(/First Wing/.test(await text('.gp-head')));
    }
  });

  it('does not add a page scrollbar at any size', async () => {
    await open('#live');
    for (const [width, height] of [[1280, 820], [800, 600], [420, 800]]) {
      await page.setViewport({ width, height });
      await sleep(250);
      await shot(`feed-${width}`);
      assert.ok(!(await pageScrolls()), `${width}x${height}`);
      const list = await page.$eval('.live-msgs', (el) => el.clientHeight);
      assert.ok(list >= 120, `${width}x${height}: the list is ${list}px tall`);
    }
    await page.setViewport({ width: 1280, height: 820 });
  });

  it('keeps a local feed, and no Network section, in Offline Mode', async () => {
    await open('#network/peers');
    await onPart('Peers');
    await clickByText(page, 'General', '.st-nav-item');
    await page.click('[data-testid="settings-offline-mode"]');
    await until(async () => !(await page.$$eval('.st-nav-item', (els) => els.map((el) => el.textContent))).includes('Network'), 'Network leaves Settings');
    await close();
    await until(async () => (await count('.live-msg')) === 62, 'local events');
    assert.ok(!/Wingmate/.test(await text('.live-stream')));
    await shot('feed-offline');
    assert.deepStrictEqual(errors, []);
  });
});
