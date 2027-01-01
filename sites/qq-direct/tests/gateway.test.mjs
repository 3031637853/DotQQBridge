import test from "node:test";
import assert from "node:assert/strict";
import { runGateway } from "../worker/gateway.mjs";

// Entirely synthetic transport. No network, real credential read or QQ action.
const env = {
  QQ_APP_ID: "fake-app",
  QQ_BOT_SECRET: "fake-secret",
  QQ_OWNER_OPENID: "fake-owner",
};
const session = (seq = 1) => ({ session_id: "synthetic-session", seq });
const owner = (seq, id = "m" + seq, content = "hello", attachments = []) => ({
  op: 0, t: "C2C_MESSAGE_CREATE", s: seq,
  d: { id, author: { user_openid: env.QQ_OWNER_OPENID }, content, attachments },
});
const ready = (seq = 1) => ({ op: 0, t: "READY", s: seq, d: { session_id: session().session_id } });
const resumed = (seq) => ({ op: 0, t: "RESUMED", s: seq, d: "" });

class FakeSocket {
  listeners = new Map();
  sent = [];
  closed = [];
  accepted = false;
  onAccept;
  onSend;
  addEventListener(type, listener) {
    const set = this.listeners.get(type) ?? new Set(); set.add(listener); this.listeners.set(type, set);
  }
  removeEventListener(type, listener) { this.listeners.get(type)?.delete(listener); }
  emit(type, event) { for (const f of [...(this.listeners.get(type) ?? [])]) f(event); }
  emitJSON(e) { this.emit("message", { data: JSON.stringify(e) }); }
  accept() { this.accepted = true; this.onAccept?.(this); }
  send(raw) {
    const message = JSON.parse(raw);
    this.sent.push(message);
    this.onSend?.(message);
  }
  close(code, reason) { this.closed.push({ code, reason }); }
}

