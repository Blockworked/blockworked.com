const uid = () => crypto.randomUUID().replaceAll("-", "");
const component = (actor, type) => actor.components.find((c) => c.component === type);
const spec = (actor) => component(actor, "CharacterController")?.controller;

export function controllerComponent(id = uid(), flat = false) {
  return {
    component: "CharacterController",
    controller: {
      id,
      enabled: true,
      center: [0, 0, 0],
      radius: flat ? 16 : 0.5,
      height: flat ? 64 : 2,
      slope_limit: 45,
      step_offset: flat ? 12 : 0.3,
      skin_width: flat ? 2 : 0.08,
      min_move_distance: flat ? 0.05 : 0.001,
      detect_collisions: true,
      overlap_recovery: true,
      layer: 1,
      up: [0, 1, 0],
    },
  };
}

const numbers = [
  ["radius", "Radius", 0.001, 50000],
  ["height", "Height", 0.002, 100000],
  ["slope_limit", "Slope (°)", 0, 90],
  ["step_offset", "Step height", 0, 100000],
  ["skin_width", "Skin width", 0.0001, 50000],
  ["min_move_distance", "Min move", 0, 100000],
  ["layer", "Layer", 1, 8],
  ...["center", "up"].flatMap((key) =>
    ["X", "Y", "Z"].map((axis, i) => [
      key + "." + i,
      (key === "center" ? "Center " : "Up ") + axis,
      -100000,
      100000,
    ]),
  ),
];
const switches = [
  ["enabled", "Enabled"],
  ["detect_collisions", "Detect collisions"],
  ["overlap_recovery", "Overlap recovery"],
];
const read = (c, path) => path.split(".").reduce((v, key) => v?.[key], c);

export function checkNumbers(c, flat = false) {
  if (
    !c ||
    ![c.center, c.up].every((v) => Array.isArray(v) && v.length === 3) ||
    !Number.isInteger(c.layer) ||
    !switches.every(([key]) => typeof c[key] === "boolean") ||
    !numbers.every(([key, , min, max]) => {
      const n = read(c, key);
      return Number.isFinite(n) && n >= min && n <= max;
    })
  )
    throw Error("Unsupported controller: check the capsule settings.");
  if (c.height < 2 * c.radius) throw Error("Choose a height at least twice the radius.");
  if (c.skin_width > c.radius) throw Error("Reduce skin width to the radius or less.");
  if (c.step_offset > c.height) throw Error("Reduce step height to fit the capsule.");
  if (!c.up.slice(0, flat ? 2 : 3).some((n) => Math.abs(n) >= 1e-6))
    throw Error("Set at least one up direction above zero.");
}

// Ordinary blocks stay editable in Code. One Simple move applies gravity once per tick.
export function arrowControls(actor, flat = false) {
  const num = (value) => ({ kind: "Number", value });
  const op = (op, ...args) => ({ kind: "Op", op, args, saved: num(0) });
  const held = (name) => op("KeyDown", { kind: "Text", value: name + " arrow" });
  const speed = (positive, negative) =>
    op("Mul", num(flat ? 200 : 4), op("Sub", held(positive), held(negative)));
  const move = {
    type: "ControllerMove",
    mode: "Simple",
    x: speed("right", "left"),
    y: num(0),
    z: flat ? num(0) : speed("down", "up"),
  };
  const block = (kind) => ({ id: uid(), kind });
  const y = Math.max(-220, ...actor.strands.map((s) => s.y)) + 260;
  return {
    id: uid(),
    x: 48,
    y,
    instructions: [block({ type: "WhenStarted" }), block({ type: "Forever", body: [block(move)] })],
  };
}

