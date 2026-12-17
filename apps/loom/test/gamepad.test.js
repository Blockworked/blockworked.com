import assert from "node:assert/strict";
import test from "node:test";
import { padRumble, padSample } from "../public/gamepad.js";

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

test("Rumble reaches every connected pad and zero stops it", () => {
  const calls = [];
  const motor = (name) => ({
    playEffect: (kind, params) => calls.push([name, kind, params]),
    reset: () => calls.push([name, "reset"]),
  });
  const pads = [
    { connected: true, vibrationActuator: motor("a") },
    null,
    { connected: false, vibrationActuator: motor("off") },
    { connected: true, vibrationActuator: motor("b") },
  ];
  assert.equal(padRumble("[0.5,9]", pads), true);
  assert.equal(padRumble("[0,0]", pads), true);
  const effect = { duration: 5000, strongMagnitude: 0.5, weakMagnitude: 0.5 };
  assert.deepEqual(calls, [
    ["a", "dual-rumble", effect],
    ["b", "dual-rumble", effect],
    ["a", "reset"],
    ["b", "reset"],
  ]);
  assert.equal(padRumble("[2,1]", pads), false);
  assert.equal(padRumble("[0.5]", pads), false);
});
