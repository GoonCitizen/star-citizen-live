'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');

const cards = require('../../functions/popOutCards');
const PopOutCards = require('../../services/PopOutCards');
const { ALLOWED_KEYS } = require('../../functions/settingsStore');

const MAIN = { x: 0, y: 0, width: 1920, height: 1040 };
const SECOND = { x: 1920, y: 0, width: 1280, height: 1000 };
const LEFT = { x: -1280, y: 100, width: 1280, height: 900 };

/** Enough of Electron to follow windows without starting it. */
function desktop (areas = [MAIN, SECOND], stored = null) {
  const made = [];
  const saved = { value: stored, count: 0 };
  class Win extends EventEmitter {
    constructor (options) {
      super();
      Object.assign(this, { options, bounds: null, onTop: false, movable: true, shown: null, gone: false });
      this.webContents = Object.assign(new EventEmitter(), {
        setWindowOpenHandler: (fn) => { this.openHandler = fn; }, getURL: () => this.url, reload: () => { this.reloads = (this.reloads || 0) + 1; }
      });
      made.push(this);
    }

    setBounds (b) { this.bounds = Object.assign({}, b); }
    getBounds () { return Object.assign({}, this.bounds); }
    setAlwaysOnTop (v) { this.onTop = v; }
    setMovable (v) { this.movable = v; }
    setVisibleOnAllWorkspaces () {}
    async loadURL (url) { this.url = url; }
    show () { this.shown = 'focused'; }
    showInactive () { this.shown = 'quiet'; }
    focus () { this.focused = true; }
    isMinimized () { return false; }
    isDestroyed () { return this.gone; }
    close () { this.emit('close'); this.gone = true; this.emit('closed'); }
    drag (to) { this.emit('will-move'); Object.assign(this.bounds, to); this.emit('move'); }
  }
  const screen = Object.assign(new EventEmitter(), {
    areas,
    getAllDisplays () { return this.areas.map((workArea) => ({ workArea })); },
    getCursorScreenPoint: () => ({ x: 300, y: 200 }),
    getDisplayNearestPoint () { return { workArea: this.areas[0] }; }
  });
  const manager = new PopOutCards({
    BrowserWindow: Win, screen, preload: '/preload-card.js', platform: 'win32', load: () => saved.value, save: (v) => { saved.value = v; saved.count++; }
  });
  manager.start(3041);
  return { manager, screen, made, saved };
}

describe('pop-out card names and places', () => {
  it('accepts known cards only, and an id only for a contact', () => {
    assert.deepStrictEqual(cards.parseCard('ship', 'ignored'), { key: 'ship', name: 'ship', id: null });
    assert.strictEqual(cards.parseCard('contact', 'discord:123').key, 'contact:discord:123');
    assert.deepStrictEqual(cards.parseCardKey('contact:discord:123'), cards.parseCard('contact', 'discord:123'));
    for (const bad of [['contact'], ['contact', '../../x'], ['contact', 'a b'], ['constructor'], ['settings'], [null], [{}]]) {
      assert.strictEqual(cards.parseCard(...bad), null, JSON.stringify(bad));
    }
    assert.strictEqual(cards.cardHash(cards.parseCard('contact', 'discord:1')), '#card?name=contact&id=discord%3A1');
  });

  it('keeps a place that shows and brings back one that does not', () => {
    const at = { x: 2000, y: 40, width: 400, height: 300 };
    assert.deepStrictEqual(cards.placeOnDisplays(at, [MAIN, SECOND]), at);
    assert.deepStrictEqual(cards.placeOnDisplays(at, [MAIN]), { x: 1520, y: 40, width: 400, height: 300 });
    const left = { x: -900, y: 300, width: 400, height: 300 };
    assert.deepStrictEqual(cards.placeOnDisplays(left, [LEFT, MAIN]), left, 'displays left of the main one have negative places');
    assert.ok(!cards.isReachable({ x: 100, y: -200, width: 400, height: 300 }, [MAIN]), 'a title bar above the display cannot be grabbed');
    const big = cards.placeOnDisplays({ x: 9000, y: 9000, width: 4000, height: 3000 }, [MAIN]);
    assert.deepStrictEqual(big, MAIN);
  });

  it('drops damaged records', () => {
    assert.deepStrictEqual(cards.sanitizePlacements({
      ship: { bounds: { x: 1.4, y: 2, width: 10, height: 10 }, pinned: 'yes' }, nope: { bounds: MAIN }, flight: { bounds: { x: NaN } }, pilot: null
    }), { ship: { bounds: { x: 1, y: 2, width: cards.MIN_WIDTH, height: cards.MIN_HEIGHT }, pinned: false } });
    assert.deepStrictEqual(cards.sanitizePlacements([1]), {});
  });
});

