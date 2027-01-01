'use strict';

/**
 * Dedicated mission page — `/missions/:id`.
 * Opened from the Missions register list (and broadcasts / deep links).
 */

const React = require('react');
const { readOfflineMode } = require('../functions/offlineMode');
const { currentViewer } = require('../functions/goonCitizenClientEnvironment');
const RegisterEventLog = require('./RegisterEventLog');
const { isMissionApprover } = require('../functions/missionRole');
const {
  shareClipboardText,
  shareNotice
} = require('../functions/groupJoinFlow');

const BASE = '/services/star-citizen';

const CSS = `
  .mpage{width:100%;max-width:none;margin:0;padding:12px 14px;display:grid;gap:16px;box-sizing:border-box}
  ${RegisterEventLog.CSS || ''}
  .mpage-back{color:var(--muted);font-size:13px;text-decoration:none;cursor:pointer;background:none;border:none;padding:0;font:inherit;text-align:left}
  .mpage-back:hover{color:var(--accent)}
  .mpage-hero{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:22px 24px}
  .mpage-hero h1{margin:0 0 8px;font-size:20px;display:flex;flex-wrap:wrap;gap:8px;align-items:center}
  .mpage-hero .sub{color:var(--muted);font-size:12.5px;line-height:1.5;word-break:break-all}
  .mpage-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
  .mpage-panel{background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:hidden}
  .mpage-panel h2{font-size:13px;margin:0;padding:12px 16px;border-bottom:1px solid var(--line);font-weight:600}
  .mpage-panel .body{padding:14px 16px;display:grid;gap:10px}
  .mpage-err{background:rgba(248,81,73,.12);color:var(--kill);border-radius:7px;padding:9px 12px;font-size:13px}
  .mpage-ok{background:rgba(63,185,80,.12);color:var(--good);border-radius:7px;padding:9px 12px;font-size:13px}
  .mpage-tag{font-size:10.5px;font-weight:700;padding:2px 8px;border-radius:5px;letter-spacing:.02em}
  .mpage-tag.open{background:rgba(56,139,253,.15);color:var(--accent)}
  .mpage-tag.assigned{background:rgba(210,153,34,.18);color:var(--warn)}
  .mpage-tag.completed{background:rgba(63,185,80,.15);color:var(--good)}
  .mpage-tag.cancelled,.mpage-tag.rejected{background:rgba(110,118,129,.18);color:var(--muted)}
  .mpage-tag.btc{background:rgba(210,153,34,.18);color:#d29922}
  .mpage-btn{background:var(--accent);border:none;color:#fff;border-radius:7px;padding:8px 14px;
    font-size:12.5px;font-weight:600;cursor:pointer}
  .mpage-btn:disabled{opacity:.45;cursor:default}
  .mpage-btn.ghost{background:var(--panel2);border:1px solid var(--line);color:var(--text)}
  .mpage-btn.good{background:var(--good)}
  .mpage-btn.warn{background:transparent;border:1px solid rgba(248,81,73,.45);color:var(--kill)}
  .mpage-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
  .mpage-kv{font-size:12.5px;color:var(--muted)}
  .mpage-kv b{color:var(--text);font-weight:600}
  .mpage-code{font-family:'Cascadia Code',Consolas,monospace;font-size:11.5px;word-break:break-all}
  .mpage-esc{background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:10px 12px;font-size:12.5px;display:grid;gap:6px}
  .mpage-esc code{font-size:11px;word-break:break-all}
`;

const SATS = (n) => Number(n || 0).toLocaleString();


function shortKey (pk) {
  return pk ? pk.slice(0, 12) + '…' : '—';
}

class MissionPage extends React.Component {
  constructor (props) {
    super(props);
    this.state = {
      pubkey: null,
      mission: null,
      applications: [],
      claims: [],
      loading: true,
      error: null,
      notice: null,
      busy: false,
      payoutAddr: '',
      psbt: null,
      events: [],
      groups: [],
      claimGroup: '',
      claimNote: '',
      claimPayout: '',
      claimOpen: false,
      reviewNote: {},
      offlineMode: false
    };
  }

