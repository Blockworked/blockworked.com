import assert from "node:assert/strict";
import test from "node:test";
import { EditRoom } from "../src/edit-rooms.js";

const loro = (...rest) => new Uint8Array([0x6c, 0x6f, 0x72, 0x6f, ...rest]);
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

// One relay room and Studio pages talking to it through linked fake sockets.
function world(t) {
  const kv = new Map();
  const notices = [];
  const ctx = {
    storage: {
      kv: {
        get: (key) => structuredClone(kv.get(key)),
        put: (key, value) => kv.set(key, structuredClone(value)),
        delete: (key) => kv.delete(key),
      },
      setAlarm: async () => {},
      deleteAlarm: async () => {},
      deleteAll: async () => kv.clear(),
    },
    acceptWebSocket() {},
    getWebSockets: () => [],
  };
  const room = new EditRoom(ctx);
  let user, opening;
  const names = ["document", "location", "navigator", "Response", "WebSocketPair", "WebSocket", "fetch"];
  const saved = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
  const set = (name, value) =>
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  set("document", {
    querySelector: () => ({ set textContent(text) { notices.push(text); } }),
  });
  set("location", { origin: "https://loom.test", href: "https://loom.test/studio" });
  set("navigator", { clipboard: { writeText: async () => {} } });
  set("Response", class {
    constructor(body, init) {
      Object.assign(this, init);
    }
  });
  set("WebSocketPair", class {
    constructor() {
      const pair = [0, 1].map(() => ({
        readyState: 1,
        accept() {},
        serializeAttachment(saved) {
          this.saved = saved;
        },
        close(code) {
          this.readyState = 3;
          this.peer.readyState = 3;
          if (this === pair[1]) page.onclose({ code });
        },
      }));
      [pair[0].peer, pair[1].peer] = [pair[1], pair[0]];
      // The page's socket sees what the room sends, and the reverse.
      const page = opening;
      page.socket = pair[0];
      const data = (value) => (typeof value === "string" ? value : value.slice().buffer);
      pair[1].send = (value) => page.onmessage({ data: data(value) });
      pair[0].send = (value) => room.webSocketMessage(pair[1], data(value));
      this[0] = pair[0];
      this[1] = pair[1];
    }
  });
  set("WebSocket", class {
    static OPEN = 1;
    constructor(url) {
      const id = String(url).split("/")[5];
      const headers = { Upgrade: "websocket", "X-Loom-User": user, "X-Loom-Name": user };
      // Attach handlers before the room's welcome arrives.
      queueMicrotask(async () => {
        opening = this;
        this.readyState = 1;
        await room.fetch(new Request("https://room/socket?" + id, { headers }));
      });
    }
    send(data) {
      this.socket.send(data);
    }
    close() {
      this.readyState = 3;
    }
  });
  set("fetch", async (path, { body }) => {
    const res = await room.fetch(
      new Request("https://room/create", { method: "POST", headers: { "X-Loom-User": user }, body }),
    );
    return { ok: res.status === 201, json: async () => ({ room: "11111111-1111-4111-8111-111111111111" }) };
  });
  t.after(() => {
    for (const [i, name] of names.entries())
      if (saved[i]) Object.defineProperty(globalThis, name, saved[i]);
      else delete globalThis[name];
  });

  async function page(name, room) {
    const { mountSharing } = await import("../public/sharing.js");
    const calls = [];
    const tools = {};
    const editor = {
      share: async () => loro(1),
      snapshot: () => loro(9, 9),
      join: async (snapshot) => {
        await settle();
        calls.push(["join", [...snapshot]]);
      },
      receive: (bytes) => calls.push(["receive", [...bytes]]),
      stop: () => calls.push(["stop"]),
    };
    user = name;
    const sharing = mountSharing({
      tool: (label, glyph, action) => (tools[label] = { action, hidden: false, setAttribute() {} }),
      editor: () => editor,
      csrf: "token",
      hasMedia: () => false,
      room,
      status: () => {},
    });
    // Joining waits for the editor, like the co-editing module's download.
    await settle();
    await settle();
    return { calls, tools, sharing };
  }
  return { page, notices, kv };
}

test("a guest joins from the host's snapshot and both sides exchange edits", async (t) => {
  const w = world(t);
  const host = await w.page("host");
  await host.tools.Share.action();
  await settle();
  assert.match(w.notices.at(-1), /Share link copied/);

  host.sharing.edits(loro(2));
  const guest = await w.page("guest", "11111111-1111-4111-8111-111111111111");
  // The snapshot comes first; the host's earlier edit follows it.
  assert.deepEqual(guest.calls, [
    ["join", [...loro(1)]],
    ["receive", [...loro(2)]],
  ]);
  guest.sharing.edits(loro(3));
  host.sharing.edits(loro(4));
  await settle();
  assert.deepEqual(host.calls, [["receive", [...loro(3)]]]);
  assert.deepEqual(guest.calls.at(-1), ["receive", [...loro(4)]]);
});

test("the host answers a compaction request with a snapshot of what it merged", async (t) => {
  const w = world(t);
  const host = await w.page("host");
  await host.tools.Share.action();
  const guest = await w.page("guest", "11111111-1111-4111-8111-111111111111");
  const big = new Uint8Array(1024 * 1024 - 1).fill(5);
  big.set(loro());
  for (let i = 0; i < 9; i++) guest.sharing.edits(big);
  await settle();
  // The room dropped what the host's snapshot covers.
  assert.equal([...w.kv.keys()].filter((key) => key.startsWith("log:")).length, 0);
  assert.deepEqual([...w.kv.get("snap:0")], [...loro(9, 9)]);
  assert.equal(w.kv.get("room").base, 9);
});
