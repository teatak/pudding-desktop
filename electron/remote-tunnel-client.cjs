const { PassThrough, Writable } = require("node:stream");
const { PROTOCOL, MAX_CHUNK, MAX_STREAMS, error } = require("./remote-access-policy.cjs");

// The WebSocket client API only accepts 1000 or application codes (3000–4999).
// 1008 is still valid when received from the relay, but cannot be sent here.
const HANDSHAKE_TIMEOUT = 4000;
const INVALID_PROTOCOL = 4008;

class TunnelResponse extends Writable {
  constructor(client, id) {
    super({ highWaterMark: MAX_CHUNK });
    this.client = client;
    this.id = id;
    this.statusCode = 200;
    this.headers = {};
    this.headersSent = false;
  }
  setHeader(name, value) {
    if (this.headersSent) throw error("remote_headers_sent");
    if (typeof value !== "string" && typeof value !== "number") throw error("remote_invalid_header");
    this.headers[name.toLowerCase()] = String(value);
  }
  getHeader(name) { return this.headers[name.toLowerCase()]; }
  flushHeaders() {
    if (this.headersSent) return;
    this.headersSent = true;
    this.client.send({ type: "response", id: this.id, status: this.statusCode, headers: this.headers });
  }
  _write(chunk, _encoding, callback) {
    this.flushHeaders();
    this.client.sendResponse(this.id, chunk).then(() => callback(), callback);
  }
  _final(callback) {
    try { this.flushHeaders(); this.client.send({ type: "response_end", id: this.id }); callback(); } catch (failure) { callback(failure); }
  }
}

