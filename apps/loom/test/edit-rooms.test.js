import assert from "node:assert/strict";
import test from "node:test";
import { EditRoom, UPDATE, PART, LAST } from "../src/edit-rooms.js";

const loro = (size, fill = 1) => {
  const bytes = new Uint8Array(size).fill(fill);
  bytes.set([0x6c, 0x6f, 0x72, 0x6f]);
  return bytes;
};
const send = (kind, bytes) => new Uint8Array([kind, ...bytes]).buffer;

function socket() {
  return {
    readyState: 1,
    sent: [],
    closed: null,
    accept() {},
    send(data) {
      this.sent.push(data);
    },
    close(code) {
      this.closed = code;
      this.readyState = 3;
    },
    serializeAttachment(saved) {
      this.saved = saved;
    },
    deserializeAttachment() {
      return this.saved;
    },
    // Reassemble what the room sent, the way a client would.
    read() {
      const out = { text: [], updates: [], snapshots: [] };
      let parts = [];
      for (const data of this.sent.splice(0)) {
        if (typeof data === "string") {
          out.text.push(JSON.parse(data));
          continue;
        }
        const seq = new DataView(data.buffer, data.byteOffset).getUint32(1);
        const body = data.subarray(5);
        if (data[0] === UPDATE) out.updates.push([seq, body]);
        else parts.push(body);
        if (data[0] === LAST) {
          out.snapshots.push([seq, Buffer.concat(parts)]);
          parts = [];
        }
      }
      return out;
    },
  };
}

function setup(t) {
  let now = 1_000_000;
  t.mock.method(Date, "now", () => now);
  const kv = new Map();
  const sockets = [];
  const store = { alarm: undefined, kv };
  const ctx = {
    storage: {
      kv: {
        get: (key) => structuredClone(kv.get(key)),
        put: (key, value) => kv.set(key, structuredClone(value)),
        delete: (key) => kv.delete(key),
      },
      setAlarm: async (time) => {
        store.alarm = time;
      },
      deleteAlarm: async () => {
        store.alarm = undefined;
      },
      deleteAll: async () => kv.clear(),
    },
    acceptWebSocket: (s) => sockets.push(s),
    getWebSockets: () => sockets.filter((s) => s.readyState === 1),
  };
  // Node's Response rejects 101, and Node has no WebSocketPair.
  const { Response } = globalThis;
  globalThis.Response = class {
    constructor(body, init) {
      Object.assign(this, init);
    }
  };
  let server;
  globalThis.WebSocketPair = class {
    constructor() {
      this[0] = socket();
      this[1] = server = socket();
    }
  };
  t.after(() => {
    globalThis.Response = Response;
    delete globalThis.WebSocketPair;
  });
  let room = new EditRoom(ctx);
  const create = (snapshot, user = "host") =>
    room.fetch(
      new Request("https://room/create", { method: "POST", headers: { "X-Loom-User": user }, body: snapshot }),
    );
  const join = async (user, name = user) => {
    await room.fetch(
      new Request("https://room/socket", {
        headers: { Upgrade: "websocket", "X-Loom-User": user, "X-Loom-Name": encodeURIComponent(name) },
      }),
    );
    return server;
  };
  return {
    ctx,
    store,
    create,
    join,
    get room() {
      return room;
    },
    restore: () => (room = new EditRoom(ctx)),
    later: (ms) => (now += ms),
  };
}

