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

// Pick just inside or outside a merged face in the untransformed model.
export function editCell(recipe, hit, tool, material) {
  const { side, edits } = recipe;
  const cell = hit.point.map((p, i) =>
    Math.floor((p + 0.5) * side + hit.normal[i] * (tool === "place" ? 0.001 : -0.001)),
  );
  if (!cell.every((v) => v >= 0 && v < side))
    throw new Error("Outside the voxel world: choose an interior face.");
  const next = edits.filter((e) => cell.some((v, i) => v !== e[i]));
  if (next.length >= 512) throw new Error("Voxel edit limit reached: regenerate the world to clear changes.");
  next.push([...cell, tool === "erase" ? 0 : material]);
  return { ...recipe, edits: next };
}

export function mountVoxel({ fields, canvas, renderer, getDraft, getWasm, selected, change, on, report }) {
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
      <label>Tool<select name="tool"><option value="place">Place</option><option value="paint">Paint</option><option value="erase">Erase</option></select></label>
      <label>Block<select name="block">${["Stone", "Dirt", "Grass", "Sand", "Wood", "Leaves", "Amber"].map((s, i) => `<option value="${i + 1}">${s}</option>`).join("")}</select></label>
      <button type="button" class="game-wide" name="edit" aria-pressed="false">Edit blocks</button>
    </fieldset>`;
  fields.before(details);
  const panel = details.querySelector("fieldset"),
    f = panel.elements;
  const note = panel.querySelector("small");
  let actorId,
    editing = false,
    playing = false,
    busy = false;
  function edit(enabled) {
    editing = enabled;
    f.edit.setAttribute("aria-pressed", String(editing));
    f.edit.textContent = editing ? "Done editing" : "Edit blocks";
  }
  function inspect(actor, running) {
    const recipe = recipeOf(getDraft(), actor);
    details.hidden = actor.components.some((c) => c.component === "Terrain");
    if (actorId !== actor.id || running || !recipe) edit(false);
    playing = running;
    actorId = actor.id;
    panel.disabled = running || busy;
    if (recipe) {
      f.side.value = String(recipe.side);
      f.preset.value = recipe.preset;
      f.seed.value = recipe.seed;
    }
    f.generate.textContent = recipe ? "Regenerate world" : "Generate world";
    note.textContent = recipe ? "Regenerating clears block edits." : "Replaces the selected actor’s shape.";
    for (const item of [f.tool.parentElement, f.block.parentElement, f.edit])
      item.style.display = recipe ? "" : "none";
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
    edit(!editing);
    canvas.focus({ preventScroll: true });
  };
  details.ontoggle = () => {
    if (!details.open) edit(false);
  };
  on(canvas, "keydown", (event) => {
    if (event.code === "Escape") edit(false);
  });
  on(
    canvas,
    "pointerdown",
    (event) => {
      if (
        !editing ||
        playing ||
        event.button !== 0 ||
        !event.isPrimary ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        canvas.matches("[data-pan],[data-orbit],[data-camera]")
      )
        return;
      const hit = renderer.voxelPoint(event, actorId);
      if (!hit) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      canvas.focus({ preventScroll: true });
      const draft = getDraft();
      try {
        bake(editCell(recipeOf(draft, selected(draft)), hit, f.tool.value, Number(f.block.value)));
      } catch (error) {
        report(error);
      }
    },
    { capture: true },
  );
  return inspect;
}
