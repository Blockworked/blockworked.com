import { pack, positionPrecision, validateVoxel } from "./model-data.js";
import { applyModel } from "./models.js";

const look = (actor) => actor.components.find((c) => c.component === "Look").visual;
const recipeOf = (draft, actor) => {
  const visual = look(actor);
  return visual.shape === "Model" ? draft.project.plugin_resources[0].payload[visual.path]?.voxel : null;
};

export function voxelModel(wasm, recipe) {
  validateVoxel(recipe);
  const raw = JSON.parse(wasm.bake_voxel(JSON.stringify(recipe)));
  return {
    positions: pack(Int16Array.from(raw.positions, (v) => (v / recipe.side - 0.5) * positionPrecision)),
    indices: pack(Uint16Array.from(raw.indices)),
    normals: pack(Int8Array.from(raw.normals)),
    colors: pack(Uint8Array.from(raw.colors)),
    roughness: 200,
    metalness: 0,
    texture: null,
    clips: [],
    voxel: recipe,
  };
}

// Work in model coordinates so rotation, scale and merged faces do not affect picking.
function targetCell(side, hit, tool, material) {
  const outside = tool === "place" || (tool === "ball" && material !== 0);
  return hit.point.map((p, i) => {
    const n = Math.round(hit.normal[i]);
    const v = Math.floor((p + 0.5) * side + n * (outside ? 0.001 : -0.001));
    return n ? v : Math.min(side - 1, Math.max(0, v));
  });
}

// One stroke is applied to a single snapshot, then sent through the mesher once.
function brush(recipe, tool, material, radius) {
  const { side, edits } = recipe;
  const cells = new Map(edits.map((edit) => [edit.slice(0, 3).join(), edit]));
  const value = tool === "erase" ? 0 : material;
  const r = tool === "ball" ? radius : 0;
  if (tool === "ball" && (!Number.isInteger(r) || r < 1 || r > 4))
    throw new Error("Choose a ball radius from 1 to 4.");
  let changed = false;
  return {
    stamp(center) {
      if (center.some((v) => v < 0 || v >= side))
        throw new Error("Outside the voxel world: choose an interior face.");
      let added = false;
      for (let z = -r; z <= r; z++)
        for (let y = -r; y <= r; y++)
          for (let x = -r; x <= r; x++) {
            if (x * x + y * y + z * z > r * r) continue;
            const cell = [center[0] + x, center[1] + y, center[2] + z];
            if (cell.some((v) => v < 0 || v >= side)) continue;
            const key = cell.join();
            if (cells.get(key)?.[3] === value) continue;
            cells.set(key, [...cell, value]);
            if (cells.size > 512)
              throw new Error("Voxel edit limit reached: shorten the stroke or regenerate the world.");
            added = changed = true;
          }
      return added;
    },
    result: () => (changed ? { ...recipe, edits: [...cells.values()] } : recipe),
  };
}

export function editCell(recipe, hit, tool, material, radius = 1) {
  const operation = brush(recipe, tool, material, radius);
  operation.stamp(targetCell(recipe.side, hit, tool, material));
  return operation.result();
}

// Project the brush bounds through the same mesh transform and camera as the hit.
function outline(hit, cell, side, radius) {
  const corners = [];
  for (let corner = 0; corner < 8; corner++) {
    const pos = cell.map((c, i) => {
      const v = c + ((corner >> i) & 1 ? radius + 1 : -radius);
      return Math.max(0, Math.min(side, v)) / side - 0.5;
    });
    const [x, y, z] = hit.project(pos);
    if (!(z >= -1 && z <= 1)) return "";
    corners.push(x.toFixed(5) + "," + (-y).toFixed(5));
  }
  const [a, b, c, d, e, f, g, h] = corners;
  return `M${a}L${b} ${d} ${c}ZM${e}L${f} ${h} ${g}ZM${a}L${e}M${b}L${f}M${c}L${g}M${d}L${h}`;
}

