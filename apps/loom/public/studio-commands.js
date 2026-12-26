import { $, element as el, notice } from "./ui.js";
import { icon } from "./icons.js";

export const tabs = { code: "blocks", game: "gamepad-2", interface: "layout-grid", devices: "smartphone" };
const views = Object.keys(tabs);
const gameTools = [
  ["translate", "Move actor", "move"],
  ["rotate", "Rotate actor", "rotate-cw"],
  ["scale", "Scale actor", "scaling"],
  ["pan", "Pan", "hand"],
  ["orbit", "Orbit", "orbit"],
  ["camera", "Preview game camera", "video"],
  ["snap", "Toggle snapping", "magnet"],
  ["grid-3x3", "Toggle grid", "grid-3x3"],
  ["locate-fixed", "Center on actor", "locate-fixed"],
  ["maximize", "Fit scene", "maximize"],
  ["reset", "Reset zoom", "rotate-ccw"],
  ["circle-question-mark", "Scene controls and shortcuts", "circle-question-mark"],
];

const aliases = {
  "New drawing": "paint art brush costume",
  "New model": "mesh geometry",
  "Add ball": "circle",
  "Add square": "rectangle",
  "Add box": "cuboid",
  Actors: "hierarchy tree objects",
  Inspector: "properties transform",
  Appearance: "properties material lighting physics",
  "Run log": "console output messages",
  Download: "save local copy",
  "Reset layout": "restore window panels",
};

export function matches(commands, query) {
  const text = query.trim().toLowerCase();
  if (!text) return commands;
  const parts = text.split(/\s+/);
  const rank = ({ name }) => {
    const label = name.toLowerCase();
    return label === text ? 0 : label.startsWith(text) ? 1 : label.includes(text) ? 2 : 3;
  };
  return commands
    .filter(({ group, name, hint }) => {
      const words = [group, name, hint, aliases[name]].join(" ").toLowerCase();
      return parts.every((part) => words.includes(part));
    })
    .sort((a, b) => rank(a) - rank(b));
}

