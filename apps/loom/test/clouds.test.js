import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { cloudLayer, paintedClouds, pruneClouds, side, writeCloud } from "../public/cloud-data.js";
import { coverage, flowMap } from "../public/cloud-image.js";
import { library } from "../public/model-data.js";
import { reimport } from "../public/asset-folders.js";
import { playbackScenes } from "../public/playback.js";
import { start3D } from "../public/scene.js";
import { validateProject } from "../src/validate.js";
import starter from "../src/starter.json" with { type: "json" };

function sample() {
  const project = start3D(structuredClone(starter));
  project.scenes[0].actors = project.actors;
  project.world.cloud_layers.push(cloudLayer());
  return project;
}
const validate = (p) => validateProject(p, { publish: true });

test("Cloud coverage is portable across scene copies, bounded and checked before publishing", () => {
  const p = sample();
  const layer = p.world.cloud_layers[0];
  const data = coverage(layer);
  assert.deepEqual(data, coverage(layer));
  assert.notDeepEqual(data, coverage(cloudLayer(1)));
  writeCloud(p, layer, data);
  validate(p);
  assert.deepEqual(coverage(layer, p.plugin_resources), data);
  const first = layer.coverage_texture;
  const other = structuredClone(p.scenes[0]);
  other.id += "2";
  other.actors.forEach((a) => (a.id += "2"));
  other.name = "Night";
  other.path = "assets/scenes/Night.blockscene";
  p.scenes.push(other);
  writeCloud(p, layer, data.fill(255));
  pruneClouds(p);
  assert.equal(Object.keys(paintedClouds(p.plugin_resources)).length, 2);
  validate(p);
  p.scenes.pop();
  pruneClouds(p);
  assert.equal(paintedClouds(p.plugin_resources)[first], undefined);
  for (let i = 1; i < 4; i++) {
    const next = cloudLayer(i);
    p.world.cloud_layers.push(next);
    writeCloud(p, next, data);
  }
  validate(p);
  p.world.cloud_layers.push(cloudLayer());
  assert.throws(() => validate(p));
  p.world.cloud_layers.length = 1;
  pruneClouds(p);
  for (const invalid of [
    { opacity: 1.01 },
    { wind: -1 },
    { octaves: 3.5 },
    { coverage_texture: "other.png" },
    { name: 1 },
    { flow_map: "https://example.com" },
    { horizon_fade: [5, 20] },
    { script: "x" },
    { spin: 361 },
  ]) {
    const copy = structuredClone(p);
    Object.assign(copy.world.cloud_layers[0], invalid);
    assert.throws(() => validate(copy));
  }
  paintedClouds(p.plugin_resources)[layer.coverage_texture][0] = "abc";
  assert.throws(() => validate(p));
  p.world.cloud_layers = [];
  pruneClouds(p);
  assert.equal(p.plugin_resources, undefined);
  validate(p);
});

test("Coverage luma and flow use project images and track reimports", () => {
  const p = sample();
  const layer = p.world.cloud_layers[0];
  const id = "image-" + "a".repeat(32);
  const source = { name: "Cloud", width: 1, height: 1, pixels: ["ff0000ff"] };
  library(p, true)[id] = source;
  layer.coverage_texture = layer.flow_map = id;
  validate(p);
  assert.equal(coverage(layer, p.plugin_resources)[0], 54);
  assert.deepEqual([...flowMap(layer, p.plugin_resources).slice(0, 2)], [255, 0]);
  const replacement = "image-" + "b".repeat(32);
  reimport(p, { ...source, id }, { id: replacement, data: { ...source, pixels: ["00ff00ff"] } });
  assert.equal(layer.coverage_texture, replacement);
  assert.equal(layer.flow_map, replacement);
  validate(p);
  assert.equal(coverage(layer, p.plugin_resources)[0], 182);
});

const path = new URL("../public/blockloom_web.bin", import.meta.url);
test(
  "Native cloud brushes wrap at borders and SetCloudLayer controls the correct live layer",
  { skip: !existsSync(path) },
  async (t) => {
    globalThis.document = { getElementById: () => null };
    t.after(() => delete globalThis.document);
    const wasm = await import("../public/blockloom_web.js");
    await wasm.default({ module_or_path: gunzipSync(readFileSync(path)) });
    const bytes = new Uint8Array(side * side);
    const brush = (tool) => JSON.stringify({ tool, radius: 0.05, strength: 1, falloff: 0 });
    wasm.paint_cloud(bytes, brush("Cloud"), -1, -1, 0, 0);
    assert.equal(bytes[0], 255);
    assert.equal(bytes.at(-1), 255);
    wasm.paint_cloud(bytes, brush("Blur"), 0, 0, 0.1, 0);
    assert.ok(bytes.some((n) => n > 0 && n < 255));
    wasm.paint_cloud(bytes, brush("Advect"), 0, 0, 0.25, 0);
    assert.ok(bytes[75] > 0);
    wasm.paint_cloud(bytes, brush("Eraser"), -1, -1, 0, 0);
    assert.equal(bytes[0], 0);
    assert.throws(() => wasm.paint_cloud(bytes, brush("Cloud"), 0, 0, 1e20, 0));
    const p = sample();
    const num = (value) => ({ kind: "Number", value });
    const action = { type: "SetCloudLayer", layer: num(2), property: "Coverage", value: num(3) };
    p.actors[0].strands = [
      {
        id: "script",
        x: 0,
        y: 0,
        instructions: [
          { id: "a", kind: { type: "WhenStarted" } },
          { id: "b", kind: action },
        ],
      },
    ];
    p.world.cloud_layers.push(cloudLayer(1));
    writeCloud(p, p.world.cloud_layers[0], bytes);
    validate(p);
    const vm = new wasm.Preview(JSON.stringify(p));
    t.after(() => vm.free());
    const scene = playbackScenes(p);
    scene.actors(0, vm.step(1 / 60, "[]"), vm.environment());
    assert.equal(p.world.cloud_layers[1].coverage, 0.5);
    assert.equal(scene.scenes[0].world.cloud_layers[0].coverage, 0.5);
    assert.equal(scene.scenes[0].world.cloud_layers[1].coverage, 1);
  },
);

test("Authored cloud weather round-trips within the desktop's ranges", () => {
  const p = sample();
  const clouds = p.world.clouds;
  Object.assign(clouds, { enabled: true, coverage: 0.7, top: 5000, quality: "Medium" });
  validate(p);
  for (const bad of [
    { coverage: 2 },
    { top: clouds.bottom },
    { quality: "Max" },
    { shape_volume: "shape" },
    { shear: [0] },
    { extra: 1 },
  ]) {
    const copy = structuredClone(p);
    Object.assign(copy.world.clouds, bad);
    assert.throws(() => validate(copy), /cloud weather/, JSON.stringify(bad));
  }
  // 2D worlds keep the starter's weather.
  const flat = structuredClone(starter);
  flat.scenes[0].world.clouds.enabled = true;
  flat.world = flat.scenes[0].world;
  assert.throws(() => validate(flat));
});
