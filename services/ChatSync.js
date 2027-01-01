'use strict';

/**
 * Chat catch-up: ask for the group and direct messages this node missed.
 *
 * Whenever this node connects (and now and then after) it tells each group which
 * recent messages it has. Any member who has others sends them: the frames their
 * authors signed, so whoever passes a message on cannot change it or invent one.
 * Direct messages come from the person who wrote them. Every reply is sealed to
 * the one who asked. The public channel is not kept for anyone.
 *
 * This covers the last thirty days by itself. Older messages come when someone
 * scrolls back to them: the request then says `before` when.
 */

const crypto = require('crypto');
const Message = require('@fabric/core/types/message');
const accumulate = require('../functions/contractMessageAccumulate');
const { sealGroupChatBody, openGroupChatBody } = require('../functions/groupChatSeal');
const { pubkeysMatch } = require('../functions/identity');
const ChatManager = require('./ChatManager');

const REQUEST = 'ChatSyncRequest';
const REPLY = 'ChatSyncReply';

const DAY_MS = 24 * 60 * 60 * 1000;
/** How far back a catch-up reaches by itself; `older` goes further. */
const WINDOW_MS = 30 * DAY_MS;
/** Messages one request can say it has; `since` covers the rest. */
const HAVE_MAX = 1000;
/** Plain bytes in one reply. Sealing doubles them, and a frame holds 64 KiB. */
const PAGE_BYTES = 22 * 1024;
const PAGES_MAX = 5;
const PAGE_GAP_MS = 300;
/** Members wait a random while, so that usually only one of them answers. */
const REPLY_WAIT_MS = [300, 2000];
/** `older` gives up when nobody has answered by then, or not finished by the second. */
const OLDER_WAIT_MS = [3500, 9000];
const AGAIN_MS = 2500;
const EVERY_MS = 15 * 60 * 1000;
/** Someone else's request can prompt one of ours this often, per conversation. */
const FOLLOW_GAP_MS = 60 * 1000;
/** Replies to one person about one conversation, per minute. */
const REPLIES_PER_MINUTE = 12;
const OWN_UNSENT_MAX = 50;

const short = (id) => String(id || '').slice(0, 8);
const channelTag = (requestId, channel) => short(crypto.createHash('sha256').update(`${requestId}:${channel}`).digest('hex'));
const timeOf = (ts) => Date.parse(ts) || 0;

class ChatSync {
  /**
   * @param {Object} host what the relay lends
   * @param {function(): Object} host.identity this node's `{ pubkey }`, or null
   * @param {function(): Object} host.privateKey key that opens seals
   * @param {function(): Object} host.store register store
   * @param {function(): Object} host.groups GroupManager
   * @param {function(): Object} host.chat ChatManager
   * @param {function(): boolean} host.connected is any peer connected
   * @param {function((string|null), string, Object): *} host.publish send under a group contract; null: the app's
   * @param {function(string, Object, string, Object, boolean): void} host.receive take a verified GroupChat frame in; last: from scrolling back
   * @param {function(Object): Promise} host.resend publish one of this node's own messages
   */
  constructor (host) {
    this.host = host;
    /** Replies about to be sent, by request id. */
    this._pending = new Map();
    this._replies = new Map();
    /** Scroll-back requests waiting for replies, by request id. */
    this._older = new Map();
    this._followed = new Map();
    this._timers = new Set();
    this._stopped = false;
  }

  start () {
    this._stopped = false;
    if (this._timer) return;
    this._timer = setInterval(() => this.sync(), EVERY_MS);
    if (this._timer.unref) this._timer.unref();
  }

  stop () {
    this._stopped = true;
    clearInterval(this._timer);
    this._timer = null;
    for (const timer of this._timers) clearTimeout(timer);
    this._timers.clear();
    this._pending.clear();
    for (const waiting of [...this._older.values()]) waiting.finish();
  }

  _later (ms, work) {
    const timer = setTimeout(() => {
      this._timers.delete(timer);
      if (this._stopped) return;
      try { work(); } catch (_) { /* the next sync tries again */ }
    }, ms);
    if (timer.unref) timer.unref();
    this._timers.add(timer);
  }

  _me () {
    const identity = this.host.identity();
    return (identity && identity.pubkey) || null;
  }