export function mountCommands({ assets, tray, scene, actor, gameAction, section, workspace, edit, openFile, tryExample }) {
  const frame = $("#code-frame");
  const menu = $("#command-menu");
  const create = $("#create-menu");
  const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? "Cmd" : "Ctrl";
  menu.prepend(icon("search"));
  menu.querySelector("kbd").textContent = mod + "+K";
  menu.title = "Search commands (" + mod + "+K)";
  menu.setAttribute("aria-keyshortcuts", "Control+k Meta+k Control+Shift+p Meta+Shift+p");
  create.prepend(icon("plus"));
  create.append(icon("chevron-down"));
  create.setAttribute("aria-label", "Create menu");
  create.title = "Create an asset, actor or scene";

  const dialog = el("dialog");
  dialog.id = "commands";
  const search = el("input");
  const list = el("div", "command-list");
  const close = el("button", "", icon("x"));
  close.type = "button";
  close.setAttribute("aria-label", "Close commands");
  close.onclick = () => dialog.close();
  const bar = el("div", "command-search", icon("search"), search, close);
  list.id = "command-list";
  search.placeholder = "Search commands";
  search.setAttribute("aria-label", search.placeholder);
  search.setAttribute("role", "combobox");
  search.setAttribute("aria-autocomplete", "list");
  search.setAttribute("aria-expanded", "true");
  search.setAttribute("aria-controls", list.id);
  search.autocomplete = "off";
  search.spellcheck = false;
  dialog.append(bar, list);
  document.body.append(dialog);

  function commands(creating) {
    const { three, editing, ready, playing, sections } = workspace();
    const items = [];
    function add(group, name, glyph, run, hint = "", keys = "") {
      items.push({ group, name, glyph, run, hint, keys });
    }
    function button(group, control, glyph, hint, keys) {
      if (control.hidden || control.disabled || control.dataset.busy) return;
      const name = control.getAttribute("aria-label") || control.textContent;
      add(group, name, glyph, () => control.click(), hint, keys);
    }
    if (ready && !playing) {
      add(
        "Assets",
        "New drawing",
        "paintbrush",
        () => edit(() => assets.newArt()),
        "Draw a vector image or sprite",
      );
      add(
        "Assets",
        "New model",
        "box",
        () => edit(() => assets.newArt(true)),
        "Build a 3D model from shapes",
      );
      add(
        "Assets",
        "Import files",
        "file-up",
        () => edit(tray.importFiles),
        "Add images, models, sounds and more",
      );
      add(
        "Assets",
        "Rust script",
        "code",
        () =>
          edit(() => {
            assets.display(true);
            $(".asset-bar [data-script]").click();
          }),
        "Write a script for your project",
      );
      const shapes = three
        ? [
            ["Cuboid", "Box", "box"],
            ["Sphere", "Sphere", "globe"],
            ["Capsule", "Capsule", "cylinder"],
            ["Plane", "Plane", "square"],
          ]
        : [
            ["Rect", "Square", "square"],
            ["Circle", "Ball", "circle"],
          ];
      for (const [shape, label, glyph] of shapes)
        add("Actors", "Add " + label.toLowerCase(), glyph, () => edit(() => actor(shape)));
      for (const mode of ["2d", "3d"])
        add("Scenes", "New " + mode.toUpperCase() + " scene", mode === "2d" ? "square" : "box", () =>
          scene(mode),
        );
    }
    if (creating) return items;
    for (const [index, key] of views.entries()) {
      const tab = $("#" + key + "-tab");
      button("Workspace", tab, tabs[key], tab.title, "Alt+" + (index + 1));
    }
    if (editing) {
      const split = $("#split-toggle");
      const paired = split.getAttribute("aria-pressed") === "true";
      button(
        "Workspace",
        split,
        "columns-2",
        paired ? "Expand Code" : "Show Code and Game together",
        mod + "+\\",
      );
      button("Panels", $("#assets-toggle"), "folder-open", "Browse project files", mod + "+Shift+A");
      for (const control of $("#panel-tools").children) {
        const on = control.getAttribute("aria-pressed") === "true";
        button("Panels", control, control.dataset.icon, on ? "Hide this panel" : control.title);
      }
    }
    button("Panels", $("#log-toggle"), "terminal", "View messages from the preview");
    button("Panels", $("#reset-layout"), "rotate-ccw", "Restore the default panels and sizes");
    button("Project", $("#project-menu"), "folder-open", "New project, rename, make a copy or open recent drafts");
    if (!$("#project-menu").disabled) {
      add("Project", "Open from device", "file-up", openFile, "Open a downloaded .blockloom project in this browser", mod + "+O");
      if (!playing) add("Project", "Try Lily Pad Launch", "play", tryExample, "Open an example with an editable drawing and 3D model");
    }
    button("Project", $("#scene"), "layout-panel-left", "Open, rename, duplicate or delete scenes");
    const keys = { "undo-2": mod + "+Z", "redo-2": mod + "+Shift+Z" };
    keys[$('#actions [aria-label="Save"]') ? "save" : "download"] = mod + "+S";
    for (const control of $("#actions").children) {
      const glyph = control.dataset.icon;
      button("Project", control, glyph, glyph === "download" ? "Export a .blockloom file" : "", keys[glyph]);
    }
    button("Playback", $("#run"), playing ? "square" : "play");
    button("Playback", $("#pause"), "pause");
    button("Playback", $("#step"), "step-forward");
    if (ready && !playing) {
      for (const label of sections)
        add("Appearance", "Edit " + label, "sliders-horizontal", () => section(label));
      for (const [name, label, glyph] of gameTools) {
        if (!three && (name === "orbit" || name === "camera")) continue;
        add("Game view", label, glyph, () => gameAction(name));
      }
    }
    return items;
  }

  let choices, rows, current;
  function select(index) {
    if (!rows.length) return;
    rows[current]?.setAttribute("aria-selected", "false");
    current = (index + rows.length) % rows.length;
    rows[current].setAttribute("aria-selected", "true");
    search.setAttribute("aria-activedescendant", rows[current].id);
    rows[current].scrollIntoView({ block: "nearest" });
  }
  function render() {
    const creating = bar.hidden;
    list.replaceChildren();
    search.removeAttribute("aria-activedescendant");
    let last;
    rows = matches(choices, search.value).map(({ group, name, glyph, run, hint, keys }, i) => {
      if (last !== group) {
        const heading = el("h3", "", group);
        if (!creating) heading.setAttribute("role", "presentation");
        list.append(heading);
      }
      last = group;
      const label = el("span", "", name);
      const row = el("button", "", icon(glyph), label);
      row.id = "command-" + i;
      row.type = "button";
      row.setAttribute("aria-label", name);
      if (!creating) {
        row.tabIndex = -1;
        row.setAttribute("role", "option");
        if (hint) label.append(el("small", "", hint));
        if (keys) row.append(el("kbd", "", keys));
      }
      row.onclick = async () => {
        dialog.close();
        try {
          await run();
        } catch (e) {
          notice(e.message || String(e));
        }
      };
      list.append(row);
      return row;
    });
    if (!rows.length) list.append(el("p", "dim", "No matching commands. Try another word."));
    current = 0;
    if (!creating) select(0);
    list.scrollTop = 0;
  }
  function placeCreate() {
    const anchor = create.getBoundingClientRect();
    dialog.style.setProperty("--anchor-left", anchor.left + "px");
    dialog.style.top = anchor.bottom + 5 + "px";
  }
  window.addEventListener("resize", () => {
    if (dialog.open && bar.hidden) placeCreate();
  });
  function open(creating) {
    if (dialog.open) return;
    if ($("main").classList.contains("covered")) {
      notice("Finish the open edit: close the menu or dialog first.");
      return;
    }
    choices = commands(creating);
    dialog.classList.toggle("create-list", creating);
    dialog.setAttribute("aria-label", creating ? "Create" : "Search commands");
    list.setAttribute("role", creating ? "group" : "listbox");
    list.setAttribute("aria-label", creating ? "Create" : "Commands");
    bar.hidden = creating;
    search.value = "";
    if (creating) placeCreate();
    else {
      dialog.style.removeProperty("--anchor-left");
      dialog.style.removeProperty("top");
    }
    render();
    dialog.showModal();
    (creating ? rows[0] : search)?.focus();
  }
  dialog.onpointerdown = (event) => {
    if (event.target !== dialog) return;
    const { top, left, right, bottom } = dialog.getBoundingClientRect();
    if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom)
      dialog.close();
  };
  dialog.onkeydown = (event) => {
    if (event.isComposing || !rows.length) return;
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const delta = event.key === "ArrowUp" ? -1 : 1;
      if (bar.hidden)
        rows[(rows.indexOf(document.activeElement) + delta + rows.length) % rows.length].focus();
      else select(current + delta);
    } else if (event.key === "Enter" && event.target === search) {
      event.preventDefault();
      rows[current]?.click();
    }
  };
  search.oninput = render;
  menu.onclick = () => open(false);
  create.onclick = () => open(true);

  function shortcut(event) {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      $("dialog[open]") ||
      $("main").classList.contains("covered")
    )
      return;
    const key = event.key.toLowerCase();
    const command = event.ctrlKey || event.metaKey;
    const inFrame = event.currentTarget !== window;
    let control;
    if (command && !event.altKey) {
      if ((key === "k" && !event.shiftKey) || (key === "p" && event.shiftKey)) control = menu;
      if (key === "o" && !event.shiftKey && !$("#project-menu").disabled) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat) openFile();
        return;
      }
      if (key === "a" && event.shiftKey) control = $("#assets-toggle");
      if (key === "\\" && !event.shiftKey) control = $("#split-toggle");
      if (key === "s" && !event.shiftKey)
        control = $('#actions [aria-label="Save"]') ?? $('#actions [data-icon="download"]');
      if (key === "z" && !inFrame && !event.target.closest("input, select, textarea, [contenteditable]"))
        control = $('#actions [aria-label="' + (event.shiftKey ? "Redo" : "Undo") + '"]');
    } else if (event.altKey && !command && !event.shiftKey && /^[1-4]$/.test(key))
      control = $("#" + views[Number(key) - 1] + "-tab");
    if (!control || control.hidden || control.disabled) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat) control.click();
  }
  window.addEventListener("keydown", shortcut);
  frame.addEventListener("load", () => frame.contentWindow.addEventListener("keydown", shortcut, true));
}
