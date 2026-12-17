// Match blockloom_core::cloud_layers::CloudLayer. Cloud IDs are local to the project.
export const side = 512;
const type = "CloudCoverage";
const plugin = "com.blockworked.loom";
const isImage = (id) => typeof id === "string" && /^image-[a-f0-9]{32}$/.test(id);
const isPaint = (id) => typeof id === "string" && /^cloud-[a-f0-9]{32}$/.test(id);

export function cloudLayer(index = 0) {
  return {
    enabled: true,
    name: "",
    coverage_texture: "",
    seed: index + 1,
    scale: 4,
    octaves: 5,
    coverage: 0.5,
    contrast: 2,
    tiling_km: 20,
    opacity: 1,
    altitude: 8000 - index * 2000,
    parallax: 200,
    tint: "#FFFFFF",
    sun_tint: "#FFF4E6",
    edge_tint: "#FFE0C0",
    horizon_fade: [12, 1],
    day_tint: "#FFFFFF",
    sunset_tint: "#FFB08A",
    night_tint: "#8090B0",
    scroll: [0, 0],
    wind: 1,
    flow_map: "",
    flow_strength: 0,
    flow_period: 60,
    spin: 0,
    pivot: [0, 0],
    aerial: 1,
    shadow: 0.5,
    revision: 0,
  };
}

export const cloudFields = [
  ["coverage", "Coverage", 0, 1],
  ["opacity", "Opacity", 0, 1],
  ["contrast", "Contrast", 1, 16],
  ["altitude", "Altitude (m)", -10000, 100000],
  ["tiling_km", "Tile (km)", 0.1, 1000],
  ["parallax", "Parallax (m)", 0, 10000],
  ["seed", "Seed", 0, 4294967295, true],
  ["scale", "Scale", 1, 64, true],
  ["octaves", "Octaves", 1, 8, true],
  ["horizon_fade", ["Fade from (°)", "Fade to (°)"], 0, 90],
  ["tint", "Tint"],
  ["sun_tint", "Sun"],
  ["edge_tint", "Edge"],
  ["day_tint", "Day"],
  ["sunset_tint", "Sunset"],
  ["night_tint", "Night"],
  ["aerial", "Haze", 0, 1],
  ["shadow", "Shadow", 0, 1],
  ["scroll", ["X speed (m/s)", "Z speed (m/s)"], -10000, 10000],
  ["wind", "Wind factor", 0, 100],
  ["spin", "Spin (°/s)", -360, 360],
  ["pivot", ["Pivot X (m)", "Pivot Z (m)"], -1e7, 1e7],
  ["flow_strength", "Flow (m)", 0, 100000],
  ["flow_period", "Period (s)", 0.1, 100000],
];

// The desktop's clamp ranges (blockloom_core::clouds::Clouds). Loom draws the
// weather as one procedural layer, so most of these only need to round-trip.
export const weatherCloudRanges = {
  coverage: [0, 1],
  density: [0, 10],
  cloud_type: [0, 1],
  bottom: [-10000, 100000],
  top: [-9990, 200000],
  tiling_km: [0.1, 1000],
  toe: [0, 0.95],
  shoulder: [0.01, 1],
  detail_scale: [1, 64],
  erosion: [0, 1],
  detail_speed: [0, 20],
  anvil: [0, 1],
  billow: [0.01, 0.5],
  feather: [0.01, 0.5],
  forward: [0, 0.95],
  backward: [-0.95, 0],
  back_blend: [0, 1],
  powder: [0, 2],
  lightbleed: [0, 1],
  ambient: [0, 10],
  bottom_occlusion: [0, 1],
  shadow_strength: [0, 1],
  shadow_range: [100, 100000],
  threshold: [0.001, 0.2],
};

export function validWeatherClouds(clouds, starter) {
  const keys = Object.keys(starter);
  const inside = (v, [min, max]) => Number.isFinite(v) && v >= min && v <= max;
  return (
    clouds !== null &&
    typeof clouds === "object" &&
    Object.getPrototypeOf(clouds) === Object.prototype &&
    Object.keys(clouds).length === keys.length &&
    keys.every((key) => Object.hasOwn(clouds, key)) &&
    Object.entries(weatherCloudRanges).every(([key, range]) => inside(clouds[key], range)) &&
    clouds.top >= clouds.bottom + 10 &&
    clouds.shoulder >= clouds.toe + 0.01 &&
    Array.isArray(clouds.shear) &&
    clouds.shear.length === 2 &&
    clouds.shear.every((v) => inside(v, [-10000, 10000])) &&
    ["Low", "Medium", "High", "Ultra"].includes(clouds.quality) &&
    ["enabled", "shadows", "sun_shadows", "moon_shadows"].every((key) => typeof clouds[key] === "boolean") &&
    clouds.shape_volume === "" &&
    clouds.detail_volume === ""
  );
}

