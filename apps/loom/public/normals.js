import { measure } from "./media.js";
import { library, imagePixels, unpack } from "./model-data.js";
import { imageArea, imageEdge, totalArea, projectBytes } from "./limits.js";

const material = (actor) => actor.components.find((c) => c.component === "Material")?.material;

export function addNormal(project, sourceId, rgba) {
  const entries = library(project);
  const source = entries[sourceId];
  if (!source?.pixels) throw Error("Select a height image in Assets.");
  const { width, height, folder } = source;
  if (
    ![width, height].every((n) => Number.isInteger(n) && n >= 1 && n <= imageEdge) ||
    width * height > imageArea
  )
    throw Error("Choose an image up to 8,192 pixels per side and 16,777,216 pixels in total.");
  const files = Object.entries(entries).filter(([id]) => !id.startsWith("folder-"));
  if (files.length >= 64) throw Error("The tray holds 64 imports. Remove an unused asset before baking.");
  const used = files.reduce((sum, [, f]) => sum + (f.pixels ? f.width * f.height : 0), 0);
  if (used + width * height > totalArea)
    throw Error(
      "This bake exceeds 33,554,432 pixels across the project. Choose a smaller height image or remove another image.",
    );
  const pixels = typeof rgba === "function" ? rgba() : rgba;
  if (pixels.length !== width * height * 4)
    throw Error("Invalid normal map. Select a height image in Assets.");
  const names = new Set(files.filter(([, f]) => f.folder === folder).map(([, f]) => f.name.toLowerCase()));
  let name;
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? "_n" : "_n_" + i;
    name = source.name.slice(0, 64 - suffix.length) + suffix;
    if (!names.has(name.toLowerCase())) break;
  }
  const id = "image-" + crypto.randomUUID().replaceAll("-", "");
  entries[id] = { name, width, height, pixels: imagePixels(pixels, width, height) };
  if (folder) entries[id].folder = folder;
  if (measure(project).bytes > projectBytes) {
    delete entries[id];
    throw Error("Project exceeds 128 MiB. Choose a smaller height image.");
  }
  return id;
}

function imageOptions(entries) {
  const options = [];
  for (const [id, item] of Object.entries(entries)) {
    if (!item.pixels) continue;
    let name = item.name;
    let folder = item.folder;
    for (let n = 0; n < 64 && entries[folder]; n++) {
      name = entries[folder].name + "/" + name;
      folder = entries[folder].folder;
    }
    options.push([name, id]);
  }
  return options;
}

