import { cloudFields, cloudLayer, side, writeCloud, paintedClouds, decodeCloud } from "./cloud-data.js";
import { coverage, cloudKey } from "./cloud-image.js";
import { library } from "./model-data.js";

export function mountClouds({
  fields,
  getDraft,
  change,
  getWasm,
  report,
  renderer,
  schedule,
  on,
  canvas,
  chooseMode,
}) {
  const panel = document.createElement("details");
  panel.className = "cloud-panel";
  panel.innerHTML =
    "<summary>Cloud layers</summary>" +
    '<fieldset aria-label="Cloud layers"><button name="add" class="game-wide">Add cloud layer</button>' +
    '<fieldset name="editor" class="game-wide">' +
    '<label class="game-wide">Layer<select name="layer"></select></label>' +
    '<label>Name<input name="label" maxlength="64"></label><label class="game-visible"><input type="checkbox" name="enabled">Enabled</label>' +
    '<button name="view" class="game-wide">View sky</button>' +
    '<div class="cloud-tile game-wide"><canvas width="512" height="512" aria-label="Paint cloud coverage"></canvas><i hidden></i></div>' +
    '<label>Brush<select name="tool"><option>Cloud</option><option>Eraser</option><option>Blur</option><option>Advect</option></select></label>' +
    '<label>Radius (%)<input name="radius" type="number" step="any" value="5" min="0.1" max="50" required></label>' +
    '<label>Strength (%)<input name="strength" type="number" step="any" value="50" min="0" max="100" required></label>' +
    '<label>Falloff (%)<input name="falloff" type="number" step="any" value="70" min="0" max="100" required></label>' +
    '<button name="undoStroke" class="game-wide">Undo stroke</button>' +
    '<label class="game-wide">Coverage source<select name="source"></select></label>' +
    '<details class="game-wide"><summary>Color and motion</summary><fieldset>' +
    '<label class="game-wide">Flow map<select name="flow"></select></label></fieldset></details>' +
    '<button name="remove" class="game-wide">Remove cloud layer</button></fieldset></fieldset>';
  fields.after(panel);
  const group = panel.querySelector("fieldset");
  const f = group.elements;
  const tile = panel.querySelector("canvas"),
    ring = panel.querySelector("i");
  const ctx = tile.getContext("2d");
  const preview = ctx.createImageData(side, side);
  const colors = new Uint32Array(preview.data.buffer);
  const more = f.editor.querySelector("details");
  const readings = [];
  let index = 0,
    pixels,
    source,
    stroke,
    beforeView,
    sceneId,
    wasm,
    loading;
  const project = () => getDraft().project;
  const selected = () => project().world.cloud_layers[index];
  const edit = (fn) => change(({ project: p }) => fn(p.world.cloud_layers[index], p));
  const history = new Map();

  for (const [key, labels, lo, hi, integer] of cloudFields) {
    const vector = Array.isArray(labels);
    for (const [i, title] of (vector ? labels : [labels]).entries()) {
      const label = document.createElement("label");
      const input = document.createElement("input");
      if (lo === undefined) input.type = "color";
      else
        Object.assign(input, { type: "number", min: lo, max: hi, step: integer ? 1 : "any", required: true });
      input.onchange = () => {
        if (!input.reportValidity()) return;
        const value = lo === undefined ? input.value : input.valueAsNumber;
        edit((layer) => {
          if (vector) layer[key][i] = value;
          else layer[key] = value;
          if (key === "horizon_fade") layer.horizon_fade[1] = Math.min(...layer.horizon_fade);
        });
      };
      label.append(title, input);
      if (
        [
          "coverage",
          "opacity",
          "contrast",
          "altitude",
          "tiling_km",
          "parallax",
          "seed",
          "scale",
          "octaves",
        ].includes(key)
      )
        more.before(label);
      else more.querySelector("fieldset").before(label);
      readings.push((layer) => {
        input.value = vector ? layer[key][i] : layer[key];
        label.hidden = !!layer.coverage_texture && ["seed", "scale", "octaves"].includes(key);
      });
    }
  }
  panel.onkeydown = (e) => {
    if (e.key === "Enter" && e.target.tagName === "INPUT") e.target.blur();
    if (e.key === "Escape") cancel();
  };
  f.add.onclick = () =>
    change(({ project: p }) => {
      const layers = p.world.cloud_layers;
      if (layers.length >= 4) return;
      index = layers.length;
      layers.push(cloudLayer(index));
    });
  f.remove.onclick = () => edit((layer, p) => p.world.cloud_layers.splice(index, 1));
  f.layer.onchange = () => {
    index = f.layer.selectedIndex;
    inspect(false);
  };
  f.label.onchange = () => edit((layer) => (layer.name = f.label.value.trim()));
  f.enabled.onchange = () => edit((layer) => (layer.enabled = f.enabled.checked));
  f.source.onchange = () =>
    edit((layer) => {
      layer.coverage_texture = f.source.value;
      layer.revision = 0;
    });
  f.flow.onchange = () => edit((layer) => (layer.flow_map = f.flow.value));
  f.view.onclick = () => {
    if (canvas.matches("[data-camera]")) chooseMode("camera");
    if (beforeView) {
      renderer.reset(beforeView);
      beforeView = null;
    } else {
      beforeView = renderer.camera() ?? project().world.camera;
      const [x, y, z] = beforeView.position;
      renderer.reset({
        position: [x, y, z],
        look_at: [x, y + (selected().altitude >= y ? 8 : -8), z - 12],
        zoom: 1,
      });
    }
    f.view.textContent = beforeView ? "Restore view" : "View sky";
    schedule();
  };
  f.undoStroke.onclick = () =>
    edit((layer, p) => {
      const previous = history.get(layer.coverage_texture);
      if (!previous) return;
      if (previous.data) writeCloud(p, layer, decodeCloud(previous.data), previous.id);
      else layer.coverage_texture = previous.id;
      layer.revision = previous.revision;
    });
  function draw() {
    for (let i = 0; i < pixels.length; i++) colors[i] = 0xff000000 | (pixels[i] * 0x010101);
    ctx.putImageData(preview, 0, 0);
  }
  function point(e) {
    const rect = tile.getBoundingClientRect();
    const clamp = (v) => Math.min(1, Math.max(0, v));
    const x = clamp((e.clientX - rect.left) / rect.width),
      y = clamp((e.clientY - rect.top) / rect.height);
    ring.hidden = false;
    ring.style.left = x * 100 + "%";
    ring.style.top = y * 100 + "%";
    ring.style.width = f.radius.valueAsNumber * 2 + "%";
    return [x, y];
  }
  function dab(p) {
    const last = stroke.last;
    if (last && last[0] === p[0] && last[1] === p[1]) return;
    wasm.paint_cloud(pixels, stroke.brush, ...(last ?? [-1, -1]), ...p);
    stroke.last = p;
    draw();
  }
  function cancel() {
    if (!stroke) return;
    const { pointer, before } = stroke;
    stroke = null;
    if (tile.hasPointerCapture(pointer)) tile.releasePointerCapture(pointer);
    pixels = before;
    ring.hidden = true;
    draw();
  }
  tile.onpointerdown = (e) => {
    if (!pixels || stroke || group.disabled || e.button !== 0 || !wasm) return;
    for (const el of [f.radius, f.strength, f.falloff]) if (!el.reportValidity()) return;
    tile.setPointerCapture(e.pointerId);
    stroke = {
      pointer: e.pointerId,
      before: pixels.slice(),
      brush: JSON.stringify({
        tool: f.tool.value,
        radius: f.radius.valueAsNumber / 100,
        strength: f.strength.valueAsNumber / 100,
        falloff: f.falloff.valueAsNumber / 100,
      }),
    };
    dab(point(e));
  };
  tile.onpointermove = (e) => {
    const p = point(e);
    if (stroke?.pointer === e.pointerId) dab(p);
  };
  tile.onpointerup = (e) => {
    if (stroke?.pointer !== e.pointerId) return;
    dab(point(e));
    ring.hidden = true;
    stroke = null;
    source = null;
    edit((layer, p) => {
      const id = layer.coverage_texture;
      const previous = { id, revision: layer.revision, data: paintedClouds(p.plugin_resources)?.[id] };
      writeCloud(p, layer, pixels);
      // Immutable image IDs keep histories independent across duplicates and reordering.
      history.set(layer.coverage_texture, previous);
      if (history.size > 64) history.delete(history.keys().next().value);
    });
  };
  tile.onpointercancel = tile.onlostpointercapture = cancel;
  tile.onpointerleave = () => (ring.hidden = true);
  on(window, "blur", cancel);
  panel.ontoggle = () => inspect(group.disabled);

  function inspect(running) {
    cancel();
    group.disabled = running;
    const p = project();
    if (p.active_scene !== sceneId) {
      sceneId = p.active_scene;
      index = 0;
      beforeView = null;
      f.view.textContent = "View sky";
    }
    const layers = p.world.cloud_layers;
    index = Math.max(0, Math.min(index, layers.length - 1));
    f.add.disabled = layers.length >= 4;
    f.editor.hidden = !layers.length;
    if (!layers.length && beforeView) {
      renderer.reset(beforeView);
      beforeView = null;
      f.view.textContent = "View sky";
      schedule();
    }
    if (!panel.open || !layers.length) return;
    const layer = selected();
    f.layer.replaceChildren(...layers.map((l, i) => new Option(l.name || "Layer " + (i + 1), i)));
    f.layer.selectedIndex = index;
    f.label.value = layer.name;
    f.enabled.checked = layer.enabled;
    for (const read of readings) read(layer);
    const candidates = Object.entries(library(p)).filter(([id]) => id.startsWith("image-"));
    const images = () => candidates.map(([id, item]) => new Option(item.name, id));
    f.source.replaceChildren(new Option("Procedural", ""), ...images());
    if (layer.coverage_texture.startsWith("cloud-"))
      f.source.add(new Option("Painted", layer.coverage_texture));
    f.source.value = layer.coverage_texture;
    f.flow.replaceChildren(new Option("None", ""), ...images());
    f.flow.value = layer.flow_map;
    const previous = history.get(layer.coverage_texture);
    f.undoStroke.disabled = !previous || (previous.id.startsWith("image-") && !library(p)[previous.id]);
    const key = cloudKey(layer);
    if (key !== source) {
      pixels = coverage(layer, p.plugin_resources);
      source = key;
      draw();
    }
    if (!wasm && !loading) {
      tile.setAttribute("aria-busy", "true");
      loading = getWasm()
        .then((m) => {
          wasm = m;
          tile.removeAttribute("aria-busy");
        })
        .catch((e) => {
          loading = null;
          report(e);
        });
    }
  }
  return inspect;
}
