'use strict';

/**
 * Home cockpit in a real browser: a simulated game telemetry service feeds an
 * isolated node, and no Home state may give the page or the cockpit a
 * scrollbar at the window sizes the desktop app allows (800×600 and up).
 *
 * Run: `npm run test:browser`. Set HOME_COCKPIT_SHOTS=<dir> to keep screenshots.
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const path = require('path');

const { startSandbox, injectDesktopIdentity, gotoReady, waitForMainUI, waitForBodyText, waitForSelector, sleep } = require('../helpers/sandbox');
const { startLiveRelayForSandbox, stopLiveRelayForSandbox } = require('../helpers/liveRelaySandbox');
const { CARDS, MIN_WIDTH } = require('../../functions/popOutCards');
const { startMockService } = require('../helpers/scTelemetry');

const SIZES = [[800, 600], [1000, 700], [1200, 800], [1920, 1080], [700, 900]];

const gauge = (current, max) => ({ current, max });

function flying (seq) {
  const now = 1798000000000 + seq * 250;
  return {
    header: { sequence: seq, game_time_unix_ms: now },
    events: { events: seq === 3 ? [{ type: 'actor_spawn' }] : [] },
    game: { state: 'in_game', game_mode: 'SC_Default', debug: { fps: 84, gpu_ms: 9, network: { ping_ms: 41 }, server: { fps: 28 } } },
    actor: {
      vitals: { health: gauge(82, 100), oxygen: gauge(0.97, 1), hunger: gauge(44, 100), thirst: gauge(21, 100), body_temperature: gauge(37.1, 45), heart_rate: 88 },
      environment: { external_temperature: -80, breathable_atmosphere: false },
      state: {
        locomotion: 'seated', crew_role: 'pilot', uec_balance: 1284500, crime_stat: 2, player_name: 'TestPilot',
        location: { hierarchy: [{ display_name: 'Stanton' }, { display_name: 'Crusader' }, { display_name: 'Cellin' }], jurisdiction: { display_name: 'Crusader Industries' }, armistice_zone: true },
        tracked_contract: { revision: 1, details: { contract_id: 'c1', title: 'Verified bounty: a contract with quite a long title', giver_name: 'Crusader Security', current_objective: { text: 'Travel to the last known location of the target near Cellin and neutralize them' }, objectives_completed: 1, objectives_total: 3, ends_at_unix_ms: now + 1900000 } }
      }
    },
    vehicle: {
      state: {
        name: 'Anvil F7C-M Super Hornet Mk II', class_name: 'ANVL_Hornet', manufacturer: 'Anvil', health: 0.91,
        shields: { level: 0.6, faces: [0.95, 0.2, 0.45, 0.8] }, master_mode: { mode: 'navigation' },
        annunciators: { misl: 'major_flashing', shld: 'minor_on', hit: 'major_on', prox: 'minor_flashing', pwr: 'nominal' },
        flight: { state: { is_landed: false }, instruments: { speed: 212.4, hydrogen_fuel: 0.74, quantum_fuel: 0.38, g_meter: gauge(2.4, 6), boost: { engaged: true, reserves: 0.66 }, altitude: 15230, radar_altitude: 14100, vertical_speed_indicator: -12, heading: 274 } },
        quantum_travel: { state: 'aligning', spool_ratio: 0.8, calibration_ratio: 0.35, destination: { display_name: 'Port Tressler' }, eta_seconds: 192, remaining_distance_m: 41200000000 }
      }
    },
    weapons: { preset_name: 'Guns 1', weapons: [{ name: 'a', ready_to_fire: true }, { name: 'b' }], countermeasures: [{ type: 'decoy', amount: 24 }, { type: 'noise', amount: 6 }] }
  };
}

/** A few months of history from several pilots, as `GET …/analytics` answers. */
function history () {
  const players = ['TestPilot', 'WingOne', 'WingTwo', 'WingThree'];
  const types = ['Bounty', 'Delivery', 'Mercenary', 'Salvage', 'Investigation'];
  const factions = ['Crusader Security', 'Hurston Dynamics', 'BlacJac', 'Covalex', 'Eckhart Security', 'Adagio', 'Northrock'];
  const outcomes = ['Complete', 'Complete', 'Complete', 'Abandon', 'Fail'];
  const at = (i) => new Date(Date.UTC(2026, 6 + (i % 5), 1 + (i % 27), i % 24)).toISOString();
  const rows = (n, over) => Array.from({ length: n }, (_, i) => Object.assign({ ts: at(i), player: players[i % 4], source: 'local' }, over(i)));
  return {
    missions: rows(240, (i) => ({ type: types[i % 5], faction: factions[i % 7], outcome: outcomes[i % 5] })),
    deaths: rows(31, () => ({})),
    sessions: rows(64, () => ({})),
    quantum: rows(140, (i) => ({ phase: i % 2 ? 'arrive' : 'select', destination: `Destination ${i % 14}` })),
    incap: rows(12, () => ({})),
    crimestat: rows(5, () => ({})),
    heatcells: [],
    availableMonths: ['2026-11', '2026-10', '2026-09', '2026-08', '2026-07'],
    players,
    sources: { fileCount: 64 }
  };
}

