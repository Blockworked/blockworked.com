import assert from "node:assert/strict";
import test from "node:test";
import { hostedInput } from "../public/hosted-input.js";

test("only a fullscreen lock lost with window focus is restored", (t) => {
  const stage = Object.assign(new EventTarget(), { classList: { add() {}, remove() {} } });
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

test("mouse events sent to the game keep the held modifier keys", (t) => {
  const stage = Object.assign(new EventTarget(), { classList: { add() {}, remove() {} } });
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