const motorFields = [
  ["walk_speed", "Walk speed", 5, 0.001],
  ["sprint_speed", "Sprint speed", 8, 0.001],
  ["crouch_speed", "Crouch speed", 2.5],
  ["ground_acceleration", "Acceleration", 50, 0.001],
  ["ground_braking", "Braking", 60, 0.001],
  ["air_acceleration", "Air accel.", 15],
  ["air_control", "Air control", 1, 0, 1],
  ["turn_speed", "Turn (°/s)", 720],
  ["gravity_scale", "Gravity", 1],
  ["terminal_fall_speed", "Terminal speed", 50, 0.001],
  ["ground_snap_distance", "Snap distance", 0.3],
  ["slide_speed", "Slide speed", 6],
  ["jump_height", "Jump height", 1.2],
  ["max_jumps", "Jumps", 1, 0, 8],
  ["jump_cut", "Jump cut", 0.5, 0, 1],
  ["coyote_time", "Coyote time", 0.1],
  ["jump_buffer", "Jump buffer", 0.1],
  ["crouch_height", "Crouch height", 1],
  ["external_drag", "Knockback drag", 20],
];
const switchesMotor = [
  ["enabled", "Motor enabled"],
  ["slide_on_steep", "Slide on steep slopes"],
  ["normalize_input", "Normalize input"],
];
const motorSelect = {
  owner: ["Player", "Script"],
  space: ["Camera", "World", "Actor"],
  player: Array.from({ length: 8 }, (_, i) => i),
};
export function motorComponent(id = uid(), flat = false) {
  const values = Object.fromEntries(motorFields.map(([key, , value]) => [key, value]));
  if (flat) {
    for (const key of [
      "walk_speed",
      "sprint_speed",
      "crouch_speed",
      "ground_acceleration",
      "ground_braking",
      "air_acceleration",
      "terminal_fall_speed",
      "ground_snap_distance",
      "slide_speed",
      "jump_height",
    ])
      values[key] *= 48;
    values.turn_speed = 0;
    values.crouch_height = 32;
  }
  return {
    component: "CharacterMotor",
    motor: {
      id,
      enabled: true,
      owner: "Player",
      player: 0,
      space: flat ? "World" : "Camera",
      top_down: false,
      ...values,
      normalize_input: true,
      slide_on_steep: false,
    },
  };
}

export function checkMotor(m, flat = false) {
  if (
    !m ||
    typeof m.top_down !== "boolean" ||
    (m.top_down && !flat) ||
    !switchesMotor.every(([key]) => typeof m[key] === "boolean") ||
    !Object.entries(motorSelect).every(([key, choices]) => choices.includes(m[key])) ||
    !Number.isInteger(m.max_jumps) ||
    !motorFields.every(
      ([key, , , min = 0, max = 100000]) => Number.isFinite(m[key]) && m[key] >= min && m[key] <= max,
    )
  )
    throw Error("Unsupported motor: check the movement settings.");
}

function mountMotor({ panel, on, change, selected, flat }) {
  const group = document.createElement("fieldset");
  group.setAttribute("aria-label", "Character motor");
  panel.after(group);
  const select = (key, title) =>
    `<label>${title}<select name="${key}">${motorSelect[key].map((value) => `<option value="${value}">${key === "player" ? value + 1 : value}</option>`).join("")}</select></label>`;
  group.innerHTML = `
    <label class="game-wide game-visible game-background"><input name="attached" type="checkbox">Character motor</label>
    <span class="game-wide dim"></span>
    ${select("owner", "Driven by")}${select("player", "Player")}${select("space", "Move space")}
    ${motorFields.map(([key, title, , min = 0, max = 100000]) => `<label>${title}<input name="${key}" type="number" step="${key === "max_jumps" ? 1 : "any"}" min="${min}" max="${max}" required></label>`).join("")}
    ${flat ? '<label class="game-wide game-visible"><input type="checkbox" name="top_down">Top-down movement</label>' : ""}
    ${switchesMotor.map(([key, title]) => `<label class="game-wide game-visible"><input type="checkbox" name="${key}">${title}</label>`).join("")}`;
  const f = group.elements;
  on(group, "keydown", (e) => {
    if (e.key === "Enter" && e.target.type === "number") e.target.blur();
  });
  on(group, "change", ({ target }) => {
    if (!target.reportValidity()) return;
    change((next) => {
      const actor = selected(next);
      if (target === f.attached) {
        if (target.checked) actor.components.push(motorComponent(undefined, flat));
        else actor.components = actor.components.filter((c) => c.component !== "CharacterMotor");
      } else {
        const m = component(actor, "CharacterMotor").motor;
        m[target.name] =
          target.type === "number" || target.name === "player"
            ? Number(target.value)
            : target.type === "checkbox"
              ? target.checked
              : target.value;
        checkMotor(m, flat);
      }
    });
  });
  return (actor, running, hasMove) => {
    const m = component(actor, "CharacterMotor")?.motor;
    group.style.display = spec(actor) ? "" : "none";
    f.attached.checked = !!m;
    group.disabled = running;
    const hint = group.querySelector("span");
    hint.hidden = !m;
    hint.textContent = hasMove
      ? "Remove any controller movement blocks to avoid moving twice."
      : m?.owner === "Script"
        ? "Use motor blocks to steer and jump."
        : flat
          ? m?.top_down
            ? "Use the arrow keys to move."
            : "Left and right move. Space jumps."
          : m?.player
            ? "Arrow keys move. Space jumps."
            : "WASD or arrows move. Space jumps, Shift sprints and C crouches.";
    for (const field of f) {
      if (field === f.attached) continue;
      field.parentElement.hidden =
        !m ||
        (flat && ["space", "turn_speed"].includes(field.name)) ||
        (field === f.player && m.owner !== "Player");
      if (!m) continue;
      if (field.type === "checkbox") field.checked = m[field.name];
      else field.value = m[field.name];
    }
  };
}

