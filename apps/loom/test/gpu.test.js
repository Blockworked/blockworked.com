import { strict as assert } from "node:assert";
import test from "node:test";
import { Batch, parallaxLayer, pickActor } from "../public/gpu.js";
import { smokePuffs } from "../public/player.js";
import { PlaybackKeys } from "../public/playback.js";

test("a short tap reaches a simulation tick, with no repeats or stale input after blur", () => {
  const keys = new PlaybackKeys();
  keys.press("KeyR");
  keys.delete("KeyR");
  assert.deepEqual(keys.sample(0, 60), ["KeyR"]);
  assert.deepEqual(keys.sample(1 / 120, 60), ["KeyR"]);
  assert.deepEqual(keys.sample(1 / 120, 60), ["KeyR"]);
  assert.deepEqual(keys.sample(1 / 120, 60), []);
  keys.press("Space");
  assert.deepEqual(keys.sample(1 / 30, 30), ["Space"]);
  keys.press("Space");
  keys.delete("Space");
  assert.deepEqual(keys.sample(1 / 30, 30), []);
  keys.press("KeyR");
  keys.clear();
  assert.deepEqual(keys.sample(1 / 60, 60), []);
});

function rect(id, z, layer) {
  return {
    id,
    components: [
      { component: "Place", placement: { position: [3, 5, z], rotation: [0, 0, 0], scale: 1 } },
      { component: "Look", visual: { shape: "Rect", size: [8, 2], color: "#4C97FF" } },
      { component: "Render", visible: true, layer },
    ],
  };
}

test("pick uses combined depth, document order for ties and render visibility", () => {
  const a = rect("a", 2, 0);
  const b = rect("b", -2, 3);
  const scene = { actors: [a, b] };
  assert.equal(pickActor(scene, 3, 5), a);
  b.components[2].layer++;
  assert.equal(pickActor(scene, 3, 5), b);
  b.components[2].visible = false;
  assert.equal(pickActor(scene, 3, 5), a);
  a.components.pop();
  assert.equal(pickActor(scene, 3, 5), a);
  assert.equal(pickActor(scene, 3, 7), null);
  assert.deepEqual(scene.actors, [a, b]);
});

test("playback picks the rendered frame with camera zoom, moving actors and parallax", () => {
  const actor = rect("actor", 0, 0);
  const scene = { actors: [actor], world: { background: "#000000" }, plugin_resources: [] };
  const batch = new Batch();
  assert.equal(batch.pick(0.5, 0.5), undefined);
  const draw = () => batch.fill(scene, { center: [13, 0], zoom: 5 }, 200, 100);
  draw();
  assert.equal(batch.pick(0.25, 0.25), "actor");
  assert.equal(batch.pick(0.5, 0.25), undefined);
  actor.components[0].placement.position[0] = 13;
  draw();
  assert.equal(batch.pick(0.25, 0.25), undefined);
  assert.equal(batch.pick(0.5, 0.25), "actor");
  actor.components.push({ component: "Parallax", parallax: { scroll: [1, 1], wrap: [true, false], dim: 0 } });
  draw();
  assert.equal(batch.pick(0.7, 0.25), "actor");
});

test("positive Z rotates counterclockwise and scales in the actor's own axes", () => {
  const a = rect("slope", 0, 0);
  const scene = { actors: [a] };
  const placement = a.components[0].placement;
  placement.rotation[2] = 45;
  placement.scale = 2;
  assert.equal(pickActor(scene, 8, 10), a);
  assert.equal(pickActor(scene, 8, 0), null);
  assert.equal(pickActor(scene, 9, 11), null);
  placement.stretch = [-2, 1, 1];
  assert.equal(pickActor(scene, 9, 11), a);
  placement.scale = 0;
  assert.equal(pickActor(scene, 3, 5), null);
});

test("a stretched circle leaves its corners open to picks underneath", () => {
  const a = rect("ground", 0, 0);
  const b = rect("ball", 1, 0);
  b.components[1].visual = { shape: "Circle", radius: 1, color: "#F0BE23" };
  b.components[0].placement.stretch = [3, 1, 1];
  const scene = { actors: [b, a] };
  assert.equal(pickActor(scene, 5.9, 5), b);
  assert.equal(pickActor(scene, 5.9, 5.9), a);
  assert.equal(pickActor(scene, 2, 3.9), null);
});

