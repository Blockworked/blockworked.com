export const jointKinds = ["Fixed", "Hinge", "Ball", "Slider", "Spring", "Distance", "Wheel", "Configurable"];
export const motors = ["Hinge", "Slider", "Wheel"];
export const axisModes = ["Locked", "Limited", "Free"];
export const motorModes = ["Off", "Velocity", "Position"];
export const maxJoints = 8;
const links = (actor) => actor.components.filter((c) => ["Joint", "Constraint"].includes(c.component));
const spec = (c) => c.constraint ?? c.joint;
const body = (actor) => actor?.components.some((c) => c.component === "Body" || c.component === "Collider");
const axisFor = (kind) => (["Hinge", "Wheel"].includes(kind) ? [0, 0, 1] : [1, 0, 0]);

export function constraint(kind = "Fixed", id = crypto.randomUUID().replaceAll("-", "")) {
  return {
    component: "Constraint",
    constraint: {
      id,
      name: "",
      enabled: true,
      kind,
      target: "",
      anchor: [0, 0, 0],
      connected_anchor: [0, 0, 0],
      auto_configure: true,
      axis: axisFor(kind),
      connected_axis: axisFor(kind),
      limit: { enabled: false, min: 0, max: 0 },
      motor: { mode: "Off", target: 0, max_force: 0, stiffness: 100, damping: 10 },
      spring: { stiffness: 100, damping: 10, rest_length: 1 },
      min_distance: 0,
      max_distance: 1,
      axes: Array(6).fill("Locked"),
      axis_limits: Array.from({ length: 6 }, () => [0, 0]),
      break_force: null,
      break_torque: null,
      enable_collision: false,
      break_message: "",
    },
  };
}

// Game view deletes actors directly. Match core Scene::remove_actor.
export function reconcileJoints(actors) {
  const lookup = new Map(actors.map((a) => [a.id, a]));
  for (const owner of actors) {
    for (const c of links(owner)) {
      const target = spec(c).target;
      if (target && !lookup.has(target)) {
        owner.components.splice(owner.components.indexOf(c), 1);
      } else if (!body(owner) || (target && !body(lookup.get(target)))) {
        throw Error("Connected body: remove the joint before turning off physics.");
      }
    }
  }
}