  /** Ask every group, and everyone who writes to this player, for what is missing. */
  sync () {
    const me = this._me();
    const groups = this.host.groups();
    if (!me || !groups || !this.host.connected()) return;
    this._resendOwn(me);
    for (const group of groups.groupsFor(me)) if (group.contractId) this._ask(group);
    this._ask(null);
  }

  /** Messages written while the network was down were never signed or sent. */
  _resendOwn (me) {
    const chat = this.host.chat();
    let left = OWN_UNSENT_MAX;
    for (const { key } of chat.channelsFor(me)) {
      if (!ChatManager.groupIdOf(key)) continue;
      for (const row of chat.list(key, { since: this._windowStart(), limit: 1000 })) {
        if (row.wireHash || row.source || row.kind || !pubkeysMatch(row.author, me)) continue;
        if (!left--) return;
        this.host.resend(row);
      }
    }
  }

  _windowStart () {
    return new Date(Date.now() - WINDOW_MS).toISOString();
  }

  /** Signed messages of a group: `{ id, ts, hex }`, oldest first; the recent ones, or all up to `before`. */
  _frames (group, before = 0) {
    const from = before ? 0 : Date.now() - WINDOW_MS;
    return accumulate.loadDoc(this.host.store(), group.contractId).entries
      .filter((e) => e && e.type === 'GroupChat' && e.hex && e.object)
      .map((e) => ({ id: String(e.hash), ts: timeOf(e.object.ts || e.acceptedAt), hex: e.hex }))
      .filter((e) => e.ts >= from && (!before || e.ts <= before))
      .sort((a, b) => a.ts - b.ts);
  }

  /** This player's direct messages, oldest first; the recent ones, or all up to `before`. */
  _directRows (before = 0) {
    const chat = this.host.chat();
    const range = before ? { before: new Date(before).toISOString() } : { since: this._windowStart() };
    return chat.channelsFor(this._me()).filter((c) => c.kind === 'dm')
      .flatMap((c) => chat.list(c.key, Object.assign({ limit: 1000 }, range)))
      .sort((a, b) => timeOf(a.ts) - timeOf(b.ts));
  }

  /**
   * @param {Object|null} group null: direct messages
   * @param {Object} [opts]
   * @param {boolean} [opts.follow] prompted by another request, so it must prompt none
   */
  _ask (group, opts = {}) {
    if (!this.host.connected()) return;
    const me = this._me();
    if (!me) return;
    const requestId = crypto.randomBytes(8).toString('hex');
    const rows = group ? this._frames(group) : this._directRows();
    const have = rows.slice(-HAVE_MAX);
    const since = rows.length > have.length ? timeOf(have[0].ts) || have[0].ts : Date.now() - WINDOW_MS;
    const body = { requestId, since, have: have.map((row) => short(row.id)) };
    if (opts.follow) body.follow = true;
    if (group) body.groupId = group.id;
    else {
      // Only the other person in a conversation can tell that a tag is theirs.
      body.tags = [...new Set(rows.filter((row) => pubkeysMatch(row.author, me)).map((row) => row.channel))]
        .map((channel) => channelTag(requestId, channel));
    }
    this.host.publish(group ? group.contractId : null, REQUEST, body);
  }

  /**
   * Ask for messages of one conversation up to a moment, however old.
   * @param {string} channel group or direct message channel
   * @param {number} before
   * @returns {Promise<{ connected: boolean, added: number }>} once the replies are in
   */
  older (channel, before) {
    const me = this._me();
    const groups = this.host.groups();
    const groupId = ChatManager.groupIdOf(channel);
    const group = groupId && groups ? groups.getGroup(groupId) : null;
    const direct = ChatManager.parseDmChannel(channel);
    if (!me || !this.host.connected() || !(direct || (group && group.contractId && groups.isMember(group.id, me)))) {
      return Promise.resolve({ connected: false, added: 0 });
    }
    for (const waiting of this._older.values()) if (waiting.channel === channel) return waiting.done;
    const requestId = crypto.randomBytes(8).toString('hex');
    const rows = group ? this._frames(group, before) : this._directRows(before).filter((row) => row.channel === channel);
    const have = rows.slice(-HAVE_MAX);
    const body = {
      requestId,
      before,
      since: rows.length > have.length ? timeOf(have[0].ts) || have[0].ts : 0,
      have: have.map((row) => short(row.id))
    };
    if (group) body.groupId = group.id;
    else body.tags = [channelTag(requestId, channel)];
    const chat = this.host.chat();
    const count = chat.count();
    const waiting = { channel, askedAt: Date.now(), heard: false };
    waiting.done = new Promise((resolve) => {
      waiting.finish = () => {
        if (this._older.delete(requestId)) resolve({ connected: true, added: chat.count() - count });
      };
    });
    this._older.set(requestId, waiting);
    this._later(OLDER_WAIT_MS[0], () => { if (!waiting.heard) waiting.finish(); });
    this._later(OLDER_WAIT_MS[1], waiting.finish);
    this.host.publish(group ? group.contractId : null, REQUEST, body);
    return waiting.done;
  }

