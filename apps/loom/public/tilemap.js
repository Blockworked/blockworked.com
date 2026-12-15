import { library } from "./model-data.js";
import { spriteCanvas } from "./clips.js";
import { bodyComponent } from "./scene.js";
import { tileCell } from "./sprites.js";

const mapOf = (actor) => actor.components.find((c) => c.component === "Look").visual.tilemap;
function checkBudget(project, cells, except) {
  const used = project.actors.reduce((n, a) => n + (a === except ? 0 : (mapOf(a)?.tiles.length ?? 0)), 0);
  if (used + cells > 4096)
    throw Error("Use at most 4,096 tile cells per scene. This map has room for " + (4096 - used) + ".");
}

export function addTilemap(draft, image) {
  const { project } = draft;
  const threeD = project.world.mode === "ThreeD";
  if (project.actors.length >= 128) throw Error("Remove an actor before adding a tilemap.");
  const width = 16,
    height = 10;
  checkBudget(project, width * height);
  let name = "Tilemap";
  for (let i = 2; project.actors.some((a) => a.name === name); i++) name = "Tilemap " + i;
  const id = crypto.randomUUID().replaceAll("-", "");
  // Suggest a square strip or a regular pixel-art grid. The source is never cropped.
  const edge = [32, 16, 8, 4, 2, 1].find(
    (n) =>
      image.width <= 256 * n &&
      image.height <= 256 * n &&
      image.width % n === 0 &&
      image.height % n === 0 &&
      image.width * image.height <= n * n * 1024,
  );
  const tilemap = {
    tileset: image.id,
    tile_size: threeD ? [1, 1] : [32, 32],
    width,
    height,
    sheet_columns: edge ? image.width / edge : 1,
    sheet_rows: edge ? image.height / edge : 1,
    tiles: Array(width * height).fill(-1),
    solid: false,
    passable: [],
    animations: [],
    autotiles: [],
    regions: [],
  };
  project.actors.push({
    id,
    name,
    components: [
      {
        component: "Place",
        placement: {
          position: [0, threeD ? 0.01 : 0, 0],
          rotation: [threeD ? -90 : 0, 0, 0],
          scale: 1,
        },
      },
      { component: "Look", visual: { shape: "Tilemap", tilemap } },
      { component: "Render", visible: true, layer: -1 },
    ],
    strands: [],
    floating_values: [],
    comments: [],
    variables: [],
    lists: [],
    dicts: [],
    block_defs: [],
  });
  draft.selected_actor = id;
}

function resize(map, width, height) {
  const cells = Array(width * height).fill(-1);
  for (let y = 0; y < Math.min(height, map.height); y++)
    for (let x = 0; x < Math.min(width, map.width); x++) cells[y * width + x] = map.tiles[y * map.width + x];
  Object.assign(map, { width, height, tiles: cells });
}

