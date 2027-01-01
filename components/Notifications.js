'use strict';

/**
 * Notifications — inbound offers, invites (group + multisig wallet), join
 * decisions (including rejections), and wallet escrow/payout/withdrawal events.
 * Opened from the header bell (`#notifications`).
 */

const React = require('react');
const { currentViewer } = require('../functions/goonCitizenClientEnvironment');
const {
  notificationTarget,
  applyNotificationTarget,
  offerVisibility,
  isSelfSourced
} = require('../functions/groupJoinFlow');
const { isInviteExpired, formatInviteExpiryLabel } = require('../functions/inviteExpiry');

const BASE = '/services/star-citizen';

const CSS = `
  .nt-wrap{width:100%;max-width:none;margin:0;padding:12px 14px;display:grid;gap:14px;box-sizing:border-box}
  .nt-panel{background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:hidden}
  .nt-panel h2{font-size:13px;margin:0;padding:12px 16px;border-bottom:1px solid var(--line);font-weight:600;
    display:flex;gap:8px;align-items:center}
  .nt-panel h2 .sub{color:var(--muted);font-weight:400;font-size:12px;flex:1}
  .nt-filters{display:flex;gap:6px;flex-wrap:wrap;padding:10px 16px;border-bottom:1px solid var(--line)}
  .nt-chip{font-size:12px;padding:4px 10px;border-radius:999px;border:1px solid var(--line);background:transparent;
    color:var(--muted);cursor:pointer}
  .nt-chip.on{background:rgba(59,130,246,.15);color:var(--accent);border-color:var(--accent)}
  .nt-item{padding:12px 16px;border-bottom:1px solid #20262f;display:grid;gap:6px}
  .nt-item:last-child{border-bottom:none}
  .nt-item.pending{background:rgba(59,130,246,.06)}
  .nt-head{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
  .nt-title{font-weight:600;font-size:13.5px;flex:1;min-width:140px;cursor:pointer;background:none;border:none;
    padding:0;font:inherit;text-align:left;color:var(--text)}
  .nt-title:hover{color:var(--accent)}
  .nt-tag{font-size:10.5px;font-weight:700;padding:2px 8px;border-radius:5px}
  .nt-tag.pending{background:rgba(59,130,246,.18);color:var(--accent)}
  .nt-tag.accepted{background:rgba(63,185,80,.15);color:var(--good)}
  .nt-tag.ignored,.nt-tag.info{background:rgba(110,118,129,.18);color:var(--muted)}
  .nt-tag.rejected{background:rgba(248,81,73,.15);color:var(--kill)}
  .nt-tag.MissionBroadcast,.nt-tag.MissionApplication{background:rgba(247,147,26,.14);color:#f7931a}
  .nt-tag.GroupApplication,.nt-tag.GroupOffer,.nt-tag.FederationInvite,.nt-tag.MultisigWalletInvite{background:rgba(56,139,253,.14);color:var(--accent)}
  .nt-tag.GroupApplicationDecision,.nt-tag.FederationInviteDecision{background:rgba(110,118,129,.18);color:var(--muted)}
  .nt-tag.WalletEscrow,.nt-tag.WalletPayout,.nt-tag.WalletWithdrawal{background:rgba(247,147,26,.14);color:#f7931a}
  .nt-meta{color:var(--muted);font-size:11.5px;font-family:'Cascadia Code',Consolas,monospace;word-break:break-all}
  .nt-body{font-size:13px;line-height:1.45;color:var(--text)}
  .nt-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:4px}
  .nt-btn{background:var(--accent);border:none;color:#fff;border-radius:7px;padding:6px 12px;
    font-size:12px;font-weight:600;cursor:pointer}
  .nt-btn:disabled{opacity:.45;cursor:default}
  .nt-btn.ghost{background:var(--panel2);border:1px solid var(--line);color:var(--text)}
  .nt-btn.good{background:var(--good)}
  .nt-empty{color:var(--muted);font-style:italic;padding:28px 16px;text-align:center}
  .nt-err{background:rgba(248,81,73,.12);color:var(--kill);margin:12px 16px;padding:8px 11px;
    border-radius:7px;font-size:12.5px}
  .bell{position:relative;background:var(--panel2);border:1px solid var(--line);color:var(--text);
    border-radius:7px;padding:5px 11px;font-size:14px;cursor:pointer;line-height:1}
  .bell:hover{border-color:var(--accent)}
  .bell.on{border-color:var(--accent);color:var(--accent)}
  .bell .dot{position:absolute;top:-4px;right:-4px;background:var(--accent);color:#fff;border-radius:999px;
    font-size:10px;font-weight:700;min-width:16px;padding:0 4px;line-height:16px;text-align:center}
`;