class RemoteTunnelClient {
  constructor({ url, desktopID, token, handle, onState = () => {}, WebSocketImpl = globalThis.WebSocket }) {
    this.url = url;
    this.desktopID = desktopID;
    this.token = token;
    this.handle = handle;
    this.onState = onState;
    this.WebSocket = WebSocketImpl;
    this.streams = new Map();
    this.acks = new Map();
    this.running = false;
    this.ready = false;
    this.retry = null;
    this.socket = null;
    this.backoff = 500;
  }
  start() { this.running = true; this.connect(); }
  connect() {
    if (!this.running) return;
    this.ready = false;
    this.onState({ state: "connecting" });
    const url = new URL("/tunnel", this.url);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    let socket;
    try { socket = new this.WebSocket(url.toString(), "pudding-relay.v1"); } catch { this.onState({ state: "error", error: "remote_websocket_unavailable" }); return; }
    this.socket = socket;
    const handshake = setTimeout(() => socket.close(HANDSHAKE_TIMEOUT, "handshake timeout"), 5000);
    handshake.unref?.();
    socket.addEventListener("open", () => {
      try { this.send({ type: "hello", protocol: PROTOCOL, desktopID: this.desktopID, token: this.token }); } catch { socket.close(); }
    });
    socket.addEventListener("message", (event) => {
      try {
        if (typeof event.data !== "string" || Buffer.byteLength(event.data) > 65536) throw error("remote_invalid_frame");
        const frame = JSON.parse(event.data);
        if (!this.ready) {
          if (frame.type !== "hello" || frame.protocol !== PROTOCOL || frame.desktopID !== this.desktopID) throw error("remote_protocol_mismatch");
          clearTimeout(handshake);
          this.ready = true;
          this.backoff = 500;
          this.onState({ state: "connected" });
          return;
        }
        this.receive(frame);
      } catch { socket.close(INVALID_PROTOCOL, "invalid protocol"); }
    });
    socket.addEventListener("error", () => this.onState({ state: "error", error: "remote_relay_connection_failed" }));
    socket.addEventListener("close", (event) => {
      clearTimeout(handshake);
      if (this.socket !== socket) return;
      this.ready = false;
      this.cancelAll();
      const rejected = event.code === 1008 || event.code === INVALID_PROTOCOL;
      this.onState({ state: this.running ? "error" : "disabled", ...(this.running ? { error: rejected ? "remote_relay_authentication_failed" : "remote_relay_disconnected" } : {}) });
      if (this.running && !rejected) {
        this.retry = setTimeout(() => this.connect(), this.backoff);
        this.retry.unref?.();
        this.backoff = Math.min(this.backoff * 2, 30000);
      }
    });
  }
  send(frame) {
    if (!this.socket || this.socket.readyState !== 1) throw error("remote_relay_disconnected", 503);
    if (this.socket.bufferedAmount > 4 * 1024 * 1024) throw error("remote_tunnel_backpressure", 503);
    this.socket.send(JSON.stringify(frame));
  }
  receive(frame) {
    if (typeof frame.id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(frame.id)) throw error("remote_invalid_request_id");
    if (frame.type === "request") {
      if (this.streams.has(frame.id) || this.streams.size >= MAX_STREAMS || typeof frame.method !== "string" || typeof frame.path !== "string" || !frame.headers || typeof frame.headers !== "object") throw error("remote_invalid_request");
      const req = new PassThrough({ highWaterMark: MAX_CHUNK });
      req.url = frame.path;
      req.method = frame.method;
      req.headers = Object.fromEntries(Object.entries(frame.headers).map(([name, value]) => {
        if (typeof value !== "string" || /[\r\n]/.test(value)) throw error("remote_invalid_header");
        return [name.toLowerCase(), value];
      }));
      req.socket = { remoteAddress: "relay" };
      const res = new TunnelResponse(this, frame.id);
      const stream = { req, res, ended: false, receiving: false };
      this.streams.set(frame.id, stream);
      req.on("error", () => undefined);
      res.on("error", () => undefined);
      res.once("close", () => {
        if (this.streams.get(frame.id) !== stream) return;
        this.streams.delete(frame.id);
        this.rejectAck(frame.id);
        req.destroy();
        if (!res.writableFinished && this.ready) { try { this.send({ type: "cancel", id: frame.id }); } catch { /* Tunnel has closed. */ } }
      });
      Promise.resolve(this.handle(req, res)).catch(() => res.destroy());
      return;
    }
    // Validate the bounded wire payload even when its stream has already retired.
    let bytes;
    if (frame.type === "request_data") {
      if (typeof frame.data !== "string" || frame.data.length > 43692 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(frame.data)) throw error("remote_invalid_chunk");
      bytes = Buffer.from(frame.data, "base64");
      if (bytes.length > MAX_CHUNK) throw error("remote_invalid_chunk");
    } else if (frame.type === "ack") {
      if (frame.direction !== "response") throw error("remote_invalid_ack");
    } else if (frame.type !== "request_end" && frame.type !== "cancel") throw error("remote_invalid_frame_type");
    const stream = this.streams.get(frame.id);
    // Cancellation and early responses can cross frames already in flight. An
    // absent or closing stream needs no tombstone and must not retire the tunnel.
    if (!stream || stream.res.destroyed || stream.res.writableFinished) return;
    if (frame.type === "ack") {
      const pending = this.acks.get(frame.id);
      if (!pending) throw error("remote_unexpected_ack");
      this.acks.delete(frame.id);
      clearTimeout(pending.timeout);
      pending.resolve();
    } else if (frame.type === "request_data") {
      if (stream.ended || stream.receiving) throw error("remote_invalid_chunk");
      stream.receiving = true;
      stream.req.write(bytes, (failure) => {
        stream.receiving = false;
        if (failure || this.streams.get(frame.id) !== stream || !this.ready) return;
        try { this.send({ type: "ack", id: frame.id, direction: "request" }); } catch { stream.res.destroy(); }
      });
    } else if (frame.type === "request_end") {
      if (stream.ended || stream.receiving) throw error("remote_invalid_request_end");
      stream.ended = true;
      stream.req.end();
    } else {
      // Remove synchronously; stream close is deferred and may otherwise race an ACK.
      this.streams.delete(frame.id);
      this.rejectAck(frame.id);
      stream.req.emit("aborted");
      stream.req.destroy();
      stream.res.destroy();
    }
  }
  async sendResponse(id, bytes) {
    for (let offset = 0; offset < bytes.length; offset += MAX_CHUNK) {
      if (!this.streams.has(id)) throw error("remote_stream_cancelled");
      const result = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => { this.acks.delete(id); reject(error("remote_ack_timeout")); }, 30000);
        timeout.unref?.();
        this.acks.set(id, { resolve, reject, timeout });
      });
      try { this.send({ type: "response_data", id, data: bytes.subarray(offset, offset + MAX_CHUNK).toString("base64") }); } catch (failure) { this.rejectAck(id, failure); }
      await result;
    }
  }
  rejectAck(id, reason = error("remote_stream_cancelled")) {
    const pending = this.acks.get(id);
    if (!pending) return;
    this.acks.delete(id);
    clearTimeout(pending.timeout);
    pending.reject(reason);
  }
  cancelAll() { for (const id of [...this.streams.keys()]) { const stream = this.streams.get(id); stream.req.emit("aborted"); stream.res.destroy(); this.rejectAck(id); } }
  stop() {
    this.running = false;
    this.ready = false;
    clearTimeout(this.retry);
    this.cancelAll();
    this.socket?.close(1000);
    this.socket = null;
    this.onState({ state: "disabled" });
  }
}

module.exports = { RemoteTunnelClient, TunnelResponse };