test("a Sprite's order and Y-sort decide which overlapping actor draws on top", () => {
  const sprite = (order, y_sort = false) => ({
    component: "Sprite",
    sprite: { flip_x: false, flip_y: false, order, y_sort },
  });
  const a = rect("a", 0, 0);
  const b = rect("b", 0.005, 0);
  const scene = { actors: [a, b] };
  assert.equal(pickActor(scene, 3, 5), b);
  a.components.push(sprite(1));
  assert.equal(pickActor(scene, 3, 5), a, "one order step beats a small z lead");
  a.components.pop();
  // Same depth and order: lower on screen draws in front.
  b.components[0].placement.position[2] = 0;
  a.components.push(sprite(0, true));
  b.components.push(sprite(0, true));
  a.components[0].placement.position[1] = 4.5;
  assert.equal(pickActor(scene, 3, 5), a);
  a.components[0].placement.position[1] = 5.5;
  assert.equal(pickActor(scene, 3, 5), b);
});

test("a parallax layer scrolls, wraps and dims against the camera as desktop does", () => {
  const layer = (scroll, wrap = [false, false], dim = 0) => ({
    x: 3,
    y: 5,
    w: 4,
    h: 1,
    c: 1,
    s: 0,
    parallax: { scroll, wrap, dim },
  });
  // A sky hangs on the camera; the actors' plane stays put.
  assert.deepEqual(parallaxLayer(layer([0, 0]), [10, -2]).copies, [[13, 3]]);
  assert.deepEqual(parallaxLayer(layer([1, 1]), [10, -2]).copies, [[3, 5]]);
  // Half speed on x only.
  assert.deepEqual(parallaxLayer(layer([0.5, 1]), [10, 0]).copies, [[8, 5]]);
  // Wrapping x pulls the layer back within half a repeat of the camera, with one copy each side.
  const wrapped = parallaxLayer(layer([1, 1], [true, false]), [21, 0]);
  assert.deepEqual(wrapped.copies, [
    [19, 5],
    [11, 5],
    [27, 5],
  ]);
  // Both axes wrapped: the eight neighbours.
  assert.equal(parallaxLayer(layer([1, 1], [true, true]), [0, 0]).copies.length, 9);
  // Dimming scales with the distance from the actors' plane, capped at 1.
  assert.equal(parallaxLayer(layer([0.5, 0.5], undefined, 0.8), [0, 0]).dim, 0.4);
  assert.equal(parallaxLayer(layer([2, 0], undefined, 0.8), [0, 0]).dim, 0.8);
  assert.equal(parallaxLayer(layer([1, 1], undefined, 0.8), [0, 0]).dim, 0);
});

test("a trail's ghosts draw behind their actor in the trail color, and outlive a deleted actor", () => {
  const actor = rect("r", 0, 0);
  const ghost = ["r", -10, 5, 0, 0, 1, 1, 1, -1, -1, 0.25, "#00FF00"];
  const world = { background: "#000000" };
  const batch = new Batch();
  const drawn = () => {
    const out = [];
    for (let i = 0; i < batch.count; i++) out.push(Array.from(batch.data.slice(i * 22, i * 22 + 12)));
    return out.map(([x, y, , , , , , , r, g, b, a]) => [x, y, r, g, b, a]);
  };
  batch.fill({ actors: [actor], world, plugin_resources: [], ghosts: [ghost] }, {}, 800, 600);
  assert.deepEqual(drawn(), [
    [-10, 5, 0, 1, 0, 0.25],
    [3, 5, 76 / 255, 151 / 255, 1, 1].map((v) => Math.fround(v)),
  ]);
  // Ghosts never take clicks.
  assert.equal(pickActor({ actors: [actor], ghosts: [ghost] }, -10, 5), null);
  // The actor is deleted; its ghost keeps fading where it was.
  batch.fill({ actors: [], world, plugin_resources: [], ghosts: [ghost] }, {}, 800, 600);
  assert.deepEqual(drawn(), [[-10, 5, 0, 1, 0, 0.25]]);
  batch.fill({ actors: [], world, plugin_resources: [], ghosts: [] }, {}, 800, 600);
  assert.equal(batch.count, 0);
});

