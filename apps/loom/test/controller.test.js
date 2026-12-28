import assert from "node:assert/strict";

import test from "node:test";

import { start3D } from "../public/scene.js";
import { controllerComponent, motorComponent, arrowControls } from "../public/controller.js";
import { validateProject } from "../src/validate.js";
import starter from "../src/starter.json" with { type: "json" };

const block = (type, fields = {}) => ({ id: crypto.randomUUID(), kind: { type, ...fields } });

function create(...commands) {
  const project = structuredClone(starter);
  project.scenes[0].actors = project.actors;
  start3D(project);
  const actor = project.actors[0];
  actor.components = actor.components.filter((c) => c.component !== "Body");
  actor.components.push(controllerComponent());
  if (commands.length)
    actor.strands = [{ id: "controller", x: 40, y: 40, instructions: [block("WhenStarted"), ...commands] }];
  else actor.strands = [arrowControls(actor)];
  return project;
}
test("only compatible 3D character capsules pass publication", () => {
  validateProject(create(), { publish: true });
  for (const change of [
    (c) => c.up.fill(0),
    (c) => (c.layer = 0),
    (c) => (c.step_offset = 3),
    (c) => (c.radius = 2),
    (c) => (c.skin_width = 0),
    (c) => (c.slope_limit = 91),
    (c) => (c.min_move_distance = -1),
    (c) => (c.detect_collisions = 1),
    (c) => (c.unknown = true),
    (c) => c.center.pop(),
    (c) => (c.enabled = "true"),
  ]) {
    const p = create();
    change(p.actors[0].components.at(-1).controller);
    assert.throws(() => validateProject(p, { publish: true }));
  }
  const p = create();
  p.actors[0].components.push(starter.actors[0].components.find((c) => c.component === "Body"));
  assert.throws(() => validateProject(p, { publish: true }));
});
test("motors require a compatible capsule and valid movement limits", () => {
  for (const mutate of [
    (m) => (m.owner = "Ai"),
    (m) => (m.max_jumps = 9),
    (m) => (m.player = 8),
    (m) => (m.air_control = 1.01),
    (m) => (m.ground_braking = 0),
    (m) => (m.extra = 5),
  ]) {
    const p = create();
    const part = motorComponent();
    p.actors[0].components.push(part);
    validateProject(p, { publish: true });
    mutate(part.motor);
    assert.throws(() => validateProject(p, { publish: true }));
  }
  const p = create();
  p.actors[0].components.pop();
  p.actors[0].components.push(motorComponent());
  assert.throws(() => validateProject(p));
});

test("desktop third-person camera and input maps stay bounded", async () => {
  const { default: preset } = await import("../src/third-person.json", { with: { type: "json" } });
  const project = create();
  project.settings.input.actions.push(...structuredClone(preset.actions));
  const parts = project.actors[0].components;
  parts.push({
    component: "Camera",
    camera: { view: "ThirdPerson", offset: [0, 0.6, 0], distance: 5, pitch: 15, fov: 75 },
  });
  parts.push({ component: "PlayerCamera", player_camera: structuredClone(preset.camera) });
  validateProject(project, { publish: true });
  const original = parts.at(-1).player_camera;
  for (const invalid of [{ player: 9 }, { sensitivity: -1 }, { zoom_max: 1e8 }, { extra: true }]) {
    parts.at(-1).player_camera = { ...original, ...invalid };
    assert.throws(() => validateProject(project, { publish: true }));
  }
  parts.at(-1).player_camera = original;
  project.settings.input.actions.at(-1).bindings[0].key = "unknown";
  assert.throws(() => validateProject(project, { publish: true }));
  project.settings.input.actions.splice(-1, 1, structuredClone(preset.actions.at(-1)));
  parts.splice(-2, 1);
  assert.throws(() => validateProject(project, { publish: true }));
});
