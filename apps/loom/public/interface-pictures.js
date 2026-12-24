import { library } from "./model-data.js";

const ids = /image-[a-f0-9]{32}/g;
const screenFile = (item) => /\.block(ui|style)$/.test(item.name ?? "") && Array.isArray(item.data);
const encode = (text) => Array.from(new TextEncoder().encode(text), (b) => b.toString(16).padStart(2, "0")).join("");
const world = (project, scene) => (scene.id === project.active_scene ? project.world : scene.world);

// The pictures the game's screens show, by Library id.
export function interfacePictures(project) {
  const texts = project.scenes.map((scene) => JSON.stringify(world(project, scene).interface ?? null));
  for (const item of Object.values(library(project)))
    if (screenFile(item))
      texts.push(
        new TextDecoder().decode(
          Uint8Array.from(item.data.join("").match(/../g) ?? [], (hex) => parseInt(hex, 16)),
        ),
      );
  return new Set(texts.flatMap((text) => text.match(ids) ?? []));
}

// Shows `to` wherever the screens showed the picture `from`.
export function replaceInterfacePicture(project, from, to) {
  for (const scene of project.scenes) {
    const live = world(project, scene);
    if (live.interface)
      live.interface = JSON.parse(JSON.stringify(live.interface).replaceAll(from, to));
  }
  // Ids are all one length, so each file keeps its chunks.
  for (const item of Object.values(library(project)))
    if (screenFile(item)) {
      const size = item.data[0].length;
      const hex = item.data.join("").replaceAll(encode(from), encode(to));
      item.data = hex.match(new RegExp(`.{1,${size}}`, "g"));
    }
}
