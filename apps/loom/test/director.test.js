import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import starter from "../src/starter.json" with { type: "json" };
import { validateProject } from "../src/validate.js";
import { start3D } from "../public/scene.js";
import { library } from "../public/model-data.js";
import { writeKey, sample, saveWeather, stamp } from "../public/director-data.js";
import {
  saveEnvironment,
  linkEnvironment,
  markEnvironment,
  updateEnvironment,
  revertEnvironment,
} from "../public/director-links.js";
import { playbackScenes } from "../public/playback.js";
import { validEnvironmentRow, applyDirector } from "../public/scene-frame.js";

function project() {
  const p = start3D(structuredClone(starter));
  p.scenes[0].actors = p.actors;
  p.actors[0].strands = [];
  return p;
}
const key = (time, value) => ({ time, value, in_tangent: 0, out_tangent: 0 });
test("Director reorders keys with tangents, interpolates, rejects duplicates and validates inactive tracks", () => {
  const p = project();
  const t = p.world.director.temperature;
  const a = { ...key(2, 0), out_tangent: 2 };
  writeKey(t, -1, a);
  writeKey(t, -1, key(6, 4));
  assert.equal(sample(t, 4), 3);
  assert.equal(writeKey(t, 0, { ...a, time: 9 }), 1);
  assert.equal(t.keys[1].out_tangent, 2);
  assert.throws(() => writeKey(t, -1, key(6, 5)));
  assert.throws(() => writeKey(t, -1, key(24, 5)));
  validateProject(p, { publish: true });
  t.keys.reverse();
  assert.throws(() => validateProject(p));
  t.keys.reverse();
  t.keys.push({ ...key(9.0000003, 5) });
  assert.throws(() => validateProject(p));
});

test("Linked environments keep local overrides, restore one field and reject missing or tampered assets", () => {
  const p = project();
  const id = saveEnvironment(p, "Valley");
  const other = structuredClone(p.scenes[0]);
  other.id = "other";
  other.name = "Evening";
  other.path = "assets/scenes/Evening.blockscene";
  other.actors.forEach((a) => (a.id += "2"));
  p.scenes.push(other);
  other.world.wind.speed = 25;
  markEnvironment({ ...p, world: other.world });
  p.world.wind.speed = 12;
  p.world.director.time_of_day = 19;
  markEnvironment(p);
  validateProject(p, { publish: true });
  updateEnvironment(p);
  validateProject(p, { publish: true });
  assert.equal(other.world.wind.speed, 25);
  assert.equal(other.world.director.time_of_day, 19);
  assert.deepEqual(other.world.environment.overrides, ["wind.speed"]);
  revertEnvironment({ ...p, world: other.world }, "wind.speed");
  assert.equal(other.world.wind.speed, 12);
  validateProject(p, { publish: true });
  const item = library(p)[id];
  delete library(p)[id];
  assert.throws(() => validateProject(p));
  library(p)[id] = item;
  item.environment.sky.hdri.path = "bad.hdr";
  assert.throws(() => validateProject(p));
});

const path = new URL("../public/blockloom_web.bin", import.meta.url);
test(
  "Native Director presets, clock, custom weather hats, block overrides and bounded guest snapshots",
  { skip: !existsSync(path) },
  async (t) => {
    globalThis.document = { getElementById: () => null };
    t.after(() => delete globalThis.document);
    const wasm = await import("../public/blockloom_web.js");
    await wasm.default({ module_or_path: gunzipSync(readFileSync(path)) });
    const [moments, presets] = JSON.parse(wasm.director_presets());
    const p = project();
    const d = p.world.director;
    const vm = () => {
      validateProject(p, { publish: true });
      const result = new wasm.Preview(JSON.stringify(p));
      t.after(() => result.free());
      return result;
    };
    for (const [, template] of moments) stamp(d, template);
    assert.deepEqual(
      d.exposure.keys.map((k) => k.time),
      [0, 6, 12, 18],
    );
    d.day_length = 24;
    d.time_of_day = 6;
    const clock = vm();
    const scene = playbackScenes(p);
    for (let i = 0; i < 60; i++) scene.actors(0, clock.step(1 / 60, "[]"), clock.environment());
    const live = scene.scenes[0].world;
    assert.ok(Math.abs(live.post.exposure_ev - sample(d.exposure, 7)) < 1e-4);
    assert.equal(live.clouds.enabled, true);
    assert.notDeepEqual(live.lighting.light_direction, p.world.lighting.light_direction);
    assert.equal(p.world.post.exposure_ev, 9.7);
    assert.equal(p.world.clouds.enabled, false);
    for (const preset of presets) saveWeather(d, preset, preset.name + " copy");
    const storm = d.presets.find((p) => p.name === "Storm copy");
    storm.values.wind_speed = 32;
    storm.values.sunlight = 0.2;
    assert.throws(() => saveWeather(d, storm, "Storm"));
    assert.throws(() => saveWeather(d, storm, "🌴".repeat(17)));
    const number = (value) => ({ kind: "Number", value });
    const text = (value) => ({ kind: "Text", value });
    const stack = (id, ...kinds) => ({
      id,
      x: 0,
      y: 0,
      instructions: kinds.map((kind, i) => ({ id: id + i, kind })),
    });
    p.actors[0].strands = [
      stack(
        "start",
        { type: "WhenStarted" },
        { type: "BlendWeather", weather: text(storm.name), seconds: number(0.2) },
        { type: "SetFogDensity", density: number(0.1) },
        { type: "SetExposure", ev: number(6) },
      ),
      stack(
        "weather",
        { type: "WhenWeather", weather: storm.name },
        { type: "Say", text: text("Storm arrived") },
      ),
    ];
    const blend = vm();
    let frame;
    for (let i = 0; i < 35; i++) frame = blend.step(1 / 60, "[]");
    const env = blend.environment();
    const actors = scene.actors(0, frame, env);
    assert.equal(actors[0].say, "Storm arrived");
    const changed = scene.scenes[0].world;
    assert.equal(changed.post.exposure_ev, 6);
    assert.equal(changed.fog.height.distance, 10);
    assert.equal(changed.wind.speed, 32);
    assert.equal(changed.lighting.illuminance, 2000);
    const extra = changed.directorFrame;
    const row = [6, true, 10, extra];
    assert.ok(validEnvironmentRow(row));
    assert.ok(validEnvironmentRow([6, true, 10, true, 3, 5, extra]));
    const guest = structuredClone(p.world);
    assert.ok(applyDirector(guest, ...extra));
    assert.equal(guest.wind.speed, 32);
    assert.ok(!validEnvironmentRow([6, true, 10, [extra[0].with(9, 2), []]]));
    assert.ok(!validEnvironmentRow([6, true, 10, [extra[0], [[0, 1, 2, 3, "url"]]]]));
    storm.values.cloud_type = 8;
    assert.throws(() => validateProject(p));
  },
);

test("A linked 3D Director stays on its scene when a 2D scene is active", () => {
  const p = project();
  const id = saveEnvironment(p, "Evening");
  const intro = structuredClone(starter.scenes[0]);
  intro.id = "2d";
  intro.name = "Intro";
  intro.path = "assets/scenes/Intro.blockscene";
  intro.actors.forEach((a, i) => {
    a.id = "flat" + i;
    a.strands = [];
  });
  p.scenes.push(intro);
  p.active_scene = intro.id;
  p.world = intro.world;
  p.actors = intro.actors;
  validateProject(p, { publish: true });
  assert.throws(() => linkEnvironment(p, id));
  assert.equal(p.scenes[0].world.environment.source.path, id);
  assert.equal(p.world.environment, undefined);
});
