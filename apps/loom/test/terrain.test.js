import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { Mesh, PerspectiveCamera, Raycaster, Vector3 } from "three/webgpu";
import { start3D } from "../public/scene.js";
import { grassLayer } from "../public/terrain.js";
import { terrainGeometry, terrainPoint, updateGrass, syncGrass } from "../src/terrain3d.js";
import { validTerrain } from "../src/validate-terrain.js";
import { validateProject } from "../src/validate.js";
import { playbackScenes } from "../public/playback.js";
import starter from "../src/starter.json" with { type: "json" };

const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
test(
  "native sculpt, paint, grass and holes share a single terrain with Rapier",
  { skip: !existsSync(bundle) },
  async (t) => {
    globalThis.document = { getElementById: () => null };
    t.after(() => delete globalThis.document);
    const { default: init, web_terrain, TerrainBrush, Preview } = await import("../public/blockloom_web.js");
    await init({ module_or_path: gunzipSync(readFileSync(bundle)) });
    const p = start3D(structuredClone(starter));
    p.scenes[0].actors = p.actors;
    const actor = p.actors[1],
      terrain = JSON.parse(web_terrain(20, 20));
    const c = { component: "Terrain", terrain };
    actor.components.push(c);
    const valid = () => validTerrain(c, actor.components);
    assert.ok(valid());
    validateProject(p, { publish: true });
    function stroke(op, target, points) {
      const brush = new TerrainBrush(
        JSON.stringify(terrain),
        JSON.stringify({ op, target, radius: 3, strength: 1 }),
      );
      try {
        return brush.stamp(new Float32Array(points));
      } finally {
        brush.free();
      }
    }
    function fallingPlayer() {
      const vm = new Preview(JSON.stringify(p));
      try {
        let frame;
        for (let i = 0; i < 90; i++) frame = JSON.parse(vm.step(1 / 60, "[]"));
        const restored = playbackScenes(p).actors(0, JSON.stringify(frame));
        assert.deepEqual(
          restored[1].components.filter((c) => c.component === "Terrain"),
          [c],
        );
        return frame[0].components[0].placement.position[1];
      } finally {
        vm.free();
      }
    }
    terrain.heights = stroke("Raise", { kind: "Heights" }, Array(16).fill(0));
    terrain.splat = stroke("Paint", { kind: "Layer", layer: 2 }, [0, 0]);
    terrain.grass = [grassLayer()];
    assert.ok(valid());
    validateProject(p, { publish: true });
    const g = terrainGeometry(terrain);
    const center = 64 * 129 + 64;
    assert.ok(Math.abs(g.attributes.position.getY(center) - 1.2) < 0.001);
    assert.ok(Math.abs(g.attributes.normal.getY(center) - 1) < 0.0001);
    assert.ok(g.attributes.color.getZ(center) > g.attributes.color.getZ(0));
    assert.equal(g.index.count, 128 * 128 * 6);
    const mesh = new Mesh(g);
    updateGrass(mesh, terrain);
    assert.equal(mesh.children.length, 1);
    assert.ok(mesh.children[0].geometry.attributes.position.count > 0);
    const ray = new Raycaster(new Vector3(0, 6, 0), new Vector3(0, -1, 0));
    assert.equal(terrainPoint(ray, mesh).x, 0);
    assert.ok(Math.abs(fallingPlayer() - 1.7) < 0.01);
    terrain.holes = stroke("Paint", { kind: "Holes" }, [0, 0]);
    assert.ok(valid());
    validateProject(p, { publish: true });
    const cut = terrainGeometry(terrain);
    assert.ok(cut.index.count < g.index.count);
    assert.equal(terrainPoint(ray, new Mesh(cut)).z, 0);
    assert.ok(fallingPlayer() < 0);
    terrain.holes = stroke("Erase", { kind: "Holes" }, [0, 0]);
    assert.ok(Math.abs(fallingPlayer() - 1.7) < 0.01);
    terrain.splat = "";
    terrain.layers[2].rules.enabled = true;
    terrain.layers[2].rules.slope = [-0, 90];
    terrain.layers[2].rules.height = [0.5, 3];
    assert.ok(valid());
    validateProject(p, { publish: true });
    const ruled = terrainGeometry(terrain);
    assert.ok(ruled.attributes.color.getZ(center) > ruled.attributes.color.getZ(0));
    for (const change of [
      { resolution: 4097 },
      { heights: "assets/terrain" },
      { holes: "grid1:0123" },
      { splat: terrain.heights },
      { size: [20, 19] },
      { layers: [] },
      { texturing: { detail_texture: "https://example.org" } },
      { grass: [{ ...grassLayer(), density_map: "file:///private" }] },
    ]) {
      assert.equal(validTerrain({ ...c, terrain: { ...terrain, ...change } }, actor.components), false);
    }
  },
);

test("grass stays bounded, fades with the camera and only animates when wind is visible", () => {
  const terrain = {
    resolution: 129,
    size: [40, 40],
    height: 8,
    layers: [{ color: "#689954" }],
    grass: [grassLayer(100)],
  };
  const mesh = new Mesh(terrainGeometry(terrain));
  updateGrass(mesh, terrain);
  const { blades, wind } = mesh.userData.grass;
  const { position, grassRoot } = blades.geometry.attributes;
  assert.equal(position.count, 3 * 10000);
  // Every vertex of a blade must share its root and thinning rank.
  assert.deepEqual(grassRoot.array.slice(0, 4), grassRoot.array.slice(8, 12));
  const camera = new PerspectiveCamera();
  const weather = { speed: 8, direction: 90 };
  function at(z, settings = weather) {
    camera.position.set(0, 5, z);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    mesh.updateMatrixWorld();
    return syncGrass(mesh, camera, settings);
  }
  assert.equal(at(8), true);
  assert.ok(wind.value.x > 0.2);
  assert.equal(at(8, { speed: 0, direction: 0 }), false);
  assert.equal(wind.value.length(), 0);
  assert.ok(blades.visible);
  assert.equal(at(100), false);
  assert.equal(blades.visible, false);
  assert.equal(at(45), true);
  assert.ok(blades.visible);
  camera.lookAt(0, 5, 80);
  camera.updateMatrixWorld();
  assert.equal(syncGrass(mesh, camera, weather), false);
  mesh.visible = false;
  assert.equal(at(8), false);
  assert.equal(blades.visible, false);
});
