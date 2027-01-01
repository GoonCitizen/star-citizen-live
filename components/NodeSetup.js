'use strict';

/**
 * Node operator setup — the first-launch walkthrough that configures this
 * GoonCitizen node, after the identity is created (`components/Onboarding.js`).
 *
 * It follows Hub's first-time setup (the flow Sensemaker inherits too): a
 * Welcome, a System step listing `GET /services/setup/checks` in Hub's row
 * shape (Next waits only for required rows), the node's own steps, and one
 * Review that shows every change before anything is saved. Answers, presets,
 * and the plan come from LiveRelay (`/services/star-citizen/setup`,
 * `functions/nodeSetup.js`); this component only collects and shows them.
 *
 * `NodeSetupGate` decides whether to show it: a local node whose setup was
 * never run or skipped. Settings → General → "Run setup again" opens it with
 * `rerun`.
 */

const React = require('react');

const h = React.createElement;
const BASE = '/services/star-citizen/setup';

const CSS = `
  .ns-card{width:min(820px,94vw);display:grid;grid-template-columns:180px 1fr;gap:0;padding:0;overflow:hidden}
  .ns-rail{background:var(--panel2);border-right:1px solid var(--line);padding:22px 0}
  .ns-rail .ns-brand{font-weight:700;font-size:13px;padding:0 18px 14px;color:var(--muted)}
  .ns-step{display:flex;gap:9px;align-items:center;padding:7px 18px;font-size:13px;color:var(--muted);border:none;background:none;width:100%;text-align:left;cursor:pointer}
  .ns-step:disabled{cursor:default}
  .ns-step.on{color:var(--text);font-weight:600;background:var(--panel)}
  .ns-step i{font-style:normal;width:18px;height:18px;border-radius:50%;border:1px solid var(--line);display:inline-flex;align-items:center;justify-content:center;font-size:10.5px}
  .ns-step.done i{background:var(--accent);border-color:var(--accent);color:#fff}
  .ns-main{padding:24px 28px;max-height:88vh;overflow:auto}
  .ns-main h2{margin:0 0 4px;font-size:19px}
  .ns-presets{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin:12px 0}
  .ns-preset{border:1px solid var(--line);border-radius:9px;padding:10px 12px;cursor:pointer;background:var(--bg);text-align:left;color:var(--text)}
  .ns-preset.on{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent) inset}
  .ns-preset b{display:block;font-size:13.5px;margin-bottom:3px}
  .ns-preset span{font-size:12px;color:var(--muted);line-height:1.4}
  .ns-toggle{display:flex;gap:9px;align-items:flex-start;margin:10px 0;font-size:13.5px;cursor:pointer}
  .ns-hint{display:block;color:var(--muted);font-size:12px;margin-top:2px;line-height:1.4}
  .ns-field-error{color:var(--kill);font-size:12px;margin-top:4px}
  .ns-checks{width:100%;border-collapse:collapse;font-size:13px;margin:10px 0}
  .ns-checks td{padding:6px 4px;border-bottom:1px solid var(--line);vertical-align:top}
  .ns-checks .ok{color:var(--good,#3fb950)} .ns-checks .no{color:var(--kill)} .ns-checks .opt{color:var(--muted)}
  .ns-plan{background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:10px 12px;font-size:12.5px;line-height:1.7;margin:10px 0}
  .ns-plan div{border-bottom:1px dashed var(--line)} .ns-plan div:last-child{border-bottom:none}
  .ns-field select{width:100%;background:var(--bg);border:1px solid var(--line);color:var(--text);border-radius:7px;padding:9px 11px;font-size:13.5px}
  @media (max-width:640px){.ns-card{grid-template-columns:1fr}.ns-rail{display:none}.ns-presets{grid-template-columns:1fr}}
`;

