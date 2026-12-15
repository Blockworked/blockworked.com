import test from "node:test";
import assert from "node:assert/strict";
import { colliderComponent, convertBody, rigidbodyComponent } from "../public/body-data.js";
import starter from "../src/starter.json" with { type: "json" };
import { start3D } from "../public/scene.js";
import { validateProject } from "../src/validate.js";

function fixture(threeD) {
  const p = structuredClone(starter);
  p.scenes[0].actors = p.actors;
  if (threeD) start3D(p);
  for (const a of p.actors) convertBody(a, threeD);
  const actor = p.actors[0];
  const part = (key) => actor.components.find((c) => c.component === key);
  return {
    p,
    actor,
    visual: part("Look").visual,
    body: part("Rigidbody").rigidbody,
    c: part("Collider").collider,
  };
}
test("Bounded native colliders and body constraints publish in their own dimensions", () => {
  for (const threeD of [false, true]) {
    const { p, actor, visual } = fixture(threeD);
    for (const shape of threeD
      ? ["Box", "Sphere", "Capsule"]
      : ["Rect", "Circle", "Capsule2d", "Polygon", "Chain", "Edge"]) {
      const extra = colliderComponent(visual, threeD, shape);
      extra.collider.material = { kind: "BuiltIn", name: "Ice" };
      actor.components.push(extra);
    }
    validateProject(p, { publish: true });
    actor.components.push(colliderComponent(visual, threeD, threeD ? "Circle" : "Sphere"));
    assert.throws(() => validateProject(p));
  }
});
test("Invalid physics documents are rejected before simulation or publication", () => {
  for (const mutate of [
    ({ actor }) => actor.components.push(rigidbodyComponent()),
    ({ actor }) => actor.components.push(starter.actors[0].components.find((c) => c.component === "Body")),
    ({ actor, c }) => actor.components.push({ component: "Collider", collider: c }),
    ({ body }) => (body.mass = { mode: "Explicit", mass: 0 }),
    ({ body }) => (body.collision_detection = "ContinuousDynamic"),
    ({ body }) => (body.constraints.freeze_position[2] = true),
    ({ body }) => (body.max_linear_velocity = 0),
    ({ body }) => (body.solver_iterations = 1000),
    ({ c }) => (c.center[2] = 1),
    ({ c }) => (c.enabled = false),
    ({ c }) => (c.legacy_mask = 256),
    ({ c }) => (c.contact_offset = 1),
    ({ c }) => (c.material = { kind: "Asset", id: "x" }),
    ({ c }) => (c.material_overrides = { bounciness: 1 }),
    ({ c }) =>
      (c.geometry = {
        kind: "Shape",
        shape: {
          kind: "Polygon",
          points: [
            [0, 0],
            [2, 2],
            [0, 2],
            [2, 0],
          ],
        },
      }),
    ({ c }) => (c.geometry = { kind: "Shape", shape: { kind: "Edge", a: [0, 0], b: [0, 0] } }),
    ({ c }) =>
      (c.geometry = {
        kind: "Shape",
        shape: { kind: "Chain", closed: false, points: Array.from({ length: 65 }, (_, i) => [i, i]) },
      }),
    ({ c }) => (c.geometry = { kind: "Shape", shape: { kind: "Rect", size: [50, -1] } }),
    ({ c }) => (c.geometry = { kind: "Shape", shape: { kind: "Circle", radius: 0 } }),
  ]) {
    const example = fixture(false);
    mutate(example);
    assert.throws(() => validateProject(example.p, { publish: true }), String(mutate));
  }
});