function check(ok) {
  if (!ok) throw Error("Invalid cloud coverage. Check the layer settings and image references.");
}

// A full grayscale tile fits in 43 chunks, below the document's string limit.
// Use a slash-free alphabet so no chunk looks like a file path.
function encode(bytes) {
  check(bytes.length === side * side);
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 6144)
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 6144))).replaceAll("/", "."));
  return chunks;
}
export function decodeCloud(chunks) {
  const binary = atob(chunks.join("").replaceAll(".", "/"));
  const data = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i);
  return data;
}

export function paintedClouds(resources) {
  return resources?.find((r) => r.type_id === type)?.payload;
}

export function writeCloud(project, layer, bytes, id = "cloud-" + crypto.randomUUID().replaceAll("-", "")) {
  let images = paintedClouds(project.plugin_resources);
  if (!images) {
    images = {};
    (project.plugin_resources ??= []).push({ plugin, type_id: type, schema_version: 1, payload: images });
  }
  images[id] = encode(bytes);
  layer.coverage_texture = id;
  layer.revision = (layer.revision + 1) >>> 0;
}

export function pruneClouds(project) {
  const images = paintedClouds(project.plugin_resources);
  if (!images) return;
  const used = new Set(project.scenes.flatMap((s) => s.world.cloud_layers.map((l) => l.coverage_texture)));
  for (const id of Object.keys(images)) if (!used.has(id)) delete images[id];
  if (!Object.keys(images).length) {
    project.plugin_resources = project.plugin_resources.filter((r) => r.type_id !== type);
    if (!project.plugin_resources.length) delete project.plugin_resources;
  }
}

export function validateClouds(project) {
  const record = project.plugin_resources?.find((r) => r.type_id === type);
  const library = project.plugin_resources?.find((r) => r.type_id === "Library")?.payload;
  const images = new Set();
  if (record) {
    check(record.plugin === plugin && record.schema_version === 1 && Object.keys(record).length === 4);
    check(record.payload && Object.getPrototypeOf(record.payload) === Object.prototype);
    for (const [id, chunks] of Object.entries(record.payload)) {
      check(isPaint(id) && Array.isArray(chunks) && chunks.length === 43);
      for (const [i, c] of chunks.entries())
        check(
          typeof c === "string" &&
            (i === 42
              ? c.length === 5464 && /^[a-zA-Z0-9+.]+[AQgw]==$/.test(c)
              : c.length === 8192 && /^[a-zA-Z0-9+.]+$/.test(c)),
        );
      images.add(id);
    }
    check(images.size > 0 && images.size <= 5);
  }
  const used = new Set();
  const validImage = (id) => isImage(id) && library?.[id]?.pixels;
  const keys = Object.keys(cloudLayer());
  for (const { world } of project.scenes) {
    check(
      Array.isArray(world.cloud_layers) && world.cloud_layers.length <= (world.mode === "ThreeD" ? 4 : 0),
    );
    for (const layer of world.cloud_layers) {
      check(layer && Object.keys(layer).length === keys.length && keys.every((k) => Object.hasOwn(layer, k)));
      check(typeof layer.enabled === "boolean" && typeof layer.name === "string" && layer.name.length <= 64);
      check(Number.isInteger(layer.revision) && layer.revision >= 0 && layer.revision <= 0xffffffff);
      check(layer.flow_map === "" || validImage(layer.flow_map));
      const id = layer.coverage_texture;
      if (images.has(id)) used.add(id);
      else check(id === "" || validImage(id));
      for (const [key, label, min, max, integer] of cloudFields) {
        const value = layer[key];
        const valid = (v) => Number.isFinite(v) && v >= min && v <= max && (!integer || Number.isInteger(v));
        if (Array.isArray(label)) check(Array.isArray(value) && value.length === 2 && value.every(valid));
        else if (min === undefined) check(typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value));
        else check(valid(value));
      }
      check(layer.horizon_fade[1] <= layer.horizon_fade[0]);
    }
  }
  check(used.size === images.size);
}
