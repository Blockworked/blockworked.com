import { replaceInterfacePicture } from "./interface-pictures.js";
import { prefabScenes } from "./prefab.js";
import { library, meshRecord } from "./model-data.js";

export function folderPath(entries, id) {
  const path = [];
  while (id) {
    const item = entries.get(id);
    if (!item?.directory || path.includes(item)) throw Error("Invalid folder. Choose a different location.");
    path.unshift(item);
    id = item.folder;
  }
  return path;
}

export function checkFolder(entries, name, folder, except) {
  if (!name || name.startsWith(".") || /[\\/\x00-\x1f]/.test(name))
    throw Error("Choose a folder name without slashes or a leading dot.");
  for (const entry of entries.values())
    if (
      entry.directory &&
      entry.id !== except &&
      (entry.folder || "") === folder &&
      entry.name.toLowerCase() === name.toLowerCase()
    )
      throw Error("Folder already exists. Choose another name.");
}

export function moveAsset(project, entries, id, folder) {
  const item = entries.get(id);
  if (folderPath(entries, folder).includes(item)) throw Error("Choose a location outside this folder.");
  if (item.directory) checkFolder(entries, item.name, folder, id);
  const saved = library(project, true);
  if (!saved[id] && !item.model) throw Error("Only imported assets and folders can be moved.");
  const record = (saved[id] ??= { name: item.name, scale: item.scale });
  if (folder) record.folder = folder;
  else delete record.folder;
}

// A fresh id invalidates renderer and inspector caches. References in all
// scenes change in the same undo step, including clip sheets and rig images.
export function reimport(project, item, { id, data, model }) {
  const saved = library(project);
  if (!(
    (item.pixels && data.pixels) ||
    (item.audio && data.audio) ||
    (item.colors && data.colors) ||
    (item.kind === "Model" && model)
  ))
    throw Error("Select a file of the same type.");
  replaceInterfacePicture(project, item.id, id);
  for (const action of project.settings.input.actions)
    if (action.touch_image === item.id) action.touch_image = id;
  if (model) {
    project.plugin_resources.find((r) => r.type_id === meshRecord.type_id).payload[id] = model;
    if (!data.builder) data.scale = item.scale;
  }
  data.name = item.name;
  if (item.folder) data.folder = item.folder;
  delete saved[item.id];
  saved[id] = data;
  const remapMaterial = (part) => {
    if (part?.material?.normal_texture === item.id) part.material.normal_texture = id;
  };
  for (const entry of Object.values(saved)) {
    remapMaterial(entry.material);
    for (const [key, value] of Object.entries(entry.images ?? {}))
      if (value === item.id) entry.images[key] = id;
  }
  for (const scene of [...project.scenes, ...prefabScenes(project)]) {
    const world = scene.id === project.active_scene ? project.world : scene.world;
    for (const layer of world.cloud_layers) {
      if (layer.coverage_texture === item.id) layer.coverage_texture = id;
      if (layer.flow_map === item.id) layer.flow_map = id;
    }
    scene.world = world;
    const actors = scene.id === project.active_scene ? project.actors : scene.actors;
    for (const actor of actors) {
      remapMaterial(actor.components.find((c) => c.component === "Material"));
      const v = actor.components.find((c) => c.component === "Look").visual;
      const animation = actor.components.find((c) => c.component === "Animation")?.animation;
      for (const clip of animation?.clips ?? []) if (clip.sheet?.image === item.id) clip.sheet.image = id;
      if (v.tilemap?.tileset === item.id) v.tilemap.tileset = id;
      if (v.path !== item.id) continue;
      v.path = id;
      // Baked meshes are normalized by axis. Preserve each instance's own stretch.
      if (data.builder) v.scale = v.scale.map((n, i) => n * (data.scale[i] / item.scale[i]));
      if (data.drawing && v.shape === "Image")
        v.size = [v.size[0] * (data.width / item.width), v.size[1] * (data.height / item.height)];
      if (model && v.animation && !model.clips.some((c) => c.name === v.animation))
        throw Error("The new model is missing an animation used by " + actor.name + ".");
    }
    scene.actors = actors;
  }
}
