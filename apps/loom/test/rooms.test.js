import assert from "node:assert/strict";
import test from "node:test";
import { local } from "../scripts/local.js";
import { PenaltyRoom } from "../src/rooms.js";

async function setup(t) {
  const { origin, mf, sessions, close } = await local();
  t.after(close);
  const headers = {};
  const tokens = {};
  for (const [name, token] of Object.entries(sessions)) {
    const auth = { Cookie: "session=" + token, Origin: origin };
    const { csrf } = await (await mf.dispatchFetch(origin + "/api/session", { headers: auth })).json();
    tokens[name] = csrf;
    headers[name] = {
      ...auth,
      Upgrade: "websocket",
      "Sec-WebSocket-Protocol": "loom.v1, csrf." + csrf,
    };
  }
  async function post(path, data = {}, expected = 201, name = "creator") {
    const response = await mf.dispatchFetch(origin + "/api/" + path, {
      method: "POST",
      headers: {
        Origin: origin,
        Cookie: headers[name].Cookie,
        "Content-Type": "application/json",
        "X-Loom-CSRF": tokens[name],
      },
      body: JSON.stringify(data),
    });
    const result = await response.json();
    assert.equal(response.status, expected, path + " " + result.error);
    return result;
  }
  async function create(query = "") {
    const { room } = await post("rooms" + query);
    return async (name, suffix = query, expected = 101) => {
      const response = await mf.dispatchFetch(origin + "/api/rooms/" + room + "/socket" + suffix, {
        headers: headers[name],
      });
      assert.equal(response.status, expected);
      if (expected !== 101) return response.text();
      assert.equal(response.headers.get("Sec-WebSocket-Protocol"), "loom.v1");
      const socket = response.webSocket;
      const closed = Promise.withResolvers();
      const closeNotice = Promise.withResolvers();
      let messages = [],
        wake;
      socket.addEventListener("message", ({ data }) => {
        const message = JSON.parse(data);
        if (message.type === "closed") {
          closeNotice.resolve(message.code);
          return socket.close(message.code);
        }
        messages.push(message);
        wake?.();
      });
      socket.addEventListener("close", ({ code }) => {
        closed.resolve(code);
      });
      socket.accept();
      return {
        close: () => socket.close(),
        closed: closed.promise,
        closeNotice: closeNotice.promise,
        send: (data) => socket.send(JSON.stringify(data)),
        async next(until = () => true) {
          for (;;) {
            if (!messages.length)
              await new Promise((resolve) => {
                wake = resolve;
              });
            const event = messages.shift();
            if (!query) assert.equal(event.type, "state");
            if (until(event)) return event;
          }
        },
      };
    };
  }
  return { create, post, mf, origin };
}

