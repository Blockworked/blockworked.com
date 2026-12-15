import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { Mesh, Ray, Vector3 } from "three/webgpu";
import { library } from "../public/model-data.js";
import { start3D } from "../public/scene.js";
import { validTransformTail, mapFrame, readMapFrame } from "../public/scene-frame.js";
import { cover3D } from "../src/cover3d.js";
import { packGeometry, refitGeometry } from "../src/ray-geometry.js";
import { animateTiles, applySheet, tileGeometry, tilePoint, tileSheets } from "../src/tilemap3d.js";
import { validateProject } from "../src/validate.js";
import starter from "../src/starter.json" with { type: "json" };

const component = (actor, name) => actor.components.find((c) => c.component === name);
const place = (actor) => component(actor, "Place").placement;
const look = (actor) => component(actor, "Look").visual;
function floor() {
  const p = start3D(structuredClone(starter));
  p.scenes[0].actors = p.actors;
  const [player, ground] = p.actors;
  const id = "image-" + "7".repeat(32);
  library(p, true)[id] = { name: "Stone", width: 2, height: 1, pixels: ["00ff00ffff0000ff"] };
  place(ground).rotation = [-90, 0, 0];
  const map = {
    tileset: id,
    width: 1,
    height: 3,
    tile_size: [2, 2],
    sheet_columns: 2,
    sheet_rows: 1,
    tiles: [-1, 0, 1],
    passable: [1],
    regions: [],
    solid: true,
    animations: [],
    autotiles: [],
  };
  component(ground, "Look").visual = { shape: "Tilemap", tilemap: map };
  return { p, player, ground, map };
}

