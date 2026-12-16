import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { playbackScenes } from "../public/playback.js";
import { start3D } from "../public/scene.js";
import { validateProject } from "../src/validate.js";
import starter from "../src/starter.json" with { type: "json" };

const text = (value) => ({ kind: "Text", value });
const op = (op) => ({ kind: "Op", op, args: [], saved: { kind: "Number", value: 0 } });
const block = (kind) => ({ id: crypto.randomUUID(), kind });
const stack = (...kinds) => ({ id: crypto.randomUUID(), x: 0, y: 0, instructions: kinds.map(block) });
const position = (actor) => actor.components.find((c) => c.placement).placement.position;

function scenes(first3D) {
  const p = structuredClone(starter);
  const stage = start3D(structuredClone(starter));
  const scene = stage.scenes[0];
  scene.actors = stage.actors;
  scene.id = "stage";
  scene.name = "Stage";
  scene.path = "assets/scenes/Stage.blockscene";
  for (const actor of scene.actors) actor.id = crypto.randomUUID();
  p.scenes.push(scene);
  for (const s of p.scenes) {
    const [player, floor] = s.actors;
    const target = p.scenes.find((other) => other !== s);
    player.strands = [
      stack(
        { type: "WhenKeyPressed", key: "space" },
        { type: "SwitchScene", scene: text(target.name), transition: text("Cut") },
      ),
      stack({ type: "WhenSceneStarts" }, { type: "Say", text: op("TouchCount") }),
    ];
    floor.strands = [
      stack(
        { type: "WhenSceneStarts" },
        {
          type: "If",
          condition: op("RayTracingAvailable"),
          body: [block({ type: "Say", text: text("GPU") })],
        },
      ),
    ];
  }
  const initial = p.scenes[Number(first3D)];
  p.active_scene = p.default_scene = initial.id;
  p.actors = initial.actors;
  p.world = initial.world;
  return p;
}

const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
test(
  "Mixed scenes switch physics, camera input and renderer capabilities on every entry",
  { skip: !existsSync(bundle) },
  async (t) => {
    globalThis.document = { getElementById: () => null };
    t.after(() => delete globalThis.document);
    const { default: init, Preview } = await import("../public/blockloom_web.js");
    await init({ module_or_path: gunzipSync(readFileSync(bundle)) });
    for (const first3D of [false, true]) {
      const project = scenes(first3D);
      validateProject(project, { publish: true });
      const vm = new Preview(JSON.stringify(project));
      t.after(() => vm.free());
      vm.setTracingAvailable(true);
      const playback = playbackScenes(project);
      const step = (key = false) => {
        const frame = vm.step(1 / 60, key ? '["Space"]' : "[]");
        return playback.actors(vm.sceneIndex(), frame, vm.environment());
      };
      for (let i = 0; i < 3; i++) {
        const index = (Number(first3D) + i) % 2;
        assert.equal(vm.sceneIndex(), index);
        let [actor, ground] = step();
        assert.equal(actor.id, project.scenes[index].actors[0].id);
        assert.equal(actor.say, "0");
        assert.equal(ground.say, index ? "GPU" : "");
        assert.ok(Math.abs(position(actor)[1] - (index ? 3 : 160)) < 1);
        for (let n = 0; n < 90; n++) [actor] = step();
        assert.ok(Math.abs(position(actor)[1] - (index ? 0.6 : -170)) < 1, JSON.stringify(position(actor)));
        vm.setTouches(JSON.stringify([[{ id: 1, position: [25, 80] }], true]));
        step(true);
        step();
        assert.equal(vm.sceneIndex(), 1 - index);
      }
    }
  },
);
