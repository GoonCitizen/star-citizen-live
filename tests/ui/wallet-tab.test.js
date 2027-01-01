'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');

require('../helpers/installReactStub');
const { textOf, findType, findByClass } = require('../helpers/reactTree');

const buttons = (tree, label) => findType(tree, 'button').filter((b) => textOf(b).trim().endsWith(label));
const Wallet = require('../../components/Wallet');
const Treasuries = require('../../components/Treasuries');
const Missions = require('../../components/Missions');
const ShipPicker = require('../../components/ShipPicker');
const LocationPicker = require('../../components/LocationPicker');
const { pickBalanceSats } = require('../../functions/personalWallet');
const { notificationTarget } = require('../../functions/groupJoinFlow');
const GroupBitcoinPanel = require('../../components/GroupBitcoinPanel');
const BitcoinWalletPanel = require('../../components/BitcoinWalletPanel');
const WalletConstruct = require('../../components/WalletConstruct');
const Dashboard = require('../../components/Dashboard');

const ME = '02' + 'ab'.repeat(32);
const ADDR = 'bcrt1qgroupaddr00000000000000000000000000000';

describe('Personal wallet', () => {
  const dashboard = (state) => {
    const dash = new Dashboard({});
    Object.assign(dash.state, { online: true, status: 'ok', bitcoinEnable: true, identityPubkey: ME, showIdFlyout: true }, state);
    return dash;
  };
  const balance = (dash) => findByClass(dash.renderIdentityFlyout(), 'id-wallet');

  it('is its own page, with ways to group treasuries and mission escrows', () => {
    const [page] = findType(dashboard({ tab: 'wallet' }).render(), Wallet);
    const tree = Wallet(page.props);
    assert.strictEqual(findType(tree, BitcoinWalletPanel).length, 1);
    assert.deepStrictEqual(findType(tree, 'a').map((n) => n.props.href), ['#treasuries', '#missions?view=escrows']);
  });

  it('opens from the balance in the identity flyout, not from the menu', () => {
    const dash = dashboard({ tab: 'missions', bitcoinNetwork: 'signet' });
    const menu = findType(findByClass(dash.render(), 'tabs')[0], 'button').map((n) => textOf(n).trim());
    assert.ok(!menu.includes('Wallet') && !menu.includes('Treasuries'), menu.join());
    assert.match(textOf(balance(dash)[0]), /signet.*Loading/);
    dash.state.walletBalance = { identityPubkey: ME, sats: 1234567 };
    assert.match(textOf(balance(dash)[0]), /1,234,567 sats/);
    dash.state.walletBalance = { identityPubkey: ME, sats: null };
    assert.match(textOf(balance(dash)[0]), /Unavailable/);
    dash.state.walletBalance = { identityPubkey: 'someone else', sats: 5 };
    assert.match(textOf(balance(dash)[0]), /Loading/, 'never another identity’s balance');
    const { history } = global;
    global.history = { replaceState () {} };
    try { balance(dash)[0].props.onClick(); } finally { global.history = history; }
    assert.strictEqual(dash.state.tab, 'wallet');
    assert.strictEqual(dash.state.showIdFlyout, false);
  });

  it('shows no balance when Bitcoin is off, in Offline Mode, or without an identity', () => {
    for (const state of [{ bitcoinEnable: false }, { offlineMode: true }, { identityPubkey: null }]) {
      assert.strictEqual(balance(dashboard(state)).length, 0, JSON.stringify(state));
    }
  });

  it('keeps every presence control in the flyout', () => {
    const tree = dashboard({ tab: 'home' }).renderIdentityFlyout();
    assert.strictEqual(findType(tree, ShipPicker).length, 1);
    assert.deepStrictEqual(findType(tree, LocationPicker).map((n) => n.props.label), ['Location', 'Destination']);
    assert.deepStrictEqual(findType(tree, 'option').map((n) => n.props.value), ['auto', 'online', 'offline']);
    assert.strictEqual(findType(tree, 'input').length, 1);
    for (const label of ['Set', 'My profile', 'Devices', 'Identity…']) assert.strictEqual(buttons(tree, label).length, 1, label);
  });

  it('reads a balance from each shape a Hub answers with', () => {
    assert.strictEqual(pickBalanceSats({ balanceSats: 5 }), 5);
    assert.strictEqual(pickBalanceSats({ wallet: { confirmedSats: 6 } }), 6);
    assert.strictEqual(pickBalanceSats({ balance: 0.0001 }), 10000);
    assert.strictEqual(pickBalanceSats({ summary: { trusted: 0.5 } }), 50000000);
    assert.strictEqual(pickBalanceSats({}), null);
  });
});

