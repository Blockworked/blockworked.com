import { validTransformTail, validEnvironmentRow } from "../public/scene-frame.js";
import { createMatch, matchView, stepMatch, TICK_MS } from "./match.js";

const IDLE = 180_000;
const LIFETIME = 15 * 60_000;
const INPUT_TIMEOUT = 1_000;
const RELEASE_CHECK = 60_000;
const allowedKeys = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space"]);

export function publishedGame(db, share) {
  return db
    .prepare("SELECT object_key FROM submissions WHERE id=? AND kind='game' AND state='approved'")
    .bind(share)
    .first();
}

function peer(socket, name) {
  return { socket, name, move: 0, tap: 0, kick: false, lastInput: 0, window: Date.now(), messages: 0 };
}

// Actor order comes from the published scene. Only transforms, visibility,
// color and a short speech bubble can cross from the host to the guest.
function visual(row, threeD) {
  if (!Array.isArray(row) || !validTransformTail(row, threeD)) return false;
  for (let i = 0; i < 7; i++) {
    if (!Number.isFinite(row[i]) || Math.abs(row[i]) > 1e6) return false;
  }
  return (
    typeof row[7] === "boolean" &&
    typeof row[8] === "string" &&
    /^#[a-f0-9]{6}$/i.test(row[8]) &&
    typeof row[9] === "string" &&
    row[9].length <= 80
  );
}

function relayInput(message, game, seat) {
  const multiScene = seat === 0 && game.scenes;
  if (!message) return null;
  if (seat === 0) {
    if (
      multiScene &&
      (!Number.isInteger(message.scene) || message.scene < 0 || message.scene >= game.scenes.length)
    )
      return null;
    // Older rooms have only the project-wide dimension.
    const threeD = multiScene ? (game.scene3d?.[message.scene] ?? game.threeD) : game.threeD;
    const environment = Object.hasOwn(message, "environment");
    if (Object.keys(message).length !== 2 + Number(Boolean(multiScene)) + Number(environment)) return null;
    if (environment && (!threeD || !validEnvironmentRow(message.environment))) return null;
    const { actors } = message;
    if (
      message.type === "frame" &&
      Array.isArray(actors) &&
      actors.length === (multiScene ? game.scenes[message.scene] : game.actors) &&
      actors.every((row) => visual(row, threeD))
    )
      return {
        type: "frame",
        actors,
        ...(multiScene ? { scene: message.scene } : {}),
        ...(environment ? { environment: message.environment } : {}),
      };
  } else {
    const { keys } = message;
    if (
      message.type === "input" &&
      Object.keys(message).length === 2 &&
      Array.isArray(keys) &&
      keys.length <= allowedKeys.size &&
      keys.every((key) => allowedKeys.has(key)) &&
      new Set(keys).size === keys.length
    )
      return { type: "input", keys };
  }
  return null;
}