function shortKey (pk) {
  return pk ? pk.slice(0, 8) + '…' : '?';
}

function fmtTime (ts) {
  if (!ts) return '';
  try {
    const d = new Date(ts);
    return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch (_) {
    return String(ts).slice(0, 16);
  }
}

function kindLabel (kind) {
  const map = {
    MissionBroadcast: 'mission offer',
    MissionApplication: 'mission apply',
    MissionClaim: 'completion',
    MissionClaimDecision: 'completion decision',
    GroupApplication: 'join request',
    GroupApplicationDecision: 'join decision',
    GroupOffer: 'group share',
    FederationInvite: 'group invite',
    FederationInviteDecision: 'invite response',
    MultisigWalletInvite: 'multisig invite',
    GroupChangeProposal: 'proposal',
    WalletEscrow: 'escrow',
    WalletPayout: 'payout',
    WalletWithdrawal: 'withdrawal',
    DelegationRequest: 'signing request',
    CalendarEvent: 'event',
    EventReminder: 'reminder'
  };
  return map[kind] || (kind || 'notice');
}

function openTarget (item) {
  applyNotificationTarget(notificationTarget(item));
}

class Notifications extends React.Component {
  constructor (props) {
    super(props);
    this.state = {
      items: [],
      filter: 'pending', // pending | all | resolved
      loading: true,
      busyId: null,
      error: null,
      pubkey: null,
      pending: 0
    };
    this._timer = null;
  }

  componentDidMount () {
    this.ensureSession().then(() => this.refresh());
    this._timer = setInterval(() => this.refresh(), 5000);
    if (typeof window !== 'undefined') {
      window.addEventListener('gooncitizen:inbox', this._onInbox);
      window.addEventListener('gooncitizen:group-imported', this._onInbox);
    }
  }

  componentWillUnmount () {
    if (this._timer) clearInterval(this._timer);
    if (typeof window !== 'undefined') {
      window.removeEventListener('gooncitizen:inbox', this._onInbox);
      window.removeEventListener('gooncitizen:group-imported', this._onInbox);
    }
  }

  _onInbox = () => {
    this.refresh();
  };

  headers () {
    return { 'Content-Type': 'application/json' };
  }

  /** Who acts here: the app's identity, else this browser's Passport session (cookie). */
  async ensureSession () {
    const viewer = await currentViewer();
    const pubkey = (viewer && viewer.pubkey) || this.state.pubkey || null;
    if (pubkey !== this.state.pubkey) this.setState({ pubkey });
    return { pubkey };
  }

  async refresh () {
    try {
      if (!this.state.pubkey) await this.ensureSession();
      const res = await fetch(`${BASE}/inbox?scope=notifications`, { headers: this.headers() }).then((r) => r.json());
      const items = (res.data || []).slice()
        .sort((a, b) => String(b.ts || '').localeCompare(String(a.ts || '')));
      const pending = typeof res.pending === 'number'
        ? res.pending
        : items.filter((i) => i.actionable && i.status === 'pending').length;
      this.setState({ items, pending, loading: false, error: null });
      if (typeof this.props.onPendingCount === 'function') this.props.onPendingCount(pending);
    } catch (e) {
      this.setState({ loading: false, error: e.message });
    }
  }

  async actBroadcast (item, action) {
    const broadcastId = item.refs && item.refs.broadcastId;
    if (!broadcastId) return;
    if (this.state.busyId) return;
    this.setState({ busyId: item.id, error: null });
    try {
      if (!this.state.pubkey) await this.ensureSession();
      const res = await fetch(`${BASE}/missionbroadcasts/${encodeURIComponent(broadcastId)}/${action}`, {
        method: 'POST',
        headers: this.headers(),
        body: '{}'
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      this.setState({ busyId: null });
      await this.refresh();
      if (action === 'accept' && typeof window !== 'undefined') {
        const mid = (item.refs && item.refs.missionId) || null;
        if (mid) window.location.href = `/missions/${encodeURIComponent(mid)}`;
        else window.location.hash = 'missions';
      }
    } catch (e) {
      this.setState({ busyId: null, error: e.message });
    }
  }

  async actDelegationRequest (item, action) {
    const hash = item.refs && item.refs.request;
    if (!hash || this.state.busyId) return;
    this.setState({ busyId: item.id, error: null });
    try {
      if (!this.state.pubkey) await this.ensureSession();
      const res = await fetch(`${BASE}/delegation/requests/${encodeURIComponent(hash)}/${action}`, {
        method: 'POST',
        headers: this.headers(),
        body: '{}'
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      this.setState({ busyId: null });
      await this.refresh();
    } catch (e) {
      this.setState({ busyId: null, error: e.message });
    }
  }

  async dismiss (item) {
    if (this.state.busyId) return;
    this.setState({ busyId: item.id, error: null });
    try {
      const res = await fetch(`${BASE}/inbox/${encodeURIComponent(item.id)}/dismiss`, {
        method: 'POST',
        headers: this.headers(),
        body: '{}'
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      this.setState({ busyId: null });
      await this.refresh();
    } catch (e) {
      this.setState({ busyId: null, error: e.message });
    }
  }

  filtered () {
    const f = this.state.filter;
    if (f === 'pending') return this.state.items.filter((i) => i.status === 'pending');
    if (f === 'resolved') return this.state.items.filter((i) => i.status !== 'pending');
    return this.state.items;
  }

  async actFederationInvite (item, accept) {
    if (this.state.busyId) return;
    const refs = item.refs || {};
    const inviteId = refs.inviteId;
    const groupId = refs.groupId || refs.contractId || 'invite';
    if (!inviteId) {
      this.setState({ error: 'Invite is missing an invite id' });
      return;
    }
    this.setState({ busyId: item.id, error: null });
    try {
      if (!this.state.pubkey) await this.ensureSession();
      const res = await fetch(
        `${BASE}/groups/${encodeURIComponent(groupId)}/invites/${encodeURIComponent(inviteId)}/${accept ? 'accept' : 'reject'}`,
        { method: 'POST', headers: this.headers(), body: '{}' }
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      this.setState({ busyId: null });
      await this.refresh();
      if (accept && typeof window !== 'undefined') {
        window.location.href = `/groups/${encodeURIComponent(groupId)}`;
      }
    } catch (e) {
      this.setState({ busyId: null, error: e.message });
    }
  }

  async actGroupOffer (item, apply) {
    const groupId = item.refs && item.refs.groupId;
    if (!groupId) {
      this.setState({ error: 'Share is missing a group id' });
      return;
    }
    if (!apply) return this.dismiss(item);
    if (this.state.busyId) return;
    this.setState({ busyId: item.id, error: null });
    try {
      if (!this.state.pubkey) await this.ensureSession();
      const res = await fetch(`${BASE}/groups/${encodeURIComponent(groupId)}/applications`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({ message: 'Applied from Notifications' })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = json.error || `HTTP ${res.status}`;
        if (/already a member/i.test(msg)) {
          this.setState({ busyId: null });
          openTarget(item);
          return;
        }
        if (/only public groups/i.test(msg) || res.status === 403) {
          this.setState({ busyId: null });
          openTarget(item);
          return;
        }
        throw new Error(msg);
      }
      this.setState({ busyId: null });
      await this.refresh();
      openTarget(item);
    } catch (e) {
      this.setState({ busyId: null, error: e.message });
    }
  }

  async actGroupApplication (item, decision) {
    const applicationId = item.refs && item.refs.applicationId;
    if (!applicationId) {
      this.setState({ error: 'Join request is missing an application id' });
      return;
    }
    if (this.state.busyId) return;
    this.setState({ busyId: item.id, error: null });
    try {
      if (!this.state.pubkey) await this.ensureSession();
      const res = await fetch(
        `${BASE}/group-applications/${encodeURIComponent(applicationId)}/decision`,
        {
          method: 'POST',
          headers: this.headers(),
          body: JSON.stringify({ decision })
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      this.setState({ busyId: null });
      await this.refresh();
      if (decision === 'accept' && item.refs && item.refs.groupId) {
        applyNotificationTarget({ hash: `groups?id=${encodeURIComponent(item.refs.groupId)}&tab=members` });
      }
    } catch (e) {
      this.setState({ busyId: null, error: e.message });
    }
  }

  renderActions (item) {
    if (item.kind === 'DelegationRequest' && item.status === 'pending') {
      return React.createElement('div', { className: 'nt-row' },
        React.createElement('button', {
          className: 'nt-btn good',
          disabled: this.state.busyId === item.id,
          onClick: () => this.actDelegationRequest(item, 'sign')
        }, this.state.busyId === item.id ? '…' : 'Sign'),
        React.createElement('button', {
          className: 'nt-btn ghost',
          disabled: this.state.busyId === item.id,
          onClick: () => this.actDelegationRequest(item, 'decline')
        }, 'Decline')
      );
    }
    if (item.kind === 'MissionBroadcast' && item.status === 'pending') {
      return React.createElement('div', { className: 'nt-row' },
        React.createElement('button', {
          className: 'nt-btn good',
          disabled: this.state.busyId === item.id,
          onClick: () => this.actBroadcast(item, 'accept')
        }, this.state.busyId === item.id ? '…' : 'Join mission'),
        React.createElement('button', {
          className: 'nt-btn ghost',
          disabled: this.state.busyId === item.id,
          onClick: () => this.actBroadcast(item, 'ignore')
        }, 'Ignore'),
        React.createElement('button', {
          className: 'nt-btn ghost',
          onClick: () => openTarget(item)
        }, 'Open')
      );
    }
    if (item.kind === 'GroupOffer' && item.status === 'pending') {
      const vis = offerVisibility(item);
      const canApply = vis !== 'private';
      const expired = isInviteExpired(item);
      return React.createElement('div', { className: 'nt-row' },
        canApply
          ? React.createElement('button', {
            className: 'nt-btn good',
            disabled: expired || this.state.busyId === item.id || !(item.refs && item.refs.groupId),
            onClick: () => this.actGroupOffer(item, true)
          }, this.state.busyId === item.id ? '…' : (expired ? 'Expired' : 'Apply to join'))
          : null,
        React.createElement('button', {
          className: 'nt-btn ghost',
          disabled: this.state.busyId === item.id,
          onClick: () => this.actGroupOffer(item, false)
        }, 'Ignore'),
        React.createElement('button', {
          className: 'nt-btn ghost',
          onClick: () => openTarget(item)
        }, 'Open group')
      );
    }
    if (item.kind === 'GroupApplication' && item.status === 'pending') {
      const mine = isSelfSourced(item, this.state.pubkey);
      if (mine) {
        return React.createElement('div', { className: 'nt-row' },
          React.createElement('span', { className: 'nt-meta' }, 'Waiting for the creator to accept.'),
          React.createElement('button', {
            className: 'nt-btn ghost',
            onClick: () => openTarget(item)
          }, 'Open group')
        );
      }
      return React.createElement('div', { className: 'nt-row' },
        React.createElement('button', {
          className: 'nt-btn good',
          disabled: this.state.busyId === item.id || !(item.refs && item.refs.applicationId),
          onClick: () => this.actGroupApplication(item, 'accept')
        }, this.state.busyId === item.id ? '…' : 'Accept'),
        React.createElement('button', {
          className: 'nt-btn ghost',
          disabled: this.state.busyId === item.id || !(item.refs && item.refs.applicationId),
          onClick: () => this.actGroupApplication(item, 'reject')
        }, 'Reject'),
        React.createElement('button', {
          className: 'nt-btn ghost',
          onClick: () => openTarget(item)
        }, 'Open group')
      );
    }
    if ((item.kind === 'FederationInvite' || item.kind === 'MultisigWalletInvite') && item.status === 'pending') {
      const expired = isInviteExpired(item);
      return React.createElement('div', { className: 'nt-row' },
        React.createElement('button', {
          className: 'nt-btn good',
          disabled: expired || this.state.busyId === item.id || !(item.refs && item.refs.inviteId),
          onClick: () => this.actFederationInvite(item, true)
        }, this.state.busyId === item.id ? '…' : (expired
          ? 'Expired'
          : (item.kind === 'MultisigWalletInvite' ? 'Join wallet' : 'Accept'))),
        React.createElement('button', {
          className: 'nt-btn ghost',
          disabled: this.state.busyId === item.id || !(item.refs && item.refs.inviteId),
          onClick: () => this.actFederationInvite(item, false)
        }, 'Decline'),
        React.createElement('button', {
          className: 'nt-btn ghost',
          onClick: () => openTarget(item)
        }, 'Open')
      );
    }
    const buttons = [
      React.createElement('button', {
        key: 'open',
        className: 'nt-btn ghost',
        onClick: () => openTarget(item)
      }, item.refs && item.refs.missionId
        ? 'Open mission'
        : item.refs && item.refs.groupId && !item.refs.intelId
          ? 'Open group'
          : 'Open')
    ];
    if (item.status === 'pending') {
      buttons.push(React.createElement('button', {
        key: 'dismiss',
        className: 'nt-btn ghost',
        disabled: this.state.busyId === item.id,
        onClick: () => this.dismiss(item)
      }, 'Dismiss'));
    }
    return React.createElement('div', { className: 'nt-row' }, buttons);
  }

  renderItem (item) {
    const expiryLabel = formatInviteExpiryLabel(item);
    return React.createElement('div', {
      className: 'nt-item' + (item.status === 'pending' ? ' pending' : ''),
      key: item.id
    },
    React.createElement('div', { className: 'nt-head' },
      React.createElement('span', { className: 'nt-tag ' + (item.kind || 'info') }, kindLabel(item.kind)),
      React.createElement('span', { className: 'nt-tag ' + (item.status || 'info') }, item.status || 'info'),
      React.createElement('button', {
        type: 'button',
        className: 'nt-title',
        title: 'Open related page',
        onClick: () => openTarget(item)
      }, item.title),
      item.reward
        ? React.createElement('span', { className: 'nt-tag MissionBroadcast' }, '₿ ' + Number(item.reward).toLocaleString())
        : null
    ),
    item.body
      ? React.createElement('div', { className: 'nt-body' }, String(item.body).slice(0, 280))
      : null,
    React.createElement('div', { className: 'nt-meta' },
      fmtTime(item.ts) +
      (item.handle || item.source ? ' · ' + (item.handle || shortKey(item.source)) : '') +
      (item.source && item.handle ? ' · ' + shortKey(item.source) : '') +
      (item.resolvedAt ? ' · resolved ' + fmtTime(item.resolvedAt) : '') +
      (expiryLabel ? ' · ' + expiryLabel.toLowerCase() : '')
    ),
    this.renderActions(item)
    );
  }

  render () {
    const rows = this.filtered();
    const pending = this.state.pending;

    return React.createElement('div', { className: 'nt-wrap' },
      React.createElement('div', { className: 'nt-panel' },
        React.createElement('h2', null, '🔔 Notifications',
          React.createElement('span', { className: 'sub' },
            pending
              ? `${pending} pending · group shares, join requests, invites`
              : 'Group shares, join requests, invites, and wallet events')
        ),
        React.createElement('div', { className: 'nt-filters' },
          [['pending', 'Pending'], ['all', 'All'], ['resolved', 'Resolved']].map(([key, label]) =>
            React.createElement('button', {
              key,
              type: 'button',
              className: 'nt-chip' + (this.state.filter === key ? ' on' : ''),
              onClick: () => this.setState({ filter: key })
            }, label)
          )
        ),
        this.state.error ? React.createElement('div', { className: 'nt-err' }, this.state.error) : null,
        this.state.loading
          ? React.createElement('div', { className: 'nt-empty' }, 'loading…')
          : rows.length
            ? rows.map((item) => this.renderItem(item))
            : React.createElement('div', { className: 'nt-empty' },
              this.state.filter === 'pending'
                ? 'No pending notifications.'
                : 'No notifications yet — group shares, join requests, invites, and wallet events show up here.')
      )
    );
  }
}

Notifications.CSS = CSS;

module.exports = Notifications;
