import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { start3D } from "../public/scene.js";
import { constraint, jointKinds, reconcileJoints } from "../public/joints.js";
import { validateProject } from "../src/validate.js";
import starter from "../src/starter.json" with { type: "json" };

function scene(kind = "Fixed") {
  const p = start3D(structuredClone(starter));
  p.scenes[0].actors = p.actors;
  const actor = p.actors[0];
  actor.components.find((c) => c.component === "Body").physics.lock_rotation = false;
  actor.components.push(constraint(kind));
  return p;
}
const spec = (p) => p.actors[0].components.at(-1).constraint;
const place = (actor) => actor.components.find((c) => c.component === "Place").placement;
const legacy = (p) => ({
  component: "Joint",
  joint: { kind: "Rope", anchor: [0, 0, 0], length: 2, target: p.actors[1].id },
});
const num = (value) => ({ kind: "Number", value }),
  txt = (value) => ({ kind: "Text", value });
const cmd = (type, data) => ({ kind: { type, ...data }, id: crypto.randomUUID() });
const act = (action, value = 0) => cmd("JointAct", { action, joint: "pivot", value: num(value) });
const say = (field) =>
  cmd("Say", { text: { kind: "Op", op: "JointNumber", args: [txt(field), txt("pivot")], saved: num(0) } });
const script = (actor, ...instructions) =>
  actor.strands.push({ id: crypto.randomUUID(), x: 0, y: 0, instructions });

test("reject invalid joint settings, repeated handles and dangling endpoints before publication", () => {
  const p = scene("Hinge");
  const s = spec(p);
  s.target = p.actors[1].id;
  p.actors[0].components.unshift(legacy(p), constraint("Ball"));
  validateProject(p, { publish: true });
  for (const mutate of [
    (p) => (spec(p).axis = [0, 0, 0]),
    (p) => (spec(p).kind = "Unsupported"),
    (p) => (spec(p).target = p.actors[0].id),
    (p) => (spec(p).target = "missing"),
    (p) => (spec(p).axis_limits[0] = [5, 1]),
    (p) => (spec(p).break_force = -1),
    (p) => (spec(p).motor.max_force = -1),
    (p) => (spec(p).limit = { enabled: true, min: -270, max: 270 }),
    (p) => (spec(p).id = p.actors[0].components[1].constraint.id),
    (p) => (spec(p).name = "1"),
    (p) => p.actors[0].components.push(legacy(p)),
    (p) => p.actors[0].components.push(...Array.from({ length: 7 }, () => constraint())),
    (p) => (p.actors[1].components = p.actors[1].components.filter((c) => c.component !== "Body")),
  ]) {
    const copy = structuredClone(p);
    mutate(copy);
    assert.throws(() => validateProject(copy, { publish: true }));
  }
  const copy = structuredClone(p);
  copy.actors[1].components = copy.actors[1].components.filter((c) => c.component !== "Body");
  assert.throws(() => reconcileJoints(copy.actors));
  p.actors.pop();
  reconcileJoints(p.actors);
  assert.equal(p.actors[0].components.filter((c) => c.component === "Constraint").length, 1);
  validateProject(p, { publish: true });
});

const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
test(
  "Rapier resolves all eight constraint types and legacy ropes",
  { skip: !existsSync(bundle) },
  async (t) => {
    globalThis.document = { getElementById: () => null };
    t.after(() => delete globalThis.document);
    const { default: init, Preview } = await import("../public/blockloom_web.js");
    await init({ module_or_path: gunzipSync(readFileSync(bundle)) });
    function preview(p) {
      validateProject(p, { publish: true });
      const vm = new Preview(JSON.stringify(p));
      t.after(() => vm.free());
      return (n, ...keys) => {
        let f;
        for (let i = 0; i < n; i++) f = vm.step(1 / 60, JSON.stringify(keys));
        return JSON.parse(f);
      };
    }
    for (const kind of jointKinds) {
      const p = scene(kind);
      spec(p).target = p.actors[1].id;
      const frame = preview(p)(60);
      const y = place(frame[0]).position[1];
      if (kind === "Spring") assert.ok(y > 1.8 && y < 2.1);
      else assert.ok(Math.abs(y - (kind === "Distance" ? 2 : 3)) < 0.01, kind + " got " + y);
    }
    const slider = scene("Slider");
    spec(slider).axis = [0, 1, 0];
    spec(slider).limit = { enabled: true, min: -1, max: 1 };
    assert.ok(Math.abs(place(preview(slider)(60)[0]).position[1] - 2) < 0.02);

    const bounded = scene("Hinge");
    spec(bounded).limit = { enabled: true, min: -10, max: 25 };
    Object.assign(spec(bounded).motor, { mode: "Velocity", target: 90, max_force: 300 });
    assert.ok(Math.abs(place(preview(bounded)(60)[0]).rotation[2] - 25) < 0.5);

    const scaled = scene("Fixed");
    script(scaled.actors[0], cmd("WhenKeyPressed", { key: "s" }), cmd("SetScale", { factor: num(1.5) }));
    const grow = preview(scaled);
    grow(15);
    const after = place(grow(60, "KeyS")[0]);
    assert.equal(after.scale, 1.5);
    assert.ok(Math.abs(after.position[1] - 3) < 0.02);

    const rope = scene();
    rope.actors[0].components.pop();
    rope.actors[0].components.push(legacy(rope));
    place(rope.actors[0]).position = [0, 1, 0];
    rope.world.gravity = [0, 9.81, 0];
    assert.ok(Math.abs(place(preview(rope)(60)[0]).position[1] - 2) < 0.02);

    const p = scene("Hinge");
    const actor = p.actors[0];
    spec(p).name = "Pivot";
    script(actor, cmd("WhenStarted"), act("MotorSpeed", 90), cmd("Forever", { body: [say("angle")] }));
    const running = preview(p);
    const other = structuredClone(p);
    other.actors[0].strands = [];
    const independent = preview(other);
    for (let i = 0; i < 60; i++) {
      running(1);
      independent(1);
    }
    const spun = running(1)[0];
    assert.ok(Math.abs(place(spun).rotation[2] - 90) < 2);
    assert.ok(Math.abs(Number(spun.say) - 90) < 2);
    assert.equal(place(independent(1)[0]).rotation[2] + 0, 0);

    const latch = scene();
    spec(latch).name = "pivot";
    script(latch.actors[0], cmd("WhenStarted"), act("Disable"), cmd("Forever", { body: [say("enabled")] }));
    script(latch.actors[0], cmd("WhenKeyPressed", { key: "e" }), act("Enable"));
    const toggle = preview(latch);
    assert.equal(toggle(3)[0].say, "0");
    assert.equal(toggle(3, "KeyE")[0].say, "1");

    for (const explicit of [true, false]) {
      const drop = scene();
      const s = spec(drop);
      s.name = "pivot";
      s.break_message = "released";
      if (!explicit) s.break_force = 0.001;
      script(
        drop.actors[0],
        cmd("WhenStarted"),
        ...(explicit ? [act("Break"), act("Enable")] : []),
        cmd("Forever", { body: [say("broken")] }),
      );
      script(drop.actors[1], cmd("WhenMessage", { name: "released" }), cmd("Say", { text: txt("falling") }));
      const f = preview(drop)(60);
      assert.equal(f[0].say, "1");
      assert.equal(f[1].say, "falling");
      assert.ok(place(f[0]).position[1] < 1);
    }
  },
);