export function mountController({ fields, change, selected, on, threeD }) {
  const flat = !threeD;
  const panel = document.createElement("fieldset");
  panel.setAttribute("aria-label", "Character controller");
  fields.after(panel);
  panel.innerHTML = `
    <label class="game-wide game-visible game-background"><input name="attached" type="checkbox">Character controller</label>
    <span class="game-wide dim">Replaces this actor’s physics body.</span>
    ${switches.map(([key, label]) => `<label class="game-wide game-visible"><input name="${key}" type="checkbox">${label}</label>`).join("")}
    ${numbers.map(([key, label, min, max]) => `<label>${label}<input name="${key}" type="number" step="${key === "layer" ? 1 : "any"}" min="${min}" max="${max}" required></label>`).join("")}
    <button class="game-wide" type="button" name="arrows">Add arrow key blocks</button>`;
  const f = panel.elements;
  const inspectMotor = mountMotor({ panel, on, change, selected, flat });
  on(panel, "keydown", (event) => {
    if (event.key === "Enter" && event.target.type === "number") event.target.blur();
  });
  on(panel, "change", ({ target }) => {
    if (!target.reportValidity()) return;
    change((next) => {
      const actor = selected(next);
      if (target === f.attached) {
        actor.components = actor.components.filter(
          (c) => !["Body", "CharacterController", "CharacterMotor"].includes(c.component),
        );
        if (target.checked) {
          const item = controllerComponent(undefined, flat);
          const look = component(actor, "Look").visual;
          const { scale, stretch = [1, 1, 1] } = component(actor, "Place").placement;
          const height =
            look.shape === "Model" ? look.scale[1] : (look.size?.[1] ?? (look.height ?? 0) + look.radius * 2);
          const extent = Math.abs(height * scale * stretch[1]);
          if (extent > 0 && extent <= 1e5) item.controller.center[1] = (item.controller.height - extent) / 2;
          actor.components.push(item);
        }
        return;
      }
      const c = spec(actor);
      const [name, axis] = target.name.split(".");
      const value = target.type === "checkbox" ? target.checked : target.valueAsNumber;
      if (axis !== undefined) c[name][axis] = value;
      else c[name] = value;
      checkNumbers(c, flat);
    });
  });
  on(f.arrows, "click", () =>
    change((next) => {
      const actor = selected(next);
      actor.strands.push(arrowControls(actor, flat));
    }),
  );
  return (actor, running) => {
    const c = spec(actor);
    panel.disabled = running;
    const available =
      !!c ||
      (!["Plane", "Tilemap"].includes(component(actor, "Look")?.visual.shape) &&
        !component(actor, "Collider") &&
        !component(actor, "Joint") &&
        !component(actor, "Constraint") &&
        !component(actor, "Terrain"));
    panel.style.display = available ? "" : "none";
    if (c) fields.elements.body.parentElement.hidden = true;
    f.attached.checked = !!c;
    panel.querySelector("span").hidden = !!c || !component(actor, "Body");
    for (const field of f) {
      if (field === f.attached || field === f.arrows) continue;
      field.parentElement.hidden = !c || (flat && field.name.endsWith(".2"));
      if (!c) continue;
      if (field.type === "checkbox") field.checked = c[field.name];
      else field.value = read(c, field.name);
    }
    const hasMove = actor.strands.some((s) =>
      s.instructions.some(
        (i) =>
          i.kind.type === "ControllerMove" ||
          (Array.isArray(i.kind.body) && i.kind.body.some((b) => b.kind.type === "ControllerMove")),
      ),
    );
    inspectMotor(actor, running, hasMove);
    f.arrows.hidden = !c || hasMove || !!component(actor, "CharacterMotor");
    f.arrows.style.display = f.arrows.hidden ? "none" : "";
  };
}
