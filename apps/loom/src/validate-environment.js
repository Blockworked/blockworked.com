import { environmentFields, readSetting, writeSetting, validSetting } from "../public/environment.js";
import { tracks, weatherFields, builtinNames, validWeatherName } from "../public/director-data.js";
import { extractEnvironment, sameSetting, differences } from "../public/director-links.js";
import { library } from "../public/model-data.js";
import { validWeatherClouds } from "../public/cloud-data.js";
import starter from "./starter.json" with { type: "json" };

function check(ok) {
  if (!ok) throw Error("Invalid environment. Check the Director keys, weather presets and linked asset.");
}
function shape(value, fields) {
  check(
    value &&
      Object.getPrototypeOf(value) === Object.prototype &&
      Object.keys(value).length === fields.length &&
      fields.every((key) => Object.hasOwn(value, key)),
  );
}
function range(n, min, max) {
  check(Number.isFinite(n) && n >= min && n <= max);
}
function validateDirector(d) {
  shape(d, Object.keys(starter.world.director));
  check(typeof d.enabled === "boolean" && typeof d.loop_enabled === "boolean");
  range(d.time_of_day, 0, 24);
  check(Math.fround(d.time_of_day) < 24);
  range(d.day_length, 0, 86400);
  check(d.day_length === 0 || d.day_length >= 0.001);
  for (const name of Object.keys(tracks)) {
    const track = d[name];
    shape(track, ["keys", "loop_enabled"]);
    check(Array.isArray(track.keys) && track.keys.length <= 64 && typeof track.loop_enabled === "boolean");
    let last = -1;
    for (const key of track.keys) {
      shape(key, ["time", "value", "in_tangent", "out_tangent"]);
      range(key.time, 0, 24);
      const hour = Math.fround(key.time);
      check(hour < 24 && hour - last >= 1e-6);
      last = hour;
      for (const value of [key.value, key.in_tangent, key.out_tangent]) range(value, -1e6, 1e6);
    }
  }
  check(Array.isArray(d.presets) && d.presets.length <= 32);
  const names = new Set(builtinNames.map((n) => n.toLowerCase()));
  for (const preset of d.presets) {
    shape(preset, ["name", "values"]);
    check(validWeatherName(preset.name) && !names.has(preset.name.toLowerCase()));
    names.add(preset.name.toLowerCase());
    shape(preset.values, Object.keys(weatherFields));
    for (const [name, [, min, max]] of Object.entries(weatherFields)) range(preset.values[name], min, max);
  }
}
export function validateEnvironment(world, expected) {
  expected.lighting.ray_tracing = structuredClone(expected.lighting.ray_tracing);
  expected.sky = structuredClone(expected.sky);
  expected.wind = structuredClone(expected.wind);
  expected.post = structuredClone(expected.post);
  expected.fog = structuredClone(expected.fog);
  if (Object.hasOwn(expected, "cloud_layers")) expected.cloud_layers = world.cloud_layers;
  if (Object.hasOwn(expected, "clouds") && world.mode === "ThreeD") {
    const clouds = { ...world.clouds };
    for (const key of Object.keys(expected.clouds)) {
      if (Object.hasOwn(starter.world.clouds, key)) continue;
      if (clouds[key] !== expected.clouds[key]) throw new Error("Unsupported cloud setting: restore its default.");
      delete clouds[key];
    }
    if (!validWeatherClouds(clouds, starter.world.clouds))
      throw new Error("Invalid environment setting: check the cloud weather.");
    expected.clouds = world.clouds;
  }
  validateDirector(world.director);
  expected.director = world.director;
  if (Object.hasOwn(world, "environment")) {
    const link = world.environment;
    shape(link, link?.overrides ? ["source", "overrides"] : ["source"]);
    shape(link.source, ["path"]);
    check(typeof link.source.path === "string" && /^environment-[a-f0-9]{32}$/.test(link.source.path));
    if (link.overrides)
      check(Array.isArray(link.overrides) && link.overrides.length > 0 && link.overrides.length <= 256);
    expected.environment = link;
  }
  for (const field of environmentFields) {
    const value = readSetting(world, field[0]);
    if (!validSetting(value, field)) throw new Error("Invalid environment setting: check " + field[1] + ".");
    writeSetting(expected, field[0], value);
  }
}

export function validateEnvironmentAsset(env) {
  const expected = extractEnvironment(starter.world);
  shape(env, Object.keys(expected));
  check(typeof env.background === "string" && /^#[\da-f]{6}$/i.test(env.background));
  expected.background = env.background;
  const light = env.lighting;
  for (const key of ["light_color", "ambient_color"]) {
    check(typeof light?.[key] === "string" && /^#[\da-f]{6}$/i.test(light[key]));
    expected.lighting[key] = light[key];
  }
  check(
    Array.isArray(light.light_direction) &&
      light.light_direction.length === 3 &&
      Math.hypot(...light.light_direction) > 0,
  );
  for (const n of light.light_direction) range(n, -1e6, 1e6);
  range(light.illuminance, 0, 100000);
  range(light.ambient_brightness, 0, 1000);
  for (const key of ["light_direction", "illuminance", "ambient_brightness"])
    expected.lighting[key] = light[key];
  validateEnvironment(env, expected);
  check(sameSetting(env, expected));
}
export function validateEnvironmentLinks(project) {
  const entries = library(project);
  for (const [id, item] of Object.entries(entries))
    if (id.startsWith("environment-")) validateEnvironmentAsset(item.environment);
  for (const { world } of project.scenes) {
    if (!world.environment) continue;
    const id = world.environment.source.path;
    check(Object.hasOwn(entries, id) && entries[id].environment);
    check(sameSetting(differences(world, entries[id].environment), world.environment.overrides ?? []));
  }
}