/** One line under each field. */
const HINTS = {
  nickname: 'Shown in chat and to peers. Your identity key stays the real id.',
  scHandle: 'Your RSI handle, on your profile.',
  logfile: 'Leave empty to find Star Citizen on its own.',
  channel: 'Only when you have several channels installed (LIVE, PTU, …).',
  offlineMode: 'No Fabric network, Discord, voice, wallet, or sharing. Your Game.log is still read.',
  keepDefaultSeeds: 'hub.fabric.pub, hub.goon.vc, and relay.goon.vc relay chat, groups, and shares.',
  fabricPort: 'The port your Fabric peer listens on (7777).',
  fabricAdvertiseHost: 'Optional: a public hostname or IP others can dial directly.',
  broadcastPeering: 'Tells the mesh how to reach this node: through relay.goon.vc, hub.goon.vc, and hub.fabric.pub (and any peer you mark as a rendezvous on the Peers tab), or directly at the public host above.',
  httpSharedMode: 'Lets other devices on your network open this dashboard.',
  shareLogsGlobal: 'Missions, deaths, and logins from your Game.log go to every connected peer. You can share with chosen peers instead, on the Peers tab.',
  sharePresence: 'Your ship, location, and status.',
  presenceVisibility: 'Private keeps it to you; groups shares it with groups you choose later.',
  sharePlaytimes: 'A weekday × hour grid, on your profile for your groups.',
  shareDiscordCatalog: 'Servers, channels, and recent messages your bot can see, for groups you belong to.',
  groupChatSeal: 'Encrypt group chat you send to your groups\' members.',
  discordBotEnable: 'Relays your log to a Discord channel and bridges chat.',
  discordAppId: 'From the Discord Developer Portal.',
  discordChannel: 'Where the bot announces missions and joins.',
  discordToken: 'Saved to discord.secrets.json on this computer and never shown again.',
  snapshotsEnabled: 'Small screenshots for your Library, on this computer only.',
  openAtLogin: 'Starts hidden in the tray when you log in.',
  identityAutoLockMinutes: 'Locks your keys after this long without use.'
};

const STEP_TEXT = {
  welcome: [
    'Setup configures this node in a few minutes. Every answer is a setting you can change later in Settings.',
    'Nothing about your play leaves this computer unless you turn it on here or later.',
    'It works like setting up a Fabric Hub: check this computer, answer a few questions, review, apply.'
  ],
  system: ['What this computer and the network look like right now. Only required checks hold setup back.'],
  node: ['Pick how you\'ll use GoonCitizen. It fills the next steps; you can change any of it.'],
  game: ['GoonCitizen only ever reads your Game.log. It never changes your Star Citizen install.'],
  network: ['Your node talks to other players over the Fabric network.'],
  sharing: ['All off unless your preset turned something on. Chat and mission broadcasts work either way.'],
  integrations: ['Optional extras. Skip any of them.']
};

/** Whether a field is shown, given the other answers. */
function visible (name, answers, view) {
  const offline = answers.offlineMode === true;
  const networkOnly = ['keepDefaultSeeds', 'fabricPort', 'fabricAdvertiseHost', 'broadcastPeering', 'httpSharedMode'];
  if (offline && networkOnly.includes(name)) return false;
  if (name === 'presenceVisibility') return answers.sharePresence === true;
  if (['discordAppId', 'discordChannel', 'discordToken'].includes(name)) return answers.discordBotEnable === true;
  if (name === 'snapshotIntervalSeconds') return answers.snapshotsEnabled === true;
  if (name === 'openAtLogin') {
    const hasShell = typeof window !== 'undefined' && window.electronAPI && typeof window.electronAPI.setOpenAtLogin === 'function';
    return hasShell || answers.openAtLogin !== null;
  }
  if (name === 'preset' || name === 'telemetry') return false; // own controls
  return !!view;
}

async function call (path, opts = {}) {
  const res = await fetch(path, Object.assign({ headers: { 'Content-Type': 'application/json', Accept: 'application/json' } }, opts));
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(j.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.errors = j.errors;
    throw err;
  }
  return j;
}

