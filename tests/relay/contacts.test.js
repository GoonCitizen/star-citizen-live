'use strict';

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');

const { startLiveRelayForSandbox, stopLiveRelayForSandbox } = require('../helpers/liveRelaySandbox');
const { createIdentity } = require('../../functions/identity');
const identityNotes = require('../../functions/identityNotes');

const online = (nickname) => ({ online: true, nickname, updatedAt: new Date().toISOString() });

describe('contacts routes', () => {
  let ctx; let me; let bob; let carol; let group;

  const call = async (method, path, json) => {
    const res = await fetch(ctx.origin + '/services/star-citizen' + path, {
      method,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: json ? JSON.stringify(json) : undefined
    });
    return { status: res.status, body: await res.json() };
  };
  const find = async (pk) => (await call('GET', '/contacts')).body.data.find((c) => c.aliases.includes(pk.slice(2)));

  before(async () => {
    ctx = await startLiveRelayForSandbox();
    me = ctx.identity;
    bob = createIdentity();
    group = await ctx.svc.groupManager.createGroup({ name: 'Wing', members: [bob.pubkey], threshold: 1 }, me.pubkey);
  });
  after(() => stopLiveRelayForSandbox(ctx));
  beforeEach(() => { carol = createIdentity(); });

  it('lists fellow members and peers, never the operator', async () => {
    ctx.svc._indexPeerPresence(carol.pubkey, online('Carol'));
    const { status, body } = await call('GET', '/contacts');
    assert.strictEqual(status, 200);
    const b = await find(bob.pubkey);
    assert.deepStrictEqual([b.sources, b.groups[0].id], [['group'], group.id]);
    const c = await find(carol.pubkey);
    assert.deepStrictEqual([c.name, c.sources, c.online], ['Carol', ['peer'], true]);
    assert.ok(!body.data.some((row) => row.aliases.includes(me.pubkey.slice(2))));
  });

  it('sets, validates, clears, and forgets a standing', async () => {
    const at = '/contacts/' + carol.pubkey;
    assert.strictEqual((await call('GET', at)).body.data.standing, null);
    assert.strictEqual(await find(carol.pubkey), undefined, 'reading does not add');
    assert.strictEqual((await call('PUT', at, { standing: -7.5 })).body.data.level, 'terrible');
    assert.strictEqual((await find(carol.pubkey)).standing, -7.5);
    assert.strictEqual((await call('PUT', at, { standing: 11 })).status, 400);
    assert.strictEqual((await find(carol.pubkey)).standing, -7.5, 'a refused value changes nothing');
    await call('PUT', at, { standing: null });
    assert.strictEqual(await find(carol.pubkey), undefined);
    const added = await call('POST', '/contacts', { actor: carol.pubkey, handle: 'Carol' });
    assert.deepStrictEqual([added.body.data.name, added.body.data.sources], ['Carol', ['saved']]);
    assert.strictEqual((await call('DELETE', at)).body.data.removed, 1);
    assert.strictEqual(await find(carol.pubkey), undefined);
    assert.strictEqual((await call('PUT', '/contacts/nonsense', { standing: 1 })).status, 400);
    assert.strictEqual((await call('PUT', '/contacts/' + me.pubkey, { standing: 10 })).status, 400);
  });

  it('never publishes a standing', async () => {
    await call('PUT', '/contacts/' + bob.pubkey, { standing: -10, handle: 'SecretFoe' });
    const packs = ctx.svc._localDeviceDataPacks();
    assert.ok(packs.length, 'there is account data that could be shared');
    assert.ok(!JSON.stringify(packs).includes('SecretFoe'));
    assert.ok(!(ctx.svc.registerStore.all('inbox') || []).some((r) => JSON.stringify(r).includes('SecretFoe')));
  });

  it('counts, edits, and shares notes, and says when nothing was sent', async () => {
    const note = (await call('POST', '/notes', { subject: bob.pubkey, body: 'Good gunner' })).body.data;
    assert.strictEqual((await find(bob.pubkey)).noteCount, 1);
    const edited = await call('PUT', '/notes/' + note.id, { body: 'Great gunner' });
    assert.strictEqual(edited.status, 200, 'the author may edit');
    const sent = [];
    const real = ctx.svc.fabricNetwork;
    ctx.svc.fabricNetwork = Object.assign(Object.create(real || {}), {
      publishNoteShare: async (p) => sent.push(p),
      publishGroupShare: async (id, p) => sent.push(p.object)
    });
    try {
      const share = await call('POST', `/notes/${note.id}/share`, { scope: 'peer', peerPubkey: carol.pubkey });
      assert.strictEqual(share.status, 200);
      assert.strictEqual(share.body.data.published, true);
      assert.deepStrictEqual([sent[0].body, sent[0].peerB], ['Great gunner', carol.pubkey.slice(2)]);
      assert.ok(!('standing' in sent[0]));
      ctx.svc.fabricNetwork.publishNoteShare = async () => { throw new Error('offline'); };
      const failed = await call('POST', `/notes/${note.id}/share`, { scope: 'peer', peerPubkey: carol.pubkey });
      assert.strictEqual(failed.body.data.published, false);
    } finally { ctx.svc.fabricNetwork = real; }
  });

  it('attributes a shared note to its signer and lets only the author revise it', () => {
    const store = ctx.svc.registerStore;
    const wire = (over) => Object.assign({
      noteId: 'note-abc', subject: carol.pubkey, body: 'one', author: bob.pubkey, revision: 1, scope: 'peer', peerA: bob.pubkey, peerB: me.pubkey
    }, over);
    assert.ok(ctx.svc._ingestNoteShare(wire(), bob.pubkey));
    assert.strictEqual(ctx.svc._ingestNoteShare(wire({ body: 'forged', revision: 9 }), carol.pubkey), null);
    assert.strictEqual(identityNotes.getNote(store, 'note-abc').body, 'one');
    assert.strictEqual(ctx.svc._ingestNoteShare(wire({ body: 'two', revision: 2 }), bob.pubkey).body, 'two');
    const forged = ctx.svc._ingestNoteShare(wire({ noteId: 'note-def' }), carol.pubkey);
    assert.strictEqual(forged.author, carol.pubkey.slice(2), 'not in the name of someone else');
    const mine = identityNotes.createNote(store, { subject: bob.pubkey, body: 'mine', author: me.pubkey });
    assert.strictEqual(ctx.svc._ingestNoteShare(wire({ noteId: mine.id, body: 'overwritten', revision: 99 }), bob.pubkey), null);
    assert.strictEqual(identityNotes.getNote(store, mine.id).body, 'mine');
  });

  it('colours the overlay map by standing, over the score a peer sent', async () => {
    const dave = createIdentity();
    await call('PUT', '/contacts/' + carol.pubkey, { standing: -10 });
    await call('PUT', '/contacts/' + dave.pubkey, { standing: 5 });
    const place = { name: 'Area18', slug: 'area18', system: 'Stanton' };
    ctx.svc._indexPeerPresence(carol.pubkey, Object.assign(online('CarolFoe'), { reputation: 100, location: place }));
    ctx.svc._indexPeerPresence(dave.pubkey, Object.assign(online('DaveFriend'), { reputation: -90, location: place }));
    await fetch(ctx.origin + '/settings/primaryGroupId', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: group.id })
    });
    const marks = (await call('GET', '/overlay/primary-group')).body.data.map.members;
    assert.strictEqual(marks.find((m) => m.label === 'CarolFoe').mark, 'hostile');
    assert.ok(!marks.some((m) => m.label === 'DaveFriend'));
  });

  it('requires a session on a hosted node', async () => {
    const hosted = await startLiveRelayForSandbox({ mode: 'server' });
    try {
      for (const [method, path] of [['GET', '/contacts'], ['GET', '/contacts/' + bob.pubkey], ['PUT', '/contacts/' + bob.pubkey]]) {
        const res = await fetch(hosted.origin + '/services/star-citizen' + path, {
          method, headers: { 'Content-Type': 'application/json' }, body: method === 'PUT' ? '{"standing":1}' : undefined
        });
        assert.strictEqual(res.status, 401, method + ' ' + path);
      }
    } finally { await stopLiveRelayForSandbox(hosted); }
  });
});