test("joiners get the snapshot and every update, and peers relay to each other", async (t) => {
  const r = setup(t);
  const snapshot = loro(1_500_000, 7);
  assert.equal((await r.create(snapshot)).status, 201);
  assert.equal((await r.create(snapshot)).status, 409);
  const host = await r.join("host", "Ethan");
  const welcome = host.read();
  assert.deepEqual(welcome.text[0], { type: "welcome", role: "host", seq: 0 });
  assert.deepEqual(welcome.snapshots, [[0, Buffer.from(snapshot)]]);

  const guest = await r.join("guest", "Sam");
  assert.deepEqual(guest.read().text, [
    { type: "welcome", role: "guest", seq: 0 },
    {
      type: "people",
      people: [
        { name: "Ethan", host: true },
        { name: "Sam", host: false },
      ],
    },
  ]);
  host.read();
  r.room.webSocketMessage(host, send(UPDATE, loro(10, 2)));
  r.room.webSocketMessage(guest, send(UPDATE, loro(12, 3)));
  assert.deepEqual(guest.read().updates, [[1, loro(10, 2)]]);
  assert.deepEqual(host.read().updates, [[2, loro(12, 3)]]);

  // A late joiner, after the room hibernated, still sees everything.
  r.restore();
  const late = await r.join("late");
  const caught = late.read();
  assert.deepEqual(caught.snapshots, [[0, Buffer.from(snapshot)]]);
  assert.deepEqual(caught.updates, [
    [1, loro(10, 2)],
    [2, loro(12, 3)],
  ]);
  assert.equal(caught.text.at(-1).people.length, 3);
});

test("the host's snapshot replaces only the history it covers", async (t) => {
  const r = setup(t);
  await r.create(loro(100));
  const host = await r.join("host");
  const guest = await r.join("guest");
  // Past 8 MiB of history the room asks the host for a snapshot, once.
  for (let i = 0; i < 9; i++) {
    r.later(1000);
    r.room.webSocketMessage(guest, send(UPDATE, loro(1024 * 1024 - 1, i)));
  }
  const asked = host.read().text.filter((m) => m.type === "compact");
  assert.deepEqual(asked, [{ type: "compact", seq: 9 }]);
  r.later(1000);
  r.room.webSocketMessage(host, send(UPDATE, loro(20, 50)));
  // The host has seen guest updates up to 8 when it snapshots; 9 is still in flight.
  r.room.webSocketMessage(host, JSON.stringify({ type: "snapshot", upto: 8 }));
  r.room.webSocketMessage(guest, send(UPDATE, loro(30, 60)));
  const fresh = loro(700_000, 9);
  r.room.webSocketMessage(host, send(PART, fresh.subarray(0, 400_000)));
  r.room.webSocketMessage(host, send(LAST, fresh.subarray(400_000)));
  assert.deepEqual(host.read().text.at(-1), { type: "saved", base: 8 });
  const late = await r.join("late");
  const caught = late.read();
  assert.deepEqual(caught.snapshots, [[8, Buffer.from(fresh)]]);
  assert.deepEqual(
    caught.updates.map(([seq]) => seq),
    [9, 11],
  );
  assert.deepEqual([...r.store.kv.keys()].filter((k) => k.startsWith("log:")).sort(), ["log:11", "log:9"]);
});

test("rooms refuse bad frames, extra guests and late joins, and end cleanly", async (t) => {
  const r = setup(t);
  await r.create(loro(100));
  const host = await r.join("host");
  const guest = await r.join("guest");
  // Only the host may replace the snapshot, and only Loro bytes pass.
  r.room.webSocketMessage(guest, JSON.stringify({ type: "snapshot", upto: 0 }));
  assert.equal(guest.closed, 4002);
  const other = await r.join("other");
  r.room.webSocketMessage(other, send(UPDATE, new Uint8Array([1, 2, 3, 4])));
  assert.equal(other.closed, 4002);
  const flood = await r.join("flood");
  for (let i = 0; i < 61; i++) r.room.webSocketMessage(flood, send(UPDATE, loro(5)));
  assert.equal(flood.closed, 4002);

  // A second tab replaces the first. Guests who were in keep their place.
  const tab = await r.join("host");
  assert.equal(host.closed, 4001);
  for (const name of ["a", "b", "c", "d", "e"]) await r.join(name);
  assert.equal((await r.join("ninth")).closed, 4003);
  assert.equal((await r.join("guest")).closed, null);

  // Leaving frees a guest's place.
  const leaving = await r.join("a");
  r.room.webSocketMessage(leaving, JSON.stringify({ type: "leave" }));
  assert.equal(leaving.closed, 4000);
  assert.equal((await r.join("ninth")).closed, null);

  await r.room.webSocketMessage(tab, JSON.stringify({ type: "end" }));
  assert.equal(tab.closed, 4000);
  assert.equal(r.store.kv.size, 0);
  assert.equal(r.store.alarm, undefined);
  assert.equal((await r.join("guest")).closed, 4004);
});

