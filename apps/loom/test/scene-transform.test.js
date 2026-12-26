import assert from "node:assert/strict";
import test from "node:test";
import { flatDrag } from "../public/scene-transform.js";

const pose = { position: [12, -14, 1], rotation: [0, 0, 12], scale: -2 };

test("Moving with zoom, temporary snap and bounds keeps the original pose intact", () => {
  const next = structuredClone(pose);
  const move = flatDrag("translate", pose, 12, -14, 2);
  move(next, 25, 18, false);
  assert.deepEqual(next.position, [24.5, -23, 1]);
  move(next, 25, 18, true);
  assert.deepEqual(next.position, [20, -20, 1]);
  move(next, -4e6, -4e6, true);
  assert.deepEqual(next.position, [-1e6, 1e6, 1]);
  assert.deepEqual(pose.position, [12, -14, 1]);
});

test("Rotation crosses the negative X axis continuously and keeps the starting angle", () => {
  const next = structuredClone(pose);
  const turn = flatDrag("rotate", pose, 22, -14, 2);
  turn(next, -20, -20, false);
  assert.equal(next.rotation[2], 102);
  turn(next, -40, 0, false);
  turn(next, -20, 20, false);
  assert.equal(next.rotation[2], 282);
  turn(next, 0, -2, true);
  assert.equal(next.rotation[2], 372);
  flatDrag("rotate", pose, 12, -14, 2)(next, -17, 0, true);
  assert.equal(next.rotation[2], -3);
});

test("Uniform scale doubles every 100 screen pixels and preserves flipped actors", () => {
  const next = structuredClone(pose);
  const scale = flatDrag("scale", pose, 12, -14, 0.25);
  scale(next, 25, -100, false);
  assert.equal(next.scale, -4);
  scale(next, 0, 100, false);
  assert.equal(next.scale, -1);
  scale(next, 0, 2000, true);
  assert.equal(next.scale, -0.1);
  scale(next, 0, -2000, false);
  assert.equal(next.scale, -1000);
  flatDrag("scale", { ...pose, scale: 0 }, 12, -14, 1)(next, 0, -100, false);
  assert.equal(next.scale, 0.02);
});
