import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { library } from "../public/model-data.js";
import { validateProject } from "../src/validate.js";
import starter from "../src/starter.json" with { type: "json" };

const path = "image-" + "d".repeat(32);

const component = (actor, name) => actor.components.find((c) => c.component === name);
const place = (actor) => component(actor, "Place").placement;
const look = (actor) => component(actor, "Look").visual;

function sample() {
  const project = structuredClone(starter);
  project.scenes[0].actors = project.actors;
  project.scenes[0].world = project.world;
  library(project, true)[path] = {
    name: "Tiles",
    width: 4,
    height: 1,
    pixels: ["ff0000ff00ff00ff0000ffffffffffff"],
  };
  const [player, ground] = project.actors;
  place(ground).position = [0, 0, 0];
  look(player).size = [12, 12];
  const map = {
    tileset: path,
    width: 3,
    height: 1,
    tile_size: [32, 32],
    sheet_columns: 4,
    sheet_rows: 1,
    tiles: [-1, 0, 1],
    solid: true,
    passable: [1],
    regions: [],
    animations: [],
    autotiles: [],
  };
  component(ground, "Look").visual = { shape: "Tilemap", tilemap: map };
  return { project, player, ground, map };
}

test("published tilemaps require a bounded grid, a matching sheet and valid cell references", () => {
  validateProject(sample().project, { publish: true });
  for (const mutate of [
    (m) => (m.tileset = "image-" + "0".repeat(32)),
    (m) => (m.tiles = [-1, 1]),
    (m) => (m.tiles[0] = 4),
    (m) => (m.sheet_rows = 2),
    (m) => (m.passable = [-1]),
    (m) => (m.regions = [{ tile: 0, kind: "Tunnel" }]),
    (m) => (m.animations = [{ tile: 0, frames: [1, 4], fps: 12 }]),
    (m) => {
      m.width = m.height = 65;
      m.tiles = Array(65 * 65).fill(-1);
    },
  ]) {
    const { project, map } = sample();
    mutate(map);
    assert.throws(() => validateProject(project, { publish: true }));
  }
});

const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
test("Wasm tile tools", { skip: !existsSync(bundle) }, async (t) => {
  globalThis.document = { getElementById: () => null };
  t.after(() => delete globalThis.document);
  const wasm = await import("../public/blockloom_web.js");
  await wasm.default({ module_or_path: gunzipSync(readFileSync(bundle)) });

  await t.test(
    "native brush fills connected cells, paints animation bases and bounds stroke expansion",
    () => {
      const { map } = sample();
      const paint = (tool, to, n) =>
        JSON.parse(
          wasm.apply_tile_brush(JSON.stringify(map), JSON.stringify({ tool, from: [0, 0], to, tiles: [n] })),
        ).tiles;
      map.animations = [{ tile: 2, frames: [2, 3], fps: 8 }];
      assert.deepEqual(paint("line", [2, 0], 3), [2, 2, 2]);
      assert.deepEqual(paint("erase", [1, 0], 0), [-1, -1, 1]);
      map.tiles = [0, 0, 1];
      assert.deepEqual(paint("fill", [0, 0], 3), [2, 2, 1]);
      assert.throws(() => paint("rect", [1000000, 1000000], 1));
      assert.throws(() => paint("paint", [0, 0], 4));
    },
  );

  await t.test("native strips retile the neighbors when a cell is erased", () => {
    for (const [mode, length] of [
      ["Edge", 16],
      ["Blob", 47],
    ]) {
      const set = JSON.parse(wasm.tile_strip(mode, 1));
      assert.equal(set.rules.length, length);
      assert.equal(set.rules[0].tile, 1);
      const { map } = sample();
      Object.assign(map, { sheet_columns: 48, autotiles: [set], tiles: [-1, -1, -1] });
      const draw = (map, tool, from, to) =>
        JSON.parse(
          wasm.apply_tile_brush(JSON.stringify(map), JSON.stringify({ tool, from, to, autotile: set.name })),
        );
      const row = draw(map, "line", [0, 0], [2, 0]);
      assert.deepEqual(row.tiles, [length, length, length]);
      const split = draw(row, "erase", [1, 0], [1, 0]);
      assert.equal(split.tiles[1], -1);
      assert.ok(split.tiles[0] > 0 && split.tiles[0] < length);
      assert.notEqual(split.tiles[0], split.tiles[2]);
    }
    assert.throws(() => wasm.tile_strip("Unknown", 0));
  });
});
