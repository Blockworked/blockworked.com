import { library } from "./model-data.js";
import { prefabScenes } from "./prefab.js";
import { defaults } from "./surface-defaults.js";
import { materialFields, validateSurface } from "./surface-schema.js";

const extension = ".blockmaterial";
const newId = () => "surface-" + crypto.randomUUID().replaceAll("-", "");

const paths = Object.keys(materialFields);
const shaderKeys = paths.filter((k) => k.startsWith("shader.")).map((k) => k.slice(7));
const scalarKeys = paths.filter((k) => k !== "shader" && !k.startsWith("shader."));
const component = (actor) => actor.components.find((c) => c.component === "Material");
const message = "Missing material asset. Choose another material or unlink this actor.";

export function materialId(part) {
  return part?.source?.source?.path?.slice(0, -extension.length);
}

export function validateMaterialAsset(item) {
  if (
    item.material?.component !== "Material" ||
    Object.hasOwn(item.material, "source") ||
    typeof item.color !== "string" ||
    !/^#[0-9a-f]{6}$/i.test(item.color)
  ) {
    throw Error("Invalid material. Save a new material from the inspector.");
  }
  validateSurface(item.material);
}

function* instances(project) {
  for (const scene of [...project.scenes, ...prefabScenes(project)]) {
    const actors = scene.id === project.active_scene ? project.actors : scene.actors;
    for (const actor of actors) {
      const part = component(actor);
      if (part?.source) yield part;
    }
  }
}

function sourceFor(project, id) {
  const item = library(project)[id];
  if (!item?.material) throw Error(message);
  return item;
}

// GPUI records up to two levels of paths. Adding or removing an effect
// replaces the whole shader. Parameter edits keep following the other fields.
function differences(own, base) {
  const same = (a, b) =>
    a === b || (typeof a === "number" && typeof b === "number" && Math.fround(a) === Math.fround(b));
  const changed = scalarKeys.filter((k) => !same(own[k], base[k]));
  if (own.shader && base.shader) {
    for (const k of shaderKeys) if (!same(own.shader[k], base.shader[k])) changed.push("shader." + k);
  } else if (own.shader !== base.shader) changed.push("shader");
  return changed.sort();
}

export function validateMaterialLinks(project) {
  for (const part of instances(project)) {
    validateSurface(part);
    const base = sourceFor(project, materialId(part)).material.material;
    const keys = part.source.overrides ?? [];
    const valid = differences(part.material, base).every(
      (k) => keys.includes(k) || (k.startsWith("shader.") && keys.includes("shader")),
    );
    if (!valid || ((!part.material.shader || !base.shader) && keys.some((k) => k.startsWith("shader.")))) {
      throw Error("The linked material changed. Reapply the material from Assets.");
    }
  }
}

function setOverrides(part, keys) {
  if (keys.length) part.source.overrides = keys;
  else delete part.source.overrides;
}

export function markMaterial(project, actor) {
  const part = component(actor);
  if (!part?.source) return;
  const base = sourceFor(project, materialId(part)).material.material;
  setOverrides(part, differences(part.material, base));
}

export function linkMaterial(project, actor, id) {
  const asset = sourceFor(project, id);
  const part = structuredClone(asset.material);
  part.source = { source: { path: id + extension } };
  const previous = component(actor);
  if (previous) actor.components[actor.components.indexOf(previous)] = part;
  else actor.components.push(part);
}

export function saveMaterial(project, actor, name) {
  if (!name.trim() || name.length > 64 || /[\\/\x00-\x1f]/.test(name))
    throw Error("Use a material name of 1 to 64 characters without slashes.");
  const entries = library(project, true);
  if (Object.keys(entries).filter((k) => !k.startsWith("folder-")).length >= 64)
    throw Error("The asset tray is full. Remove an unused asset first.");
  const part = component(actor);
  if (!part) throw Error("Enable Material before saving an asset.");
  const visual = actor.components.find((c) => c.component === "Look").visual;
  const id = newId();
  entries[id] = {
    name: name.trim(),
    color: visual.tint ?? visual.color ?? "#ffffff",
    material: { component: "Material", material: structuredClone(part.material) },
  };
  linkMaterial(project, actor, id);
  return id;
}

export function unlinkMaterial(actor) {
  const part = component(actor);
  if (part) delete part.source;
}

function rebuild(part, base, keys) {
  const own = part.material;
  const next = structuredClone(base);
  for (const k of scalarKeys) if (keys.includes(k)) next[k] = own[k];
  if (keys.includes("shader")) next.shader = own.shader;
  else if (keys.some((k) => k.startsWith("shader."))) {
    if (!next.shader) {
      next.shader = own.shader;
      keys = keys
        .filter((k) => !k.startsWith("shader."))
        .concat("shader")
        .sort();
    } else {
      for (const k of shaderKeys) if (keys.includes("shader." + k)) next.shader[k] = own.shader[k];
    }
  }
  part.material = next;
  setOverrides(part, keys);
}

export function revertMaterial(project, actor, key) {
  const part = component(actor);
  const base = sourceFor(project, materialId(part)).material.material;
  rebuild(part, base, key ? (part.source.overrides ?? []).filter((k) => k !== key) : []);
}

export function applyMaterial(project, actor) {
  const current = component(actor);
  const id = materialId(current);
  const asset = sourceFor(project, id);
  asset.material.material = structuredClone(current.material);
  delete current.source.overrides;
  for (const part of instances(project)) {
    if (materialId(part) === id && part !== current)
      rebuild(part, asset.material.material, part.source.overrides ?? []);
  }
}

// The desktop file stores the material only. Keep project-specific texture
// and graph references in the project, never in a standalone transfer.
export function materialFile(material) {
  validateSurface({ component: "Material", material });
  if (material.normal_texture || material.shader?.source)
    throw Error("Remove the normal map and shader graph to export a standalone material.");
  return { format: 1, type: "material", material };
}

export async function importMaterial(file, name) {
  if (file.size > 64 * 1024) throw Error("Choose a material file under 64 KiB.");
  let material;
  try {
    const doc = JSON.parse(await file.text());
    if (
      doc?.format !== 1 ||
      doc.type !== "material" ||
      Object.keys(doc).length !== 3 ||
      !doc.material ||
      Object.getPrototypeOf(doc.material) !== Object.prototype
    )
      throw Error();
    material = { ...structuredClone(defaults.Material.material), ...doc.material };
    if (material.shader !== null) {
      if (Object.getPrototypeOf(material.shader) !== Object.prototype) throw Error();
      material.shader = {
        mode: "Solid",
        speed: 1,
        strength: 0.5,
        color: "#FFFFFF",
        source: "",
        ...material.shader,
      };
    }
    materialFile(material);
  } catch {
    throw Error("Choose a Blockloom material with built-in settings and no texture or shader files.");
  }
  const color = material.emissive_energy > 0 ? material.emissive : "#a2a5ab";
  return { id: newId(), data: { name, color, material: { component: "Material", material } } };
}