export function mountJoints({ fields, selected, getDraft, change, threeD }) {
  const choices = jointKinds.filter((kind) => threeD || kind !== "Ball");
  const units = threeD ? "m" : "px";
  const group = document.createElement("fieldset");
  group.setAttribute("aria-label", "Joints");
  fields.after(group);
  const active = new Map();
  return function inspect(actor, running) {
    const parts = links(actor);
    group.replaceChildren();
    group.disabled = running;
    group.hidden = !body(actor) && !parts.length;
    if (group.hidden) return;
    const key = actor.id;
    const index = Math.min(active.get(key) ?? 0, Math.max(0, parts.length - 1));
    const c = parts[index];
    const s = c && spec(c);
    const button = (text, onClick) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = text;
      b.onclick = onClick;
      group.append(b);
      return b;
    };
    function field(title, input, wide = false) {
      const label = document.createElement("label");
      if (input.type === "checkbox") {
        label.className = "game-wide game-visible";
        label.append(input, title);
      } else {
        if (wide) label.className = "game-wide";
        label.append(title, input);
      }
      group.append(label);
    }
    function list(title, items, value, set) {
      const select = document.createElement("select");
      select.setAttribute("aria-label", title);
      for (const item of items) select.add(new Option(...(Array.isArray(item) ? item : [item, item])));
      select.value = String(value);
      select.onchange = () => set(select.value);
      field(title, select, true);
    }
    function update(path, value) {
      change((next) => {
        const owner = selected(next);
        const part = links(owner)[index],
          data = spec(part);
        const keys = path.split(".");
        const last = keys.pop();
        keys.reduce((a, k) => a[k], data)[last] = value;
        if (part.constraint) {
          if (
            path === "limit.enabled" &&
            value &&
            ["Hinge", "Ball"].includes(data.kind) &&
            (data.limit.min < -180 || data.limit.max > 180)
          ) {
            data.limit.min = -180;
            data.limit.max = 180;
          }
          if (path === "kind") {
            data.axis = !threeD && value === "Wheel" ? [1, 0, 0] : axisFor(value);
            data.connected_axis = [...data.axis];
            data.limit = { enabled: false, min: 0, max: 0 };
            if (!motors.includes(value)) data.motor.mode = "Off";
            if (["Hinge", "Wheel", "Ball"].includes(value)) {
              const legacy = owner.components.find((part) => part.physics);
              if (legacy) legacy.physics.lock_rotation = false;
              const rigid = owner.components.find((part) => part.rigidbody);
              if (rigid) rigid.rigidbody.constraints.freeze_rotation.fill(false);
            }
          }
          if (Math.hypot(...data.axis) < 0.0001) throw Error("Empty joint axis: set a nonzero direction.");
          if (
            (data.limit.enabled && data.limit.min > data.limit.max) ||
            data.min_distance > data.max_distance ||
            data.axis_limits.some(([a, b]) => a > b)
          )
            throw Error("Reversed range: put the lower limit first.");
          const names = links(owner)
            .filter((p) => p.constraint)
            .map((p, i) => (p.constraint.name || String(i + 1)).toLowerCase());
          if (new Set(names).size !== names.length) throw Error("Joint name in use: choose another name.");
        }
      });
    }
    function input(path, title, type = "number", min = -1e6, max = 1e6) {
      const el = document.createElement("input");
      const value = path.split(".").reduce((a, k) => a[k], s);
      el.name = path;
      el.type = type;
      const optional = path === "break_force" || path === "break_torque";
      if (type === "number") {
        el.required = !optional;
        el.min = min;
        el.max = max;
        el.step = "any";
        if (optional) el.placeholder = "Never";
      }
      if (type === "text") el.maxLength = 80;
      if (type === "checkbox") el.checked = value;
      else el.value = value ?? "";
      el.onkeydown = (e) => {
        if (e.key === "Enter") el.blur();
      };
      el.onchange = () => {
        if (!el.reportValidity()) return;
        update(
          path,
          type === "checkbox"
            ? el.checked
            : type === "number"
              ? el.value === ""
                ? null
                : el.valueAsNumber
              : el.value.trim(),
        );
      };
      field(title, el, type === "text");
    }
    function vector(path, title) {
      for (let i = 0; i < (threeD ? 3 : 2); i++) input(path + "." + i, title + " " + "XYZ"[i]);
    }
    if (parts.length) {
      let order = 0;
      const opts = parts.map((p, i) => {
        if (p.constraint) order++;
        const name = p.constraint ? p.constraint.name || String(order) : "Legacy";
        return [name + " (" + spec(p).kind + ")", i];
      });
      list("Joint", opts, index, (v) => {
        active.set(key, Number(v));
        inspect(actor, running);
      });
    }
    const add = button("Add joint", () =>
      change((next) => {
        const owner = selected(next);
        const part = constraint();
        const others = links(owner).filter((p) => p.constraint);
        const used = new Set(others.map((p, i) => (p.constraint.name || String(i + 1)).toLowerCase()));
        if (used.has(String(others.length + 1))) {
          let n = 1;
          while (used.has("joint " + n)) n++;
          part.constraint.name = "Joint " + n;
        }
        owner.components.push(part);
        active.set(key, parts.length);
      }),
    );
    add.disabled = parts.filter((c) => c.constraint).length >= maxJoints;
    if (!parts.length) {
      add.className = "game-wide";
      return;
    }
    button("Remove joint", () =>
      change((next) => {
        const owner = selected(next);
        owner.components.splice(owner.components.indexOf(links(owner)[index]), 1);
        active.set(key, Math.max(0, index - 1));
      }),
    );
    const legacy = !!c.joint;
    const { kind } = s;
    const targets = getDraft()
      .project.actors.filter((a) => a.id !== key && body(a))
      .map((a) => [a.name, a.id]);
    if (!legacy) {
      input("name", "Joint name", "text");
      input("enabled", "Enabled", "checkbox");
      targets.unshift(["World", ""]);
    }
    list("Joint type", legacy ? ["Fixed", "Hinge", "Rope"] : choices, kind, (v) => update("kind", v));
    list("Connect to", targets, s.target, (v) => update("target", v));
    vector("anchor", "Anchor");
    if (legacy) {
      if (kind === "Rope") input("length", "Rope length", "number", 0.01);
      return;
    }
    const axial = (motors.includes(kind) || kind === "Configurable") && (threeD || kind !== "Hinge");
    if (axial) vector("axis", "Axis");
    input("auto_configure", "Auto anchor", "checkbox");
    if (!s.auto_configure) {
      vector("connected_anchor", "Other");
      if (axial) vector("connected_axis", "Other axis");
    }
    if (kind === "Distance") {
      input("min_distance", "Min length", "number", 0);
      input("max_distance", "Max length", "number", 0.001);
    }
    if (motors.includes(kind) || kind === "Ball" || kind === "Spring") {
      input("limit.enabled", "Limit travel", "checkbox");
      if (s.limit.enabled) {
        const limit = ["Hinge", "Ball"].includes(kind) ? 180 : 1e6;
        for (const k of ["min", "max"])
          input("limit." + k, k === "min" ? "Lower" : "Upper", "number", -limit, limit);
      }
    }
    if (motors.includes(kind)) {
      list("Joint motor", motorModes, s.motor.mode, (v) => update("motor.mode", v));
      if (s.motor.mode !== "Off") {
        const linear = kind === "Slider",
          velocity = s.motor.mode === "Velocity";
        input(
          "motor.target",
          velocity
            ? linear
              ? `Speed (${units}/s)`
              : "Speed (°/s)"
            : linear
              ? `Target (${units})`
              : "Angle (°)",
        );
        input("motor.max_force", "Max force", "number", 0);
        input("motor.stiffness", "Stiffness", "number", 0);
        input("motor.damping", "Damping", "number", 0);
      }
    }
    if (kind === "Wheel" || kind === "Spring") {
      if (kind === "Spring") input("spring.rest_length", "Rest length", "number", 0);
      input("spring.stiffness", "Spring", "number", 0);
      input("spring.damping", "Spring drag", "number", 0);
    }
    if (kind === "Configurable") {
      for (const [i, label] of ["Slide X", "Slide Y", "Slide Z", "Turn X", "Turn Y", "Turn Z"].entries()) {
        if (!threeD && ![0, 1, 5].includes(i)) continue;
        list(label, axisModes, s.axes[i], (v) => update("axes." + i, v));
        if (s.axes[i] === "Limited") {
          const max = i < 3 ? 1e6 : 180;
          input("axis_limits." + i + ".0", "Lower", "number", -max, max);
          input("axis_limits." + i + ".1", "Upper", "number", -max, max);
        }
      }
    }
    input("enable_collision", "Collide with target", "checkbox");
    input("break_force", "Break force", "number", 0.000001);
    input("break_torque", "Break torque", "number", 0.000001);
    input("break_message", "Broadcast on break", "text");
  };
}
