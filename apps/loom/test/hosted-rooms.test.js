import assert from "node:assert/strict";
import test from "node:test";
import { createHash, randomUUID } from "node:crypto";
import { local } from "../scripts/local.js";
import { relayPacket } from "../src/relay.js";
import { GameRoom } from "../src/rooms.js";
import { validateBuild } from "../src/hosted-build.js";

const text = (message) => JSON.stringify(message);

test("the relay bounds data without reading it and filters chat", () => {
  const data = { type: "data", data: '{"anything":[1,2]}' };
  assert.deepEqual(relayPacket(text(data), 0), data);
  assert.deepEqual(relayPacket(text(data), 3), data);
  assert.deepEqual(relayPacket(text({ type: "chat", text: "hello" }), 1), { type: "chat", text: "hello" });
  assert.equal(relayPacket(text({ type: "chat", text: "me@example.com" }), 1).text, "[message filtered]");
  assert.deepEqual(relayPacket(text({ type: "leave" }), 1), { type: "leave" });
  const large = text({ type: "data", data: "x".repeat(5000) });
  assert.ok(relayPacket(large, 0));
  assert.equal(relayPacket(large, 1), null);
  assert.equal(relayPacket(text({ type: "data", data: "x".repeat(65536) }), 0), null);
  for (const bad of [
    { ...data, from: 0 },
    { type: "data", data: { x: 1 } },
    { type: "state", role: "host" },
    { type: "chat", text: "" },
    { type: "chat", text: "a\nb" },
    { type: "chat", text: "x".repeat(201) },
    { type: "leave", now: true },
    null,
    [],
  ])
    assert.equal(relayPacket(text(bad), 1), null);
  assert.equal(relayPacket("{", 1), null);
});

test("a build's room lasts while its host is connected", () => {
  const room = { game: { relay: true }, idle: 20, expires: 100 };
  const deadline = (peers) => GameRoom.prototype.deadline.call({ room, peers });
  assert.equal(deadline([{}, null]), 100);
  assert.equal(deadline([null, {}]), 20);
  room.game.relay = false;
  assert.equal(deadline([{}, null]), 20);
});

test("a build declares how many can play online", () => {
  const part = (kind) => ({ file: kind + "-" + "a".repeat(64) + ".pack", bytes: 4 });
  const build = { version: 1, boot: "main", player: part("player"), opening: part("opening"), scenes: {} };
  const check = (online) =>
    validateBuild({ ...build, online }, (status, message) => {
      throw Error(message);
    });
  check(undefined);
  check({ players: 2 });
  check({ players: 8 });
  for (const bad of [null, {}, { players: 1 }, { players: 9 }, { players: 2.5 }, { players: 4, open: true }])
    assert.throws(() => check(bad), /Invalid Web build/);
});

test("players in a published build share data and chat", { timeout: 30000 }, async (t) => {
  const { origin, mf, sessions, close } = await local();
  t.after(close);
  const bucket = await mf.getR2Bucket("PROJECTS", "loom");
  const auth = {};
  for (const [name, token] of Object.entries(sessions)) {
    const cookie = "session=" + token;
    const { csrf } = await (await fetch(origin + "/api/session", { headers: { cookie } })).json();
    auth[name] = { cookie, origin, "x-loom-csrf": csrf };
  }
  async function api(path, body, status = 201, method = "POST") {
    const binary = Buffer.isBuffer(body);
    const res = await fetch(origin + "/api/" + path, {
      method,
      headers: { ...auth.creator, "content-type": binary ? "application/octet-stream" : "application/json" },
      body: binary ? body : text(body),
    });
    const result = await res.json();
    assert.equal(res.status, status, path + " " + result.error);
    return result;
  }
  const part = (kind, data) => ({
    file: kind + "-" + createHash("sha256").update(data).digest("hex") + ".pack",
    bytes: data.length,
  });
  const player = part("player", "engine");
  await bucket.put("engines/" + player.file, "engine");
  await bucket.put("engines/" + player.file + ".html", "frame");
  async function publish(game, online) {
    const opening = part("opening", game);
    const build = { version: 1, boot: "main", player, opening, scenes: {}, ...(online ? { online } : {}) };
    const { upload } = await api("builds", build);
    await api("builds/" + upload + "/" + opening.file, Buffer.from(game), 200, "PUT");
    const saved = await api("projects", { title: game, kind: "game", requestId: randomUUID(), upload, build });
    const { id } = await api("projects/" + saved.id + "/publish", { revision: 1, shareBuild: true });
    return { share: id, game: saved.id };
  }
  const solo = await publish("solo");
  await api("rooms?share=" + solo.share, {}, 422);
  const release = await publish("together", { players: 3 });
  const listed = await (await fetch(origin + "/api/games/" + release.game)).json();
  assert.deepEqual(listed.build.online, { players: 3 });

  const query = "?share=" + release.share;
  const { room } = await api("rooms" + query, {});
  async function join(name) {
    const res = await mf.dispatchFetch(origin + "/api/rooms/" + room + "/socket" + query, {
      headers: {
        Cookie: auth[name].cookie,
        Origin: origin,
        Upgrade: "websocket",
        "Sec-WebSocket-Protocol": "loom.v1, csrf." + auth[name]["x-loom-csrf"],
      },
    });
    assert.equal(res.status, 101);
    const socket = res.webSocket;
    const queue = [];
    let wake;
    socket.addEventListener("message", ({ data }) => {
      queue.push(JSON.parse(data));
      wake?.();
    });
    const closed = new Promise((resolve) => socket.addEventListener("close", ({ code }) => resolve(code)));
    socket.accept();
    return {
      closed,
      send: (message) => socket.send(text(message)),
      close: () => socket.close(),
      async next(type) {
        for (;;) {
          while (queue.length) {
            const message = queue.shift();
            if (message.type === type) return message;
          }
          await new Promise((resolve) => (wake = resolve));
        }
      },
    };
  }
  const host = await join("creator");
  const alone = await host.next("state");
  assert.equal(alone.player, 1);
  assert.equal(alone.seats.length, 3);
  const guest = await join("other");
  const { player: seat, seats } = await guest.next("state");
  assert.equal(seat, 2);
  assert.equal(seats[0].connection, alone.seats[0].connection);
  assert.notEqual(seats[0].connection, seats[1].connection);
  assert.equal(seats[2].connection, null);

  host.send({ type: "data", data: "world" });
  assert.deepEqual(await guest.next("data"), { type: "data", data: "world", from: 0 });
  guest.send({ type: "data", data: "move" });
  assert.deepEqual(await host.next("data"), { type: "data", data: "move", from: 1 });
  guest.send({ type: "chat", text: "hello" });
  const line = { type: "chat", text: "hello", from: 1 };
  assert.deepEqual(await host.next("chat"), line);
  assert.deepEqual(await guest.next("chat"), line);

  // The same account keeps its seat, with a new connection.
  guest.close();
  assert.equal((await host.next("state")).seats[1].name, null);
  const again = await join("other");
  const back = await again.next("state");
  assert.equal(back.player, 2);
  assert.notEqual(back.seats[1].connection, seats[1].connection);
  assert.equal((await host.next("state")).seats[1].connection, back.seats[1].connection);

  // Forging a sender ends that player's connection only.
  again.send({ type: "data", data: "move", from: 0 });
  assert.equal(await again.closed, 4002);
  assert.equal((await host.next("state")).seats[1].reserved, true);
  host.send({ type: "leave" });
  assert.equal((await host.next("closed")).code, 4000);
});