describe('Group treasuries', () => {
  it('shows every group vault, inside Groups', () => {
    const page = new Treasuries({ bitcoinEnable: true });
    Object.assign(page.state, {
      loading: false,
      groups: [{ id: 'group-1', name: 'Salvage Wing', members: [ME, '02' + 'cd'.repeat(32)], threshold: 2 }],
      wallets: { 'group-1': { groupId: 'group-1', address: ADDR, mode: 'federation', threshold: 2, keys: [ME], balanceSats: 2500, bitcoinEnable: true } }
    });
    const tree = page.render();
    assert.match(textOf(tree), /Salvage Wing.*2-of-2.*federation.*2,500 sats/);
    assert.strictEqual(findType(tree, GroupBitcoinPanel).length, 1);
    page.state.groups = [];
    assert.match(textOf(page.render()), /No groups yet/);

    const dash = new Dashboard({});
    Object.assign(dash.state, { online: true, status: 'ok', tab: 'treasuries' });
    assert.strictEqual(findType(dash.render(), Treasuries).length, 1);
    assert.deepStrictEqual(findType(findByClass(dash.render(), 'group-views')[0], 'button').map((n) => textOf(n)), ['Groups', 'Fleets', 'Treasuries']);
  });
});

describe('Mission escrows', () => {
  it('lists every escrow with the payout backend, cancelled missions included', () => {
    const page = new Missions({});
    const escrow = (status) => ({ status, amountSats: 900, threshold: 1, keys: [ME], network: 'regtest', mode: 'bitcoin', address: ADDR });
    Object.assign(page.state, {
      loading: false,
      missions: [
        { id: 'm1', title: 'Paid escort', status: 'open', escrow: escrow('pending') },
        { id: 'm2', title: 'Dropped haul', status: 'cancelled', escrow: escrow('pending') },
        { id: 'm3', title: 'No reward', status: 'open' }
      ],
      sourceFilter: 'escrow',
      backend: { mode: 'ledger', network: 'regtest', feeSats: 10 }
    });
    const text = textOf(page.render());
    assert.match(text, /Escrows \(2\)/);
    assert.match(text, /Paid escort/);
    assert.match(text, /Dropped haul/);
    assert.doesNotMatch(text, /No reward/);
    assert.match(text, /Payouts\s+ledger.*network\s+regtest.*fee\s+10 sats.*not held on-chain/);
    assert.strictEqual(buttons(page.render(), 'Copy').length, 2);
    page.state.backend = { mode: 'disabled', network: null, feeSats: null };
    assert.match(textOf(page.render()), /Payouts\s+off.*turned off/);
    assert.doesNotMatch(textOf(page.render()), /Rewards are locked/);
    page.state.sourceFilter = 'all';
    assert.doesNotMatch(textOf(page.render()), /Payouts\s+off/);
  });

  it('opens the mission from an escrow or payout notice', () => {
    assert.deepStrictEqual(notificationTarget({ kind: 'WalletPayout', refs: { missionId: 'm1' } }), { href: '/missions/m1' });
    assert.deepStrictEqual(notificationTarget({ kind: 'WalletPayout' }), { hash: 'wallet' });
  });
});