test("a dimmed parallax layer's flat color mixes towards the background, but not in the editor", () => {
  const actor = rect("r", 0, 0);
  actor.components.push({ component: "Parallax", parallax: { scroll: [0, 0], wrap: [false, false], dim: 0.5 } });
  const batch = new Batch();
  const scene = { actors: [actor], world: { background: "#FFFFFF" }, plugin_resources: [] };
  batch.fill(scene, { center: [2, 0] }, 800, 600);
  const [x, , , , , , , , r, g, b] = batch.data;
  assert.equal(x, 3, "a sky layer hangs on the camera");
  assert.deepEqual([r, g, b], [(76 / 255 + 1) / 2, (151 / 255 + 1) / 2, 1].map(Math.fround));
  batch.fill(scene, { center: [2, 0], editing: true }, 800, 600);
  assert.equal(batch.data[0], 1);
  assert.equal(batch.data[8], Math.fround(76 / 255));
});

test("a smoke puff draws its grey grid four radii across at its depth, smoothly sampled", () => {
  const alpha = new Uint8Array(4096 * 2);
  alpha[0] = 180;
  alpha[4096 + 63] = 90;
  const smoke = smokePuffs(JSON.stringify([[3, 1, 2, -1, 0.5], [4, -10, 0, 1, 2]]), alpha);
  const batch = new Batch();
  const scene = { actors: [rect("r", 0, 0)], world: { background: "#000000" }, plugin_resources: [], smoke };
  batch.fill(scene, {}, 800, 600);
  const drawn = [];
  for (let i = 0; i < batch.count; i++) drawn.push(Array.from(batch.data.slice(i * 22, i * 22 + 22)));
  // Behind the actor, the near puff; in front, the far one. Each stands on
  // where it was puffed.
  assert.deepEqual(
    drawn.map(([x, y, w, h]) => [x, y, w, h]),
    [
      [1, 2.5, 1, 1],
      [3, 5, 4, 1],
      [-10, 2, 4, 4],
    ],
  );
  const row = batch.atlas.smokeRow * 4096;
  assert.deepEqual(drawn[0].slice(14), [row, 64, 64, 64, 2, 0, 0, 0]);
  assert.deepEqual(drawn[2].slice(14, 18), [row + 4096, 64, 64, 64]);
  // Desktop's grey at the grid's alpha, top row first.
  const at = (i) => Array.from(batch.atlas.data.slice(row * 4 + i * 4, row * 4 + i * 4 + 4));
  assert.deepEqual(at(0), [100, 100, 100, 180]);
  assert.deepEqual(at(4096 + 63), [100, 100, 100, 90]);
  assert.deepEqual(at(1), [100, 100, 100, 0]);
  assert.ok(batch.smokeDirty);
  // Smoke never takes clicks.
  assert.equal(pickActor({ actors: [], smoke }, 1, 2.5), null);
  // The last puff gone, its rows clear.
  batch.smokeDirty = false;
  batch.fill({ ...scene, smoke: null }, {}, 800, 600);
  assert.equal(batch.count, 1);
  assert.deepEqual(at(0), [0, 0, 0, 0]);
  assert.ok(batch.smokeDirty);
});

test("smoke puffs from the player are checked before they are drawn", () => {
  const ok = JSON.stringify([[1, 0, 0, 0, 2]]);
  assert.deepEqual(smokePuffs(ok, new Uint8Array(4096)).list, [[1, 0, 0, 0, 2]]);
  assert.equal(smokePuffs("[]", new Uint8Array(0)), null);
  assert.equal(smokePuffs(ok, new Uint8Array(4095)), undefined);
  assert.equal(smokePuffs(ok, new Uint8Array(4096).fill(181)), undefined);
  assert.equal(smokePuffs(JSON.stringify([[1, 0, 0, 0, 0]]), new Uint8Array(4096)), undefined);
  assert.equal(smokePuffs(JSON.stringify([[1.5, 0, 0, 0, 2]]), new Uint8Array(4096)), undefined);
  assert.equal(smokePuffs(ok, [0]), undefined);
});
