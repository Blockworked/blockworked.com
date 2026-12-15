import assert from "node:assert/strict";
import test from "node:test";
import { local } from "../scripts/local.js";
import { PenaltyRoom } from "../src/rooms.js";

async function setup(t) {
  const { origin, mf, sessions, close } = await local();
  t.after(close);
  const headers = {};
  let room;
  for (const [name, token] of Object.entries(sessions)) {
    const auth = { Cookie: "session=" + token, Origin: origin };
    const { csrf } = await (await mf.dispatchFetch(origin + "/api/session", { headers: auth })).json();
    headers[name] = {
      ...auth,
      Upgrade: "websocket",
      "Sec-WebSocket-Protocol": "loom.v1, csrf." + csrf,
    };
    if (name === "creator") {
      const response = await mf.dispatchFetch(origin + "/api/rooms", {
        method: "POST",
        headers: { ...auth, "X-Loom-CSRF": csrf },
      });
      assert.equal(response.status, 201);
      room = (await response.json()).room;
    }
  }
  return async (name) => {
    const response = await mf.dispatchFetch(origin + "/api/rooms/" + room + "/socket", {
      headers: headers[name],
    });
    assert.equal(response.status, 101);
    assert.equal(response.headers.get("Sec-WebSocket-Protocol"), "loom.v1");
    const socket = response.webSocket;
    const closed = Promise.withResolvers();
    const replaced = Promise.withResolvers();
    let messages = [],
      wake;
    socket.addEventListener("message", ({ data }) => {
      const message = JSON.parse(data);
      if (message.type === "closed") {
        replaced.resolve(message.code);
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
      replaced: replaced.promise,
      send: (data) => socket.send(JSON.stringify(data)),
      async next(until = () => true) {
        for (;;) {
          if (!messages.length)
            await new Promise((resolve) => {
              wake = resolve;
            });
          const event = messages.shift();
          assert.equal(event.type, "state");
          if (until(event)) return event;
        }
      },
    };
  };
}

test(
  "two account seats survive reconnects, reject forged input and end together",
  { timeout: 25000 },
  async (t) => {
    const join = await setup(t);
    const old = await join("creator");
    assert.deepEqual((await old.next()).players, { shooter: "creator", keeper: null });
    const host = await join("creator");
    assert.equal(await old.replaced, 4001);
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
