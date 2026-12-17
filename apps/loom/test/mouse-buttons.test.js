import assert from "node:assert/strict";
import test from "node:test";

test("Mouse buttons read by name, and a click between frames still counts once", async (t) => {
  const controller = new AbortController();
  globalThis.window = new EventTarget();
  t.after(() => {
    controller.abort();
    delete globalThis.window;
  });
  const { mouseButtons } = await import("../public/player.js");
  const root = new EventTarget();
  const mouse = mouseButtons(root, controller.signal);
  const send = (target, type, fields) =>
    target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { pointerType: "mouse", ...fields }));
  assert.equal(mouse.sample(), "[]");
  send(root, "pointerdown", { button: 0 });
  send(root, "pointerdown", { button: 2 });
  send(window, "pointerup", { button: 0 });
  assert.deepEqual(JSON.parse(mouse.sample()), ["right", "left"]);
  assert.deepEqual(JSON.parse(mouse.sample()), ["right"]);
  send(root, "pointerdown", { button: 1, pointerType: "touch" });
  window.dispatchEvent(new Event("blur"));
  assert.equal(mouse.sample(), "[]");
  const menu = new Event("contextmenu", { cancelable: true });
  root.dispatchEvent(menu);
  assert.equal(menu.defaultPrevented, true);
});
