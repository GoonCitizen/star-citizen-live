'use strict';

/**
 * Every Fleets feature, reached through Groups, in a real browser.
 * Set FLEET_SHOTS=<dir> to keep screenshots.
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const path = require('path');

const { startSandbox, injectDesktopIdentity, gotoReady, waitForMainUI, waitForBodyText, waitForSelector } = require('../helpers/sandbox');
const { startLiveRelayForSandbox, stopLiveRelayForSandbox } = require('../helpers/liveRelaySandbox');
const { createIdentity } = require('../../functions/identity');
const { buildFleetShareObject } = require('../../functions/starjumpFleet');

const STAR = '/services/star-citizen';

describe('Fleets in Groups in the browser', { timeout: 180000 }, () => {
  let ctx; let sandbox; let page; let second; let fleetId; const errors = [];
  const shot = async (name) => {
    if (process.env.FLEET_SHOTS) await page.screenshot({ path: path.join(process.env.FLEET_SHOTS, `${name}.png`) });
  };
  const click = (selector, text) => page.evaluate((s, t) => {
    const el = Array.from(document.querySelectorAll(s)).find((b) => b.textContent.trim().includes(t));
    if (el) el.click();
    return !!el;
  }, selector, text);
  const until = async (check, what) => {
    for (let i = 0; i < 80; i++) {
      // A page that is navigating away throws; look again on the next one.
      if (await Promise.resolve(check()).catch(() => false)) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.fail('timed out: ' + what);
  };
  const fleet = async () => (await (await fetch(`${ctx.origin}${STAR}/fleets/${fleetId}`)).json()).data;
  const select = (label, value) => page.evaluate((l, v) => {
    const el = Array.from(document.querySelectorAll('.fl-wrap label')).find((x) => x.textContent.startsWith(l)).querySelector('select');
    el.value = v;
    el.dispatchEvent(new window.Event('change', { bubbles: true }));
  }, label, value);
  const tabs = () => page.$$eval('.header-nav button.tab', (els) => els.map((el) => el.textContent.trim()));

  before(async () => {
    ctx = await startLiveRelayForSandbox();
    const members = [createIdentity().pubkey];
    await ctx.svc.groupManager.createGroup({ name: 'First Wing', members, threshold: 1 }, ctx.identity.pubkey);
    second = await ctx.svc.groupManager.createGroup({ name: 'Second Wing', members, threshold: 1 }, ctx.identity.pubkey);
    sandbox = await startSandbox();
    page = sandbox.browser;
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => d.accept());
    await injectDesktopIdentity(page, ctx.identity.pubkey);
    ctx.svc.telemetryManager.dismissPrompt();
    await fetch(`${ctx.origin}${STAR}/setup/skip`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    await page.setViewport({ width: 1280, height: 820 });
    await gotoReady(page, `${ctx.origin}/#groups?id=${encodeURIComponent(second.id)}&tab=log`);
    assert.ok(await waitForMainUI(page, 25000));
  });
  after(async () => {
    if (sandbox) await sandbox.stop();
    await stopLiveRelayForSandbox(ctx);
  });

  it('switches to Fleets and back to the same group and tab', async () => {
    assert.ok(!(await tabs()).includes('Fleets'));
    const here = () => page.evaluate(() => {
      const on = document.querySelector('.gp-tab.on');
      const head = document.querySelector('.gp-head h2');
      return !!on && !!head && head.textContent === 'Second Wing' && on.textContent.startsWith('Log');
    });
    await until(here, 'the linked group opens');
    await shot('groups');
    for (const back of ['.group-views button', '.header-nav button.tab']) {
      await click('.group-views button', 'Fleets');
      assert.ok(await waitForSelector(page, '.fl-wrap', 5000));
      await click(back, 'Groups');
      await until(here, 'back to the same group through ' + back);
    }
  });

  it('creates, edits, filters, and shares a fleet', async () => {
    await click('.group-views button', 'Fleets');
    assert.ok(await waitForSelector(page, '.fl-wrap', 5000));
    await click('.fl-btn', 'New fleet');
    await until(async () => {
      const list = await (await fetch(`${ctx.origin}${STAR}/fleets?scope=mine`)).json();
      fleetId = list.data[0] && list.data[0].id;
      return !!fleetId;
    }, 'fleet created');
    assert.ok(await waitForSelector(page, '.fl-hit .fl-btn', 10000));
    await page.type('.fl-wrap input[placeholder="optional pilot handle"]', 'Alice');
    await click('.fl-hit .fl-btn', 'Add');
    await until(async () => (await fleet()).ships.length === 1, 'ship added');
    assert.strictEqual((await fleet()).ships[0].owner, 'Alice');
    assert.ok(await waitForSelector(page, '.fl-ship', 5000));
    await select('View', 'hull');
    assert.ok(await waitForBodyText(page, 'consolidated row', 5000));
    await select('View', 'none');
    await select('Visibility', 'groups');
    assert.ok(await waitForSelector(page, '.fl-groups label', 5000));
    await click('.fl-groups label', 'Second Wing');
    await until(() => page.evaluate(() => !Array.from(document.querySelectorAll('.fl-btn')).find((b) => b.textContent === 'Share now').disabled), 'share enabled');
    await shot('fleets');
    await click('.fl-btn', 'Share now');
    await until(async () => (await fleet()).groupIds.includes(second.id), 'fleet shared');
  });

  it('imports a file and keeps the page inside the window', async () => {
    const file = await page.$('.fl-wrap input[type=file]');
    await file.uploadFile(path.join(__dirname, '../fixtures/fleets/STARJUMP_FleetViewer-crescendo.json'));
    assert.ok(await waitForBodyText(page, /Imported/, 10000));
    const fits = await page.evaluate(() => {
      const box = document.querySelector('.fl-wrap').getBoundingClientRect();
      return document.documentElement.scrollHeight <= window.innerHeight && box.bottom <= window.innerHeight + 1 && box.height > 400;
    });
    assert.ok(fits, 'no page scrollbar');
    for (const scope of ['Mine', 'Shared', 'Public', 'All']) assert.ok(await click('.fl-chip', scope), scope);
  });

  it('opens a fleet by link, by old link, and from the group page', async () => {
    const opened = () => page.evaluate(() => /My fleet/.test((document.querySelector('.fl-card.on .title') || {}).textContent || ''));
    for (const name of ['fleet', 'fleets']) {
      await gotoReady(page, ctx.origin + '/docs-none');
      await gotoReady(page, `${ctx.origin}/#${name}?id=${encodeURIComponent(fleetId)}`);
      await until(opened, '#' + name);
    }
    // The sandbox has no network, so put the share in the group's log directly.
    ctx.svc.groupManager.ingestFleetShare(second.id,
      buildFleetShareObject(ctx.svc.registerStore.get('fleets', fleetId)), ctx.identity.pubkey);
    await gotoReady(page, `${ctx.origin}/groups/${encodeURIComponent(second.id)}`);
    await until(() => click('.gpage-member .gpage-btn', 'Open'), 'fleet listed on the group page');
    await until(opened, 'opened from the group page');
  });

  it('deletes a fleet, and stays available in Offline Mode', async () => {
    await until(() => click('.fl-btn:not([disabled])', 'Delete'), 'the fleet\'s buttons');
    assert.ok(await waitForBodyText(page, 'Fleet deleted', 10000));
    await page.evaluate(async () => {
      await fetch('/settings/offlineMode', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: true }) });
      localStorage.setItem('gooncitizen.offlineMode', '1');
    });
    await gotoReady(page, ctx.origin + '/');
    await until(async () => (await tabs()).includes('Fleets') && !(await tabs()).includes('Groups'), 'offline menu');
    await click('.header-nav button.tab', 'Fleets');
    assert.ok(await waitForSelector(page, '.fl-wrap', 5000));
    await shot('fleets-offline');
    assert.deepStrictEqual(errors, []);
  });
});
