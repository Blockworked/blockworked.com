import assert from "node:assert/strict";
import test from "node:test";
import starter from "../src/starter.json" with { type: "json" };
import { validateProject } from "../src/validate.js";

function stepped(rate) {
  const project = structuredClone(starter);
  project.world.fixed_rate = rate;
  project.scenes[0].world = project.world;
  return project;
}

test("A world's fixed step rate validates between 10 and 240 a second", () => {
  validateProject(stepped(30), { publish: true });
  validateProject(stepped(240), { publish: true });
  for (const rate of [5, 300, "60", null]) {
    assert.throws(
      () => validateProject(stepped(rate)),
      /fixed rate: use 10 to 240/,
    );
  }
});
