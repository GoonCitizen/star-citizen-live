'use strict';

/**
 * EVE-style standing for one person: the current value, five one-click levels,
 * and a slider from -10 to +10. Private to this operator. Loads the contact
 * itself unless the parent passes one; renders nothing for the operator's own
 * identity or a signed-out visitor.
 */

const React = require('react');
const { LEVELS, STANDING_MIN, STANDING_MAX, standingLevel, formatStanding } = require('../functions/contactStanding');

const BASE = '/services/star-citizen';

/** Worst to best, so the buttons read the same way as the slider. */
const BUTTONS = LEVELS.slice().reverse();

const CSS = `
  .cstand{display:grid;gap:7px;font-size:12px}
  .cstand-top{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
  .cstand-top .none{color:var(--muted)}
  .cstand-chip{display:inline-flex;align-items:center;gap:6px;font-weight:600;white-space:nowrap;
    font-variant-numeric:tabular-nums}
  .cstand-mark{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;flex:none;
    border-radius:4px;font-size:12px;font-weight:800;line-height:1;letter-spacing:-1px;color:#fff;background:#59636e}
  .cstand-mark.excellent{background:#1f5fd0}
  .cstand-mark.good{background:#7ab4ff;color:#0b1a2e}
  .cstand-mark.neutral{background:#c3cad2;color:#1a1f26}
  .cstand-mark.bad{background:#f0963c;color:#2a1500}
  .cstand-mark.terrible{background:#c62f2f}
  .cstand-mark.unset{background:none;border:1px dashed var(--line);color:var(--muted);box-sizing:border-box}
  /* Always one row, worst to best, over the slider's own ends. */
  .cstand-levels{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:4px;max-width:400px}
  .cstand-levels button{display:flex;flex-direction:column;align-items:center;gap:3px;min-width:0;background:var(--panel2);
    border:1px solid var(--line);color:var(--text);border-radius:7px;padding:4px 1px;font-size:11px;
    font-family:inherit;cursor:pointer}
  .cstand-levels button.on{border-color:var(--accent)}
  .cstand-slide{display:flex;gap:8px;align-items:center;color:var(--muted);font-size:11px}
  .cstand-slide input{flex:1;min-width:90px;max-width:340px;accent-color:var(--accent)}
  .cstand-clear{background:none;border:none;color:var(--accent);font-size:11.5px;padding:0;cursor:pointer;font-family:inherit}
  .cstand-err{color:var(--kill)}
`;

/**
 * Coloured mark with its sign; never colour alone.
 * @param {number|null} standing
 * @returns {object} React element
 */
function standingMark (standing) {
  const level = standingLevel(standing);
  const text = level ? `${level.label} standing, ${formatStanding(standing)}` : 'No standing set';
  return React.createElement('span', {
    className: 'cstand-mark ' + (level ? level.key : 'unset'),
    title: text,
    role: 'img',
    'aria-label': text
  }, level ? level.symbol : '');
}

class ContactStanding extends React.Component {
  constructor (props) {
    super(props);
    this.state = { contact: null, dragging: null, error: null };
    this._saves = Promise.resolve();
    this._latest = null;
  }

  componentDidMount () {
    if (!this.props.contact) this.load();
  }

  componentDidUpdate (prev) {
    if (prev.actor === this.props.actor) return;
    this.setState({ contact: null, dragging: null, error: null });
    if (!this.props.contact) this.load();
  }

  headers () {
    return this.props.authToken ? { Authorization: 'Bearer ' + this.props.authToken } : {};
  }

  url () {
    return `${BASE}/contacts/${encodeURIComponent(this.props.actor)}`;
  }

  async load () {
    const actor = this.props.actor;
    if (!actor) return;
    try {
      const res = await fetch(this.url(), { headers: this.headers(), cache: 'no-store' });
      const json = res.ok ? await res.json() : null;
      if (actor === this.props.actor) this.setState({ contact: (json && json.data) || null });
    } catch (_) { /* offline or signed out: no control */ }
  }

  /** Shown at once; saved in order, so quick changes end on the last one. */
  save (standing) {
    const change = this._latest = { actor: this.props.actor, standing };
    this.setState({ dragging: standing, error: null });
    this._saves = this._saves.then(() => (this._latest === change ? this.send(change) : null));
    return this._saves;
  }

  async send (change) {
    const { actor, standing } = change;
    const current = () => this._latest === change && actor === this.props.actor;
    try {
      const res = await fetch(this.url(), {
        method: 'PUT',
        headers: Object.assign({ 'Content-Type': 'application/json' }, this.headers()),
        body: JSON.stringify({ standing })
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not save standing');
      if (this.props.onChange) this.props.onChange(json.data);
      if (current()) this.setState({ contact: json.data, dragging: null });
    } catch (e) {
      if (current()) this.setState({ dragging: null, error: e.message || String(e) });
    }
  }

  commitSlide () {
    const { dragging } = this.state;
    if (dragging === null || (this._latest && this._latest.standing === dragging)) return;
    this.save(dragging);
  }

  render () {
    const contact = this.props.contact || this.state.contact;
    if (!contact) return null;
    const { dragging, error } = this.state;
    const standing = dragging !== null ? dragging : contact.standing;
    const level = standingLevel(standing);
    return React.createElement('div', { className: 'cstand', onClick: (e) => e.stopPropagation() },
      React.createElement('div', { className: 'cstand-top' },
        React.createElement('span', { className: 'cstand-chip' },
          standingMark(standing),
          level
            ? `${formatStanding(standing)} ${level.label}`
            : React.createElement('span', { className: 'none' }, 'No standing set')),
        contact.standing !== null
          ? React.createElement('button', {
            type: 'button', className: 'cstand-clear', onClick: () => this.save(null)
          }, 'Clear')
          : null),
      React.createElement('div', { className: 'cstand-levels', role: 'group', 'aria-label': 'Set standing' },
        BUTTONS.map((l) => React.createElement('button', {
          key: l.key,
          type: 'button',
          className: level && level.key === l.key ? 'on' : '',
          'aria-pressed': !!(level && level.key === l.key),
          title: `${l.label} (${formatStanding(l.value)})`,
          onClick: () => this.save(l.value)
        }, standingMark(l.value), l.label))),
      React.createElement('label', { className: 'cstand-slide' },
        '−10',
        React.createElement('input', {
          type: 'range',
          min: STANDING_MIN,
          max: STANDING_MAX,
          step: 0.5,
          value: standing === null ? 0 : standing,
          'aria-label': 'Standing from -10 to +10',
          'aria-valuetext': level ? `${formatStanding(standing)} ${level.label}` : 'not set',
          onChange: (e) => this.setState({ dragging: Number(e.target.value) }),
          onPointerUp: () => this.commitSlide(),
          onKeyUp: () => this.commitSlide(),
          onBlur: () => this.commitSlide()
        }),
        '+10'),
      error ? React.createElement('div', { className: 'cstand-err', role: 'alert' }, error) : null);
  }
}

ContactStanding.CSS = CSS;
ContactStanding.standingMark = standingMark;

module.exports = ContactStanding;