function input(data, game, seat) {
  const limit = game && seat === 0 ? 32 * 1024 : 128;
  if (typeof data !== "string" || data.length > limit) return null;
  try {
    const message = JSON.parse(data);
    if (message?.type === "leave" || (!game && message?.type === "replay"))
      return Object.keys(message).length === 1 ? message : null;
    if (game) return relayInput(message, game, seat);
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
  constructor(ctx, env) {
    this.db = env?.DB;
    this.ctx = ctx;
    this.room = ctx.storage.kv.get("room");
    this.peers = Array(this.room?.users.length ?? 2).fill(null);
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

  setAlarm() {
    const next = this.room.game ? Math.min(this.deadline(), Date.now() + RELEASE_CHECK) : this.deadline();
    return this.ctx.storage.setAlarm(next);
  }

  async alarm() {
    if (!this.room) return;
    if (Date.now() >= this.deadline()) return this.end();
    // Withdrawals also close ongoing matches, without a D1 read per frame.
    if (this.room.game) {
      const release = await publishedGame(this.db, this.room.game.share);
      if (!this.room) return;
      if (!release) return this.end();
    }
    await this.setAlarm();
  }

  async end() {
    clearTimeout(this.timer);
    for (const p of this.peers) {
      if (p?.socket.readyState !== 1) continue;
      // Wake idle clients now, before the hibernating socket's close handshake.
      if (this.room.game) p.socket.send(JSON.stringify({ type: "closed", code: 4000 }));
      p.socket.close(4000, "Room ended");
    }
    this.room = null;
    this.peers = [null, null];
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === "/create" && req.method === "POST") {
      const { id, game } = await req.json();
      if (!id || this.room) return new Response(null, { status: 409 });
      this.peers = Array(game?.capacity ?? 2).fill(null);
      this.room = {
        users: [id, ...this.peers.slice(1)],
        ...(game ? { game } : { shooter: 0, replay: [false, false], match: createMatch() }),
        idle: Date.now() + IDLE,
        expires: Date.now() + LIFETIME,
      };
      this.save();
      await this.setAlarm();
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
    const existing = room?.users.indexOf(id);
    const seat = existing >= 0 ? existing : room?.users.indexOf(null);
    if (
      !room ||
      Date.now() >= this.deadline() ||
      (room.game?.share ?? null) !== req.headers.get("X-Loom-Share")
    ) {
      server.accept();
      server.close(4004, "Room expired");
    } else if (seat < 0) {
      server.accept();
      server.close(4003, "Room full");
    } else {
      // A second tab replaces the same player's socket. Disconnecting never
      // frees a reserved seat for another account.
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
    this.savedAt = Date.now();
    this.ctx.storage.kv.put("room", this.room);
  }

  send() {
    for (const [i, p] of this.peers.entries()) {
      if (p?.socket.readyState !== 1) continue;
      if (this.room.game) {
        p.socket.send(
          JSON.stringify({
            type: "state",
            role: i === 0 ? "host" : "guest",
            ...(this.peers.length === 2
              ? { players: { host: this.peers[0]?.name ?? null, guest: this.peers[1]?.name ?? null } }
              : {
                  player: i + 1,
                  seats: this.peers.map((peer, seat) => ({
                    name: peer?.name ?? null,
                    reserved: !!this.room.users[seat],
                  })),
                }),
          }),
        );
        continue;
      }
      const { shooter, match, replay } = this.room;
      const keeper = 1 - shooter;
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
    if (this.room.game || this.timer || !this.peers.every(Boolean)) return;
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
    const message = ++p.messages <= 30 ? input(data, room.game, i) : null;
    if (!message || (message.kick && i !== room.shooter)) {
      socket.close(4002, "Invalid or excessive input");
      return this.disconnect(socket);
    }
    if (message.type === "leave") {
      if (!i || this.peers.length === 2) return this.end();
      // Explicit departure opens this seat. Network loss keeps it reserved.
      room.users[i] = null;
      socket.send(JSON.stringify({ type: "closed", code: 4000 }));
      socket.close(4000, "Left room");
      return this.disconnect(socket);
    }
    if (room.game) {
      if (i === 0) {
        const guests = this.peers.slice(1).filter((p) => p?.socket.readyState === 1);
        if (!guests.length) return;
        const frame = JSON.stringify(message);
        for (const guest of guests) guest.socket.send(frame);
      } else {
        const host = this.peers[0]?.socket;
        if (host?.readyState !== 1) return;
        // The server assigns player numbers. Never trust a number sent by a guest.
        if (this.peers.length > 2) message.player = i + 1;
        host.send(JSON.stringify(message));
      }
      room.idle = now + IDLE;
      // Keep frames out of storage. Checkpoint only the idle deadline before sleep.
      if (!this.savedAt || now - this.savedAt >= 10_000) this.save();
      return;
    }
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
    const other = !this.room.game && this.peers[1 - i];
    if (other) {
      other.move = 0;
      other.tap = 0;
      other.kick = false;
    }
    if (!this.room.game) this.room.replay.fill(false);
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