  get missionId () {
    const m = String((typeof window !== 'undefined' && window.location.pathname) || '').match(/^\/missions\/([^/]+)/);
    return (m && decodeURIComponent(m[1])) || this.props.missionId || null;
  }

  componentDidMount () {
    this.boot();
  }

  headers () {
    return { 'Content-Type': 'application/json' };
  }

  async boot () {
    const offline = await readOfflineMode();
    this.setState({ offlineMode: offline === true });
    const viewer = await currentViewer();
    if (viewer) this.setState({ pubkey: viewer.pubkey });
    await this.load();
  }

  async load () {
    const id = this.missionId;
    if (!id) {
      this.setState({ loading: false, error: 'Missing mission id' });
      return;
    }
    // Refreshes after an action keep the page up instead of blanking it.
    this.setState({ loading: !this.state.mission });
    try {
      const [mRes, aRes, cRes, eRes, gRes] = await Promise.all([
        fetch(`${BASE}/missions/${encodeURIComponent(id)}`, { headers: this.headers() })
          .then((r) => r.json().then((j) => ({ ok: r.ok, j }))),
        fetch(`${BASE}/missions/${encodeURIComponent(id)}/applications`).then((r) => r.json()).catch(() => ({ data: [] })),
        fetch(`${BASE}/claims`).then((r) => r.json()).catch(() => ({ data: [] })),
        fetch(`${BASE}/inbox?missionId=${encodeURIComponent(id)}`).then((r) => r.json()).catch(() => ({ data: [] })),
        fetch(`${BASE}/groups`, { headers: this.headers() }).then((r) => r.json()).catch(() => ({ data: [] }))
      ]);
      if (!mRes.ok) throw new Error((mRes.j && mRes.j.error) || 'Mission not found');
      const claims = (cRes.data || []).filter((c) => c.missionId === id);
      this.setState({
        loading: false,
        mission: mRes.j.data,
        applications: aRes.data || [],
        claims,
        events: eRes.data || [],
        groups: gRes.data || [],
        error: null
      });
    } catch (e) {
      this.setState({ loading: false, error: e.message || String(e) });
    }
  }

