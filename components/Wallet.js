'use strict';

/**
 * Wallet — the personal wallet of the unlocked identity, opened from the
 * balance in the identity flyout (`#wallet`). Group vaults are in Groups →
 * Treasuries (`components/Treasuries.js`); mission escrows are in Missions →
 * Escrows. The shared `wa-` styles live here.
 */

const React = require('react');
const BitcoinWalletPanel = require('./BitcoinWalletPanel');
const GroupBitcoinPanel = require('./GroupBitcoinPanel');

const CSS = `
  .wa-wrap{width:100%;max-width:none;margin:0;padding:12px 14px;display:grid;gap:14px;box-sizing:border-box}
  .wa-panel{background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:hidden}
  .wa-panel h2{font-size:13px;margin:0;padding:12px 16px;border-bottom:1px solid var(--line);font-weight:600;display:flex;gap:8px;align-items:center}
  .wa-panel h2 .sub{color:var(--muted);font-weight:400;font-size:12px;flex:1}
  .wa-body{padding:14px 16px}
  .wa-kv{display:flex;gap:14px;flex-wrap:wrap;color:var(--muted);font-size:12.5px}
  .wa-kv b{color:var(--text)}
  .wa-row{display:flex;gap:10px;align-items:center;padding:10px 16px;border-bottom:1px solid #20262f;flex-wrap:wrap}
  .wa-row:last-child{border-bottom:none}
  .wa-name{font-weight:600;font-size:13px;min-width:140px}
  a.wa-name{color:var(--text);text-decoration:none}
  a.wa-name:hover{color:var(--accent)}
  .wa-addr{font-family:'Cascadia Code',Consolas,monospace;font-size:11px;word-break:break-all;flex:1;min-width:200px;color:var(--text)}
  .wa-tag{font-size:10.5px;font-weight:700;padding:2px 8px;border-radius:5px}
  .wa-tag.btc{background:rgba(247,147,26,.16);color:#f7931a}
  .wa-tag.ok{background:rgba(63,185,80,.15);color:var(--good)}
  .wa-tag.warn{background:rgba(210,153,34,.18);color:var(--warn)}
  .wa-tag.mut{background:rgba(110,118,129,.18);color:var(--muted)}
  .wa-btn{background:var(--panel2);border:1px solid var(--line);color:var(--text);border-radius:7px;padding:4px 11px;font-size:11.5px;cursor:pointer}
  .wa-btn:hover{border-color:var(--accent)}
  .wa-note{color:var(--muted);font-size:12px;padding:12px 16px;line-height:1.6}
  .wa-group-btc{width:100%;margin-top:8px;padding-top:8px;border-top:1px dashed #20262f}
` + (BitcoinWalletPanel.CSS || '') + '\n' + (GroupBitcoinPanel.CSS || '');

function Wallet (props) {
  return React.createElement('div', { className: 'wa-wrap' },
    React.createElement(BitcoinWalletPanel, {
      bitcoinEnable: props.bitcoinEnable !== false,
      identityPubkey: props.identityPubkey || null,
      identityLocked: !!props.identityLocked,
      network: props.network || 'regtest'
    }),
    React.createElement('div', { className: 'wa-panel' },
      React.createElement('div', { className: 'wa-row' },
        React.createElement('a', { className: 'wa-name', href: '#treasuries' }, 'Group treasuries ›'),
        React.createElement('span', { className: 'wa-kv' }, 'Vaults your groups hold together, and withdrawals to sign')),
      React.createElement('div', { className: 'wa-row' },
        React.createElement('a', { className: 'wa-name', href: '#missions?view=escrows' }, 'Mission escrows ›'),
        React.createElement('span', { className: 'wa-kv' }, 'Rewards locked until a mission is approved'))));
}

Wallet.CSS = CSS;

module.exports = Wallet;