/** Everything on Home that is scrollable or cut off, by class name. */
function overflowing () {
  const doc = document.documentElement;
  const out = [];
  const over = (el, name) => {
    if (el.scrollHeight > el.clientHeight + 1) out.push(`${name} height ${el.scrollHeight}>${el.clientHeight}`);
    if (el.scrollWidth > el.clientWidth + 1) out.push(`${name} width ${el.scrollWidth}>${el.clientWidth}`);
  };
  over(doc, 'page');
  over(document.body, 'body');
  over(document.querySelector('#root'), 'root');
  over(document.querySelector('main'), 'main');
  document.querySelectorAll('.ck-card').forEach((el) => over(el, 'card ' + el.getAttribute('aria-label')));
  document.querySelectorAll('.ck-stat b,.ck-big').forEach((el) => {
    const box = (el.closest('.ck-stat') || el.closest('.ck-card')).getBoundingClientRect();
    if (el.getBoundingClientRect().right > box.right + 1) out.push('cut: ' + el.textContent);
  });
  const rest = document.querySelector('.ck-rest');
  if (rest) over(rest, 'feed area');
  const list = document.querySelector('.home-stage .live-msgs');
  if (list && list.clientHeight < 60) out.push(`feed list only ${list.clientHeight}px tall`);
  // Sheets may scroll inside; their panels must never be squashed or cut.
  document.querySelectorAll('.home-sheet .panel').forEach((el) => over(el, 'panel ' + el.querySelector('h2').textContent));
  const stage = document.querySelector('.home-stage').getBoundingClientRect();
  if (stage.height < 150) out.push(`stage only ${Math.round(stage.height)}px tall`);
  return out;
}

