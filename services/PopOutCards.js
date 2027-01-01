'use strict';

/**
 * Desktop windows for popped-out cards (Electron main process).
 *
 * One small frameless window per card. It is dragged by its title bar to any
 * display; its place is remembered. A pinned card stays above other windows,
 * cannot be dragged by accident, and comes back in the same place at the next
 * start. When its display is unplugged it moves to the nearest one, and returns
 * when the display does unless the player has moved it since.
 */

const {
  CARDS, MIN_WIDTH, MIN_HEIGHT, parseCard, parseCardKey, cardHash, cleanBounds, sanitizePlacements, placeOnDisplays
} = require('../functions/popOutCards');

const SETTLE_MS = 1000;

class PopOutCards {
  /**
   * @param {Object} options
   * @param {Function} options.BrowserWindow
   * @param {Object} options.screen Electron `screen`
   * @param {string} options.preload path of `preload-card.js`
   * @param {Function} options.load returns stored placements
   * @param {Function} options.save stores placements
   * @param {*} [options.icon]
   * @param {string} [options.platform]
   * @param {Function} [options.onEmpty] the last card window closed
   */
  constructor (options) {
    this.options = options;
    this.platform = options.platform || process.platform;
    this.port = null;
    this.windows = new Map();
    this.placements = {};
    this._stopping = false;
    this._settleTimer = null;
    this._onDisplays = () => {
      clearTimeout(this._settleTimer);
      this._settleTimer = setTimeout(() => this.settle(), SETTLE_MS);
    };
  }

  get size () { return this.windows.size; }

