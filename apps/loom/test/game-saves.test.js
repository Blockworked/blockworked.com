import assert from "node:assert/strict";
import test from "node:test";

function storage(t, entries = {}) {
  const map = new Map(Object.entries(entries));
  const fake = {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
  };
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { value: fake, configurable: true });
  t.after(() => {
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else delete globalThis.localStorage;
  });
  return map;
}

test("A game's saves come back after a reload and stay apart from other games", async (t) => {
  const map = storage(t);
  const { gameSaves } = await import("../public/player.js");
  const first = gameSaves("game:abc");
  assert.equal(first.read(), "{}");
  first.write('{"default":{"globals":{"volume":7}}}');
  assert.equal(gameSaves("game:abc").read(), '{"default":{"globals":{"volume":7}}}');
  assert.equal(gameSaves("game:xyz").read(), "{}");
  assert.deepEqual([...map.keys()], ["loom-saves:game:abc"]);
});

test("A run with no game key or a broken entry starts fresh and keeps saves in memory", async (t) => {
  const map = storage(t, { "loom-saves:game:bad": "not json", "loom-saves:game:list": "[]" });
  const { gameSaves } = await import("../public/player.js");
  assert.equal(gameSaves("game:bad").read(), "{}");
  assert.equal(gameSaves("game:list").read(), "{}");
  const online = gameSaves(null);
  online.write('{"default":{}}');
  assert.equal(online.read(), '{"default":{}}');
  assert.equal(map.size, 2);
});

test("A full storage keeps the run's saves in memory", async (t) => {
  storage(t);
  globalThis.localStorage.setItem = () => {
    throw new DOMException("full", "QuotaExceededError");
  };
  const { gameSaves } = await import("../public/player.js");
  const saves = gameSaves("game:abc");
  saves.write('{"default":{}}');
  assert.equal(saves.read(), '{"default":{}}');
});
