import { measure } from "./media.js";
import { readImage } from "./image-import.js";
import { interfacePictures } from "./interface-pictures.js";
import { projectBytes, totalArea } from "./limits.js";
import { modePicker, modeLabel, sceneMode } from "./scenes.js";
import { openScriptDraft } from "./script-draft.js";
import { mountReview } from "./import-review.js";
import { importMaterial, linkMaterial, materialId } from "./materials.js";
import { linkEnvironment } from "./director-links.js";
import { instantiatePrefab, prefabScenes } from "./prefab.js";
import { checkFolder, folderPath, moveAsset, reimport } from "./asset-folders.js";
import { applyRig, linkRigs, readRig, rigFrame } from "./rig.js";
import {
  addSoundBlocks,
  audioDuration,
  audioTypes,
  readAudio,
  renameSound,
  soundPreview,
  soundSlots,
  waveform,
} from "./audio.js";
import { addTilemap } from "./tilemap.js";
import { icon } from "./icons.js";
import { element as el, notice } from "./ui.js";
import { imagePixels, library, libraryRecord, meshRecord, unpack, pruneModels, validateModels } from "./model-data.js";
import { spriteCanvas, drawRig } from "./clips.js";

const get = (actor, type) => actor.components.find((c) => c.component === type);
const key = (kind) => kind + "-" + crypto.randomUUID().replaceAll("-", "");
const type = "application/x-blockloom-asset";

export function inventory(project) {
  const saved = library(project);
  const entries = new Map();
  entries.set("scenes", { id: "scenes", name: "Scenes", kind: "Folder", directory: true, protected: true });
  for (const scene of project.scenes) {
    const id = "scene-" + scene.id;
    entries.set(id, {
      id,
      scene: scene.id,
      mode: scene.world.mode,
      name: scene.name,
      kind: "Scene",
      folder: "scenes",
      count: scene.actors.length,
      active: scene.id === project.active_scene,
    });
  }
  const meshes = project.plugin_resources?.find((r) => r.type_id === meshRecord.type_id)?.payload ?? {};
  for (const [id, data] of Object.entries(saved)) {
    entries.set(id, {
      id,
      ...data,
      directory: id.startsWith("folder-"),
      kind: data.prefab
        ? "Prefab"
        : data.environment
          ? "Environment"
          : data.material
            ? "Material"
            : data.audio
              ? "Audio"
              : id.startsWith("folder-")
                ? "Folder"
                : data.rig
                  ? "Skeleton"
                  : data.colors
                    ? "Palette"
                    : data.pixels
                      ? "Image"
                      : "Model",
      uses: 0,
    });
  }
  for (const [id, model] of Object.entries(meshes)) {
    entries.set(id, {
      id,
      kind: model.voxel ? "Voxel" : "Model",
      model,
      name: "Model",
      scale: [1, 1, 1],
      uses: 0,
      ...saved[id],
    });
  }
  function reference(id, ref) {
    const entry = entries.get(id);
    if (!entry) return;
    (entry.refs ??= []).push(ref);
    entry.uses++;
  }
  for (const entry of entries.values()) {
    if (entry.rig)
      for (const image of new Set(Object.values(entry.images)))
        reference(image, { asset: entry.id, label: entry.name });
    reference(entry.material?.material.normal_texture, { asset: entry.id, label: entry.name });
    if (entry.folder) {
      const folder = entries.get(entry.folder);
      if (folder) folder.uses = (folder.uses ?? 0) + 1;
    }
  }
  for (const id of interfacePictures(project)) reference(id, { label: "The game's screens" });
  for (const action of project.settings.input.actions)
    reference(action.touch_image, { label: "Touch button / " + action.name });
  const sounds = new Map([...entries.values()].filter((v) => v.audio).map((v) => [v.name, v.id]));
  const materials = new Map();
  for (const scene of project.scenes) {
    reference(scene.world.environment?.source?.path, { scene: scene.id, label: scene.name });
    for (const cue of scene.world.soundscape?.hearing ?? [])
      reference(sounds.get(cue.sound), { scene: scene.id, label: scene.name + " / Hearing" });
    for (const [i, layer] of (scene.world.cloud_layers ?? []).entries()) {
      const ref = { scene: scene.id, label: scene.name + " / Cloud layer " + (i + 1) };
      reference(layer.coverage_texture, ref);
      reference(layer.flow_map, ref);
    }
  }
  for (const scene of [...project.scenes, ...prefabScenes(project)])
    for (const a of scene.actors) {
      const visual = get(a, "Look").visual;
      const ref = saved[scene.id]
        ? { asset: scene.id, label: scene.name }
        : { scene: scene.id, actor: a.id, label: scene.name + " / " + a.name };
      reference(get(a, "Prefab")?.prefab.source.path, ref);
      reference(get(a, "Animation")?.animation.rig, ref);
      if (sounds.size)
        for (const sound of new Set(soundSlots(a).map((slot) => slot.value.trim())))
          reference(sounds.get(sound), ref);
      const entry = entries.get(visual.tilemap?.tileset ?? visual.path);
      if (entry) {
        if (!entry.uses && !saved[entry.id]) Object.assign(entry, { name: a.name, scale: visual.scale });
        reference(entry.id, ref);
      }
      const material = get(a, "Material");
      reference(material?.material.normal_texture, ref);
      if (materialId(material)) {
        reference(materialId(material), ref);
        continue;
      }
      if (ref.asset) continue;
      if (!material || (!visual.color && !visual.tint)) continue;
      const color = visual.color ?? visual.tint;
      const hash = JSON.stringify([material, color]);
      if (!materials.has(hash)) {
        const id = "material-" + a.id;
        materials.set(hash, id);
        entries.set(id, { id, kind: "Material", name: a.name, color, material, uses: 0 });
      }
      reference(materials.get(hash), ref);
    }
  return entries;
}

