import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { convertBody, colliderComponent } from "../public/body-data.js";
import { controllerComponent, motorComponent } from "../public/controller.js";
import { constraint } from "../public/joints.js";
import { start3D } from "../public/scene.js";
import { validateProject } from "../src/validate.js";
import starter from "../src/starter.json" with { type: "json" };

const num = (value) => ({ kind: "Number", value });
const text = (value) => ({ kind: "Text", value });
const op = (op, ...args) => ({ kind: "Op", op, args, saved: num(0) });
const vector = (x, y, z = 0) => ({ x: num(x), y: num(y), z: num(z) });
const script = (...blocks) => ({
  x: 0,
  y: 0,
  id: crypto.randomUUID(),
  instructions: blocks.map((kind) => ({ id: crypto.randomUUID(), kind })),
});
const start = { type: "WhenStarted" };
const say = (text) => ({ type: "Say", text });
const component = (a, type) => a.components.find((c) => c.component === type);
const place = (a) => component(a, "Place").placement;
const body = (a) => component(a, "Body").physics;
function sample(threeD = false) {
  const p = structuredClone(starter);
  p.scenes[0].actors = p.actors;
  p.scenes[0].world = p.world;
  if (threeD) start3D(p);
  return p;
}

test("2D body, joint and motor publication checks preserve the desktop dimensions", () => {
  for (const invalid of [
    (p) => (body(p.actors[0]).mass = 0),
    (p) => (body(p.actors[0]).collision_mask = 256),
    (p) => (body(p.actors[0]).one_way = true),
    (p) => p.actors[0].components.push(constraint("Ball")),
    (p) => p.actors[0].components.push(controllerComponent()),
    (p) => p.actors[0].components.push(motorComponent()),
  ]) {
    const p = sample();
    invalid(p);
    assert.throws(() => validateProject(p, { publish: true }));
  }
});

