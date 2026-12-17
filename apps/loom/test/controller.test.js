import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { start3D } from "../public/scene.js";
import { controllerComponent, motorComponent, arrowControls } from "../public/controller.js";
import { validateProject } from "../src/validate.js";
import starter from "../src/starter.json" with { type: "json" };

const num = (value) => ({ kind: "Number", value });
const text = (value) => ({ kind: "Text", value });
const op = (op, ...args) => ({ kind: "Op", op, args, saved: num(0) });
const block = (type, fields = {}) => ({ id: crypto.randomUUID(), kind: { type, ...fields } });
const say = (field, strings = false) =>
  block("Say", { text: op(strings ? "ControllerText" : "ControllerNumber", num(1), text(field)) });
const move = (x, y, z, mode = "Move") => block("ControllerMove", { x: num(x), y: num(y), z: num(z), mode });
const pos = (a) => a.components.find((c) => c.component === "Place").placement.position;
function create(...commands) {
  const project = structuredClone(starter);
  project.scenes[0].actors = project.actors;
  start3D(project);
  const actor = project.actors[0];
  actor.components = actor.components.filter((c) => c.component !== "Body");
  actor.components.push(controllerComponent());
  if (commands.length)
    actor.strands = [{ id: "controller", x: 40, y: 40, instructions: [block("WhenStarted"), ...commands] }];
  else actor.strands = [arrowControls(actor)];
  return project;
}
test("only compatible 3D character capsules pass publication", () => {
  validateProject(create(), { publish: true });
  for (const change of [
    (c) => c.up.fill(0),
    (c) => (c.layer = 0),
    (c) => (c.step_offset = 3),
    (c) => (c.radius = 2),
    (c) => (c.skin_width = 0),
    (c) => (c.slope_limit = 91),
    (c) => (c.min_move_distance = -1),
    (c) => (c.detect_collisions = 1),
    (c) => (c.unknown = true),
    (c) => c.center.pop(),
    (c) => (c.enabled = "true"),
  ]) {
    const p = create();
    change(p.actors[0].components.at(-1).controller);
    assert.throws(() => validateProject(p, { publish: true }));
  }
  const p = create();
  p.actors[0].components.push(starter.actors[0].components.find((c) => c.component === "Body"));
  assert.throws(() => validateProject(p, { publish: true }));
});
test("motors require a compatible capsule and valid movement limits", () => {
  for (const mutate of [
    (m) => (m.owner = "Ai"),
    (m) => (m.max_jumps = 9),
    (m) => (m.player = 8),
    (m) => (m.air_control = 1.01),
    (m) => (m.ground_braking = 0),
    (m) => (m.extra = 5),
  ]) {
    const p = create();
    const part = motorComponent();
    p.actors[0].components.push(part);
    validateProject(p, { publish: true });
    mutate(part.motor);
    assert.throws(() => validateProject(p, { publish: true }));
  }
  const p = create();
  p.actors[0].components.pop();
  p.actors[0].components.push(motorComponent());
  assert.throws(() => validateProject(p));
});

