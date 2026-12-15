import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { library } from "../public/model-data.js";
import starter from "../src/starter.json" with { type: "json" };
import { validateProject } from "../src/validate.js";

const num = (value) => ({ kind: "Number", value });
const text = (value) => ({ kind: "Text", value });
const block = (type, fields) => ({ id: crypto.randomUUID(), kind: { type, ...fields } });
const key = (key) => block("WhenKeyPressed", { key });
const edge = (to, when, blend = -1) => ({ to, when, blend });
const place = (actor) => actor.components.find((c) => c.component === "Place").placement;

function fixture() {
  const project = structuredClone(starter);
  const actor = project.actors[0];
  project.scenes[0].actors = project.actors;
  actor.components = actor.components.filter((c) => c.component !== "Body");
  const path = "image-" + "a".repeat(32);
  library(project, true)[path] = { name: "Runner", width: 6, height: 1, pixels: ["ffffffff".repeat(6)] };
  actor.components.find((c) => c.component === "Look").visual = { shape: "Image", size: [32, 32], path };
  const clips = ["Land", "Idle", "Run"].map((name, i) => ({
    name,
    sheet: { image: path, columns: 6, rows: 1, first: 2 * i, count: 2 },
    fps: 10,
    loop_mode: i === 1 ? "Loop" : "Once",
    markers: i === 2 ? [{ frame: 1, name: "Step" }] : [],
    motion: [12, 0],
    frames: [],
    durations: [],
    rig_animation: "",
    seconds: 0,
  }));
  const states = ["Landing", "Rest", "Moving"].map((name, i) => ({
    name,
    clip: clips[i].name,
    speed: 1,
    next: "",
    transitions: [],
    root_motion: false,
  }));
  const animation = { clips, states, initial: "Rest", crossfade: 0.05, rig: "", skin: "", slot_tints: [] };
  actor.components.push({ component: "Animation", animation });
  const script = (...instructions) =>
    actor.strands.push({ id: crypto.randomUUID(), x: 0, y: 0, instructions });
  return { project, actor, animation, states, script };
}

test("public sheets require valid clip grids, transition targets and bounded playback settings", () => {
  validateProject(fixture().project, { publish: true });
  for (const change of [
    (a) => (a.clips[2].sheet.columns = 5),
    (a) => (a.clips[1].motion[0] = 1e6),
    (a) => (a.states[0].clip = "Missing"),
    (a) => (a.states[0].next = "Missing"),
    (a) => (a.initial = "Missing"),
    (a) => (a.states[0].speed = 9),
    (a) => a.states[1].transitions.push(edge("Missing", { kind: "Ended" })),
    (a) => a.states[1].transitions.push(edge("Rest", { kind: "Unknown" })),
    (a) => a.states[1].transitions.push(edge("Rest", { kind: "Ended" }, 11)),
  ]) {
    const { project, animation } = fixture();
    change(animation);
    assert.throws(() => validateProject(project, { publish: true }));
  }
});

const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
const wasm = { skip: !existsSync(bundle) && "Build the browser editor to run the animation VM" };
async function preview(t, project) {
  validateProject(project, { publish: true });
  const { default: init, Preview } = await import("../public/blockloom_web.js");
  globalThis.document = { getElementById: () => null };
  try {
    await init({ module_or_path: gunzipSync(readFileSync(bundle)) });
  } finally {
    delete globalThis.document;
  }
  const vm = new Preview(JSON.stringify(project));
  t.after(() => vm.free());
  return (ticks = 1, ...keys) => {
    let frame;
    for (let i = 0; i < ticks; ++i) frame = vm.step(1 / 60, JSON.stringify(keys));
    return JSON.parse(frame)[0];
  };
}

