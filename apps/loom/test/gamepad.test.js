import assert from "node:assert/strict";
import test from "node:test";
import { padSample } from "../public/gamepad.js";

const button = (pressed, value = pressed ? 1 : 0) => ({ pressed, value });

test("A standard gamepad reads in the desktop's names with stick Y up", () => {
  const buttons = Array.from({ length: 17 }, () => button(false));
  buttons[0] = button(true);
  buttons[7] = button(false, 0.4);
  buttons[12] = button(true);
  const pad = { connected: true, mapping: "standard", axes: [0.5, 0.25, -1, NaN], buttons };
  assert.deepEqual(padSample([null, pad]), {
    axes: { leftstickx: 0.5, leftsticky: -0.25, rightstickx: -1, rightsticky: 0, leftz: 0, rightz: 0.4 },
    buttons: ["south", "dpadup"],
  });
});

test("No connected standard gamepad reads as none", () => {
  assert.equal(padSample([]), null);
  assert.equal(padSample([{ connected: true, mapping: "", axes: [], buttons: [] }]), null);
  assert.equal(padSample([{ connected: false, mapping: "standard", axes: [], buttons: [] }]), null);
});
