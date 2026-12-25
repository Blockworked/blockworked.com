import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const script = readFileSync(new URL("../scripts/player-options.js", import.meta.url), "utf8");
const graphicsPack = runInNewContext(script + "\ngraphicsPack");

test("launch options preserve packed IDs, 2D worlds and other render settings", () => {
  const world = { mode: "ThreeD", post: { ssr: { enabled: false, thickness: 0.18 } } };
  const text = JSON.stringify({
    project: {
      seed: "seedValue",
      world,
      settings: { quality: { preset: "High", resolution_scale: 0.9 } },
      scenes: [{ world }, { world: { mode: "TwoD" } }],
    },
  }).replace('"seedValue"', "18446744073709551615");
  assert.equal(graphicsPack(text, {}), text);
  const result = graphicsPack(text, { preset: "Medium", rayTracing: "on" });
  assert.ok(result.includes("18446744073709551615"));
  const { project } = JSON.parse(result);
  assert.deepEqual(project.settings.quality, { preset: "Medium", resolution_scale: 0.9 });
  assert.deepEqual(project.world.post.ssr, world.post.ssr);
  assert.equal(project.world.lighting.ray_tracing.enabled, true);
  const off = JSON.parse(graphicsPack(result, { rayTracing: "off" }));
  assert.equal(off.project.world.lighting.ray_tracing.enabled, false);
  assert.deepEqual(project.scenes[0].world, project.world);
  assert.deepEqual(project.scenes[1].world, { mode: "TwoD" });
});

test("path tracing respects desktop limits and keeps scene defaults until overridden", () => {
  const settings = {
    enabled: false,
    mode: "PathTraced",
    paths: 4,
    bounces: 6,
    denoiser: "Filter",
    samples: 9,
  };
  const world = { mode: "ThreeD", lighting: { ray_tracing: settings } };
  const pack = JSON.stringify({ project: { world, scenes: [{ world }, { world: { mode: "TwoD" } }] } });
  const apply = (graphics) => JSON.parse(graphicsPack(pack, { rayTracing: "on", ...graphics })).project;
  for (const graphics of [{}, { paths: 17, bounces: 0, denoiser: "bad", tracingMode: "bad" }]) {
    assert.deepEqual(apply(graphics).world.lighting.ray_tracing, { ...settings, enabled: true });
  }
  const project = apply({ paths: 16, bounces: 8, denoiser: "None" });
  assert.deepEqual(project.world.lighting.ray_tracing, {
    ...settings,
    enabled: true,
    paths: 16,
    bounces: 8,
    denoiser: "None",
  });
  assert.deepEqual(project.scenes[0].world, project.world);
  assert.deepEqual(project.scenes[1].world, { mode: "TwoD" });
  assert.deepEqual(apply({ tracingMode: "Hybrid", paths: 2 }).world.lighting.ray_tracing, {
    ...settings,
    enabled: true,
    mode: "Hybrid",
  });
});

test("a free cursor cannot turn a game that wants the mouse", () => {
  const hint = { style: {}, hidden: true };
  const document = Object.assign(new EventTarget(), {
    getElementById: () => hint,
    hasFocus: () => true,
    exitPointerLock() {},
  });
  const window = new EventTarget();
  const canvas = Object.assign(new EventTarget(), {
    requestPointerLock() {
      document.pointerLockElement = canvas;
      document.dispatchEvent(new Event("pointerlockchange"));
    },
  });
  // Node cannot make a trusted event, so read the flag from the fixture.
  const listen = canvas.addEventListener.bind(canvas);
  canvas.addEventListener = (type, run) =>
    listen(type, (event) => run(type === "pointermove" ? event.view : event));
  const hostedMouse = runInNewContext(script + "\nhostedMouse", {
    document,
    window,
    navigator: { userActivation: { isActive: true } },
    matchMedia: () => ({ matches: true }),
    setTimeout: () => 0,
    clearTimeout() {},
    innerWidth: 800,
    innerHeight: 600,
    PointerEvent: function (type, init) {
      const { shiftKey, ctrlKey } = init;
      return Object.assign(new Event(type), { shiftKey, ctrlKey });
    },
  });
  const input = hostedMouse(canvas, { postMessage() {} });
  let copy;
  function passes(fields) {
    let through = true;
    const view = {
      isTrusted: true,
      pointerType: "mouse",
      clientY: 200,
      stopPropagation: () => (through = false),
      ...fields,
    };
    canvas.dispatchEvent(Object.assign(new Event("pointermove"), { view }));
    return through;
  }
  assert.equal(passes(), true, "a menu keeps its cursor");
  canvas.requestPointerLock();
  assert.equal(passes(), true);
  document.pointerLockElement = null;
  assert.equal(passes(), false, "a new tab dropped the mouse");
  assert.equal(hint.hidden, false, "the player is told to click");
  assert.equal(passes({ pointerType: "touch" }), true);
  input({ captured: true });
  assert.equal(passes({ isTrusted: false }), true, "the page holds the mouse for the game");
  assert.equal(hint.hidden, true);
  canvas.addEventListener("pointerup", (event) => (copy = event));
  input({ pointer: { type: "pointerup", shiftKey: true, ctrlKey: true } });
  assert.deepEqual([copy.shiftKey, copy.ctrlKey], [true, true], "the engine sees the keys still held");
  canvas.dispatchEvent(new Event("blockloom-unlock"));
  assert.equal(passes(), true);
});
