import assert from "node:assert/strict";
import test from "node:test";
import { Batch, flashed } from "../public/gpu.js";
import { lightningFlash } from "../public/player.js";
import starter from "../src/starter.json" with { type: "json" };
import { validateProject } from "../src/validate.js";

const encode = (v) =>
  v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;

test("a lightning flash washes the 2D background towards its color in linear light", () => {
  assert.deepEqual(flashed([0.2, 0.3, 0.4], null), [0.2, 0.3, 0.4]);
  // Full flash at desktop's default pulse: 60% of the way, in linear light.
  const full = flashed([0, 0, 0], [1, 6, "#FFFFFF"]);
  for (const v of full) assert.ok(Math.abs(v - encode(0.6)) < 1e-9, String(v));
  // A softer pulse washes in proportion, and a stronger one no further.
  assert.ok(
    Math.abs(flashed([0, 0, 0], [1, 3, "#FFFFFF"])[0] - encode(0.3)) < 1e-9,
  );
  assert.deepEqual(flashed([0, 0, 0], [1, 60, "#FFFFFF"]), full);
  // Washing towards the background's own color leaves it as it was.
  const same = flashed([1, 0, 0], [0.5, 6, "#FF0000"]);
  assert.ok(
    same.every((v, i) => Math.abs(v - [1, 0, 0][i]) < 1e-9),
    String(same),
  );
  const batch = new Batch();
  batch.fill(
    {
      actors: [],
      world: { background: "#000000" },
      plugin_resources: [],
      flash: [1, 6, "#FFFFFF"],
    },
    {},
    800,
    600,
  );
  assert.deepEqual(batch.background, full);
  batch.fill(
    { actors: [], world: { background: "#000000" }, plugin_resources: [] },
    {},
    800,
    600,
  );
  assert.deepEqual(batch.background, [0, 0, 0]);
});

test("the player takes only a well-formed lightning flash", () => {
  assert.deepEqual(lightningFlash('[0.5,6,"#D8E4FF"]'), [0.5, 6, "#D8E4FF"]);
  assert.equal(lightningFlash('[0,6,"#D8E4FF"]'), null);
  for (const bad of [
    '[1.5,6,"#D8E4FF"]',
    '[1,-1,"#D8E4FF"]',
    '[1,6,"red"]',
    "[1,6]",
    "{}",
    7,
  ])
    assert.equal(lightningFlash(bad), undefined, String(bad));
});

function stormy(mode = "TwoD") {
  const project = structuredClone(starter);
  project.world.mode = mode;
  Object.assign(project.world.lightning, {
    storm: true,
    rate: 30,
    seed: 7,
    region_min: [-400, 0, 0],
    region_max: [400, 300, 0],
  });
  project.scenes[0].actors = project.actors;
  project.scenes[0].world = project.world;
  return project;
}

test("2D worlds publish their lightning with the built-in thunder", () => {
  validateProject(stormy(), { publish: true });
  const custom = stormy();
  custom.world.lightning.thunder_sound = "sounds/boom.ogg";
  assert.throws(() => validateProject(custom), /built-in thunder/);
  const backwards = stormy();
  backwards.world.lightning.region_min[0] = 500;
  assert.throws(() => validateProject(backwards), /keep min below max/);
  const extra = stormy();
  extra.world.lightning.bolt = true;
  assert.throws(() => validateProject(extra));
});
