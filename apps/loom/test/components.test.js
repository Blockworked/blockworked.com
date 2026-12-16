import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { putComponent } from "../public/components.js";
import { controllerComponent, motorComponent } from "../public/controller.js";
import { start3D } from "../public/scene.js";
import { validateProject } from "../src/validate.js";
import starter from "../src/starter.json" with { type: "json" };

function sample(threeD = false) {
  const p = structuredClone(starter);
  p.scenes[0].actors = p.actors;
  p.scenes[0].world = p.world;
  if (threeD) start3D(p);
  return p;
}
const pos = (a) => a.components.find((c) => c.placement).placement.position;
const sayOn = (kind) => ({
  id: crypto.randomUUID(),
  x: 40,
  y: 40,
  instructions: [kind, { type: "Say", text: { kind: "Text", value: "in" } }].map((kind) => ({
    id: crypto.randomUUID(),
    kind,
  })),
});
test("Scene components copy independently, enforce bounds and publish in compatible scenes", () => {
  const p = sample();
  const [player, floor] = p.actors;
  putComponent(p, floor, "Conveyor");
  putComponent(p, floor, "Hazard");
  putComponent(p, player, "Room");
  putComponent(p, floor, "Room", player.components.at(-1));
  floor.components.at(-1).room.size[0] = 36;
  assert.equal(player.components.at(-1).room.size[0], 1280);
  validateProject(p, { publish: true });
  for (const invalid of [
    (a) => a.at(-1).room.size.push(1),
    (a) => (a.at(-1).room.depth = 0),
    (a) => (a.at(-1).room.camera = "true"),
    (a) => (a.at(-1).room.blend = 5.5),
    (a) => (a.at(-2).hazard.knockback = -30),
    (a) => (a.at(-2).hazard.invulnerability = 100),
    (a) => (a.at(-2).hazard.message = "test\n"),
    (a) => (a.at(-2).hazard.lift = 1.5),
    (a) => (a.at(-3).conveyor.speed = 10001),
    (a) => (a.at(-3).conveyor.other = true),
    (a) => a.push(a.at(-1)),
  ]) {
    const copy = structuredClone(p);
    invalid(copy.actors[1].components);
    assert.throws(() => validateProject(copy, { publish: true }));
  }
  const scene = sample(true);
  for (const tag of ["Room", "Light", "Camera"]) putComponent(scene, scene.actors[1], tag);
  validateProject(scene, { publish: true });
  assert.throws(() => putComponent(scene, scene.actors[0], "Camera"));
  assert.throws(() => putComponent(scene, scene.actors[0], "Hazard"));
  scene.actors[1].components.push(floor.components.at(-3));
  assert.throws(() => validateProject(scene));
});
const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
test("Wasm room events and 2D character motor effects", { skip: !existsSync(bundle) }, async (t) => {
  globalThis.document = { getElementById: () => null };
  t.after(() => delete globalThis.document);
  const wasm = await import("../public/blockloom_web.js");
  await wasm.default({ module_or_path: gunzipSync(readFileSync(bundle)) });
  function play(p) {
    validateProject(p, { publish: true });
    const vm = new wasm.Preview(JSON.stringify(p));
    t.after(() => vm.free());
    return (ticks) => {
      let frame;
      for (let i = 0; i < ticks; i++) frame = JSON.parse(vm.step(1 / 60, "[]"));
      return frame[0];
    };
  }
  for (const threeD of [false, true])
    await t.test((threeD ? "3D" : "2D") + " fires on crossing a room boundary, never on spawn", () => {
      const p = sample(threeD);
      const [player, floor] = p.actors;
      putComponent(p, floor, "Room");
      player.strands = [sayOn({ type: "WhenEnterRoom", room: floor.name })];
      floor.components.at(-1).room.size[1] = 900;
      assert.equal(play(p)(75).say, "");
      floor.components.at(-1).room.size[1] = threeD ? 3 : 200;
      assert.equal(play(p)(75).say, "in");
    });
  const p = sample();
  const [player, floor] = p.actors;
  player.components = player.components.filter((c) => c.component !== "Body");
  player.components.push(controllerComponent(undefined, true), motorComponent(undefined, true));
  await t.test("Belts carry the supported motor along the facing direction", () => {
    putComponent(p, floor, "Conveyor");
    const belt = floor.components.at(-1).conveyor;
    const right = play(p);
    belt.speed = -120;
    const left = play(p);
    belt.enabled = false;
    const idle = play(p);
    assert.ok(Math.abs(pos(right(30))[0]) < 1);
    assert.ok(pos(left(100))[0] < -60);
    assert.ok(pos(right(70))[0] > 60);
    assert.ok(Math.abs(pos(idle(100))[0]) < 1);
  });
  await t.test("A hurt volume pushes touching motors and broadcasts the configured message", () => {
    putComponent(p, floor, "Hazard");
    player.strands = [sayOn({ type: "WhenMessage", name: "hurt" })];
    pos(player)[0] = 30;
    const hit = play(p);
    floor.components.at(-1).hazard.enabled = false;
    const idle = play(p);
    const hurt = hit(58),
      safe = idle(58);
    assert.equal(hurt.say, "in");
    assert.equal(safe.say, "");
    assert.ok(pos(hurt)[0] > pos(safe)[0] + 2);
  });
});