describe('pop-out card windows', () => {
  it('opens one locked-down window per card', () => {
    const { manager, made } = desktop();
    assert.deepStrictEqual(manager.open({ name: 'ship' }), { ok: true });
    manager.open({ name: 'ship' });
    assert.strictEqual(made.length, 1);
    assert.ok(made[0].focused, 'asking again brings it forward');
    assert.strictEqual(made[0].url, 'http://127.0.0.1:3041/#card?name=ship');
    assert.strictEqual(made[0].options.webPreferences.preload, '/preload-card.js');
    assert.deepStrictEqual(made[0].openHandler({ url: 'https://example.com' }), { action: 'deny' });
    assert.strictEqual(manager.open({ name: 'other' }).ok, false);
    assert.strictEqual(manager.setPinned({}, true), null, 'another page cannot pin');
    manager.stop();
  });

  it('a pinned card stays on top, holds its place, and comes back there', () => {
    const { manager, made, saved } = desktop();
    manager.open({ name: 'pilot' });
    const win = made[0];
    win.drag({ x: 2100, y: 60 });
    assert.deepStrictEqual(manager.setPinned(win.webContents, true), { pinned: true });
    assert.ok(win.onTop && !win.movable);
    assert.strictEqual(saved.value.pilot.bounds.x, 2100);
    manager.stop();
    win.close();
    assert.ok(saved.value.pilot.pinned, 'quitting does not unpin');

    const next = desktop([MAIN, SECOND], saved.value);
    assert.strictEqual(next.made.length, 1);
    assert.strictEqual(next.made[0].bounds.x, 2100);
    assert.ok(next.made[0].onTop);
    next.made[0].emit('ready-to-show');
    assert.strictEqual(next.made[0].shown, 'quiet', 'does not take the keyboard');
    next.manager.close(next.made[0].webContents);
    assert.strictEqual(next.saved.value.pilot.pinned, false, 'closing it is final');
    assert.strictEqual(next.saved.value.pilot.bounds.x, 2100, 'its place is kept for next time');
    next.manager.stop();
  });

  it('an unplugged display gets its card back, unless the player moved it', () => {
    const place = { ship: { bounds: { x: 2000, y: 40, width: 400, height: 300 }, pinned: true } };
    const { manager, screen, made, saved } = desktop([MAIN, SECOND], place);
    const win = made[0];
    screen.areas = [MAIN];
    win.bounds.x = 700; // the system moves it: no `will-move`
    win.emit('move');
    manager.settle();
    assert.strictEqual(win.bounds.x, 1520);
    assert.strictEqual(saved.value.ship.bounds.x, 2000, 'still belongs on the second display');
    screen.areas = [MAIN, SECOND];
    manager.settle();
    assert.strictEqual(win.bounds.x, 2000);

    screen.areas = [MAIN];
    manager.settle();
    win.drag({ x: 50, y: 50 });
    manager.settle();
    screen.areas = [MAIN, SECOND];
    manager.settle();
    assert.strictEqual(win.bounds.x, 50);
    manager.stop();
  });

  it('follows the relay to a new port', () => {
    const { manager, made } = desktop();
    manager.open({ name: 'flight' });
    manager.reload(3042);
    assert.strictEqual(made[0].url, 'http://127.0.0.1:3042/#card?name=flight');
    manager.reload(3042);
    assert.strictEqual(made[0].reloads, 1);
    manager.stop();
  });

  it('keeps pinned contacts out of the settings route', () => {
    assert.ok(!ALLOWED_KEYS.includes('popOutCards'));
  });
});
