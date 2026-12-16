import assert from "node:assert/strict";
import test from "node:test";
import { validateProject } from "../src/validate.js";
import starter from "../src/starter.json" with { type: "json" };
import { start3D } from "../public/scene.js";
import { defaults } from "../public/surface-defaults.js";
import { library, pruneModels } from "../public/model-data.js";
import { graphFor, setGraph } from "../public/shader-graph.js";
import { makePrefab } from "../public/prefab.js";
import {
  applyMaterial,
  linkMaterial,
  materialFile,
  importMaterial,
  markMaterial,
  materialId,
  revertMaterial,
  saveMaterial,
  unlinkMaterial,
} from "../public/materials.js";

const part = (actor) => actor.components.find((c) => c.component === "Material");
const value = (actor) => part(actor).material;
const effect = { mode: "Pulse", speed: 1, strength: 0.75, color: "#abcdef", source: "" };

function shared() {
  const project = start3D(structuredClone(starter));
  project.scenes[0].actors = project.actors;
  const [a, b] = project.actors;
  a.components.push(structuredClone(defaults.Material));
  value(a).shader = structuredClone(effect);
  const id = saveMaterial(project, a, "Copper");
  linkMaterial(project, b, id);
  return { project, a, b, id, asset: library(project)[id] };
}

test("linked material updates follow all scenes and preserve local shader and surface edits", () => {
  const { project, a, b, id, asset } = shared();
  const scene = structuredClone(project.scenes[0]);
  const other = scene.actors[0];
  other.id = "far";
  Object.assign(scene, { id: "far", path: "assets/scenes/Far.blockscene", name: "Far", actors: [other] });
  project.scenes.push(scene);
  value(b).shader.speed = 3;
  value(b).roughness = 0.125;
  markMaterial(project, b);
  assert.deepEqual(part(b).source.overrides, ["roughness", "shader.speed"]);
  assert.equal(value(a).roughness, 0.6);
  value(a).shader.speed = 5;
  value(a).shader.color = "#ff0000";
  value(a).roughness = 0.75;
  markMaterial(project, a);
  assert.equal(asset.material.material.roughness, 0.6);
  applyMaterial(project, a);
  assert.equal(materialId(part(a)), id);
  assert.deepEqual(value(other), value(a));
  assert.deepEqual(asset.material.material, value(a));
  assert.equal(value(b).roughness, 0.125);
  assert.equal(value(b).shader.color, "#ff0000");
  assert.equal(value(b).shader.speed, 3);
  validateProject(project, { publish: true });
  revertMaterial(project, b, "shader.speed");
  assert.equal(value(b).shader.speed, 5);
  assert.deepEqual(part(b).source.overrides, ["roughness"]);
  revertMaterial(project, b);
  assert.deepEqual(part(b), part(a));
  unlinkMaterial(other);
  value(b).metallic = 0.75;
  markMaterial(project, b);
  applyMaterial(project, b);
  assert.equal(value(a).metallic, 0.75);
  assert.equal(value(other).metallic, 0);
  validateProject(project, { publish: true });
});

test("turning off an effect preserves complete overridden shaders until reverted", () => {
  const { project, a, b } = shared();
  value(b).shader.speed = 4;
  markMaterial(project, b);
  value(a).shader = null;
  markMaterial(project, a);
  applyMaterial(project, a);
  assert.deepEqual(value(b).shader, { ...effect, speed: 4 });
  assert.deepEqual(part(b).source.overrides, ["shader"]);
  validateProject(project, { publish: true });
  revertMaterial(project, b, "shader");
  assert.equal(value(b).shader, null);
  assert.equal(part(b).source.overrides, undefined);
  value(b).metallic = 0.5;
  markMaterial(project, b);
  value(b).metallic = 0;
  markMaterial(project, b);
  assert.equal(part(b).source.overrides, undefined);
});

