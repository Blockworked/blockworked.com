// Canvas controls are independent of the selected object's inspector.
const modes = [
  ["translate", "Move", "W", "M12 2v20 M2 12h20 M9 5l3-3 3 3 M9 19l3 3 3-3 M5 9l-3 3 3 3 M19 9l3 3-3 3"],
  ["rotate", "Rotate", "E", "M3 12a9 9 0 1 0 3-7 M3 2v6h6"],
  ["scale", "Scale", "R", "M4 14V4h10 M4 4l15 15 M10 20h10V10"],
  [
    "pan",
    "Pan",
    "H",
    "M6 12V7a2 2 0 0 1 4 0v4-7a2 2 0 0 1 4 0v7-5a2 2 0 0 1 4 0v6-3a2 2 0 0 1 4 0v6a7 7 0 0 1-7 7h-3c-3 0-5-2-7-5l-3-5q0-3 4 0z",
  ],
  ["orbit", "Orbit", "O", "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 3c6 4 6 14 0 18-6-4-6-14 0-18 M3 12h18"],
  ["snap", "Snap", "X", "M4 4h5v10a3 3 0 0 0 6 0V4h5v10a8 8 0 1 1-16 0z M4 9h5 M15 9h5"],
  ["camera", "Game camera", "C", "M3 5h12v14H3z M15 10l6-4v12l-6-4"],
];
export function sceneTools(root, choose) {
  const bar = document.createElement("div");
  bar.className = "scene-tools";
  bar.role = "group";
  bar.setAttribute("aria-label", "Scene tools");
  const buttons = new Map(),
    shortcuts = new Map();
  for (const [name, label, key, path] of modes) {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-keyshortcuts", key);
    button.title = label + " (" + key + ")";
    button.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
    button.onclick = () => choose(name);
    buttons.set(name, button);
    shortcuts.set("Key" + key, name);
    bar.append(button);
  }
  root.querySelector(".game-stage").append(bar);
  return {
    shortcuts,
    update(mode, snap, camera) {
      for (const [name, button] of buttons)
        button.setAttribute(
          "aria-pressed",
          String(name === "snap" ? snap : name === "camera" ? camera : !camera && mode === name),
        );
    },
  };
}