class NodeSetup extends React.Component {
  constructor (props) {
    super(props);
    this.state = {
      loading: true,
      error: null,
      view: props.view || null,
      answers: props.view ? Object.assign({}, props.view.answers) : {},
      step: 0,
      checks: null,
      checking: false,
      preview: null,
      applying: false,
      result: null
    };
  }

  async componentDidMount () {
    if (this.state.view) {
      this.setState({ loading: false });
      return;
    }
    try {
      const view = await call(BASE);
      this.setState({ loading: false, view, answers: Object.assign({}, view.answers) });
    } catch (e) {
      this.setState({ loading: false, error: e.message });
    }
  }

  steps () {
    return (this.state.view && this.state.view.steps) || [];
  }

  current () {
    return this.steps()[this.state.step] || { id: 'welcome' };
  }

  set (name, value) {
    this.setState((st) => ({ answers: Object.assign({}, st.answers, { [name]: value }), preview: null }));
  }

  pickPreset (id) {
    // Same rule as functions/nodeSetup.js#applyPreset, so the screen matches the plan.
    const view = this.state.view;
    const answers = Object.assign({}, this.state.answers, { preset: id });
    const presetAnswers = (view && view.presetAnswers) || {};
    for (const map of Object.values(presetAnswers)) {
      for (const k of Object.keys(map)) if (k in answers) answers[k] = (view.runtimeDefaults || {})[k];
    }
    Object.assign(answers, presetAnswers[id] || {});
    this.setState({ answers, preview: null });
  }

  async loadChecks () {
    this.setState({ checking: true });
    try {
      const j = await call('/services/setup/checks');
      this.setState({ checks: j.checks || [], checking: false });
    } catch (e) {
      this.setState({ checks: [], checking: false, error: e.message });
    }
  }

  async go (index) {
    const steps = this.steps();
    const next = Math.max(0, Math.min(index, steps.length - 1));
    this.setState({ step: next, error: null });
    const id = steps[next] && steps[next].id;
    if (id === 'system' && !this.state.checks) await this.loadChecks();
    if (id === 'review') await this.loadPreview();
  }

  async loadPreview () {
    try {
      const j = await call(`${BASE}/preview`, { method: 'POST', body: JSON.stringify({ answers: this.state.answers }) });
      this.setState({ preview: j });
    } catch (e) {
      this.setState({ error: e.message });
    }
  }

  async skip () {
    try { await call(`${BASE}/skip`, { method: 'POST', body: '{}' }); } catch (_) { /* best effort */ }
    if (this.props.onClose) this.props.onClose({ skipped: true });
  }

  async apply () {
    this.setState({ applying: true, error: null });
    try {
      const view = this.state.view || {};
      const force = this.props.rerun === true || !!(view.status && view.status.configured);
      const result = await call(BASE, { method: 'POST', body: JSON.stringify({ answers: this.state.answers, force }) });
      const api = typeof window !== 'undefined' ? window.electronAPI : null;
      if (api && typeof api.setOpenAtLogin === 'function' && typeof this.state.answers.openAtLogin === 'boolean') {
        try { await api.setOpenAtLogin(this.state.answers.openAtLogin); } catch (_) {}
      }
      this.setState({ applying: false, result });
      if (this.props.onApplied) this.props.onApplied(result);
    } catch (e) {
      this.setState({ applying: false, error: e.message, preview: e.errors ? { errors: e.errors, lines: [] } : this.state.preview });
    }
  }

  blocked () {
    const checks = this.state.checks || [];
    return checks.some((r) => r.required && !r.ok);
  }

  fieldErrors () {
    const errs = (this.state.preview && this.state.preview.errors) || [];
    return Object.fromEntries(errs.map((e) => [e.field, e.error]));
  }

