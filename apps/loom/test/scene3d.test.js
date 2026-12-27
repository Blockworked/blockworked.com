import { addGpuiDefaults } from "./gpui-defaults.js";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { decode } from "fast-png";
import { start3D, primitive, solids } from "../public/scene.js";
import { validateProject } from "../src/validate.js";
import { colliderComponent } from "../public/body-data.js";
import { cover3D } from "../src/cover3d.js";
import { coverPng } from "../src/preview.js";
import starter from "../src/starter.json" with { type: "json" };

function project3D() {
  const result = structuredClone(starter);
  result.scenes[0].actors = result.actors;
  return start3D(result);
}

test("web imports accept legacy and current headset defaults and reject custom build settings", () => {
  const p = project3D();
  validateProject(p, { publish: true });
  p.android.headset = false;
  Object.assign(p.settings.quality, { vr_edges: "Full", vr_mode: "Default", vr_refresh_hz: 0 });
  validateProject(p, { publish: true });
  for (const change of [
    (q) => (q.android.headset = true),
    (q) => (q.android.keystore = "private"),
    (q) => (q.settings.quality.vr_refresh_hz = 120),
    (q) => (q.settings.quality.vr_mode = "unexpected"),
    (q) => (q.settings.quality.vr_edges = "unexpected"),
  ]) {
    const edited = structuredClone(p);
    change(edited);
    assert.throws(() => validateProject(edited, { publish: true }), /Unsupported/);
  }
});

test("3D imports preserve native primitives, reject mixed dimensions and restrict resources", () => {
  for (const shape of solids) {
    const p = project3D();
    p.actors[0].components[1].visual = primitive(shape, "#2177FA");
    p.actors[0].components[0].placement.rotation = [10, 25, 42];
    validateProject(p, { publish: true });
    const cover = cover3D(p);
    assert.ok(JSON.parse(cover).polygons.length >= 2);
    const { data } = decode(coverPng(cover));
    assert.ok(new Set(data).size >= 3);
  }
  for (const mutate of [
    (p) => (p.world.mode = "TwoD"),
    (p) => (p.actors[0].components[1].visual = starter.actors[0].components[1].visual),
    (p) => (p.actors[0].components[1].visual = { shape: "Model", path: "model.glb" }),
    (p) => (p.actors[0].components[1].visual.radius = -2),
    (p) => (p.actors[0].components[3].physics.collision_mask = 256),
    (p) => (p.world.camera.look_at = p.world.camera.position),
    (p) => (p.world.camera.zoom = 0),
    (p) => (p.world.lighting.sun_cookie = "texture.png"),
    (p) => (p.world.lighting.light_direction = [0, 0, 0]),
  ]) {
    const p = project3D();
    mutate(p);
    assert.throws(() => validateProject(p), /Unsupported/);
  }
});

const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
test(
  "Wasm runs 3D movement, forces, collision hats and sensor overlaps",
  { skip: !existsSync(bundle) },
  async (t) => {
    globalThis.document = { getElementById: () => null };
    t.after(() => delete globalThis.document);
    const { default: init, Preview, browser_starter } = await import("../public/blockloom_web.js");
    await init({ module_or_path: gunzipSync(readFileSync(bundle)) });
    const native = JSON.parse(browser_starter(true));
    validateProject(native, { publish: true });
    assert.deepEqual(native.world, addGpuiDefaults(project3D().world));
    assert.deepEqual(
      native.actors.map((a) => a.components),
      project3D().actors.map((a) => a.components),
    );
    const num = (value) => ({ kind: "Number", value });
    function run(p, blocks, ticks) {
      p.actors[0].strands = [
        { x: 10, y: 20, id: "strand1", instructions: blocks.map((kind, i) => ({ id: "ins" + i, kind })) },
      ];
      validateProject(p, { publish: true });
      const vm = new Preview(JSON.stringify(p));
      try {
        let frame;
        for (let i = 0; i < ticks; i++) frame = JSON.parse(vm.step(1 / 60, "[]"));
        return frame[0].components[0].placement;
      } finally {
        vm.free();
      }
    }
    for (const trigger of [false, true]) {
      const p = project3D();
      p.actors[1].components[3].physics.trigger = trigger;
      const { position, rotation } = run(
        p,
        [
          { type: "WhenCollision", with: "Ground", phase: "Enter", scope: trigger ? "Trigger" : "Collision" },
          { type: "SetRotation", axis: "Y", degrees: num(35) },
        ],
        90,
      );
      assert.ok(Math.abs(rotation[1] - 35) < 0.01);
      assert.ok(trigger ? position[1] < 0 : Math.abs(position[1] - 0.6) < 0.01);
    }
    const motion = project3D();
    motion.world.gravity = [0, 0, 0];
    const { position } = run(motion, [{ type: "WhenStarted" }, { type: "Move", steps: num(0.2) }], 3);
    assert.ok(Math.abs(position[2] + 0.2) < 0.01);
    motion.actors[0].components[3].physics.lock_rotation = false;
    const force = { mode: "VelocityChange", x: num(0), y: num(0), z: num(2) };
    const moved = run(
      motion,
      [{ type: "WhenStarted" }, { type: "AddForce", ...force }, { type: "AddTorque", ...force }],
      30,
    );
    assert.ok(Math.abs(moved.position[2] - 1) < 0.02);
    assert.ok(Math.abs(moved.rotation[2] - 180 / Math.PI) < 1);
  },
);