export function mountTilemap({
  fields,
  canvas,
  renderer,
  change,
  selected,
  getDraft,
  getWasm,
  report,
  schedule,
  inspect: refresh,
}) {
  const threeD = getDraft().project.world.mode === "ThreeD";
  const orientations = { Floor: [-90, 0, 0], Wall: [0, 0, 0], "Side wall": [0, 90, 0] };
  const panel = document.createElement("fieldset");
  panel.className = "tile-editor";
  panel.setAttribute("aria-label", "Tilemap");
  const numeric = (key, label, max = 256) =>
    "<label>" + label + '<input required type="number" name="' + key + '" min="1" max="' + max + '"></label>';
  panel.innerHTML = `
    <div class="game-wide"><strong>Tilemap</strong><button type="button" data-mode>Paint tiles</button></div>
    ${
      threeD
        ? `<label class="game-wide">Orientation<select name="face">
      <option>Floor</option><option>Wall</option><option>Side wall</option><option disabled>Custom</option>
    </select></label>`
        : ""
    }
    <label class="game-wide">Brush<select aria-label="Brush" name="tool">
      <option value="paint">Paint</option><option value="erase">Erase</option><option value="fill">Fill</option>
      <option value="line">Line</option><option value="rect">Rectangle</option>
      <option value="scatter">Scatter</option><option value="pick">Pick tile</option>
    </select></label>
    ${numeric("size", "Brush size", 16)}${numeric("density", "Density %", 100)}
    <div class="game-wide tile-palette" role="group" aria-label="Tiles"></div>
    <output class="game-wide"></output>
    <label class="game-visible game-wide"><input type="checkbox" name="solid">Solid map</label>
    <details class="game-wide" open><summary>Map and sheet</summary><div>
      ${numeric("width", "Map columns")}${numeric("height", "Map rows")}
      ${numeric("tw", "Tile width", 1024)}${numeric("th", "Tile height", 1024)}
      ${numeric("sheet_columns", "Sheet columns")}${numeric("sheet_rows", "Sheet rows")}
    </div></details>
    <details class="game-wide"><summary>Tile properties</summary><div>
      <label class="game-visible game-wide"><input type="checkbox" name="passable">Pass through</label>
      <label class="game-wide">Region<select aria-label="Region" name="region"><option value="">None</option>
      <option>Spawn</option><option>Checkpoint</option><option>Kill</option><option>Ladder</option><option>Water</option></select></label>
      <label class="game-wide">Animation frames<input name="frames" placeholder="1, 2, 3" maxlength="640"></label>
      <label>FPS<input name="fps" type="number" required min="0.1" max="60" step="any"></label>
    </div></details>
    <details class="game-wide"><summary>Autotiles</summary><div>
      <label class="game-wide">Terrain<select name="terrain"></select></label>
      <button type="button" data-strip="Edge">Edge (16)</button><button type="button" data-strip="Blob">Blob (47)</button>
      <small class="game-wide">Start a strip at the selected tile. Place tiles in mask order.</small>
      <button type="button" class="game-wide" data-delete>Remove terrain</button>
    </div></details>`;
  fields.before(panel);
  const el = panel.elements;
  const toggle = panel.querySelector("[data-mode]"),
    palette = panel.querySelector(".tile-palette");
  let actorId,
    tile = 0,
    active = true,
    wasm,
    loading,
    source,
    key,
    terrain = "";
  el.size.value = 1;
  el.density.value = 30;
  function mode() {
    toggle.setAttribute("aria-pressed", String(active));
    toggle.textContent = active ? "Done" : "Paint tiles";
    canvas.toggleAttribute("data-paint", active && !panel.hidden && !panel.disabled);
    el.size.parentElement.hidden = !["paint", "scatter", "erase"].includes(el.tool.value);
    el.density.parentElement.hidden = el.tool.value !== "scatter";
    schedule();
  }
  toggle.onclick = () => {
    active = !active;
    refresh();
  };
  function inspect(actor, running) {
    const m = mapOf(actor);
    panel.hidden = !m;
    panel.disabled = running || !wasm;
    panel.setAttribute("aria-busy", String(!!m && !wasm));
    if (actor.id !== actorId) {
      actorId = actor.id;
      tile = 0;
      active = true;
      terrain = "";
      el.tool.value = "paint";
    }
    mode();
    if (!m) return;
    if (!wasm) {
      toggle.textContent = "Loading…";
      loading ??= getWasm()
        .then((module) => {
          wasm = module;
          if (panel.isConnected && !panel.hidden) refresh();
        })
        .catch((error) => {
          loading = undefined;
          toggle.textContent = "Unavailable";
          report(error);
        });
    }
    if (threeD) {
      const { rotation } = actor.components.find((c) => c.component === "Place").placement;
      el.face.value =
        Object.keys(orientations).find((name) => orientations[name].every((n, i) => n === rotation[i])) ??
        "Custom";
    }
    const item = library(getDraft().project)[m.tileset];
    const count = m.sheet_columns * m.sheet_rows;
    tile = Math.min(tile, count - 1);
    const fingerprint = [m.tileset, m.sheet_columns, m.sheet_rows].join("/");
    if (key !== fingerprint) {
      key = fingerprint;
      source = spriteCanvas(item);
      const w = item.width / m.sheet_columns,
        h = item.height / m.sheet_rows;
      const frag = document.createDocumentFragment();
      for (let i = 0; i < count; i++) {
        const b = document.createElement("button");
        b.type = "button";
        b.title = "Tile " + (i + 1);
        b.setAttribute("aria-label", b.title);
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        c.getContext("2d").drawImage(
          source,
          (i % m.sheet_columns) * w,
          Math.floor(i / m.sheet_columns) * h,
          w,
          h,
          0,
          0,
          w,
          h,
        );
        b.append(c);
        b.onclick = () => pick(i);
        frag.append(b);
      }
      palette.replaceChildren(frag);
    }
    palette.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
    palette.children[tile].setAttribute("aria-pressed", "true");
    for (const k of ["width", "height", "sheet_columns", "sheet_rows"]) el[k].value = m[k];
    el.tw.value = m.tile_size[0];
    el.th.value = m.tile_size[1];
    el.solid.checked = m.solid;
    el.passable.checked = m.passable.includes(tile);
    el.region.value = m.regions.find((r) => r.tile === tile)?.kind ?? "";
    const anim = m.animations.find((a) => a.tile === tile);
    el.frames.value = anim?.frames.map((v) => v + 1).join(", ") ?? "";
    el.fps.value = anim?.fps ?? 8;
    el.fps.disabled = !anim;
    el.terrain.replaceChildren(
      new Option("Single tile", ""),
      ...m.autotiles.map((t) => new Option(t.name, t.name)),
    );
    el.terrain.value = terrain;
    terrain = el.terrain.value;
    if (!terrain) el.terrain.value = "";
    panel.querySelector("[data-delete]").disabled = !terrain;
    panel.querySelector("output").textContent =
      item.name + " / Tile " + (tile + 1) + " of " + count + " (block ID " + tile + ")";
  }
  function pick(index) {
    if (index < 0) return;
    tile = index;
    active = true;
    terrain = "";
    if (["erase", "pick"].includes(el.tool.value)) el.tool.value = "paint";
    refresh();
  }
  function edit(fn) {
    change((next) => {
      const a = selected(next);
      fn(mapOf(a), a, next.project);
    });
  }
  for (const b of panel.querySelectorAll("[data-strip]"))
    b.onclick = () =>
      edit((m) => {
        if (!wasm) throw Error("Brushes are loading. Try again in a moment.");
        const set = JSON.parse(wasm.tile_strip(b.dataset.strip, tile));
        if (m.autotiles.length >= 16 || tile + set.rules.length > m.sheet_columns * m.sheet_rows)
          throw Error("Choose a strip that fits on this sheet. Each map holds 16 sets.");
        const used = new Set(m.autotiles.flatMap((t) => t.rules.map((r) => r.tile)));
        if (set.rules.some((r) => used.has(r.tile))) throw Error("Choose tiles outside the other strips.");
        m.autotiles.push(set);
        terrain = set.name;
        active = true;
      });
  panel.querySelector("[data-delete]").onclick = () =>
    edit((m) => {
      m.autotiles = m.autotiles.filter((t) => t.name !== terrain);
      terrain = "";
    });
  panel.onkeydown = (e) => {
    if (e.key === "Enter" && e.target.matches("input")) e.target.blur();
  };
  panel.onchange = ({ target }) => {
    const k = target.name,
      value = target.valueAsNumber;
    if (!target.reportValidity()) {
      inspect(selected(getDraft()), false);
      return;
    }
    if (["tool", "terrain", "size", "density"].includes(k)) {
      active = true;
      terrain = el.terrain.value;
      refresh();
      return;
    }
    edit((m, a, project) => {
      if (k === "face") {
        a.components.find((c) => c.component === "Place").placement.rotation = [
          ...orientations[target.value],
        ];
      } else if (k === "width" || k === "height") {
        const w = k === "width" ? value : m.width,
          h = k === "height" ? value : m.height;
        checkBudget(project, w * h, a);
        resize(m, w, h);
      } else if (k === "sheet_columns" || k === "sheet_rows") {
        const item = library(project)[m.tileset];
        m[k] = value;
        const count = m.sheet_columns * m.sheet_rows;
        if (count > 1024 || item.width % m.sheet_columns || item.height % m.sheet_rows)
          throw Error("Divide the sheet evenly into at most 1,024 tiles.");
        if (
          m.tiles.some((t) => t >= count) ||
          m.animations.some((t) => t.tile >= count || t.frames.some((f) => f >= count)) ||
          m.passable.some((t) => t >= count) ||
          m.regions.some((r) => r.tile >= count) ||
          m.autotiles.some((s) => s.rules.some((r) => r.tile >= count))
        )
          throw Error("This sheet still uses higher tile numbers. Clear them first.");
      } else if (k === "tw" || k === "th") m.tile_size[k === "tw" ? 0 : 1] = value;
      else if (k === "solid") {
        m.solid = target.checked;
        a.components = a.components.filter((c) => c.component !== "Body");
        if (m.solid) a.components.push(bodyComponent("Static"));
      } else if (k === "passable") {
        m.passable = m.passable.filter((t) => t !== tile);
        if (target.checked) m.passable.push(tile);
        m.passable.sort((a, b) => a - b);
      } else if (k === "region") {
        m.regions = m.regions.filter((r) => r.tile !== tile);
        if (target.value) m.regions.push({ tile, kind: target.value });
      } else if (k === "frames" || k === "fps") {
        const frames = el.frames.value.trim()
          ? el.frames.value
              .trim()
              .split(/[, ]+/)
              .map((n) => Number(n) - 1)
          : [];
        if (
          frames.length > 128 ||
          frames.some((n) => !Number.isInteger(n) || n < 0 || n >= m.sheet_columns * m.sheet_rows)
        )
          throw Error("List up to 128 tile numbers from this sheet, starting at 1.");
        m.animations = m.animations.filter((a) => a.tile !== tile);
        if (frames.length) m.animations.push({ tile, frames, fps: el.fps.valueAsNumber });
      }
    });
  };
  function begin(next, x, y, erase, event) {
    const a = selected(next),
      m = mapOf(a),
      place = a.components.find((c) => c.component === "Place").placement;
    const cellAt = (x, y, event) => (threeD ? renderer.tilePoint(event, a.id, m) : tileCell(m, place, x, y));
    const start = cellAt(x, y, event);
    if (!start) return;
    const tool = erase ? "erase" : el.tool.value;
    if (tool === "pick") {
      pick(m.tiles[start[1] * m.width + start[0]]);
      return;
    }
    if (!wasm) {
      report("The brush is loading. Try again in a moment.");
      return;
    }
    const brush = {
      tool,
      from: start,
      to: start,
      tiles: [tile],
      size: +el.size.value,
      density: +el.density.value / 100,
      seed: Math.floor(Math.random() * 1e9),
      autotile: terrain,
    };
    const initial = JSON.stringify(m);
    const shape = tool === "rect" || tool === "line";
    let last;
    return (x, y, event) => {
      const cell = cellAt(x, y, event);
      if (!cell || (last && (tool === "fill" || (last[0] === cell[0] && last[1] === cell[1])))) return;
      brush.from = shape ? start : (last ?? start);
      brush.to = cell;
      const data = wasm.apply_tile_brush(shape ? initial : JSON.stringify(m), JSON.stringify(brush));
      m.tiles = JSON.parse(data).tiles;
      last = cell;
    };
  }
  return {
    inspect,
    begin,
    finish() {
      active = false;
    },
    get loading() {
      return !panel.hidden && !wasm;
    },
    get painting() {
      return active && !panel.hidden && !panel.disabled;
    },
  };
}
