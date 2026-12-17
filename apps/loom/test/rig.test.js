import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { library } from "../public/model-data.js";
import { readRig, linkRigs, applyRig, validateRig } from "../public/rig.js";
import { validTransformTail } from "../public/scene-frame.js";
import starter from "../src/starter.json" with { type: "json" };
import { validateProject } from "../src/validate.js";
import { signal } from "./rig-fixture.js";
import { spriteCover } from "../src/sprite-cover.js";

const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
const wasm = { skip: !existsSync(bundle) && "Build the browser editor to run the animation VM" };
async function runtime() {
  const api = await import("../public/blockloom_web.js");
  globalThis.document = { getElementById: () => null };
  try {
    await api.default({ module_or_path: gunzipSync(readFileSync(bundle)) });
  } finally {
    delete globalThis.document;
  }
  return api;
}

async function fixture() {
  const { Preview } = await runtime();
  const project = structuredClone(starter);
  project.scenes[0].actors = project.actors;
  const actor = project.actors[0];
  const entries = library(project, true);
  const rig = "rig-" + "c".repeat(32);
  const image = "image-" + "d".repeat(32);
  const item = await readRig(new File([JSON.stringify(signal)], "Signal.json"), "Signal", runtime);
  entries[rig] = item;
  assert.throws(() => applyRig({ project }, actor, { id: rig, ...item }), /lens.png/);
  entries[image] = { name: "Lens", width: 1, height: 1, pixels: ["ff0022ff"] };
  linkRigs(project);
  assert.equal(item.images["lens.png"], image);
  assert.equal(item.rig.skeleton.images, undefined);
  applyRig({ project }, actor, { id: rig, ...item });
  const spec = actor.components.find((c) => c.component === "Animation").animation;
  return { project, actor, entries, item, image, spec, Preview };
}

test("2D rigs use native Spine poses, blend by actor variable, and follow skin changes", wasm, async (t) => {
  const { project, actor, spec, Preview } = await fixture();
  const blend = {
    x: "steer",
    y: "",
    points: [
      { clip: "Left", x: -1, y: 0 },
      { clip: "Right", x: 1, y: 0 },
    ],
  };
  actor.variables.push({ name: "steer", value: { kind: "Number", value: 0.5 } });
  spec.states.push({
    name: "Drive",
    clip: "Left",
    speed: 1,
    next: "",
    transitions: [],
    root_motion: false,
    blend,
  });
  spec.initial = "Drive";
  validateProject(project, { publish: true });
  for (const [skin, expected] of [
    ["", 2.5],
    ["spare", 6.5],
  ]) {
    spec.skin = skin;
    const vm = new Preview(JSON.stringify(project));
    t.after(() => vm.free());
    const frame = JSON.parse(vm.step(1 / 60, "[]"))[0];
    assert.equal(frame.spriteClip, 1);
    assert.equal(frame.rigPose.length, 1);
    assert.equal(frame.rigPose[0][1], expected);
    const row = [...Array(10), frame.rigPose];
    assert.equal(validTransformTail(row, false), true);
    row[10][0][1] = Infinity;
    assert.equal(validTransformTail(row, false), false);
  }
  // A point may carry its stride and footfalls, as desktop measures them.
  Object.assign(blend.points[1], { stride: 1.5, contacts: [[0.25, 0.7], [0.75, 0.2]] });
  validateProject(project, { publish: true });
  for (const bad of [{ stride: -1 }, { contacts: [] }, { contacts: [[0.2, 1.5]] }, { contacts: [[0.2]] }]) {
    const point = { ...blend.points[1], ...bad };
    blend.points[1] = point;
    assert.throws(() => validateProject(project, { publish: true }), JSON.stringify(bad));
    blend.points[1] = { clip: "Right", x: 1, y: 0 };
  }
  blend.points[0].clip = "Unknown";
  assert.throws(() => validateProject(project, { publish: true }));
});