  async post (path, payload) {
    const res = await fetch(`${BASE}${path}`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(payload || {})
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
    return json.data;
  }

  async act (fn, okMsg) {
    if (this.state.busy) return;
    this.setState({ busy: true, error: null, notice: null });
    try {
      await fn();
      this.setState({ busy: false, notice: okMsg || 'Done.' });
      await this.load();
    } catch (e) {
      this.setState({ busy: false, error: e.message });
    }
  }

  me () {
    return this.state.pubkey || this.props.identityPubkey || null;
  }

  approve (claim) {
    const m = this.state.mission;
    if (!m || !claim) return;
    return this.act(async () => {
      // The relay signs the canonical acceptance message with the local
      // authority key (desktop); hosted relays still need signatures here.
      await this.post(`/claims/${claim.id}/validate`, {
        decision: 'approve',
        officerId: this.me(),
        note: (this.state.reviewNote[claim.id] || '').trim() || undefined
      });
    }, 'Completion approved — reward unlocked.');
  }

  reject (claim) {
    return this.act(async () => {
      await this.post(`/claims/${claim.id}/validate`, {
        decision: 'reject',
        note: (this.state.reviewNote[claim.id] || '').trim() || undefined,
        officerId: this.me()
      });
    }, 'Completion rejected — claimant may resubmit.');
  }

  goBack () {
    if (typeof window === 'undefined') return;
    if (window.history.length > 1) window.history.back();
    else window.location.href = '/#missions';
  }

  shareUrl () {
    const m = this.state.mission;
    if (!m || typeof window === 'undefined') return '';
    return `${window.location.origin}/missions/${encodeURIComponent(m.id)}`;
  }

  async share () {
    const m = this.state.mission;
    if (!m || this.state.busy) return;
    this.setState({ busy: true, error: null, notice: null });
    try {
      const res = await fetch(`${BASE}/missions/${encodeURIComponent(m.id)}/share`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({ relay: true })
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      const data = json.data || {};
      const url = shareClipboardText(data);
      if (!url) throw new Error('This Fabric node did not return a share code. Try Share again.');
      const page = this.shareUrl();
      try {
        await navigator.clipboard.writeText(url);
        this.setState({
          busy: false,
          notice: shareNotice(data, page),
          error: data.relayed ? null : (data.relayError || null)
        });
      } catch (_) {
        this.setState({
          busy: false,
          notice: shareNotice(data, page) + ' ' + url,
          error: data.relayed ? null : (data.relayError || null)
        });
      }
    } catch (e) {
      const url = this.shareUrl();
      try {
        await navigator.clipboard.writeText(url);
        this.setState({
          busy: false,
          notice: 'Page link copied (Fabric share failed: ' + e.message + ').',
          error: e.message
        });
      } catch (_) {
        this.setState({ busy: false, error: e.message, notice: url });
      }
    }
  }

  /** Sign the payout with the local authority key; broadcast at threshold. */
  async payOut (m, e, groupPayee) {
    if (this.state.busy) return;
    this.setState({ busy: true, error: null, notice: null });
    try {
      const toAddress = groupPayee
        ? (e.payeeAddress || undefined)
        : (this.state.payoutAddr.trim() || e.payeeAddress || undefined);
      if (!e.payoutPsbt || (toAddress && e.payoutAddress && toAddress !== e.payoutAddress)) {
        await this.post(`/missions/${m.id}/payout`, { toAddress });
      }
      const out = await this.post(`/missions/${m.id}/payout`, { sign: true, toAddress });
      const notice = out && out.txid
        ? 'Payout sent.'
        : `Signed. ${out.threshold - out.signatures} more authority signature(s) needed before the payout is sent.`;
      this.setState({ busy: false, notice, psbt: out && out.txid ? null : out });
      await this.load();
    } catch (err) {
      this.setState({ busy: false, error: err.message });
    }
  }

  renderEscrow () {
    const m = this.state.mission;
    const e = m && m.escrow;
    if (!e) return null;
    const groupPayee = e.payeeKind === 'group';
    return React.createElement('div', { className: 'mpage-esc' },
      React.createElement('div', null, React.createElement('b', null, 'Escrow'), ' · ', e.status || 'pending'),
      e.address ? React.createElement('div', null, 'address ', React.createElement('code', null, e.address)) : null,
      e.amountSats != null ? React.createElement('div', null, SATS(e.amountSats), ' sats') : null,
      e.status === 'payable' && groupPayee
        ? React.createElement('div', null,
          'payee: group wallet ',
          e.payeeAddress
            ? React.createElement('code', null, e.payeeAddress)
            : React.createElement('span', { style: { color: 'var(--muted)' } }, '(unavailable)'))
        : null,
      e.status === 'payable' && e.mode !== 'bitcoin'
        ? React.createElement('div', { style: { color: 'var(--muted)' } }, 'Ledger obligation — settle the reward outside the app.')
        : null,
      e.status === 'payable' && e.mode === 'bitcoin'
        ? React.createElement('div', { className: 'mpage-row' },
          groupPayee
            ? null
            : React.createElement('input', {
              type: 'text',
              placeholder: 'payout address (optional)',
              value: this.state.payoutAddr,
              onChange: (ev) => this.setState({ payoutAddr: ev.target.value }),
              style: {
                flex: 1, background: 'var(--panel)', border: '1px solid var(--line)',
                color: 'var(--text)', borderRadius: 7, padding: '7px 10px', fontSize: 12
              }
            }),
          React.createElement('button', {
            className: 'mpage-btn',
            disabled: this.state.busy || (groupPayee ? !e.payeeAddress : !(this.state.payoutAddr.trim() || e.payeeAddress)),
            title: 'Sign with your unlocked authority identity and broadcast once enough authorities have signed',
            onClick: () => this.payOut(m, e, groupPayee)
          }, groupPayee ? 'Pay out to group wallet' : 'Pay out')
        )
        : null,
      e.status === 'payable' && e.mode === 'bitcoin' && !groupPayee && e.payeeAddress
        ? React.createElement('div', { style: { color: 'var(--muted)', fontSize: 12 } }, 'The claimant asked to be paid at ', React.createElement('code', null, e.payeeAddress), '. Leave the address blank to use it.')
        : null,
      this.state.psbt
        ? React.createElement('div', null,
          React.createElement('div', { style: { color: 'var(--muted)', fontSize: 12 } },
            `Signed by ${this.state.psbt.signatures} of ${this.state.psbt.threshold} authorities. Send this PSBT to another authority to sign, or sign it in your own wallet:`),
          React.createElement('textarea', { className: 'mpage-code', readOnly: true, value: this.state.psbt.psbt, rows: 3, style: { width: '100%' } }))
        : null,
      e.status === 'paid' ? React.createElement('div', null, 'paid — txid ', React.createElement('code', null, e.payoutTxid)) : null
    );
  }

  render () {
    if (this.state.loading) {
      return React.createElement('div', { className: 'mpage' },
        React.createElement('div', { style: { color: 'var(--muted)' } }, 'Loading mission…'));
    }
    if (this.state.error && !this.state.mission) {
      return React.createElement('div', { className: 'mpage' },
        React.createElement('button', { type: 'button', className: 'mpage-back', onClick: () => this.goBack() }, '← Back to missions'),
        React.createElement('div', { className: 'mpage-err' }, this.state.error)
      );
    }
    const m = this.state.mission;
    const me = this.me();
    const apps = this.state.applications.filter((a) => a.status === 'pending');
    const pendingClaims = this.state.claims.filter((c) => c.status === 'pending');
    const participants = Array.isArray(m.participantIds) && m.participantIds.length
      ? m.participantIds
      : (m.assigneeId ? [m.assigneeId] : []);
    const isCreator = me && m.createdBy === me;
    const isParticipant = me && participants.includes(me);
    const isApprover = isMissionApprover(m, me);
    const applied = this.state.applications.some((a) => a.applicantId === me && a.status === 'pending');
    const joinable = m.source !== 'gamelog' && (m.status === 'open' || m.status === 'assigned' || m.status === 'in_progress');
    const myPendingClaim = pendingClaims.find((c) => c.claimantId === me);
    const canSubmit = joinable && me && !myPendingClaim && m.status !== 'completed' &&
      (isParticipant || isCreator);
    const myGroups = (this.state.groups || []).filter((g) => me && Array.isArray(g.members) && g.members.includes(me));

    return React.createElement('div', { className: 'mpage' },
      React.createElement('button', { type: 'button', className: 'mpage-back', onClick: () => this.goBack() }, '← Back to missions'),
      React.createElement('div', { className: 'mpage-hero' },
        React.createElement('h1', null,
          m.title || '(untitled)',
          React.createElement('span', { className: 'mpage-tag ' + (m.status || 'open') }, m.status || 'open'),
          m.reward ? React.createElement('span', { className: 'mpage-tag btc' }, '₿ ' + SATS(m.reward)) : null
        ),
        React.createElement('div', { className: 'sub' }, m.id),
        m.status === 'open' && isCreator && !this.state.offlineMode
          ? React.createElement('div', { className: 'mpage-actions' },
            React.createElement('button', {
              className: 'mpage-btn',
              disabled: this.state.busy,
              title: 'Copy a fabric: share others paste via Import… to get a mission offer',
              onClick: () => this.share()
            }, 'Share')
          )
          : null
      ),
      this.state.error ? React.createElement('div', { className: 'mpage-err' }, this.state.error) : null,
      this.state.notice ? React.createElement('div', { className: 'mpage-ok' }, this.state.notice) : null,
      React.createElement('div', { className: 'mpage-panel' },
        React.createElement('h2', null, 'Details'),
        React.createElement('div', { className: 'body' },
          React.createElement('div', { className: 'mpage-kv' },
            'Created by ', React.createElement('b', { className: 'mpage-code' }, shortKey(m.createdBy))),
          participants.length
            ? React.createElement('div', { className: 'mpage-kv' },
              'Participants ', React.createElement('b', null, String(participants.length)),
              isParticipant ? ' (you’re in)' : '')
            : null,
          m.groupId
            ? React.createElement('div', { className: 'mpage-kv' },
              'Group ', React.createElement('b', { className: 'mpage-code' }, m.groupId),
              m.authorities
                ? ` · ${m.authorities.threshold}-of-${(m.authorities.keys || []).length} authorities`
                : null)
            : null,
          m.createdAt
            ? React.createElement('div', { className: 'mpage-kv' }, 'Opened ', React.createElement('b', null, String(m.createdAt).slice(0, 19)))
            : null,
          this.renderEscrow()
        )
      ),
      React.createElement('div', { className: 'mpage-panel' },
        React.createElement('h2', null, 'Actions'),
        React.createElement('div', { className: 'body' },
          React.createElement('div', { className: 'mpage-row' },
            joinable && isCreator && !this.state.offlineMode
              ? React.createElement(React.Fragment, null,
                React.createElement('button', {
                  className: 'mpage-btn ghost',
                  disabled: this.state.busy,
                  onClick: () => this.act(
                    () => this.post(`/missions/${m.id}/broadcast`, { scope: 'global' }),
                    'Shared to the network.'
                  )
                }, 'Share to network'),
                m.groupId
                  ? React.createElement('button', {
                    className: 'mpage-btn ghost',
                    disabled: this.state.busy,
                    onClick: () => this.act(
                      () => this.post(`/missions/${m.id}/broadcast`, { scope: 'group', groupId: m.groupId }),
                      'Shared to the group.'
                    )
                  }, 'Share to group')
                  : null
              )
              : null,
            joinable && me && !isCreator && !applied && !isParticipant
              ? React.createElement('button', {
                className: 'mpage-btn ghost',
                disabled: this.state.busy,
                onClick: () => this.act(
                  () => this.post(`/missions/${m.id}/apply`, { applicantId: me }),
                  'Applied.'
                )
              }, 'Apply')
              : null,
            applied ? React.createElement('span', { style: { color: 'var(--muted)', fontSize: 12 } }, 'application pending') : null,
            isParticipant && joinable
              ? React.createElement('span', { style: { color: 'var(--good)', fontSize: 12 } }, 'You’re in')
              : null,
            ...apps.map((a) => (isCreator || isApprover)
              ? React.createElement('button', {
                className: 'mpage-btn',
                key: a.id,
                disabled: this.state.busy,
                onClick: () => this.act(
                  () => this.post(`/applications/${a.id}/decision`, { decision: 'accept', officerId: me }),
                  'Participant accepted.'
                )
              }, `Accept ${shortKey(a.applicantId)}`)
              : null),
            canSubmit
              ? React.createElement('button', {
                className: 'mpage-btn',
                disabled: this.state.busy,
                onClick: () => this.setState({ claimOpen: true })
              }, '✔ Submit completion')
              : null,
            myPendingClaim
              ? React.createElement('span', { style: { color: 'var(--warn)', fontSize: 12 } }, 'Completion submitted — awaiting review')
              : null
          ),
          this.state.claimOpen
            ? React.createElement('div', { className: 'mpage-esc' },
              React.createElement('div', { className: 'mpage-kv' }, 'Note'),
              React.createElement('input', {
                value: this.state.claimNote,
                onChange: (e) => this.setState({ claimNote: e.target.value }),
                placeholder: 'Optional note',
                style: {
                  background: 'var(--panel)', border: '1px solid var(--line)',
                  color: 'var(--text)', borderRadius: 7, padding: '7px 10px', fontSize: 12
                }
              }),
              Number(m.reward) > 0 && !this.state.claimGroup
                ? React.createElement(React.Fragment, null,
                  React.createElement('div', { className: 'mpage-kv' }, 'Your Bitcoin payout address (optional)'),
                  React.createElement('input', {
                    value: this.state.claimPayout,
                    onChange: (e) => this.setState({ claimPayout: e.target.value }),
                    placeholder: 'bc1… / tb1… / bcrt1… — where the reward is paid',
                    style: {
                      background: 'var(--panel)', border: '1px solid var(--line)',
                      color: 'var(--text)', borderRadius: 7, padding: '7px 10px', fontSize: 12
                    }
                  }))
                : null,
              React.createElement('div', { className: 'mpage-kv' }, 'Completion group (optional)'),
              React.createElement('select', {
                value: this.state.claimGroup,
                onChange: (e) => this.setState({ claimGroup: e.target.value }),
                style: {
                  background: 'var(--panel)', border: '1px solid var(--line)',
                  color: 'var(--text)', borderRadius: 7, padding: '7px 10px', fontSize: 12
                }
              },
                React.createElement('option', { value: '' }, 'Individual — pay me'),
                myGroups.map((g) => React.createElement('option', { key: g.id, value: g.id },
                  `${g.name || g.id}`))
              ),
              React.createElement('div', { className: 'mpage-row' },
                React.createElement('button', {
                  className: 'mpage-btn',
                  disabled: this.state.busy,
                  onClick: () => this.act(async () => {
                    await this.post(`/missions/${m.id}/claim`, {
                      claimantId: me,
                      note: this.state.claimNote.trim() || undefined,
                      completionGroupId: this.state.claimGroup.trim() || undefined,
                      payoutAddress: (!this.state.claimGroup && this.state.claimPayout.trim()) || undefined
                    });
                    this.setState({ claimOpen: false, claimGroup: '', claimNote: '', claimPayout: '' });
                  }, 'Completion submitted — awaiting approval.')
                }, 'Submit'),
                React.createElement('button', {
                  className: 'mpage-btn ghost',
                  onClick: () => this.setState({ claimOpen: false })
                }, 'Cancel')
              )
            )
            : null,
          pendingClaims.length
            ? React.createElement('div', { className: 'mpage-esc' },
              React.createElement('div', { className: 'mpage-kv' },
                React.createElement('b', null, isApprover ? 'Review completions' : 'Pending completions')),
              ...pendingClaims.map((c) => React.createElement('div', { key: c.id, style: { display: 'grid', gap: 6 } },
                React.createElement('div', { className: 'mpage-code' },
                  shortKey(c.claimantId),
                  c.note ? ` — ${String(c.note).slice(0, 200)}` : ' — (no note)'
                ),
                isApprover
                  ? React.createElement(React.Fragment, null,
                    React.createElement('input', {
                      value: this.state.reviewNote[c.id] || '',
                      placeholder: 'Review note (optional)',
                      onChange: (e) => this.setState({
                        reviewNote: Object.assign({}, this.state.reviewNote, { [c.id]: e.target.value })
                      }),
                      style: {
                        background: 'var(--panel)', border: '1px solid var(--line)',
                        color: 'var(--text)', borderRadius: 7, padding: '7px 10px', fontSize: 12
                      }
                    }),
                    React.createElement('div', { className: 'mpage-row' },
                      React.createElement('button', {
                        className: 'mpage-btn good',
                        disabled: this.state.busy,
                        onClick: () => this.approve(c)
                      }, 'Approve'),
                      React.createElement('button', {
                        className: 'mpage-btn warn',
                        disabled: this.state.busy,
                        onClick: () => this.reject(c)
                      }, 'Reject')
                    )
                  )
                  : React.createElement('div', { className: 'mpage-kv' }, 'Awaiting authority review')
              ))
            )
            : null
        )
      ),
      apps.length
        ? React.createElement('div', { className: 'mpage-panel' },
          React.createElement('h2', null, 'Pending applications'),
          React.createElement('div', { className: 'body' },
            apps.map((a) => React.createElement('div', {
              key: a.id,
              className: 'mpage-code',
              style: { marginBottom: 4 }
            }, a.applicantId, a.message ? ` — ${a.message}` : ''))
          )
        )
        : null,
      React.createElement('div', { className: 'mpage-panel' },
        React.createElement('h2', null, 'Activity'),
        React.createElement('div', { className: 'body' },
          React.createElement(RegisterEventLog, {
            items: this.state.events,
            empty: 'No mission events yet — applications, acceptances, and claims will appear here.'
          })
        )
      )
    );
  }
}

MissionPage.CSS = CSS;
MissionPage.missionIdFromLocation = function () {
  const m = String((typeof window !== 'undefined' && window.location.pathname) || '').match(/^\/missions\/([^/]+)/);
  return m ? decodeURIComponent(m[1]) : null;
};

module.exports = MissionPage;
