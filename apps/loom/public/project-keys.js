const arrows = { up: "ArrowUp", left: "ArrowLeft", down: "ArrowDown", right: "ArrowRight" };
const letters = { up: "KeyW", left: "KeyA", down: "KeyS", right: "KeyD" };
const named = {
  space: ["Space", "Space"],
  enter: ["Enter", "Enter"],
  escape: ["Escape", "Esc"],
  shift: ["ShiftLeft", "Shift"],
  control: ["ControlLeft", "Ctrl"],
  alt: ["AltLeft", "Alt"],
  tab: ["Tab", "Tab"],
  backspace: ["Backspace", "Back"],
  back: ["Backspace", "Back"],
};
// Actions the character motor reads by name.
const motor = ["Left", "Right", "Up", "Down", "Jump", "Sprint", "Crouch"];

function keyCode(name) {
  if (/^[a-z]$/i.test(name)) return ["Key" + name.toUpperCase(), name.toUpperCase()];
  if (/^\d$/.test(name)) return ["Digit" + name, name];
  const arrow = /^(up|left|down|right) arrow$/.exec(name);
  if (arrow) return [arrows[arrow[1]], arrow[1]];
  return named[name];
}

// The touch controls a project needs, from the keys its own blocks read.
// Returns null if it reads none.
export function projectKeys(project) {
  const read = new Map();
  const actions = new Set();
  function add(name) {
    const key = keyCode(name);
    if (key) read.set(...key);
    return key?.[0];
  }
  function visit(value) {
    if (!value || typeof value !== "object") return;
    if (value.type === "WhenKeyPressed") add(value.key);
    if (value.type === "WhenActionPressed") actions.add(value.action);
    if (value.component === "CharacterMotor") for (const name of motor) actions.add(name);
    if (value.kind === "Op") {
      const name = value.args.at(-1)?.value;
      if (["KeyDown", "PlayerKeyDown"].includes(value.op)) add(name);
      if (/^Action(Down|Pressed|Released|Value)$/.test(value.op)) actions.add(name);
    }
    for (const child of Object.values(value)) visit(child);
  }
  for (const scene of project.scenes) visit(scene.actors);

  // One binding is enough for each action. Prefer a key that is already shown.
  const bindings = [];
  for (const action of project.settings.input.actions) {
    if (!actions.has(action.name)) continue;
    const parts = [action.bindings, ...Object.values(action.composite ?? {})];
    for (const part of parts) {
      const keys = part.filter((b) => b.binding === "Key" && keyCode(b.key)).map((b) => b.key);
      if (keys.length) bindings.push(keys);
    }
  }
  const usesArrows = Object.values(arrows).some((code) => read.has(code));
  for (const keys of bindings) {
    if (keys.some((name) => read.has(keyCode(name)[0]))) continue;
    const arrow = usesArrows && keys.find((name) => name.endsWith(" arrow"));
    add(arrow || keys[0]);
  }
  if (!read.size) return null;

  const stick = [arrows, letters].find((set, i) => Object.values(set)[i ? "every" : "some"]((c) => read.has(c)));
  const codes = Object.values(stick ?? {});
  return { stick, buttons: Object.fromEntries([...read].filter(([code]) => !codes.includes(code))) };
}

// For games without block source here, such as uploaded builds.
export const defaultKeys = {
  stick: letters,
  buttons: { KeyQ: "Q", KeyE: "E", KeyF: "F", Escape: "Esc", ShiftLeft: "Shift", Space: "Space" },
};
