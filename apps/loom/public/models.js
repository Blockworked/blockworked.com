import { meshRecord, validateModels, pruneModels, unpack } from "./model-data.js";
export { pruneModels } from "./model-data.js";

function look(draft) {
  return draft.project.actors
    .find((a) => a.id === draft.selected_actor)
    ?.components.find((c) => c.component === "Look");
}

export function applyModel(draft, { model, scale }) {
  const { project } = draft;
  project.plugin_resources ??= [];
  if (project.plugin_resources[0]?.type_id !== meshRecord.type_id)
    project.plugin_resources.unshift({ ...meshRecord, payload: {} });
  const path = "mesh-" + crypto.randomUUID().replaceAll("-", "");
  project.plugin_resources[0].payload[path] = model;
  const actor = project.actors.find((a) => a.id === draft.selected_actor);
  actor.components = actor.components.filter((c) => c.component !== "Terrain");
  look(draft).visual = {
    shape: "Model",
    path,
    tint: "#FFFFFF",
    scale,
    animation: model.clips[0]?.name ?? "",
  };
  project.scenes.find((s) => s.id === project.active_scene).actors = project.actors;
  pruneModels(project);
  if (new TextEncoder().encode(JSON.stringify(project)).length > 2 * 1024 * 1024)
    throw new Error(
      "This model would exceed the 2 MiB project limit. Reduce the triangle count or shorten the animation.",
    );
  validateModels(project);
}

export function installModels({ fields, change, getDraft, report }) {
  const controls = document.createElement("fieldset");
  controls.innerHTML = `
    <input type="file" accept=".obj,.glb" aria-label="Model file" hidden>
    <button type="button" class="game-wide" title="Replace the selected actor’s shape with an OBJ or GLB file">Import model</button>
    <small class="game-wide"></small>
    <label class="game-wide">Animation<select></select></label>`;
  fields.before(controls);
  const input = controls.querySelector("input");
  const open = controls.querySelector("button");
  const info = controls.querySelector("small");
  const animation = controls.querySelector("select");
  open.onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files[0];
    input.value = "";
    if (!file) return;
    open.disabled = true;
    const before = getDraft();
    try {
      if (file.size > 8 * 1024 * 1024) throw new Error("Choose an OBJ or GLB file under 8 MiB.");
      const { importGeometry } = await import("./renderer3d.js");
      const result = await importGeometry(file.name, await file.arrayBuffer());
      const current = getDraft();
      if (
        !controls.isConnected ||
        fields.disabled ||
        before.selected_actor !== current.selected_actor ||
        before.project.active_scene !== current.project.active_scene
      )
        return;
      change((next) => applyModel(next, result));
    } catch (error) {
      report(error);
    } finally {
      open.disabled = false;
    }
  };
  animation.onchange = () =>
    change((next) => {
      look(next).visual.animation = animation.value;
    });
  return (draft) => {
    controls.disabled = fields.disabled;
    const visual = look(draft)?.visual;
    const model = visual?.shape === "Model" && draft.project.plugin_resources?.[0]?.payload[visual.path];
    open.textContent = model ? "Replace model" : "Import model";
    info.textContent = model
      ? unpack(model.indices, Uint16Array).length / 3 + " triangles"
      : "OBJ or GLB for the selected actor";
    animation.parentElement.hidden = !model?.clips?.length;
    if (model?.clips?.length) {
      animation.replaceChildren(...model.clips.map(({ name }) => new Option(name, name)));
      animation.value = visual.animation || model.clips[0].name;
    }
  };
}
