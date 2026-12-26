import { validateModelSource } from "./art-source.js";
import { icon } from "./icons.js";
import { element as el } from "./ui.js";

const shapes = {
  box: ["Box", "box"],
  sphere: ["Sphere", "globe"],
  cylinder: ["Cylinder", "cylinder"],
  cone: ["Cone", "cone"],
};
const palette = ["#4c97ff", "#49b69b", "#ffc052", "#ef7662", "#ad83ea", "#fafaff", "#384252", "#a97252"];
const transforms = {
  position: ["Position", -100, 100, 0.1],
  size: ["Size", 0.01, 100, 0.1],
  rotation: ["Rotation", -360, 360, 5],
};
function part(kind, color) {
  return { kind, color, position: [0, 0, 0], size: [1, 1, 1], rotation: [0, 0, 0] };
}

// Try the six adjacent positions before placing a part farther away.
function placement(parts, from, next) {
  for (let step = 1; step <= 32; step++) {
    for (const axis of [0, 1, 2]) {
      const distance = (step * (from.size[axis] + next.size[axis])) / 2;
      for (const sign of [1, -1]) {
        const value = Math.round((from.position[axis] + sign * distance) * 100) / 100;
        if (Math.abs(value) > 100) continue;
        const position = from.position.with(axis, value);
        if (!parts.some((part) => position.every((v, i) => Math.abs(v - part.position[i]) < 0.005)))
          return position;
      }
    }
  }
  return from.position;
}

function button(label, glyph, click, shortcut = "", text = true) {
  const node = el("button");
  node.type = "button";
  if (glyph) node.append(icon(glyph));
  if (text) node.append(el("span", "", label));
  node.setAttribute("aria-label", label);
  node.title = shortcut ? label + " (" + shortcut + ")" : label;
  node.onclick = click;
  return node;
}

