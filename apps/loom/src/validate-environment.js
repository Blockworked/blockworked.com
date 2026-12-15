import { environmentFields, readSetting, writeSetting, validSetting } from "../public/environment.js";

export function validateEnvironment(world, expected) {
  expected.lighting.ray_tracing = structuredClone(expected.lighting.ray_tracing);
  expected.sky = structuredClone(expected.sky);
  expected.wind = structuredClone(expected.wind);
  expected.post = structuredClone(expected.post);
  expected.fog = structuredClone(expected.fog);
  for (const field of environmentFields) {
    const value = readSetting(world, field[0]);
    if (!validSetting(value, field)) throw new Error("Invalid environment setting: check " + field[1] + ".");
    writeSetting(expected, field[0], value);
  }
}
