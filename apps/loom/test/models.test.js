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
    (d) => (d.extensions = { EXT_mesh_gpu_instancing: {} }),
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
    (m) => (m.skeleton.parents[0] = 0),
    (m) => (m.skeleton.weights[0] = "ff" + m.skeleton.weights[0].slice(2)),
    (m) => (m.skeleton.weights[0] = "00".repeat(24)),
    (m) => (m.skeleton.bind[0][1] = Infinity),
    (m) => m.skeleton.poses[0].pop(),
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

test("A model pose blends local clip times and samples the end of one-shot clips", async () => {
  const { geometry, visual } = await create("Slide.glb", triangleGLB());
  const mesh = { geometry, material: {} };
  const x = (pose) => {
    animateModel(mesh, visual, 0, pose);
    return geometry.attributes.position.getX(0);
  };
  const first = x([["Slide", 0, 1]]);
  const last = x([["Slide", 1, 1]]);
  assert.ok(Math.abs(last - first - 0.5) < 0.001);
  assert.equal(
    x([
      ["Slide", 0, 0.75],
      ["Slide", 1, 0.25],
    ]),
    first + 0.125,
  );
  assert.equal(
    x([
      ["Slide", 1, 0.25],
      ["Slide", 0, 0.75],
    ]),
    first + 0.125,
  );
});

test("The native motor blend drives model playback and room samples stay bounded", async (t) => {
  const { existsSync, readFileSync } = await import("node:fs");
  const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
  if (!existsSync(bundle)) return t.skip("Build the web editor first");
  const { gunzipSync } = await import("node:zlib");
  globalThis.document = { getElementById: () => null };
  t.after(() => delete globalThis.document);
  const wasm = await import("../public/blockloom_web.js");
  await wasm.default({ module_or_path: gunzipSync(readFileSync(bundle)) });
  const { validTransformTail } = await import("../public/scene-frame.js");
  const { project } = await create(
    "Motor.glb",
    triangleGLB((doc) => {
      doc.animations = ["Idle", "Run"].map((name) => ({ ...doc.animations[0], name }));
    }),
  );
  const animation = JSON.parse(
    wasm.model_states(JSON.stringify(["Idle", "Run"].map((name) => ({ name, seconds: 1 }))), 5, 8),
  );
  assert.equal(animation.initial, "Locomotion");
  const actor = project.actors[0];
  actor.components.push({ component: "Animation", animation });
  const space = animation.states[0].blend;
  space.points[0].x = -8;
  validateProject(project, { publish: true });
  const vm = new wasm.Preview(JSON.stringify(project));
  t.after(() => vm.free());
  const pose = JSON.parse(vm.step(1 / 60, "[]"))[0].modelPose;
  assert.deepEqual(
    pose.map(([name, , w]) => [name, w]),
    [
      ["Idle", 0.5],
      ["Run", 0.5],
    ],
  );
  assert.ok(pose[0][1] > 0 && pose[0][1] === pose[1][1]);
  const row = Array(13).fill(0);
  assert.ok(
    validTransformTail(
      [
        ...row,
        [
          [0, 0.1, 0.5],
          [1, 0.1, 0.5],
        ],
      ],
      true,
    ),
  );
  for (const sample of [
    [16, 0, 1],
    [0, -1, 1],
    [0, 0, 1.1],
    ["clip", 0, 1],
    [1, 0, 1, "x"],
  ])
    assert.ok(!validTransformTail([...row, [sample]], true));
  animation.clips[0].seconds = 12;
  assert.throws(() => validateProject(project, { publish: true }));
});

