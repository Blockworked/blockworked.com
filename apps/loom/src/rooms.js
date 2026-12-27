import { validTransformTail, validEnvironmentRow } from "../public/scene-frame.js";
import { relayPacket, CHAT_GAP, RELAY_LIFETIME } from "./relay.js";

const IDLE = 180_000;
const LIFETIME = 15 * 60_000;
const RELEASE_CHECK = 60_000;
const allowedKeys = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space"]);

export function publishedGame(db, share) {
  return db
    .prepare("SELECT object_key FROM submissions WHERE id=? AND kind='game' AND state='approved'")
    .bind(share)
    .first();
}

function peer(socket, name, connection) {
  return { socket, name, connection, window: Date.now(), messages: 0, spoke: 0 };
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
  if (game.relay) return relayPacket(data, seat);
  const limit = seat === 0 ? 32 * 1024 : 128;
  if (typeof data !== "string" || data.length > limit) return null;
  try {
    const message = JSON.parse(data);
    if (message?.type === "leave") return Object.keys(message).length === 1 ? message : null;
    return relayInput(message, game, seat);
  } catch {
    // Drop malformed input before it reaches a player.
    return null;
  }
}

// Relays one game between its host and guests. The game's own blocks hold its rules.
// Only the authenticated site Worker can call these internal endpoints.
// Account IDs stay in the room. Neither player receives the other's ID or socket credentials.
export class GameRoom {
  constructor(ctx, env) {
    this.db = env?.DB;
    this.ctx = ctx;
    this.room = ctx.storage.kv.get("room");
    this.peers = Array(this.room?.users.length ?? 2).fill(null);
    if (!this.room) return;
    for (const socket of ctx.getWebSockets()) {
      const saved = socket.deserializeAttachment();
      if (saved && socket.readyState === 1) this.peers[saved.seat] = peer(socket, saved.name, saved.connection);
    }
  }

  deadline() {
    // A build's room lasts while its host is here, even with the game paused.
    if (this.room.game.relay && this.peers[0]) return this.room.expires;
    return Math.min(this.room.idle, this.room.expires);
  }

  setAlarm() {
    const check = this.room.game.share ? Date.now() + RELEASE_CHECK : Infinity;
    return this.ctx.storage.setAlarm(Math.min(this.deadline(), check));
  }

  async alarm() {
    if (!this.room) return;
    if (Date.now() >= this.deadline()) return this.end();
    // Withdrawals also close ongoing matches, without a D1 read per frame.
    if (this.room.game.share) {
      const release = await publishedGame(this.db, this.room.game.share);
      if (!this.room) return;
      if (!release) return this.end();
    }
    await this.setAlarm();
  }

  async end() {
    for (const p of this.peers) {
      if (p?.socket.readyState !== 1) continue;
      // Wake idle clients now, before the hibernating socket's close handshake.
      p.socket.send(JSON.stringify({ type: "closed", code: 4000 }));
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
      if (!id || !game || this.room) return new Response(null, { status: 409 });
      this.peers = Array(game.capacity).fill(null);
      this.room = {
        users: [id, ...this.peers.slice(1)],
        game,
        idle: Date.now() + IDLE,
        expires: Date.now() + (game.relay ? RELAY_LIFETIME : LIFETIME),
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
      (room.game.share ?? "example:" + room.game.example) !== req.headers.get("X-Loom-Game")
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
      const connection = crypto.randomUUID();
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ seat, name: display, connection });
      this.peers[seat] = peer(server, display, connection);
      if (previous?.socket.readyState === 1) {
        // A hibernating socket can defer its close handshake until the next event.
        previous.socket.send(JSON.stringify({ type: "closed", code: 4001 }));
        previous.socket.close(4001, "Connected in another tab");
      }
      room.idle = Date.now() + IDLE;
      this.save();
      this.send();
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
      p.socket.send(
        JSON.stringify({
          type: "state",
          role: i === 0 ? "host" : "guest",
          ...(this.peers.length === 2 && !this.room.game.relay
            ? { players: { host: this.peers[0]?.name ?? null, guest: this.peers[1]?.name ?? null } }
            : {
                player: i + 1,
                seats: this.peers.map((peer, seat) => ({
                  name: peer?.name ?? null,
                  reserved: !!this.room.users[seat],
                  // Tells a game when a player in the same seat starts over.
                  ...(this.room.game.relay ? { connection: peer?.connection ?? null } : {}),
                })),
              }),
        }),
      );
    }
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
    if (!message) {
      socket.close(4002, "Invalid or excessive input");
      return this.disconnect(socket);
    }
    if (message.type === "leave") {
      if (!i || (this.peers.length === 2 && !room.game.relay)) return this.end();
      // Explicit departure opens this seat. Network loss keeps it reserved.
      room.users[i] = null;
      socket.send(JSON.stringify({ type: "closed", code: 4000 }));
      socket.close(4000, "Left room");
      return this.disconnect(socket);
    }
    if (message.type === "chat") {
      if (now - p.spoke < CHAT_GAP) return;
      p.spoke = now;
      // Everyone reads the same order and the same filtered text.
      const line = JSON.stringify({ ...message, from: i });
      for (const other of this.peers) if (other?.socket.readyState === 1) other.socket.send(line);
      return;
    }
    if (room.game.relay) message.from = i;
    if (i === 0) {
      const guests = this.peers.slice(1).filter((p) => p?.socket.readyState === 1);
      if (!guests.length) return;
      const frame = JSON.stringify(message);
      for (const guest of guests) guest.socket.send(frame);
    } else {
      const host = this.peers[0]?.socket;
      if (host?.readyState !== 1) return;
      // The server assigns player numbers. Never trust a number sent by a guest.
      if (this.peers.length > 2 && !room.game.relay) message.player = i + 1;
      host.send(JSON.stringify(message));
    }
    room.idle = now + IDLE;
    // Keep frames out of storage. Checkpoint only the idle deadline before sleep.
    if (!this.savedAt || now - this.savedAt >= 10_000) this.save();
  }

  disconnect(socket) {
    const i = this.peers.findIndex((p) => p?.socket === socket);
    if (i < 0) return;
    this.peers[i] = null;
    if (i === 0 && this.room.game.relay) this.room.idle = Date.now() + IDLE;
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
