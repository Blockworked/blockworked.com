import { createMatch, matchView, stepMatch, TICK_MS } from "./match.js";

const IDLE = 180_000;
const LIFETIME = 15 * 60_000;
const INPUT_TIMEOUT = 1_000;

function peer(socket, name) {
  return { socket, name, move: 0, tap: 0, kick: false, lastInput: 0, window: Date.now(), messages: 0 };
}

function input(data) {
  if (typeof data !== "string" || data.length > 128) return null;
  try {
    const message = JSON.parse(data);
    if (message?.type === "leave" || message?.type === "replay")
      return Object.keys(message).length === 1 ? message : null;
    if (
      message?.type === "input" &&
      [-1, 0, 1].includes(message.direction) &&
      (message.kick === undefined || typeof message.kick === "boolean") &&
      Object.keys(message).every((field) => ["type", "direction", "kick"].includes(field))
    )
      return message;
  } catch {
    // Drop malformed input before it reaches the simulation.
  }
  return null;
}

// Only the authenticated site Worker can call these internal endpoints.
// Account IDs stay in the room. Neither player receives the other's ID or socket credentials.
export class PenaltyRoom {
  constructor(ctx) {
    this.ctx = ctx;
    this.room = ctx.storage.kv.get("room");
    this.peers = [null, null];
    if (!this.room) return;
    for (const socket of ctx.getWebSockets()) {
      const saved = socket.deserializeAttachment();
      if (saved && socket.readyState === 1) this.peers[saved.seat] = peer(socket, saved.name);
    }
    this.schedule();
  }

  deadline() {
    return Math.min(this.room.idle, this.room.expires);
  }

  async alarm() {
    if (!this.room) return;
    if (Date.now() >= this.deadline()) return this.end();
    // Input can extend the idle deadline but never the lifetime of an invite.
    await this.ctx.storage.setAlarm(this.deadline());
  }

