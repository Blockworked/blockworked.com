import { isGraphId } from "./shader-graph.js";
import { defaults } from "./surface-defaults.js";

function requireField(value) {
  if (!value) throw new Error("Unsupported 3D setting: check the material, camera and lights.");
}
function check(value, schema) {
  requireField(
    value &&
      Object.getPrototypeOf(value) === Object.prototype &&
      Object.keys(value).length === Object.keys(schema).length,
  );
  for (const [key, expected] of Object.entries(schema)) {
    const actual = value[key];
    if (typeof expected === "function") requireField(expected(actual));
    else if (expected && typeof expected === "object") {
      if (Array.isArray(expected)) requireField(JSON.stringify(actual) === JSON.stringify(expected));
      else check(actual, expected);
    } else requireField(actual === expected);
  }
}
const number = (min, max) => (n) => Number.isFinite(n) && n >= min && n <= max;
const color = (v) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
const bool = (v) => typeof v === "boolean";
const unit = number(0, 1);
const schema = {
  Material: {
    component: "Material",
    material: {
      ...defaults.Material.material,
      roughness: unit,
      metallic: unit,
      emissive: color,
      emissive_energy: number(0, 100),
      double_sided: bool,
      normal_texture: (v) => typeof v === "string" && (v === "" || /^image-[a-f0-9]{32}$/.test(v)),
      shader: (v) => {
        if (v === null) return true;
        check(v, {
          mode: (m) => ["Solid", "Wave", "Plasma", "Pulse", "Dissolve"].includes(m),
          speed: number(0, 100),
          strength: unit,
          color,
          source: (id) => id === "" || isGraphId(id),
        });
        return true;
      },
    },
  },
  Light: {
    component: "Light",
    light: {
      ...defaults.Light.light,
      kind: (k) => ["Point", "Spot"].includes(k),
      intensity: number(0, 1e6),
      color,
      range: number(0.01, 1e4),
      inner_angle: number(0, 89),
      outer_angle: number(1, 89),
      shadows: bool,
    },
  },
  Camera: {
    component: "Camera",
    camera: {
      view: (v) => ["Follow", "FirstPerson", "ThirdPerson"].includes(v),
      offset: (v) => Array.isArray(v) && v.length === 3 && v.every(number(-10000, 10000)),
      fov: number(10, 150),
      pitch: number(-89, 89),
      distance: number(0.01, 1e4),
    },
  },
};
export function validateSurface(part) {
  if (part.component === "Material" && Object.hasOwn(part, "source")) {
    check(part, { ...schema.Material, source: validSource });
  } else check(part, schema[part.component]);
  if (part.component === "Light") requireField(part.light.inner_angle <= part.light.outer_angle);
}

const properties = {
  metallic: "Metallic",
  roughness: "Roughness",
  emissive: "Emission",
  emissive_energy: "Strength",
  double_sided: "Two sided",
  normal_texture: "Normal map",
  shader: "Effect",
  "shader.color": "Effect color",
  "shader.mode": "Effect type",
  "shader.speed": "Speed",
  "shader.strength": "Amount",
  "shader.source": "Shader graph",
};
export const materialFields = Object.freeze(properties);

function validSource(link) {
  const source = { path: (v) => typeof v === "string" && /^surface-[a-f0-9]{32}\.blockmaterial$/.test(v) };
  if (link && Object.hasOwn(link, "overrides")) {
    check(link, {
      source,
      overrides: (keys) =>
        Array.isArray(keys) &&
        keys.length > 0 &&
        keys.length <= Object.keys(properties).length &&
        keys.every(
          (key, i) => typeof key === "string" && Object.hasOwn(properties, key) && (!i || key > keys[i - 1]),
        ) &&
        !(keys.includes("shader") && keys.some((key) => key.startsWith("shader."))),
    });
  } else check(link, { source });
  return true;
}
