import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { makePrefab, instantiatePrefab } from "../public/prefab.js";
import { library } from "../public/model-data.js";
import { inventory, applyAsset } from "../public/assets.js";
import { reimport } from "../public/asset-folders.js";
import { convertBody } from "../public/body-data.js";
import { defaults } from "../public/surface-defaults.js";
import { start3D } from "../public/scene.js";
import { saveMaterial, markMaterial } from "../public/materials.js";
import { validateProject } from "../src/validate.js";
import starter from "../src/starter.json" with { type: "json" };

const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
const wasm = { skip: !existsSync(bundle) && "Build the browser editor to test native prefab actions" };
async function native() {
  const api = await import("../public/blockloom_web.js");
  await api.default({ module_or_path: gunzipSync(readFileSync(bundle)) });
  return (project, actor, action, property = "") =>
    JSON.parse(api.edit_prefab(JSON.stringify(project), actor.id, action, property));
}
const part = (actor, tag) => actor.components.find((c) => c.component === tag);
const color = (actor) => part(actor, "Look").visual.color;
const draft = (threeD = false) => {
  const project = threeD ? start3D(structuredClone(starter)) : structuredClone(starter);
  project.scenes[0].actors = project.actors;
  return { project, selected_actor: project.actors[0].id };
};

test("portable prefab references protect both the source actor's assets and all instances", () => {
  const d = draft();
  const { project } = d;
  const id = "image-" + "a".repeat(32);
  const updated = "image-" + "b".repeat(32);
  const asset = { name: "Rain", width: 1, height: 1, pixels: ["ffffffff"] };
  library(project, true)[id] = asset;
  const first = project.actors[0];
  part(first, "Look").visual = { shape: "Image", path: id, size: [1, 1] };
  const key = makePrefab(d);
  const copy = instantiatePrefab(d, key);
  const source = library(project)[key].prefab;
  assert.equal(copy.name, "Player 2");
  assert.notEqual(copy.id, first.id);
  assert.notDeepEqual(part(first, "Place"), part(copy, "Place"));
  assert.equal(inventory(project).get(key).uses, 2);
  assert.equal(inventory(project).get(id).uses, 3);
  assert.ok(
    inventory(project)
      .get(id)
      .refs.some((ref) => ref.asset === key),
  );
  reimport(project, { ...asset, id }, { id: updated, data: { ...asset } });
  for (const actor of [source, first, copy]) assert.equal(part(actor, "Look").visual.path, updated);
  validateProject(project, { publish: true });
});

test("prefab sources cannot smuggle links, nested instances or unsupported actors", () => {
  for (const breakSource of [
    (item) => item.prefab.components.push({ component: "Prefab", prefab: {} }),
    (item) => item.prefab.components.push({ component: "Script", path: "bad" }),
    (item) => item.prefab.strands.push({ id: "wrong" }),
    (item) => (item.prefab.name = "https://invalid"),
    (item) =>
      (item.prefab.components.find((c) => c.component === "Look").visual = {
        shape: "Image",
        path: "image-" + "b".repeat(32),
        size: [2, 2],
      }),
    (item, link) => (link.source.path = "prefab-" + "b".repeat(32)),
    (item, link) => (link.source.id = "extra"),
    (item, link) => (link.overrides = ["Place.placement"]),
    (item, link) => (link.overrides = ["Look.visual", "Look.visual"]),
    (item, link) => (link.overrides = ["__proto__.pollute"]),
  ]) {
    const d = draft();
    const key = makePrefab(d);
    breakSource(library(d.project)[key], part(d.project.actors[0], "Prefab").prefab);
    assert.throws(() => validateProject(d.project, { publish: true }));
  }
  const d = draft();
  d.project.actors[0].components.push({ component: "Joint", joint: { target: d.project.actors[1].id } });
  assert.throws(() => makePrefab(d), /joint/);
});

test(
  "native Apply propagates across scenes while preserving local placement, name and physics ids",
  wasm,
  async () => {
    const edit = await native();
    const d = draft();
    const { project } = d;
    const a = project.actors[0];
    convertBody(a, false);
    const key = makePrefab(d);
    const b = instantiatePrefab(d, key);
    const c = instantiatePrefab(d, key);
    project.actors.pop();
    project.scenes.push({
      ...structuredClone(project.scenes[0]),
      name: "Night",
      id: "night",
      path: "assets/scenes/Night.blockscene",
      actors: [c],
    });
    const ids = [a, b, c].map((actor) => part(actor, "Collider").collider.id);
    assert.equal(new Set(ids).size, 3);
    part(b, "Render").layer = 3;
    part(c, "Look").visual.color = "#CCCCCC";
    part(a, "Look").visual.color = "#123456";
    part(a, "Collider").collider.name = "Bumper";
    part(a, "Place").placement.position[0] = 400;
    a.name = "Press";
    const saved = edit(project, a, "apply");
    const [root, , other] = saved.actors;
    const remote = saved.scenes[1].actors[0];
    const source = library(saved)[key].prefab;
    assert.equal(source.name, "Player");
    assert.equal(part(source, "Place").placement.position[0], 0);
    assert.equal(part(root, "Place").placement.position[0], 400);
    assert.equal(color(other), "#123456");
    assert.equal(color(remote), "#CCCCCC");
    assert.deepEqual(part(remote, "Prefab").prefab.overrides, ["Look.visual"]);
    assert.equal(part(other, "Render").layer, 3);
    assert.deepEqual(part(other, "Prefab").prefab.overrides, ["Render.layer"]);
    assert.deepEqual(
      [root, other, remote].map((actor) => part(actor, "Collider").collider.id),
      ids,
    );
    assert.equal(part(remote, "Collider").collider.name, "Bumper");
    validateProject(saved, { publish: true });
    assert.throws(() => edit(saved, other, "revert", "strands"), /Override/);
    part(other, "Look").visual.color = "#777777";
    saved.scenes[0].actors = saved.actors;
    const reverted = edit(saved, other, "revert", "Render.layer");
    assert.equal(part(reverted.actors[2], "Render").layer, 0);
    assert.equal(color(reverted.actors[2]), "#777777");
    assert.deepEqual(part(reverted.actors[2], "Prefab").prefab.overrides, ["Look.visual"]);
    const all = edit(reverted, other, "revert");
    assert.equal(color(all.actors[2]), "#123456");
    assert.equal(part(all.actors[2], "Prefab").prefab.overrides, undefined);
    validateProject(all, { publish: true });
  },
);

