import assert from "node:assert/strict";

import test from "node:test";

import { start3D } from "../public/scene.js";
import { constraint, reconcileJoints } from "../public/joints.js";
import { validateProject } from "../src/validate.js";
import starter from "../src/starter.json" with { type: "json" };

function scene(kind = "Fixed") {
  const p = start3D(structuredClone(starter));
  p.scenes[0].actors = p.actors;
  const actor = p.actors[0];
  actor.components.find((c) => c.component === "Body").physics.lock_rotation = false;
  actor.components.push(constraint(kind));
  return p;
}
const spec = (p) => p.actors[0].components.at(-1).constraint;

const legacy = (p) => ({
  component: "Joint",
  joint: { kind: "Rope", anchor: [0, 0, 0], length: 2, target: p.actors[1].id },
});

test("reject invalid joint settings, repeated handles and dangling endpoints before publication", () => {
  const p = scene("Hinge");
  const s = spec(p);
  s.target = p.actors[1].id;
  p.actors[0].components.unshift(legacy(p), constraint("Ball"));
  validateProject(p, { publish: true });
  for (const mutate of [
    (p) => (spec(p).axis = [0, 0, 0]),
    (p) => (spec(p).kind = "Unsupported"),
    (p) => (spec(p).target = p.actors[0].id),
    (p) => (spec(p).target = "missing"),
    (p) => (spec(p).axis_limits[0] = [5, 1]),
    (p) => (spec(p).break_force = -1),
    (p) => (spec(p).motor.max_force = -1),
    (p) => (spec(p).limit = { enabled: true, min: -270, max: 270 }),
    (p) => (spec(p).id = p.actors[0].components[1].constraint.id),
    (p) => (spec(p).name = "1"),
    (p) => p.actors[0].components.push(legacy(p)),
    (p) => p.actors[0].components.push(...Array.from({ length: 7 }, () => constraint())),
    (p) => (p.actors[1].components = p.actors[1].components.filter((c) => c.component !== "Body")),
  ]) {
    const copy = structuredClone(p);
    mutate(copy);
    assert.throws(() => validateProject(copy, { publish: true }));
  }
  const copy = structuredClone(p);
  copy.actors[1].components = copy.actors[1].components.filter((c) => c.component !== "Body");
  assert.throws(() => reconcileJoints(copy.actors));
  p.actors.pop();
  reconcileJoints(p.actors);
  assert.equal(p.actors[0].components.filter((c) => c.component === "Constraint").length, 1);
  validateProject(p, { publish: true });
});