  /** Someone's request shows there is news for this node: ask too, once. */
  _follow (key, group) {
    if (Date.now() - (this._followed.get(key) || 0) < FOLLOW_GAP_MS) return;
    this._followed.set(key, Date.now());
    this._later(REPLY_WAIT_MS[1] + Math.random() * REPLY_WAIT_MS[1], () => this._ask(group, { follow: true }));
  }

  handles (type) {
    return type === REQUEST || type === REPLY;
  }

  /**
   * @param {string} type
   * @param {Object} object
   * @param {string} signer who signed it
   * @param {string|null} contractId group contract; null: direct messages
   */
  ingest (type, object, signer, contractId) {
    const me = this._me();
    const groups = this.host.groups();
    if (this._stopped || !me || !groups || !object || !signer || pubkeysMatch(signer, me)) return;
    const group = contractId ? groups.getGroupByContractId(contractId) : null;
    if (contractId && (!group || !groups.isMember(group.id, me) || !groups.isMember(group.id, signer))) return;
    const requestId = String(object.requestId || '');
    if (!requestId || requestId.length > 64) return;
    if (type === REQUEST) this._answer(object, requestId, signer, group);
    else this._take(object, requestId, signer, group);
  }

  _answer (object, requestId, signer, group) {
    const have = new Set((Array.isArray(object.have) ? object.have : []).slice(0, HAVE_MAX).map(String));
    const since = Number(object.since) || 0;
    // Scrolling back: `before` is when. It says nothing about recent messages.
    const before = Math.max(0, Number(object.before) || 0);
    if (before > 8.64e15) return;
    const key = `${group ? group.id : 'direct'}:${signer}`;
    let rows;
    if (group) {
      const all = this._frames(group, before);
      if (!object.follow && !before) {
        const mine = new Set(all.map((row) => short(row.id)));
        if ([...have].some((id) => !mine.has(id))) this._follow(group.id, group);
      }
      const joined = this._memberSince(group, signer);
      rows = all.filter((row) => row.ts >= joined);
    } else {
      const channel = ChatManager.dmChannelKey(this._me(), signer);
      if (!channel) return;
      const named = Array.isArray(object.tags) && object.tags.includes(channelTag(requestId, channel));
      if (before && !named) return;
      if (!object.follow && !before && named) this._follow(key, null);
      rows = this._directRows(before).filter((row) => row.channel === channel && pubkeysMatch(row.author, this._me()));
    }
    rows = rows.filter((row) => !have.has(short(row.id)) && (timeOf(row.ts) || row.ts) >= since);
    if (!rows.length || !this._mayReply(key)) return;
    this._pending.set(requestId, new Map(rows.map((row) => [short(row.id), row])));
    const [least, most] = REPLY_WAIT_MS;
    // Nobody else can answer for direct messages.
    this._later(group ? least + Math.random() * (most - least) : 0, () => this._send(requestId, signer, group, PAGES_MAX));
  }

  _mayReply (key) {
    const now = Date.now();
    const recent = (this._replies.get(key) || []).filter((at) => now - at < 60000);
    if (recent.length >= REPLIES_PER_MINUTE) return false;
    recent.push(now);
    this._replies.set(key, recent);
    return true;
  }

  /** When this player's present membership began; 0 for a founding member. */
  _memberSince (group, pubkey) {
    const { loadJournal } = require('../functions/groupStatechain');
    const groups = this.host.groups();
    const { definition } = groups.ensureContract(group.id);
    const founders = (definition && definition.proposedPolicy && definition.proposedPolicy.validators) || [];
    const is = (key) => !!key && groups.sameActor(key, pubkey);
    let since = founders.some(is) ? 0 : null;
    for (const entry of loadJournal(this.host.store(), group.contractId).entries) {
      const m = entry.message || {};
      const change = entry.type === 'GroupChange' ? m.action : null;
      const accepted = entry.type === 'GroupApplicationDecision' && (m.decision === 'accept' || m.status === 'accepted');
      if (change === 'member.remove' && is(m.member)) since = null;
      // Adding someone again who never left (a new role, say) changes nothing.
      else if (since === null && ((change === 'member.add' && is(m.member)) || (accepted && is(m.applicantId)))) {
        since = timeOf(m.decidedAt || m.ts || m.createdAt || entry.acceptedAt);
      }
    }
    return since || 0;
  }