function assetMode(entry) {
  if (entry.prefab) return entry.mode;
  if (entry.rig) return "TwoD";
  if (entry.model || entry.material || entry.environment) return "ThreeD";
}

function sceneRequirement(entry, mode) {
  const required = assetMode(entry);
  return required && required !== mode ? "Open a " + modeLabel(required) + " scene to use this asset." : "";
}

export function applyAsset(draft, entry, target = draft.selected_actor) {
  const reason = sceneRequirement(entry, draft.project.world.mode);
  if (reason) throw Error(reason);
  if (entry.prefab) return instantiatePrefab(draft, entry.id);
  if (entry.environment) return linkEnvironment(draft.project, entry.id);
  const actor = draft.project.actors.find((a) => a.id === target);
  if (!actor) throw Error("Select an actor first.");
  if (get(actor, "Terrain")) throw Error("Choose an actor without terrain.");
  const look = get(actor, "Look");
  if (entry.rig) {
    if (look.visual.tilemap) throw Error("Choose an actor without a tilemap.");
    applyRig(draft, actor, entry);
  } else if (entry.material) {
    if (look.visual.shape === "Image" || look.visual.tilemap) throw Error("Select a 3D actor first.");
    if (entry.id.startsWith("surface-")) {
      linkMaterial(draft.project, actor, entry.id);
      draft.selected_actor = target;
      return;
    }
    actor.components = actor.components.filter((c) => c.component !== "Material");
    actor.components.push(structuredClone(entry.material));
    look.visual[look.visual.shape === "Model" ? "tint" : "color"] = entry.color;
  } else if (entry.model) {
    if (look.visual.tilemap) throw Error("Choose an actor without a tilemap.");
    if (look.visual.path !== entry.id)
      actor.components = actor.components.filter((c) => c.component !== "Animation");
    look.visual = {
      shape: "Model",
      path: entry.id,
      scale: [...entry.scale],
      tint: "#FFFFFF",
      animation: entry.model.clips[0]?.name ?? "",
    };
  } else if (entry.pixels) {
    if (look.visual.tilemap) {
      const m = look.visual.tilemap;
      if (entry.width % m.sheet_columns || entry.height % m.sheet_rows)
        throw Error("Choose a sheet that fits this tile grid.");
      m.tileset = entry.id;
    } else if (draft.project.world.mode === "ThreeD") {
      throw Error("Select a tilemap or create one with New tilemap.");
    } else if (look.visual.path !== entry.id || get(actor, "Animation")?.animation.rig) {
      actor.components = actor.components.filter((c) => c.component !== "Animation");
      const height = look.visual.size?.[1] ?? look.visual.radius * 2;
      look.visual = {
        shape: "Image",
        path: entry.id,
        size: [Math.min(1e5, (height * entry.width) / entry.height), height],
      };
    }
  }
  draft.selected_actor = target;
}

async function readFile(file, threeD, wasm, budget) {
  const imageFile = /\.(png|jpg|jpeg|webp)$/i.test(file.name);
  if (imageFile && file.size > 32 * 1024 * 1024) throw Error("Choose an image under 32 MiB.");
  if (!imageFile && file.size > 8 * 1024 * 1024) throw Error("Choose a file under 8 MiB.");
  const name =
    file.name
      .replace(/\.[^.]+$/, "")
      .replace(/[\x00-\x1f\\/]/g, " ")
      .trim()
      .slice(0, 64) || "Untitled";
  if (/\.(wav|ogg|flac|mp3)$/i.test(file.name))
    return { id: key("audio"), data: await readAudio(file, name) };
  if (/\.gpl$/i.test(file.name)) {
    if (file.size > 128 * 1024) throw Error("Choose a palette under 128 KiB.");
    const listing = JSON.parse((await wasm()).import_palette(await file.text()));
    return { id: key("palette"), data: { name, colors: listing.colors.map((c) => c.hex) } };
  }
  if (threeD && /\.blockmaterial$/i.test(file.name)) return importMaterial(file, name);
  if (/\.(obj|glb)$/i.test(file.name)) {
    const { readModelFile } = await import("./art-file.js");
    const { model, scale, builder } = await readModelFile(file);
    return { id: key("mesh"), data: builder ? { name, scale, builder } : { name, scale }, model };
  }
  if (!threeD && /\.json$/i.test(file.name)) return { id: key("rig"), data: await readRig(file, name, wasm) };
  if (!imageFile) throw Error("Choose an image, sound, palette, or a supported scene asset.");
  const data = await readImage(file, budget);
  const { readArtSource } = await import("./art-file.js");
  return { id: key("image"), data: { name, ...data, ...(await readArtSource(file, data)) } };
}

// Import the desktop sample through the same readers as a file drop.
export async function artStarter(wasm) {
  const project = JSON.parse(wasm.art_starter());
  const meshes = {};
  const items = library(project, true);
  for (const scene of project.scenes) {
    for (const actor of scene.actors) {
      const look = get(actor, "Look")?.visual;
      if (!look?.path) continue;
      const three = look.shape === "Model";
      const file = new File([wasm.art_starter_file(look.path)], look.path.split("/").at(-1), {
        type: three ? "model/gltf-binary" : "image/png",
      });
      const { id, data, model } = await readFile(file, three, () => wasm);
      items[id] = data;
      look.path = id;
      if (model) {
        meshes[id] = model;
        look.scale = [...data.scale];
        // The desktop glTF loader turns the model to face the actor's forward axis.
        get(actor, "Place").placement.rotation[1] -= 180;
      }
    }
  }
  project.plugin_resources.unshift({ ...meshRecord, payload: meshes });
  project.actors = project.scenes.find((scene) => scene.id === project.active_scene).actors;
  validateModels(project);
  return project;
}

