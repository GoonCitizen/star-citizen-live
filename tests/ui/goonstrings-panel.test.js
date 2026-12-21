'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');

require('../helpers/installReactStub');
const { textOf } = require('../helpers/reactTree');
const GoonStrings = require('../../components/GoonStrings');

function channel (over) {
  return Object.assign({
    channel: 'LIVE',
    dir: '/games/StarCitizen/LIVE',
    build: { branch: 'sc-alpha-4.8.0', changelist: '123' },
    installed: { ours: false },
    state: 'not-installed',
    upToDate: false
  }, over);
}

describe('GoonStrings panel', () => {
  it('offers Install when not installed', () => {
    const p = new GoonStrings({});
    p.state.loading = false;
    p.state.channels = [channel()];
    const text = textOf(p.render());
    assert.ok(text.includes('GoonStrings'));
    assert.ok(text.includes('Not installed'));
    assert.ok(text.includes('Install'));
    assert.ok(!text.includes('Remove'));
    assert.ok(text.includes('sc-alpha-4.8.0'));
  });

  it('offers Update and Remove when the game changed', () => {
    const p = new GoonStrings({});
    p.state.loading = false;
    p.state.channels = [channel({ state: 'outdated', installed: { ours: true } })];
    const text = textOf(p.render());
    assert.ok(text.includes('Update available'));
    assert.ok(text.includes('Update'));
    assert.ok(text.includes('Remove'));
  });

  it('says when no install is found', () => {
    const p = new GoonStrings({});
    p.state.loading = false;
    assert.ok(textOf(p.render()).includes('No Star Citizen install found'));
  });
});
