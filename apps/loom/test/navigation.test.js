import assert from "node:assert/strict";
import test from "node:test";
import starter from "../src/starter.json" with { type: "json" };
import { validateProject } from "../src/validate.js";

function routed(edit) {
  const project = structuredClone(starter);
  edit(project.world.navigation);
  project.scenes[0].world = project.world;
  return project;
}

test("Navigation areas and links validate for the navmesh", () => {
  validateProject(
    routed((n) => {
      n.areas.push({ center: [0, 0], size: [200, 100], cost: 3, layers: 0 });
      n.links.push({
        from: [400, 400],
        to: [410, 1],
        bidirectional: true,
        cost: 1,
        layers: 2,
      });
    }),
    { publish: true },
  );
  assert.throws(() =>
    validateProject(
      routed((n) =>
        n.links.push({
          from: [0, 0],
          to: [1, 1],
          bidirectional: true,
          cost: -1,
          layers: 0,
        }),
      ),
    ),
  );
  assert.throws(() =>
    validateProject(
      routed((n) =>
        n.areas.push({ center: [0, 0], size: [-1, 1], cost: 1, layers: 0 }),
      ),
    ),
  );
  assert.throws(() => validateProject(routed((n) => (n.extra = []))));
});
