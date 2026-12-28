import assert from "node:assert/strict";
import test from "node:test";
import { reconcileActorSounds, renameSound } from "../public/audio.js";
import { inventory } from "../public/assets.js";
import { library } from "../public/model-data.js";
import { validateProject } from "../src/validate.js";
import { bellProject, clockProject, num, play, start, strand, text } from "./audio-fixture.js";

const check = (p) => validateProject(p, { publish: true });

test("Hearing and occlusion validation accepts bounded 3D rules and refuses unsupported settings", () => {
  const p = bellProject();
  check(p);
  renameSound(p, "Tool0", "Bell");
  Object.values(library(p))[0].name = "Bell";
  assert.equal(p.world.soundscape.hearing[0].sound, "Bell");
  const clip = [...inventory(p).values()].find((entry) => entry.audio);
  assert.equal(clip.uses, 2);
  assert.ok(clip.refs.some((reference) => reference.label.endsWith(" / Hearing")));
  check(p);
  const cases = [
    (s) => (s.strict_emitters = "false"),
    (s) => (s.occlusion.obstruction = -1),
    (s) => (s.occlusion.max_walls = 17),
    (s) => (s.hearing[0].caption = "声".repeat(43)),
    (s) => (s.hearing[0].player = ""),
    (s) => (s.hearing[0].listeners = Array(513).fill("Guard")),
    (s) => s.hearing.push(s.hearing[0]),
    (s) => (s.hearing[0].priority = 256),
    (s) => (s.hearing[0].radius = 46),
    (s) => (s.hearing[0].path = "Through"),
    (s) => (s.hearing[0].message = ""),
    (s) => (s.hearing[0].extra = "ignored"),
    (s) => (s.finish_room_echo = true),
    (s) => (s.score = { base: "x", layer: "y" }),
  ];
  for (const change of cases) {
    const p = bellProject();
    change(p.world.soundscape);
    assert.throws(() => check(p));
  }
  const score = clockProject();
  score.actors[0].strands = [strand(start, { type: "SetScoreIntensity", intensity: num(0.5) })];
  assert.throws(() => check(score));

  const flat = clockProject();
  flat.world.soundscape.strict_emitters = true;
  check(flat);
  flat.world.soundscape.occlusion.enabled = true;
  assert.throws(() => check(flat));
});

test("Renaming an actor updates only its hearing cues and literal sound targets in this scene", () => {
  const p = bellProject();
  const [source, , guard] = p.actors;
  const cue = p.world.soundscape.hearing[0];
  const other = structuredClone(p.scenes[0]);
  p.scenes.push(other);
  const dynamic = { kind: "Op", op: "Variable", args: [text("Guard")] };
  const targets = [
    play("Tool0", " GUARD "),
    { type: "StopEmitterSound", sound: text("Tool0"), target: text("Guard") },
    { type: "RetuneEmitterSound", sound: text("Tool0"), target: text("gUard") },
    { ...play("Tool0"), target: dynamic },
    { type: "DeleteActor", target: text("Guard") },
  ];
  source.strands = [strand(start, { type: "Forever", body: strand(...targets).instructions })];
  reconcileActorSounds(p, guard, "Scout");
  guard.name = "Scout";
  assert.equal(cue.player, "Scout");
  assert.deepEqual(cue.listeners, ["Scout"]);
  assert.deepEqual(targets.map((v) => v.target.value), ["Scout", "Scout", "Scout", undefined, "Guard"]);
  assert.equal(dynamic.args[0].value, "Guard");
  assert.equal(other.world.soundscape.hearing[0].player, "Guard");
});

test("Sound targets respect exact IDs, self references and ambiguous actor names", () => {
  const p = bellProject();
  const [source, wall, guard] = p.actors;
  source.id = "Guard";
  wall.id = "z";
  wall.name = "GUARD";
  guard.id = "a";
  const cue = p.world.soundscape.hearing[0];
  cue.listeners = ["guard", source.id, guard.id];
  const targets = ["guard", "Guard", "me", "myself", ""].map((s) => play("Tool0", s));
  source.strands = [strand(start, ...targets)];
  reconcileActorSounds(p, guard, wall.id);
  assert.equal(cue.player, source.id);
  assert.deepEqual(cue.listeners, [guard.id, source.id, guard.id]);
  assert.deepEqual(targets.map((v) => v.target.value), ["guard", "Guard", "me", "myself", ""]);
  guard.name = "Me";
  reconcileActorSounds(p, guard, "Scout");
  assert.equal(targets[2].target.value, "me");
});

test("Deleting an actor removes its listeners and keeps missing players and emitters gated", () => {
  const p = bellProject();
  const [source, wall, guard] = p.actors;
  const cue = p.world.soundscape.hearing[0];
  cue.listeners = [guard.id, "Guard", wall.id];
  const emit = play("Tool0", "Guard", false);
  source.strands = [strand(start, emit)];
  reconcileActorSounds(p, guard);
  p.actors.pop();
  wall.name = "Guard";
  assert.deepEqual(cue.listeners, [wall.id]);
  assert.ok(cue.player && cue.player.toLowerCase() !== "guard");
  assert.equal(emit.target.value, cue.player);
  check(p);
  const missing = cue.player;
  wall.name = "Ground";
  p.actors.push(guard);
  const second = { ...cue, sound: "Whistle", player: guard.id };
  p.world.soundscape.hearing.push(second);
  reconcileActorSounds(p, guard);
  assert.equal(cue.player, missing);
  assert.notEqual(second.player, missing);
  assert.ok(second.player && second.player.toLowerCase() !== "guard");
});

test("A cue keeps a bounded actor ID when its new name would break listener editing", () => {
  for (const name of ["声".repeat(43), "North, South"]) {
    const p = bellProject();
    const guard = p.actors.at(-1);
    guard.id = "g".repeat(100);
    reconcileActorSounds(p, guard, name);
    guard.name = name;
    const cue = p.world.soundscape.hearing[0];
    assert.equal(cue.player, guard.id);
    assert.deepEqual(cue.listeners, [guard.id]);
    check(p);
  }
});
