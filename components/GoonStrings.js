'use strict';

/**
 * GoonStrings panel (Settings → Game & overlay).
 *
 * Shows each Star Citizen channel found on this computer with whether the
 * GoonStrings readability pack is installed and current for that game build,
 * and installs / updates / removes it (`GET|POST /services/star-citizen/strings…`).
 */

const React = require('react');

const BASE = '/services/star-citizen/strings';

const STATE_TEXT = {
  'not-installed': ['Not installed', ''],
  foreign: ['Another language pack is installed', 'warn'],
  current: ['Installed and up to date', 'good'],
  outdated: ['Update available (the game changed)', 'warn'],
  modified: ['Installed, but edited since', 'warn'],
  'needs-config': ['Installed, but user.cfg does not load it', 'warn']
};

class GoonStrings extends React.Component {
  constructor (props) {
    super(props);
    this.state = { loading: true, busy: null, error: null, message: null, channels: [] };
  }

  componentDidMount () { this.load(); }

  async load () {
    this.setState({ loading: true, error: null });
    try {
      const res = await fetch(BASE);
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
      this.setState({ loading: false, channels: j.channels || [] });
    } catch (e) {
      this.setState({ loading: false, error: e.message });
    }
  }

  async act (action, channel) {
    this.setState({ busy: channel.dir, error: null, message: null });
    try {
      const res = await fetch(`${BASE}/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dir: channel.dir })
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
      const message = action === 'install'
        ? `GoonStrings installed in ${channel.channel}${j.stats && j.stats.titles ? `, with ${j.stats.titles} contract titles labelled` : ''}. Restart the game to see it.`
        : `GoonStrings removed from ${channel.channel}.`;
      this.setState({ busy: null, message });
      await this.load();
    } catch (e) {
      this.setState({ busy: null, error: e.message });
    }
  }

  renderChannel (c) {
    const [label, tone] = STATE_TEXT[c.state] || [c.state, ''];
    const build = c.build ? [c.build.branch, c.build.changelist].filter(Boolean).join(' · ') : null;
    const busy = this.state.busy === c.dir;
    const installLabel = c.state === 'not-installed' || c.state === 'foreign' ? 'Install' : (c.upToDate ? 'Reinstall' : 'Update');
    return React.createElement('div', { key: c.dir, className: 'gs-channel', style: { border: '1px solid var(--line)', borderRadius: 8, padding: '9px 11px', marginBottom: 8 } },
      React.createElement('div', { className: 'st-row', style: { justifyContent: 'space-between' } },
        React.createElement('strong', null, c.channel),
        React.createElement('span', { className: 'gs-state', style: { color: tone ? `var(--${tone})` : 'var(--muted)', fontSize: 12 } }, label)
      ),
      React.createElement('div', { className: 'd', style: { margin: '4px 0 8px', wordBreak: 'break-all' } },
        [build, c.dir].filter(Boolean).join(' — ')),
      c.sourceError ? React.createElement('div', { className: 'st-note' }, `Could not read Data.p4k: ${c.sourceError}`) : null,
      c.installed && c.installed.ours && c.installed.contractsError
        ? React.createElement('div', { className: 'st-note' }, `Contracts are not labelled: ${c.installed.contractsError}`)
        : null,
      c.state === 'foreign' ? React.createElement('div', { className: 'd' }, 'Installing backs up the current global.ini; Remove puts it back.') : null,
      React.createElement('div', { className: 'st-row' },
        React.createElement('button', { className: 'st-btn', disabled: busy || !!c.sourceError, onClick: () => this.act('install', c) }, busy ? 'Working…' : installLabel),
        c.installed && c.installed.ours
          ? React.createElement('button', { className: 'st-btn ghost', disabled: busy, onClick: () => this.act('uninstall', c) }, 'Remove')
          : null
      )
    );
  }

  render () {
    const s = this.state;
    return React.createElement('div', { className: 'st-sec', id: 'settings-goonstrings' },
      React.createElement('h3', null, 'GoonStrings'),
      React.createElement('div', { className: 'd' },
        'More to read in game. Contracts show the reputation they pay and whether they award blueprints ([100 Rep] [BP]) in the title, with cooldowns, ships to expect and the blueprint list in the description. Components show class/size/grade (Mil/1/D Tundra), missiles their tracking and size ([EM2]), ores their radar signature (RS 3585), illegal goods [!]. Built from your own game files, so it matches your build; we tell you when a patch makes it outdated. Writes only data/Localization/english/global.ini and the g_language line of user.cfg — Game.log is never touched.'),
      s.error ? React.createElement('div', { className: 'st-err' }, s.error) : null,
      s.message ? React.createElement('div', { className: 'st-ok' }, s.message) : null,
      s.loading
        ? React.createElement('div', { className: 'd' }, 'Looking for Star Citizen…')
        : (s.channels.length
            ? s.channels.map((c) => this.renderChannel(c))
            : React.createElement('div', { className: 'd' }, 'No Star Citizen install found on this computer.')),
      React.createElement('div', { className: 'st-row' },
        React.createElement('button', { className: 'st-btn ghost', disabled: s.loading, onClick: () => this.load() }, 'Check again'))
    );
  }
}

module.exports = GoonStrings;
module.exports.STATE_TEXT = STATE_TEXT;
