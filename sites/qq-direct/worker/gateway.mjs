// QQ official Gateway connector for one *live*, explicitly authorized inbound
// client request. The caller owns the lease, aborts when the inbound stream
// closes, and implements fenced/idempotent queue + cursor writes. No detached
// waitUntil, synthetic traffic, autonomous credentials or outbound QQ replies.
const API = "https://api.bot.qq.com";
const TOKEN_URL = API + "/app/getAppAccessToken";
const GATEWAY_URL = API + "/gateway";
const MAX_HTTP_BYTES = 32 * 1024;
const MAX_FRAME_BYTES = 1024 * 1024;
const MAX_QUEUED_BYTES = 8 * MAX_FRAME_BYTES;
const MAX_QUEUED_EVENTS = 64;
const LEASE_CHECK_MS = 1000;
const GATEWAY_HOSTS = new Set(["api.bot.qq.com", "api.sgroup.qq.com"]);
const MEDIA_HOSTS = new Set([
  "multimedia.nt.qq.com", "multimedia.nt.qq.com.cn",
  "grouptalk.c2c.qq.com", "gchat.qpic.cn", "c2cpicdw.qpic.cn",
]);
const encoder = new TextEncoder();
const obj = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const validSeq = (seq) => Number.isSafeInteger(seq) && seq >= 0;
const boundedStr = (value, max) => typeof value === "string" && value.length > 0 && value.length <= max;
// QQ's original timestamp is optional. Reject non-RFC3339 or impossible
// calendar dates rather than substituting receipt time.
export function parseQQTimestamp(value) {
  if (typeof value !== "string" || value.length > 64) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const mdays = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const offset = match[7];
  if (month < 1 || month > 12 || day < 1 || day > mdays[month - 1] ||
      hour > 23 || minute > 59 || second > 59 ||
      (offset !== "Z" && (Number(offset.slice(1, 3)) > 23 || Number(offset.slice(4, 6)) > 59))) return null;
  const ms = Date.parse(value);
  return Number.isSafeInteger(ms) ? ms : null;
}
const secretStr = (value, max = 4096) => boundedStr(value, max) && !/[\x00-\x20\x7f]/.test(value);

class GatewayFailure extends Error {
  constructor(category, slow = false) {
    super(category); this.category = category; this.slow = slow;
  }
}

function validateGateway(raw) {
  if (!boundedStr(raw, 2048) || /[\x00-\x20\x7f\\]/.test(raw)) {
    throw new GatewayFailure("untrusted_gateway", true);
  }
  let url;
  try { url = new URL(raw); } catch { throw new GatewayFailure("untrusted_gateway", true); }
  if (url.protocol !== "wss:" || !GATEWAY_HOSTS.has(url.hostname) ||
      (url.port && url.port !== "443") || url.username || url.password ||
      url.hash || url.search || !/^\/websocket\/?$/.test(url.pathname)) {
    throw new GatewayFailure("untrusted_gateway", true);
  }
  url.protocol = "https:";
  return url.href;
}

function normalizeAttachment(item) {
  if (!obj(item) || !boundedStr(item.url, 4096) || /[\x00-\x20\x7f\\]/.test(item.url)) return null;
  let raw = item.url;
  if (raw.startsWith("//")) raw = "https:" + raw;
  else if (!raw.includes("://")) raw = "https://" + raw;
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== "https:" || !MEDIA_HOSTS.has(url.hostname) ||
      (url.port && url.port !== "443") || url.username || url.password || url.hash) return null;
  return {
    url: url.href,
    content_type: typeof item.content_type === "string" && item.content_type.length <= 120 &&
      !/[\x00-\x1f\x7f]/.test(item.content_type) ? item.content_type : "",
    size: Number.isSafeInteger(item.size) && item.size >= 0 && item.size <= 100 * 1024 * 1024 ? item.size : null,
  };
}

function delay(ms, signal) {
  return new Promise((resolve) => {
    if (signal.aborted) { resolve(); return; }
    let timer;
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    signal.addEventListener("abort", done, { once: true });
    timer = setTimeout(done, ms);
  });
}