async function until(predicate, timeout = 2000) {
  const end = Date.now() + timeout;
  while (!predicate()) {
    if (Date.now() >= end) throw Error("fake test deadline");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
function fixture({
  saved = null, gateway = "wss://api.bot.qq.com/websocket/", onUpgrade,
  onBackoff, customMessage, customSave, customGap,
} = {}) {
  const ctrl = new AbortController();
  const state = {};
  const calls = [], sockets = [], writes = [], messages = [], gaps = [], backoffs = [];
  let live = true;
  const fetch = async (url, options) => {
    calls.push({ url, options });
    assert.equal(options.redirect, "error");
    if (url === "https://api.bot.qq.com/app/getAppAccessToken") {
      assert.deepEqual(JSON.parse(options.body), { appId: env.QQ_APP_ID, clientSecret: env.QQ_BOT_SECRET });
      return Response.json({ access_token: "synthetic-access-token" });
    }
    if (url === "https://api.bot.qq.com/gateway") {
      assert.equal(options.headers.Authorization, "QQBot synthetic-access-token");
      return Response.json({ url: gateway });
    }
    assert.equal(url, "https://api.bot.qq.com/websocket/");
    assert.deepEqual(options.headers, { Upgrade: "websocket" });
    const socket = new FakeSocket();
    sockets.push(socket);
    onUpgrade?.(socket, sockets.length);
    return { status: 101, webSocket: socket };
  };
  const run = () => runGateway({
    env, signal: ctrl.signal, state,
    isLeaseLive: () => live,
    loadSession: async () => saved,
    saveSession: customSave ?? (async (next) => {
      writes.push(["cursor", next]); saved = next;
    }),
    onOwnerMessage: customMessage ?? (async (message) => {
      writes.push(["message", message.id]); messages.push(message);
    }),
    onGap: customGap ?? (async (category) => { gaps.push(category); }),
    transport: {
      fetch, random: () => 0,
      sleep: async (ms, signal) => {
        backoffs.push(ms);
        if (onBackoff) await onBackoff(ms, signal, ctrl);
        else ctrl.abort(); // test fails closed instead of spinning
      },
    },
  });
  return { run, ctrl, state, calls, sockets, writes, messages, gaps, backoffs, setLive: (value) => { live = value; } };
}
function autoHello(socket, interval = 1000) {
  socket.onAccept = () => socket.emitJSON({ op: 10, d: { heartbeat_interval: interval } });
}

test("Identify, exact-owner dispatch, sanitized media, durable queue before cursor", async () => {
  const f = fixture({ onUpgrade: (socket) => autoHello(socket) });
  const task = f.run();
  await until(() => f.sockets[0]?.sent.length);
  const socket = f.sockets[0];
  assert.deepEqual(socket.sent[0], {
    op: 2, d: { token: "QQBot synthetic-access-token", intents: 1 << 25, shard: [0, 1] },
  });
  socket.emitJSON(ready());
  socket.emitJSON({ ...owner(2), d: { ...owner(2).d, author: { user_openid: "other" } } });
  socket.emitJSON({ ...owner(3), t: "GROUP_AT_MESSAGE_CREATE" });
  const privateEvent=owner(4, "private-id", "owner-message", [
    { url: "//multimedia.nt.qq.com/fake.png", content_type: "image/png", size: 100, author: "ignored" },
    { url: "https://evil.invalid/not-qq", content_type: "image/png", size: 5 },
  ]);privateEvent.d.timestamp="2026-12-30T12:34:56.789+08:00";socket.emitJSON(privateEvent);
  await until(() => f.writes.some((entry) => entry[0] === "cursor" && entry[1]?.seq === 4));
  assert.equal(f.state.gateway_state, "ready");
  assert.equal(f.state.last_handshake, "READY");
  assert.deepEqual(f.messages, [{
    id: "private-id", content: "owner-message", sent_at: Date.parse("2026-12-30T04:34:56.789Z"),
    attachments: [{ url: "https://multimedia.nt.qq.com/fake.png", content_type: "image/png", size: 100 }],
  }]);
  assert.ok(f.writes.findIndex(x => x[0] === "message") < f.writes.findIndex(x => x[1]?.seq === 4));
  assert.deepEqual(f.gaps, ["unrecognized_attachment_metadata"]);
  f.ctrl.abort();
  await task;
  assert.equal(f.state.connected, false);
  assert.equal(f.state.gateway_state, "stopped");
  assert.equal(f.sockets.length, 1);
  assert.ok(socket.closed.length);
});

test("Resume uses saved sequence; replays owner messages before RESUMED; cursor monotone", async () => {
  const f = fixture({ saved: session(8), onUpgrade: (socket) => autoHello(socket) });
  const task = f.run();
  await until(() => f.sockets[0]?.sent.length);
  const socket = f.sockets[0];
  assert.deepEqual(socket.sent[0], { op: 6, d: {
    token: "QQBot synthetic-access-token", session_id: session().session_id, seq: 8,
  } });
  socket.emitJSON(owner(8, "old-id"));
  socket.emitJSON(owner(9, "new-id"));
  socket.emitJSON(resumed(10));
  await until(() => f.state.last_handshake === "RESUMED");
  assert.deepEqual(f.messages.map(x => x.id), ["new-id"]);
  assert.deepEqual(f.writes, [["message", "new-id"], ["cursor", session(9)], ["cursor", session(10)]]);
  f.ctrl.abort(); await task;
});

test("Heartbeat remains independent of blocked queue persistence and sends only committed seq", async () => {
  let release, started = false;
  const pending = new Promise((resolve) => { release = resolve; });
  const f = fixture({
    saved: session(3), onUpgrade: (socket) => autoHello(socket),
    customMessage: async () => { started = true; await pending; },
  });
  const task = f.run();
  await until(() => f.sockets[0]?.sent.length);
  const socket = f.sockets[0];
  socket.emitJSON(owner(4));
  await until(() => started);
  await until(() => socket.sent.some(x => x.op === 1), 2000);
  assert.deepEqual(socket.sent.find(x => x.op === 1), { op: 1, d: 3 });
  socket.emitJSON({ op: 11 });
  assert.equal(typeof f.state.last_ack_at, "number");
  assert.deepEqual(f.writes, []);
  release();
  socket.emitJSON(resumed(5));
  await until(() => f.state.last_handshake === "RESUMED");
  assert.deepEqual(f.writes, [["cursor", session(4)], ["cursor", session(5)]]);
  socket.emitJSON({ op: 1 });
  assert.deepEqual(socket.sent.at(-1), { op: 1, d: 5 });
  f.ctrl.abort(); await task;
});

test("failed owner queue write never advances seq; next active connection resumes old cursor", async () => {
  let first = true;
  let attempts = 0;
  const f = fixture({
    saved: session(20),
    customMessage: async () => { attempts++; if (first) { first = false; throw Error("synthetic private error"); } },
    onUpgrade: (socket) => autoHello(socket),
    onBackoff: async (ms, signal, ctrl) => { if (attempts > 2) ctrl.abort(); },
  });
  const task = f.run();
  await until(() => f.sockets[0]?.sent.length);
  f.sockets[0].emitJSON(owner(21));
  await until(() => f.sockets[1]?.sent.length);
  assert.equal(f.sockets[1].sent[0].op, 6);
  assert.equal(f.sockets[1].sent[0].d.seq, 20);
  assert.deepEqual(f.writes, []);
  assert.equal(f.state.last_error_category, "persistence_failed");
  assert.ok(!JSON.stringify(f.state).includes("synthetic private error"));
  f.sockets[1].emitJSON(owner(21));
  f.sockets[1].emitJSON(resumed(22));
  await until(() => f.state.last_handshake === "RESUMED");
  assert.deepEqual(f.writes.map(x => x[1].seq), [21, 22]);
  assert.equal(attempts, 2);
  f.ctrl.abort(); await task;
});

test("op 9 records a gap and clears stale session before fresh Identify", async () => {
  const f = fixture({
    saved: session(7), onUpgrade: (socket) => autoHello(socket),
    onBackoff: async () => {},
  });
  const task = f.run();
  await until(() => f.sockets[0]?.sent.length);
  f.sockets[0].emitJSON({ op: 9, d: false });
  await until(() => f.sockets[1]?.sent.length);
  assert.deepEqual(f.gaps, ["invalid_session"]);
  assert.deepEqual(f.writes, [["cursor", null]]);
  assert.equal(f.sockets[1].sent[0].op, 2);
  f.ctrl.abort(); await task;
});

test("4008 and 402x close codes enforce slow retry and abort prevents reconnect", async () => {
  for (const code of [4008, 4020, 4029]) {
    const f = fixture({ onUpgrade: (socket) => autoHello(socket) });
    const task = f.run();
    await until(() => f.sockets[0]?.sent.length);
    f.sockets[0].emit("close", { code, reason: "untrusted close reason" });
    await task;
    assert.deepEqual(f.backoffs, [60000]);
    assert.equal(f.sockets.length, 1);
    assert.equal(f.state.last_error_category, "qq_rate_or_connection_limit");
    assert.ok(!JSON.stringify(f.state).includes("untrusted close reason"));
  }
});

test("Untrusted gateway URLs are rejected before Upgrade; secrets never placed in URL", async () => {
  for (const gateway of [
    "wss://evil.invalid/websocket/",
    "wss://api.bot.qq.com.evil.invalid/websocket/",
    "wss://user@api.bot.qq.com/websocket/",
    "wss://api.bot.qq.com:444/websocket/",
    "wss://api.bot.qq.com/other/",
    "wss://api.bot.qq.com/websocket/?token=synthetic-token",
    "https://api.bot.qq.com/websocket/",
  ]) {
    const f = fixture({ gateway });
    await f.run();
    assert.equal(f.calls.length, 2);
    assert.equal(f.sockets.length, 0);
    assert.equal(f.state.last_error_category, "untrusted_gateway");
    assert.equal(f.backoffs[0], 60000);
  }
});

test("lease false before starting means zero network requests", async () => {
  const f = fixture();
  f.setLive(false);
  await f.run();
  assert.equal(f.calls.length, 0);
  assert.equal(f.state.gateway_state, "lease_lost");
});

test("active lease expires: closes socket, no reconnect or post-close dispatch", async () => {
  const f = fixture({ onUpgrade: (socket) => autoHello(socket) });
  const task = f.run();
  await until(() => f.sockets[0]?.sent.length);
  const socket = f.sockets[0];
  socket.emitJSON(ready());
  await until(() => f.state.last_handshake === "READY");
  f.setLive(false);
  await task;
  assert.equal(f.state.gateway_state, "lease_lost");
  assert.equal(f.state.connected, false);
  assert.equal(f.sockets.length, 1);
  socket.emitJSON(owner(2));
  assert.deepEqual(f.messages, []);
});

test("oversize frame closes without storing sender data", async () => {
  const f = fixture({ onUpgrade: (socket) => autoHello(socket) });
  const task = f.run();
  await until(() => f.sockets[0]?.sent.length);
  f.sockets[0].emit("message", { data: "x".repeat(1024 * 1024 + 1) });
  await task;
  assert.equal(f.state.last_error_category, "invalid_or_large_frame");
  assert.deepEqual(f.messages, []);
});

test("op 7 server reconnect retains the saved cursor and resumes", async () => {
  const f = fixture({
    saved: session(12), onUpgrade: socket => autoHello(socket),
    onBackoff: async () => {},
  });
  const task = f.run();
  await until(() => f.sockets[0]?.sent.length);
  f.sockets[0].emitJSON({ op: 7 });
  await until(() => f.sockets[1]?.sent.length);
  assert.equal(f.state.last_error_category, "server_reconnect");
  assert.deepEqual(f.sockets[1].sent[0], { op: 6, d: {
    token: "QQBot synthetic-access-token", session_id: session().session_id, seq: 12,
  } });
  assert.deepEqual(f.gaps, []);
  assert.deepEqual(f.writes, []);
  f.ctrl.abort(); await task;
});

test("4006/4007 invalid session or sequence report gap before fresh Identify", async () => {
  for (const code of [4006, 4007]) {
    const f = fixture({
      saved: session(17), onUpgrade: (socket) => autoHello(socket),
      onBackoff: async () => {},
    });
    const task = f.run();
    await until(() => f.sockets[0]?.sent.length);
    f.sockets[0].emit("close", { code });
    await until(() => f.sockets[1]?.sent.length);
    assert.deepEqual(f.gaps, ["invalid_saved_session"]);
    assert.deepEqual(f.writes, [["cursor", null]]);
    assert.equal(f.sockets[1].sent[0].op, 2);
    f.ctrl.abort(); await task;
  }
});

test("missed heartbeat ACK closes and backs off, without advancing sequence", async () => {
  const f = fixture({ saved: session(30), onUpgrade: (socket) => autoHello(socket) });
  await f.run();
  assert.equal(f.state.last_error_category, "heartbeat_ack_timeout");
  assert.equal(f.state.last_ack_at, null);
  assert.deepEqual(f.sockets[0].sent.at(-1), { op: 1, d: 30 });
  assert.equal(f.sockets[0].closed[0].code, 4009);
  assert.deepEqual(f.writes, []);
  assert.equal(f.sockets.length, 1);
});

test("already-aborted client never opens any connection", async () => {
  const f = fixture();
  f.ctrl.abort();
  await f.run();
  assert.equal(f.calls.length, 0);
  assert.equal(f.state.gateway_state, "stopped");
});

test("QQ timestamp requires valid calendar and explicit offset", async () => {
  const {parseQQTimestamp}=await import("../worker/gateway.mjs");
  assert.equal(parseQQTimestamp('2026-12-30T12:34:56.789+08:00'),Date.parse('2026-12-30T04:34:56.789Z'));
  assert.equal(parseQQTimestamp('2026-12-30T12:34:56Z'),Date.parse('2026-12-30T12:34:56Z'));
  for(const bad of [null,123,'2026-12-30T12:34:56','2026-02-30T12:34:56Z','2026-12-30T12:34:56+99:00','2026-13-01T00:00:00Z'])assert.equal(parseQQTimestamp(bad),null);
});
