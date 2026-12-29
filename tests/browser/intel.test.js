'use strict';

/**
 * Intel inside Map, location, and group pages, in a real browser.
 * Set INTEL_SHOTS=<dir> to keep screenshots.
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const path = require('path');

const { startSandbox, injectDesktopIdentity, gotoReady, waitForMainUI, waitForBodyText, waitForSelector } = require('../helpers/sandbox');
const { startLiveRelayForSandbox, stopLiveRelayForSandbox } = require('../helpers/liveRelaySandbox');
const { createIdentity } = require('../../functions/identity');

describe('Intel in the browser', { timeout: 180000 }, () => {
  let ctx; let sandbox; let page; let group; let bookmark; const errors = [];
  const shot = async (name) => {
    if (process.env.INTEL_SHOTS) await page.screenshot({ path: path.join(process.env.INTEL_SHOTS, `${name}.png`) });
  };
  const click = (selector, text) => page.evaluate((s, t) => {
    const el = Array.from(document.querySelectorAll(s)).find((b) => b.textContent.includes(t));
    if (el) el.click();
    return !!el;
  }, selector, text || '');
  const post = async (json) => {
    const res = await fetch(`${ctx.origin}/services/star-citizen/intel`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(json)
    });
    assert.strictEqual(res.status, 200);
    return (await res.json()).data;
  };

  before(async () => {
    ctx = await startLiveRelayForSandbox();
    group = await ctx.svc.groupManager.createGroup({ name: 'Test Wing', members: [createIdentity().pubkey], threshold: 1 }, ctx.identity.pubkey);
    bookmark = await post({ kind: 'bookmark', title: 'Quiet pad', location: 'area18' });
    sandbox = await startSandbox();
    page = sandbox.browser;
    page.on('pageerror', (e) => errors.push(e.message));
    await injectDesktopIdentity(page, ctx.identity.pubkey);
    ctx.svc.telemetryManager.dismissPrompt();
    await fetch(`${ctx.origin}/services/star-citizen/setup/skip`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    await page.setViewport({ width: 1280, height: 820 });
  });
  after(async () => {
    if (sandbox) await sandbox.stop();
    await stopLiveRelayForSandbox(ctx);
  });

  it('files a report on a location page, already filled in', async () => {
    await gotoReady(page, ctx.origin + '/locations/daymar');
    assert.ok(await waitForSelector(page, '.intel.scoped .intel-btn', 15000));
    await click('.intel.scoped .intel-btn', '+ Contact report');
    assert.ok(await waitForSelector(page, '.intel-form', 5000));
    await page.type('.intel-form input[placeholder^="e.g. Hammerhead"]', 'Pirates at the wreck');
    await click('.intel.scoped .intel-btn.primary', 'Add');
    assert.ok(await waitForBodyText(page, 'Contact report added', 10000));
    assert.ok(await waitForBodyText(page, 'threat MEDIUM', 5000));
    await shot('intel-location');
  });

  it('shows the threat on Map, with no Intel menu item', async () => {
    await gotoReady(page, ctx.origin + '/#map');
    assert.ok(await waitForMainUI(page, 25000));
    assert.ok(await waitForBodyText(page, 'Current threats', 10000));
    assert.ok(await waitForBodyText(page, '1 report', 10000));
    const tabs = await page.$$eval('.header-nav button.tab', (els) => els.map((el) => el.textContent.trim()));
    assert.ok(tabs.includes('Map') && !tabs.includes('Intel'), tabs.join());
    // GalaxyMap opens first; Stanton's own map carries the ring.
    await page.evaluate(() => {
      const input = document.querySelector('.mmap-search');
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, 'Daymar');
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
    await new Promise((resolve) => setTimeout(resolve, 800));
    // The threat list names Daymar as well; pick the search result.
    await page.evaluate(() => {
      const panel = Array.from(document.querySelectorAll('.mmap-panel')).find((el) => el.textContent.includes('Find a location'));
      Array.from(panel.querySelectorAll('.mmap-row')).find((el) => el.querySelector('.n').textContent === 'Daymar').click();
    });
    await click('.umap-btn', 'Zoom out');
    assert.ok(await waitForSelector(page, '.smap-threat', 10000));
    await shot('intel-map');
  });

  it('opens a record by link, from an old link, and goes back to the map', async () => {
    await page.evaluate((id) => { window.location.hash = 'map?view=intel&id=' + id; }, bookmark.id);
    assert.ok(await waitForSelector(page, '.intel-row.sel', 10000));
    await shot('intel-view');
    await click('.header-nav button.tab', 'Map');
    assert.ok(await waitForSelector(page, '.mmap-grid', 10000));
    await click('.mmap-view', 'Intel');
    assert.ok(await waitForBodyText(page, 'Threat board', 10000));
    await gotoReady(page, ctx.origin + '/');
    await gotoReady(page, ctx.origin + '/#intel?id=' + bookmark.id);
    assert.ok(await waitForSelector(page, '.intel-row.sel', 15000));
    assert.ok(await page.$eval('.header-nav button.tab.on', (el) => el.textContent === 'Map'));
  });

  it('adds a note to a group page and shares it there', async () => {
    await gotoReady(page, ctx.origin + '/groups/' + encodeURIComponent(group.id));
    assert.ok(await waitForSelector(page, '.intel.scoped .intel-btn', 15000));
    await click('.intel.scoped .intel-btn', '+ Intel note');
    assert.ok(await waitForSelector(page, '.intel-form textarea', 5000));
    await page.type('.intel-form textarea', 'Rally at the north pad');
    await click('.intel.scoped .intel-btn.primary', 'Add and share');
    assert.ok(await waitForSelector(page, '.intel.scoped .intel-row', 10000));
    assert.ok(await waitForBodyText(page, 'Press Re-share once it is', 5000));
    await shot('intel-group');
    const mine = ctx.svc.registerStore.all('intel').find((r) => r.body === 'Rally at the north pad');
    assert.strictEqual(mine.shareGroupId, group.id);
  });

  it('shows a contact what was reported about them', async () => {
    await post({ kind: 'report', title: 'Rammed a miner', subjects: '@Mallory' });
    const pubkey = createIdentity().pubkey;
    await page.evaluateOnNewDocument((key) => {
      const real = window.fetch.bind(window);
      // A peer's game handle comes from its presence; stand in for one.
      window.fetch = async (url, init) => {
        const res = await real(url, init);
        if (!String(url).endsWith('/contacts') || (init && init.method && init.method !== 'GET')) return res;
        const body = await res.json();
        body.data.push({
          actor: key.slice(2), aliases: [key.slice(2)], pubkey: key, name: 'Mallory', handle: null, scHandle: 'Mallory',
          sources: ['peer'], groups: [], online: false, standing: null, level: null, saved: false, noteCount: 0
        });
        return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
      };
    }, pubkey);
    await gotoReady(page, ctx.origin + '/');
    await gotoReady(page, ctx.origin + '/#contacts?id=' + pubkey);
    assert.ok(await waitForBodyText(page, 'Seen in the verse', 15000));
    assert.ok(await waitForBodyText(page, 'Rammed a miner', 10000));
    assert.ok(!await click('.contacts .intel-btn', '+ Bookmark'));
    await shot('intel-contact');
  });

  it('fits a phone and raises no page errors', async () => {
    await page.setViewport({ width: 390, height: 800 });
    await gotoReady(page, ctx.origin + '/#map?view=intel');
    assert.ok(await waitForBodyText(page, 'Hot spots', 15000));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    await shot('intel-phone');
    assert.deepStrictEqual(errors, []);
  });
});