test("an unattached material retains and validates its graph for later use", () => {
  const { project, a, b, id, asset } = shared();
  setGraph(project, value(a), { nodes: [{ node: "Base" }], output: 0 });
  markMaterial(project, a);
  applyMaterial(project, a);
  const source = value(a).shader.source;
  for (const actor of [a, b]) actor.components = actor.components.filter((c) => c.component !== "Material");
  pruneModels(project);
  assert.ok(graphFor(project.plugin_resources, source));
  validateProject(project, { publish: true });
  linkMaterial(project, b, id);
  assert.equal(value(b).shader.source, source);
  assert.notEqual(asset.material.material, value(b));
  unlinkMaterial(b);
  asset.material.material.shader.source = "graph-" + "0".repeat(32);
  assert.throws(() => validateProject(project));
});

test("updating the material also updates the prefab source while preserving its overrides", () => {
  const { project, a, b } = shared();
  value(b).roughness = 0.2;
  markMaterial(project, b);
  const key = makePrefab({ project, selected_actor: b.id });
  value(a).metallic = 0.6;
  markMaterial(project, a);
  applyMaterial(project, a);
  assert.deepEqual(part(library(project)[key].prefab), part(b));
  assert.equal(value(b).metallic, 0.6);
  assert.equal(value(b).roughness, 0.2);
});

test("project validator rejects malformed assets, dangling links and unsupported overrides", () => {
  const { project } = shared();
  validateProject(project, { publish: true });
  for (const edit of [
    ({ b }) => (part(b).source.source.path = "../bad.blockmaterial"),
    ({ b }) => (part(b).source.source.id = "extra"),
    ({ b }) => (part(b).source.overrides = ["shader.missing"]),
    ({ b }) => (part(b).source.overrides = ["shader", "shader.speed"]),
    ({ b }) => (part(b).source.overrides = ["roughness", "roughness"]),
    ({ b }) => (part(b).source.overrides = ["__proto__.bad"]),
    ({ b }) => (value(b).metallic = 0.9),
    ({ asset }) => (asset.material.material.roughness = 3),
    ({ asset }) => (asset.material.material.normal_texture = "image-" + "b".repeat(32)),
    ({ asset }) => (asset.material.material.shader.code = "custom"),
    ({ asset, b }) => (asset.material.source = part(b).source),
    ({ asset }) => (asset.color = "red"),
    ({ project }) => delete project.plugin_resources,
  ]) {
    const item = shared();
    edit(item);
    assert.throws(() => validateProject(item.project));
  }
});

test("desktop material round trips preserve built-in effects and reject external dependencies", async () => {
  const { project, a, b } = shared();
  const doc = materialFile(value(a));
  const file = (content) => new File([JSON.stringify(content)], "Example.blockmaterial");
  const { id, data } = await importMaterial(file(doc), "Example");
  library(project)[id] = data;
  linkMaterial(project, b, id);
  assert.deepEqual(materialFile(value(b)), doc);
  assert.deepEqual(doc, { type: "material", format: 1, material: value(a) });
  validateProject(project, { publish: true });
  const basic = await importMaterial(file({ ...doc, material: { shader: { mode: "Wave" } } }), "Basic");
  assert.equal(basic.data.material.material.shader.mode, "Wave");
  assert.equal(basic.data.material.material.roughness, 0.6);
  for (const invalid of [
    { ...doc, format: 2 },
    { ...doc, type: "model" },
    { ...doc, extra: 1 },
    { ...doc, material: { shader: { source: "graph-" + "1".repeat(32) } } },
    { ...doc, material: { shader: { source: "private.wesl" } } },
    { ...doc, material: { normal_texture: "image-" + "1".repeat(32) } },
    { ...doc, material: { roughness_texture: "texture.png" } },
    { ...doc, material: { shader: false } },
    { ...doc, material: { metallic: 2 } },
    { ...doc, material: { shader: { code: "raw" } } },
  ])
    await assert.rejects(importMaterial(file(invalid), "Invalid"));
  await assert.rejects(importMaterial(new File([" ".repeat(65537)], "Huge.blockmaterial"), "Huge"), /64 KiB/);
});