describe('Group Bitcoin panel', () => {
  it('shows the signer change behind the vault and announced changes not synced yet', () => {
    const panel = new GroupBitcoinPanel({
      wallet: {
        groupId: 'group-1',
        federationId: 'fe'.repeat(32),
        address: ADDR,
        mode: 'federation',
        threshold: 2,
        keys: ['a', 'b', 'c'],
        viewerIsSigner: false,
        supersedes: 'ab'.repeat(32),
        announcedBy: ['cd'.repeat(32)],
        pendingMemberships: [{ id: 'ef'.repeat(32), remove: '02' + 'aa'.repeat(32), threshold: 2, announcedBy: ['cd'.repeat(32), '12'.repeat(32)] }],
        previous: []
      },
      bitcoinEnable: false
    });
    const text = textOf(panel.render());
    assert.match(text, /replaced .* after a signer change/);
    assert.match(text, /1 signer announced it/);
    assert.match(text, /2 signers announced a change to remove a signer/);
  });

  it('says nothing about signer changes for a first vault', () => {
    const panel = new GroupBitcoinPanel({
      wallet: { groupId: 'g', federationId: 'fe'.repeat(32), address: ADDR, mode: 'federation', threshold: 1, keys: ['a'], previous: [] },
      bitcoinEnable: false
    });
    assert.doesNotMatch(textOf(panel.render()), /signer change|announced/);
  });

  it('shows address, copy, and withdraw for a signer when Bitcoin is on', () => {
    const panel = new GroupBitcoinPanel({
      wallet: {
        groupId: 'group-1',
        federationId: 'fe'.repeat(32),
        address: ADDR,
        mode: 'federation',
        threshold: 2,
        keys: ['a', 'b'],
        balanceSats: 1234,
        bitcoinEnable: true,
        viewerIsSigner: true,
        viewerKey: 'ab'.repeat(32),
        previous: []
      },
      bitcoinEnable: true,
      onCopy: () => {},
      onRefresh: () => {}
    });
    const text = textOf(panel.render());
    assert.match(text, /Copy address/);
    assert.match(text, /Withdraw…/);
    assert.match(text, /Refresh/);
    assert.match(text, /sats/);
    assert.match(text, /2-of-2/);
    assert.match(text, /federation/);
    assert.ok(text.includes(ADDR));
  });

  it('lists withdrawals with a Sign button for a signer who has not signed', () => {
    const wallet = {
      groupId: 'group-1',
      federationId: 'fe'.repeat(32),
      address: ADDR,
      mode: 'federation',
      threshold: 2,
      keys: ['a', 'b'],
      viewerIsSigner: true,
      viewerKey: 'ab'.repeat(32),
      previous: [{ federationId: 'ee'.repeat(32), address: 'bcrt1pold', threshold: 1, keys: ['02' + 'ab'.repeat(32)], balanceSats: 700 }]
    };
    const row = { id: 'cc'.repeat(32), federationId: wallet.federationId, amountSats: 5000, destinationAddress: 'bcrt1qdest', threshold: 2, status: 'pending' };
    const panel = new GroupBitcoinPanel({ wallet, bitcoinEnable: true });
    panel.state.withdrawals = [Object.assign({ signers: ['cd'.repeat(32)] }, row)];
    let tree = panel.render();
    let text = textOf(tree);
    assert.match(text, /Withdrawals/);
    assert.match(text, /1 of 2/);
    assert.match(text, /waiting for signatures/);
    assert.strictEqual(buttons(tree, 'Sign').length, 1);
    assert.strictEqual(buttons(tree, 'Withdraw…').length, 2, 'current vault + the earlier one viewer signs for');
    assert.match(text, /Earlier vaults/);
    assert.ok(text.includes('bcrt1pold'));

    panel.state.withdrawals = [Object.assign({ signers: ['ab'.repeat(32)] }, row)];
    tree = panel.render();
    assert.strictEqual(buttons(tree, 'Sign').length, 0, 'already signed');

    panel.state.form = { destinationAddress: '', amountSats: '', feeSats: '1000' };
    text = textOf(panel.render());
    assert.match(text, /Pay to address/);
    assert.match(text, /Request/);
  });

  it('offers no withdraw to a reader', () => {
    const panel = new GroupBitcoinPanel({
      wallet: { groupId: 'g', address: ADDR, mode: 'federation', threshold: 1, keys: ['a'], viewerIsSigner: false },
      bitcoinEnable: false
    });
    assert.doesNotMatch(textOf(panel.render()), /Withdraw/);
  });

  it('hides balance when Bitcoin is off', () => {
    const panel = new GroupBitcoinPanel({
      wallet: { address: ADDR, mode: 'federation', balanceSats: 99, bitcoinEnable: false },
      bitcoinEnable: false
    });
    const text = textOf(panel.render());
    assert.doesNotMatch(text, /99 sats/);
    assert.ok(text.includes(ADDR));
  });

  it('renders unavailable and error states', () => {
    assert.match(textOf(new GroupBitcoinPanel({}).render()), /Wallet unavailable/);
    assert.match(
      textOf(new GroupBitcoinPanel({ wallet: { error: 'RPC down' } }).render()),
      /RPC down/
    );
  });
});

describe('WalletConstruct.fromLocation', () => {
  it('matches /wallet/construct query drafts', () => {
    const prev = window.location;
    window.location = {
      pathname: '/wallet/construct',
      search: '?to=bcrt1qdest&amountSats=1500',
      href: 'http://127.0.0.1/wallet/construct?to=bcrt1qdest&amountSats=1500',
      hash: ''
    };
    try {
      const loc = WalletConstruct.fromLocation();
      assert.ok(loc);
      assert.match(loc.href, /\/wallet\/construct/);
      assert.match(loc.href, /bcrt1qdest/);
    } finally {
      window.location = prev;
    }
  });

  it('ignores other paths', () => {
    const prev = window.location;
    window.location = { pathname: '/wallet', search: '', href: 'http://127.0.0.1/wallet', hash: '' };
    try {
      assert.strictEqual(WalletConstruct.fromLocation(), null);
    } finally {
      window.location = prev;
    }
  });
});