  renderField (f) {
    const { answers, view } = this.state;
    if (!visible(f.name, answers, view)) return null;
    const v = answers[f.name];
    const err = this.fieldErrors()[f.name];
    const hint = HINTS[f.name] ? h('span', { className: 'ns-hint' }, HINTS[f.name]) : null;
    const errorEl = err ? h('div', { className: 'ns-field-error' }, err) : null;
    if (f.kind === 'bool') {
      return h('label', { key: f.name, className: 'ns-toggle' },
        h('input', { type: 'checkbox', checked: v === true, onChange: (e) => this.set(f.name, e.target.checked), 'data-field': f.name }),
        h('span', null, f.label, hint, errorEl));
    }
    let control;
    if (f.kind === 'channel') {
      control = h('select', { value: v || '', onChange: (e) => this.set(f.name, e.target.value), 'data-field': f.name },
        h('option', { value: '' }, 'Find it automatically'),
        ['LIVE', 'PTU', 'EPTU', 'HOTFIX', 'TECH-PREVIEW'].map((c) => h('option', { key: c, value: c }, c)));
    } else if (f.kind === 'visibility') {
      control = h('select', { value: v || 'private', onChange: (e) => this.set(f.name, e.target.value), 'data-field': f.name },
        [['private', 'Only me'], ['peers', 'Connected peers'], ['groups', 'Groups I choose'], ['public', 'Everyone']]
          .map(([k, t]) => h('option', { key: k, value: k }, t)));
    } else {
      const number = ['port', 'seconds', 'minutes'].includes(f.kind);
      const placeholder = f.name === 'logfile' && view && view.runtime && view.runtime.logfile ? view.runtime.logfile : undefined;
      const savedToken = f.name === 'discordToken' && view && view.secrets && view.secrets.discordToken;
      control = h('input', {
        type: f.kind === 'secret' ? 'password' : (number ? 'number' : 'text'),
        value: v == null ? '' : v,
        placeholder: savedToken ? 'Saved — leave empty to keep it' : placeholder,
        autoComplete: 'off',
        spellCheck: false,
        onChange: (e) => this.set(f.name, number ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value),
        'data-field': f.name
      });
    }
    return h('div', { key: f.name, className: 'ob-field ns-field' }, h('label', null, f.label), control, hint, errorEl);
  }

