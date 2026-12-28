import assert from "node:assert/strict";

import test from "node:test";

import { controllerComponent, motorComponent } from "../public/controller.js";
import { constraint } from "../public/joints.js";
import { start3D } from "../public/scene.js";
import { validateProject } from "../src/validate.js";
import starter from "../src/starter.json" with { type: "json" };

const component = (a, type) => a.components.find((c) => c.component === type);

const body = (a) => component(a, "Body").physics;
function sample(threeD = false) {
  const p = structuredClone(starter);
  p.scenes[0].actors = p.actors;
  p.scenes[0].world = p.world;
  if (threeD) start3D(p);
  return p;
}

test("2D body, joint and motor publication checks preserve the desktop dimensions", () => {
  for (const invalid of [
    (p) => (body(p.actors[0]).mass = 0),
    (p) => (body(p.actors[0]).collision_mask = 256),
    (p) => (body(p.actors[0]).one_way = true),
    (p) => p.actors[0].components.push(constraint("Ball")),
    (p) => p.actors[0].components.push(controllerComponent()),
    (p) => p.actors[0].components.push(motorComponent()),
  ]) {
    const p = sample();
    invalid(p);
    assert.throws(() => validateProject(p, { publish: true }));
  }
});
