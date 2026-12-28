import assert from "node:assert/strict";

import test from "node:test";

import starter from "../src/starter.json" with { type: "json" };
import { validateProject } from "../src/validate.js";

// A 2D Player the camera follows 50 units above, at x 900, in a view 450
// units tall kept within 1000 of the origin.
function follower() {
  const project = structuredClone(starter);
  const player = project.actors[0];
  player.components = player.components.filter((c) => c.component !== "Body");
  player.components.find((c) => c.component === "Place").placement.position = [
    900, 0, 0,
  ];
  player.components.push({
    component: "Camera",
    camera: {
      view: "Follow",
      offset: [0, 50, 0],
      fov: 60,
      pitch: 20,
      distance: 8,
    },
  });
  const rules = project.world.camera2d;
  rules.zoom_height = 450;
  rules.bounds = { min: [-1000, -1000], max: [1000, 1000] };
  project.scenes[0].actors = project.actors;
  project.scenes[0].world = project.world;
  return project;
}

test("A 2D camera actor and the world's 2D camera rules validate", () => {
  const project = follower();
  validateProject(project, { publish: true });
  project.world.camera2d.rotation = 15;
  assert.throws(() => validateProject(project), /rotation to 0/);
  project.world.camera2d.rotation = 0;
  project.world.camera2d.bounds.min[0] = 2000;
  assert.throws(() => validateProject(project), /keep min below max/);
});
