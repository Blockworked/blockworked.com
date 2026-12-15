import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import starter from "../src/starter.json" with { type: "json" };
import { start3D } from "../public/scene.js";
import { validateProject } from "../src/validate.js";
import { validEnvironmentRow, validTransformTail } from "../public/scene-frame.js";

function stages() {
  const project = structuredClone(starter);
  project.scenes[0].actors = project.actors;
  start3D(project);
  const scene = structuredClone(project.scenes[0]);
  scene.id = "later";
  scene.name = "Sunset";
  scene.path = "assets/scenes/Sunset.blockscene";
  scene.actors.pop();
  const actor = scene.actors[0];
  actor.id = "star";
  actor.components[0].placement.position = [2, 4, 5];
  scene.world.gravity = [0, 0, 0];
  project.scenes.push(scene);
  return project;
}
test("validate every scene and its direct asset path before publishing", () => {
  const p = stages();
  validateProject(p, { publish: true });
  for (const change of [
    (s, p) => (p.default_scene = "absent"),
    (s) => (s.path = "assets/scenes/../escaped.blockscene"),
    (s) => (s.world.mode = "TwoD"),
    (s) => s.actors[0].components.push({ component: "Script" }),
    (s) => (s.world.wind.speed = 101),
    (s) => (s.world.wind.direction = -1),
    (s) => (s.world.sky.kind = "Hdri"),
    (s) => (s.world.sky.gradient.softness = 0),
    (s) => (s.world.sky.gradient.top = "#zzz"),
    (s) => (s.world.sky.gradient.warmth = 1.1),
    (s) => (s.world.sky.exposure = 17),
    (s) => (s.world.sky.hdri.path = "private.hdr"),
    (s) => (s.world.post.bloom_intensity = 90),
    (s) => (s.world.post.grading.lut = "unsafe.png"),
    (s) => (s.world.fog.height.distance = 0),
    (s) => (s.world.post.tonemapping = "Bad"),
    (s, p) => (s.id = p.scenes[0].id),
    (s, p) => (s.actors[0].id = p.actors[0].id),
    (s) => (s.actors = []),
    (s) => (s.actors[0].name = "password: private"),
  ]) {
    const project = stages();
    change(project.scenes[1], project);
    assert.throws(() => validateProject(project, { publish: true }));
  }
});
test("multiplayer accepts only bounded camera, light and environment dials", () => {
  const row = [...Array(13).fill(0), 1, -45, 65, 750, 3];
  assert.equal(validTransformTail(row, true), true);
  assert.equal(validTransformTail(row, false), false);
  for (const [i, v] of [
    [13, 3],
    [14, 91],
    [15, -10],
    [16, 1e9],
    [17, 101],
  ])
    assert.equal(validTransformTail(row.with(i, v), true), false);
  assert.ok(validEnvironmentRow([9.7, true, 50]));
  assert.ok(!validEnvironmentRow([9.7, true, 50, "asset"]));
  assert.ok(!validEnvironmentRow([9.7, 1, 50]));
});
const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
test(
  "Wasm switches by scene name, resets physics and starts the new scene's hats",
  { skip: !existsSync(bundle) },
  async (t) => {
    globalThis.document = { getElementById: () => null };
    t.after(() => delete globalThis.document);
    const { default: init, Preview } = await import("../public/blockloom_web.js");
    await init({ module_or_path: gunzipSync(readFileSync(bundle)) });
    const project = stages();
    const text = (value) => ({ kind: "Text", value });
    const stack = (id, blocks) => [
      { id, x: 2, y: 2, instructions: blocks.map((kind, i) => ({ id: id + i, kind })) },
    ];
    project.actors[0].strands = stack("intro", [
      { type: "WhenStarted" },
      { type: "SwitchScene", scene: text("SUNSET"), transition: text("Cut") },
    ]);
    project.scenes[1].actors[0].strands = stack("outro", [
      { type: "WhenSceneStarts" },
      { type: "SetExposure", ev: { kind: "Number", value: 7 } },
      { type: "SetFogDensity", density: { kind: "Number", value: 0.25 } },
      { type: "Say", text: text("Good night") },
    ]);
    validateProject(project, { publish: true });
    const vm = new Preview(JSON.stringify(project));
    t.after(() => vm.free());
    assert.equal(vm.sceneIndex(), 0);
    let actors;
    for (let i = 0; i < 10; i++) actors = JSON.parse(vm.step(1 / 60, "[]"));
    assert.equal(vm.sceneIndex(), 1);
    assert.equal(actors.length, 1);
    assert.equal(actors[0].id, "star");
    assert.equal(actors[0].say, "Good night");
    assert.deepEqual(actors[0].components[0].placement.position, [2, 4, 5]);
    const [post, fog] = JSON.parse(vm.environment());
    assert.equal(post.exposure_ev, 7);
    assert.equal(fog.height.distance, 4);
    assert.equal(vm.environment(), undefined);
  },
);
