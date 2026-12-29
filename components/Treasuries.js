'use strict';

/**
 * Treasuries — every group's vault on one page (a view of Groups).
 * Each group's treasury is its named-federation vault (core
 * `types/federation`): the same address on every member's node, and the Hub
 * does not hold these coins. One group's vault is also on its Wallet tab.
 */

const React = require('react');
const GroupBitcoinPanel = require('./GroupBitcoinPanel');

const BASE = '/services/star-citizen';
const h = React.createElement;

const SATS = (n) => Number(n || 0).toLocaleString() + ' sats';

class Treasuries extends React.Component {
  constructor (props) {
    super(props);
    this.state = { groups: [], wallets: {}, loading: true, error: null, notice: null };
  }

  componentDidMount () {
    this.load();
  }

  componentWillUnmount () {
    this._unmounted = true;
  }

  async load () {
    try {
      const res = await fetch(`${BASE}/groups`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || res.statusText);
      if (this._unmounted) return;
      const groups = (json.data || []).filter((g) => Array.isArray(g.members));
      this.setState({ groups, loading: false, error: null });
      for (const group of groups) {
        const wallet = await this.fetchWallet(group.id);
        if (this._unmounted) return;
        this.setState((s) => ({ wallets: Object.assign({}, s.wallets, { [group.id]: wallet }) }));
      }
    } catch (e) {
      if (!this._unmounted) this.setState({ loading: false, error: e.message || String(e) });
    }
  }

  async fetchWallet (id) {
    try {
      const res = await fetch(`${BASE}/groups/${encodeURIComponent(id)}/wallet`);
      const json = await res.json();
      return res.ok ? json.data : { error: json.error };
    } catch (e) {
      return { error: e.message };
    }
  }

  copy (text) {
    try { navigator.clipboard.writeText(text); this.setState({ notice: 'Copied.' }); } catch (_) { /* no clipboard */ }
  }

  renderGroup (group) {
    const wallet = this.state.wallets[group.id];
    const signers = (group.validators || group.members || []).length;
    const { bitcoinEnable } = this.props;
    return h('div', { className: 'wa-row', key: group.id },
      h('a', { className: 'wa-name', href: `#groups?id=${encodeURIComponent(group.id)}&tab=wallet` }, group.name),
      h('span', { className: 'wa-tag btc' }, `${group.threshold}-of-${signers}`),
      wallet && wallet.mode ? h('span', { className: 'wa-tag ok' }, wallet.mode) : null,
      bitcoinEnable && wallet && wallet.balanceSats != null
        ? h('span', { className: 'wa-tag btc' }, SATS(wallet.balanceSats))
        : null,
      h('div', { className: 'wa-group-btc' },
        wallet
          ? h(GroupBitcoinPanel, {
            wallet,
            bitcoinEnable,
            onCopy: (address) => this.copy(address),
            onRefresh: () => this.load()
          })
          : h('span', { className: 'wa-addr', style: { color: 'var(--muted)' } }, 'deriving…')));
  }

  render () {
    const { groups, loading, error, notice } = this.state;
    return h('div', { className: 'wa-wrap' },
      h('div', { className: 'wa-panel' },
        h('h2', null, '👥 Group treasuries ',
          h('span', { className: 'sub' }, '— each group\'s k-of-n federation vault. The Hub does not hold these coins; every signer\'s desktop derives the same vault.'),
          h('button', { type: 'button', className: 'wa-btn', onClick: () => this.load() }, 'Refresh')),
        groups.length
          ? groups.map((g) => this.renderGroup(g))
          : h('div', { className: 'wa-note' }, error || (loading
            ? 'Loading…'
            : 'No groups yet — create or join a Federation group. Its federation vault is the org treasury, not a Hub wallet.'))),
      notice ? h('div', { style: { color: 'var(--good)', fontSize: 12 } }, notice) : null);
  }
}

module.exports = Treasuries;
