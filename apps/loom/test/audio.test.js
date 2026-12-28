import assert from "node:assert/strict";

import test from "node:test";

import { addSoundBlocks, audioDuration, renameSound, soundSlots } from "../public/audio.js";
import { library, pack } from "../public/model-data.js";
import { validateProject } from "../src/validate.js";
import starter from "../src/starter.json" with { type: "json" };

const id = "audio-" + "a".repeat(32);
const num = (value) => ({ kind: "Number", value });
const text = (value) => ({ kind: "Text", value });
function sample() {
  const project = structuredClone(starter);
  project.scenes[0].actors = project.actors;
  const actor = project.actors[0];
  const clip = (library(project, true)[id] = { name: "Ping", audio: pack(new Int16Array(2205).fill(120)) });
  addSoundBlocks({ project, selected_actor: actor.id }, clip);
  const blocks = actor.strands.at(-1).instructions;
  return { project, actor, blocks, clip, play: blocks[1].kind };
}

test("Audio assets are bounded PCM, and literal sound slots track renames", () => {
  const { project, actor, blocks, clip } = sample();
  assert.equal(audioDuration(clip), "0.10 s");
  const validate = () => validateProject(project, { publish: true });
  const op = { kind: "Op", op: "SoundPlaying", args: [text("Ping")], saved: num(0) };
  blocks.push({ id: "say", kind: { type: "Say", text: op } });
  renameSound(project, "Ping", "Clink");
  assert.deepEqual(
    soundSlots(actor).map((v) => v.value),
    ["Clink", "Clink"],
  );
  clip.name = "Clink";
  validate();
  const duplicate = "audio-" + "b".repeat(32);
  library(project)[duplicate] = structuredClone(clip);
  assert.throws(validate, /unique sound/);
  delete library(project)[duplicate];
  for (const audio of [
    [],
    ["ff"],
    ["0101", "0101"],
    ["GGGG"],
    ["ffff".repeat(1025)],
    pack(new Int16Array(220501)),
  ]) {
    clip.audio = audio;
    assert.throws(validate, /Invalid sound/);
  }
});