test("room ragdolls relay bounded numeric poses and unit rotations only", async () => {
  const { validTransformTail } = await import("../public/scene-frame.js");
  const pose = [[0, 0, 1]],
    joint = [0, 0, 0, 0, 0, 0, 1];
  const row = [...Array(13).fill(0), pose, [1, pose, [joint, joint]]];
  assert.ok(validTransformTail(row, true));
  for (const edit of [
    (d) => d[2].push("external"),
    (d) => (d[2][0][6] = 0),
    (d) => (d[2] = Array(97).fill(joint)),
    (d) => (d[1][0][0] = 16),
    (d) => (d[0] = 1.2),
  ]) {
    const copy = structuredClone(row);
    edit(copy.at(-1));
    assert.equal(validTransformTail(copy, true), false);
  }
});

test("A model keeps up to 8 base color textures as layers picked per vertex", async () => {
  const { project, visual } = await create("q.glb", triangleGLB());
  const model = project.plugin_resources.find((r) => r.type_id === "Meshes").payload[visual.path];
  const vertices = model.positions.join("").length / 12;
  const hex = (bytes) => [bytes.map((b) => b.toString(16).padStart(2, "0")).join("")];
  const layers = (n, pick) => ({
    width: 1,
    height: 1,
    pixels: hex(Array.from({ length: n * 4 }, (_, i) => (i % 4 === 3 ? 255 : i * 20))),
    uv: hex(Array(vertices * 4).fill(0)),
    layer: hex(Array.from({ length: vertices }, (_, i) => pick(i))),
  });
  model.texture = layers(3, (i) => i % 3);
  validateModels(project);
  validateProject(project, { publish: true });
  const geometry = modelGeometry(visual, project.plugin_resources);
  assert.equal(geometry.userData.layers.image.depth, 3);
  assert.deepEqual([...geometry.attributes.layer.array], Array.from({ length: vertices }, (_, i) => i % 3));
  const mesh = { geometry, material: {} };
  animateModel(mesh, visual, 0);
  assert.ok(mesh.material.colorNode);
  for (const bad of [layers(3, () => 3), layers(1, () => 0), layers(10, () => 0)]) {
    model.texture = bad;
    assert.throws(() => validateModels(project), /Unsupported 3D model/);
  }
});

test("Rejected models name their reason, and shading-only extensions import", async () => {
  const reason = async (name, bytes, pattern) =>
    assert.rejects(importGeometry(name, bytes), (error) => (assert.match(error.message, pattern), true));
  await reason("x.glb", text('{"asset":{"version":"2.0"}}'), /not a \.gltf/);
  await reason(
    "x.glb",
    triangleGLB((d) => (d.extensionsRequired = ["KHR_draco_mesh_compression"])),
    /Draco/,
  );
  await reason(
    "x.glb",
    triangleGLB((d) => (d.extensionsRequired = ["KHR_mesh_quantization"])),
    /quantization/,
  );
  await reason("x.glb", triangleGLB((d) => (d.buffers[0].uri = "a.bin")), /separate files/);
  await reason("x.glb", triangleGLB((d) => (d.extensions = { EXT_mesh_gpu_instancing: {} })), /EXT_mesh_gpu_instancing/);
  await reason("x.png", text("png"), /GLB or OBJ/);
  let obj = "";
  for (let i = 0; i < 16001; i++) obj += `v ${i} 0 0\n`;
  await reason("x.obj", text(obj + "f 1 2 3\n"), /16,001/);
  await reason("x.obj", text("v 0 0 0\nv 1 0 0\nf 1 2 x"), /line 3/);
  const { visual, project } = await create(
    "gloss.glb",
    triangleGLB((d) => {
      d.extensionsUsed = ["KHR_materials_pbrSpecularGlossiness", "KHR_materials_emissive_strength"];
      d.extensionsRequired = ["KHR_materials_pbrSpecularGlossiness"];
      d.materials[0].extensions = {
        KHR_materials_pbrSpecularGlossiness: { diffuseFactor: [1, 0, 0, 1], glossinessFactor: 0.25 },
        KHR_materials_emissive_strength: { emissiveStrength: 2 },
      };
    }),
  );
  const model = project.plugin_resources[0].payload[visual.path];
  assert.equal(model.roughness, 191);
  assert.equal(model.colors[0].slice(0, 6), "ff0000");
});
