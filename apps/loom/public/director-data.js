// Display ranges follow the GPUI curve editor. Tangents are per hour.
export const tracks = {
  sun_elevation: ["Sun elevation", -90, 90],
  sun_azimuth: ["Sun azimuth", 0, 360],
  moon_elevation: ["Moon elevation", -90, 90],
  moon_azimuth: ["Moon azimuth", 0, 360],
  exposure: ["Exposure EV", 0, 16],
  temperature: ["Temperature (°C)", -20, 40],
  fog_density: ["Fog density", 0, 0.1],
  cloud_coverage: ["Cloud coverage", 0, 1],
  cloud_type: ["Cloud type", 0, 1],
  precipitation: ["Precipitation", 0, 1],
  wetness: ["Wetness", 0, 1],
  wind_speed: ["Wind speed", 0, 40],
  wind_direction: ["Wind direction", 0, 360],
  aurora_kp: ["Aurora KP", 0, 9],
  lut_weight: ["Grading LUT weight", 0, 1],
};
export const weatherFields = {
  ...Object.fromEntries(Object.entries(tracks).filter(([name]) => !name.startsWith("moon_"))),
  temperature: ["Temperature (°C)", -60, 60],
  exposure: ["Exposure EV", 0, 20],
  fog_density: ["Fog density", 0, 10],
  wind_speed: ["Wind speed", 0, 10000],
  wind_direction: ["Wind direction", 0, 359.99997],
  sun_azimuth: ["Sun azimuth", 0, 359.99997],
  cloud_density: ["Cloud density", 0, 10],
  snow: ["Snow", 0, 1],
  storm: ["Storm", 0, 1],
  sunlight: ["Sunlight", 0, 4],
  ambient: ["Ambient", 0, 2],
  sky_exposure: ["Sky exposure EV", -6, 6],
  bloom: ["Bloom", 0, 4],
  saturation: ["Saturation", 0, 2],
};
export function validWeatherName(name) {
  return (
    typeof name === "string" &&
    !!name &&
    name === name.trim() &&
    !/[\x00-\x1f]/.test(name) &&
    new TextEncoder().encode(name).length <= 64
  );
}
export const builtinNames = ["Clear", "Overcast", "Storm", "Sunset", "Night"];
export function saveWeather(d, weather, name) {
  name = name.trim();
  if (!validWeatherName(name)) throw Error("Enter a weather name of 1 to 64 bytes.");
  if ([...builtinNames, ...d.presets.map((p) => p.name)].some((n) => n.toLowerCase() === name.toLowerCase()))
    throw Error("This weather already exists. Choose a different name.");
  if (d.presets.length >= 32) throw Error("Delete a weather preset before adding another.");
  d.presets.push({ name, values: structuredClone(weather.values) });
}
export function sample({ keys, loop_enabled }, t) {
  if (!keys.length) return null;
  if (loop_enabled) t = ((t % 24) + 24) % 24;
  if (t <= keys[0].time) return keys[0].value;
  const i = keys.findIndex((k) => k.time >= t);
  if (i === -1) return keys.at(-1).value;
  const a = keys[i - 1],
    b = keys[i],
    span = b.time - a.time,
    u = (t - a.time) / span;
  return (
    (1 + u * u * (2 * u - 3)) * a.value +
    u * (u - 1) * (u - 1) * span * a.out_tangent +
    u * u * (3 - 2 * u) * b.value +
    u * u * (u - 1) * span * b.in_tangent
  );
}
export function writeKey(track, index, key) {
  const other = track.keys.filter((_, i) => i !== index);
  if (!(key.time >= 0 && Math.fround(key.time) < 24))
    throw Error("Enter an hour from 0 up to, but excluding, 24.");
  if (other.some((k) => Math.abs(Math.fround(k.time) - Math.fround(key.time)) < 1e-6))
    throw Error("A key already exists at this hour. Choose a different hour.");
  if (other.length >= 64) throw Error("Remove a key before adding another.");
  track.keys = [...other, key].sort((a, b) => a.time - b.time);
  return track.keys.indexOf(key);
}
export function stamp(d, template) {
  d.enabled = true;
  d.time_of_day = template.time_of_day;
  for (const name of Object.keys(tracks)) {
    const value = sample(template[name], d.time_of_day);
    if (value === null) continue;
    const i = d[name].keys.findIndex((k) => Math.abs(k.time - d.time_of_day) < 1e-6);
    writeKey(d[name], i, { time: d.time_of_day, value, in_tangent: 0, out_tangent: 0 });
  }
}
