'use strict';

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { visibleInterval } = require('../../functions/visibleInterval');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('visibleInterval', () => {
  const original = global.document;
  afterEach(() => {
    if (original === undefined) delete global.document;
    else global.document = original;
  });

  it('runs without a document', async () => {
    delete global.document;
    let calls = 0;
    const stop = visibleInterval(() => { calls += 1; }, 5);
    await wait(40);
    stop();
    assert.ok(calls > 0);
  });

  it('skips while hidden, catches up once when shown, and stops', async () => {
    const doc = new EventTarget();
    doc.hidden = true;
    global.document = doc;
    let calls = 0;
    const stop = visibleInterval(() => { calls += 1; }, 20);
    await wait(90);
    assert.equal(calls, 0);
    doc.hidden = false;
    doc.dispatchEvent(new Event('visibilitychange'));
    assert.equal(calls, 1);
    stop();
    doc.dispatchEvent(new Event('visibilitychange'));
    await wait(50);
    assert.equal(calls, 1);
  });
});
