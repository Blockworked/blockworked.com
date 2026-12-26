import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { validateProject } from "../src/validate.js";
import { spriteCover } from "../src/sprite-cover.js";
import { validTransformTail } from "../public/scene-frame.js";
import { library } from "../public/model-data.js";
import { reimport } from "../public/asset-folders.js";
import starter from "../src/starter.json" with { type: "json" };

const path = "image-" + "b".repeat(32);
function sample() {
  const project = structuredClone(starter);
  library(project, true)[path] = { name: "Signal", width: 2, height: 1, pixels: ["ff0000ff00ff00ff"] };
  const actor = project.actors[0];
  const visual = { shape: "Image", size: [50, 50], path };
  actor.components.find((c) => c.component === "Look").visual = visual;
  const sheet = { image: path, columns: 2, rows: 1, first: 0, count: 2 };
  const clip = {
    name: "Flash",
    frames: [],
    sheet,
    fps: 8,
    loop_mode: "Once",
    durations: [0.05, 0.1],
    markers: [{ frame: 1, name: "Go" }],
    motion: [0, 0],
    rig_animation: "",
    seconds: 0,
  };
  actor.components.push({
    component: "Animation",
    animation: { clips: [clip], states: [], initial: "", crossfade: 0, rig: "", skin: "", slot_tints: [] },
  });
  project.scenes[0].actors = project.actors;
  return { project, actor, sheet, visual, clip };
}
test("tray validates referenced pixels, sheet cells, marker bounds and room indices", () => {
  const { project } = sample();
  validateProject(project, { publish: true });
  for (const mutate of [
    ({ project }) => delete project.plugin_resources,
    ({ project }) => (library(project)[path].pixels = ["00"]),
    ({ project }) => (library(project)[path].path = "secret"),
    ({ project }) => project.plugin_resources.push(project.plugin_resources[0]),
    ({ sheet }) => (sheet.first = 1),
    ({ sheet }) => (sheet.columns = 3),
    ({ sheet }) => (sheet.image = "external"),
    ({ clip }) => (clip.markers[0].frame = 2),
    ({ clip }) => (clip.durations = [-0.5]),
    ({ clip }) => (clip.frames = ["../bad"]),
    ({ visual }) => (visual.path = "x"),
  ]) {
    const draft = sample();
    mutate(draft);
    assert.throws(() => validateProject(draft.project));
  }
  const row = Array(10).fill(0);
  for (const invalid of [-1, 128, 0.5, "1"])
    assert.equal(validTransformTail([...row, invalid], false), false);
  assert.ok(validTransformTail([...row, 1], false));
});
test("resizing a drawing keeps sprite sheets and individual sizes linked across scenes", () => {
  const { project, visual, sheet } = sample();
  const other = structuredClone(project.scenes[0]);
  other.id += "2";
  other.actors.forEach((actor) => (actor.id += "2"));
  other.name = "Night";
  other.path = "assets/scenes/Night.blockscene";
  project.scenes.push(other);
  const components = other.actors[0].components;
  const second = components.find((c) => c.component === "Look").visual;
  second.size = [20, 30];
  const replacement = "image-" + "c".repeat(32);
  const data = {
    drawing: { version: 1, width: 4, height: 1, shapes: [] },
    width: 4, height: 1, pixels: ["00".repeat(16)],
  };
  reimport(project, { ...library(project)[path], id: path }, { id: replacement, data });
  assert.equal(library(project)[path], undefined);
  assert.equal(visual.path, replacement);
  assert.equal(sheet.image, replacement);
  assert.equal(second.path, replacement);
  const animation = components.find((c) => c.component === "Animation").animation;
  assert.equal(animation.clips[0].sheet.image, replacement);
  assert.deepEqual(visual.size, [100, 50]);
  assert.deepEqual(second.size, [40, 30]);
  validateProject(project, { publish: true });
});

test("preview artwork samples the first visible sheet cell", () => {
  const { project, visual, actor, sheet } = sample();
  const cover = spriteCover(project);
  const shapes = [];
  const place = actor.components.find((c) => c.component === "Place").placement;
  cover(shapes, visual, place, sheet, 0);
  cover(shapes, visual, place, { ...sheet, first: 1, count: 1 }, 0);
  assert.deepEqual(
    shapes.map((row) => row[6]),
    ["#ff0000", "#00ff00"],
  );
});
const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
test(
  "native clip cursor emits marker and completion hats once, without streaming the sheet",
  { skip: !existsSync(bundle) },
  async (t) => {
    globalThis.document = { getElementById: () => null };
    t.after(() => delete globalThis.document);
    const wasm = await import("../public/blockloom_web.js");
    await wasm.default({ module_or_path: gunzipSync(readFileSync(bundle)) });
    const { project, actor } = sample();
    actor.strands = [];
    function event(kind, value) {
      actor.strands.push({
        id: crypto.randomUUID(),
        x: 0,
        y: 0,
        instructions: [
          { id: crypto.randomUUID(), kind },
          { id: crypto.randomUUID(), kind: { type: "Say", text: { kind: "Text", value } } },
        ],
      });
    }
    event({ type: "WhenAnimationMarker", marker: "Go" }, "marker");
    event({ type: "WhenAnimationEnds", clip: "Flash" }, "ended");
    validateProject(project, { publish: true });
    const vm = new wasm.Preview(JSON.stringify(project));
    t.after(() => vm.free());
    const frames = Array.from({ length: 20 }, () => JSON.parse(vm.step(1 / 60, "[]"))[0]);
    assert.equal(frames[0].sprite, 0);
    assert.equal(frames.at(-1).sprite, 1);
    assert.deepEqual([...new Set(frames.map((f) => f.say))], ["", "marker", "ended"]);
    assert.ok(!frames[0].components.some((c) => c.component === "Animation"));
  },
);

test("Project folders use stable ids and cannot reference missing folders, files or descendants", async () => {
  const { project } = sample();
  const entries = library(project);
  const parent = "folder-" + "1".repeat(32),
    child = "folder-" + "2".repeat(32);
  entries[parent] = { name: "Sprites" };
  entries[child] = { name: "Icons", folder: parent };
  entries[path].folder = child;
  validateProject(project, { publish: true });
  for (const folder of [child, parent, path, "folder-" + "3".repeat(32), "./avatars", "", null]) {
    entries[parent].folder = folder;
    assert.throws(() => validateProject(project));
  }
  delete entries[parent].folder;
  entries[child].name = ".hidden";
  assert.throws(() => validateProject(project));
  entries[child].name = "Sprites";
  validateProject(project);
  delete entries[child].folder;
  assert.throws(() => validateProject(project));
});