test("reverting a material also reverts its link and override metadata", wasm, async () => {
  const edit = await native();
  const d = draft(true);
  const { project } = d;
  const a = project.actors[0];
  a.components.push(structuredClone(defaults.Material));
  saveMaterial(project, a, "Copper");
  const key = makePrefab(d);
  const b = instantiatePrefab(d, key);
  part(b, "Material").material.metallic = 0.5;
  markMaterial(project, b);
  const reverted = edit(project, b, "revert", "Material.material");
  assert.deepEqual(part(reverted.actors[2], "Material"), part(reverted.actors[0], "Material"));
  validateProject(reverted, { publish: true });
});

test(
  "mixed scenes keep rig, material, environment and prefab dimensions independent of selection",
  wasm,
  async () => {
    const { applyRig, readRig, linkRigs } = await import("../public/rig.js");
    const { signal } = await import("./rig-fixture.js");
    const { saveEnvironment } = await import("../public/director-links.js");
    const edit = await native();
    const d = draft();
    const { project } = d;
    const flat = project.scenes[0];
    const spatial = draft(true).project.scenes[0];
    Object.assign(spatial, { id: "gallery", name: "Gallery", path: "assets/scenes/Gallery.blockscene" });
    for (const a of spatial.actors) a.id = "gallery_" + a.id;
    project.scenes.push(spatial);
    const select = (scene) => {
      Object.assign(project, { active_scene: scene.id, world: scene.world, actors: scene.actors });
      d.selected_actor = scene.actors[0].id;
    };
    select(flat);
    const rig = "rig-" + "f".repeat(32);
    const entries = library(project, true);
    entries[rig] = await readRig(
      new File([JSON.stringify(signal)], "Signal.json"),
      "Signal",
      () => import("../public/blockloom_web.js"),
    );
    entries["image-" + "d".repeat(32)] = { name: "Lens", width: 1, height: 1, pixels: ["ffffffff"] };
    linkRigs(project);
    applyRig(d, flat.actors[0], { id: rig, ...entries[rig] });
    const flatPrefab = makePrefab(d);
    select(spatial);
    const lead = spatial.actors[0];
    lead.components.push(structuredClone(defaults.Material));
    saveMaterial(project, lead, "Copper");
    saveEnvironment(project, "Afternoon");
    const spatialPrefab = makePrefab(d);
    assert.throws(() => instantiatePrefab(d, flatPrefab), /2D scene/);
    const copy = instantiatePrefab(d, spatialPrefab);
    assert.equal(part(copy, "Look").visual.shape, "Sphere");
    validateProject(project, { publish: true });
    select(flat);
    assert.throws(() => instantiatePrefab(d, spatialPrefab), /3D scene/);
    const sprite = instantiatePrefab(d, flatPrefab);
    assert.equal(part(sprite, "Animation").animation.rig, rig);
    validateProject(project, { publish: true });
    part(sprite, "Prefab").prefab.source.path = spatialPrefab;
    assert.throws(() => validateProject(project), /dimension mismatch/);
    assert.throws(() => edit(project, sprite, "apply"), /dimension mismatch/);
    part(sprite, "Prefab").prefab.source.path = flatPrefab;
    project.scenes.pop();
    validateProject(project, { publish: true });
    entries[spatialPrefab].mode = "TwoD";
    assert.throws(() => validateProject(project));
  },
);

test("asset application rejects mismatched rigs, models, environments and generated materials before mutation", () => {
  const flat = draft(),
    spatial = draft(true);
  spatial.project.actors[0].components.push(structuredClone(defaults.Material));
  const generated = [...inventory(spatial.project).values()].find((item) => item.kind === "Material");
  assert.ok(generated.id.startsWith("material-"));
  const before = structuredClone(flat);
  for (const item of [generated, { model: {} }, { environment: {} }, { prefab: {}, mode: "ThreeD" }])
    assert.throws(() => applyAsset(flat, item), /3D scene/);
  assert.deepEqual(flat, before);
  assert.throws(() => applyAsset(spatial, { rig: {} }), /2D scene/);
});
