import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { BoxGeometry, BufferAttribute, BufferGeometry, SphereGeometry } from "three";
import { packGeometry, refitGeometry } from "../src/ray-geometry.js";
import { start3D } from "../public/scene.js";
import { validEnvironmentRow } from "../public/scene-frame.js";
import { tracingSupport, usesTracing } from "../public/requirements.js";
import { validateProject } from "../src/validate.js";
import starter from "../src/starter.json" with { type: "json" };

function scene() {
  const p = start3D(structuredClone(starter));
  p.scenes[0].actors = p.actors;
  return p;
}

test("device requirements distinguish WebGPU, software fallback and blocked adapters", async () => {
  const p = scene();
  assert.equal(usesTracing(p), false);
  p.world.lighting.ray_tracing.enabled = true;
  assert.equal(usesTracing(p), true);
  for (const gpu of [
    undefined,
    {},
    { requestAdapter: async () => null },
    {
      requestAdapter: async () => {
        throw Error("blocked");
      },
    },
  ])
    assert.equal(await tracingSupport(gpu), "unavailable");
  for (const fallback of [true, false]) {
    const gpu = {
      requestAdapter: async () => ({
        info: { isFallbackAdapter: fallback },
        limits: { maxTextureDimension2D: 8192 },
      }),
    };
    assert.equal(await tracingSupport(gpu), fallback ? "software" : "hardware");
  }
});
test("2D start and editor scenes still show a later 3D scene's ray requirement", () => {
  const project = structuredClone(starter);
  const next = scene().scenes[0];
  next.id = "later";
  project.scenes.push(next);
  project.scenes[0].world.lighting.ray_tracing.enabled = true;
  assert.equal(usesTracing(project), false);
  next.world.lighting.ray_tracing.enabled = true;
  assert.equal(usesTracing(project), true);
  next.world.lighting.ray_tracing.enabled = false;
  next.actors[0].strands = [{ instructions: [{ kind: { type: "SetRayTracing", enabled: true } }] }];
  assert.equal(usesTracing(project), true);
});
test("scene imports and multiplayer enforce bounds for ray tracing", () => {
  const p = scene();
  const rt = p.world.lighting.ray_tracing;
  Object.assign(rt, { enabled: true, bounces: 8, samples: 32, gi_distance: 10000 });
  for (const denoiser of ["Auto", "None", "Filter"]) {
    rt.denoiser = denoiser;
    validateProject(p, { publish: true });
  }
  for (const [key, value] of [
    ["denoiser", "unknown"],
    ["samples", 33],
    ["samples", 1.5],
    ["bounces", 0],
    ["gi_distance", 0],
    ["enabled", 1],
  ]) {
    const original = rt[key];
    rt[key] = value;
    assert.throws(() => validateProject(p, { publish: true }));
    rt[key] = original;
  }
  const row = [9.7, false, 50, true, 8, 32];
  assert.ok(validEnvironmentRow(row));
  assert.ok(!validEnvironmentRow(row.with(3, 1)));
  assert.ok(!validEnvironmentRow(row.with(4, 9)));
  assert.ok(!validEnvironmentRow(row.with(5, 1.2)));
});
test("ray hierarchies cover each triangle once and skip to the next subtree", () => {
  for (const geo of [new BoxGeometry(), new SphereGeometry(2, 24, 16), new BoxGeometry().toNonIndexed()]) {
    const packed = packGeometry(geo);
    let faces = 0;
    function walk(at) {
      const first = at + 8;
      const count = packed[at + 7];
      const end = count ? first + count * 12 : walk(walk(first));
      assert.equal(at + packed[at + 3] * 4, end);
      faces += count;
      return end;
    }
    assert.equal(walk(0), packed.length);
    assert.equal(faces, (geo.index ?? geo.attributes.position).count / 3);
    geo.userData.rayTree = packed;
    const x = packed[0];
    assert.equal(refitGeometry(geo), false);
    geo.translate(2, 1, 3);
    assert.equal(refitGeometry(geo), true);
    assert.ok(Math.abs(packed[0] - x - 2) < 1e-6);
  }
});
test("painted triangle colors follow indices and survive animation refits", () => {
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0), 3));
  geo.setAttribute("color", new BufferAttribute(Uint8Array.of(255, 0, 0, 0, 255, 0, 0, 0, 255), 3, true));
  geo.setIndex([2, 0, 1]);
  const tree = (geo.userData.rayTree = packGeometry(geo));
  const colors = () => [tree[11], tree[15], tree[19]];
  assert.deepEqual(colors(), [0xff0000, 0xff, 0xff00]);
  geo.translate(1, 2, 3);
  assert.ok(refitGeometry(geo));
  assert.deepEqual(colors(), [0xff0000, 0xff, 0xff00]);
});
test("refit keeps textured subtrees aligned and UV pairs intact", () => {
  const geo = new BoxGeometry();
  geo.userData.map = {};
  const tree = (geo.userData.rayTree = packGeometry(geo));
  assert.equal(tree.length, 3 * 8 + 12 * 20);
  const original = tree.slice();
  geo.translate(3, 2, 1);
  assert.ok(refitGeometry(geo));
  assert.deepEqual([...tree.slice(0, 3)], [2.5, 1.5, 0.5]);
  geo.translate(-3, -2, -1);
  assert.ok(refitGeometry(geo));
  assert.deepEqual(tree, original);
});
const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
test(
  "tracing blocks see the active renderer and update lighting without changing the draft",
  { skip: !existsSync(bundle) },
  async (t) => {
    globalThis.document = { getElementById: () => null };
    t.after(() => delete globalThis.document);
    const { default: init, Preview } = await import("../public/blockloom_web.js");
    await init({ module_or_path: gunzipSync(readFileSync(bundle)) });
    const p = scene();
    const num = (value) => ({ kind: "Number", value });
    const op = (op) => ({ kind: "Op", op, args: [], saved: num(0) });
    const instructions = [
      { type: "WhenStarted" },
      { type: "SetRayTracing", enabled: true },
      { type: "SetGiSamples", samples: num(4) },
      { type: "SetGiBounces", bounces: num(2) },
      { type: "Wait", duration: num(0.03) },
      {
        type: "If",
        condition: op("RayTracingAvailable"),
        body: [
          {
            id: "available",
            kind: {
              type: "If",
              condition: op("IsRayTracing"),
              body: [{ id: "say", kind: { type: "Say", text: { kind: "Text", value: "Tracing" } } }],
            },
          },
        ],
      },
    ].map((kind, i) => ({ id: "ray" + i, kind }));
    p.actors[0].strands = [{ id: "start", x: 0, y: 0, instructions }];
    assert.ok(usesTracing(p));
    validateProject(p, { publish: true });
    for (const supported of [true, false]) {
      const vm = new Preview(JSON.stringify(p));
      vm.setTracingAvailable(supported);
      t.after(() => vm.free());
      let result;
      for (let i = 0; i < 8; i++) result = JSON.parse(vm.step(1 / 60, "[]"));
      const [, , rt] = JSON.parse(vm.environment());
      assert.equal(rt.samples, 4);
      assert.equal(rt.bounces, 2);
      assert.equal(rt.enabled, true);
      assert.equal(result[0].say, supported ? "Tracing" : "");
    }
    assert.equal(p.world.lighting.ray_tracing.enabled, false);
  },
);