const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
test(
  "Wasm controller sweeps, slides, reports hits and isolates interleaved previews",
  { skip: !existsSync(bundle) },
  async (t) => {
    globalThis.document = { getElementById: () => null };
    t.after(() => delete globalThis.document);
    const { default: init, Preview } = await import("../public/blockloom_web.js");
    await init({ module_or_path: gunzipSync(readFileSync(bundle)) });
    function start(project) {
      validateProject(project, { publish: true });
      const vm = new Preview(JSON.stringify(project));
      t.after(() => vm.free());
      return (n = 1, ...keys) => {
        let raw;
        for (let i = 0; i < n; i++) raw = vm.step(1 / 60, JSON.stringify(keys));
        return JSON.parse(raw)[0];
      };
    }
    const fall = start(create(move(0, -20, 0), say("actor", true)))();
    assert.ok(Math.abs(pos(fall)[1] - 1.18) < 0.02, JSON.stringify(pos(fall)));
    assert.equal(fall.say, starter.actors[1].name);
    assert.equal(start(create(move(0, -20, 0), say("grounded")))().say, "1");
    assert.equal(start(create(move(0, -20, 0), say("below")))().say, "1");
    const wall = create(move(8, 0, 2), say("sides"));
    const obstacle = wall.actors[1];
    obstacle.components[1].visual = { shape: "Cuboid", size: [1, 10, 12], color: "#A98A75" };
    pos(obstacle)[0] = 3;
    const stopped = start(wall)();
    assert.equal(stopped.say, "1");
    assert.ok(pos(stopped)[0] < 2 && pos(stopped)[0] > 1.8);
    assert.ok(pos(stopped)[2] > 1.9);
    const ghost = structuredClone(wall);
    ghost.actors[1].components.find((c) => c.component === "Body").physics.trigger = true;
    assert.equal(pos(start(ghost)())[0], 8);
    const masked = structuredClone(wall);
    masked.actors[1].components.find((c) => c.component === "Body").physics.collision_mask = 0;
    assert.equal(pos(start(masked)())[0], 8);
    const unchanged = start(create(move(0, 0, 0.0001), say("skipped")))();
    assert.equal(unchanged.say, "1");
    assert.equal(pos(unchanged)[2], 0);
    const resize = start(
      create(block("SetController", { property: "Height", value: num(3) }), move(0, 0, 0), say("height")),
    )();
    assert.equal(resize.say, "3");
    const walk = create();
    const first = start(walk),
      second = start(walk);
    first(12);
    const a = pos(first(1, "ArrowRight"));
    const b = pos(second(1, "ArrowUp"));
    assert.ok(a[1] < b[1] && b[1] < 3);
    assert.ok(a[0] > 0.06 && b[2] < -0.06);
    const landed = pos(first(90));
    assert.ok(Math.abs(landed[1] - 1.18) < 0.03);
    assert.ok(pos(second())[1] > 2.95);

    const runner = create();
    runner.actors[0].components.push(motorComponent());
    runner.actors[0].strands = [
      {
        id: "status",
        x: 120,
        y: 155,
        instructions: [block("WhenMotor", { event: "Jump" }), block("Say", { text: text("jumped") })],
      },
    ];
    const player = start(runner);
    assert.ok(Math.abs(pos(player(90))[1] - 1.18) < 0.03);
    const jump = player(16, "Space");
    assert.ok(pos(jump)[1] > 1.7);
    assert.equal(jump.say, "jumped");
    player(80);
    const normal = pos(player(30, "KeyD"))[0];
    const sprint = pos(player(30, "KeyD", "ShiftLeft"))[0] - normal;
    assert.ok(normal > 1 && sprint > normal);
    // A guest seat drives only its own motor. Host keys must not leak in.
    const guest = structuredClone(runner);
    guest.actors[0].components.at(-1).motor.player = 1;
    guest.multiplayer = { enabled: true, max_guests: 1, port: 7777, announce: false };
    validateProject(guest, { publish: true });
    const room = new Preview(JSON.stringify(guest));
    t.after(() => room.free());
    let packet;
    for (let i = 0; i < 30; i++) packet = room.stepRoom(1 / 60, '["ArrowLeft"]', '[["ArrowRight"]]');
    assert.ok(pos(JSON.parse(packet)[0])[0] > 1);
    const script = structuredClone(runner);
    script.actors[0].components.at(-1).motor.owner = "Script";
    script.actors[0].strands[0].instructions = [
      block("WhenStarted"),
      block("MotorAct", { action: "Intent", x: num(1), y: num(0), z: num(0) }),
    ];
    const scripted = start(script);
    assert.ok(pos(scripted(30, "ArrowLeft"))[0] > 1);
    const stance = structuredClone(runner);
    stance.actors[0].strands[0].instructions = [
      block("WhenStarted"),
      block("Forever", { body: [block("Say", { text: op("MotorNumber", text("crouching")) })] }),
    ];
    const crouch = start(stance);
    crouch(90);
    assert.equal(crouch(10, "KeyC").say, "1");
    assert.equal(crouch(10).say, "0");
  },
);

test("desktop third-person camera and input maps stay bounded", async () => {
  const { default: preset } = await import("../src/third-person.json", { with: { type: "json" } });
  const project = create();
  project.settings.input.actions.push(...structuredClone(preset.actions));
  const parts = project.actors[0].components;
  parts.push({
    component: "Camera",
    camera: { view: "ThirdPerson", offset: [0, 0.6, 0], distance: 5, pitch: 15, fov: 75 },
  });
  parts.push({ component: "PlayerCamera", player_camera: structuredClone(preset.camera) });
  validateProject(project, { publish: true });
  const original = parts.at(-1).player_camera;
  for (const invalid of [{ player: 9 }, { sensitivity: -1 }, { zoom_max: 1e8 }, { extra: true }]) {
    parts.at(-1).player_camera = { ...original, ...invalid };
    assert.throws(() => validateProject(project, { publish: true }));
  }
  parts.at(-1).player_camera = original;
  project.settings.input.actions.at(-1).bindings[0].key = "unknown";
  assert.throws(() => validateProject(project, { publish: true }));
  project.settings.input.actions.splice(-1, 1, structuredClone(preset.actions.at(-1)));
  parts.splice(-2, 1);
  assert.throws(() => validateProject(project, { publish: true }));
});
