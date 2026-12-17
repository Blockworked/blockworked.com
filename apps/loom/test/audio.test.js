import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { addSoundBlocks, audioDuration, gameAudio, renameSound, soundSlots } from "../public/audio.js";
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

test("The player rejects malformed voice commands and ignores absent sounds", () => {
  const { project } = sample();
  const mixer = gameAudio(project);
  const unknown = [1, "https://example.invalid/sound.wav", 1, 1, false, 0, 0];
  mixer.sync(JSON.stringify([unknown]));
  for (const data of [
    {},
    [[]],
    Array(33).fill(unknown),
    [[1, "Ping", 1000, 1, false, 0, 0]],
    [[1, "Ping", 0, 0, false, 0, 0]],
    [[1, "Ping", 1, 1, false, 0]],
    [[1, "Ping", 1, 1, false, 0, 2]],
  ])
    assert.throws(() => mixer.sync(JSON.stringify(data)));
  mixer.destroy();
});

const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
test(
  "Sound blocks, spatial falloff, mixers, live reporters and voice limits use the same Wasm clock",
  { skip: !existsSync(bundle) },
  async (t) => {
    const wasm = await import("../public/blockloom_web.js");
    globalThis.document = { getElementById: () => null };
    try {
      await wasm.default({ module_or_path: gunzipSync(readFileSync(bundle)) });
    } finally {
      delete globalThis.document;
    }
    function preview(project) {
      validateProject(project, { publish: true });
      const vm = new wasm.Preview(JSON.stringify(project));
      t.after(() => vm.free());
      return function step(ticks = 1) {
        let actors;
        for (let i = 0; i < ticks; i++) actors = JSON.parse(vm.step(1 / 60, "[]"));
        return { voices: JSON.parse(vm.audio() ?? "[]"), said: actors[0].say };
      };
    }
    const { project, blocks, play } = sample();
    blocks.push(
      { id: "gain", kind: { type: "SetSoundVolume", sound: text("Ping"), volume: num(50) } },
      { id: "pitch", kind: { type: "SetSoundPitch", sound: text("Ping"), pitch: num(2) } },
      { id: "bus", kind: { type: "SetBusVolume", bus: "Sfx", volume: num(50) } },
      {
        id: "read",
        kind: {
          type: "Forever",
          body: [
            {
              id: "say",
              kind: {
                type: "Say",
                text: { kind: "Op", op: "SoundPlaying", args: [text("Ping")], saved: num(0) },
              },
            },
          ],
        },
      },
    );
    const step = preview(project);
    assert.deepEqual(step().voices, [[1, "Ping", 0.25, 2, false, 0, 0]]);
    assert.equal(step().said, "true");
    const ended = step(6);
    assert.equal(ended.said, "false");
    assert.deepEqual(ended.voices, []);
    play.type = "PlaySoundAt";
    play.target = text("");
    play.loop = true;
    blocks.length = 2;
    for (let i = 0; i < 12; i++) blocks.push({ id: "again" + i, kind: play });
    const playing = preview(project)(12).voices;
    assert.equal(playing.length, 8);
    assert.equal(playing[0][0], 6);
    assert.ok(playing[0][2] > 0 && playing[0][2] < 1);
    blocks.push({ id: "stop", kind: { type: "StopSound", sound: text("") } });
    assert.deepEqual(preview(project)().voices, []);
  },
);
