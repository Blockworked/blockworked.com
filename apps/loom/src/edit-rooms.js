// Co-editing relay. Peers exchange Loro updates. The room never decodes them:
// it keeps the host's latest snapshot plus every update since, so late joiners catch up.
const IDLE = 30 * 60_000;
const LIFETIME = 12 * 3_600_000;
export const SNAPSHOT_MAX = 24 * 1024 * 1024;
export const FRAME_MAX = 1024 * 1024;
const CHUNK = 512 * 1024;
const LOG_SOFT = 8 * 1024 * 1024;
const LOG_MAX = 32 * 1024 * 1024;
const GUESTS = 8;
const RATE = 60;

// Client frames: [kind][bytes]. Server frames: [kind][seq u32][bytes].
export const UPDATE = 0;
export const PART = 1;
export const LAST = 2;

export const isLoro = (bytes) =>
  bytes.length >= 4 && bytes[0] === 0x6c && bytes[1] === 0x6f && bytes[2] === 0x72 && bytes[3] === 0x6f;

function frame(kind, seq, bytes) {
  const out = new Uint8Array(5 + bytes.length);
  out[0] = kind;
  new DataView(out.buffer).setUint32(1, seq);
  out.set(bytes, 5);
  return out;
}

function peer(socket, saved) {
  return { socket, ...saved, window: Date.now(), messages: 0 };
}

// Only the authenticated site Worker can call these internal endpoints.
// Account IDs stay in the room. Peers see only display names.
export class EditRoom {
  constructor(ctx) {
    this.ctx = ctx;
    this.room = ctx.storage.kv.get("room") ?? null;
    this.peers = [];
    if (!this.room) return;
    for (const socket of ctx.getWebSockets()) {
      const saved = socket.deserializeAttachment();
      if (saved && socket.readyState === 1) this.peers.push(peer(socket, saved));
    }
  }

  deadline() {
    return Math.min(this.room.idle, this.room.expires);
  }

  save() {
    this.ctx.storage.kv.put("room", this.room);
  }

  async alarm() {
    if (!this.room) return;
    if (Date.now() >= this.deadline()) return this.end();
    await this.ctx.storage.setAlarm(this.deadline());
  }