// A bounded isometric thumbnail avoids creating a second GPU device per asset.
function preview(entry, entries) {
  if (entry.directory) return icon("folder-open");
  if (entry.scene) return icon("layout-panel-left");
  if (entry.prefab) return icon("blocks");
  if (entry.pixels) return spriteCanvas(entry);
  const canvas = el("canvas");
  canvas.width = 144;
  canvas.height = 96;
  const ctx = canvas.getContext("2d");
  if (entry.environment) {
    const { sky, background } = entry.environment;
    const gradient = ctx.createLinearGradient(0, 0, 0, canvas.height);
    gradient.addColorStop(0, sky.gradient.top);
    gradient.addColorStop(0.6, sky.gradient.middle);
    gradient.addColorStop(1, sky.gradient.bottom);
    ctx.fillStyle = sky.kind === "Gradient" ? gradient : background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return canvas;
  }
  if (entry.audio) return waveform(canvas, entry);
  if (entry.rig) {
    if (Object.values(entry.images).some((id) => !id)) return icon("blocks");
    const bounds = rigFrame(entry, Object.fromEntries(entries));
    const scale = Math.min(144 / bounds.width, 96 / bounds.height);
    ctx.translate(72, 48);
    drawRig(
      ctx,
      bounds,
      entry.setup,
      bounds.ids.map((id) => spriteCanvas(entries.get(id))),
      bounds.width * scale,
      bounds.height * scale,
    );
  } else if (entry.colors) {
    const colors = entry.colors.slice(0, 24);
    const cols = Math.min(6, colors.length),
      rows = Math.ceil(colors.length / cols);
    for (const [i, color] of colors.entries()) {
      ctx.fillStyle = color;
      ctx.fillRect(((i % cols) * 144) / cols, (Math.floor(i / cols) * 96) / rows, 144 / cols, 96 / rows);
    }
  } else if (entry.material) {
    const grad = ctx.createRadialGradient(58, 30, 2, 72, 48, 46);
    grad.addColorStop(0, "white");
    grad.addColorStop(0.15, entry.color);
    grad.addColorStop(0.55, entry.color);
    grad.addColorStop(1, "#161921");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(72, 48, 46, 0, Math.PI * 2);
    ctx.fill();
  } else {
    const { positions, indices, colors } = entry.model;
    const p = unpack(positions, Int16Array),
      index = unpack(indices, Uint16Array),
      rgb = unpack(colors, Uint8Array);
    for (let i = 0; i < rgb.length; i++) {
      const c = rgb[i] / 255;
      rgb[i] = Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));
    }
    const [sx, sy, sz] = entry.scale ?? [1, 1, 1];
    const point = (i) => {
      const x = p[i * 3] * sx,
        y = p[i * 3 + 1] * sy,
        z = p[i * 3 + 2] * sz;
      return [x * 0.81 - z * 0.58, (x * 0.58 + z * 0.81) * 0.4 - y * 0.916, x * 0.58 + z * 0.81 + y * 0.44];
    };
    const triangles = [];
    let radius = 1;
    for (let i = 0; i < index.length; i += 3 * Math.ceil(index.length / 12000)) {
      const a = point(index[i]),
        b = point(index[i + 1]),
        c = point(index[i + 2]);
      for (const v of [a, b, c]) radius = Math.max(radius, Math.abs(v[0]) * 0.67, Math.abs(v[1]));
      triangles.push([a, b, c, index[i] * 3, a[2] + b[2] + c[2]]);
    }
    ctx.translate(72, 48);
    ctx.scale(44 / radius, 44 / radius);
    ctx.lineWidth = radius / 55;
    for (const [a, b, c, i] of triangles.sort((a, b) => a[4] - b[4])) {
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.lineTo(c[0], c[1]);
      ctx.closePath();
      ctx.fillStyle = ctx.strokeStyle = "rgb(" + rgb.slice(i, i + 3).join() + ")";
      ctx.fill();
      ctx.stroke();
    }
  }
  return canvas;
}