test("rig controls scrub the same native pose as playback, and 2D weights interpolate", wasm, async (t) => {
  const { project, item, spec, Preview, entries, image } = await fixture();
  const { Skeleton, blend_weights } = await runtime();
  const native = new Skeleton(JSON.stringify(item.rig));
  t.after(() => native.free());
  const pose = JSON.parse(native.pose("", JSON.stringify([["Swing", 0.5, 1]]), false));
  assert.equal(pose[0][1], 6);
  spec.states.push({ name: "Turn", clip: "Swing", speed: 1, next: "", transitions: [], root_motion: false });
  spec.initial = "Turn";
  const vm = new Preview(JSON.stringify(project));
  t.after(() => vm.free());
  let frame;
  for (let i = 0; i < 30; i++) frame = JSON.parse(vm.step(1 / 60, "[]"))[0];
  assert.ok(Math.abs(frame.rigPose[0][1] - 6) < 0.0001);
  const points = [
    [0, 0],
    [0, 1],
    [1, 0],
    [1, 1],
  ].map(([x, y]) => ({ x, y, clip: "Swing" }));
  const weights = JSON.parse(blend_weights(JSON.stringify({ x: "a", y: "b", points }), 0.5, 0.5));
  assert.deepEqual(weights, [
    [0, 0.25],
    [1, 0.25],
    [2, 0.25],
    [3, 0.25],
  ]);
  assert.throws(() => validateRig({ ...item, rig: { ...signal, vertices: [0] } }, entries));
  delete entries[image];
  assert.throws(() => validateProject(project, { publish: true }));
});

test("DragonBones exports preserve the frame rate and invert the local y axis", wasm, async (t) => {
  const { Skeleton } = await runtime();
  const rig = new Skeleton(
    JSON.stringify({
      frameRate: 24,
      armature: [
        {
          bone: [{ name: "root", transform: { y: 4 } }],
          slot: [{ name: "slot", parent: "root" }],
          skin: [{ slot: [{ name: "slot", display: [{ name: "lens" }] }] }],
          animation: [{ name: "Idle", duration: 12 }],
        },
      ],
    }),
  );
  t.after(() => rig.free());
  const info = JSON.parse(rig.info());
  assert.deepEqual(info.clips, [{ name: "Idle", seconds: 0.5 }]);
  assert.equal(info.setup[0][2], -4);
});

test("Rig covers composite all slots into one bounded preview", wasm, async () => {
  const { project, actor, item, spec, entries } = await fixture();
  const second = "image-" + "b".repeat(32);
  entries[second] = { name: "Beacon", width: 1, height: 1, pixels: ["00ff00ff"] };
  item.images["beacon.png"] = second;
  item.setup[0][0] = 1;
  item.setup.push([0, 12, 0, 1, 0, 0, 1, 12, 12, 1, 1, 1, 1]);
  const shapes = [];
  spriteCover(project)(
    shapes,
    actor.components.find((c) => c.component === "Look").visual,
    actor.components.find((c) => c.component === "Place").placement,
    null,
    0,
    spec.rig,
  );
  assert.equal(shapes.length, 576);
  assert.deepEqual([...new Set(shapes.map((row) => row[6]))], ["#ff0022", "#00ff00"]);
});

test("Rig transitions interpolate bone transforms instead of fading whole images", wasm, async (t) => {
  const { project, actor, spec, Preview } = await fixture();
  spec.states = ["Left", "Right"].map((name) => ({
    name,
    clip: name,
    speed: 1,
    next: "",
    transitions: [],
    root_motion: false,
  }));
  spec.initial = "Left";
  spec.states[0].transitions.push({
    to: "Right",
    when: { kind: "Variable", name: "change", compare: "Equal", value: "1" },
    blend: 0.2,
  });
  actor.variables.push({ name: "change", value: { kind: "Number", value: 1 } });
  validateProject(project, { publish: true });
  const vm = new Preview(JSON.stringify(project));
  t.after(() => vm.free());
  function value() {
    const frame = JSON.parse(vm.step(1 / 60, "[]"))[0];
    assert.equal(frame.spriteFade, undefined);
    return frame.rigPose[0][1];
  }
  assert.equal(value(), -5);
  for (let i = 0; i < 5; i++) value();
  assert.ok(Math.abs(value()) < 0.001);
  for (let i = 0; i < 6; i++) value();
  assert.equal(value(), 5);
});

test("Imported event timelines can advance a skeletal state", wasm, async (t) => {
  const { project, spec, Preview } = await fixture();
  spec.states = ["Swing", "Left"].map((name) => ({
    name,
    clip: name,
    speed: 1,
    next: "",
    transitions: [],
    root_motion: false,
  }));
  spec.initial = "Swing";
  spec.states[0].transitions.push({ to: "Left", when: { kind: "Marker", name: "Midpoint" }, blend: 0 });
  validateProject(project, { publish: true });
  const vm = new Preview(JSON.stringify(project));
  t.after(() => vm.free());
  const tick = () => JSON.parse(vm.step(1 / 60, "[]"))[0];
  assert.equal(tick().spriteClip, 2);
  for (let i = 0; i < 15; i++) tick();
  assert.equal(tick().spriteClip, 0);
});
