import assert from "node:assert/strict";
import test from "node:test";
import { hostedInput } from "../public/hosted-input.js";

test("only a fullscreen lock lost with window focus is restored", (t) => {
  const stage = Object.assign(new EventTarget(), { classList: { add() {}, remove() {}, contains: () => false } });
  let active = true,
    locks = 0;
  globalThis.window = new EventTarget();
  globalThis.document = Object.assign(new EventTarget(), {
    fullscreenElement: stage,
    hasFocus: () => active,
    exitPointerLock() {
      this.pointerLockElement = null;
      this.dispatchEvent(new Event("pointerlockchange"));
    },
  });
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    delete globalThis.document;
    delete globalThis.window;
  });
  const frame = Object.assign(new EventTarget(), {
    focus() {
      document.activeElement = frame;
    },
    requestPointerLock() {
      locks++;
      document.pointerLockElement = frame;
      document.dispatchEvent(new Event("pointerlockchange"));
    },
  });
  const input = hostedInput({ closest: () => stage }, frame, { postMessage() {} }, controller.signal);
  function switchAway() {
    active = false;
    window.dispatchEvent(new Event("blur"));
    if (document.pointerLockElement) document.exitPointerLock();
    active = true;
    input("return");
    window.dispatchEvent(new Event("focus"));
  }
  input("started");
  switchAway();
  assert.equal(locks, 0);
  input("capture");
  switchAway();
  assert.equal(locks, 2);
  input("escape");
  switchAway();
  assert.equal(locks, 2);
  input("captured");
  input("escape");
  input("lost");
  switchAway();
  assert.equal(locks, 2);
  input("captured");
  input("lost");
  input("return");
  assert.equal(locks, 3);
  input("unlock");
  assert.equal(document.pointerLockElement, null);
  stage.dispatchEvent(new Event("gamefullscreen"));
  switchAway();
  assert.equal(locks, 3);
  input("capture");
  assert.equal(locks, 4);
  document.fullscreenElement = null;
  switchAway();
  assert.equal(locks, 4);
});

test("capture upgrades to raw movement and closing asks only while the game has the mouse", async (t) => {
  const stage = Object.assign(new EventTarget(), { classList: { add() {}, remove() {}, contains: () => false } });
  globalThis.window = new EventTarget();
  globalThis.document = Object.assign(new EventTarget(), { hasFocus: () => true, exitPointerLock() {} });
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    delete globalThis.document;
    delete globalThis.window;
  });
  t.mock.timers.enable({ apis: ["Date"], now: 5000 });
  const asked = [];
  const frame = Object.assign(new EventTarget(), {
    focus() {},
    async requestPointerLock(options) {
      asked.push(options);
      if (options) throw Object.assign(Error(), { name: "NotSupportedError" });
      document.pointerLockElement = frame;
      document.dispatchEvent(new Event("pointerlockchange"));
    },
  });
  const input = hostedInput({ closest: () => stage }, frame, { postMessage() {} }, controller.signal);
  const release = () => {
    document.pointerLockElement = null;
    document.dispatchEvent(new Event("pointerlockchange"));
  };
  const asksToClose = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  assert.equal(asksToClose(), false);
  input("capture");
  await new Promise(setImmediate);
  assert.deepEqual(asked, [undefined, { unadjustedMovement: true }], "a refusal cannot use up the click");
  assert.equal(asksToClose(), true);
  release();
  assert.equal(asksToClose(), true, "a browser can drop the mouse just before it closes");
  t.mock.timers.tick(1500);
  assert.equal(asksToClose(), false);
  input("capture");
  await new Promise(setImmediate);
  assert.deepEqual(asked.slice(2), [undefined], "an unsupported option is asked for once");
  release();
  t.mock.timers.tick(1500);
  input("captured");
  assert.equal(asksToClose(), true);
  input("unlock");
  assert.equal(asksToClose(), false, "a menu leaves the page free to close");
});

test("mouse events sent to the game keep the held modifier keys", (t) => {
  const stage = Object.assign(new EventTarget(), { classList: { add() {}, remove() {}, contains: () => false } });
  globalThis.window = new EventTarget();
  globalThis.document = Object.assign(new EventTarget(), { hasFocus: () => true, exitPointerLock() {} });
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    delete globalThis.document;
    delete globalThis.window;
  });
  const frame = Object.assign(new EventTarget(), { focus() {} });
  const sent = [];
  hostedInput({ closest: () => stage }, frame, { postMessage: (m) => sent.push(m) }, controller.signal);
  document.pointerLockElement = frame;
  const held = { shiftKey: true, ctrlKey: true, altKey: false, metaKey: false };
  for (const type of ["pointermove", "pointerdown", "pointerup", "wheel"]) {
    frame.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), held));
    const { shiftKey, ctrlKey, altKey, metaKey } = sent.at(-1).pointer;
    assert.deepEqual({ shiftKey, ctrlKey, altKey, metaKey }, held, type);
  }
});
