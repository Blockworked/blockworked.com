import assert from "node:assert/strict";

import test from "node:test";

import { library } from "../public/model-data.js";
import starter from "../src/starter.json" with { type: "json" };
import { validateProject } from "../src/validate.js";

const edge = (to, when, blend = -1) => ({ to, when, blend });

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