async function withDeadline(parent, ms, work) {
  if (parent.aborted) throw new GatewayFailure("stopped");
  const ctl = new AbortController();
  const abort = () => ctl.abort();
  parent.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, ms);
  try {
    const result = await work(ctl.signal);
    if (ctl.signal.aborted) throw new GatewayFailure(parent.aborted ? "stopped" : "timeout");
    return result;
  } finally {
    clearTimeout(timer);
    parent.removeEventListener("abort", abort);
  }
}

async function boundedJSON(response) {
  if (!response.body) throw new GatewayFailure("bad_http_response");
  const declared = Number(response.headers.get("content-length"));
  if (declared > MAX_HTTP_BYTES) {
    await response.body.cancel().catch(() => {});
    throw new GatewayFailure("bad_http_response");
  }
  const reader = response.body.getReader();
  const chunks = [];
  let count = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      count += value.byteLength;
      if (count > MAX_HTTP_BYTES) throw new GatewayFailure("bad_http_response");
      chunks.push(value);
    }
  } finally {
    // No response content or tokens are logged or exposed.
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const bytes = new Uint8Array(count);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let parsed;
  try { parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { throw new GatewayFailure("bad_http_response"); }
  if (!obj(parsed)) throw new GatewayFailure("bad_http_response");
  return parsed;
}

async function requestJSON(fetcher, url, options, signal) {
  return withDeadline(signal, 15000, async (requestSignal) => {
    const response = await fetcher(url, {
      ...options, redirect: "error", signal: requestSignal,
    });
    if (!response.ok) {
      if (response.body) await response.body.cancel().catch(() => {});
      throw new GatewayFailure("qq_http_rejected", response.status === 429 || response.status === 401 || response.status === 403);
    }
    return boundedJSON(response);
  });
}

async function authenticate(fetcher, env, signal) {
  const auth = await requestJSON(fetcher, TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ appId: env.QQ_APP_ID, clientSecret: env.QQ_BOT_SECRET }),
  }, signal);
  if (!secretStr(auth.access_token)) throw new GatewayFailure("qq_auth_rejected", true);
  const gateway = await requestJSON(fetcher, GATEWAY_URL, {
    method: "GET",
    headers: { Authorization: "QQBot " + auth.access_token, Accept: "application/json" },
  }, signal);
  return { token: auth.access_token, url: validateGateway(gateway.url) };
}

function classifyClose(code) {
  if (code === 4006 || code === 4007) return { category: "invalid_saved_session", clearSession: true, slow: false };
  if (code === 4008 || (code >= 4020 && code <= 4029)) {
    return { category: "qq_rate_or_connection_limit", slow: true, clearSession: false };
  }
  if ([4003, 4004, 4010, 4011, 4012, 4013, 4014].includes(code)) {
    return { category: "qq_auth_or_permission_rejected", slow: true, clearSession: false };
  }
  return { category: "socket_closed", slow: false, clearSession: false };
}

async function openSocket(fetcher, url, signal) {
  let upgraded = null;
  try { return await withDeadline(signal, 20000, async (requestSignal) => {
    // URL was derived from an exact allowlist; no token in the upgrade URL or
    // request headers. Authentication occurs via Identify/Resume after HELLO.
    const response = await fetcher(url, {
      method: "GET",
      headers: { Upgrade: "websocket" },
      redirect: "error",
      signal: requestSignal,
    });
    const socket = response.webSocket;
    upgraded = socket;
    if (response.status !== 101 || !socket) {
      if (response.body) await response.body.cancel().catch(() => {});
      throw new GatewayFailure("upgrade_rejected", response.status === 401 || response.status === 403 || response.status === 429);
    }
    if (requestSignal.aborted) {
      try { socket.close(1000, "request ended"); } catch {}
      throw new GatewayFailure("stopped");
    }
    return socket;
  }); } catch (error) {
    try { upgraded?.close(1000, "request ended"); } catch {}
    throw error;
  }
}

