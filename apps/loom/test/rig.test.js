import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { library } from "../public/model-data.js";
import { readRig, linkRigs, applyRig, validateRig } from "../public/rig.js";

import starter from "../src/starter.json" with { type: "json" };
import { validateProject } from "../src/validate.js";
import { signal } from "./rig-fixture.js";
import { spriteCover } from "../src/sprite-cover.js";

const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
const wasm = { skip: !existsSync(bundle) && "Build the browser editor to check skeleton import" };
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
  return { project, actor, entries, item, image, spec };
}

test("rig controls scrub the same native pose as playback, and 2D weights interpolate", wasm, async (t) => {
  const { project, item, spec, entries, image } = await fixture();
  const { Skeleton, blend_weights } = await runtime();
  const native = new Skeleton(JSON.stringify(item.rig));
  t.after(() => native.free());
  const pose = JSON.parse(native.pose("", JSON.stringify([["Swing", 0.5, 1]]), false));
  assert.equal(pose[0][1], 6);
  spec.states.push({ name: "Turn", clip: "Swing", speed: 1, next: "", transitions: [], root_motion: false });
  spec.initial = "Turn";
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
