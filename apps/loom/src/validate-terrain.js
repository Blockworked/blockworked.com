import { grassLayer } from "../public/terrain.js";

const side = 129;
const mask = {
  enabled: false,
  start: 35,
  blend: 10,
  invert: false,
  color: "#6E6A64",
  strength: 1,
  roughness: 0.8,
};
// The browser has no filesystem texture store. Only native defaults cross this boundary.
const texturing = {
  stochastic: false,
  stochastic_contrast: 0.5,
  macro_texture: "",
  macro_size: 32,
  macro_strength: 0,
  detail_texture: "",
  detail_size: 0.5,
  detail_strength: 0,
  detail_distance: 20,
  masks: {
    slope: mask,
    height: mask,
    cavity: { ...mask, start: 1 },
    snow: {
      enabled: false,
      amount: 1,
      max_slope: 50,
      min_height: -100000,
      blend: 8,
      color: "#F2F5F8",
      roughness: 0.75,
    },
    wetness: { enabled: false, amount: 1, darken: 0.4, roughness: 0.08, puddles: 0.5 },
  },
};
const bounded = (x, lo, hi) => Number.isFinite(x) && x >= lo && x <= hi;
const range = (a, lo, hi) =>
  Array.isArray(a) && a.length === 2 && bounded(a[0], lo, hi) && bounded(a[1], a[0], hi);
function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b))
    return false;
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.keys(b).every((k) => Object.hasOwn(a, k) && same(a[k], b[k]))
  );
}
function grid(s, stride) {
  return (
    s === "" ||
    (typeof s === "string" && s.length === 6 + side * side * stride * 2 && /^grid1:[\da-f]+$/.test(s))
  );
}
function validLayer(l) {
  if (
    !l ||
    typeof l.name !== "string" ||
    !l.name.trim() ||
    l.name.length > 60 ||
    !/^#[\da-f]{6}$/i.test(l.color) ||
    typeof l.color !== "string"
  )
    return false;
  const { enabled, slope, height, curvature, softness } = l.rules ?? {};
  if (
    typeof enabled !== "boolean" ||
    !range(slope, 0, 90) ||
    !range(height, -100000, 100000) ||
    !bounded(curvature, -1, 1) ||
    !bounded(softness, 0, 1)
  )
    return false;
  return same(l, {
    name: l.name,
    color: l.color,
    albedo_texture: "",
    normal_texture: "",
    roughness_texture: "",
    roughness: 0.85,
    texel_density: 0.25,
    rules: { enabled, slope, height, curvature, softness },
  });
}

export function validTerrain(c, items) {
  const terrain = c?.terrain;
  const look = items.find((i) => i?.component === "Look")?.visual;
  if (
    !terrain ||
    look?.shape !== "Plane" ||
    !Array.isArray(look.size) ||
    !look.size.every((x) => bounded(x, 1, 100000))
  )
    return false;
  const { height, heights, splat, holes, layers, collision, grass } = terrain;
  if (
    !bounded(height, 0.01, 20000) ||
    typeof collision !== "boolean" ||
    !grid(heights, 2) ||
    !grid(splat, 4) ||
    !grid(holes, 1)
  )
    return false;
  if (!Array.isArray(layers) || layers.length !== 4 || !layers.every(validLayer)) return false;
  if (!Array.isArray(grass) || grass.length > 1) return false;
  if (
    grass.length &&
    (!bounded(grass[0]?.density, 0.1, 100) || !same(grass[0], grassLayer(grass[0].density)))
  )
    return false;
  return same(c, {
    component: "Terrain",
    terrain: {
      size: look.size,
      height,
      resolution: side,
      heights,
      splat,
      holes,
      layers,
      pixel_error: 4,
      collision,
      texturing,
      grass,
      scatter: [],
    },
  });
}
