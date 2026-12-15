import { addTilemap } from "./tilemap.js";
import { icon } from "./icons.js";
import { element as el, notice } from "./ui.js";
import {
  library,
  libraryRecord,
  meshRecord,
  pack,
  unpack,
  pruneModels,
  validateModels,
} from "./model-data.js";
import { spriteCanvas } from "./clips.js";

const get = (actor, type) => actor.components.find((c) => c.component === type);
const key = (kind) => kind + "-" + crypto.randomUUID().replaceAll("-", "");
const type = "application/x-blockloom-asset";

export function inventory(project) {
  const saved = library(project);
  const entries = new Map();
  const meshes = project.plugin_resources?.find((r) => r.type_id === meshRecord.type_id)?.payload ?? {};
  for (const [id, data] of Object.entries(saved)) {
    entries.set(id, {
      id,
      ...data,
      kind: data.colors ? "Palette" : data.pixels ? "Image" : "Model",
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
  const materials = new Set();
  for (const scene of project.scenes)
    for (const a of scene.actors) {
      const visual = get(a, "Look").visual;
      const entry = entries.get(visual.tilemap?.tileset ?? visual.path);
      if (entry) {
        if (!entry.uses && !saved[entry.id]) Object.assign(entry, { name: a.name, scale: visual.scale });
        entry.uses++;
      }
      const material = get(a, "Material");
      if (!material || (!visual.color && !visual.tint)) continue;
      const color = visual.color ?? visual.tint;
      const hash = JSON.stringify([material, color]);
      if (materials.has(hash)) continue;
      materials.add(hash);
      const id = "material-" + a.id;
      entries.set(id, { id, kind: "Material", name: a.name, color, material });
    }
  return entries;
}

export function applyAsset(draft, entry, target = draft.selected_actor) {
  const actor = draft.project.actors.find((a) => a.id === target);
  if (!actor) throw Error("Select an actor first.");
  if (get(actor, "Terrain")) throw Error("Choose an actor without terrain.");
  const look = get(actor, "Look");
  if (entry.material) {
    if (look.visual.shape === "Image") throw Error("Select a 3D actor first.");
    actor.components = actor.components.filter((c) => c.component !== "Material");
    actor.components.push(structuredClone(entry.material));
    look.visual[look.visual.shape === "Model" ? "tint" : "color"] = entry.color;
  } else if (entry.model) {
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
    } else if (look.visual.path !== entry.id) {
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

async function readFile(file, threeD, wasm) {
  if (file.size > 8 * 1024 * 1024) throw Error("Choose a file under 8 MiB.");
  const name =
    file.name
      .replace(/\.[^.]+$/, "")
      .replace(/[\x00-\x1f\\/]/g, " ")
      .trim()
      .slice(0, 64) || "Untitled";
  if (/\.gpl$/i.test(file.name)) {
    if (file.size > 128 * 1024) throw Error("Choose a palette under 128 KiB.");
    const listing = JSON.parse((await wasm()).import_palette(await file.text()));
    return { id: key("palette"), data: { name, colors: listing.colors.map((c) => c.hex) } };
  }
  if (threeD && /\.(obj|glb)$/i.test(file.name)) {
    const { importGeometry } = await import("./renderer3d.js");
    const { model, scale } = await importGeometry(file.name, await file.arrayBuffer());
    return { id: key("mesh"), data: { name, scale }, model };
  }
  if (threeD || !/\.(png|jpg|jpeg|webp)$/i.test(file.name))
    throw Error(threeD ? "Choose an OBJ, GLB or GPL file." : "Choose a PNG, JPEG, WebP or GPL file.");
  const image = await createImageBitmap(file);
  try {
    const { width, height } = image;
    if (Math.max(width, height) > 1024 || width * height > 262144)
      throw Error("Use a smaller image, up to 512 × 512 pixels or an equivalent strip.");
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0);
    return {
      id: key("image"),
      data: { name, width, height, pixels: pack(ctx.getImageData(0, 0, width, height).data) },
    };
  } finally {
    image.close();
  }
}

// A bounded isometric thumbnail avoids creating a second GPU device per asset.
function preview(entry) {
  if (entry.pixels) return spriteCanvas(entry);
  const canvas = el("canvas");
  canvas.width = 144;
  canvas.height = 96;
  const ctx = canvas.getContext("2d");
  if (entry.colors) {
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

export function mountAssets({ getDraft, save, getWasm, game, showGame, playing }) {
  const tray = el("section", "asset-tray");
  tray.setAttribute("aria-label", "Project assets");
  tray.hidden = true;
  tray.innerHTML = `
    <div class="asset-bar">
      <strong>Assets</strong>
      <button data-import>Import</button><input hidden multiple type="file" aria-label="Asset files">
      <input type="search" placeholder="Search assets" aria-label="Search assets">
      <span class="asset-size"></span>
      <button data-close title="Close assets" aria-label="Close assets"></button>
    </div>
    <div class="asset-layout"><div class="asset-items"></div><div class="asset-info" hidden>
      <input aria-label="Asset name" maxlength="64"><small></small>
      <div><button data-use></button><button data-remove title="Remove asset" aria-label="Remove asset"></button></div>
    <button data-map hidden>New tilemap</button>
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
  const toggle = el("button", "tool", icon("folder-open"), "Assets");
  toggle.id = "assets-toggle";
  toggle.setAttribute("aria-label", "Assets");
  toggle.setAttribute("aria-expanded", "false");
  toggle.disabled = true;
  document.querySelector("#pane-tools").append(toggle);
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
    if (handle.hasPointerCapture(e.pointerId)) setHeight(innerHeight - e.clientY);
  };
  handle.ondblclick = () => document.body.style.removeProperty("--tray-height");
  handle.onkeydown = (e) => {
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      setHeight(tray.offsetHeight + (e.key === "ArrowUp" ? 16 : -16));
    }
  };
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
  }
  toggle.onclick = () => display(!opened());
  find("[data-close]").append(icon("x"));
  find("[data-close]").onclick = () => display(false);
  remove.append(icon("trash-2"));
  const browse = find("[data-import]");
  browse.prepend(icon("file-up"));
  browse.onclick = () => input.click();
  function edit(update) {
    if (playing() || !editing) throw Error("Stop playback before editing assets.");
    const next = getDraft();
    update(next);
    const p = next.project;
    p.scenes.find((s) => s.id === p.active_scene).actors = p.actors;
    pruneModels(p);
    if (new TextEncoder().encode(JSON.stringify(p)).length > 2097152)
      throw Error("Project exceeds 2 MiB. Remove assets or use smaller files.");
    const saved = Object.values(library(p));
    if (saved.length > 64) throw Error("The tray holds up to 64 imports. Remove unused assets first.");
    if (saved.reduce((sum, item) => sum + (item.pixels ? item.width * item.height : 0), 0) > 262144)
      throw Error("The image budget is 262,144 pixels. Remove unused images or import smaller files.");
    validateModels(p);
    save(next);
  }
  async function importFiles(files) {
    if (!files.length || busy) return;
    busy = browse.disabled = true;
    try {
      if (files.length > 16) throw Error("Import up to 16 files at once.");
      const three = getDraft().project.world.mode === "ThreeD";
      const items = [];
      for (const file of files) items.push(await readFile(file, three, getWasm));
      search.value = "";
      edit(({ project }) => {
        for (const { id, data, model } of items) {
          if (model) {
            project.plugin_resources ??= [];
            if (project.plugin_resources[0]?.type_id !== meshRecord.type_id)
              project.plugin_resources.unshift({ ...meshRecord, payload: {} });
            project.plugin_resources[0].payload[id] = model;
          }
          library(project, true)[id] = data;
          current = id;
        }
      });
      list.lastElementChild?.scrollIntoView({ block: "nearest" });
    } catch (e) {
      notice(e.message ?? String(e));
    } finally {
      busy = browse.disabled = false;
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
      if (entry.colors) {
        await showGame(true);
        await game().loadPalette(entry);
      } else {
        edit((next) => applyAsset(next, entry, target));
        if (entry.pixels) await showGame(true);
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
    if (e.target.tagName === "CANVAS" && !target && !entries.get(id).colors)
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
  name.onkeydown = (e) => {
    if (e.key === "Enter") name.blur();
  };
  name.onchange = () => {
    try {
      const value = name.value.trim();
      if (!value || /[\\/\x00-\x1f]/.test(value)) throw Error("Enter a name without slashes.");
      edit(({ project }) => {
        const saved = library(project, true);
        saved[current] ??= { scale: entries.get(current).scale };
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
  function select(id) {
    current = id;
    const item = entries.get(id);
    info.hidden = !item;
    if (!item) return;
    for (const tile of list.children) tile.setAttribute("aria-pressed", String(tile.dataset.id === id));
    name.value = item.name;
    name.readOnly = !!item.material;
    const detail = item.colors
      ? item.colors.length + " colors"
      : item.pixels
        ? item.width + " × " + item.height
        : item.model
          ? item.uses + " in use"
          : "";
    info.querySelector("small").textContent = [item.kind, detail].filter(Boolean).join("  /  ");
    newMap.hidden = !item.pixels;
    use.textContent = item.colors ? "Load palette" : "Apply to actor";
    remove.hidden = !!item.material;
    remove.disabled = !!item.uses;
    remove.title = item.uses ? "In use by an actor" : "Remove asset";
  }
  function refresh() {
    if (!opened()) return;
    const { project } = getDraft();
    entries = inventory(project);
    for (const id of thumbnails.keys()) if (!entries.has(id)) thumbnails.delete(id);
    const three = project.world.mode === "ThreeD";
    input.accept = three ? ".obj,.glb,.gpl" : ".png,.jpg,.jpeg,.webp,.gpl";
    tray.inert = playing();
    find(".asset-size").textContent =
      Math.ceil(new TextEncoder().encode(JSON.stringify(project)).length / 1024) + " / 2048 KiB";
    render();
  }
  function render() {
    const q = search.value.trim().toLowerCase();
    const tiles = [];
    for (const item of entries.values()) {
      if (!(item.name + " " + item.kind).toLowerCase().includes(q)) continue;
      // Imported pixels and meshes have immutable ids. Only material colors
      // and the display scale of an existing mesh can change in place.
      const fingerprint = item.color ?? item.scale?.join();
      if (!thumbnails.has(item.id) || thumbnails.get(item.id).fingerprint !== fingerprint)
        thumbnails.set(item.id, { fingerprint, canvas: preview(item) });
      const tile = el("button", "asset-item", thumbnails.get(item.id).canvas, el("span", "", item.name));
      tile.title = item.name + " (" + item.kind + ")";
      tile.draggable = true;
      tile.dataset.id = item.id;
      tile.onclick = () => select(item.id);
      tile.ondblclick = () => apply(item.id);
      tile.ondragstart = (e) => {
        select(item.id);
        e.dataTransfer.setData(type, item.id);
        e.dataTransfer.effectAllowed = "copy";
      };
      tiles.push(tile);
    }
    list.replaceChildren(...tiles);
    select(tiles.some((t) => t.dataset.id === current) ? current : tiles[0]?.dataset.id);
    if (!tiles.length)
      list.append(
        el(
          "p",
          "dim",
          q
            ? "No matching assets."
            : "Drop " +
                (input.accept.includes(".obj") ? "OBJ, GLB or GPL" : "PNG, JPEG, WebP or GPL") +
                " files here.",
        ),
      );
  }
  search.oninput = render;
  return {
    refresh,
    update(ready, enabled) {
      toggle.disabled = !ready;
      editing = enabled;
      if (!enabled && opened()) display(false);
    },
  };
}