test("idle rooms expire through the alarm", async (t) => {
  const r = setup(t);
  await r.create(loro(100));
  const guest = await r.join("guest");
  assert.equal(r.store.alarm, 1_000_000 + 30 * 60_000);
  r.later(30 * 60_000);
  r.restore();
  await r.room.alarm();
  assert.equal(guest.closed, 4000);
  assert.equal(r.store.kv.size, 0);
});

test("the site creates rooms only for signed-in pages and joins them over the edit protocol", async (t) => {
  const { local } = await import("../scripts/local.js");
  const { origin, mf, sessions, close } = await local();
  t.after(close);
  const auth = {};
  for (const name of ["creator", "other"]) {
    const Cookie = "session=" + sessions[name];
    const { csrf } = await (
      await mf.dispatchFetch(origin + "/api/session", { headers: { Cookie, Origin: origin } })
    ).json();
    auth[name] = { Cookie, csrf };
  }
  const create = (body, name = "creator", type = "application/octet-stream") =>
    mf.dispatchFetch(origin + "/api/edits", {
      method: "POST",
      headers: { Origin: origin, Cookie: auth[name].Cookie, "X-Loom-CSRF": auth[name].csrf, "Content-Type": type },
      body,
    });
  assert.equal((await create(new Uint8Array([1, 2, 3, 4]))).status, 415);
  assert.equal((await create(loro(10), "creator", "application/json")).status, 415);
  const missing = await mf.dispatchFetch(origin + "/api/edits", {
    method: "POST",
    headers: { Origin: origin, Cookie: auth.creator.Cookie, "Content-Type": "application/octet-stream" },
    body: loro(10),
  });
  assert.equal(missing.status, 403);
  const created = await create(loro(10, 4));
  assert.equal(created.status, 201);
  const { room } = await created.json();

  const open = async (name, protocol = "loom.edit.v1") => {
    const response = await mf.dispatchFetch(origin + "/api/edits/" + room + "/socket", {
      headers: {
        Cookie: auth[name].Cookie,
        Origin: origin,
        Upgrade: "websocket",
        "Sec-WebSocket-Protocol": protocol + ", csrf." + auth[name].csrf,
      },
    });
    if (response.status !== 101) return response.status;
    assert.equal(response.headers.get("Sec-WebSocket-Protocol"), "loom.edit.v1");
    const socket = response.webSocket;
    const received = [];
    let wake;
    socket.addEventListener("message", ({ data }) => {
      received.push(typeof data === "string" ? JSON.parse(data) : new Uint8Array(data));
      wake?.();
    });
    socket.accept();
    return {
      socket,
      async next(until) {
        for (;;) {
          const index = received.findIndex(until);
          if (index >= 0) return received.splice(index, 1)[0];
          await new Promise((resolve) => (wake = resolve));
        }
      },
    };
  };
  assert.equal(await open("other", "loom.v1"), 403);
  const host = await open("creator");
  const guest = await open("other");
  assert.equal((await guest.next((m) => m.type === "welcome")).role, "guest");
  const snapshot = await guest.next((m) => m instanceof Uint8Array && m[0] === 2);
  assert.deepEqual([...snapshot.subarray(5)], [...loro(10, 4)]);
  guest.socket.send(new Uint8Array([0, ...loro(10, 8)]));
  const update = await host.next((m) => m instanceof Uint8Array && m[0] === 0);
  assert.deepEqual([...update.subarray(5)], [...loro(10, 8)]);
  host.socket.send(JSON.stringify({ type: "end" }));
  assert.equal((await guest.next((m) => m.type === "closed")).code, 4000);
});