test("3D children follow a parent in the same scene, never in a loop", () => {
  const withChild = (parent, offset = [0, 1, 0]) => {
    const p = project3D();
    const child = structuredClone(p.actors[0]);
    child.id = "lantern";
    child.name = "Lantern";
    child.components.push({ component: "Parent", parent, offset });
    p.actors.push(child);
    p.scenes[0].actors = p.actors;
    return p;
  };
  validateProject(withChild(project3D().actors[0].id), { publish: true });
  validateProject(withChild(project3D().actors[0].id, null), { publish: true });
  for (const p of [withChild("lantern"), withChild("missing"), withChild(project3D().actors[0].id, [0, 1])])
    assert.throws(() => validateProject(p));
  const loop = withChild(project3D().actors[0].id);
  loop.actors[0].components.push({ component: "Parent", parent: "lantern", offset: null });
  assert.throws(() => validateProject(loop), /Parent loop/);
});

test("3D projects keep custom actions, volumes and a physics library", () => {
  const tuned = () => {
    const p = project3D();
    p.settings.input.actions.push({
      name: "Dash",
      bindings: [
        { binding: "Key", key: "q" },
        { binding: "Key", key: "shift" },
      ],
    });
    p.settings.sound.music_volume = 0.4;
    p.physics = {
      schema_version: 0,
      profile: "Legacy",
      layers: { disabled_3d: [[1, 2]] },
      materials: {
        materials: [
          {
            dimension: "Three",
            id: "slick",
            name: "Slick",
            material: {
              static_friction: 0.05,
              dynamic_friction: 0.02,
              bounciness: 0,
              friction_combine: "Average",
              bounce_combine: "Average",
            },
          },
        ],
      },
    };
    const floor = structuredClone(p.actors[0]);
    floor.id = "floor";
    floor.name = "Floor";
    floor.components = floor.components.filter((c) => c.component !== "Body");
    const collider = colliderComponent(floor.components[1].visual, true);
    collider.collider.material = { kind: "Asset", id: "slick" };
    floor.components.push(collider);
    p.actors.push(floor);
    p.scenes[0].actors = p.actors;
    return p;
  };
  validateProject(tuned(), { publish: true });
  const broken = [
    (p) => p.settings.input.actions.push({ name: "dash", bindings: [] }),
    (p) => p.settings.input.actions.push({ name: "Odd", bindings: [{ binding: "Key", key: "unknown" }] }),
    (p) => (p.settings.sound.master_volume = 3),
    (p) => (p.settings.quality.resolution_scale = 0.5),
    (p) => (p.settings.style = "theme"),
    (p) => (p.physics.materials.materials[0].material.bounciness = 4),
    (p) => (p.physics.cooking = {}),
    (p) => (p.physics.layers.disabled_3d = [[2, 1]]),
    (p) => (p.physics.materials.materials[0].dimension = "Two"),
    (p) => delete p.physics,
  ];
  for (const change of broken) {
    const p = tuned();
    change(p);
    assert.throws(() => validateProject(p));
  }
});