export async function openModelBuilder({ name = "Model", source, save, useOnActor = false }) {
  if (document.querySelector("#model-builder")) return;
  const initial = source ?? { version: 1, parts: [part("box", palette[0])] };
  validateModelSource(initial);
  let model = initial,
    selected = 0,
    view,
    bake;
  const undo = [],
    redo = [];
  const dialog = el("dialog");
  dialog.id = "model-builder";
  dialog.setAttribute("aria-label", "Model builder");
  dialog.innerHTML = `
    <div class="builder-title">
      <strong>Model builder</strong>
      <input type="text" aria-label="Model name" maxlength="64" spellcheck="false" required>
    </div>
    <div class="builder-tools" role="group" aria-label="Add part"><strong>Add</strong></div>
    <div class="builder-workspace">
      <div class="builder-viewport">
        <canvas data-mode="orbit" aria-label="Model preview" aria-describedby="model-hint" tabindex="0" autofocus></canvas>
        <svg class="builder-axes" viewBox="-38 -38 76 76" aria-hidden="true">
          <g><line/><text>X</text></g><g><line/><text>Y</text></g><g><line/><text>Z</text></g>
        </svg>
        <div class="builder-loading" role="status">Preparing preview…</div>
      </div>
      <div class="builder-view">
        <div role="group" aria-label="View angle"></div>
        <div role="group" aria-label="Zoom"><span></span></div>
      </div>
    </div>
    <div class="builder-inspector">
      <div class="builder-parts">
        <strong>Parts <span class="dim"></span></strong>
        <div role="group" aria-label="Parts"></div>
        <div class="builder-actions"></div>
      </div>
      <div class="builder-settings">
        <label class="builder-shape"><strong>Shape</strong><select aria-label="Part shape"></select></label>
        <div class="builder-color">
          <strong>Color</strong>
          <input type="color" aria-label="Part color">
          <input type="text" aria-label="Color hex" maxlength="7" pattern="#[0-9A-Fa-f]{6}" required spellcheck="false">
        </div>
        <div class="builder-swatches" role="group" aria-label="Color palette"></div>
        <div class="builder-transform"></div>
      </div>
    </div>
    <div class="builder-footer">
      <span id="model-hint"></span><span role="alert"></span>
    </div>
    <dialog aria-label="Discard changes?">
      <strong>Discard changes to this model?</strong>
      <div class="buttons"><button>Keep editing</button><button class="danger">Discard</button></div>
    </dialog>`;
  const find = (selector) => dialog.querySelector(selector);
  const filename = find(".builder-title input");
  filename.value = name;
  const discard = find("dialog");
  const canvas = find("canvas");
  const hint = find("#model-hint");
  const error = find("[role=alert]");
  const list = find(".builder-parts [role=group]");
  const count = find(".builder-parts .dim");
  const shape = find(".builder-shape select");
  for (const [kind, [label]] of Object.entries(shapes)) shape.add(new Option(label, kind));
  shape.onchange = () => change({ kind: shape.value });
  const picker = find('[type="color"]');
  const hex = find(".builder-color [type=text]");
  const swatches = find(".builder-swatches");
  const settings = find(".builder-settings");
  const current = () => model.parts[selected];
  const dirty = () => model !== initial || name !== filename.value || settings.querySelector("input:invalid");
  const undoButton = button("Undo", "undo-2", () => history(undo, redo), "Ctrl+Z", false);
  const redoButton = button("Redo", "redo-2", () => history(redo, undo), "Ctrl+Shift+Z", false);
  const apply = button(useOnActor ? "Save and use" : "Save model", "save", submit, "Ctrl+S");
  apply.className = "primary";
  apply.disabled = true;
  find(".builder-title").append(undoButton, redoButton, apply, button("Close", "x", close, "Esc", false));

  const tools = find(".builder-tools");
  const addButtons = Object.entries(shapes).map(([kind, [label, glyph]]) => {
    const action = button(label, glyph, () =>
      insert(part(kind, palette[model.parts.length % palette.length])),
    );
    action.title = "Add " + kind;
    return action;
  });
  const orbit = button("Orbit", "rotate-cw", () => mode("orbit"), "O");
  const move = button("Move", "move", () => mode("move"), "M");
  tools.append(...addButtons, el("i"), orbit, move);
  function mode(tool) {
    canvas.dataset.mode = tool;
    orbit.setAttribute("aria-pressed", String(tool === "orbit"));
    move.setAttribute("aria-pressed", String(tool === "move"));
    hint.textContent =
      tool === "orbit"
        ? "Click a part to select it. Drag to orbit, Shift-drag to pan or scroll to zoom."
        : "Drag a part to move it. Use Front, Side or Top to move along two axes.";
  }
  mode("orbit");
  const angle = find(".builder-view > div");
  for (const label of ["Front", "Side", "Top"])
    angle.append(button(label, null, () => view?.orient(label.toLowerCase())));
  function reset() {
    view?.orient("angled");
    view?.sync(model.parts, selected, true);
  }
  const zoom = find('.builder-view [aria-label="Zoom"] span');
  zoom.before(button("Zoom out", "minus", () => view?.zoom(1 / 1.25), "", false));
  zoom.after(
    button("Zoom in", "plus", () => view?.zoom(1.25), "", false),
    button("Reset view", "maximize", reset, "Ctrl+0"),
  );

  const viewControls = [orbit, move, ...dialog.querySelectorAll(".builder-view button")];
  for (const control of viewControls) control.disabled = true;
  const axes = find(".builder-axes");
  function orient(directions, preset) {
    for (const item of angle.children)
      item.setAttribute("aria-pressed", String(item.title.toLowerCase() === preset));
    directions.forEach(([x, y], i) => {
      const axis = axes.children[i];
      axis.style.display = Math.hypot(x, y) < 0.32 ? "none" : "";
      axis.firstElementChild.setAttribute("x2", x * 20);
      axis.firstElementChild.setAttribute("y2", y * 20);
      axis.lastElementChild.setAttribute("x", x * 30);
      axis.lastElementChild.setAttribute("y", y * 30);
    });
  }

  const duplicate = button("Duplicate", "copy", () => insert(current()), "Ctrl+D");
  const remove = button(
    "Delete",
    "trash-2",
    () => {
      if (model.parts.length <= 1) return;
      const parts = model.parts.toSpliced(selected, 1);
      edit(parts, Math.min(selected, parts.length - 1), true);
    },
    "Delete",
  );
  find(".builder-actions").append(duplicate, remove);
  function insert(next) {
    if (model.parts.length >= 32) return;
    const position = placement(model.parts, current(), next);
    edit([...model.parts, { ...next, position }], model.parts.length, true);
  }

  function change(patch, fit = false) {
    edit(model.parts.with(selected, { ...current(), ...patch }), selected, fit);
  }
  function edit(parts, index, fit) {
    if (!valid()) return;
    if (JSON.stringify(parts) !== JSON.stringify(model.parts)) {
      undo.push({ model, selected });
      if (undo.length > 100) undo.shift();
      redo.length = 0;
      model = { version: 1, parts };
      selected = index;
    }
    refresh(fit);
  }
  function history(from, to) {
    if (!from.length) return;
    to.push({ model, selected });
    ({ model, selected } = from.pop());
    refresh(true);
  }
  function select(index) {
    if (!valid()) return;
    selected = index;
    refresh(false);
  }

  function preview(patch) {
    view?.sync(model.parts.with(selected, { ...current(), ...patch }), selected, false);
  }
  for (const color of palette) {
    const swatch = button(color, null, () => change({ color }), "", false);
    swatch.style.backgroundColor = color;
    swatches.append(swatch);
  }
  picker.oninput = () => {
    hex.value = picker.value;
    preview({ color: picker.value });
  };
  picker.onchange = () => change({ color: picker.value });
  hex.oninput = () => {
    if (hex.validity.valid) preview({ color: hex.value });
  };
  hex.onchange = () => {
    if (hex.validity.valid) change({ color: hex.value.toLowerCase() });
    else invalid(hex, "Invalid color: enter a six-digit hex value such as #4c97ff.");
  };
  function invalid(input, message) {
    error.textContent = message;
    input.focus();
  }
  const fields = {};
  function valid() {
    const input = settings.querySelector("input:invalid");
    if (input) input.onchange();
    return !input;
  }
  dialog.addEventListener(
    "pointerdown",
    (e) => {
      if (discard.open || !e.target.closest(".builder-inspector,.builder-workspace,.builder-tools")) return;
      if (!e.target.closest("input") && !valid()) {
        e.stopPropagation();
        e.preventDefault();
      }
    },
    true,
  );
  for (const [key, [label, min, max, step]] of Object.entries(transforms)) {
    const row = el("div", "", el("strong", "", label + (key === "rotation" ? " (°)" : "")));
    fields[key] = ["X", "Y", "Z"].map((axis, i) => {
      const input = el("input");
      Object.assign(input, { type: "number", min, max, step: "any", required: true });
      input.setAttribute("aria-label", label + " " + axis);
      const patch = () => ({ [key]: current()[key].with(i, input.valueAsNumber) });
      input.oninput = () => {
        if (input.validity.valid) preview(patch());
      };
      input.onchange = () => {
        if (input.validity.valid) change(patch(), key !== "rotation");
        else invalid(input, label + " out of range: enter a number from " + min + " to " + max + ".");
      };
      input.onkeydown = (e) => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault();
        const amount = (e.key === "ArrowUp" ? step : -step) * (e.shiftKey ? 10 : 1);
        const value = Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : current()[key][i];
        input.value = Math.min(max, Math.max(min, Math.round((value + amount) * 100) / 100));
        input.onchange();
      };
      row.append(el("label", "", axis, input));
      return input;
    });
    find(".builder-transform").append(row);
  }

  function refresh(fit) {
    error.textContent = "";
    undoButton.disabled = !undo.length;
    redoButton.disabled = !redo.length;
    count.textContent = model.parts.length + " / 32";
    for (const input of [...addButtons, duplicate]) input.disabled = model.parts.length >= 32;
    remove.disabled = model.parts.length === 1;
    remove.title = remove.disabled ? "A model needs at least one part" : "Delete selected part";
    while (list.children.length > model.parts.length) list.lastElementChild.remove();
    model.parts.forEach(({ kind, color }, i) => {
      const [shape, glyph] = shapes[kind];
      const label = shape + " " + (i + 1);
      let item = list.children[i];
      if (!item || item.title !== label) {
        const node = button(label, glyph, () => select(i));
        node.append(el("i"));
        if (item) item.replaceWith(node);
        else list.append(node);
        item = node;
      }
      item.lastElementChild.style.backgroundColor = color;
      item.setAttribute("aria-pressed", String(i === selected));
    });
    const active = list.children[selected];
    if (active.offsetTop < list.scrollTop) list.scrollTop = active.offsetTop;
    else if (active.offsetTop + active.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = active.offsetTop + active.offsetHeight - list.clientHeight;
    shape.value = current().kind;
    picker.value = hex.value = current().color;
    for (const swatch of swatches.children)
      swatch.setAttribute("aria-pressed", String(swatch.title === picker.value));
    for (const [key, group] of Object.entries(fields))
      group.forEach((input, i) => (input.value = current()[key][i]));
    view?.sync(model.parts, selected, fit);
  }
  function submit() {
    view?.endGesture(true);
    if (!bake || !valid()) return;
    if (!filename.value.trim() || /[\\/\x00-\x1f]/.test(filename.value)) {
      error.textContent = "Invalid model name: enter a name without slashes or control characters.";
      filename.focus();
      return;
    }
    try {
      save({ name: filename.value.trim(), source: structuredClone(model), ...bake(model) });
      finish();
    } catch (err) {
      error.textContent = err.message;
    }
  }
  function close() {
    if (dirty()) discard.showModal();
    else finish();
  }
  function unload(e) {
    if (dirty()) e.preventDefault();
  }
  function finish() {
    window.removeEventListener("beforeunload", unload);
    view?.destroy();
    dialog.close();
    dialog.remove();
  }
  discard.querySelector("button").onclick = () => discard.close();
  discard.querySelector(".danger").onclick = finish;
  dialog.oncancel = (e) => {
    e.preventDefault();
    close();
  };
  dialog.onkeydown = (e) => {
    e.stopPropagation();
    if (discard.open) return;
    const key = e.key.toLowerCase();
    if (key === "escape" && view?.endGesture(false)) {
      e.preventDefault();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && key === "s") {
      e.preventDefault();
      e.target.blur();
      submit();
      return;
    }
    if (e.target.matches("input, select")) {
      if (key === "escape" && settings.contains(e.target)) {
        e.preventDefault();
        refresh(false);
        canvas.focus();
      }
      if (key === "enter") e.target.blur();
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      if (key === "z") (e.shiftKey ? redoButton : undoButton).click();
      else if (key === "y") redoButton.click();
      else if (key === "d") duplicate.click();
      else if (key === "0") reset();
      else return;
    } else if (key === "delete" || key === "backspace") remove.click();
    else if (key === "o") orbit.click();
    else if (key === "m") move.click();
    else return;
    e.preventDefault();
  };
  document.body.append(dialog);
  window.addEventListener("beforeunload", unload);
  dialog.showModal();
  refresh(true);
  try {
    const { createBuilderView, bakeModel } = await import("./renderer3d.js");
    if (!dialog.isConnected) return;
    bake = bakeModel;
    apply.disabled = false;
    view = await createBuilderView(canvas, {
      select,
      orient,
      zoomed: (value) => (zoom.textContent = value + "%"),
      move(position, commit) {
        if (commit) change({ position });
        else fields.position.forEach((input, i) => (input.value = position[i]));
      },
    });
    if (!dialog.isConnected) return view.destroy();
    view.sync(model.parts, selected, true);
    for (const control of viewControls) control.disabled = false;
    find(".builder-loading").remove();
  } catch {
    find(".builder-loading").textContent = bake
      ? "Preview unavailable: enable hardware acceleration and reopen this model."
      : "Model tools unavailable: reload Studio and try again.";
  }
}
