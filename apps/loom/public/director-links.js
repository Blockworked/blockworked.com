import { library } from "./model-data.js";

// Match the two-level paths of desktop .blockenv overrides. Painted layers
// retain references to a scene's own images and stay local to that scene.
const channels = ["background", "lighting", "post", "sky", "fog", "wind", "director"];
const paths = (env) =>
  channels.flatMap((key) =>
    key === "background" ? [key] : Object.keys(env[key]).map((child) => key + "." + child),
  );
function read(env, path) {
  const [key, child] = path.split(".");
  return child ? env[key][child] : env[key];
}
function write(world, path, value) {
  const [key, child] = path.split(".");
  if (child) world[key][child] = structuredClone(value);
  else world[key] = structuredClone(value);
}
export function sameSetting(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b))
    return false;
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every((k) => Object.hasOwn(b, k) && sameSetting(a[k], b[k]))
  );
}
export function extractEnvironment(world) {
  return Object.fromEntries(channels.map((key) => [key, structuredClone(world[key])]));
}
export function differences(world, source) {
  return paths(source)
    .filter((p) => !sameSetting(read(world, p), read(source, p)))
    .sort();
}
function mark(world, source) {
  const overrides = differences(world, source);
  if (overrides.length) world.environment.overrides = overrides;
  else delete world.environment.overrides;
}
export function markEnvironment(project) {
  const world = project.world;
  const source = world.environment?.source?.path;
  if (source && library(project)[source]?.environment) mark(world, library(project)[source].environment);
}
export function linkEnvironment(project, id) {
  if (project.world.mode !== "ThreeD") throw Error("Open a 3D scene to link this environment.");
  const env = library(project)[id]?.environment;
  if (!env) throw Error("Missing environment. Choose another asset.");
  Object.assign(project.world, structuredClone(env), { environment: { source: { path: id } } });
}
export function saveEnvironment(project, raw) {
  const name = raw.trim();
  if (!name || name.length > 64 || /[\x00-\x1f\\/]/.test(name))
    throw Error("Use 1 to 64 characters without slashes.");
  const entries = library(project, true);
  if (Object.values(entries).some((v) => v.environment && v.name.toLowerCase() === name.toLowerCase()))
    throw Error("Choose another environment name.");
  if (Object.keys(entries).filter((k) => !k.startsWith("folder-")).length >= 64)
    throw Error("Remove an asset before saving another environment.");
  const id = "environment-" + crypto.randomUUID().replaceAll("-", "");
  entries[id] = { name, environment: extractEnvironment(project.world) };
  linkEnvironment(project, id);
  return id;
}
export function updateEnvironment(project) {
  const id = project.world.environment.source.path;
  const entry = library(project)[id];
  const env = extractEnvironment(project.world);
  for (const scene of project.scenes) {
    if (scene.id === project.active_scene || scene.world.environment?.source.path !== id) continue;
    const keep = new Set(differences(scene.world, entry.environment));
    for (const path of paths(env)) if (!keep.has(path)) write(scene.world, path, read(env, path));
    mark(scene.world, env);
  }
  entry.environment = env;
  mark(project.world, env);
}
export function revertEnvironment(project, path) {
  const world = project.world;
  const id = world.environment.source.path;
  if (!path) return linkEnvironment(project, id);
  const env = library(project)[id].environment;
  if (!paths(env).includes(path)) throw Error("Choose an environment override to revert.");
  write(world, path, read(env, path));
  mark(world, env);
}