  async end(code = 4000, reason = "Room ended") {
    for (const p of this.peers) this.close(p.socket, code, reason);
    this.room = null;
    this.peers = [];
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  close(socket, code, reason) {
    if (socket.readyState !== 1) return;
    // Wake hibernating clients before the close handshake.
    socket.send(JSON.stringify({ type: "closed", code }));
    socket.close(code, reason);
  }

  storeSnapshot(prefix, bytes) {
    let parts = 0;
    for (let at = 0; at < bytes.length; at += FRAME_MAX)
      this.ctx.storage.kv.put(prefix + parts++, bytes.slice(at, at + FRAME_MAX));
    return parts;
  }

  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === "/create" && req.method === "POST") {
      const host = req.headers.get("X-Loom-User");
      const bytes = new Uint8Array(await req.arrayBuffer());
      if (!host || this.room || !isLoro(bytes) || bytes.length > SNAPSHOT_MAX)
        return new Response(null, { status: 409 });
      const now = Date.now();
      this.room = {
        host,
        guests: [],
        seq: 0,
        base: 0,
        parts: this.storeSnapshot("snap:", bytes),
        log: [],
        logBytes: 0,
        asked: false,
        idle: now + IDLE,
        expires: now + LIFETIME,
      };
      this.save();
      await this.ctx.storage.setAlarm(this.deadline());
      return new Response(null, { status: 201 });
    }
    const account = req.headers.get("X-Loom-User");
    const name = req.headers.get("X-Loom-Name");
    if (
      path !== "/socket" ||
      req.method !== "GET" ||
      req.headers.get("Upgrade")?.toLowerCase() !== "websocket" ||
      !account ||
      !name
    )
      return new Response(null, { status: 400 });
    const [client, server] = Object.values(new WebSocketPair());
    const room = this.room;
    const host = room?.host === account;
    if (!room || Date.now() >= this.deadline()) {
      server.accept();
      server.close(4004, "Room expired");
    } else if (!host && !room.guests.includes(account) && room.guests.length >= GUESTS) {
      server.accept();
      server.close(4003, "Room full");
    } else {
      if (!host && !room.guests.includes(account)) room.guests.push(account);
      const saved = { account, name: decodeURIComponent(name), host };
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment(saved);
      // A second tab replaces the same account's socket.
      for (const p of this.peers.filter((p) => p.account === account)) {
        this.close(p.socket, 4001, "Connected in another tab");
        this.drop(p.socket);
      }
      this.peers.push(peer(server, saved));
      room.idle = Date.now() + IDLE;
      this.save();
      server.send(JSON.stringify({ type: "welcome", role: host ? "host" : "guest", seq: room.seq }));
      this.catchUp(server);
      this.people();
    }
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { "Sec-WebSocket-Protocol": "loom.edit.v1" },
    });
  }

  // Snapshot first, then every update the snapshot doesn't cover.
  catchUp(socket) {
    const { room } = this;
    for (let i = 0; i < room.parts; i++) {
      const part = this.ctx.storage.kv.get("snap:" + i);
      for (let at = 0; at < part.length; at += CHUNK) {
        const last = i === room.parts - 1 && at + CHUNK >= part.length;
        socket.send(frame(last ? LAST : PART, room.base, part.subarray(at, at + CHUNK)));
      }
    }
    for (const [seq] of room.log) socket.send(frame(UPDATE, seq, this.ctx.storage.kv.get("log:" + seq)));
  }

  people() {
    const names = this.peers.map((p) => ({ name: p.name, host: p.host }));
    const message = JSON.stringify({ type: "people", people: names });
    for (const p of this.peers) if (p.socket.readyState === 1) p.socket.send(message);
  }

  reject(socket, code, reason) {
    this.close(socket, code, reason);
    this.drop(socket);
    this.people();
  }

  webSocketMessage(socket, data) {
    const p = this.peers.find((p) => p.socket === socket);
    const room = this.room;
    if (!p || !room) return;
    const now = Date.now();
    if (now >= this.deadline()) return this.end(4004, "Room expired");
    if (now - p.window >= 1000) {
      p.window = now;
      p.messages = 0;
    }
    if (++p.messages > RATE) return this.reject(socket, 4002, "Invalid or excessive input");
    room.idle = now + IDLE;
    if (typeof data === "string") return this.command(p, data);
    const bytes = new Uint8Array(data);
    if (!bytes.length || bytes.length > FRAME_MAX + 1)
      return this.reject(socket, 4002, "Invalid or excessive input");
    const body = bytes.subarray(1);
    if (bytes[0] === UPDATE) return this.update(p, body);
    if ((bytes[0] === PART || bytes[0] === LAST) && p.host && p.upload)
      return this.part(p, body, bytes[0] === LAST);
    this.reject(socket, 4002, "Invalid or excessive input");
  }

  command(p, data) {
    let message;
    try {
      message = data.length <= 256 ? JSON.parse(data) : null;
    } catch {
      message = null;
    }
    const keys = message && Object.keys(message).length;
    if (message?.type === "end" && keys === 1 && p.host) return this.end();
    if (message?.type === "leave" && keys === 1) {
      if (p.host) return this.end();
      this.room.guests = this.room.guests.filter((g) => g !== p.account);
      this.save();
      return this.reject(p.socket, 4000, "Left room");
    }
    // The host's snapshot covers every update it has received, up to `upto`.
    if (
      message?.type === "snapshot" &&
      keys === 2 &&
      p.host &&
      !p.upload &&
      Number.isInteger(message.upto) &&
      message.upto >= this.room.base &&
      message.upto <= this.room.seq
    ) {
      p.upload = { upto: message.upto, mark: this.room.seq, parts: [], size: 0 };
      return;
    }
    this.reject(p.socket, 4002, "Invalid or excessive input");
  }

  update(p, body) {
    const room = this.room;
    if (!isLoro(body)) return this.reject(p.socket, 4002, "Invalid or excessive input");
    if (room.logBytes + body.length > LOG_MAX)
      return this.reject(p.socket, 4005, "Too many unsaved edits. Ask the host to reconnect.");
    const seq = ++room.seq;
    this.ctx.storage.kv.put("log:" + seq, body.slice());
    room.log.push([seq, p.host ? 1 : 0, body.length]);
    room.logBytes += body.length;
    this.save();
    const out = frame(UPDATE, seq, body);
    for (const other of this.peers)
      if (other !== p && other.socket.readyState === 1) other.socket.send(out);
    if (room.logBytes > LOG_SOFT && !room.asked) {
      const host = this.peers.find((other) => other.host && other.socket.readyState === 1);
      if (host) {
        room.asked = true;
        host.socket.send(JSON.stringify({ type: "compact", seq }));
      }
    }
  }

  part(p, body, last) {
    const upload = p.upload;
    upload.parts.push(body.slice());
    upload.size += body.length;
    if (upload.size > SNAPSHOT_MAX) return this.reject(p.socket, 4002, "Invalid or excessive input");
    if (!last) return;
    p.upload = null;
    const bytes = new Uint8Array(upload.size);
    let at = 0;
    for (const part of upload.parts) {
      bytes.set(part, at);
      at += part.length;
    }
    if (!isLoro(bytes)) return this.reject(p.socket, 4002, "Invalid or excessive input");
    const room = this.room;
    for (let i = 0; i < room.parts; i++) this.ctx.storage.kv.delete("snap:" + i);
    room.parts = this.storeSnapshot("snap:", bytes);
    room.base = upload.upto;
    // Keep guest updates the host hadn't received. Its own earlier updates are in the snapshot.
    const kept = [];
    for (const entry of room.log) {
      const [seq, fromHost] = entry;
      if (fromHost ? seq <= upload.mark : seq <= upload.upto) this.ctx.storage.kv.delete("log:" + seq);
      else kept.push(entry);
    }
    room.log = kept;
    room.logBytes = kept.reduce((n, [, , size]) => n + size, 0);
    room.asked = false;
    this.save();
    p.socket.send(JSON.stringify({ type: "saved", base: room.base }));
  }

  drop(socket) {
    this.peers = this.peers.filter((p) => p.socket !== socket);
  }

  webSocketClose(socket) {
    this.drop(socket);
    if (this.room) this.people();
  }

  webSocketError(socket) {
    this.webSocketClose(socket);
  }
}
