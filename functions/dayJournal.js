'use strict';

/**
 * Events kept forever as day files, `<dir>/<prefix>-YYYY-MM-DD.jsonl`, one
 * JSON object a line. Lines that can't be written wait for the next save, and
 * a line cut short by a crash or a full disk doesn't spoil the one after it.
 * Rows without a usable day go to `<prefix>-undated.jsonl`.
 */

const fs = require('fs');
const path = require('path');

const UNDATED = 'undated';

/** Whether a file is missing, empty, or ends in a whole line. */
function endsWithNewline (file) {
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch (e) {
    if (e.code === 'ENOENT') return true;
    throw e;
  }
  try {
    const { size } = fs.fstatSync(fd);
    const last = Buffer.alloc(1);
    return !size || (fs.readSync(fd, last, 0, 1, size - 1) === 1 && last[0] === 10);
  } finally { fs.closeSync(fd); }
}

class DayJournal {
  /**
   * @param {Object} opts
   * @param {string} opts.dir
   * @param {string} opts.prefix file name prefix
   * @param {string} opts.time name of the rows' ISO time field
   * @param {function(string): void} [opts.debug]
   */
  constructor ({ dir, prefix, time, debug = () => {} }) {
    this.dir = dir;
    this.prefix = prefix;
    this.time = time;
    this.debug = debug;
    this._unsaved = []; // `{ day, line }`
    this._whole = null; // file known to end in a whole line
  }

  _file (day) { return path.join(this.dir, `${this.prefix}-${day}.jsonl`); }

  /** Days with a file, oldest first; `undated` before all. */
  days () {
    let names;
    try { names = fs.readdirSync(this.dir); } catch (_) { return []; }
    const days = names
      .filter((f) => f.startsWith(this.prefix + '-') && f.endsWith('.jsonl'))
      .map((f) => f.slice(this.prefix.length + 1, -6))
      .filter((day) => day === UNDATED || /^\d{4}-\d{2}-\d{2}$/.test(day))
      .sort();
    return days.at(-1) === UNDATED ? [UNDATED, ...days.slice(0, -1)] : days;
  }

  /** Queue a row; `save` writes it. */
  add (row, day = row[this.time].slice(0, 10)) {
    this._unsaved.push({ day, line: JSON.stringify(row) + '\n' });
  }

  /** Write waiting rows. */
  save () {
    try {
      while (this._unsaved.length) {
        const { day } = this._unsaved[0];
        let n = 1;
        while (n < this._unsaved.length && this._unsaved[n].day === day) n++;
        const file = this._file(day);
        fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
        const torn = this._whole !== file && !endsWithNewline(file);
        this._whole = null;
        fs.appendFileSync(file, (torn ? '\n' : '') + this._unsaved.slice(0, n).map((x) => x.line).join(''), { mode: 0o600 });
        this._whole = file;
        this._unsaved.splice(0, n);
      }
    } catch (e) {
      this.debug(`[TELEMETRY] ${this.prefix} write failed, will retry: ${e.message}`);
    }
  }

  /** The rows of one day's file, as written. */
  rows (day) {
    let text;
    try { text = fs.readFileSync(this._file(day), 'utf8'); } catch (e) {
      if (e.code === 'ENOENT') return [];
      throw e;
    }
    const out = [];
    for (const line of text.split('\n')) {
      if (!line) continue;
      try { out.push(JSON.parse(line)); } catch (_) { /* cut short */ }
    }
    return out;
  }

  /**
   * Rows in time order, newest last.
   * @param {Object} [opts]
   * @param {number} [opts.limit] default 500, most 5000
   * @param {string} [opts.before] ISO time (inclusive), to read further back
   * @returns {Array<Object>}
   */
  read (opts = {}) {
    const limit = Math.max(1, Math.min(5000, Number(opts.limit) || 500));
    const until = Date.parse(opts.before);
    const before = Number.isFinite(until) ? new Date(until).toISOString() : null;
    const time = (row) => String(row[this.time] || '');
    let out = [];
    for (const day of this.days().reverse()) {
      if (out.length >= limit) break;
      if (before && day !== UNDATED && day > before.slice(0, 10)) continue;
      const rows = this.rows(day).filter((row) => !before || time(row) <= before);
      rows.sort((a, b) => (time(a) < time(b) ? -1 : time(a) > time(b) ? 1 : 0));
      out = rows.slice(-(limit - out.length)).concat(out);
    }
    return out;
  }

  /** Delete every file, and what waits to be written. */
  clear () {
    this._unsaved = [];
    this._whole = null;
    fs.rmSync(this.dir, { recursive: true, force: true });
  }
}

module.exports = { DayJournal, UNDATED };