test(
  "two account seats survive reconnects, reject forged input and end together",
  { timeout: 25000 },
  async (t) => {
    const { create } = await setup(t);
    const join = await create();
    const old = await join("creator");
    assert.deepEqual((await old.next()).players, { shooter: "creator", keeper: null });
    const host = await join("creator");
    assert.equal(await old.closeNotice, 4001);
    assert.equal((await host.next()).role, "shooter");
    let guest = await join("other");
    assert.equal((await guest.next()).role, "keeper");
    assert.deepEqual((await host.next()).players, { shooter: "creator", keeper: "other" });
    assert.equal(await (await join("reviewer")).closed, 4003);

    // A press and release within one server frame still moves the cursor.
    host.send({ type: "input", direction: 1 });
    host.send({ type: "input", direction: 0 });
    const shot = await host.next();
    const view = await guest.next();
    assert.equal(shot.match.aimX, -115);
    assert.equal(view.match.aimX, null);
    assert.deepEqual(view.match, { ...shot.match, aimX: null });

    for (const invalid of [
      { type: "input", direction: 1, kick: true },
      { type: "input", direction: -2 },
      { type: "input", direction: 0, goals: 100 },
      { type: "input", direction: 0, extra: "x".repeat(1024) },
    ]) {
      guest.send(invalid);
      assert.equal(await guest.closed, 4002);
      await host.next((s) => !s.players.keeper);
      guest = await join("other");
      assert.equal((await guest.next()).match.goals, 0);
      await host.next((s) => s.players.keeper);
    }

    for (let i = 0; i < 31; i++) guest.send({ type: "input", direction: 0 });
    assert.equal(await guest.closed, 4002);
    await host.next((s) => !s.players.keeper);
    guest = await join("other");
    await guest.next();
    await host.next((s) => s.players.keeper);
    host.send({ type: "input", direction: 0, kick: true });
    await guest.next((s) => s.match.phase === "flight");
    guest.close();
    const paused = await host.next((s) => !s.players.keeper);
    assert.equal(await (await join("reviewer")).closed, 4003);
    guest = await join("other");
    assert.equal((await guest.next()).match.tick, paused.match.tick);
    for (let i = 1; i <= 5; i++) {
      if (i > 1) host.send({ type: "input", direction: 0, kick: true });
      const scored = (s) => s.match.shots.length === i && s.match.phase === (i === 5 ? "finished" : "ready");
      const result = await host.next(scored);
      assert.equal(result.match.goals, i);
      assert.deepEqual((await guest.next(scored)).match, { ...result.match, aimX: null });
    }
    host.send({ type: "replay" });
    assert.deepEqual((await guest.next()).replay, { shooter: true, keeper: false });
    guest.send({ type: "replay" });
    const rematch = await guest.next();
    assert.equal(rematch.role, "shooter");
    assert.equal(rematch.match.tick, 0);
    assert.equal(rematch.match.goals, 0);
    assert.equal((await host.next((s) => s.role === "keeper")).match.aimX, null);

    host.send({ type: "leave" });
    assert.equal(await host.closed, 4000);
    assert.equal(await guest.closed, 4000);
    assert.equal(await (await join("other")).closed, 4004);
  },
);

// Drive the real alarm and hibernation callbacks without a 15-minute wall-clock wait.
test("inactive rooms sleep, restore their seats and expire even if both players stay connected", async (t) => {
  let now = 1_000_000;
  t.mock.method(Date, "now", () => now);
  for (const active of [false, true]) {
    const kv = new Map();
    const closes = [];
    const states = [];
    let alarm;
    const sockets = [0, 1].map((seat) => ({
      readyState: 1,
      deserializeAttachment: () => ({ seat, name: seat ? "Guest" : "Host" }),
      close: (code) => closes.push(code),
      send: (data) => states.push(JSON.parse(data)),
    }));
    const ctx = {
      storage: {
        kv: {
          get: (key) => structuredClone(kv.get(key)),
          put: (key, value) => kv.set(key, structuredClone(value)),
        },
        setAlarm: async (time) => {
          alarm = time;
        },
        deleteAlarm: async () => {
          alarm = undefined;
        },
        deleteAll: async () => kv.clear(),
      },
      getWebSockets: () => sockets,
    };
    const created = new PenaltyRoom(ctx);
    const start = now;
    await created.fetch(
      new Request("https://room/create", { method: "POST", body: JSON.stringify({ id: "a" }) }),
    );
    assert.equal(alarm, start + 180000);
    kv.get("room").users[1] = "b";
    const restored = new PenaltyRoom(ctx);
    assert.equal(restored.timer, undefined);
    restored.send();
    assert.deepEqual(states[0].players, { shooter: "Host", keeper: "Guest" });
    assert.equal(states[1].role, "keeper");
    if (active) {
      // Keep moving right and left two minutes apart until the final minute.
      for (let i = 1; i <= 7; i++) {
        now = start + i * 120000;
        restored.webSocketMessage(sockets[0], JSON.stringify({ type: "input", direction: i % 2 ? 1 : -1 }));
        restored.webSocketMessage(sockets[0], JSON.stringify({ type: "input", direction: 0 }));
        clearTimeout(restored.timer);
        restored.tick();
        assert.equal(restored.timer, null);
        await restored.alarm();
        assert.equal(alarm, Math.min(now + 180000, start + 900000));
      }
    }
    now = alarm;
    await restored.alarm();
    assert.equal(alarm, undefined);
    assert.equal(kv.size, 0);
    assert.deepEqual(closes, [4000, 4000]);
    assert.equal(restored.room, null);
  }
});

