import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { start3D } from "../public/scene.js";
import { editCell, voxelModel } from "../public/voxel.js";
import { applyModel } from "../public/models.js";
import { unpack, validateModels, validateVoxel } from "../public/model-data.js";
import { validateProject } from "../src/validate.js";
import starter from "../src/starter.json" with { type: "json" };

const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
const flat = { side: 16, preset: "flat", seed: 3, edits: [] };
test("voxel tools select the correct side of a merged face and reject untrusted settings", () => {
  const hit = { point: [0, 0, 0], normal: [0, 1, 0] };
  const placed = editCell(flat, hit, "place", 2);
  assert.deepEqual(placed.edits, [[8, 8, 8, 2]]);
  const painted = editCell(placed, hit, "paint", 4);
  assert.deepEqual(painted.edits, [
    [8, 8, 8, 2],
    [8, 7, 8, 4],
  ]);
  assert.deepEqual(editCell(painted, hit, "erase", 3).edits, [
    [8, 8, 8, 2],
    [8, 7, 8, 0],
  ]);
  assert.throws(() => editCell(flat, { ...hit, point: [0, 0.5, 0] }, "place", 3));
  for (const patch of [
    { side: 999 },
    { preset: "infinite" },
    { seed: 3.5 },
    { path: "x" },
    { edits: [[0, 16, 0, 1]] },
    { edits: [[0, 0, 0, 8]] },
    {
      edits: [
        [0, 0, 0, 1],
        [0, 0, 0, 1],
      ],
    },
  ]) {
    assert.throws(() => validateVoxel({ ...flat, ...patch }));
  }
});
test("voxel balls clip at world edges and an oversized stamp never partially edits a recipe", () => {
  const hit = { point: [0, 0, 0], normal: [0, 1, 0] };
  const rock = editCell(flat, hit, "ball", 1, 2);
  assert.equal(rock.edits.length, 33);
  assert.ok(rock.edits.every(([x, y, z, m]) => Math.hypot(x - 8, y - 8, z - 8) <= 2 && m === 1));
  assert.equal(editCell(rock, hit, "ball", 1, 2), rock);
  const carve = editCell(rock, hit, "ball", 0, 1);
  assert.equal(carve.edits.filter((e) => e[3] === 0).length, 7);
  const edge = editCell(flat, { point: [0.5, -0.5, -0.5], normal: [0, -1, 0] }, "ball", 0, 2);
  assert.ok(edge.edits.length < 33);
  assert.ok(edge.edits.some(([x, y, z]) => x === 15 && y === 0 && z === 0));
  validateVoxel(edge);
  const full = { ...flat, edits: Array.from({ length: 512 }, (_, i) => [i % 16, (i >> 4) % 16, i >> 8, 1]) };
  const before = structuredClone(full);
  assert.throws(() => editCell(full, hit, "ball", 2, 1), /limit/);
  assert.deepEqual(full, before);
  assert.throws(() => editCell(flat, hit, "ball", 1, 5), /radius/);
});

test(
  "the linked Voxel and Palette plugins run without guest imports",
  { skip: !existsSync(bundle) },
  async (t) => {
    globalThis.document = { getElementById: () => null };
    t.after(() => delete globalThis.document);
    const wasm = await import("../public/blockloom_web.js");
    const binary = await WebAssembly.compile(gunzipSync(readFileSync(bundle)));
    assert.ok(!WebAssembly.Module.imports(binary).some((i) => i.module === "blockloom"));
    await wasm.default({ module_or_path: binary });
    const model = voxelModel(wasm, flat);
    const indices = unpack(model.indices, Uint16Array);
    assert.ok(indices.length < 500, "greedy meshing merged adjacent faces");
    assert.deepEqual(model, voxelModel(wasm, flat));
    for (const preset of ["island", "caves"]) {
      const generated = voxelModel(wasm, { ...flat, preset });
      assert.notDeepEqual(generated.positions, model.positions);
    }
    const changed = voxelModel(wasm, { ...flat, edits: [[8, 5, 8, 2]] });
    assert.notDeepEqual(changed.positions, model.positions);
    const p = start3D(structuredClone(starter));
    const draft = { project: p, selected_actor: p.actors[0].id };
    applyModel(draft, { model: changed, scale: [4, 4, 4] });
    validateProject(p, { publish: true });
    const vm = new wasm.Preview(JSON.stringify(p));
    assert.equal(
      JSON.parse(vm.step(1 / 60, "[]"))[0].components.find((c) => c.component === "Look").visual.shape,
      "Model",
    );
    vm.free();
    function fall(edits) {
      const ground = start3D(structuredClone(starter));
      applyModel(
        { project: ground, selected_actor: ground.actors[1].id },
        { model: voxelModel(wasm, { ...flat, edits }), scale: [4, 4, 4] },
      );
      const preview = new wasm.Preview(JSON.stringify(ground));
      let frame;
      try {
        for (let i = 0; i < 110; i++) frame = JSON.parse(preview.step(1 / 60, "[]"));
      } finally {
        preview.free();
      }
      return frame[0].components.find((c) => c.component === "Place").placement.position[1];
    }
    const lower = fall([]),
      higher = fall([
        [7, 5, 7, 2],
        [8, 5, 7, 2],
        [7, 5, 8, 2],
        [8, 5, 8, 2],
      ]);
    assert.ok(
      Math.abs(lower + 0.25) < 0.04 && Math.abs(higher) < 0.04,
      "Contact heights: " + lower + ", " + higher,
    );
    const crowded = structuredClone(p);
    const world = voxelModel(wasm, { ...flat, side: 32 });
    applyModel(
      { project: crowded, selected_actor: crowded.actors[0].id },
      { model: world, scale: [4, 4, 4] },
    );
    const actors = crowded.scenes[0].actors;
    actors.push(structuredClone(actors[0]));
    validateModels(crowded);
    actors.push(structuredClone(actors[0]));
    assert.throws(() => validateModels(crowded), /Too many voxels/);
    actors.pop();
    world.positions[0] = "0100" + world.positions[0].slice(4);
    assert.throws(() => validateModels(crowded));
    changed.voxel.url = "plugin.wasm";
    assert.throws(() => validateProject(p, { publish: true }));
    for (const patch of [
      { preset: "infinite" },
      { side: 999 },
      { edits: [[0, 16, 0, 1]] },
      { module: "plugin.wasm" },
    ])
      assert.throws(() => wasm.bake_voxel(JSON.stringify({ ...flat, ...patch })));
    const colors = JSON.parse(
      wasm.import_palette("GIMP Palette\nName: Paper\n0 82 255 Blue\nbad line\n245 245 245 Grey\n"),
    );
    assert.deepEqual(colors, {
      name: "Paper",
      colors: [
        { name: "Blue", hex: "#0052ff" },
        { name: "Grey", hex: "#f5f5f5" },
      ],
    });
    for (const bad of ["plugin.py", "GIMP Palette\n", " ".repeat(128 * 1024 + 1)])
      assert.throws(() => wasm.import_palette(bad));
  },
);
