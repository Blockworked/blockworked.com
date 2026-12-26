import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { reconcileActorSounds, renameSound } from "../public/audio.js";
import { inventory } from "../public/assets.js";
import { library } from "../public/model-data.js";
import { validateProject } from "../src/validate.js";
import { bellProject, clockProject, num, play, start, strand, text, workshop } from "./audio-fixture.js";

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

const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
test("The browser VM updates active voices on its own clock", { skip: !existsSync(bundle) }, async (t) => {
  const wasm = await import("../public/blockloom_web.js");
  globalThis.document = { getElementById: () => null };
  t.after(() => delete globalThis.document);
  await wasm.default({ module_or_path: gunzipSync(readFileSync(bundle)) });

  function preview(t, p) {
    check(p);
    const vm = new wasm.Preview(JSON.stringify(p));
    t.after(() => vm.free());
    function step(ticks = 1, ...keys) {
      let frame;
      for (let i = 0; i < ticks; i++) frame = vm.step(1 / p.world.fixed_rate, JSON.stringify(keys));
      return JSON.parse(frame);
    }
    return { vm, step, rows: () => JSON.parse(vm.audio() ?? "[]") };
  }

  await t.test("Rays refresh every source, including the last 16, without changing serials", (t) => {
    for (const count of [1, 16, 17, 32]) {
      for (const rate of [30, 60, 120]) {
        const { step, rows } = preview(t, workshop(count, rate));
        step(12);
        const clear = rows();
        assert.equal(clear.length, count);
        assert.ok(clear.every((row) => Math.abs(row[2] - 41 / 45) < 1e-6));
        for (const [key, factor] of [["Space", 0.25], ["Enter", 1]]) {
          step(1, key);
          step(7);
          const changed = rows();
          assert.equal(changed.length, count);
          changed.forEach(([id, name, gain], i) => {
            assert.equal(id, clear[i][0]);
            assert.equal(name, clear[i][1]);
            assert.ok(Math.abs(gain / clear[i][2] - factor) < 1e-6);
          });
        }
      }
    }
  });

  await t.test("Gameplay gets all 512 queries before sound retries a denied wall path", (t) => {
    const p = workshop(32);
    p.actors[0].components[0].placement.position = [0, -2, 0];
    const ray = {
      type: "CastRay", hits: "Nearest", triggers: "Ignore",
      from_x: num(0), from_y: num(2), from_z: num(0),
      to_x: num(0), to_y: num(-2), to_z: num(0),
    };
    const answer = { kind: "Op", op: "QueryText", args: [num(1), text("actor")], saved: num(0) };
    const body = strand(...Array(512).fill(ray), { type: "Say", text: answer }).instructions;
    p.actors[0].strands.push(strand({ type: "WhenKeyPressed", key: "enter" },
      { type: "Repeat", count: num(10), body }));
    const { step, rows } = preview(t, p);
    step(12);
    const blocked = rows();
    assert.ok(blocked.every((v) => v[2] < 0.3));
    const frame = step(10, "Enter");
    assert.equal(frame[0].say, "Ground");
    assert.equal(frame[0].components[0].placement.position[1], 6);
    assert.deepEqual(rows(), blocked);
    step(2);
    assert.ok(rows().every((v) => v[2] > 0.9));
  });

  await t.test("Moving objects and triggers never become audio walls", (t) => {
    for (const change of [{ body: "Kinematic" }, { body: "Dynamic" }, { trigger: true }]) {
      const p = workshop();
      Object.assign(p.actors[1].components.find((c) => c.component === "Body").physics, change);
      const { step, rows } = preview(t, p);
      step(12);
      step(1, "Space");
      step(7);
      assert.ok(rows()[0][2] > 0.9);
    }
  });

  await t.test("The timed frame integrates pitch and omits an expired one-shot", (t) => {
    const { vm, step } = preview(t, clockProject());
    step(16);
    const [version, begin] = JSON.parse(vm.audioV2());
    assert.equal(version, 2);
    assert.ok(Math.abs(begin[0][6] - 0.25) < 1e-9);
    step(29);
    step(1, "Space");
    assert.equal(JSON.parse(vm.audioV2())[1].length, 2);
    step(30);
    const [, end] = JSON.parse(vm.audioV2());
    assert.equal(end.length, 1);
    assert.equal(end[0][0], begin[0][0]);
    assert.ok(Math.abs(end[0][6] - 1.75) < 1e-9);
  });

  await t.test("Actor controls change one instance and leave global copies alone", (t) => {
    const p = workshop();
    p.actors[0].strands = [strand(start, play("Tool0"), play("Tool0", "Ground"), play("Tool0", null),
      { type: "RetuneEmitterSound", sound: text(""), target: text(""), volume: num(25), pitch: num(2) },
      { type: "StopEmitterSound", sound: text("Tool0"), target: text("Ground") })];
    const { step, rows } = preview(t, p);
    step();
    const active = rows();
    assert.deepEqual(active.map(([id, , , pitch]) => [id, pitch]), [[1, 2], [3, 1]]);
    assert.ok(Math.abs(active[0][2] - 0.25 * 41 / 45) < 1e-6);
  });

  await t.test("Deleting a source retires strict loops and preserves the legacy global fallback", (t) => {
    for (const strict of [false, true]) {
      const p = workshop();
      p.world.soundscape.strict_emitters = strict;
      p.actors[0].strands = [
        strand(start, play("Tool0", "Ground"), play("Tool0", null)),
        strand({ type: "WhenKeyPressed", key: "space" }, { type: "DeleteActor", target: text("Ground") }),
      ];
      const { step, rows } = preview(t, p);
      step();
      assert.deepEqual(rows().map(([id]) => id), [1, 2]);
      step(1, "Space");
      step();
      assert.deepEqual(rows().map(([id]) => id), strict ? [2] : [1, 2]);
      assert.ok(rows().every(([, , gain, , , pan]) => gain === 1 && pan === 0));
    }
  });

  await t.test("Strict missing emitters cannot replace a ready voice at the clip cap", (t) => {
    const p = workshop();
    p.world.soundscape.strict_emitters = true;
    p.actors[0].strands = [strand(start,
      ...Array.from({ length: 8 }, () => play("Tool0", null)),
      play("Tool0", "Ground"), { type: "DeleteActor", target: text("Ground") })];
    const { step, rows } = preview(t, p);
    step();
    assert.deepEqual(rows().map(([id]) => id), [1, 2, 3, 4, 5, 6, 7, 8]);
  });

  await t.test("One decision gates the guard, the voice and the caption, even with volume off", (t) => {
    for (const blocked of [true, false]) {
      const p = bellProject(blocked);
      p.settings.sound.master_volume = 0;
      const { vm, step, rows } = preview(t, p);
      step();
      assert.equal(rows().length, blocked ? 0 : 1);
      const lines = JSON.parse(vm.captions() ?? "[]");
      assert.deepEqual(lines.map((r) => r.text), blocked ? [] : ["Bell [Right]"]);
      assert.equal(vm.captions(), undefined);
      const actors = step();
      assert.equal(actors.find((a) => a.id === "guard").say, blocked ? "" : "Investigate");
      if (!blocked) {
        step(181);
        assert.equal(vm.captions(), "[]");
      }
    }
  });

  await t.test("Reusing a renamed or deleted player's name cannot steal a cue", (t) => {
    for (const remove of [false, true]) {
      const p = bellProject();
      const guard = p.actors.at(-1);
      const replacement = structuredClone(guard);
      replacement.id = "new-guard";
      reconcileActorSounds(p, guard, remove ? null : "Scout");
      if (remove) p.actors.pop();
      else guard.name = "Scout";
      p.actors.push(replacement);
      const { vm, step, rows } = preview(t, p);
      step();
      assert.equal(rows().length, remove ? 0 : 1);
      assert.equal(JSON.parse(vm.captions() ?? "[]").length, remove ? 0 : 1);
      const actors = step();
      assert.equal(actors.find((a) => a.id === replacement.id).say, "");
      if (!remove) assert.equal(actors.find((a) => a.id === guard.id).say, "Investigate");
    }
  });

  await t.test("A bend around a short wall depends on the rule and the listener's facing", (t) => {
    for (const [path, length, heard] of [["Direct", 2, false], ["Opening", 2, true], ["Opening", 40, false]]) {
      for (const yaw of [0, 180]) {
        const p = bellProject();
        const [source, wall, guard] = p.actors;
        source.components[0].placement.position = [3, 2, 0];
        guard.components[0].placement.position = [-3, 2, 0];
        guard.components[0].placement.rotation = [0, yaw, 0];
        p.world.camera.position = [-3, 2, 0];
        wall.components[0].placement.position = [0, 2, 0];
        wall.components[1].visual = { shape: "Cuboid", size: [0.2, 9, length], color: "#FFFFFF" };
        p.world.soundscape.occlusion.obstruction = 0.35;
        p.world.soundscape.hearing[0].path = path;
        p.settings.sound.master_volume = 0;
        const { vm, step, rows } = preview(t, p);
        step();
        const lines = JSON.parse(vm.captions() ?? "[]");
        const label = yaw ? "Bell [Left]" : "Bell [Right]";
        assert.deepEqual(lines.map((line) => line.text), heard ? [label] : []);
        assert.equal(rows().length, heard ? 1 : 0);
        assert.equal(step().find((actor) => actor.id === "guard").say, heard ? "Investigate" : "");
        assert.equal(vm.captions(), undefined);
      }
    }
  });

  await t.test("Repeated bells have distinct caption IDs unless grouped, then expire together", (t) => {
    for (const [count, coalesce] of [[2, false], [8, true], [32, true]]) {
      const p = bellProject();
      p.world.soundscape.hearing[0].coalesce = coalesce;
      p.actors[0].strands = [strand(start, ...Array.from({ length: count }, () => play("Tool0", "", false)))];
      const { vm, step } = preview(t, p);
      step();
      const lines = JSON.parse(vm.captions());
      assert.equal(lines.length, coalesce ? 1 : count);
      assert.equal(new Set(lines.map((line) => line.id)).size, lines.length);
      if (coalesce) assert.equal(lines[0].text, `Bell [Right] (${count})`);
      assert.equal(vm.captions(), undefined);
      step(181);
      assert.equal(vm.captions(), "[]");
      assert.equal(vm.captions(), undefined);
    }
  });
});
