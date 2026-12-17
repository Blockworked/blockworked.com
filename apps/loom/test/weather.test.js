import assert from "node:assert/strict";
import test from "node:test";
import { drawMotes, weatherMotes } from "../public/player.js";

const mote = (
  kind,
  x = 0.5,
  y = 0.5,
  w = 1.5,
  h = 12,
  turn = -0.2,
  alpha = 0.55,
) => [kind, x, y, w, h, turn, alpha];

test("2D weather motes are checked before they are drawn", () => {
  const rain = new Float32Array([
    ...mote(0),
    ...mote(3, 0.2, 0.9, 10, 3, 0, 0.3),
  ]);
  assert.equal(weatherMotes(rain), rain);
  assert.equal(weatherMotes(new Float32Array()), null);
  assert.equal(weatherMotes([...rain]), undefined);
  assert.equal(weatherMotes(new Float32Array(6)), undefined);
  assert.equal(weatherMotes(new Float32Array(481 * 7)), undefined);
  for (const bad of [
    mote(4),
    mote(0.5),
    mote(0, 2),
    mote(0, 0.5, 0.5, 0),
    mote(0, 0.5, 0.5, 50),
    mote(0, 0.5, 0.5, 1.5, 12, NaN),
    mote(0, 0.5, 0.5, 1.5, 12, 0, 1.5),
  ])
    assert.equal(weatherMotes(new Float32Array(bad)), undefined, String(bad));
});

test("motes draw as desktop's nodes: from the top left, turned about the middle", () => {
  const calls = [];
  const context = new Proxy(
    {},
    {
      get: (target, name) =>
        name in target
          ? target[name]
          : (...args) => calls.push([name, ...args]),
      set: (target, name, value) => {
        calls.push([name, value]);
        return true;
      },
    },
  );
  const motes = new Float32Array([
    ...mote(0, 0.5, 0.25, 1.5, 12, -0.25, 0.5),
    ...mote(1, 0, 0, 4, 4, 0, 0.9),
  ]);
  drawMotes(context, 200, 100, motes);
  const f = (n) => Math.fround(n);
  assert.deepEqual(calls, [
    ["clearRect", 0, 0, 200, 100],
    ["save"],
    ["translate", 100 + 0.75, 25 + 6],
    ["rotate", -0.25],
    ["fillStyle", "rgba(191,217,255,0.5)"],
    ["beginPath"],
    ["rect", -0.75, -6, 1.5, 12],
    ["fill"],
    ["restore"],
    ["save"],
    ["translate", 2, 2],
    ["rotate", 0],
    ["fillStyle", `rgba(255,255,255,${f(0.9)})`],
    ["beginPath"],
    ["roundRect", -2, -2, 4, 4, 2],
    ["fill"],
    ["restore"],
  ]);
  calls.length = 0;
  drawMotes(context, 200, 100, null);
  assert.deepEqual(calls, [["clearRect", 0, 0, 200, 100]]);
});
