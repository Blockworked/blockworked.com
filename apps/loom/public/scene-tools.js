import { icon } from "./icons.js";
import { element as el } from "./ui.js";

const modes = [
  ["translate", "Move", "W", "move"],
  ["rotate", "Rotate", "E", "rotate-cw"],
  ["scale", "Scale", "R", "scaling"],
  ["pan", "Pan", "H", "hand"],
  ["orbit", "Orbit", "O", "orbit"],
  ["snap", "Snap", "X", "magnet"],
  ["camera", "Game camera", "C", "video"],
];

// The same buttons become a drop-down in a narrow Code and Game split.
export function sceneTools(root, threeD, choose, on) {
  const toolbar = root.querySelector(".game-toolbar");
  const bar = el("div", "scene-tools");
  const trigger = el("button", "scene-tool-picker");
  trigger.type = "button";
  trigger.setAttribute("aria-expanded", "false");
  bar.role = "group";
  bar.setAttribute("aria-label", "Scene tools");
  const buttons = new Map(),
    shortcuts = new Map();
  for (const [name, label, key, glyph] of modes) {
    if (!threeD && (name === "orbit" || name === "camera")) continue;
    const button = el("button", "", icon(glyph), el("span", "", label), el("kbd", "", key));
    button.type = "button";
    button.dataset.modeTool = name;
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-keyshortcuts", key);
    button.title = label + " (" + key + ")";
    button.onclick = () => choose(name);
    buttons.set(name, button);
    shortcuts.set("Key" + key, name);
    bar.append(button);
  }
  if (threeD) bar.append(toolbar.querySelector(".game-set-camera"));
  bar.append(toolbar.querySelector('[data-tool="locate-fixed"]'));
  toolbar.prepend(trigger, bar);

  const close = () => {
    if (trigger.ariaExpanded === "true") trigger.ariaExpanded = "false";
  };
  trigger.onclick = () => {
    if (trigger.ariaExpanded === "true") return close();
    trigger.ariaExpanded = "true";
    bar.querySelector("button:enabled").focus();
  };
  bar.onclick = close;
  on(toolbar, "keydown", (e) => {
    if (e.key === "Escape" && trigger.ariaExpanded === "true") {
      close();
      trigger.focus();
      e.stopPropagation();
    }
  });
  for (const type of ["pointerdown", "focusin"])
    on(document, type, (e) => {
      if (!bar.contains(e.target) && !trigger.contains(e.target)) close();
    });

  const help = controlsDialog(threeD);
  root.append(help);
  return {
    shortcuts,
    buttons,
    showControls: () => help.showModal(),
    update(mode, snap, camera, running, painting) {
      if (running) close();
      trigger.disabled = running;
      const label = camera ? "Camera" : painting ? "Tiles" : buttons.get(mode).ariaLabel;
      trigger.title = "Scene tools (" + label + ")";
      trigger.setAttribute("aria-label", trigger.title);
      trigger.replaceChildren(label, icon("chevron-down"));
      for (const [name, button] of buttons) {
        button.disabled = running || (camera && name === "snap");
        const active = name === "snap" ? snap : name === "camera" ? camera : !camera && !painting && mode === name;
        button.setAttribute("aria-pressed", String(active && !running));
      }
    },
  };
}

function controlsDialog(threeD) {
  const title = threeD ? "3D controls" : "2D controls";
  const help = el("dialog", "game-controls");
  help.setAttribute("aria-label", title);
  const close = el("button", "", icon("x"));
  close.type = "button";
  close.setAttribute("aria-label", "Close controls");
  close.onclick = () => help.close();
  help.onkeydown = (e) => e.stopPropagation();
  help.append(el("div", "game-heading", el("h2", "", title), close));
  const entries = el("dl");
  function row(keys, description) {
    entries.append(el("dt", "", el("kbd", "", keys)), el("dd", "", description));
  }
  row("W", threeD ? "Move along the ground. Shift-drag to lift. Ctrl-drag moves a plane." : "Drag an actor to move it.");
  row("E", threeD ? "Drag a ring to rotate." : "Drag the ring around the actor to rotate.");
  row("R", threeD ? "Drag a handle to scale." : "Drag up to grow or down to shrink.");
  row("X", "Snap by " + (threeD ? "0.25 m" : "10 px") + ", 15° or 0.1 scale.");
  if (!threeD) row("Arrow keys", "Nudge the selected actor. Shift moves by 10 px.");
  row("H", "Pan. You can also drag with Space or the middle button.");
  if (threeD) {
    row("O", "Orbit. You can also drag with Alt or drag the background.");
    row("Right drag", "Look around. Fly with WASD, use Q and E for height and Shift for speed.");
    row("C", "Preview the game camera. Set camera saves your current view.");
  }
  row("F", "Center on the selected actor.");
  row("G", "Show or hide the grid.");
  row("Scroll", "Zoom in or out. On touchscreens, pinch to zoom and pan.");
  row("Esc", "Cancel a drag or stop playback.");
  help.append(el("p", "dim", "Click the scene to use keyboard shortcuts."), entries);
  return help;
}