  /** Load places, follow display changes, and reopen pinned cards. */
  start (port) {
    this.port = port;
    this.placements = sanitizePlacements(this.options.load());
    for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) {
      this.options.screen.on(event, this._onDisplays);
    }
    for (const key of Object.keys(this.placements)) {
      if (this.placements[key].pinned) this._create(parseCardKey(key), true);
    }
  }

  /** Remember every place and let the windows close without unpinning them. */
  stop () {
    if (this._stopping) return;
    for (const entry of this.windows.values()) this._remember(entry);
    this._stopping = true;
    clearTimeout(this._settleTimer);
    for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) {
      this.options.screen.removeListener(event, this._onDisplays);
    }
    for (const entry of this.windows.values()) clearTimeout(entry.timer);
  }

  /** The relay restarted, perhaps on another port. */
  reload (port) {
    this.port = port;
    for (const entry of this.windows.values()) this._loadPage(entry);
  }

  /** Open a card, or bring its window forward. */
  open (request) {
    const card = parseCard(request && request.name, request && request.id);
    if (!card) return { ok: false, error: 'unknown card' };
    const entry = this.windows.get(card.key);
    if (entry) {
      if (entry.win.isMinimized()) entry.win.restore();
      entry.win.show();
      entry.win.focus();
    } else {
      this._create(card, false);
    }
    return { ok: true };
  }

  /** The card a renderer belongs to, or null: other pages get nothing. */
  entryOf (webContents) {
    for (const entry of this.windows.values()) {
      if (entry.win.webContents === webContents) return entry;
    }
    return null;
  }

  stateOf (webContents) {
    const entry = this.entryOf(webContents);
    return entry ? { pinned: this.placements[entry.card.key].pinned } : null;
  }

  setPinned (webContents, pinned) {
    const entry = this.entryOf(webContents);
    if (!entry) return null;
    this._remember(entry);
    this.placements[entry.card.key].pinned = pinned === true;
    this._applyPin(entry);
    this._save();
    return this.stateOf(webContents);
  }

  close (webContents) {
    const entry = this.entryOf(webContents);
    if (entry) entry.win.close();
  }

  /** Put every card where it belongs on the displays there are now. */
  settle () {
    for (const entry of this.windows.values()) {
      if (entry.moved) this._remember(entry);
      const wanted = placeOnDisplays(this.placements[entry.card.key].bounds, this._areas());
      const now = entry.win.getBounds();
      if (['x', 'y', 'width', 'height'].some((k) => wanted[k] !== now[k])) entry.win.setBounds(wanted);
    }
  }

  _areas () {
    return this.options.screen.getAllDisplays().map((d) => d.workArea || d.bounds);
  }

  _firstBounds (card) {
    const { width, height } = CARDS[card.name];
    const at = this.options.screen.getCursorScreenPoint();
    const near = this.options.screen.getDisplayNearestPoint(at);
    const area = near.workArea || near.bounds;
    return {
      x: Math.max(area.x, Math.min(at.x - 40, area.x + area.width - width)),
      y: Math.max(area.y, Math.min(at.y + 12, area.y + area.height - height)),
      width: Math.min(width, area.width),
      height: Math.min(height, area.height)
    };
  }

  _create (card, quiet) {
    const { BrowserWindow, preload, icon } = this.options;
    const known = this.placements[card.key];
    const place = known || { bounds: cleanBounds(this._firstBounds(card)), pinned: false };
    // Last in the object is newest: the oldest places are the ones forgotten.
    delete this.placements[card.key];
    this.placements[card.key] = place;
    const bounds = placeOnDisplays(place.bounds, this._areas());
    const win = new BrowserWindow(Object.assign({}, bounds, {
      minWidth: MIN_WIDTH,
      minHeight: MIN_HEIGHT,
      title: CARDS[card.name].title,
      frame: false,
      resizable: true,
      maximizable: false,
      fullscreenable: false,
      autoHideMenuBar: true,
      backgroundColor: '#0e1117',
      show: false,
      icon,
      webPreferences: {
        // Not the dashboard's preload: a card never gets the identity bridge.
        preload,
        nodeIntegration: false,
        contextIsolation: true,
        webSecurity: true
      }
    }));
    const entry = { card, win, moved: false, timer: null };
    this.windows.set(card.key, entry);
    // Again: Windows scales the first size by the wrong display when they differ.
    win.setBounds(bounds);
    this._applyPin(entry);

    const later = () => {
      clearTimeout(entry.timer);
      entry.timer = setTimeout(() => this._remember(entry), SETTLE_MS);
    };
    // Only the player's own moves send the `will-` events; Linux has none.
    const byHand = () => { entry.moved = true; };
    win.on('will-move', byHand);
    win.on('will-resize', byHand);
    for (const event of ['move', 'resize']) {
      win.on(event, () => {
        if (this.platform === 'linux') entry.moved = true;
        later();
      });
    }
    win.on('close', () => {
      if (this._stopping) return;
      this._remember(entry);
      this.placements[card.key].pinned = false;
      this._save();
    });
    win.on('closed', () => {
      clearTimeout(entry.timer);
      this.windows.delete(card.key);
      if (!this.windows.size && !this._stopping && this.options.onEmpty) this.options.onEmpty();
    });
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return;
      // Pinned cards coming back must not take the keyboard from the game.
      if (quiet) win.showInactive();
      else win.show();
    });
    this._loadPage(entry);
    this._save();
    return entry;
  }

  _loadPage (entry) {
    const url = `http://127.0.0.1:${this.port}/${cardHash(entry.card)}`;
    const loaded = entry.win.webContents.getURL && entry.win.webContents.getURL() === url
      ? entry.win.webContents.reload()
      : entry.win.loadURL(url);
    Promise.resolve(loaded).catch((err) => {
      console.error('[ELECTRON]', '[ERROR]', 'Failed to load card:', err && err.message);
    });
  }

  _applyPin (entry) {
    const pinned = this.placements[entry.card.key].pinned;
    entry.win.setAlwaysOnTop(pinned);
    if (this.platform !== 'linux') entry.win.setMovable(!pinned);
    if (this.platform === 'darwin') {
      entry.win.setVisibleOnAllWorkspaces(pinned, { skipTransformProcessType: true });
    }
  }

  /** Keep the place, unless the system moved the window off a missing display. */
  _remember (entry) {
    if (this._stopping || entry.win.isDestroyed()) return;
    if (!entry.moved) return;
    entry.moved = false;
    this.placements[entry.card.key].bounds = cleanBounds(entry.win.getBounds());
    this._save();
  }

  _save () {
    try {
      this.options.save(sanitizePlacements(this.placements));
    } catch (e) {
      console.warn('[ELECTRON]', '[WARNING]', 'remember cards:', e && e.message ? e.message : e);
    }
  }
}

module.exports = PopOutCards;