// Executes one connection. Heartbeat/ACK handling is independent of serialized
// persistence, so slow DB writes don't stop the official heartbeat protocol.
async function runSocket({
  socket, token, session, state, signal, env, saveSession, onOwnerMessage, onGap, now,
}) {
  let cursor = session;
  let receivedHello = false;
  let ready = false;
  let ended = false;
  let helloTimer, beatTimer, handshakeTimer;
  let awaitingAck = false;
  let interval;
  let backlog = Promise.resolve();
  let queued = 0, queuedBytes = 0;
  let result;
  let resolveDone;
  const done = new Promise((resolve) => { resolveDone = resolve; });

  function end(category, { clearSession = false, slow = false, code = 4000, remote = false } = {}) {
    if (ended) return;
    ended = true;
    clearTimeout(helloTimer);
    clearTimeout(beatTimer);
    clearTimeout(handshakeTimer);
    state.connected = false;
    result = { category, clearSession, slow, ready };
    if (!remote) {
      try { socket.close(code, "gateway closed"); } catch {}
    } else {
      // Reply to the close handshake; never retry or expose the peer's reason.
      try { socket.close(1000, "gateway closed"); } catch {}
    }
    resolveDone();
  }
  const abort = () => end("stopped", { code: 1000 });

  function send(value) {
    if (ended || signal.aborted) return false;
    try { socket.send(JSON.stringify(value)); return true; }
    catch { end("socket_send_failed"); return false; }
  }

  function heartbeat() {
    if (ended || signal.aborted) { abort(); return; }
    if (awaitingAck) { end("heartbeat_ack_timeout", { code: 4009 }); return; }
    awaitingAck = true;
    if (send({ op: 1, d: cursor?.seq ?? null })) beatTimer = setTimeout(heartbeat, interval);
  }

  function markReady(event) {
    ready = true;
    clearTimeout(handshakeTimer);
    state.gateway_state = "ready";
    state.last_handshake = event;
  }

  async function dispatch(e) {
    if (ended || signal.aborted) return;
    if (!validSeq(e.s)) { end("invalid_dispatch_sequence"); return; }
    if (e.t === "READY") {
      if (!obj(e.d) || !boundedStr(e.d.session_id, 512)) { end("invalid_ready"); return; }
      const next = { session_id: e.d.session_id, seq: e.s };
      if (cursor && cursor.session_id !== next.session_id) {
        await onGap("fresh_session_after_previous");
        if (ended || signal.aborted) return;
      }
      await saveSession(next);
      cursor = next;
      if (!ended && !signal.aborted) markReady("READY");
      return;
    }

    if (!cursor) { end("dispatch_without_session"); return; }
    if (e.s <= cursor.seq) {
      if (e.t === "RESUMED" && !ended && !signal.aborted) markReady("RESUMED");
      return; // Server replay at or below the last durably committed sequence.
    }
    // During Resume, missed Dispatches can arrive before RESUMED.
    if (e.t === "C2C_MESSAGE_CREATE" && obj(e.d) && obj(e.d.author) &&
        e.d.author.user_openid === env.QQ_OWNER_OPENID) {
      if (!boundedStr(e.d.id, 512)) {
        await onGap("malformed_owner_event");
      } else {
        const content = typeof e.d.content === "string" ? e.d.content : "";
        const rawAttachments = Array.isArray(e.d.attachments) ? e.d.attachments : [];
        const attachments = rawAttachments.slice(0, 64).map(normalizeAttachment).filter(Boolean);
        if (rawAttachments.length !== attachments.length) {
          await onGap("unrecognized_attachment_metadata");
          if (ended || signal.aborted) return;
        }
        if (content || attachments.length) {
          // Must durably write idempotently by ID, not just enqueue in memory.
          // If this fails or the request closes before cursor commit, Resume
          // replays the event. No unknown sender/group message is retained.
          await onOwnerMessage({ id: e.d.id, content, attachments, sent_at: parseQQTimestamp(e.d.timestamp) });
        }
      }
    }
    if (ended || signal.aborted) return;
    const next = { session_id: cursor.session_id, seq: e.s };
    await saveSession(next);
    cursor = next;
    if (e.t === "RESUMED" && !ended && !signal.aborted) markReady("RESUMED");
  }

  function enqueue(e, bytes) {
    if (queued >= MAX_QUEUED_EVENTS || queuedBytes + bytes > MAX_QUEUED_BYTES) {
      end("dispatch_backlog_limit"); return;
    }
    queued++;
    queuedBytes += bytes;
    backlog = backlog.then(() => dispatch(e))
      .catch(() => end("persistence_failed"))
      .finally(() => { queued--; queuedBytes -= bytes; });
  }

  function message(event) {
    if (ended || signal.aborted) return;
    const raw = event.data;
    if (typeof raw !== "string" || raw.length > MAX_FRAME_BYTES) { end("invalid_or_large_frame"); return; }
    const bytes = encoder.encode(raw).byteLength;
    if (bytes > MAX_FRAME_BYTES) { end("invalid_or_large_frame"); return; }
    let e;
    try { e = JSON.parse(raw); } catch { end("invalid_frame"); return; }
    if (!obj(e) || !Number.isInteger(e.op)) { end("invalid_frame"); return; }
    if (!receivedHello) {
      if (e.op !== 10 || !obj(e.d) || !Number.isInteger(e.d.heartbeat_interval) ||
          e.d.heartbeat_interval < 1000 || e.d.heartbeat_interval > 300000) {
        end("invalid_hello"); return;
      }
      receivedHello = true;
      clearTimeout(helloTimer);
      interval = e.d.heartbeat_interval;
      state.gateway_state = cursor ? "resuming" : "identifying";
      if (cursor) send({ op: 6, d: { token: "QQBot " + token, session_id: cursor.session_id, seq: cursor.seq } });
      else send({ op: 2, d: { token: "QQBot " + token, intents: 1 << 25, shard: [0, 1] } });
      if (!ended) {
        beatTimer = setTimeout(heartbeat, Math.min(1000, interval));
        handshakeTimer = setTimeout(() => end("handshake_timeout"), 120000);
      }
      return;
    }
    if (e.op === 11) {
      if (awaitingAck) state.last_ack_at = now();
      awaitingAck = false;
    } else if (e.op === 1) {
      // QQ may request an extra heartbeat. Keep the existing regular cadence.
      awaitingAck = true;
      send({ op: 1, d: cursor?.seq ?? null });
    } else if (e.op === 7) {
      end("server_reconnect");
    } else if (e.op === 9) {
      end("invalid_session", { clearSession: true });
    } else if (e.op === 0) {
      enqueue(e, bytes);
    } else if (e.op === 10) {
      end("unexpected_hello");
    }
  }

  const close = (event) => {
    const classification = classifyClose(event.code);
    end(classification.category, { ...classification, remote: true });
  };
  const error = () => end("socket_error");

  socket.addEventListener("message", message);
  socket.addEventListener("close", close);
  socket.addEventListener("error", error);
  signal.addEventListener("abort", abort, { once: true });
  try {
    if (signal.aborted) abort();
    else {
      state.connected = true;
      helloTimer = setTimeout(() => end("hello_timeout"), 15000);
      // Cloudflare Workers outbound WebSocket upgrades require accept().
      socket.accept();
    }
    await done;
    // The caller must fence all callbacks to this lease. Await an already
    // started write before reconnecting; queued, not-yet-started writes skip.
    await backlog;
    return result;
  } catch {
    end("socket_failed");
    await backlog;
    return result;
  } finally {
    clearTimeout(helloTimer);
    clearTimeout(beatTimer);
    clearTimeout(handshakeTimer);
    signal.removeEventListener("abort", abort);
    socket.removeEventListener("message", message);
    socket.removeEventListener("close", close);
    socket.removeEventListener("error", error);
    state.connected = false;
    try { socket.close(1000, "gateway closed"); } catch {}
  }
}