  _send (requestId, to, group, pagesLeft) {
    const pending = this._pending.get(requestId);
    if (!pending || !pending.size || !this.host.connected()) return this._pending.delete(requestId);
    const items = [];
    const covers = [];
    let bytes = 0;
    // Newest first: if this breaks off, the recent messages have arrived.
    for (const [id, row] of [...pending].reverse()) {
      const item = group
        ? Buffer.from(row.hex, 'hex').toString('base64')
        : { channel: row.channel, body: row.body, ts: row.ts, handle: row.handle || null, attachment: row.attachment || null };
      const size = Buffer.byteLength(JSON.stringify(item)) + 1;
      if (size > PAGE_BYTES) {
        pending.delete(id);
        continue;
      }
      if (bytes + size > PAGE_BYTES) break;
      bytes += size;
      items.push(item);
      covers.push(id);
      pending.delete(id);
    }
    if (!items.length) return this._pending.delete(requestId);
    const last = !pending.size || pagesLeft <= 1;
    const body = {
      requestId,
      covers,
      seal: sealGroupChatBody({
        mode: 'participant',
        body: JSON.stringify({ requestId, items, last, more: last && pending.size > 0 }),
        memberPubkeys: [to]
      })
    };
    if (group) body.groupId = group.id;
    this.host.publish(group ? group.contractId : null, REPLY, body);
    if (last) return this._pending.delete(requestId);
    this._later(PAGE_GAP_MS, () => this._send(requestId, to, group, pagesLeft - 1));
  }

  _take (object, requestId, signer, group) {
    // Another member was quicker: leave out what they sent.
    const pending = this._pending.get(requestId);
    if (pending && group) for (const id of Array.isArray(object.covers) ? object.covers : []) pending.delete(String(id));
    const me = this._me();
    if (!object.seal || !(object.seal.wraps || []).some((w) => w && pubkeysMatch(w.recipient, me))) return;
    const reply = JSON.parse(openGroupChatBody(object.seal, { keyOrPrivate: this.host.privateKey(), pubkey: me }));
    if (reply.requestId !== requestId || !Array.isArray(reply.items)) return;
    const waiting = this._older.get(requestId);
    if (waiting) waiting.heard = true;
    const chat = this.host.chat();
    const before = chat.count();
    for (const item of reply.items) {
      try {
        if (group) this._takeFrame(item, group, !!waiting);
        else this._takeDirect(item, signer, !!waiting);
      } catch (_) { /* one bad message */ }
    }
    if (waiting) {
      // Give members who have what this one lacked their turn.
      if (reply.last) this._later(Math.max(0, waiting.askedAt + REPLY_WAIT_MS[1] + 300 - Date.now()), waiting.finish);
      return;
    }
    if (reply.more && chat.count() > before) this._later(AGAIN_MS, () => this._ask(group, { follow: true }));
  }

  _takeFrame (item, group, older = false) {
    const buffer = Buffer.from(String(item), 'base64');
    const message = Message.fromBuffer(buffer);
    if (!accumulate.verifyMessageSignature(message)) return;
    const body = accumulate.parseContractMessageBody(message);
    if (!body || body.type !== 'GroupChat' || body.contract !== String(group.contractId).toLowerCase()) return;
    const author = Buffer.from(message.raw.author).toString('hex');
    this.host.receive(author, body.object, buffer.toString('hex'), group, older);
  }

  _takeDirect (item, signer, older = false) {
    const channel = ChatManager.dmChannelKey(this._me(), signer);
    if (!channel || item.channel !== channel) return;
    this.host.chat().ingest(signer, {
      channel, author: signer, body: item.body, ts: item.ts, handle: item.handle, attachment: item.attachment, late: !older
    });
  }
}

module.exports = ChatSync;
Object.assign(module.exports, { REQUEST, REPLY, WINDOW_MS, HAVE_MAX, FOLLOW_GAP_MS });