const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
test("Rapier in the browser VM", { skip: !existsSync(bundle) }, async (t) => {
  globalThis.document = { getElementById: () => null };
  t.after(() => delete globalThis.document);
  const wasm = await import("../public/blockloom_web.js");
  await wasm.default({ module_or_path: gunzipSync(readFileSync(bundle)) });
  function play(p) {
    validateProject(p, { publish: true });
    const vm = new wasm.Preview(JSON.stringify(p));
    t.after(() => vm.free());
    return (ticks = 1, ...keys) => {
      let frame;
      for (let i = 0; i < ticks; i++) frame = JSON.parse(vm.step(1 / 60, JSON.stringify(keys)));
      return frame[0];
    };
  }
  await t.test("circles land on turned platforms, ignore filtered layers and sense triggers", () => {
    const p = sample();
    const [a, floor] = p.actors;
    component(a, "Look").visual = { shape: "Circle", radius: 24, color: "#334455" };
    place(floor).rotation[2] = 10;
    a.strands = [
      script(
        { type: "WhenCollision", with: "Ground", phase: "Enter", scope: "Collision" },
        say(text("landed")),
      ),
    ];
    assert.equal(play(p)(65).say, "landed");
    body(floor).collision_mask = 0;
    const passed = play(p)(65);
    assert.equal(passed.say, "");
    assert.ok(place(passed).position[1] < -300);
    body(floor).collision_mask = 255;
    body(floor).trigger = true;
    a.strands[0].instructions[0].kind.scope = "Trigger";
    const sensed = play(p)(65);
    assert.equal(sensed.say, "landed");
    assert.ok(place(sensed).position[1] < -300);
  });
  await t.test("one-way platforms let an actor rise through and catch its fall", () => {
    const p = sample();
    const [a, floor] = p.actors;
    place(a).position = [0, -300, 6];
    body(floor).one_way = true;
    a.strands = [script(start, { type: "SetVelocity", ...vector(0, 650) })];
    const step = play(p);
    assert.ok(place(step(35)).position[1] > -150);
    const at = place(step(75)).position;
    assert.ok(Math.abs(at[1] + 170) < 0.3);
    assert.equal(at[2], 6);
  });
  await t.test("real mass, force and angular impulses move a free body, a fixed joint holds it", () => {
    const p = sample();
    const a = p.actors[0];
    p.world.gravity = [0, 0, 0];
    Object.assign(body(a), { lock_rotation: false, mass: 2 });
    a.strands = [
      script(
        start,
        { type: "AddForce", mode: "Impulse", ...vector(120, 0) },
        { type: "AddTorque", mode: "VelocityChange", ...vector(0, 0, 2) },
      ),
    ];
    const moved = place(play(p)(30));
    assert.ok(Math.abs(moved.position[0] - 30) < 0.05);
    assert.ok(Math.abs(moved.rotation[2] - 180 / Math.PI) < 0.1);
    a.components.push(constraint("Fixed"));
    const fixed = place(play(p)(30));
    assert.ok(Math.abs(fixed.position[0]) < 0.05 && Math.abs(fixed.rotation[2]) < 0.1);
  });
  await t.test("a player capsule lands, jumps and switches to top-down motion", () => {
    const p = sample();
    const a = p.actors[0];
    a.components = a.components.filter((c) => c.component !== "Body");
    a.components.push(controllerComponent(undefined, true), motorComponent(undefined, true));
    const step = play(p);
    const ground = place(step(95)).position;
    assert.ok(ground[1] < -155 && ground[1] > -171);
    const jump = place(step(12, "Space", "ArrowRight")).position;
    assert.ok(jump[0] > 12 && jump[1] > ground[1] + 15);
    component(a, "CharacterMotor").motor.top_down = true;
    assert.ok(place(play(p)(20, "ArrowUp")).position[1] > 180);
  });
  for (const spatial of [false, true])
    await t.test(
      (spatial ? "3D" : "2D") +
        " casts, overlaps and nearest hits use the live world and retain separate results",
      () => {
        const p = sample(spatial);
        const [a, floor] = p.actors;
        const distance = spatial ? 2.9 : 360;
        const y = place(a).position[1];
        const at = place(floor).position[1];
        const ray = {
          type: "CastRay",
          hits: "Nearest",
          triggers: "Ignore",
          from_x: num(0),
          from_y: num(y),
          from_z: num(0),
          to_x: num(0),
          to_y: num(at),
          to_z: num(0),
        };
        const answer = op("QueryNumber", num(1), text("distance"));
        a.strands = [
          script(start, ray, say(answer)),
          script({ type: "WhenKeyPressed", key: "space" }, say(answer)),
        ];
        const step = play(p);
        assert.ok(Math.abs(Number(step().say) - distance) < 0.001);
        body(floor).trigger = true;
        const ghost = play(p);
        assert.equal(ghost().say, "0");
        assert.ok(Math.abs(Number(step(1, "Space").say) - distance) < 0.001);
        assert.equal(ghost(1, "Space").say, "0");
        for (const q of [
          { ...ray, type: "CastBall", hits: undefined, radius: num(0.25) },
          { type: "OverlapBall", radius: num(1), ...vector(0, at) },
          { type: "FindClosest", range: num(distance + 10), ...vector(0, y) },
        ]) {
          delete q.hits;
          a.strands = [
            script(start, { ...q, triggers: "Include" }, say(op("QueryText", num(1), text("actor")))),
          ];
          assert.equal(play(p)().say, floor.name);
        }
        body(floor).collision_mask = 0;
        assert.equal(play(p)().say, "");
      },
    );

  await t.test("3D sliding friction slows a moving body independently of static friction", () => {
    function slide(dynamic_friction) {
      const p = sample(true);
      const actor = p.actors[0];
      place(actor).position[1] = 0.6;
      actor.strands = [script(start, { type: "SetVelocity", ...vector(4, 0) })];
      for (const a of p.actors) {
        convertBody(a, true);
        Object.assign(component(a, "Collider").collider.material_overrides, {
          static_friction: 1,
          dynamic_friction,
        });
      }
      return place(play(p)(60)).position[0];
    }
    assert.ok(slide(0) > 3.9);
    assert.ok(slide(1) < 1);
  });
  for (const spatial of [false, true]) {
    const dim = spatial ? "3D" : "2D";
    await t.test(dim + " plans independent solid and sensor shapes with stable IDs and filters", () => {
      const p = sample(spatial);
      const [a, floor] = p.actors;
      for (const actor of p.actors) convertBody(actor, spatial);
      const cs = component(floor, "Collider").collider;
      cs.queryable = false;
      const sensor = colliderComponent(component(floor, "Look").visual, spatial, spatial ? "Box" : "Rect");
      sensor.collider.trigger = true;
      sensor.collider.center[1] = spatial ? 1 : 100;
      floor.components.push(sensor);
      const at = place(floor).position[1] + sensor.collider.center[1];
      a.strands = [
        script(
          start,
          { type: "OverlapBall", radius: num(1), triggers: "Include", ...vector(0, at) },
          say(op("QueryText", num(1), text("collider"))),
        ),
        script(
          { type: "WhenCollision", with: floor.name, phase: "Enter", scope: "Trigger" },
          say(text("sensed")),
        ),
      ];
      const step = play(p);
      assert.equal(step().say, sensor.collider.id);
      const grounded = step(100);
      assert.equal(grounded.say, "sensed");
      assert.ok(Math.abs(place(grounded).position[1] - (spatial ? 0.6 : -170)) < 0.2);
      sensor.collider.enabled = false;
      assert.equal(play(p)(100).say, "");
      cs.legacy_mask = 0;
      assert.ok(place(play(p)(100)).position[1] < (spatial ? -1 : -300));
    });
    await t.test(dim + " trigger-only moving body detects a fixed platform without sticking", () => {
      const p = sample(spatial);
      const [a, floor] = p.actors;
      body(a).trigger = true;
      for (const actor of p.actors) convertBody(actor, spatial);
      a.strands = [
        script(
          { type: "WhenCollision", with: floor.name, phase: "Enter", scope: "Trigger" },
          say(text("sensed")),
        ),
      ];
      const result = play(p)(100);
      assert.equal(result.say, "sensed");
      assert.ok(place(result).position[1] < (spatial ? -1 : -300));
    });
    await t.test(dim + " explicit mass, frozen translation and a second collider", () => {
      const p = sample(spatial);
      const a = p.actors[0];
      convertBody(a, spatial);
      const rb = component(a, "Rigidbody").rigidbody;
      rb.mass = { mode: "Explicit", mass: 2 };
      rb.constraints.freeze_position[1] = true;
      const part = colliderComponent(component(a, "Look").visual, spatial, spatial ? "Sphere" : "Circle");
      part.collider.center[0] = spatial ? 2 : 60;
      a.components.push(part);
      a.strands = [script(start, { type: "AddForce", mode: "Impulse", ...vector(12, -18) })];
      const [x, y] = place(play(p)(30)).position;
      assert.ok(Math.abs(x - 3) < 0.02);
      assert.ok(Math.abs(y - place(a).position[1]) < 0.01);
      rb.linear_damping = 2;
      const dragged = place(play(p)(30)).position[0];
      assert.ok(dragged > 0 && dragged < 2.9);
    });
    await t.test(dim + " each primitive responds to a direct query at its surface", () => {
      const p = sample(spatial);
      const [a, floor] = p.actors;
      floor.components = floor.components.filter((c) => c.component !== "Body");
      const visual = component(floor, "Look").visual;
      const kinds = spatial
        ? ["Box", "Sphere", "Capsule"]
        : ["Rect", "Circle", "Capsule2d", "Polygon", "Chain", "Edge"];
      for (const kind of kinds) {
        const part = colliderComponent(visual, spatial, kind);
        floor.components.push(part);
        const at = place(floor).position[1];
        a.strands = [
          script(
            start,
            {
              type: "CastRay",
              hits: "Nearest",
              triggers: "Include",
              from_x: num(0),
              from_y: num(at + 100),
              from_z: num(0),
              to_x: num(0),
              to_y: num(at - 100),
              to_z: num(0),
            },
            say(op("QueryText", num(1), text("collider"))),
          ),
        ];
        assert.equal(play(p)().say, part.collider.id, kind);
        floor.components.pop();
      }
    });
  }
});