  renderStepBody (id) {
    const { view, answers } = this.state;
    const fields = ((view && view.fields) || []).filter((f) => f.step === id);
    const intro = (STEP_TEXT[id] || []).map((t, i) => h('p', { key: i, className: 'sub', style: { margin: '0 0 8px' } }, t));
    if (id === 'system') {
      const checks = this.state.checks;
      return h(React.Fragment, null, intro,
        !checks
          ? h('p', { className: 'sub' }, 'Checking this computer…')
          : h('table', { className: 'ns-checks', 'data-testid': 'setup-system-checks' },
            h('tbody', null, checks.map((r) => h('tr', { key: r.id, 'data-check': r.id },
              h('td', null, r.label, r.required ? null : h('span', { className: 'ns-hint' }, 'Not required')),
              h('td', { className: r.ok ? 'ok' : (r.required ? 'no' : 'opt') }, r.ok ? '✓ ' : (r.required ? '✕ ' : '· '), r.detail || (r.ok ? 'Ready' : 'Not ready')))))),
        h('button', { className: 'ob-btn ghost', disabled: this.state.checking, onClick: () => this.loadChecks() }, this.state.checking ? 'Checking…' : 'Check again'));
    }
    if (id === 'node') {
      return h(React.Fragment, null, intro,
        h('div', { className: 'ns-presets', role: 'radiogroup' },
          ((view && view.presets) || []).map((p) => h('button', {
            key: p.id,
            type: 'button',
            role: 'radio',
            'aria-checked': answers.preset === p.id,
            className: 'ns-preset' + (answers.preset === p.id ? ' on' : ''),
            onClick: () => this.pickPreset(p.id),
            'data-preset': p.id
          }, h('b', null, p.label), h('span', null, p.description)))),
        fields.map((f) => this.renderField(f)));
    }
    if (id === 'integrations') {
      const tm = answers.telemetry;
      const showTelemetry = fields.some((f) => f.name === 'telemetry');
      return h(React.Fragment, null, intro,
        fields.map((f) => this.renderField(f)),
        showTelemetry && tm !== 'keep'
          ? h('div', { className: 'ob-field' },
            h('label', null, 'Game telemetry (Star Citizen 5.0+)'),
            [['now', 'Set it up after this — its own walkthrough explains what it reads, and you agree there'],
              ['later', 'Later (the dashboard reminds me once)'],
              ['skip', 'Not for me']].map(([k, t]) => h('label', { key: k, className: 'ns-toggle' },
              h('input', { type: 'radio', name: 'ns-telemetry', checked: tm === k, onChange: () => this.set('telemetry', k), 'data-telemetry': k }),
              h('span', null, t))))
          : (showTelemetry ? h('p', { className: 'sub' }, 'Game telemetry is already set up (Settings → Game & overlay).') : null));
    }
    if (id === 'review') {
      const p = this.state.preview;
      const errors = (p && p.errors) || [];
      return h(React.Fragment, null,
        h('p', { className: 'sub' }, 'These settings change when you press Apply. Nothing has been saved yet.'),
        !p ? h('p', { className: 'sub' }, 'Preparing…') : null,
        errors.length
          ? h('div', { className: 'ob-error' }, 'Fix these first: ', errors.map((e) => `${e.field}: ${e.error}`).join('; '))
          : null,
        p && p.lines ? h('div', { className: 'ns-plan', 'data-testid': 'setup-plan' }, p.lines.map((l, i) => h('div', { key: i }, l))) : null);
    }
    return h(React.Fragment, null, intro, fields.map((f) => this.renderField(f)));
  }

  renderDone () {
    const r = this.state.result;
    const telemetry = (r.followUps || []).includes('telemetry');
    return h('div', { className: 'ns-main' },
      h('h2', null, 'Your node is set up'),
      h('div', { className: 'ns-plan' }, (r.lines || []).map((l, i) => h('div', { key: i }, l))),
      r.requiresRestart ? h('div', { className: 'ob-warn' }, 'Restart GoonCitizen for the Game.log change to take effect.') : null,
      h('p', { className: 'sub' }, 'Change any of this in Settings. Run setup again from Settings → General.'),
      h('div', { className: 'ob-actions' },
        telemetry
          ? h('button', { className: 'ob-btn', onClick: () => this.props.onOpenTelemetry && this.props.onOpenTelemetry() }, 'Set up game telemetry')
          : null,
        h('button', { className: telemetry ? 'ob-btn ghost' : 'ob-btn', onClick: () => this.props.onClose && this.props.onClose({ applied: true }) }, 'Done')));
  }

