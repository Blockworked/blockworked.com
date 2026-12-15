import assert from "node:assert/strict";
import test from "node:test";
import { importGeometry } from "../src/model-import.js";
import { modelGeometry, animateModel } from "../src/model-geometry.js";
import { applyModel, pruneModels } from "../public/models.js";
import { start3D } from "../public/scene.js";
import { validateProject } from "../src/validate.js";
import { validateModels } from "../public/model-data.js";
import starter from "../src/starter.json" with { type: "json" };
import { cover3D } from "../src/cover3d.js";
import { triangleGLB } from "./model-fixture.js";

const text = (s) => new TextEncoder().encode(s).buffer;
async function create(name, bytes) {
  const project = start3D(structuredClone(starter));
  applyModel({ project, selected_actor: project.actors[0].id }, await importGeometry(name, bytes));
  const visual = project.actors[0].components[1].visual;
  validateModels(project);
  validateProject(project, { publish: true });
  return { project, visual, geometry: modelGeometry(visual, project.plugin_resources) };
}

test("OBJ import embeds triangulated geometry, no filenames or file references", async () => {
  const { project, visual, geometry } = await create(
    "private.obj",
    text("mtllib ignored.mtl\nv -1 0 0\nv 1 0 0\nv 1 2 0\nv -1 2 0\nf -4 -3 -2 -1"),
  );
  assert.deepEqual([...geometry.index.array], [0, 1, 2, 0, 2, 3]);
  assert.deepEqual(visual.scale, [2, 2, 0.01]);
  assert.doesNotMatch(JSON.stringify(project), /private|ignored/);
  const { polygons } = JSON.parse(cover3D(project));
  assert.equal(polygons.filter(([points]) => points.length === 3).length, 2);
  await assert.rejects(importGeometry("bad.obj", text("v 1 2 3\nf 1 2 3")));
  project.actors.shift();
  pruneModels(project);
  assert.equal(project.plugin_resources, undefined);
});

test("GLB import bakes skeletal animation, colors, normals and material factors into numeric samples", async () => {
  const { geometry, visual } = await create("triangle.glb", triangleGLB());
  const mesh = { geometry, material: {} };
  animateModel(mesh, visual, 1000);
  const start = geometry.attributes.position.getX(0);
  animateModel(mesh, visual, 1500);
  assert.ok(Math.abs(geometry.attributes.position.getX(0) - start - 0.25) < 0.002);
  assert.equal(geometry.attributes.normal.getZ(0), 1);
  assert.equal(geometry.attributes.color.getX(0), 1);
  assert.ok(Math.abs(geometry.userData.metalness - 0.3) < 0.01);
  assert.ok(Math.abs(geometry.userData.roughness - 0.65) < 0.01);
  assert.equal(geometry.userData.current.name, "Slide");
});

test("invalid meshes and external resources are rejected before loading or publishing", async () => {
  for (const edit of [
    (d) => (d.buffers[0].uri = "https://example.org/q"),
    (d) => (d.nodes[0].children = [0]),
    (d) => (d.accessors[0].count = 5000000),
    (d) => (d.extensions = {}),
  ])
    await assert.rejects(importGeometry("x.glb", triangleGLB(edit)));
  const { project, visual } = await create("q.glb", triangleGLB());
  for (const edit of [
    (m, r) => (r.plugin = "other"),
    (m, r) => (r.script = "a"),
    (m) => (m.indices = ["ffff00000000"]),
    (m) => (m.positions = ["01020"]),
    (m) => (m.positions = ["0".repeat(72)]),
    (m) => (m.clips[0].duration = 0),
    (m) => (m.clips[0].frames[0] = ["ffff"]),
    (m) => (m.texture = { url: "/external.png" }),
  ]) {
    const other = structuredClone(project),
      record = other.plugin_resources[0];
    edit(record.payload[visual.path], record);
    assert.throws(() => validateModels(other));
  }
  visual.path = "assets/x.glb";
  assert.throws(() => validateModels(project));
});

test("dense mesh covers use one bounded silhouette and preserve the opening tint", async () => {
  const { project, visual } = await create(
    "dense.obj",
    text("v -1 0 0\nv 1 0 0\nv 1 2 0\nv -1 2 0\n" + "f 1 2 3 4\n".repeat(100)),
  );
  visual.tint = "#FF0000";
  const { polygons } = JSON.parse(cover3D(project));
  assert.equal(polygons.length, 2);
  assert.ok(polygons.some(([points, color]) => points.length === 4 && /^#..0000$/.test(color)));
});
