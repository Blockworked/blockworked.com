import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { reimport } from "../public/asset-folders.js";
import { saveMaterial } from "../public/materials.js";
import { imagePixels, library, pack, unpack } from "../public/model-data.js";
import { addNormal } from "../public/normals.js";
import { start3D } from "../public/scene.js";
import { defaults } from "../public/surface-defaults.js";
import starter from "../src/starter.json" with { type: "json" };
import { tileSheets } from "../src/tilemap3d.js";
import { validateProject } from "../src/validate.js";

const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
const ramp = new Uint8Array([0, 0, 0, 255, 127, 127, 127, 255, 255, 255, 255, 255]);
const source = "image-" + "a".repeat(32);
const folder = "folder-" + "b".repeat(32);

function create() {
  const p = start3D(structuredClone(starter));
  p.scenes[0].actors = p.actors;
  const entries = library(p, true);
  entries[folder] = { name: "Art" };
  entries[source] = { name: "Ramp", width: 3, height: 1, pixels: pack(ramp), folder };
  return p;
}

test(
  "GPUI bake and draggable light use desktop tangent space and reject malformed images",
  {
    skip: !existsSync(bundle),
  },
  async (t) => {
    const api = await import("../public/blockloom_web.js");
    globalThis.document = { getElementById: () => null };
    t.after(() => delete globalThis.document);
    await api.default({ module_or_path: gunzipSync(readFileSync(bundle)) });
    const map = api.bakeNormalMap(3, 1, ramp, 4);
    t.after(() => map.free());
    assert.deepEqual([map.width, map.height], [160, 53]);
    assert.deepEqual([...map.pixels().slice(4, 8)], [4, 128, 158, 255]);
    assert.ok(map.previewNormalMap(0, 0.5)[32] > map.previewNormalMap(1, 0.5)[32]);
    const flat = api.bakeNormalMap(1, 3, ramp, 0);
    t.after(() => flat.free());
    assert.deepEqual([...flat.pixels().slice(4, 8)], [128, 128, 255, 255]);
    const wide = api.bakeNormalMap(8192, 1, new Uint8Array(8192 * 4), 1);
    assert.equal(wide.pixels().length, 8192 * 4);
    wide.free();
    assert.throws(() => api.bakeNormalMap(8193, 1, new Uint8Array(8193 * 4), 4));
    // A vertical slope must remain continuous where the wasm scratch bands join.
    const width = 2048,
      height = 256;
    const rgba = new Uint8Array(width * height * 4);
    for (let j = 0; j < height; j++) {
      for (let i = j * width * 4; i < (j + 1) * width * 4; i += 4) {
        rgba[i] = rgba[i + 1] = rgba[i + 2] = j;
        rgba[i + 3] = 255;
      }
    }
    const gradient = api.bakeNormalMap(width, height, rgba, 4);
    const rendered = gradient.pixels();
    gradient.free();
    for (let j = 1; j < height - 1; j++) {
      const i = j * width * 4;
      assert.equal(rendered[i + 1], rendered[width * 4 + 1]);
    }
    const p = create();
    library(p)[source] = { name: "Slope", width, height, pixels: imagePixels(rgba, width, height) };
    const baked = addNormal(p, source, rendered);
    validateProject(p, { publish: true });
    assert.deepEqual(unpack(library(p)[baked].pixels, Uint8Array), rendered);
    for (const strength of [-1, 33, NaN]) assert.throws(() => api.bakeNormalMap(3, 1, ramp, strength));
    for (const size of [
      [0, 1],
      [2, 2],
      [8193, 1],
      [8192, 2049],
    ])
      assert.throws(() => api.bakeNormalMap(...size, ramp, 4));
  },
);

test("Bakes stay beside their source and reimport updates linked and saved materials", () => {
  const p = create();
  const saved = library(p);
  const first = addNormal(p, source, ramp);
  const second = addNormal(p, source, ramp);
  assert.equal(saved[first].name, "Ramp_n");
  assert.equal(saved[second].name, "Ramp_n_2");
  assert.equal(saved[first].folder, folder);
  const part = structuredClone(defaults.Material);
  part.material.normal_texture = first;
  p.actors[0].components.push(part);
  const id = saveMaterial(p, p.actors[0], "Metal");
  validateProject(p, { publish: true });
  const replacement = "image-" + "e".repeat(32);
  reimport(p, { id: first, ...saved[first] }, { id: replacement, data: { ...saved[first] } });
  validateProject(p, { publish: true });
  assert.equal(saved[id].material.material.normal_texture, replacement);
  const material = p.actors[0].components.find((c) => c.component === "Material").material;
  assert.equal(material.normal_texture, replacement);
  for (const bad of ["https://invalid.test/normal.png", folder, first]) {
    material.normal_texture = saved[id].material.material.normal_texture = bad;
    assert.throws(() => validateProject(p, { publish: true }));
  }
});

test("A bake cannot exceed the shared image budget or replace a file", () => {
  const p = create();
  const saved = library(p);
  saved["image-" + "1".repeat(32)] = { ...saved[source] };
  saved[source] = { ...saved[source], width: 4096, height: 4096 };
  const original = structuredClone(saved);
  assert.throws(
    () => addNormal(p, source, () => assert.fail("A rejected bake should not copy its pixels")),
    /33,554,432 pixels/,
  );
  assert.deepEqual(saved, original);
});

test("Normal textures are shared, linear and isolated from the color tile cache", () => {
  const p = create();
  const cache = tileSheets();
  const normal = cache.normal(source, p.plugin_resources, false);
  assert.equal(normal.colorSpace, "");
  assert.equal(normal.repeat.y, -1);
  assert.equal(normal, cache.normal(source, structuredClone(p.plugin_resources), false));
  assert.notEqual(normal, cache.normal(source, p.plugin_resources, true));
  assert.notEqual(normal, cache.texture({ tileset: source }, p.plugin_resources));
  let disposed = false;
  normal.addEventListener("dispose", () => (disposed = true));
  cache.prune();
  assert.equal(disposed, false);
  cache.prune();
  assert.equal(disposed, true);
});