test(
  "the first matching transition wins, triggers expire, and marker and end hats survive a state change",
  wasm,
  async (t) => {
    const {
      project,
      states: [landing, rest, moving],
      script,
    } = fixture();
    const go = { kind: "Trigger", name: "Go" };
    rest.transitions.push(edge("Moving", go), edge("Landing", go));
    moving.transitions.push(edge("Rest", go), edge("Landing", { kind: "Marker", name: "step" }, 0));
    landing.transitions.push(edge("Rest", { kind: "Ended" }, 0));
    script(key("g"), block("FireAnimationTrigger", { name: text("go") }));
    script(block("WhenAnimationMarker", { marker: "Step" }), block("Say", { text: text("step") }));
    script(block("WhenAnimationEnds", { clip: "Land" }), block("Say", { text: text("done") }));
    const tick = await preview(t, project);
    assert.equal(tick().spriteClip, 1);
    const run = tick(1, "KeyG");
    assert.equal(run.spriteClip, 2);
    assert.deepEqual(run.spriteFade, [1, 0, 1]);
    const fading = tick();
    assert.equal(fading.spriteClip, 2);
    assert.ok(fading.spriteFade[2] > 0 && fading.spriteFade[2] < 1);
    const land = tick(7);
    assert.equal(land.spriteClip, 0);
    assert.equal(land.sprite, 0);
    assert.equal(land.spriteFade, undefined);
    assert.equal(land.say, "step");
    const restAgain = tick(15);
    assert.equal(restAgain.spriteClip, 1);
    assert.equal(restAgain.say, "done");
  },
);

test(
  "actor variables drive states, speed and root motion follow the rotated actor, and next returns once",
  wasm,
  async (t) => {
    const {
      project,
      actor,
      states: [, rest, moving],
      script,
    } = fixture();
    actor.variables.push({ name: "pace", value: num(0) });
    Object.assign(place(actor), { position: [0, 0, 0], rotation: [0, 0, 90], scale: 2 });
    rest.transitions.push(edge("Moving", { kind: "Variable", name: "pace", compare: "Greater", value: "2" }));
    Object.assign(moving, { speed: 2, root_motion: true, next: "Rest" });
    script(key("r"), block("SetVariable", { name: "pace", value: num(3) }));
    script(key("s"), block("SetVariable", { name: "pace", value: num(0) }));
    const tick = await preview(t, project);
    assert.equal(tick().spriteClip, 1);
    assert.equal(tick(1, "KeyR").spriteClip, 2);
    tick(1, "KeyS");
    assert.equal(tick(3).sprite, 1);
    const settled = tick(12);
    assert.equal(settled.spriteClip, 1);
    const [x, y] = place(settled).position;
    assert.ok(Math.abs(x) < 0.001 && Math.abs(y - 24) < 0.001);
  },
);

test(
  "play by state or clip name, stop and resume expose the active clip and one-based frame",
  wasm,
  async (t) => {
    const { project, animation, script } = fixture();
    animation.initial = "";
    const play = (name) => block("PlayAnimation", { clip: text(name), speed: num(1) });
    const report = (op) => block("Say", { text: { kind: "Op", op, args: [], saved: num(0) } });
    script(key("p"), play("moving"));
    script(key("s"), block("StopAnimation"));
    script(key("r"), block("SetAnimationSpeed", { speed: num(1) }));
    script(key("c"), report("CurrentClip"));
    script(key("f"), report("CurrentFrame"));
    script(key("l"), play("land"));
    const tick = await preview(t, project);
    assert.equal(tick().sprite, undefined);
    assert.equal(tick(1, "KeyP").spriteClip, 2);
    assert.equal(tick(1, "KeyC").say, "Run");
    tick(1, "KeyS");
    assert.equal(tick(16, "KeyF").say, "1");
    assert.equal(tick(6, "KeyR").sprite, 1);
    assert.equal(tick(1, "KeyF").say, "2");
    assert.equal(tick(1, "KeyL").spriteClip, 0);
    assert.equal(tick(1, "KeyC").say, "Land");
  },
);
