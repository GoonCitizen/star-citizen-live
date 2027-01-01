'use strict';

/**
 * Ships and Components in a real browser: from Fleets, from the main search,
 * sorting, following a fitting, and a phone. KNOWLEDGE_SHOTS=<dir> keeps screenshots.
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const path = require('path');

const { startSandbox, injectDesktopIdentity, gotoReady, waitForMainUI, waitForSelector, clickTab, clickByText, sleep } = require('../helpers/sandbox');
const { startLiveRelayForSandbox, stopLiveRelayForSandbox } = require('../helpers/liveRelaySandbox');

const STAR = '/services/star-citizen';

describe('Ships and Components', { timeout: 180000 }, () => {
  let ctx; let sandbox; let page; const errors = [];
  const shot = async (name) => {
    if (process.env.KNOWLEDGE_SHOTS) await page.screenshot({ path: path.join(process.env.KNOWLEDGE_SHOTS, `${name}.png`) });
  };
  const until = async (check, what) => {
    for (let i = 0; i < 80; i++) {
      if (await Promise.resolve(check()).catch(() => false)) return;
      await sleep(100);
    }
    assert.fail('timed out: ' + what);
  };
  const text = (selector) => page.$eval(selector, (el) => el.textContent);
  const firstRow = () => page.$eval('.kn-table tbody tr', (el) => Array.from(el.cells, (c) => c.innerText.replace(/\s+/g, ' ')));
  const search = async (query, first) => {
    await page.click('.app-search input', { clickCount: 3 });
    await page.keyboard.type(query);
    await until(async () => first.test(await text('.app-search-hit')), `${query} on top`);
  };

  before(async () => {
    ctx = await startLiveRelayForSandbox();
    const made = await (await fetch(`${ctx.origin}${STAR}/fleets`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Hauling wing', ships: [{ slug: 'drak-caterpillar', count: 1 }] })
    })).json();
    assert.ok(made.data, JSON.stringify(made));
    ctx.svc.telemetryManager.dismissPrompt();
    await fetch(`${ctx.origin}${STAR}/setup/skip`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    sandbox = await startSandbox();
    page = sandbox.browser;
    page.on('pageerror', (e) => { errors.push(e.message); if (process.env.KDEBUG) console.log('PAGEERR', e.stack); });
    await injectDesktopIdentity(page, ctx.identity.pubkey);
    await page.setViewport({ width: 1280, height: 820 });
    await gotoReady(page, ctx.origin + '/');
    assert.ok(await waitForMainUI(page, 25000));
  });
  after(async () => {
    if (sandbox) await sandbox.stop();
    await stopLiveRelayForSandbox(ctx);
  });

  it('answers with collections, rows, one record, and a clear no', async () => {
    const get = async (route) => { const res = await fetch(`${ctx.origin}${STAR}/knowledge${route}`); return [res.status, await res.json()]; };
    assert.deepStrictEqual((await get(''))[1].data.map((c) => c.collection), ['ships', 'components']);
    assert.ok((await get('/ships'))[1].data.records.length > 250);
    assert.strictEqual((await get('/ships/polaris'))[1].data.record.slug, 'rsi-polaris');
    assert.strictEqual((await get('/ships/nope'))[0], 404);
    assert.strictEqual((await get('/mining'))[0], 404);
  });

  it('opens from the Fleets page and sorts by cargo', async () => {
    assert.ok(await clickTab(page, 'Groups', '.header-nav button.tab'));
    assert.ok(await clickTab(page, 'Fleets', '.group-views button.tab'));
    assert.ok(await clickByText(page, 'Browse ships', 'a'));
    assert.ok(await waitForSelector(page, '.kn-table', 8000));
    await shot('ships');
    await page.evaluate(() => Array.from(document.querySelectorAll('.kn-table th button')).find((b) => /^Cargo/.test(b.textContent)).click());
    const [name, , , , cargo] = await firstRow();
    assert.ok(Number(cargo.replace(/\D/g, '')) >= 4000, `${name}: ${cargo}`);
    await page.focus('.kn-bar input[type=search]');
    await page.keyboard.type('drake heavy');
    await until(() => page.$$eval('.kn-table tbody tr', (rows) => rows.length > 0 && rows.length < 10 && rows.every((r) => /Drake/.test(r.textContent))), 'the filter');
  });

  it('follows a ship to a component and back', async () => {
    await page.evaluate(() => { window.location.hash = 'ships?id=rsi-polaris'; });
    await until(async () => /Polaris/.test(await text('.kn-head h1')), 'the ship');
    await shot('ship');
    assert.ok(await clickByText(page, 'CF-337 Panther Repeater', '.kn-fit a'));
    await until(async () => /CF-337 Panther Repeater/.test(await text('.kn-head h1')), 'the component');
    assert.match(await text('.kn'), /Damage per second[\s\S]*Comes with[\s\S]*Polaris/);
    await shot('component');
    await page.goBack();
    await until(async () => /^Polaris$/.test(await text('.kn-head h1')), 'the ship again');
  });

  it('is found from the main search, also when a ship is already open', async () => {
    await search('gladius', /^ShipGladius/);
    await shot('search');
    await page.$eval('.app-search-hit', (el) => el.click());
    await until(async () => /^Gladius$/.test(await text('.kn-head h1')), 'the other ship');
    await search('fr-86', /^ComponentFR-86/);
    await page.$eval('.app-search-hit', (el) => el.click());
    await until(async () => /^FR-86$/.test(await text('.kn-head h1')), 'the shield');
  });

  it('gives components the columns of their category', async () => {
    await page.evaluate(() => { window.location.hash = 'components'; });
    assert.ok(await waitForSelector(page, '.kn-bar select', 8000));
    await page.select('.kn-bar select', 'Shield generators');
    await until(async () => /Shield strength/.test(await text('.kn-table thead')), 'shield columns');
    await shot('components');
  });

  it('opens from a ship in a fleet', async () => {
    await page.evaluate(() => { window.location.hash = 'fleet'; });
    await until(() => clickByText(page, 'Hauling wing', '.fl-card'), 'the fleet');
    await until(() => page.$eval('.fl-ship .n a', (el) => (el.click(), true)), 'its ship');
    await until(async () => /Caterpillar/.test(await text('.kn-head h1')), 'the ship page');
  });

  it('fits a phone', async () => {
    await page.setViewport({ width: 390, height: 760 });
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(await wide() <= 0, 'ship page');
    await shot('ship-phone');
    await page.evaluate(() => { window.location.hash = 'ships'; });
    assert.ok(await waitForSelector(page, '.kn-table', 8000));
    assert.ok(await wide() <= 0, 'table');
    await shot('ships-phone');
    assert.deepStrictEqual(errors, []);
  });
});