  render () {
    const { loading, error, view, result } = this.state;
    const wrap = (child) => h('div', { className: 'ob-overlay', role: 'dialog', 'aria-modal': true, 'aria-label': 'Node setup' }, child);
    if (loading) return wrap(h('div', { className: 'ob-card' }, h('p', { className: 'sub' }, 'Loading setup…')));
    if (!view) {
      return wrap(h('div', { className: 'ob-card' },
        h('h2', null, 'Setup is not available here'),
        h('div', { className: 'ob-error' }, error || 'This dashboard is not connected to a local GoonCitizen node.'),
        h('div', { className: 'ob-actions' }, h('button', { className: 'ob-btn ghost', onClick: () => this.props.onClose && this.props.onClose({}) }, 'Close'))));
    }
    const steps = this.steps();
    const step = this.current();
    const last = this.state.step === steps.length - 1;
    const rail = h('nav', { className: 'ns-rail', 'aria-label': 'Setup steps' },
      h('div', { className: 'ns-brand' }, this.props.rerun ? 'Run setup again' : 'Set up your node'),
      steps.map((s, i) => h('button', {
        key: s.id,
        className: 'ns-step' + (i === this.state.step ? ' on' : '') + (i < this.state.step || result ? ' done' : ''),
        disabled: !!result || this.state.applying,
        onClick: () => this.go(i),
        'aria-current': i === this.state.step ? 'step' : undefined
      }, h('i', null, i < this.state.step || result ? '✓' : String(i + 1)), s.title)));
    if (result) return wrap(h('div', { className: 'ob-card ns-card' }, rail, this.renderDone()));

    const previewErrors = step.id === 'review' && this.state.preview && (this.state.preview.errors || []).length > 0;
    const nextDisabled = (step.id === 'system' && (this.state.checks === null || this.blocked())) ||
      (step.id === 'review' && (!this.state.preview || previewErrors || this.state.applying));
    return wrap(h('div', { className: 'ob-card ns-card', 'data-step': step.id },
      rail,
      h('div', { className: 'ns-main' },
        h('h2', null, step.title),
        h('div', { className: 'sub' }, step.summary),
        this.renderStepBody(step.id),
        error ? h('div', { className: 'ob-error' }, error) : null,
        step.id === 'system' && this.blocked()
          ? h('div', { className: 'ob-warn', style: { marginTop: 10 } }, 'A required check is not ready. Fix it, then Check again.')
          : null,
        h('div', { className: 'ob-actions' },
          this.state.step > 0 ? h('button', { className: 'ob-btn ghost', onClick: () => this.go(this.state.step - 1) }, 'Back') : null,
          last
            ? h('button', { className: 'ob-btn', disabled: nextDisabled, onClick: () => this.apply(), 'data-action': 'apply' }, this.state.applying ? 'Applying…' : 'Apply')
            : h('button', { className: 'ob-btn', disabled: nextDisabled, onClick: () => this.go(this.state.step + 1), 'data-action': 'next' }, step.id === 'welcome' ? 'Start' : 'Next'),
          step.id === 'welcome' && !this.props.rerun
            ? h('button', { className: 'ob-btn ghost', onClick: () => this.skip(), 'data-action': 'skip' }, 'Not now')
            : null,
          this.props.rerun
            ? h('button', { className: 'ob-btn ghost', onClick: () => this.props.onClose && this.props.onClose({}) }, 'Cancel')
            : null))));
  }
}

/**
 * Shows `NodeSetup` once on a local node that was never set up. Renders
 * nothing on hosted relays, static origins, or once setup ran or was skipped.
 */
class NodeSetupGate extends React.Component {
  constructor (props) {
    super(props);
    this.state = { view: null, open: false };
  }

  async componentDidMount () {
    this._check();
  }

  async componentDidUpdate (prev) {
    if (this.props.ready && !prev.ready) this._check();
  }

  async _check () {
    if (!this.props.ready || this.state.view) return;
    try {
      const view = await call(BASE);
      if (view && view.status && view.status.prompt && view.editable) {
        this.setState({ view, open: true });
        if (this.props.onOpenChange) this.props.onOpenChange(true);
      }
    } catch (_) { /* not a local node */ }
  }

  render () {
    if (!this.state.open) return null;
    return h(NodeSetup, {
      view: this.state.view,
      onOpenTelemetry: () => {
        this.setState({ open: false });
        if (this.props.onOpenChange) this.props.onOpenChange(false);
        if (this.props.onOpenTelemetry) this.props.onOpenTelemetry();
      },
      onApplied: this.props.onApplied,
      onClose: () => {
        this.setState({ open: false });
        if (this.props.onOpenChange) this.props.onOpenChange(false);
      }
    });
  }
}

module.exports = NodeSetup;
module.exports.NodeSetupGate = NodeSetupGate;
module.exports.CSS = CSS;
module.exports.HINTS = HINTS;
module.exports.visible = visible;