test("3D maps validate with a real project image, static solid body and bounded cells", () => {
  const { p, map, ground } = floor();
  validateProject(p, { publish: true });
  assert.ok(JSON.parse(cover3D(p)).polygons.some(([, fill]) => /^#00[0-9a-f]{2}00$/i.test(fill)));
  for (const change of [
    () => (map.tiles[1] = 2),
    () => (map.tileset = "image-" + "0".repeat(32)),
    () => (component(ground, "Body").physics.body = "Dynamic"),
    () => (map.solid = false),
  ]) {
    const saved = structuredClone(p);
    change();
    assert.throws(() => validateProject(p, { publish: true }));
    Object.assign(map, look(saved.actors[1]).tilemap);
    Object.assign(component(ground, "Body"), component(saved.actors[1], "Body"));
  }
});

test("A tilted grid can be painted from both sides, including its empty cells", () => {
  const { map } = floor();
  const mesh = new Mesh(tileGeometry(map));
  assert.equal(mesh.geometry.index.count, 12);
  mesh.rotation.set(-1.1, 0.5, 0.7);
  mesh.position.set(0.3, -2, 10);
  mesh.scale.set(1.5, 2, 1);
  mesh.updateMatrixWorld();
  const ray = (x, y, z) =>
    new Ray(
      mesh.localToWorld(new Vector3(x, y, z)),
      new Vector3(0, 0, -Math.sign(z)).applyQuaternion(mesh.quaternion),
    );
  assert.deepEqual(tilePoint(ray(0, 2, 1), mesh, map), [0, 0]);
  assert.deepEqual(tilePoint(ray(0, -2, -1), mesh, map), [0, 2]);
  assert.equal(tilePoint(ray(0, 4, 1), mesh, map), null);
});

test("Tile sheets share textures, update raster and traced UVs, and reload changed pixels", () => {
  const { p, map } = floor();
  map.animations = [{ tile: 0, frames: [0, 1], fps: 2 }];
  const sheets = tileSheets(),
    geo = tileGeometry(map);
  const tex = sheets.texture(map, p.plugin_resources);
  applySheet(new Mesh(geo), map, tex);
  assert.equal(tex, sheets.texture(map, structuredClone(p.plugin_resources)));
  assert.equal(animateTiles(geo, map, 0), true);
  geo.userData.rayTree = packGeometry(geo);
  assert.equal(animateTiles(geo, map, 0.2), false);
  assert.equal(refitGeometry(geo), false);
  assert.equal(animateTiles(geo, map, 0.5), true);
  assert.equal(refitGeometry(geo), true);
  assert.deepEqual(geo.userData.rayTree, packGeometry(geo));
  assert.equal(geo.attributes.uv.getX(0), 0.5);
  const replacement = structuredClone(p);
  library(replacement)[map.tileset].pixels = ["ffffffffffffffff"];
  assert.notEqual(sheets.texture(map, replacement.plugin_resources), tex);
  sheets.prune(true);
});

test("Map snapshots keep the 3D rotation, light and camera fields in their normal slots", () => {
  const { map } = floor();
  const next = [0, 1, -1],
    encoded = mapFrame(next, map.tiles);
  const head = [...Array(10), -90, 0, 1];
  for (const fields of [[], [1, 0, 60, 123, 1]]) {
    assert.ok(validTransformTail([...head, ...fields, 0.75, encoded], true));
    assert.ok(!validTransformTail([...head, ...fields, 0.75, encoded + "!"], true));
    assert.ok(!validTransformTail([...head, ...fields, -1, encoded], true));
  }
  assert.deepEqual(readMapFrame(encoded, map), next);
});

const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
test(
  "Wasm turns 3D tile sensors, merged Rapier shapes and region respawns with the floor",
  { skip: !existsSync(bundle) },
  async (t) => {
    globalThis.document = { getElementById: () => null };
    t.after(() => delete globalThis.document);
    const wasm = await import("../public/blockloom_web.js");
    await wasm.default({ module_or_path: gunzipSync(readFileSync(bundle)) });
    function run(p) {
      validateProject(p, { publish: true });
      const vm = new wasm.Preview(JSON.stringify(p));
      t.after(() => vm.free());
      return (ticks, keys = []) => {
        let frame;
        for (let i = 0; i < ticks; i++) frame = JSON.parse(vm.step(1 / 60, JSON.stringify(keys)));
        return frame;
      };
    }
    const num = (value) => ({ kind: "Number", value });
    const name = { kind: "Text", value: "Ground" };
    const script = (id, ...blocks) => ({
      id,
      x: 0,
      y: 0,
      instructions: blocks.map((kind, i) => ({ id: id + i, kind })),
    });
    const { p, map, player } = floor();
    map.animations = [{ tile: 0, frames: [0, 1], fps: 2 }];
    player.strands = [
      script(
        "dig",
        { type: "WhenKeyPressed", key: "space" },
        { type: "PaintTile", map: name, tile: num(-1), x: num(0), y: num(0), z: num(0) },
      ),
      script(
        "read",
        { type: "WhenStarted" },
        {
          type: "Say",
          text: { kind: "Op", op: "TileAt", args: [num(0), num(0), num(2), name], saved: num(0) },
        },
      ),
    ];
    const step = run(p);
    const [ball, layer] = step(90);
    assert.equal(ball.say, "1");
    assert.ok(Math.abs(place(ball).position[1] - 0.6) < 0.015);
    assert.ok(Math.abs(layer.tileTime - 1.5) < 1e-5);
    const [fallen, changed] = step(50, ["Space"]);
    assert.equal(look(changed).tilemap.tiles[1], -1);
    assert.ok(place(fallen).position[1] < 0);
    assert.equal(map.tiles[1], 0);
    for (const z of [-2, 2]) {
      const { p, player } = floor();
      place(player).position[2] = z;
      assert.ok(place(run(p)(90)[0]).position[1] < 0);
    }
    for (const y of [0.7, 2.2]) {
      const { p, map, player } = floor();
      p.world.gravity = [0, 0, 0];
      map.tiles = [0, -1, 1];
      map.regions = [
        { tile: 0, kind: "Spawn" },
        { tile: 1, kind: "Kill" },
      ];
      place(player).position = [0, y, 2];
      const [respawn] = run(p)(2);
      assert.ok(Math.abs(place(respawn).position[2] - (y === 0.7 ? -2 : 2)) < 0.01);
      assert.ok(Math.abs(place(respawn).position[1] - y) < 0.01);
    }
  },
);
