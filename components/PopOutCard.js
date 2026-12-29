'use strict';

/**
 * One card alone in its window (`#card?name=ship`, `#card?name=contact&id=…`).
 * In the desktop app the bar drags the window and pins it; in a browser the
 * popup has the browser's own title bar, so only the card is shown.
 */

const React = require('react');
const { readAppHash } = require('../functions/appHash');
const { CARDS, parseCard } = require('../functions/popOutCards');
const { BRAND_NAME } = require('../constants');
const Cockpit = require('./Cockpit');
const Contacts = require('./Contacts');

const h = React.createElement;

const CSS = `
  body.card-window{overflow:hidden;margin:0;padding:0}
  body.card-window #root{height:100vh;min-height:0;padding:0}
  .pcard{display:flex;flex-direction:column;height:100vh;background:var(--bg);box-sizing:border-box}
  .pcard-bar{display:flex;align-items:center;gap:4px;flex:none;height:28px;padding:0 4px 0 10px;background:var(--panel2);
    border-bottom:1px solid var(--line);font-size:12px;font-weight:600;color:var(--muted);user-select:none;
    -webkit-app-region:drag;cursor:grab}
  .pcard.pinned .pcard-bar{-webkit-app-region:no-drag;cursor:default}
  .pcard-bar span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .pcard-bar button{-webkit-app-region:no-drag;background:none;border:1px solid transparent;border-radius:5px;color:var(--text);
    font:inherit;font-size:11.5px;height:22px;padding:0 8px;cursor:pointer;white-space:nowrap}
  .pcard-bar button:hover{background:var(--line)}
  .pcard-bar button.on{border-color:var(--accent);color:var(--accent)}
  .pcard-body{flex:1 1 0;min-height:0;overflow:hidden}
  .pcard-body.scrolls{overflow-y:auto}
  .pcard-body .ck-card,.pcard-body .ck-notice{border:none;border-radius:0}
  .pcard-body .ck-notice{align-items:flex-start;overflow:auto;height:100%;box-sizing:border-box}
  .pcard-none{padding:14px;color:var(--muted);font-size:12.5px}
`;

class PopOutCard extends React.Component {
  constructor (props) {
    super(props);
    this.state = { pinned: false, title: null };
  }

  /** The card named by the location hash, or null for every other page. */
  static fromLocation () {
    const { path, query } = readAppHash();
    if (path !== 'card') return null;
    return parseCard(query.name, query.id) || { key: null, name: null, id: null };
  }

  api () {
    return (typeof window !== 'undefined' && window.cardAPI) || null;
  }

  componentDidMount () {
    document.body.classList.add('card-window');
    this.nameWindow();
    if (this.api()) this.api().get().then((s) => { if (s) this.setState({ pinned: s.pinned === true }); }).catch(() => {});
  }

  componentDidUpdate (_, before) {
    if (before.title !== this.state.title) this.nameWindow();
  }

  title () {
    const { name } = this.props.card;
    return this.state.title || (name ? CARDS[name].title : 'Card');
  }

  nameWindow () {
    document.title = `${this.title()} · ${BRAND_NAME}`;
  }

  async setPinned (pinned) {
    try {
      const next = await this.api().setPinned(pinned);
      if (next) this.setState({ pinned: next.pinned === true });
    } catch (_) { /* the button keeps showing the real state */ }
  }

  renderBar () {
    const { pinned } = this.state;
    return h('div', { className: 'pcard-bar' },
      h('span', null, this.title()),
      h('button', {
        type: 'button',
        className: pinned ? 'on' : '',
        'aria-pressed': pinned,
        title: pinned
          ? 'Unpin: let it be dragged and covered by other windows'
          : 'Pin here: keep it on top, hold its place, and reopen it with the app',
        onClick: () => this.setPinned(!pinned)
      }, pinned ? 'Pinned' : 'Pin'),
      h('button', { type: 'button', 'aria-label': 'Close card', title: 'Close', onClick: () => this.api().close() }, '✕'));
  }

  render () {
    const { name, id } = this.props.card;
    const isContact = name === 'contact';
    return h('div', { className: 'pcard' + (this.state.pinned ? ' pinned' : '') },
      this.api() ? this.renderBar() : null,
      h('div', { className: 'pcard-body' + (isContact ? ' scrolls' : '') },
        !name
          ? h('div', { className: 'pcard-none' }, 'There is no such card.')
          : (isContact
            ? h(Contacts, { only: id, onName: (title) => this.setState({ title }) })
            : h(Cockpit, { only: name }))));
  }
}

PopOutCard.CSS = CSS;

module.exports = PopOutCard;
