import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { library } from "../public/model-data.js";
import { validateProject } from "../src/validate.js";
import starter from "../src/starter.json" with { type: "json" };

const path = "image-" + "d".repeat(32);
const num = (value) => ({ kind: "Number", value });
const text = (value) => ({ kind: "Text", value });
const point = (x, y) => ({ x: num(x), y: num(y), z: num(0) });
const id = () => crypto.randomUUID().replaceAll("-", "");
const script = (...blocks) => ({
  x: 10,
  y: 10,
  id: id(),
  instructions: blocks.map((kind) => ({ id: id(), kind })),
});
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
test("Wasm tile tools and level simulation", { skip: !existsSync(bundle) }, async (t) => {
  globalThis.document = { getElementById: () => null };
  t.after(() => delete globalThis.document);
  const wasm = await import("../public/blockloom_web.js");
  await wasm.default({ module_or_path: gunzipSync(readFileSync(bundle)) });

  function start(project) {
    validateProject(project, { publish: true });
    const vm = new wasm.Preview(JSON.stringify(project));
    t.after(() => vm.free());
    return (ticks = 1, keys = []) => {
      let frame;
      for (let i = 0; i < ticks; i++) frame = JSON.parse(vm.step(1 / 60, JSON.stringify(keys)));
      return frame;
    };
  }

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

  await t.test(
    "TileAt reads a turned and scaled layer after PaintTile and its clock follows the game",
    () => {
      const { project, player, ground, map } = sample();
      map.animations = [{ tile: 2, frames: [2, 3], fps: 8 }];
      place(ground).position = [17, 23, 0];
      place(ground).rotation[2] = 90;
      place(ground).scale = 2;
      player.strands = [
        script(
          { type: "WhenStarted" },
          { type: "PaintTile", map: text("ground"), tile: num(2), ...point(17, 87) },
        ),
        script(
          { type: "WhenStarted" },
          {
            type: "Forever",
            body: [
              {
                id: id(),
                kind: {
                  type: "Say",
                  text: {
                    kind: "Op",
                    op: "TileAt",
                    args: [num(17), num(87), num(0), text("Ground")],
                    saved: num(0),
                  },
                },
              },
            ],
          },
        ),
      ];
      const step = start(project);
      const [who, layer] = step(9);
      assert.equal(who.say, "2");
      assert.deepEqual(look(layer).tilemap.tiles, [-1, 0, 2]);
      assert.ok(Math.abs(layer.tileTime - 9 / 60) < 1e-6);
      assert.deepEqual(map.tiles, [-1, 0, 1]);
    },
  );

  await t.test(
    "solid cells ground a body and fire a contact hat; erasing and passable cells let it fall",
    () => {
      const { project, player } = sample();
      player.strands = [
        script(
          { type: "WhenCollision", with: "Ground", phase: "Enter", scope: "Collision" },
          { type: "Say", text: text("landed") },
        ),
        script(
          { type: "WhenKeyPressed", key: "space" },
          { type: "PaintTile", map: text(""), tile: num(-1), ...point(0, 0) },
        ),
      ];
      const step = start(project);
      const [landed] = step(90);
      assert.ok(Math.abs(place(landed).position[1] - 22) < 0.01);
      assert.equal(landed.say, "landed");
      const [falling, layer] = step(30, ["Space"]);
      assert.equal(look(layer).tilemap.tiles[1], -1);
      assert.ok(place(falling).position[1] < -16);
      place(player).position[0] = 32;
      const [through] = start(project)(90);
      assert.ok(place(through).position[1] < -16);
    },
  );

  await t.test("fast movement blocks cannot tunnel through a wall or ceiling", () => {
    for (const axis of ["X", "Y"]) {
      const { project, player } = sample();
      project.world.gravity = [0, 0, 0];
      place(player).position = axis === "X" ? [-60, 0, 0] : [0, -60, 0];
      player.strands = [script({ type: "WhenStarted" }, { type: "ChangePosition", axis, by: num(130) })];
      const [stopped] = start(project)(2);
      // CCD leaves up to half a pixel of separation at the desktop length scale.
      const edge = place(stopped).position[axis === "X" ? 0 : 1];
      assert.ok(edge <= -22 && edge >= -22.51);
    }
  });

  await t.test("ladder and water modify gravity only while the body is inside", () => {
    for (const [kind, factor] of [
      ["Ladder", 0],
      ["Water", 0.3],
    ]) {
      const { project, player, map } = sample();
      map.solid = false;
      map.regions = [{ tile: 0, kind }];
      place(player).position = [0, 0, 0];
      player.strands = [
        script({ type: "WhenKeyPressed", key: "space" }, { type: "ChangePosition", axis: "X", by: num(64) }),
      ];
      const step = start(project);
      const first = place(step()[0]).position[1];
      const next = place(step(1, ["Space"])[0]).position[1];
      // Regions are sampled before simulation. The body exits on tick two.
      const outside = place(step()[0]).position[1];
      const later = place(step()[0]).position[1];
      const fall = project.world.gravity[1] / 3600;
      // Rapier integrates four equal substeps per tick.
      assert.ok(Math.abs(first - (10 / 16) * fall * factor) < 1e-4);
      assert.ok(Math.abs(next - 2 * first - fall * factor * (1 - 2 / 60)) < 1e-4);
      assert.ok(Math.abs(later - 2 * outside + next - fall) < 1e-4);
    }
  });

  await t.test("kill cells restore the checkpoint at the player's depth, then fall back to spawn", () => {
    for (const checkpoint of [true, false]) {
      const { project, map, player } = sample();
      project.world.gravity = [0, 0, 0];
      place(player).position = [0, 0, 7];
      map.solid = false;
      map.tiles = [0, 1, 2];
      map.regions = [
        { tile: 0, kind: "Spawn" },
        { tile: 2, kind: "Kill" },
      ];
      if (checkpoint) map.regions.push({ tile: 1, kind: "Checkpoint" });
      player.strands = [
        script({ type: "WhenKeyPressed", key: "space" }, { type: "ChangePosition", axis: "X", by: num(32) }),
      ];
      const step = start(project);
      step(3);
      const [respawned] = step(2, ["Space"]);
      assert.deepEqual(place(respawned).position, [checkpoint ? 0 : -32, 0, 7]);
    }
  });
});
