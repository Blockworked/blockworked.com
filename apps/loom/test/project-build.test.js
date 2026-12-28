import assert from "node:assert/strict";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { decode } from "fast-png";
import { library } from "../public/model-data.js";
import { projectBuild } from "../public/project-build.js";
import starter from "../src/starter.json" with { type: "json" };

async function unpack(source) {
  const before = structuredClone(source);
  const { data, build } = await projectBuild(source, { file: "registered" });
  assert.deepEqual(source, before);
  const raw = gunzipSync(Buffer.from(await data.arrayBuffer()));
  const files = new Map();
  let offset = 0;
  function field() {
    const size = raw.readUInt32LE(offset);
    const start = offset + 4;
    offset = start + size;
    return raw.subarray(start, offset);
  }
  while (offset < raw.length) {
    const path = field().toString();
    assert.ok(!files.has(path));
    files.set(path, field());
  }
  assert.equal(offset, raw.length);
  return { files, build, project: JSON.parse(files.get("game/game.pack")).project };
}

test("draft packing updates only the edited scene and preserves the boot scene and camera", async () => {
  const source = structuredClone(starter);
  const other = structuredClone(source.scenes[0]);
  other.id = crypto.randomUUID().replaceAll("-", "");
  source.scenes.push(other);
  source.active_scene = other.id;
  source.actors[0].name = "Latest draft";
  source.world.camera2d.zoom_height = 783;
  const { build, project } = await unpack(source);
  assert.equal(build.boot, source.default_scene);
  assert.deepEqual(project.scenes[0], source.scenes[0]);
  assert.equal(project.scenes[1].actors[0].name, "Latest draft");
  assert.equal(project.scenes[1].world.camera2d.zoom_height, 783);
});

test("draft images and repeated sound references resolve to one PNG and WAV", async () => {
  const source = structuredClone(starter);
  const items = library(source, true);
  const image = "image-" + "a".repeat(32);
  const audio = "audio-" + "b".repeat(32);
  items[image] = { name: "Dot", width: 1, height: 1, pixels: ["ff0033ff"] };
  items[audio] = { name: "Ping", audio: ["0000ffff"] };
  const actor = source.actors[0];
  actor.components.find((part) => part.component === "Look").visual = { shape: "Image", path: image };
  actor.strands = [
    {
      instructions: ["PlaySound", "StopSound"].map((type) => ({
        kind: { type, sound: { kind: "Text", value: "Ping" } },
      })),
    },
  ];
  const { project, files } = await unpack(source);
  assert.equal(files.size, 3);
  const visual = project.actors[0].components.find((part) => part.component === "Look").visual;
  assert.deepEqual([...decode(files.get("game/" + visual.path)).data], [255, 0, 51, 255]);
  for (const { kind } of project.actors[0].strands[0].instructions) {
    const wave = files.get("game/" + kind.sound.value);
    assert.equal(wave.toString("ascii", 0, 4), "RIFF");
    assert.deepEqual([...wave.subarray(44)], [0, 0, 255, 255]);
  }
});

test("draft packing rejects unsupported code without modifying the editable project", async () => {
  const source = structuredClone(starter);
  source.actors[0].components.push({ component: "Script" });
  const before = structuredClone(source);
  await assert.rejects(projectBuild(source), /desktop Web build/);
  assert.deepEqual(source, before);
});
