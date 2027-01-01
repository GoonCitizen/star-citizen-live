'use strict';

/**
 * The Calendar tab in a real browser. Run: `npm run test:browser`.
 * Set CALENDAR_SHOTS=<dir> to keep screenshots.
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const path = require('path');

const { startSandbox, injectDesktopIdentity, gotoReady, waitForMainUI, waitForBodyText, waitForSelector } = require('../helpers/sandbox');
const { startLiveRelayForSandbox, stopLiveRelayForSandbox } = require('../helpers/liveRelaySandbox');
const { createIdentity } = require('../../functions/identity');

describe('Calendar in the browser', { timeout: 180000 }, () => {
  let ctx; let sandbox; let page; const errors = [];
  const shot = async (name) => {
    if (process.env.CALENDAR_SHOTS) await page.screenshot({ path: path.join(process.env.CALENDAR_SHOTS, `${name}.png`) });
  };
  const click = (selector, text) => page.evaluate((s, t) => {
    const el = Array.from(document.querySelectorAll(s)).find((b) => b.textContent.includes(t));
    if (el) el.click();
    return !!el;
  }, selector, text || '');
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

  before(async () => {
    ctx = await startLiveRelayForSandbox();
    await ctx.svc.groupManager.createGroup({ name: 'Test Wing', members: [createIdentity().pubkey], threshold: 1 }, ctx.identity.pubkey);
    sandbox = await startSandbox();
    page = sandbox.browser;
    page.on('pageerror', (e) => errors.push(e.message));
    await injectDesktopIdentity(page, ctx.identity.pubkey);
    ctx.svc.telemetryManager.dismissPrompt();
    await fetch(`${ctx.origin}/services/star-citizen/setup/skip`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    await page.setViewport({ width: 1280, height: 820 });
    await gotoReady(page, ctx.origin + '/#calendar');
    assert.ok(await waitForMainUI(page, 25000));
  });
  after(async () => {
    if (sandbox) await sandbox.stop();
    await stopLiveRelayForSandbox(ctx);
  });

  it('creates a group event with a role, and takes the role', async () => {
    assert.ok(await waitForSelector(page, '.cal-day.today', 10000));
    assert.ok(await click('.cal-btn', 'New event'));
    assert.ok(await waitForSelector(page, '.cal-form', 5000));
    await page.type('.cal-form input[required]', 'Convoy escort');
    const groupValue = await page.$eval('.cal-form select', (s) => Array.from(s.options).find((o) => o.textContent === 'Test Wing').value);
    await page.select('.cal-form select', groupValue);
    await click('.cal-form .cal-btn', 'Add role');
    await page.type('.cal-form input[aria-label="Role name"]', 'Pilot');
    await page.type('.cal-form input[aria-label="Slots"]', '2');
    await shot('calendar-form');
    await click('.cal-form .cal-btn', 'Create event');
    assert.ok(await waitForBodyText(page, 'Event created', 10000));
    // Nobody is connected, and it says so.
    assert.ok(await waitForBodyText(page, 'No peer is connected', 5000));
    await click('.cal-role .cal-btn', 'Take role');
    assert.ok(await waitForSelector(page, '.cal-role.mine', 10000));
    assert.ok(await waitForSelector(page, '.cal-chip.going', 10000));
    await shot('calendar-answered');
  });

  it('opens an event from its address, in every view and on a phone', async () => {
    const hash = await page.evaluate(() => window.location.hash);
    assert.match(hash, /^#calendar\?id=event-/);
    await click('.cal-side .cal-btn', 'Close');
    await page.evaluate((h) => { window.location.hash = h; }, hash);
    assert.ok(await waitForSelector(page, '.cal-side .cal-role.mine', 10000));
    for (const [view, selector] of [['Week', '.cal-day.week .cal-chip'], ['List', '.cal-item'], ['Month', '.cal-chip']]) {
      await click('.cal-bar .cal-btn', view);
      assert.ok(await waitForSelector(page, selector, 10000), view);
      await shot('calendar-' + view.toLowerCase());
      assert.ok(await overflow() <= 0, view + ' does not scroll sideways');
    }
    await page.setViewport({ width: 390, height: 800 });
    await shot('calendar-phone');
    assert.ok(await overflow() <= 0, 'phone does not scroll sideways');
    await page.setViewport({ width: 1280, height: 820 });
  });

  it('cancels only after asking', async () => {
    await click('.cal-side .cal-btn', 'Cancel event…');
    assert.ok(await waitForBodyText(page, 'for everyone?', 5000));
    await click('.cal-side .cal-btn.danger', 'Cancel event');
    assert.ok(await waitForSelector(page, '.cal-chip.cancelled', 10000));
    assert.deepStrictEqual(errors, []);
  });
});