export function mountVoxel({
  fields,
  canvas,
  renderer,
  getDraft,
  getWasm,
  selected,
  change,
  on,
  report,
  schedule,
  chooseMode,
}) {
  const details = document.createElement("details");
  details.className = "game-plugin";
  details.innerHTML = `
    <summary>Voxel plugin</summary>
    <fieldset aria-label="Voxel plugin">
      <label>World<select name="preset"><option value="island">Island</option><option value="flat">Flat</option><option value="caves">Caves</option></select></label>
      <label>Cells per side<select name="side"><option>8</option><option selected>16</option><option>32</option></select></label>
      <label class="game-wide">Seed<input name="seed" type="number" min="-2147483648" max="2147483647" step="1" value="1" required></label>
      <button class="game-wide" type="button" name="generate">Generate world</button>
      <small class="game-wide"></small>
      <label>Tool<select name="tool"><option value="place">Place</option><option value="paint">Paint</option><option value="erase">Erase</option><option value="ball">Ball</option></select></label>
      <label>Block<select name="block"><option value="0">Air</option>${["Stone", "Dirt", "Grass", "Sand", "Wood", "Leaves", "Amber"].map((s, i) => `<option value="${i + 1}">${s}</option>`).join("")}</select></label>
      <label class="game-wide" hidden>Ball radius<select name="ballRadius"><option>1</option><option selected>2</option><option>3</option><option>4</option></select></label>
      <button type="button" class="game-wide" name="edit" aria-pressed="false">Edit blocks</button>
    </fieldset>`;
  fields.before(details);
  const panel = details.querySelector("fieldset"),
    f = panel.elements;
  const note = panel.querySelector("small");
  const overlay = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  overlay.setAttribute("viewBox", "-1 -1 2 2");
  overlay.setAttribute("preserveAspectRatio", "none");
  overlay.setAttribute("aria-hidden", "true");
  Object.assign(overlay.style, {
    position: "absolute",
    inset: "0",
    width: "100%",
    height: "100%",
    pointerEvents: "none",
  });
  overlay.innerHTML = `<path fill="none" stroke-width="1" vector-effect="non-scaling-stroke" />
    <path fill="none" stroke="black" stroke-opacity="0.7" stroke-width="3" vector-effect="non-scaling-stroke" />
    <path fill="none" stroke="white" stroke-width="1.5" vector-effect="non-scaling-stroke" />`;
  canvas.after(overlay);
  const [trail, border, cursor] = overlay.children;
  let stroke;
  function clearCursor() {
    if (!cursor.hasAttribute("d")) return;
    cursor.removeAttribute("d");
    border.removeAttribute("d");
    canvas.style.cursor = "";
  }
  function cancel() {
    if (stroke && canvas.hasPointerCapture(stroke.id)) canvas.releasePointerCapture(stroke.id);
    stroke = null;
    trail.removeAttribute("d");
    clearCursor();
  }
  f.block.value = "1";
  function controls() {
    const ball = f.tool.value === "ball";
    f.block.parentElement.hidden = f.tool.value === "erase";
    f.block.options[0].hidden = !ball;
    if (!ball && f.block.value === "0") f.block.value = "1";
    f.ballRadius.parentElement.hidden = !ball || f.edit.style.display === "none";
    clearCursor();
  }
  f.tool.onchange = controls;
  f.block.onchange = controls;
  f.ballRadius.onchange = controls;
  let actorId,
    editing = false,
    playing = false,
    busy = false;
  function edit(enabled) {
    cancel();
    editing = enabled;
    inspect.editing = enabled;
    schedule();
    f.edit.setAttribute("aria-pressed", String(editing));
    f.edit.textContent = editing ? "Done editing" : "Edit blocks";
  }
  function inspect(actor, running) {
    cancel();
    const recipe = recipeOf(getDraft(), actor);
    details.hidden = actor.components.some((c) => c.component === "Terrain");
    if (editing && (actorId !== actor.id || running || !recipe)) edit(false);
    playing = running;
    actorId = actor.id;
    panel.disabled = running || busy;
    if (recipe) {
      f.side.value = String(recipe.side);
      f.preset.value = recipe.preset;
      f.seed.value = recipe.seed;
    }
    f.generate.textContent = recipe ? "Regenerate world" : "Generate world";
    note.textContent = recipe
      ? recipe.edits.length + " of 512 cells edited. Regenerating clears edits."
      : "Replaces the selected actor’s shape.";
    for (const item of [f.tool.parentElement, f.block.parentElement, f.edit])
      item.style.display = recipe ? "" : "none";
    controls();
  }
  async function bake(recipe) {
    if (busy || playing) return;
    busy = panel.disabled = true;
    const before = getDraft();
    try {
      const wasm = await getWasm();
      if (!panel.isConnected || playing || before !== getDraft()) return;
      const model = voxelModel(wasm, recipe);
      change((next) => {
        const actor = selected(next),
          visual = look(actor);
        const keep = recipeOf(next, actor);
        const scale = keep ? visual.scale : [4, 4, 4];
        applyModel(next, { model, scale });
        if (keep) look(actor).tint = visual.tint;
      });
    } catch (error) {
      report(error);
    } finally {
      busy = false;
      panel.disabled = playing;
    }
  }
  f.generate.onclick = () => {
    if (f.seed.reportValidity())
      bake({ side: Number(f.side.value), preset: f.preset.value, seed: f.seed.valueAsNumber, edits: [] });
  };
  f.edit.onclick = () => {
    if (!editing && canvas.matches("[data-pan],[data-orbit],[data-camera]")) chooseMode?.("translate");
    edit(!editing);
    canvas.focus({ preventScroll: true });
  };
  details.ontoggle = () => {
    if (!details.open) edit(false);
  };
  on(canvas, "keydown", (event) => {
    if (event.code === "Escape") edit(false);
    else if (event.code === "Space" || event.altKey || event.shiftKey) clearCursor();
  });
  function available(event) {
    return (
      editing &&
      !playing &&
      !busy &&
      event.isPrimary &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      !canvas.matches("[data-pan],[data-orbit],[data-camera]")
    );
  }
  function sample(event, preview = true) {
    const hit = renderer.voxelPoint(event, actorId);
    if (!hit) {
      if (preview) clearCursor();
      return;
    }
    const draft = getDraft();
    const recipe = recipeOf(draft, selected(draft));
    const { side } = recipe;
    const ball = f.tool.value === "ball";
    const erase = f.tool.value === "erase" || f.block.value === "0";
    const cell = targetCell(side, hit, f.tool.value, Number(f.block.value));
    const invalid = cell.some((v) => v < 0 || v >= side);
    const box = outline(hit, cell, side, ball ? Number(f.ballRadius.value) : 0);
    if (preview) {
      canvas.style.cursor = invalid ? "not-allowed" : "crosshair";
      border.setAttribute("d", box);
      cursor.setAttribute("d", box);
      cursor.setAttribute("stroke", erase || invalid ? "#ff6565" : "#fff");
    }
    if (invalid && stroke) return;
    return { recipe, cell, box, erase };
  }
  function stamp({ cell, box }) {
    try {
      if (stroke.operation.stamp(cell)) {
        stroke.trail += box;
      }
    } catch (error) {
      cancel();
      report(error);
    }
  }
  const capture = { capture: true };
  on(
    canvas,
    "pointerdown",
    (event) => {
      if (!editing) return;
      clearCursor();
      if (!available(event) || event.button !== 0 || stroke) return;
      const start = sample(event);
      if (!start) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      canvas.focus({ preventScroll: true });
      canvas.setPointerCapture(event.pointerId);
      const tool = f.tool.value;
      trail.setAttribute("stroke", start.erase ? "#ff6565" : "#78d6ff");
      stroke = {
        id: event.pointerId,
        recipe: start.recipe,
        operation: brush(start.recipe, tool, Number(f.block.value), Number(f.ballRadius.value)),
        trail: "",
        drag: tool !== "ball",
        x: event.clientX,
        y: event.clientY,
      };
      stamp(start);
      if (stroke) trail.setAttribute("d", stroke.trail);
    },
    capture,
  );
  on(
    canvas,
    "pointermove",
    (event) => {
      if (!editing) return;
      if (stroke?.id === event.pointerId) {
        event.stopImmediatePropagation();
        if (!stroke.drag) return;
        // Sample the original surface between sparse pointer events. Never bridge empty space.
        const { x, y } = stroke;
        const dx = event.clientX - x,
          dy = event.clientY - y;
        const count = Math.min(16, Math.max(1, Math.ceil(Math.hypot(dx, dy) / 8)));
        stroke.x = event.clientX;
        stroke.y = event.clientY;
        for (let step = 1; step <= count && stroke; step++) {
          const point = sample(
            { clientX: x + (dx * step) / count, clientY: y + (dy * step) / count },
            step === count,
          );
          if (point) stamp(point);
        }
        if (stroke) trail.setAttribute("d", stroke.trail);
      } else if (!stroke && !event.buttons && available(event)) {
        if (sample(event)) event.stopImmediatePropagation();
      } else clearCursor();
    },
    capture,
  );
  on(
    canvas,
    "pointerup",
    (event) => {
      if (stroke?.id !== event.pointerId) return;
      event.stopImmediatePropagation();
      const { recipe, operation } = stroke;
      cancel();
      const next = operation.result();
      if (next !== recipe) bake(next);
    },
    capture,
  );
  for (const type of ["lostpointercapture", "pointercancel"]) {
    on(canvas, type, (event) => {
      if (stroke?.id === event.pointerId) cancel();
    });
  }
  on(canvas, "pointerleave", clearCursor);
  on(canvas, "wheel", cancel);
  on(canvas, "blur", cancel);
  on(window, "blur", cancel);
  return inspect;
}