test("3D players keep a custom first-person or third-person camera", async () => {
  const { default: preset } = await import("../src/third-person.json", { with: { type: "json" } });
  const custom = (view, changes) => {
    const p = project3D();
    p.actors[0].components.push(
      { component: "Camera", camera: { view, offset: [0, 0.6, 0], distance: 5, pitch: 10, fov: 80 } },
      { component: "PlayerCamera", player_camera: { ...structuredClone(preset.camera), ...changes } },
    );
    p.scenes[0].actors = p.actors;
    return p;
  };
  validateProject(custom("FirstPerson", { turn_body: true, smoothing: 0.3, zoom: false, sensitivity: 0.2 }), {
    publish: true,
  });
  validateProject(custom("ThirdPerson", { look: false, min_pitch: -30, max_pitch: 60, zoom_max: 20 }), {
    publish: true,
  });
  for (const changes of [{ min_pitch: 50, max_pitch: 10 }, { smoothing: -1 }, { dead_zone: [0] }, { player: 1.5 }])
    assert.throws(() => validateProject(custom("ThirdPerson", changes)), /player camera/);
});

test("3D emitters keep their native particles, within what the browser draws", () => {
  const spec = (changes = {}) => ({
    rate: 0,
    lifetime: 2,
    speed: 1,
    spread: 60,
    gravity_scale: 0.5,
    size_start: 0.3,
    size_end: 0.1,
    color_start: "#FFFFFF",
    color_end: "#FF5A1F",
    max: 128,
    wind: 1,
    shape: { shape: "Sphere", radius: 0.5, surface: false },
    direction: "Facing",
    bursts: [{ time: 0, count: 16, cycles: 1, interval: 1 }],
    modules: [{ module: "Drag", amount: 0.5 }, { module: "Attractor", target: "Player", strength: 10, radius: 0, kill_radius: 0 }],
    render: {
      blend: "Additive",
      facing: "Velocity",
      stretch: 0.05,
      lit: false,
      soft: 0,
      intensity: 2,
      flipbook: { image: "", columns: 1, rows: 1, fps: 0, random_start: false, blend: true },
      size: { keys: [{ t: 0, v: 1 }] },
      color: { keys: [{ t: 0, color: "#FFFFFF", alpha: 1 }] },
      alpha: { keys: [{ t: 0, v: 1 }, { t: 1, v: 0 }] },
      rotation: { keys: [{ t: 0, v: 0 }] },
      spin: 0,
      random_rotation: false,
      size_random: 0,
      translucency: 0,
    },
    ribbon: {
      enabled: false,
      source: "Particles",
      points: 16,
      step: 0.25,
      tessellation: 2,
      width: 0.2,
      width_curve: { keys: [{ t: 0, v: 1 }, { t: 1, v: 0 }] },
      color: { keys: [] },
      face_camera: true,
      intensity: 1,
      heads: true,
    },
    sim: "Auto",
    duration: 2,
    ...changes,
  });
  const scene = (emitter, emitters = 1, edit = () => {}) => {
    const p = project3D();
    for (let i = 0; i < emitters; i++) {
      const brazier = structuredClone(p.actors[1]);
      brazier.id = `brazier${i}`;
      brazier.name = `Brazier ${i}`;
      brazier.components = brazier.components.filter((c) => c.component !== "Body");
      brazier.components.push({ component: "Emitter", emitter });
      p.actors.push(brazier);
    }
    edit(p);
    p.scenes[0].actors = p.actors;
    return p;
  };
  validateProject(scene(spec()), { publish: true });
  validateProject(scene(spec(), 1, (p) => (p.scenes[0].world.vfx.budget = 5000)));
  const render = (changes) => spec({ render: { ...spec().render, ...changes } });
  for (const bad of [
    spec({ lifetime: 0 }),
    spec({ color_end: "orange" }),
    spec({ shape: { shape: "MeshSurface" } }),
    spec({ ribbon: { ...spec().ribbon, enabled: true } }),
    spec({ modules: [{ module: "Drag", amount: 500 }] }),
    render({ lit: true }),
    render({ soft: 1 }),
    render({ alpha: { keys: [{ t: 1, v: 0 }, { t: 0, v: 1 }] } }),
    render({ flipbook: { ...spec().render.flipbook, image: "image-0" } }),
  ])
    assert.throws(() => validateProject(scene(bad)), /emitter/);
  assert.throws(() => validateProject(scene(spec(), 33)));
  assert.throws(
    () => validateProject(scene(spec(), 1, (p) => (p.scenes[0].world.vfx.budget = 0))),
    /particle budget/,
  );
  const flat = structuredClone(starter);
  flat.actors[0].components.push({ component: "Emitter", emitter: spec() });
  flat.scenes[0].actors = flat.actors;
  assert.throws(() => validateProject(flat), /emitter/);
});
