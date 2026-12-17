import assert from "node:assert/strict";
import test from "node:test";
import { gameTouches } from "../public/touch.js";

test("A held pointer lock turns the view with mouse moves and no drag", (t) => {
  const controller = new AbortController();
  globalThis.window = new EventTarget();
  globalThis.document = new EventTarget();
  t.after(() => {
    controller.abort();
    delete globalThis.window;
    delete globalThis.document;
  });
  const canvas = new EventTarget();
  canvas.ownerDocument = { pointerLockElement: null };
  canvas.setPointerCapture = () => assert.fail("a locked pointer is never captured");
  const touches = gameTouches(canvas, controller.signal, () => true, () => true);
  const move = (fields) =>
    canvas.dispatchEvent(Object.assign(new Event("pointermove"), { pointerId: 1, pointerType: "mouse", ...fields }));
  move({ movementX: 9, movementY: 9 });
  assert.equal(touches.orbit(), undefined, "an unlocked hover does not turn the view");
  canvas.ownerDocument.pointerLockElement = canvas;
  canvas.dispatchEvent(Object.assign(new Event("pointerdown"), { pointerId: 1, isPrimary: true, button: 0 }));
  move({ movementX: 5, movementY: -2 });
  move({ movementX: 3, movementY: 1 });
  move({ pointerType: "touch", movementX: 100, movementY: 100 });
  assert.deepEqual(touches.orbit(), [8, -1, 0]);
  assert.equal(touches.orbit(), undefined);
});