describe('Home cockpit', { timeout: 300000 }, () => {
  let ctx; let sandbox; let mock; let page;

  const shot = async (name) => {
    if (process.env.HOME_COCKPIT_SHOTS) await page.screenshot({ path: path.join(process.env.HOME_COCKPIT_SHOTS, `${name}.png`) });
  };
  const click = (selector, text) => page.evaluate((s, t) => {
    const el = Array.from(document.querySelectorAll(s)).find((b) => !t || b.textContent.includes(t));
    if (el) el.click();
    return !!el;
  }, selector, text || '');

  before(async () => {
    mock = await startMockService({ passphrase: 'MySecret123', intervalMs: 250, frames: Array.from({ length: 700 }, (_, i) => flying(i + 1)) });
    ctx = await startLiveRelayForSandbox();
    sandbox = await startSandbox();
    page = sandbox.browser;
    await injectDesktopIdentity(page, ctx.identity.pubkey);
    await page.evaluateOnNewDocument((data) => {
      const real = window.fetch.bind(window);
      window.fetch = (url, opts) => (/\/star-citizen\/analytics/.test(String(url))
        ? Promise.resolve(new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } }))
        : real(url, opts));
    }, history());
    // Node setup and the one-time telemetry prompt are not under test.
    ctx.svc.telemetryManager.dismissPrompt();
    await fetch(`${ctx.origin}/services/star-citizen/setup/skip`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    await gotoReady(page, ctx.origin + '/');
    assert.ok(await waitForMainUI(page, 25000));
  });

  after(async () => {
    if (sandbox) await sandbox.stop();
    await stopLiveRelayForSandbox(ctx);
    if (mock) await mock.close();
  });

  it('offers setup above the live feed before telemetry is on', async () => {
    assert.ok(await waitForBodyText(page, /Needs Star Citizen 5\.0/, 8000));
    assert.ok(await click('.ck-notice button', 'Set up'));
    assert.ok(await waitForBodyText(page, /Read-only/, 8000), 'the walkthrough opens');
    await page.reload();
    assert.ok(await waitForMainUI(page, 25000));
    assert.ok(await waitForSelector(page, '.ck-rest .live-stream', 8000));
    for (const [width, height] of SIZES) {
      await page.setViewport({ width, height });
      await sleep(250);
      await shot(`setup-${width}x${height}`);
      assert.deepStrictEqual(await page.evaluate(overflowing), [], `${width}x${height}`);
    }
  });

  it('shows live readings with nothing scrolling or cut off', async () => {
    const tm = ctx.svc.telemetryManager;
    tm.accept();
    tm.update({ address: mock.address });
    tm.setPassphrase({ passphrase: 'MySecret123' });
    assert.ok(await waitForSelector(page, '.ck.live .ck-grid', 15000));
    const text = await page.evaluate(() => document.querySelector('.ck').textContent);
    for (const wanted of ['Super Hornet', '91%', '212', '274° W', 'Cellin', 'Port Tressler', '3:12', 'CrimeStat 2', '1,284,500 aUEC', '1 of 3', 'Missile incoming', '1 of 2', 'Unsafe', '4 warnings']) {
      assert.ok(text.includes(wanted), `${wanted} in ${text}`);
    }
    for (const [width, height] of SIZES) {
      await page.setViewport({ width, height });
      await sleep(250);
      await shot(`live-${width}x${height}`);
      assert.deepStrictEqual(await page.evaluate(overflowing), [], `${width}x${height}`);
    }
  });

  it('opens every home feature over the cockpit without a page scrollbar', async () => {
    for (const [width, height] of [[1200, 800], [800, 600]]) {
      await page.setViewport({ width, height });
      for (const label of ['Live feed', 'Overview', 'Missions', 'Quantum', 'Pilots', 'Features']) {
        assert.ok(await click('.home-views button.tab', label), label);
        assert.ok(await waitForSelector(page, '.home-sheet', 4000), label);
        await sleep(300);
        const inner = await page.evaluate(() => { const s = document.querySelector('.home-sheet'); return [s.scrollHeight, s.clientHeight, s.scrollWidth - s.clientWidth]; });
        console.log(`[home] ${label} ${width}x${height}: content ${inner[0]}px in ${inner[1]}px`);
        assert.ok(inner[2] <= 1, `${label} scrolls sideways`);
        await shot(`${label.toLowerCase().replace(' ', '-')}-${width}x${height}`);
        assert.deepStrictEqual(await page.evaluate(overflowing), [], `${label} ${width}x${height}`);
      }
      assert.ok(await click('.home-tools button', 'Filters'));
      assert.ok(await waitForSelector(page, '.home-popover', 4000));
      await shot(`filters-${width}x${height}`);
      assert.deepStrictEqual(await page.evaluate(overflowing), [], `Filters ${width}x${height}`);
      await click('.home-popover .home-sheet-close');
      assert.ok(await click('.home-tools .home-logs-gear'));
      assert.ok(await waitForBodyText(page, /Import logs/, 4000));
      await page.evaluate(() => document.querySelector('.gc-modal h2 .btn').click());
      await page.focus('.home-sheet-close');
      await page.keyboard.press('Escape');
      await sleep(100);
      assert.strictEqual(await page.$('.home-sheet'), null, 'Escape returns to the cockpit');
      assert.ok(await click('.ck-bar button', 'Recent events'));
      await sleep(150);
      await shot(`events-${width}x${height}`);
      assert.ok(await page.$('.ck-events'));
      assert.deepStrictEqual(await page.evaluate(overflowing), [], `events ${width}x${height}`);
      await click('.ck-bar button', 'Recent events');
    }
  });

  it('pops each card out alone, readable at any window size', async () => {
    await page.setViewport({ width: 1200, height: 800 });
    const target = new Promise((resolve) => page.once('popup', resolve));
    await page.click('.ck-pop[aria-label="Pop out Pilot"]');
    const popup = await target;
    assert.ok(await waitForBodyText(popup, /TestPilot/, 15000), 'the button opens a window');
    await popup.close();

    const card = await page.browser().newPage();
    await card.evaluateOnNewDocument(() => {
      window.pins = [];
      window.cardAPI = { get: async () => ({ pinned: false }), setPinned: async (p) => { window.pins.push(p); return { pinned: p }; }, close: async () => {} };
    });
    for (const name of ['ship', 'flight', 'navigation', 'pilot', 'contract', 'systems']) {
      // The query makes each one a full page load; a hash change alone is not.
      await card.goto(`${ctx.origin}/?card=${name}#card?name=${name}`);
      assert.ok(await waitForSelector(card, '.ck.one .ck-card', 15000), name);
      const { width, height } = CARDS[name];
      for (const [w, tall] of [[width, height], [MIN_WIDTH, 220], [560, 400], [900, 640]]) {
        await card.setViewport({ width: w, height: tall });
        await sleep(200);
        if (process.env.HOME_COCKPIT_SHOTS) await card.screenshot({ path: path.join(process.env.HOME_COCKPIT_SHOTS, `card-${name}-${w}x${tall}.png`) });
        const cut = await card.evaluate(() => [document.documentElement, document.querySelector('.ck-card')]
          .filter((el) => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)
          .map((el) => `${el.className || el.tagName} ${el.scrollWidth}x${el.scrollHeight} in ${el.clientWidth}x${el.clientHeight}`));
        assert.deepStrictEqual(cut, [], `${name} ${w}x${tall}`);
      }
    }
    await card.click('.pcard-bar button');
    assert.ok(await waitForSelector(card, '.pcard.pinned', 4000));
    assert.deepStrictEqual(await card.evaluate(() => window.pins), [true]);
    await card.close();
  });
});
