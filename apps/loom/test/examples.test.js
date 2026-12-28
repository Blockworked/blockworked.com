import assert from "node:assert/strict";

import test from "node:test";

import { buildExample, examples } from "../src/examples.js";
import starter from "../src/starter.json" with { type: "json" };

import { usesTracing } from "../public/requirements.js";
import { validateProject } from "../src/validate.js";

test("examples make independent, editable projects with complete public covers", () => {
  const before = structuredClone(starter);
  const ids = new Set();
  for (const { id, title, description, kind } of examples) {
    const project = buildExample(id, starter);
    assert.match(id, /^[a-z0-9-]+$/);
    assert.ok(["game", "app"].includes(kind) && description.length > 0);
    assert.equal(project.name, title);
    assert.ok(project.actors[0].strands.length > 0);
    assert.equal(usesTracing(project), ["air-hockey", "cradle"].includes(id));
    assert.ok(project.actors.length <= 128);
    assert.ok(
      project.actors.every((actor) => {
        const camera = actor.components.some((c) => c.component === "Camera");
        return actor.components.some((c) => c.component === "Render" && c.visible === !camera);
      }),
    );
    validateProject(JSON.parse(JSON.stringify(project)), { publish: true });
    assert.ok(!ids.has(id));
    ids.add(id);
  }
  assert.equal(ids.size, 10);
  assert.equal(buildExample("missing", starter), null);
  assert.deepEqual(starter, before);
});

test("Crossing, Henhouse and Doorways share imported models and keep detailed covers on save", async () => {
  const { cover3D } = await import("../src/cover3d.js");
  for (const id of ["crossing", "henhouse", "doorways"]) {
    const project = buildExample(id, starter);
    const models = project.plugin_resources[0].payload;
    const visible = project.actors.filter((a) => a.components.some((c) => c.component === "Render" && c.visible));
    assert.ok(Object.keys(models).length < visible.length);
    for (const actor of visible) {
      const visual = actor.components.find((c) => c.component === "Look").visual;
      assert.equal(visual.shape, "Model", actor.name);
      assert.ok(models[visual.path]?.normals);
      assert.equal(models[visual.path].voxel, undefined);
    }
    const cover = cover3D(project);
    assert.equal(cover3D(JSON.parse(JSON.stringify(project))), cover);
    assert.ok(new Set(JSON.parse(cover).polygons.map(([, fill]) => fill)).size > 30);
  }
});

// The generated Wasm bundle is local to a built checkout. Exercise the actual
// block interpreter there rather than maintaining a second interpreter in JS.

test("the table does not cover any of the three gates in a shared Marble run preview", async () => {
  const { decode } = await import("fast-png");
  const { cover3D } = await import("../src/cover3d.js");
  const { coverPng } = await import("../src/preview.js");
  const png = decode(coverPng(cover3D(buildExample("marble-run", starter))));
  let gates = 0,
    lastRedRow = -10;
  for (let y = 0; y < png.height; y++) {
    let red = 0;
    for (let x = 0; x < png.width; x++) {
      const offset = (y * png.width + x) * png.channels;
      const [r, g, b] = png.palette ? png.palette[png.data[offset]] : png.data.subarray(offset, offset + 3);
      if (r > 160 && g < 130 && b < 100) red++;
    }
    // A gate can include alternating red and white sections.
    if (red > 80) {
      if (y - lastRedRow > 6) gates++;
      lastRedRow = y;
    }
  }
  assert.equal(gates, 3);
});

test("Doorways links the hall to this project's shaft and rejects invalid openings", () => {
  const project = buildExample("doorways", starter);
  const room = (name) =>
    project.actors.find((a) => a.name === name).components.find((c) => c.component === "Room").room;
  const hall = room("Hall");
  const shaft = project.actors.find((a) => a.name === "Shaft");
  const original = hall.doorway_3d;
  assert.equal(original.to, shaft.id);
  for (const invalid of [
    { to: project.actors.find((a) => a.name === "Hall").id },
    { to: project.actors.find((a) => a.name === "Crate").id },
    { to: "missing" },
    { face: "Diagonal" },
    { offset: [0] },
    { size: [-1, 2] },
    { extra: true },
  ]) {
    hall.doorway_3d = { ...original, ...invalid };
    assert.throws(() => validateProject(project, { publish: true }));
  }
  hall.doorway_3d = original;
  validateProject(project, { publish: true });
});