test(
  "creator rooms bind both seats to an opted-in release and relay only approved controls and frames",
  { timeout: 25000 },
  async (t) => {
    const { create, post, mf, origin } = await setup(t);
    const project = await (await mf.dispatchFetch(origin + "/api/starter")).json();
    const consent = { revision: 1, shareSource: true };
    const save = (kind) => post("projects", { title: "Race", project, kind });
    const publish = async () => {
      const { id } = await save("game");
      return post("projects/" + id + "/publish", consent);
    };
    const solo = await publish();
    await post("rooms?share=" + solo.id, {}, 422);
    project.multiplayer = { enabled: true, max_guests: 8, port: 7777, announce: false };
    const draft = await save("game");
    await post("rooms?share=" + draft.id, {}, 404);
    const app = await save("app");
    const submission = await post("projects/" + app.id + "/submit", consent);
    await post("review/" + submission.id, { state: "approved" }, 200, "reviewer");
    await post("rooms?share=" + submission.id, {}, 404);
    const game = await publish();
    const query = "?share=" + game.id;
    await post("rooms" + query + "&share=" + game.id, {}, 404);
    const page = await mf.dispatchFetch(origin + "/" + query);
    await page.text();
    assert.ok(
      page.headers.get("Content-Security-Policy").includes(origin.replace("http:", "ws:") + "/api/rooms/"),
    );

    const join = await create(query);
    let host = await join("creator");
    assert.deepEqual(await host.next(), {
      type: "state",
      role: "host",
      players: { host: "creator", guest: null },
    });
    assert.equal(await (await join("other", "")).closed, 4004);
    assert.equal(await (await join("other", "?share=" + (await publish()).id)).closed, 4004);
    let guest = await join("other");
    assert.deepEqual(await guest.next(), {
      type: "state",
      role: "guest",
      players: { host: "creator", guest: "other" },
    });
    assert.equal((await host.next()).players.guest, "other");
    assert.equal(await (await join("reviewer")).closed, 4003);

    const row = [5, 8, 0, 10, 1, 1, 1, true, "#123aBC", "Ready"];
    const frame = { type: "frame", actors: project.actors.map(() => row) };
    const input = { type: "input", keys: ["ArrowUp", "Space"] };
    host.send(frame);
    assert.deepEqual(await guest.next(), frame);
    guest.send(input);
    assert.deepEqual(await host.next(), input);

    for (const invalid of [
      frame,
      { ...input, keys: ["KeyA"] },
      { ...input, keys: ["Space", "Space"] },
      { ...input, extra: "no" },
    ]) {
      guest.send(invalid);
      assert.equal(await guest.closed, 4002);
      assert.equal((await host.next()).players.guest, null);
      guest = await join("other");
      assert.equal((await guest.next()).role, "guest");
      assert.equal((await host.next()).players.guest, "other");
    }
    for (const invalid of [
      input,
      { ...frame, actors: [] },
      { ...frame, extra: "no" },
      ...[
        [0, 1e7],
        [7, 1],
        [8, "red"],
        [9, "x".repeat(81)],
      ].map(([field, value]) => ({ ...frame, actors: project.actors.map(() => row.with(field, value)) })),
    ]) {
      host.send(invalid);
      assert.equal(await host.closed, 4002);
      assert.equal((await guest.next()).players.host, null);
      host = await join("creator");
      assert.equal((await host.next()).role, "host");
      assert.equal((await guest.next()).players.host, "creator");
    }
    await post("submissions/" + game.id + "/withdraw", {}, 200);
    await post("rooms" + query, {}, 404);
    await join("other", query, 404);
    guest.send({ type: "leave" });
    assert.equal(await host.closeNotice, 4000);
    assert.equal(await guest.closeNotice, 4000);
  },
);

