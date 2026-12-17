import { strict as assert } from "node:assert";
import test from "node:test";
import { parallaxLayer, pickActor } from "../public/gpu.js";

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
