'use strict';

/**
 * Contacts in a real browser: list, standing, notes, and layout.
 * Run: `npm run test:browser`. Set CONTACTS_SHOTS=<dir> to keep screenshots.
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const path = require('path');

const { startSandbox, injectDesktopIdentity, gotoReady, waitForMainUI, waitForBodyText, waitForSelector, sleep } = require('../helpers/sandbox');
const { startLiveRelayForSandbox, stopLiveRelayForSandbox } = require('../helpers/liveRelaySandbox');
const { createIdentity } = require('../../functions/identity');

describe('Contacts in the browser', { timeout: 180000 }, () => {
  let ctx; let sandbox; let page; const errors = [];
  const shot = async (name) => {
    if (process.env.CONTACTS_SHOTS) await page.screenshot({ path: path.join(process.env.CONTACTS_SHOTS, `${name}.png`) });
  };
  const click = (selector, text) => page.evaluate((s, t) => {
    const el = Array.from(document.querySelectorAll(s)).find((b) => !t || b.textContent.includes(t));
    if (el) el.click();
    return !!el;
  }, selector, text || '');
  const row = (name) => page.evaluate((n) => {
    const el = Array.from(document.querySelectorAll('.contacts-row')).find((r) => r.textContent.includes(n));
    return el && el.querySelector('.cstand-mark').getAttribute('aria-label');
  }, name);
  /** Wait for the row to show a standing; answers what it shows at the end. */
  const rowBecomes = async (name, wanted) => {
    for (const end = Date.now() + 15000; Date.now() < end && await row(name) !== wanted;) await sleep(100);
    return row(name);
  };

  before(async () => {
    ctx = await startLiveRelayForSandbox();
    const [bob, carol, dave] = [createIdentity(), createIdentity(), createIdentity()];
    await ctx.svc.groupManager.createGroup({ name: 'Test Wing', members: [bob.pubkey, carol.pubkey], threshold: 1 }, ctx.identity.pubkey);
    const seen = (nickname, online) => ({ online, nickname, ship: online ? { name: 'Cutlass Black', slug: 'drak-cutlass-black' } : null, updatedAt: new Date().toISOString() });
    ctx.svc._indexPeerPresence(bob.pubkey, seen('BobPilot', true));
    ctx.svc._indexPeerPresence(carol.pubkey, seen('CarolMedic', false));
    ctx.svc._indexPeerPresence(dave.pubkey, seen('DaveRaider', true));
    sandbox = await startSandbox();
    page = sandbox.browser;
    page.on('pageerror', (e) => errors.push(e.message));
    await injectDesktopIdentity(page, ctx.identity.pubkey);
    ctx.svc.telemetryManager.dismissPrompt();
    await fetch(`${ctx.origin}/services/star-citizen/setup/skip`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    await page.setViewport({ width: 1200, height: 800 });
    await gotoReady(page, ctx.origin + '/#contacts');
    assert.ok(await waitForMainUI(page, 25000));
  });
  after(async () => {
    if (sandbox) await sandbox.stop();
    await stopLiveRelayForSandbox(ctx);
  });

  it('sets standings by click and by keyboard, and keeps them', async () => {
    assert.ok(await waitForSelector(page, '.contacts-row', 10000));
    assert.ok(await click('.contacts-row', 'DaveRaider'));
    assert.ok(await waitForSelector(page, '.cstand-levels button', 4000));
    assert.ok(await click('.cstand-levels button', 'Terrible'));
    assert.strictEqual(await rowBecomes('DaveRaider', 'Terrible standing, −10.0'), 'Terrible standing, −10.0');
    assert.ok(await click('.contacts-row', 'BobPilot'));
    assert.ok(await waitForBodyText(page, /No standing set/, 8000));
    await page.focus('.cstand-slide input');
    // One focus, three quick presses: saving must not take the focus away.
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
    assert.strictEqual(await rowBecomes('BobPilot', 'Good standing, +1.5'), 'Good standing, +1.5');
    await page.reload();
    assert.ok(await waitForMainUI(page, 25000));
    assert.ok(await waitForSelector(page, '.contacts-row', 10000));
    assert.strictEqual(await row('DaveRaider'), 'Terrible standing, −10.0');
    assert.strictEqual(await row('BobPilot'), 'Good standing, +1.5');
  });

  it('writes a note and offers a group and people to share it with', async () => {
    assert.ok(await click('.contacts-row', 'BobPilot'));
    assert.ok(await waitForSelector(page, '.inote textarea', 4000));
    await page.type('.inote textarea', 'Reliable gunner, nights only');
    assert.ok(await click('.inote .btn', 'Save note'));
    assert.ok(await waitForBodyText(page, /1 note/, 5000));
    assert.ok(await click('.inote .ico[aria-label="Share note"]'));
    assert.ok(await waitForSelector(page, '.inote .row-share select', 4000));
    const options = await page.evaluate(() => Array.from(document.querySelectorAll('.row-share option')).map((o) => o.textContent));
    for (const name of ['Test Wing', 'CarolMedic', 'DaveRaider']) assert.ok(options.includes(name), name);
    assert.ok(!options.includes('BobPilot'), 'not with the person it is about');
    await shot('detail-1200');
  });

  it('fits every window size without sideways scrolling', async () => {
    for (const [width, height] of [[1920, 1080], [1200, 800], [800, 600], [420, 800]]) {
      await page.setViewport({ width, height });
      await sleep(300);
      await shot(`contacts-${width}`);
      const over = await page.evaluate(() => {
        const wide = (el) => el && el.scrollWidth > el.clientWidth + 1;
        return [document.documentElement, document.querySelector('.contacts'), document.querySelector('.contacts-side'), document.querySelector('.contacts-list')]
          .filter(wide).map((el) => el.className || el.tagName);
      });
      assert.deepStrictEqual(over, [], `${width}x${height}`);
    }
    assert.ok(await click('.contacts-back'), 'back to the list on a narrow window');
    await sleep(200);
    await shot('list-420');
    assert.deepStrictEqual(errors, []);
  });

  it('a popped-out contact and the tab show each other\'s changes at once', async () => {
    await page.setViewport({ width: 1200, height: 800 });
    assert.ok(await click('.contacts-row', 'CarolMedic'));
    assert.ok(await waitForBodyText(page, /Pop out/, 4000));
    const target = new Promise((resolve) => page.once('popup', resolve));
    await click('.contacts-detail button', 'Pop out');
    const card = await target;
    await card.setViewport({ width: 420, height: 620 });
    assert.ok(await waitForSelector(card, '.contacts.only .cstand-levels button', 15000));
    assert.match(await card.title(), /CarolMedic/);
    const wide = await card.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(wide <= 0, 'no sideways scrolling');
    const buttons = await card.evaluate(() => Array.from(document.querySelectorAll('.cstand-levels button'))
      .map((b) => ({ text: b.textContent, top: b.getBoundingClientRect().top, cut: b.scrollWidth > b.clientWidth })));
    assert.ok(/Terrible/.test(buttons[0].text) && /Excellent/.test(buttons[4].text), 'best on the right');
    assert.ok(buttons.every((b) => b.top === buttons[0].top && !b.cut), 'in one row: ' + JSON.stringify(buttons));
    if (process.env.CONTACTS_SHOTS) await card.screenshot({ path: path.join(process.env.CONTACTS_SHOTS, 'card-contact.png') });
    await card.evaluate(() => Array.from(document.querySelectorAll('.cstand-levels button')).find((b) => b.textContent.includes('Excellent')).click());
    assert.strictEqual(await rowBecomes('CarolMedic', 'Excellent standing, +10.0'), 'Excellent standing, +10.0');
    await card.close();
  });
});
