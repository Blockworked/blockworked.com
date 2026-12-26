import { $, element as el } from "./ui.js";
import { icon } from "./icons.js";

export const modeLabel = (mode) => (mode === "ThreeD" ? "3D" : "2D");
export const sceneMode = (field) => (field.value === "3d" ? "ThreeD" : "TwoD");

export function modePicker() {
  const field = el("select");
  field.setAttribute("aria-label", "Scene type");
  field.append(new Option("2D", "2d"), new Option("3D", "3d"));
  return field;
}

export function sceneLabel(scene) {
  const button = $("#scene");
  if (button.dataset.name !== scene.name || button.dataset.mode !== scene.world.mode) {
    button.dataset.mode = scene.world.mode;
    button.dataset.name = scene.name;
    button.replaceChildren(icon("layout-panel-left"), el("span", "", scene.name), icon("chevron-down"));
    button.title = "Manage scenes (" + modeLabel(scene.world.mode) + ")";
    button.setAttribute("aria-label", "Manage scenes");
  }
}

export function openScenes(read, change, createMode) {
  const dialog = $("#scenes");
  const form = el("form");
  const title = el("h2", "", "Scenes");
  title.id = "scenes-heading";
  const error = el("p");
  error.role = "alert";
  const scenes = el("select");
  const name = el("input");
  name.maxLength = 100;
  const controls = el("div", "scene-actions");
  const commands = el("div", "scene-actions");
  const picker = el("label", "", "Scene", scenes);
  const editor = el("label", "", "Scene name", name);
  const mode = modePicker();
  const dimension = el("label", "", "Scene type", mode);
  const actions = el("div", "scene-actions");
  const cancel = el("button", "", "Cancel");
  const submit = el("button", "primary", "Open");
  cancel.type = "button";
  actions.append(cancel, submit);
  form.append(title, picker, controls, commands, editor, dimension, error, actions);
  dialog.replaceChildren(form);
  function button(parent, label, handler, style = "") {
    const b = el("button", style, label);
    b.type = "button";
    b.onclick = handler;
    parent.append(b);
    return b;
  }
  let action = "open";
  const picked = () => read().scenes.find((s) => s.id === scenes.value);
  function request(kind) {
    try {
      change({
        action: kind,
        id: scenes.value,
        name: name.value.trim(),
        ...(kind === "create" && { mode: sceneMode(mode) }),
      });
      if (kind === "default" || kind === "delete") list();
      else dialog.close();
    } catch (e) {
      error.textContent = e.message || String(e);
    }
  }
  function edit(kind) {
    action = kind;
    picker.hidden = controls.hidden = commands.hidden = true;
    editor.hidden = false;
    name.required = true;
    error.textContent = "";
    const creating = kind === "create";
    dimension.hidden = !creating;
    mode.value = modeLabel(read().world.mode).toLowerCase();
    title.textContent = creating ? "New scene" : "Rename scene";
    submit.textContent = creating ? "Create scene" : "Rename scene";
    let n = read().scenes.length + 1;
    while (read().scenes.some((s) => s.name.toLowerCase() === "scene " + n)) n++;
    name.value = creating ? "Scene " + n : picked().name;
    name.focus();
    name.select();
  }
  const add = button(controls, "New scene", () => edit("create"));
  const copy = button(controls, "Duplicate", () => request("duplicate"));
  button(controls, "Rename", () => edit("rename"));
  const boot = button(commands, "Set as start scene", () => request("default"));
  const remove = button(
    commands,
    "Delete",
    () => {
      if (confirm("Delete " + picked().name + " and its actors?")) request("delete");
    },
    "danger",
  );
  function list() {
    action = "open";
    const project = read();
    scenes.replaceChildren(
      ...project.scenes.map(
        (s) =>
          new Option(
            s.name + " (" + modeLabel(s.world.mode) + (s.id === project.default_scene ? ", start" : "") + ")",
            s.id,
          ),
      ),
    );
    scenes.value = project.active_scene;
    scenes.onchange = () => {
      boot.disabled = scenes.value === project.default_scene;
    };
    scenes.onchange();
    title.textContent = "Scenes";
    submit.textContent = "Open";
    picker.hidden = controls.hidden = commands.hidden = false;
    dimension.hidden = editor.hidden = true;
    name.required = false;
    add.disabled = copy.disabled = project.scenes.length >= 16;
    remove.disabled = project.scenes.length === 1;
    error.textContent = "";
    scenes.focus();
  }
  form.onsubmit = (event) => {
    event.preventDefault();
    request(action);
  };
  cancel.onclick = () => (action === "open" ? dialog.close() : list());
  list();
  dialog.showModal();
  if (createMode && !add.disabled) {
    edit("create");
    mode.value = createMode;
  }
}
