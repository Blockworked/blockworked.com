import { installDirector } from "./director.js";
// Keys here are native World fields. Keep all editor and import limits identical.
export const environmentFields = [
  ["sky.kind", "Sky", ["Flat", "Gradient"]],
  ["sky.gradient.top", "Zenith", "color"],
  ["sky.gradient.middle", "Horizon", "color"],
  ["sky.gradient.bottom", "Ground", "color"],
  ["sky.gradient.warm_color", "Sunset", "color"],
  ["sky.gradient.horizon_offset", "Horizon height", -1, 1],
  ["sky.gradient.softness", "Softness", 0.001, 1],
  ["sky.gradient.warmth", "Warmth", 0, 1],
  ["sky.gradient.brightness", "Brightness (nits)", 0, 1e6],
  ["sky.exposure", "Sky exposure (EV)", -16, 16],
  ["sky.ambient_dimmer", "Ambient dimmer", 0, 10],
  ["sky.gradient.dither", "Dither sky", "checkbox"],
  ["sky.background", "Show sky", "checkbox"],
  ["sky.lighting", "Light scene", "checkbox"],
  ["sky.reflections", "Sky reflections", "checkbox"],
  ["lighting.ray_tracing.enabled", "Ray tracing", "checkbox"],
  ["lighting.ray_tracing.bounces", "Bounces", 1, 8],
  ["lighting.ray_tracing.samples", "Light samples", 1, 32],
  ["lighting.ray_tracing.denoiser", "Denoiser", ["Auto", "Filter", "None"]],
  ["lighting.ray_tracing.gi_distance", "Ray distance", 1, 10000],
  ["wind.speed", "Wind speed", 0, 100],
  ["wind.direction", "Wind angle (°)", 0, 360],
  ["post.exposure_ev", "Exposure (EV)", -10, 30],
  [
    "post.tonemapping",
    "Tone mapping",
    ["TonyMcMapface", "None", "Reinhard", "ReinhardLuminance", "AcesFitted", "Filmic", "AgX", "Neutral"],
  ],
  ["post.grading.saturation", "Saturation", 0, 4],
  ["post.grading.contrast", "Contrast", 0, 4],
  ["post.grading.temperature", "Temperature", -1, 1],
  ["post.grading.tint", "Tint", -1, 1],
  ["post.grading.lift.0", "Lift red", -1, 1],
  ["post.grading.lift.1", "Lift green", -1, 1],
  ["post.grading.lift.2", "Lift blue", -1, 1],
  ["post.grading.gamma.0", "Gamma red", 0.1, 10],
  ["post.grading.gamma.1", "Gamma green", 0.1, 10],
  ["post.grading.gamma.2", "Gamma blue", 0.1, 10],
  ["post.grading.gain.0", "Gain red", 0, 10],
  ["post.grading.gain.1", "Gain green", 0, 10],
  ["post.grading.gain.2", "Gain blue", 0, 10],
  ["post.tone.toe", "Toe", -1, 1],
  ["post.tone.shoulder", "Shoulder", 0, 1],
  ["post.vignette_strength", "Vignette", 0, 1],
  ["post.bloom_enabled", "Bloom", "checkbox"],
  ["post.bloom_intensity", "Intensity", 0, 10],
  ["post.bloom_threshold", "Threshold", 0, 100],
  ["post.bloom_knee", "Softness", 0, 1],
  ["post.bloom_scatter", "Spread", 0, 1],
  ["fog.height.enabled", "Height fog", "checkbox"],
  ["fog.height.day_color", "Fog color", "color"],
  ["fog.height.base_height", "Base height", -1e6, 1e6],
  ["fog.height.falloff", "Falloff", 0, 10],
  ["fog.height.distance", "Visibility", 0.1, 1e7],
  ["fog.height.start", "Start distance", 0, 1e7],
];

export const readSetting = (world, path) => path.split(".").reduce((part, key) => part?.[key], world);
export function writeSetting(world, path, value) {
  const parts = path.split(".");
  const field = parts.pop();
  parts.reduce((part, key) => part[key], world)[field] = value;
}
export function validSetting(value, field) {
  const [, , type, max] = field;
  if (field[0].match(/\.(bounces|samples)$/) && !Number.isInteger(value)) return false;
  if (Array.isArray(type)) return type.includes(value);
  if (type === "checkbox") return typeof value === "boolean";
  if (type === "color") return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
  return Number.isFinite(value) && value >= type && value <= max;
}

export function installEnvironment(fields, change, tracing, getWasm) {
  const controls = document.createElement("fieldset");
  fields.after(controls);
  function heading(text) {
    const title = document.createElement("h3");
    title.className = "game-wide game-section";
    title.textContent = text;
    controls.append(title);
  }
  heading("Environment");
  const director = installDirector(controls, change, getWasm);
  const sections = new Map([
    ["sky.kind", "Sky and lighting"],
    ["wind.speed", "Wind"],
    ["post.exposure_ev", "Color grading"],
    ["post.vignette_strength", "Effects"],
  ]);
  const rows = environmentFields.map(([path, text, type, max]) => {
    if (sections.has(path)) heading(sections.get(path));
    const label = document.createElement("label");
    const input = document.createElement(Array.isArray(type) ? "select" : "input");
    if (Array.isArray(type)) {
      for (const value of type) input.add(new Option(value === "TonyMcMapface" ? "Default" : value, value));
      label.className = "game-wide";
    } else if (typeof type === "number") {
      input.type = "number";
      input.min = type;
      input.max = max;
      input.step = path.match(/\.(bounces|samples)$/) ? "1" : "any";
      input.required = true;
    } else input.type = type;
    if (path === "lighting.ray_tracing.enabled") {
      label.title = "Uses WebGPU for secondary rays. Other devices use standard lighting.";
      if (!tracing) label.append("WebGPU unavailable. ");
    }
    input.name = path;
    if (type === "checkbox") {
      label.className = "game-wide game-visible";
      label.append(input, text);
    } else label.append(text, input);
    controls.append(label);
    input.onchange = () => {
      if (!input.reportValidity()) return;
      const value =
        input.type === "checkbox"
          ? input.checked
          : input.type === "number"
            ? input.valueAsNumber
            : input.value;
      change((next) => writeSetting(next.project.world, path, value));
    };
    input.onkeydown = (e) => {
      if (e.key === "Enter") input.blur();
    };
    return { label, input, path };
  });
  return (world, running, project) => {
    director(project);
    controls.disabled = running;
    for (const { label, input, path } of rows) {
      label.hidden =
        (path.startsWith("lighting.ray_tracing.") &&
          !path.endsWith("enabled") &&
          !world.lighting.ray_tracing.enabled) ||
        (path.startsWith("sky.") && path !== "sky.kind" && world.sky.kind === "Flat") ||
        (path.startsWith("post.bloom_") && path !== "post.bloom_enabled" && !world.post.bloom_enabled) ||
        (path.startsWith("fog.") && path !== "fog.height.enabled" && !world.fog.height.enabled);
      const value = readSetting(world, path);
      if (input.type === "checkbox") input.checked = value;
      else input.value = value;
    }
  };
}
