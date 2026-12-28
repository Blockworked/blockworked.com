import assert from "node:assert/strict";

import test from "node:test";

import { putComponent } from "../public/components.js";

import { start3D } from "../public/scene.js";
import { validateProject } from "../src/validate.js";
import starter from "../src/starter.json" with { type: "json" };

function sample(threeD = false) {
  const p = structuredClone(starter);
  p.scenes[0].actors = p.actors;
  p.scenes[0].world = p.world;
  if (threeD) start3D(p);
  return p;
}

test("Scene components copy independently, enforce bounds and publish in compatible scenes", () => {
  const p = sample();
  const [player, floor] = p.actors;
  putComponent(p, floor, "Conveyor");
  putComponent(p, floor, "Hazard");
  putComponent(p, player, "Room");
  putComponent(p, floor, "Room", player.components.at(-1));
  floor.components.at(-1).room.size[0] = 36;
  assert.equal(player.components.at(-1).room.size[0], 1280);
  validateProject(p, { publish: true });
  for (const invalid of [
    (a) => a.at(-1).room.size.push(1),
    (a) => (a.at(-1).room.depth = 0),
    (a) => (a.at(-1).room.camera = "true"),
    (a) => (a.at(-1).room.blend = 5.5),
    (a) => (a.at(-2).hazard.knockback = -30),
    (a) => (a.at(-2).hazard.invulnerability = 100),
    (a) => (a.at(-2).hazard.message = "test\n"),
    (a) => (a.at(-2).hazard.lift = 1.5),
    (a) => (a.at(-3).conveyor.speed = 10001),
    (a) => (a.at(-3).conveyor.other = true),
    (a) => a.push(a.at(-1)),
  ]) {
    const copy = structuredClone(p);
    invalid(copy.actors[1].components);
    assert.throws(() => validateProject(copy, { publish: true }));
  }
  const scene = sample(true);
  for (const tag of ["Room", "Light", "Camera"]) putComponent(scene, scene.actors[1], tag);
  validateProject(scene, { publish: true });
  assert.throws(() => putComponent(scene, scene.actors[0], "Camera"));
  assert.throws(() => putComponent(scene, scene.actors[0], "Hazard"));
  scene.actors[1].components.push(floor.components.at(-3));
  assert.throws(() => validateProject(scene));
});