export function mountAssets({ getDraft, save, scene, getWasm, game, showGame, playing }) {
  const tray = el("section", "asset-tray");
  tray.setAttribute("aria-label", "Project assets");
  tray.hidden = true;
  tray.innerHTML = `
    <div class="asset-bar">
      <button data-home title="Project root" aria-label="Project root"></button>
      <button data-up title="Up one folder" aria-label="Up one folder"></button>
      <strong></strong>
      <button data-drawing aria-label="New drawing" title="New drawing"><span>New drawing</span></button>
      <button data-model aria-label="New model" title="New model"><span>New model</span></button>
      <button data-folder aria-label="New folder" title="New folder"><span>New folder</span></button>
      <button data-scene aria-label="New scene" title="New scene"><span>New scene</span></button>
      <button data-import aria-label="Import" title="Import"><span>Import</span></button><input hidden multiple type="file" aria-label="Asset files">
      <button data-script aria-label="Rust script" title="Rust script"></button>
      <button data-review aria-label="Review imports" title="Review imports"></button><input hidden multiple type="file" data-sources aria-label="Compare source files">
      <input type="search" placeholder="Search assets" aria-label="Search assets">
      <select aria-label="Filter assets"><option value="">All types</option></select>
      <button data-layout></button><span class="asset-size"></span>
      <button data-close title="Close assets" aria-label="Close assets"></button>
    </div>
    <form class="asset-create" hidden>
      <label><span></span><input required></label><button type="button">Cancel</button><button class="primary">Create</button>
    </form>
    <div class="asset-layout"><div class="asset-items"></div>
    <div class="asset-preview" hidden><canvas></canvas><small></small></div>
    <div class="asset-info" hidden>
      <input aria-label="Asset name" maxlength="64"><small></small>
      <div><button data-use></button><button data-reload aria-label="Reimport" title="Reimport"></button>
      <input hidden type="file" aria-label="Replacement file">
      <button data-remove title="Remove asset" aria-label="Remove asset"></button></div>
      <div class="art-actions" hidden><button data-edit-art></button><button data-export-art></button></div>
      <small data-requirement hidden></small>
      <button data-compatible hidden></button>
      <button data-map hidden>New tilemap</button>
      <select aria-label="Move to folder" title="Move to folder"></select>
      <section class="asset-references"></section>
    </div></div>`;
  document.querySelector("main").after(tray);
  const find = (q) => tray.querySelector(q);
  const list = find(".asset-items"),
    info = find(".asset-info"),
    name = info.querySelector("input"),
    search = find('[type="search"]'),
    input = find('[type="file"]');
  const use = find("[data-use]"),
    remove = find("[data-remove]");
  const sound = soundPreview(use);
  const addSound = el("button", "", "Add sound blocks");
  addSound.hidden = true;
  find("[data-map]").after(addSound);
  addSound.onclick = () => {
    try {
      const entry = entries.get(current);
      if (entry?.audio) edit((next) => addSoundBlocks(next, entry));
    } catch (e) {
      notice(e.message);
    }
  };
  const toggle = el("button", "tool", icon("folder-open"), "Assets");
  toggle.id = "assets-toggle";
  toggle.setAttribute("aria-label", "Assets");
  toggle.setAttribute("aria-expanded", "false");
  toggle.disabled = true;
  document.querySelector("#tray-tabs").prepend(toggle);
  const handle = el("div", "asset-resize");
  handle.setAttribute("role", "separator");
  handle.setAttribute("aria-label", "Asset tray height");
  handle.tabIndex = 0;
  tray.prepend(handle);
  const setHeight = (height) =>
    document.body.style.setProperty(
      "--tray-height",
      Math.min(innerHeight * 0.6, Math.max(138, height)) + "px",
    );
  handle.onpointerdown = (e) => {
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
  };
  handle.onpointermove = (e) => {
    if (handle.hasPointerCapture(e.pointerId)) setHeight(tray.getBoundingClientRect().bottom - e.clientY);
  };
  handle.ondblclick = () => document.body.style.removeProperty("--tray-height");
  handle.onkeydown = (e) => {
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      setHeight(tray.offsetHeight + (e.key === "ArrowUp" ? 16 : -16));
    }
  };
  let folder = "",
    three = false,
    selectedMap = false,
    savedAssets;
  const home = find("[data-home]"),
    up = find("[data-up]"),
    layout = find("[data-layout]"),
    filter = find(".asset-bar select"),
    move = find(".asset-info select"),
    reload = find("[data-reload]"),
    replacement = find('[aria-label="Replacement file"]'),
    create = find(".asset-create");
  const thumbnails = new Map();
  const opened = () => !tray.hidden;
  let current,
    entries,
    busy = false,
    editing = true;
  function display(value) {
    tray.hidden = !value;
    toggle.setAttribute("aria-expanded", String(value));
    if (value) refresh();
    else {
      sound.stop();
      endCreate();
    }
  }
  toggle.onclick = () => display(!opened());
  find("[data-close]").append(icon("x"));
  find("[data-close]").onclick = () => display(false);
  remove.append(icon("trash-2"));
  const browse = find("[data-import]");
  const script = find("[data-script]");
  script.append(icon("code"));
  script.onclick = openScriptDraft;
  const review = find("[data-review]");
  review.append(icon("refresh-cw"));
  mountReview(tray, {
    read: (file) => readFile(file, three, getWasm),
    getEntries: () => entries,
    getFolder: () => folder,
    edit,
    select: go,
  });
  browse.prepend(icon("file-up"));
  browse.onclick = () => input.click();
  function edit(update) {
    if (playing() || !editing) throw Error("Stop playback before editing assets.");
    const next = getDraft();
    update(next);
    const p = next.project;
    linkRigs(p);
    Object.assign(
      p.scenes.find((s) => s.id === p.active_scene),
      { actors: p.actors, world: p.world },
    );
    pruneModels(p);
    if (measure(p).bytes > projectBytes)
      throw Error("Project exceeds 128 MiB. Remove assets or use smaller files.");
    const saved = Object.values(library(p));
    if (Object.keys(library(p)).filter((k) => !k.startsWith("folder-")).length > 64)
      throw Error("The tray holds up to 64 imports. Remove unused assets first.");
    if (saved.reduce((sum, item) => sum + (item.pixels ? item.width * item.height : 0), 0) > totalArea)
      throw Error("Images exceed 32 megapixels. Remove unused images or import smaller files.");
    validateModels(p);
    save(next);
  }
  const drawingButton = find("[data-drawing]");
  const modelButton = find("[data-model]");
  const editArt = find("[data-edit-art]");
  const exportArt = find("[data-export-art]");
  exportArt.onclick = async () => {
    const item = entries.get(current);
    if (!item) return;
    try {
      const { downloadArt } = await import("./art-file.js");
      await downloadArt(item, item.pixels ? spriteCanvas(item) : null);
    } catch (error) {
      notice(error.message);
    }
  };
  drawingButton.prepend(icon("paintbrush"));
  modelButton.prepend(icon("box"));
  drawingButton.onclick = () => newArt(false);
  modelButton.onclick = () => newArt(true);
  editArt.onclick = () => {
    const item = entries.get(current);
    if (item) newArt(!!item.builder, item);
  };

  async function newArt(model = false, item, target) {
    if (busy || playing() || !editing) return;
    if (!item && !target) display(true);
    const destination = item ? (item.folder ?? "") : folder === "scenes" ? "" : folder;
    const projectId = getDraft().project.id;
    const source = item?.builder ?? item?.drawing;
    const name = item?.name ?? target?.name ?? (model ? "Model" : "Drawing");
    function commit({ name, source, canvas, model, scale }) {
      // Saving refreshes the tray and replaces the asset ID.
      const selected = !item || current === item.id;
      const id = key(model ? "mesh" : "image");
      const data = { name: name.trim() };
      let changed = "";
      let location = destination;
      if (model) Object.assign(data, { scale, builder: source });
      else {
        const { width, height } = canvas;
        const rgba = canvas.getContext("2d").getImageData(0, 0, width, height).data;
        Object.assign(data, { width, height, pixels: imagePixels(rgba, width, height), drawing: source });
      }
      edit((draft) => {
        const { project } = draft;
        if (project.id !== projectId) throw Error("Project changed: open the original project to edit its assets.");
        const saved = library(project, true);
        if (location && !saved[location]) {
          location = "";
          changed = "Folder removed";
        }
        if (item && (!saved[item.id] || saved[item.id].name !== item.name || (saved[item.id].folder ?? "") !== destination))
          changed = "Asset changed";
        if (item && !changed) {
          // A fresh ID invalidates both renderers and remaps every scene in one undo step.
          reimport(project, item, { id, data, model });
          data.name = name.trim();
        } else {
          if (location) data.folder = location;
          saved[id] = data;
          if (model) {
            if (project.plugin_resources[0]?.type_id !== meshRecord.type_id)
              project.plugin_resources.unshift({ ...meshRecord, payload: {} });
            project.plugin_resources[0].payload[id] = model;
          }
          if (target) {
            const actor = project.actors.find((a) => a.id === target.actor);
            if (
              project.active_scene !== target.scene ||
              draft.selected_actor !== target.actor ||
              !actor ||
              get(actor, "Terrain") ||
              JSON.stringify(get(actor, "Look")?.visual) !== target.before
            ) changed = "Actor changed";
            else applyAsset(draft, { id, model, ...data });
          }
        }
      });
      if (!item || changed) {
        search.value = filter.value = "";
        folder = location;
      }
      if (selected || changed) current = id;
      refresh();
      if (changed) notice(changed + ": find your new copy in Assets.");
      if (opened()) list.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
    }
    try {
      if (model) {
        const { openModelBuilder } = await import("./model-builder.js");
        await openModelBuilder({ name, source, save: commit, useOnActor: !!target });
      } else {
        const { openDrawing } = await import("./drawing.js");
        const background = item && !source ? spriteCanvas(item) : undefined;
        await openDrawing({ name, source, background, save: commit, useOnActor: !!target });
      }
    } catch (error) {
      notice(error.message);
    }
  }

  async function importFiles(files, replacing) {
    if (!files.length || busy) return;
    busy = review.disabled = browse.disabled = true;
    try {
      if (files.length > 16) throw Error("Import up to 16 files at once.");
      const destination = folder === "scenes" ? "" : folder;
      const items = [];
      const { project } = getDraft();
      const saved = library(project);
      const bytes = (value) => new TextEncoder().encode(JSON.stringify(value)).length;
      const budget = {
        bytes:
          projectBytes - measure(project).bytes + (saved[replacing] ? bytes(saved[replacing]) : 0) - 4096,
        area:
          totalArea -
          Object.entries(saved).reduce(
            (sum, [id, v]) => sum + (v.pixels && id !== replacing ? v.width * v.height : 0),
            0,
          ),
      };
      for (const file of files) {
        const item = await readFile(file, three, getWasm, budget);
        items.push(item);
        budget.bytes -= bytes(item) + 256;
        if (item.data.pixels) budget.area -= item.data.width * item.data.height;
      }
      if (!opened() || playing()) return;
      search.value = filter.value = "";
      edit(({ project }) => {
        if (replacing) {
          const item = entries.get(replacing);
          if (!item) throw Error("Select the asset again.");
          reimport(project, item, items[0]);
          current = items[0].id;
          folder = item.folder ?? "";
          return;
        }
        folder = destination;
        if (folder && !entries.has(folder)) throw Error("Folder removed. Select a folder and try again.");
        for (const { id, data, model } of items) {
          if (model) {
            project.plugin_resources ??= [];
            if (project.plugin_resources[0]?.type_id !== meshRecord.type_id)
              project.plugin_resources.unshift({ ...meshRecord, payload: {} });
            project.plugin_resources[0].payload[id] = model;
          }
          if (folder) data.folder = folder;
          library(project, true)[id] = data;
          current = id;
        }
      });
      list.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
    } catch (e) {
      notice(e.message ?? String(e));
      refresh();
    } finally {
      busy = false;
      drawingButton.disabled = modelButton.disabled = review.disabled = browse.disabled = folder === "scenes";
    }
  }
  input.onchange = () => {
    const files = [...input.files];
    input.value = "";
    importFiles(files);
  };
  tray.ondragover = (e) => {
    if (e.dataTransfer.types.includes("Files")) e.preventDefault();
  };
  tray.ondrop = (e) => {
    e.preventDefault();
    importFiles([...e.dataTransfer.files]);
  };
  async function apply(id, target) {
    try {
      const entry = inventory(getDraft().project).get(id);
      if (!entry || playing()) return;
      if (entry.audio) return sound.toggle(entry);
      if (entry.directory) return go(id);
      if (entry.scene) {
        if (!entry.active) scene({ action: "open", id: entry.scene });
        return;
      }
      if (entry.colors) {
        await showGame(true);
        await game().loadPalette(entry);
      } else {
        edit((next) => applyAsset(next, entry, target));
        if (entry.pixels || entry.rig || entry.prefab || entry.environment || entry.material || entry.builder)
          await showGame(true);
      }
    } catch (e) {
      notice(e.message ?? String(e));
    }
  }
  const stage = document.querySelector("#stage");
  stage.addEventListener("dragover", (e) => {
    if (e.dataTransfer.types.includes(type)) e.preventDefault();
  });
  stage.addEventListener("drop", (e) => {
    const id = e.dataTransfer.getData(type);
    if (!entries?.has(id)) return;
    e.preventDefault();
    const target = game()?.actorAt(e);
    if (
      e.target.tagName === "CANVAS" &&
      !target &&
      !entries.get(id).colors &&
      !entries.get(id).prefab &&
      !entries.get(id).environment
    )
      return notice("Drop onto an actor to apply this asset.");
    apply(id, target);
  });
  const newMap = find("[data-map]");
  newMap.onclick = async () => {
    try {
      const image = entries.get(current);
      if (!image?.pixels) return;
      newMap.disabled = true;
      newMap.textContent = "Loading brushes…";
      await getWasm();
      if (!opened() || current !== image.id || !entries.has(current)) return;
      edit((next) => addTilemap(next, image));
      display(false);
      await showGame(true);
    } catch (e) {
      notice(e.message);
    } finally {
      newMap.disabled = false;
      newMap.textContent = "New tilemap";
    }
  };
  use.onclick = () => apply(current);
  reload.append(icon("refresh-cw"));
  reload.onclick = () => {
    replacement.dataset.id = current;
    replacement.click();
  };
  replacement.onchange = () => {
    importFiles([...replacement.files], replacement.dataset.id);
    replacement.value = "";
  };
  name.onkeydown = (e) => {
    if (e.key === "Enter") name.blur();
  };
  name.onchange = () => {
    try {
      const value = name.value.trim();
      if (!value || /[\\/\x00-\x1f]/.test(value)) throw Error("Enter a name without slashes.");
      const item = entries.get(current);
      if (item.scene) return scene({ action: "rename", id: item.scene, name: value });
      if (item.directory) checkFolder(entries, value, item.folder ?? "", current);
      edit(({ project }) => {
        const saved = library(project, true);
        saved[current] ??= { scale: entries.get(current).scale };
        if (item.audio) renameSound(project, item.name, value);
        saved[current].name = value;
      });
    } catch (e) {
      notice(e.message);
      refresh();
    }
  };
  remove.onclick = () => {
    try {
      edit(({ project }) => {
        if (inventory(project).get(current).uses)
          throw Error("Replace this asset on its actors before removing it.");
        const assets = library(project);
        delete assets[current];
        if (!Object.keys(assets).length)
          project.plugin_resources = project.plugin_resources.filter(
            (r) => r.type_id !== libraryRecord.type_id,
          );
      });
    } catch (e) {
      notice(e.message);
    }
  };
  function go(id, selectId) {
    folder = id;
    current = selectId;
    list.scrollTop = 0;
    search.value = filter.value = "";
    render();
  }
  function relocate(id, to) {
    try {
      if ((entries.get(id)?.folder ?? "") === to) return;
      edit(({ project }) => moveAsset(project, entries, id, to));
    } catch (e) {
      notice(e.message);
      select(current);
    }
  }
  function dropTarget(node, destination) {
    node.ondragover = (e) => {
      if (!e.dataTransfer.types.includes(type)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "move";
      node.classList.add("drop");
    };
    node.ondragleave = () => node.classList.remove("drop");
    node.ondrop = (e) => {
      node.classList.remove("drop");
      const id = e.dataTransfer.getData(type);
      if (!entries.has(id)) return;
      e.stopPropagation();
      e.preventDefault();
      relocate(id, destination());
    };
  }
  home.append(icon("folder-open"));
  home.onclick = () => go("");
  up.append(icon("chevron-left"));
  const parent = () => entries.get(folder)?.folder ?? "";
  up.onclick = () => go(parent(), folder);
  dropTarget(home, () => "");
  dropTarget(up, parent);
  move.onchange = () => relocate(current, move.value);
  function setLayout(rows) {
    list.classList.toggle("asset-rows", rows);
    layout.replaceChildren(icon(rows ? "layout-grid" : "layout-panel-left"));
    layout.title = rows ? "Grid view" : "List view";
    layout.setAttribute("aria-label", layout.title);
  }
  setLayout(false);
  layout.onclick = () => setLayout(!list.classList.contains("asset-rows"));
  const folderButton = find("[data-folder]"),
    sceneButton = find("[data-scene]");
  folderButton.prepend(icon("plus"));
  sceneButton.prepend(icon("layout-panel-left"));
  const bar = find(".asset-bar"),
    field = create.querySelector("input");
  const mode = modePicker();
  create.querySelector("label").after(mode);
  function endCreate() {
    bar.hidden = false;
    create.hidden = true;
  }
  function startCreate(isScene, forAsset) {
    bar.hidden = true;
    create.hidden = false;
    create.querySelector("span").textContent = isScene ? "Scene name" : "Folder name";
    mode.hidden = !isScene;
    mode.value = (forAsset ? assetMode(forAsset) === "ThreeD" : three) ? "3d" : "2d";
    field.maxLength = isScene ? 100 : 64;
    field.value = "";
    field.focus();
    create.onsubmit = (e) => {
      e.preventDefault();
      try {
        const value = field.value.trim();
        if (isScene) {
          scene({ action: "create", name: value, mode: sceneMode(mode) });
          if (forAsset) go(forAsset.folder ?? "", forAsset.id);
          else go("scenes", "scene-" + getDraft().project.active_scene);
        } else {
          checkFolder(entries, value, folder);
          search.value = filter.value = "";
          edit(({ project }) => {
            current = key("folder");
            library(project, true)[current] = { name: value, ...(folder ? { folder } : {}) };
          });
        }
        endCreate();
      } catch (e) {
        notice(e.message ?? String(e));
      }
    };
  }
  folderButton.onclick = () => startCreate(false);
  sceneButton.onclick = () => startCreate(true);
  create.querySelector("button").onclick = endCreate;
  tray.onkeydown = (e) => {
    if (e.key === "Escape") {
      if (!create.hidden) endCreate();
      else if (search.value || filter.value) go(folder);
      else display(false);
    } else if (e.key === "F2" && !info.hidden && !name.readOnly) {
      e.preventDefault();
      name.focus();
      name.select();
    }
  };
  const pathText = (id) =>
    folderPath(entries, id)
      .map((d) => d.name)
      .join(" / ");
  const movable = (item) => !item.protected && !item.id.startsWith("material-") && !item.scene;
  function detail(item) {
    if (item.directory) return (item.uses ?? 0) + (item.uses === 1 ? " item" : " items");
    if (item.scene)
      return (
        modeLabel(item.mode) +
        " / " +
        item.count +
        (item.count === 1 ? " actor" : " actors") +
        (item.active ? " (open)" : "")
      );
    if (item.audio) return audioDuration(item);
    if (item.rig) return "2D / " + item.clips.length + " clips";
    if (item.colors) return item.colors.length + " colors";
    if (item.pixels) return item.width + " × " + item.height;
    if (item.model) return "3D / " + item.model.indices.reduce((n, s) => n + s.length, 0) / 12 + " triangles";
    if (assetMode(item)) return modeLabel(assetMode(item));
    return "";
  }
  function select(id) {
    current = id;
    const item = entries.get(id);
    info.hidden = !item;
    addSound.hidden = !item?.audio;
    sound.select(item);
    const panel = find(".asset-preview");
    const source = thumbnails.get(id)?.canvas;
    panel.hidden = source?.tagName !== "CANVAS";
    if (!item) return;
    if (!panel.hidden && panel.source !== source) {
      panel.source = source;
      const canvas = panel.querySelector("canvas");
      canvas.width = source.width;
      canvas.height = source.height;
      canvas.getContext("2d").drawImage(source, 0, 0);
      const bytes = new TextEncoder().encode(
        JSON.stringify(item.model ?? item.material ?? savedAssets[item.id]),
      ).length;
      panel.querySelector("small").textContent =
        bytes < 1024 ? bytes + " bytes" : (bytes / 1024).toFixed(1) + " KiB";
    }
    for (const tile of list.children) tile.setAttribute("aria-pressed", String(tile.dataset.id === id));
    name.value = item.name;
    name.maxLength = item.scene ? 100 : 64;
    name.readOnly = !!(item.id.startsWith("material-") || item.protected);
    info.querySelector("small").textContent = [item.kind, detail(item)].filter(Boolean).join("  /  ");
    editArt.parentElement.hidden = !(item.pixels || item.builder);
    exportArt.hidden = !(item.drawing || item.builder);
    exportArt.textContent = item.builder ? "Save GLB" : "Save PNG";
    exportArt.title = "Download with editable " + (item.builder ? "parts" : "shapes");
    editArt.textContent = item.builder ? "Edit model" : item.drawing ? "Edit drawing" : "Draw on image";
    newMap.hidden = !item.pixels;
    if (!item.audio)
      use.textContent = item.prefab
        ? "Place prefab"
        : item.environment
          ? "Apply to scene"
          : item.directory
            ? "Open folder"
            : item.scene
              ? "Open scene"
              : item.colors
                ? "Load palette"
                : "Apply to actor";
    const reason = sceneRequirement(item, three ? "ThreeD" : "TwoD");
    use.title =
      reason || (three && item.pixels && !selectedMap ? "Select a tilemap or use New tilemap." : "");
    use.disabled = !!item.active || !!use.title;
    const message = find("[data-requirement]");
    message.hidden = !use.title;
    message.textContent = use.title;
    const compatible = find("[data-compatible]");
    compatible.hidden = true;
    if (reason) {
      const required = assetMode(item);
      const scene = [...entries.values()].find((entry) => entry.scene && entry.mode === required);
      compatible.hidden = !scene && sceneButton.disabled;
      compatible.textContent = scene ? "Open " + scene.name : "New " + modeLabel(required) + " scene";
      compatible.onclick = () => scene ? apply(scene.id) : startCreate(true, item);
    }
    reload.hidden = !(item.pixels || item.audio || item.colors || item.kind === "Model");
    replacement.accept = item.audio
      ? audioTypes
      : item.pixels
        ? ".png,.jpg,.jpeg,.webp"
        : item.colors
          ? ".gpl"
          : ".obj,.glb";
    remove.hidden = !movable(item);
    remove.disabled = !!item.uses;
    remove.title = item.uses
      ? item.directory
        ? "Move contents first"
        : "In use in this project"
      : "Remove asset";
    const folders = [...entries.values()].filter(
      (d) => d.directory && !d.protected && !folderPath(entries, d.id).includes(item),
    );
    move.hidden = !movable(item) || (!folders.length && !item.folder);
    if (!move.hidden) {
      move.replaceChildren(
        new Option("Project root", ""),
        ...folders.map((d) => new Option(pathText(d.id), d.id)),
      );
      move.value = item.folder ?? "";
    }
    const refs = find(".asset-references");
    refs.replaceChildren();
    if (item.rig) {
      const missing = Object.keys(item.images).filter((k) => !item.images[k]);
      if (missing.length) refs.append(el("small", "", "Missing images: " + missing.join(", ")));
    }
    if (item.model?.clips.length)
      refs.append(el("small", "", "Clips: " + item.model.clips.map((c) => c.name).join(", ")));
    if (item.refs?.length) {
      refs.append(el("small", "", "Used by"));
      for (const ref of item.refs) {
        const jump = el("button", "", ref.label);
        jump.title = ref.label;
        jump.onclick = async () => {
          try {
            if (!ref.asset && !ref.scene) return;
            if (ref.asset) return go(entries.get(ref.asset).folder ?? "", ref.asset);
            if (ref.scene !== getDraft().project.active_scene) scene({ action: "open", id: ref.scene });
            const next = getDraft();
            if (ref.actor && next.selected_actor !== ref.actor) {
              next.selected_actor = ref.actor;
              save(next);
            }
            await showGame(true);
          } catch (e) {
            notice(e.message ?? String(e));
          }
        };
        refs.append(jump);
      }
    }
  }
  function refresh() {
    if (!opened()) return;
    const { project, selected_actor } = getDraft();
    entries = inventory(project);
    savedAssets = library(project);
    selectedMap = !!project.actors
      .find((a) => a.id === selected_actor)
      ?.components.some((c) => c.visual?.tilemap);
    if (!entries.has(folder)) folder = "";
    for (const id of thumbnails.keys()) if (!entries.has(id)) thumbnails.delete(id);
    three = project.world.mode === "ThreeD";
    input.accept =
      audioTypes + ",.png,.jpg,.jpeg,.webp,.gpl,.obj,.glb," + (three ? ".blockmaterial" : ".json");
    tray.inert = playing();
    if (tray.inert) sound.stop();
    const bytes = measure(project).bytes;
    find(".asset-size").textContent =
      (bytes < 1024 * 1024 ? Math.ceil(bytes / 1024) + " KiB" : (bytes / (1024 * 1024)).toFixed(1) + " MiB") +
      " / " +
      projectBytes / (1024 * 1024) +
      " MiB";
    const selected = filter.value;
    filter.replaceChildren(
      new Option("All types", ""),
      ...[...new Set([...entries.values()].map((i) => i.kind))].sort().map((k) => new Option(k, k)),
    );
    filter.value = selected;
    if (filter.selectedIndex < 0) filter.selectedIndex = 0;
    sceneButton.disabled = project.scenes.length >= 16;
    render();
  }
  function render() {
    const q = search.value.trim().toLowerCase();
    const global = !!(q || filter.value);
    const tiles = [];
    up.hidden = !folder;
    folderButton.disabled = folder === "scenes";
    drawingButton.disabled = modelButton.disabled = folder === "scenes" || busy;
    review.disabled = browse.disabled = busy || folder === "scenes";
    for (const item of entries.values()) {
      if (!global && (item.folder ?? "") !== folder) continue;
      if (filter.value && item.kind !== filter.value) continue;
      if (q && !(item.name + " " + item.kind).toLowerCase().includes(q)) continue;
      const fingerprint = item.environment
        ? JSON.stringify(item.environment.sky) + item.environment.background
        : item.rig
          ? JSON.stringify(item.images)
          : (item.color ?? item.scale?.join());
      if (!thumbnails.has(item.id) || thumbnails.get(item.id).fingerprint !== fingerprint)
        thumbnails.set(item.id, { fingerprint, canvas: preview(item, entries) });
      const tile = el(
        "button",
        "asset-item",
        thumbnails.get(item.id).canvas,
        el("span", "", item.name),
        el("small", "", item.kind),
        el("small", "", detail(item)),
      );
      tile.setAttribute("aria-label", item.name);
      tile.title = [pathText(item.folder), item.name + " (" + item.kind + ")"].filter(Boolean).join(" / ");
      tile.draggable = !item.protected && !item.scene;
      tile.dataset.id = item.id;
      tile.onclick = () => select(item.id);
      tile.ondblclick = () => apply(item.id);
      tile.onkeydown = (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          apply(item.id);
        }
      };
      tile.ondragstart = (e) => {
        select(item.id);
        e.dataTransfer.setData(type, item.id);
        e.dataTransfer.effectAllowed = "copyMove";
      };
      if (item.directory && !item.protected) dropTarget(tile, () => item.id);
      tiles.push(tile);
    }
    const location = find(".asset-bar strong");
    location.textContent = global
      ? tiles.length + (tiles.length === 1 ? " result" : " results")
      : pathText(folder) || "Assets";
    location.title = location.textContent;
    list.replaceChildren(...tiles);
    select(tiles.some((t) => t.dataset.id === current) ? current : tiles[0]?.dataset.id);
    if (!tiles.length)
      list.append(
        el(
          "p",
          "dim",
          global
            ? "No matching assets."
            : three
              ? "Drop images, OBJ, GLB or GPL files here."
              : "Drop images, OBJ, GLB, Spine or DragonBones JSON, or GPL files here.",
        ),
      );
  }
  filter.onchange = search.oninput = render;
  return {
    refresh,
    display,
    newArt,
    reveal(id) {
      if (playing() || !editing) return notice("Playback active: stop the game before opening Assets.");
      display(true);
      const item = entries.get(id);
      if (!item) return notice("Missing asset: import the file and apply it to the actor again.");
      go(item.folder ?? "", id);
      list.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
    },
    editArt(id, actorId) {
      const { project, selected_actor } = getDraft();
      if (!id) {
        const actor = project.actors.find((a) => a.id === actorId);
        if (!actor || actorId !== selected_actor) return notice("Actor changed: select it again in the scene.");
        return newArt(project.world.mode === "ThreeD", undefined, {
          actor: actorId, scene: project.active_scene, name: actor.name.slice(0, 64),
          before: JSON.stringify(get(actor, "Look")?.visual),
        });
      }
      const item = inventory(project).get(id);
      if (item?.pixels || item?.builder) return newArt(!!item.builder, item);
    },
    update(ready, enabled) {
      toggle.disabled = !ready;
      editing = enabled;
      if (!enabled && opened()) display(false);
    },
  };
}