  async end() {
    clearTimeout(this.timer);
    this.room = null;
    for (const p of this.peers) p?.socket.close(4000, "Room ended");
    this.peers = [null, null];
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === "/create" && req.method === "POST") {
      const { id } = await req.json();
      if (!id || this.room) return new Response(null, { status: 409 });
      this.room = {
        users: [id, null],
        shooter: 0,
        replay: [false, false],
        match: createMatch(),
        idle: Date.now() + IDLE,
        expires: Date.now() + LIFETIME,
      };
      this.ctx.storage.kv.put("room", this.room);
      await this.ctx.storage.setAlarm(this.deadline());
      return new Response(null, { status: 201 });
    }
    const id = req.headers.get("X-Loom-User");
    const name = req.headers.get("X-Loom-Name");
    if (
      path !== "/socket" ||
      req.method !== "GET" ||
      req.headers.get("Upgrade")?.toLowerCase() !== "websocket" ||
      !id ||
      !name
    )
      return new Response(null, { status: 400 });
    const [client, server] = Object.values(new WebSocketPair());
    const room = this.room;
    if (!room || Date.now() >= this.deadline()) {
      server.accept();
      server.close(4004, "Room expired");
    } else if (room.users[1] && !room.users.includes(id)) {
      server.accept();
      server.close(4003, "Room full");
    } else {
      // A second tab replaces the same player's socket. Disconnecting never
      // frees a reserved seat for another account.
      const seat = id === room.users[0] ? 0 : 1;
      room.users[seat] = id;
      const previous = this.peers[seat];
      const display = decodeURIComponent(name);
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ seat, name: display });
      this.peers[seat] = peer(server, display);
      if (previous?.socket.readyState === 1) {
        // A hibernating socket can defer its close handshake until the next event.
        previous.socket.send(JSON.stringify({ type: "closed", code: 4001 }));
        previous.socket.close(4001, "Connected in another tab");
      }
      room.idle = Date.now() + IDLE;
      this.save();
      this.send();
      this.schedule();
    }
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { "Sec-WebSocket-Protocol": "loom.v1" },
    });
  }

  save() {
    this.ctx.storage.kv.put("room", this.room);
  }

  send() {
    const { shooter, match, replay } = this.room;
    const keeper = 1 - shooter;
    for (const [i, p] of this.peers.entries()) {
      if (p?.socket.readyState !== 1) continue;
      const role = i === shooter ? "shooter" : "keeper";
      p.socket.send(
        JSON.stringify({
          type: "state",
          role,
          players: { shooter: this.peers[shooter]?.name ?? null, keeper: this.peers[keeper]?.name ?? null },
          replay: { shooter: replay[shooter], keeper: replay[keeper] },
          match: matchView(match, role),
        }),
      );
    }
  }

  // No interval while waiting for an opponent or for the next action. A
  // short-lived timer advances at most one fixed step regardless of input rate.
  schedule() {
    if (this.timer || !this.peers.every(Boolean)) return;
    const { phase } = this.room.match;
    if (phase === "finished" || (phase === "ready" && !this.peers.some((p) => p.move || p.tap || p.kick)))
      return;
    this.timer = setTimeout(() => this.tick(), TICK_MS);
  }

  tick() {
    this.timer = null;
    const now = Date.now();
    if (now >= this.deadline()) return this.end();
    const { match, shooter } = this.room;
    const { aimX, keeperX, phase } = match;
    const controls = this.peers.map((p) => {
      if (now - p.lastInput > INPUT_TIMEOUT) p.move = p.tap = 0;
      const action = { move: p.move || p.tap, kick: p.kick };
      p.tap = 0;
      p.kick = false;
      return action;
    });
    stepMatch(match, controls[shooter], controls[1 - shooter]);
    const changed = aimX !== match.aimX || keeperX !== match.keeperX || phase !== match.phase;
    if (changed) this.room.idle = now + IDLE;
    if (match.phase === "finished") for (const p of this.peers) p.move = 0;
    this.send();
    if (changed || phase !== "ready") this.schedule();
    // A pending timer keeps the object in memory. Checkpoint before sleep.
    if (!this.timer) this.save();
  }

  webSocketMessage(socket, data) {
    const i = this.peers.findIndex((p) => p?.socket === socket);
    if (i < 0) return;
    const p = this.peers[i],
      room = this.room,
      now = Date.now();
    if (now >= this.deadline()) return this.end();
    if (now - p.window >= 1000) {
      p.window = now;
      p.messages = 0;
    }
    const message = ++p.messages <= 30 ? input(data) : null;
    if (!message || (message.kick && i !== room.shooter)) {
      socket.close(4002, "Invalid or excessive input");
      return this.disconnect(socket);
    }
    if (message.type === "leave") return this.end();
    if (!this.peers.every(Boolean)) return;
    if (message.type === "replay") {
      if (room.match.phase !== "finished" || room.replay[i]) return;
      room.replay[i] = true;
      room.idle = now + IDLE;
      if (room.replay.every(Boolean)) {
        room.shooter = 1 - room.shooter;
        room.replay.fill(false);
        room.match = createMatch();
      }
      this.save();
      return this.send();
    }
    if (room.match.phase === "finished") return;
    p.lastInput = now;
    // Preserve a press and release received between two ticks.
    if (message.direction && message.direction !== p.move) p.tap = message.direction;
    p.move = message.direction;
    if (message.kick && room.match.phase === "ready") p.kick = true;
    this.schedule();
  }

  disconnect(socket) {
    const i = this.peers.findIndex((p) => p?.socket === socket);
    if (i < 0) return;
    clearTimeout(this.timer);
    this.timer = null;
    this.peers[i] = null;
    const other = this.peers[1 - i];
    if (other) {
      other.move = 0;
      other.tap = 0;
      other.kick = false;
    }
    this.room.replay.fill(false);
    this.save();
    this.send();
  }

  webSocketClose(socket) {
    this.disconnect(socket);
  }

  webSocketError(socket) {
    this.disconnect(socket);
  }
}
