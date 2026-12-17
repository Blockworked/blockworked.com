import assert from "node:assert/strict";
import test from "node:test";
import { reverbRoom, roomImpulse } from "../public/audio.js";

test("The player takes only well-formed reverb rooms", () => {
  assert.deepEqual(
    reverbRoom(new Float32Array([0.5, 0.5, 2, 0.5, 0.25])),
    [0.5, 0.5, 2, 0.5, 0.25],
  );
  assert.equal(reverbRoom(new Float32Array([0, 0.5, 1.5, 0.5, 0.2])), null);
  for (const bad of [
    undefined,
    [0.5, 0.5, 2, 0.5, 0.25],
    new Float32Array(4),
    new Float32Array([2, 0.5, 2, 0.5, 0.25]),
    new Float32Array([0.5, 0.5, 0, 0.5, 0.25]),
    new Float32Array([0.5, 0.5, 30, 0.5, 0.25]),
    new Float32Array([0.5, NaN, 2, 0.5, 0.25]),
  ])
    assert.equal(reverbRoom(bad), undefined);
});

test("A room's tail falls 60 dB over its decay and scale", () => {
  const rate = 8000;
  const { length, channels } = roomImpulse(rate, [0.5, 0, 2, 0, 0], () => 1);
  // Size 0 scales the decay by 1 / 0.4 and adds no delay.
  assert.equal(length, Math.ceil(5 * rate));
  assert.equal(channels.length, 2);
  const [left] = channels;
  assert.ok(Math.abs(left[0] - 1) < 1e-6);
  assert.ok(Math.abs(left[Math.round(2.5 * rate)] - 10 ** -1.5) < 1e-3);
  // A big room waits before the tail, and caps at six seconds.
  const big = roomImpulse(rate, [0.5, 1, 20, 0.5, 0.5]);
  assert.equal(big.length, Math.round(rate * 0.03) + 6 * rate);
  assert.equal(big.channels[0][0], 0);
  assert.ok(big.channels.every((c) => c.every(Number.isFinite)));
});