/**
 * Run for the lifetime of the inbound client's real active lease.
 *
 * loadSession: () => {session_id, seq} | null (durable)
 * saveSession: (session|null) => Promise<void>, fenced by caller's lease
 * onOwnerMessage: ({id,content,attachments,sent_at}) => Promise<void>, durable and
 *                 idempotent by id, fenced by the same lease
 * onGap: (fixedCategory) => Promise<void>, record possible gap, fenced
 * isLeaseLive: () => bool|Promise<bool>, fail closed on error
 * state: mutable safe diagnostics (no token, session ID, event body or raw error)
 * signal: inbound response cancellation / lease loss
 *
 * transport.fetch, transport.sleep and transport.now/random are optional
 * dependency injections for offline fake tests only. Production omits them.
 */
export async function runGateway({
  env, signal, state, isLeaseLive, loadSession, saveSession, onOwnerMessage, onGap, transport,
}) {
  const fetcher = transport?.fetch ?? globalThis.fetch.bind(globalThis);
  const waitBackoff = transport?.sleep ?? delay;
  const now = transport?.now ?? Date.now;
  const random = transport?.random ?? Math.random;
  const life = new AbortController();
  let stopState = "stopped";
  state.connected = false;
  state.gateway_state = "connecting";
  state.last_ack_at ??= null;
  state.last_handshake ??= null;
  state.last_error_category = null;
  const stop = () => life.abort();
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();

  async function checkLease() {
    if (life.signal.aborted) return false;
    try {
      if (await isLeaseLive() === true && !life.signal.aborted) return true;
    } catch {}
    if (!life.signal.aborted) {
      stopState = "lease_lost";
      life.abort();
    }
    return false;
  }

  let leaseLoop;
  try {
    if (!secretStr(env?.QQ_APP_ID, 128) || !secretStr(env?.QQ_BOT_SECRET, 4096) ||
        !secretStr(env?.QQ_OWNER_OPENID, 512)) {
      stopState = "config_error";
      return;
    }
    if (!await checkLease()) return;
    leaseLoop = (async () => {
      while (!life.signal.aborted) {
        await delay(LEASE_CHECK_MS, life.signal);
        if (!await checkLease()) break;
      }
    })();

    let backoff = 2000;
    while (!life.signal.aborted && await checkLease()) {
      let result;
      state.gateway_state = "connecting";
      try {
        let session = await loadSession();
        if (session !== null && session !== undefined &&
            (!obj(session) || !boundedStr(session.session_id, 512) || !validSeq(session.seq))) {
          await onGap("invalid_saved_session");
          if (!await checkLease()) break;
          await saveSession(null);
          session = null;
        }
        if (!await checkLease()) break;
        const { token, url } = await authenticate(fetcher, env, life.signal);
        if (!await checkLease()) break;
        const socket = await openSocket(fetcher, url, life.signal);
        result = await runSocket({
          socket, token, session: session ?? null, state, signal: life.signal, env,
          saveSession, onOwnerMessage, onGap, now,
        });
        if (result.clearSession && await checkLease()) {
          await onGap(result.category);
          if (!await checkLease()) break;
          await saveSession(null);
        }
      } catch (failure) {
        result = failure instanceof GatewayFailure ?
          { category: failure.category, slow: failure.slow, ready: false } :
          { category: "gateway_or_persistence_failed", slow: false, ready: false };
      }
      if (!await checkLease()) break;
      state.last_error_category = result.category;
      state.gateway_state = "reconnecting";
      state.connected = false;
      if (result.ready) backoff = 2000;
      if (result.slow) backoff = Math.max(backoff, 60000);
      // Exponential reconnect bounded to 120s plus <1s jitter; all waits are
      // cancelled with the same real client signal. No reconnect after expiry.
      await waitBackoff(Math.min(120000, backoff) + Math.floor(random() * 1000), life.signal);
      backoff = Math.min(120000, backoff * 2);
    }
  } finally {
    life.abort();
    if (leaseLoop) await leaseLoop;
    signal.removeEventListener("abort", stop);
    state.connected = false;
    state.gateway_state = stopState;
  }
}