export function mountNormals(anchor, { threeD, selected, getDraft, change, report, getWasm }) {
  const panel = document.createElement("fieldset");
  panel.className = "normal-tools";
  panel.innerHTML = `
    <details class="game-wide">
      <summary>Normal map</summary>
      <label>Normal texture<select data-texture></select></label>
      <small data-hint></small>
      <label>Height image<select data-height></select></label>
      <label>Bump strength<input type="number" value="4" step="any" min="0" max="32" required></label>
      <div><button type="button" data-preview>Preview</button><button type="button" data-bake>Bake normal map</button></div>
      <canvas tabindex="0" aria-label="Normal map preview" aria-describedby="normal-tip"></canvas>
      <small id="normal-tip" hidden>Drag or use the arrow keys to move the light.</small>
      <small role="status"></small>
      <button type="button" data-apply hidden>Use as normal texture</button>
    </details>`;
  anchor.after(panel);
  const find = (q) => panel.querySelector(q);
  const source = find("[data-height]"),
    texture = find("[data-texture]"),
    strength = find("input"),
    preview = find("[data-preview]"),
    bake = find("[data-bake]"),
    canvas = find("canvas"),
    hint = find("[data-hint]"),
    tip = find("#normal-tip"),
    use = find("[data-apply]"),
    status = find("[role=status]");
  canvas.remove();
  let map,
    token = 0,
    output,
    actorId,
    sceneId,
    optionsKey,
    busy = false;
  let x = 0.2,
    y = 0.2;

  function reset() {
    ++token;
    busy = false;
    map?.free();
    map = output = null;
    canvas.remove();
    tip.hidden = use.hidden = true;
    status.textContent = "";
  }

  function draw() {
    const ctx = canvas.getContext("2d");
    const bytes = map.previewNormalMap(x, y);
    ctx.putImageData(new ImageData(new Uint8ClampedArray(bytes.buffer), canvas.width, canvas.height), 0, 0);
    ctx.beginPath();
    ctx.arc(x * canvas.width, y * canvas.height, 5, 0, 2 * Math.PI);
    ctx.fillStyle = "#ffd060";
    ctx.fill();
    ctx.stroke();
  }
  const clamp = (n) => Math.max(0, Math.min(1, n));
  function move(e) {
    const rect = canvas.getBoundingClientRect();
    x = clamp((e.clientX - rect.left) / rect.width);
    y = clamp((e.clientY - rect.top) / rect.height);
    draw();
  }
  canvas.onpointerdown = (e) => {
    if (e.button || !map || panel.disabled) return;
    canvas.setPointerCapture(e.pointerId);
    move(e);
  };
  canvas.onpointermove = (e) => {
    if (map && canvas.hasPointerCapture(e.pointerId)) move(e);
  };
  canvas.onkeydown = (e) => {
    if (!map || !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    x = clamp(x + (Number(e.key === "ArrowRight") - Number(e.key === "ArrowLeft")) / 10);
    y = clamp(y + (Number(e.key === "ArrowDown") - Number(e.key === "ArrowUp")) / 10);
    draw();
  };

  function controls() {
    bake.disabled = busy || !source.value;
    preview.disabled = bake.disabled || !!map;
    const entries = library(getDraft().project);
    use.hidden = !output || !entries[output] || texture.disabled || texture.value === output;
    status.textContent = busy ? "Preparing preview…" : entries[output] ? "Saved " + entries[output].name : "";
  }
  async function generate(save) {
    if (busy || !source.value || !strength.reportValidity()) return;
    const current = ++token;
    busy = true;
    controls();
    try {
      if (!map) {
        const wasm = await getWasm();
        if (current !== token || !panel.isConnected || panel.disabled) return;
        const img = library(getDraft().project)[source.value];
        map = wasm.bakeNormalMap(
          img.width,
          img.height,
          unpack(img.pixels, Uint8Array),
          strength.valueAsNumber,
        );
        canvas.width = map.width;
        canvas.height = map.height;
        tip.before(canvas);
        tip.hidden = false;
        draw();
      }
      if (save) {
        let id;
        change((next) => {
          id = addNormal(next.project, source.value, () => map.pixels());
        });
        if (library(getDraft().project)[id]) output = id;
      }
    } catch (error) {
      report(error);
    } finally {
      if (current === token) {
        busy = false;
        controls();
      }
    }
  }
  preview.onclick = () => generate(false);
  bake.onclick = () => generate(true);
  source.onchange = strength.oninput = () => {
    reset();
    controls();
  };
  function apply(id) {
    change((next) => {
      if (id && !library(next.project)[id]?.pixels) throw Error("Choose an image from Assets.");
      material(selected(next)).normal_texture = id;
    });
  }
  texture.onchange = () => apply(texture.value);
  use.onclick = () => apply(output);

  function inspect(actor, running) {
    const { project } = getDraft();
    const entries = library(project);
    const spec = material(actor);
    const options = threeD && !spec ? [] : imageOptions(entries);
    panel.hidden = threeD ? !spec : !options.length;
    panel.disabled = running;
    if (panel.hidden || running || actorId !== actor.id || sceneId !== project.active_scene) {
      reset();
      actorId = actor.id;
      sceneId = project.active_scene;
    }
    if (panel.hidden) return;
    const key = JSON.stringify(options);
    if (key !== optionsKey) {
      optionsKey = key;
      const previous = source.value;
      source.replaceChildren(...options.map(([name, id]) => new Option(name, id)));
      if (entries[previous]?.pixels) source.value = previous;
      else reset();
      texture.replaceChildren(new Option("None", ""), ...options.map(([name, id]) => new Option(name, id)));
    }
    texture.parentElement.hidden = !threeD;
    texture.value = spec?.normal_texture ?? "";
    const look = actor.components.find((c) => c.component === "Look").visual;
    const noUV = look.shape === "Model" && !project.plugin_resources?.[0]?.payload?.[look.path]?.texture;
    texture.disabled = !threeD || !options.length || (noUV && !texture.value);
    hint.textContent = !options.length
      ? "Import a height image in Assets."
      : !threeD
        ? "2D lighting does not use normal maps."
        : noUV
          ? "Use a textured model to display a normal map."
          : "Lighter pixels rise above darker ones.";
    controls();
  }
  inspect.dispose = reset;
  return inspect;
}
