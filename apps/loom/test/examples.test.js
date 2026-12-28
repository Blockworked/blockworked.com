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
      project.actors.every((actor) => actor.components.some((c) => c.component === "Render" && c.visible)),
    );
    validateProject(JSON.parse(JSON.stringify(project)), { publish: true });
    assert.ok(!ids.has(id));
    ids.add(id);
  }
  assert.equal(ids.size, 9);
  assert.equal(buildExample("missing", starter), null);
  assert.deepEqual(starter, before);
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
    // Each red bar has a thin ivory highlight.
    if (red > 80) {
      if (y - lastRedRow > 6) gates++;
      lastRedRow = y;
    }
  }
  assert.equal(gates, 3);
});