test(
  "eight seats route inputs to the host, reserve reconnects and reopen a departing guest’s spot",
  { timeout: 25000 },
  async (t) => {
    const { create, post, mf, origin } = await setup(t);
    const project = await (await mf.dispatchFetch(origin + "/api/starter")).json();
    project.multiplayer = { enabled: true, max_guests: 7, port: 7777, announce: false };
    const draft = await post("projects", { title: "Eight", project, kind: "game" });
    const game = await post("projects/" + draft.id + "/publish", { revision: 1, shareSource: true });
    const join = await create("?share=" + game.id);
    const names = ["creator", "other", "reviewer", "four", "five", "six", "seven", "eight"];
    const clients = [];
    for (const [i, name] of names.entries()) {
      const peer = await join(name);
      const state = await peer.next();
      assert.equal(state.player, i + 1);
      assert.equal(state.seats.length, 8);
      assert.deepEqual(state.seats[i], { name, reserved: true });
      clients.push(peer);
    }
    const host = clients[0];
    await host.next((m) => m.seats.every((s) => s.name));
    assert.equal(await (await join("nine")).closed, 4003);
    const input = { type: "input", keys: ["ArrowUp"] };
    for (const [i, peer] of clients.entries()) {
      if (!i) continue;
      peer.send(input);
      assert.deepEqual(await host.next(), { ...input, player: i + 1 });
    }
    const frame = {
      type: "frame",
      actors: project.actors.map(() => [22, 3, 0, 0, 1, 1, 1, true, "#334455", ""]),
    };
    host.send(frame);
    for (const peer of clients.slice(1)) assert.deepEqual(await peer.next((m) => m.type !== "state"), frame);
    clients[2].send({ ...input, player: 2 });
    assert.equal(await clients[2].closed, 4002);
    assert.deepEqual((await host.next()).seats[2], { name: null, reserved: true });
    assert.equal(await (await join("nine")).closed, 4003);
    clients[7].send(input);
    assert.deepEqual(await host.next(), { ...input, player: 8 });
    clients[2] = await join("reviewer");
    assert.equal((await clients[2].next()).player, 3);
    await host.next();
    clients[2].send({ type: "leave" });
    assert.deepEqual((await host.next()).seats[2], { name: null, reserved: false });
    clients[2] = await join("nine");
    assert.equal((await clients[2].next()).player, 3);
    host.send({ type: "leave" });
    for (const peer of clients) assert.equal(await peer.closeNotice, 4000);
  },
);

test(
  "Mixed rooms validate transforms and environment against each published scene",
  { timeout: 30000 },
  async (t) => {
    const { create, post, mf, origin } = await setup(t);
    const load = async (query) => (await mf.dispatchFetch(origin + "/api/starter" + query)).json();
    const project = await load("");
    const scene = (await load("?mode=3d")).scenes[0];
    scene.name = "Field";
    scene.path = "assets/scenes/Field.blockscene";
    project.scenes.push(scene);
    project.default_scene = scene.id;
    project.multiplayer = { enabled: true, max_guests: 1, port: 7777, announce: false };
    const draft = await post("projects", { title: "Mixed scenes", project, kind: "game" });
    const release = await post("projects/" + draft.id + "/publish", { revision: 1, shareSource: true });
    const join = await create("?share=" + release.id);
    let host = await join("creator");
    await host.next();
    const guest = await join("other");
    await guest.next();
    await host.next();
    const row = [1, 2, 0, 10, 1, 1, 1, true, "#223344", "Start"];
    const flat = { type: "frame", scene: 0, actors: project.actors.map(() => row) };
    const volume = {
      type: "frame",
      scene: 1,
      actors: scene.actors.map(() => [...row, 0, 45, 1]),
      environment: [8, true, 50],
    };
    for (const frame of [volume, flat, volume]) {
      host.send(frame);
      assert.deepEqual(await guest.next(), frame);
    }
    for (const invalid of [
      { ...flat, scene: 1 },
      { ...flat, actors: volume.actors },
      { ...flat, environment: volume.environment },
      { ...flat, scene: 2 },
      { ...volume, threeD: true },
    ]) {
      host.send(invalid);
      assert.equal(await host.closed, 4002);
      assert.equal((await guest.next()).players.host, null);
      host = await join("creator");
      await host.next();
      await guest.next();
    }
    host.send({ type: "leave" });
    assert.equal(await guest.closeNotice, 4000);
  },
);
