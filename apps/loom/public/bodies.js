import { colliderComponent, colliderGeometry, convertBody, rigidbodyComponent } from "./body-data.js";

const shapes = (actor) => actor.components.filter((c) => c.collider).map((c) => c.collider);
const rigidbody = (actor) => actor.components.find((c) => c.rigidbody)?.rigidbody;
const visual = (actor) => actor.components.find((c) => c.component === "Look").visual;
const shapeName = (collider) => collider.geometry.shape?.kind ?? "FromLook";
const names = {
  FromLook: "Follow appearance",
  Rect: "Rectangle",
  Capsule2d: "Capsule",
  ContinuousDynamic: "Continuous dynamic",
  ContinuousSpeculative: "Continuous speculative",
};

function readPoints(text) {
  const points = text
    .trim()
    .split(/\n/)
    .map((row) =>
      row
        .trim()
        .split(/\s*,\s*|\s+/)
        .map((n) => (n ? Number(n) : NaN)),
    );
  if (points.length > 64 || points.some((p) => p.length !== 2 || !p.every(Number.isFinite)))
    throw Error("Invalid points. Enter up to 64 lines with X and Y on each line.");
  return points;
}

export function mountBodies({ fields, threeD, change, selected, on }) {
  const group = document.createElement("fieldset");
  group.className = "game-wide body-editor";
  group.setAttribute("aria-label", "Physics components");
  fields.elements.body.parentElement.after(group);
  // This nested inspector owns changes to the new component records.
  on(group, "change", (event) => event.stopPropagation());
  on(group, "keydown", (event) => {
    if (event.key === "Enter") {
      event.stopPropagation();
      if (event.target.tagName !== "TEXTAREA") event.target.blur();
    }
  });
  const active = new Map();
  const open = new Set();
  return function inspect(actor, running) {
    const parts = shapes(actor);
    const body = rigidbody(actor);
    const legacy = actor.components.find((c) => c.component === "Body")?.physics;
    group.hidden =
      !!visual(actor).tilemap ||
      actor.components.some((c) => c.component === "CharacterController" || c.component === "Terrain");
    for (const details of group.querySelectorAll("details")) {
      const title = details.firstElementChild.textContent;
      if (details.open) open.add(title);
      else open.delete(title);
    }
    group.replaceChildren();
    if (group.hidden) return;
    group.disabled = running;
    if (parts.length) fields.elements.body.parentElement.hidden = true;
    const index = Math.max(
      0,
      parts.findIndex((c) => c.id === active.get(actor.id)),
    );
    const collider = parts[index];
    const update = (edit) =>
      change((next) => {
        const a = selected(next);
        edit(a, rigidbody(a), shapes(a)[index]);
      });
    let section = group;
    function field(title, control, wide = false) {
      const label = document.createElement("label");
      if (wide) label.className = "game-wide";
      if (control.type === "checkbox") {
        label.classList.add("game-visible");
        label.append(control, title);
      } else label.append(title, control);
      section.append(label);
      return control;
    }
    function note(text) {
      const el = document.createElement("small");
      el.className = "dim game-wide";
      el.textContent = text;
      section.append(el);
    }
    function advanced(title, populate) {
      const details = document.createElement("details");
      details.className = "game-wide";
      const header = document.createElement("summary");
      header.textContent = title;
      details.open = open.has(title);
      section = document.createElement("fieldset");
      details.append(header, section);
      group.append(details);
      populate();
      section = group;
    }
    function button(text, action, wide = false) {
      const el = document.createElement("button");
      el.type = "button";
      if (wide) el.className = "game-wide";
      el.textContent = text;
      el.onclick = () => update(action);
      section.append(el);
      return el;
    }
    function menu(title, values, current, apply, wide = true) {
      const el = document.createElement("select");
      el.setAttribute("aria-label", title);
      for (const value of values)
        el.add(Array.isArray(value) ? new Option(...value) : new Option(names[value] ?? value, value));
      el.value = current;
      el.onchange = () => apply(el.value);
      return field(title, el, wide);
    }
    function input(title, value, apply, min = -1e5, max = 1e5, opts = {}) {
      const el = document.createElement("input");
      el.type = opts.type ?? "number";
      if (el.type === "number") {
        el.min = min;
        el.max = max;
        el.step = opts.integer ? 1 : "any";
        el.required = !opts.optional;
        if (opts.optional) el.placeholder = "Material";
      }
      if (el.type === "text") el.maxLength = 64;
      if (el.type === "checkbox") el.checked = value;
      else el.value = value ?? "";
      el.onchange = () => {
        if (!el.reportValidity()) return inspect(actor, running);
        const next =
          el.type === "checkbox"
            ? el.checked
            : el.type === "text"
              ? el.value.trim()
              : el.value === ""
                ? null
                : el.valueAsNumber;
        update((a, b, c) => apply(next, b, c));
      };
      return field(title, el, opts.wide);
    }
    const check = (title, value, apply, wide = true) =>
      input(title, value, apply, 0, 0, { type: "checkbox", wide });
    function add(actor) {
      const part = colliderComponent(visual(actor), threeD);
      actor.components.push(part);
      active.set(actor.id, part.collider.id);
    }
    if (!collider) {
      if (legacy) {
        button("Convert to colliders", (a) => convertBody(a, threeD), true);
        if (!threeD && (Math.abs(legacy.friction - 0.4) > 1e-6 || legacy.restitution !== 0))
          note("Conversion uses the Default material (0.4 friction, no bounce).");
      } else button("Add collider", add, true);
      return;
    }

    menu("Body type", ["Static", "Dynamic", "Kinematic"], body?.body_type ?? "Static", (kind) =>
      update((a, b) => {
        if (threeD && kind === "Static") a.components = a.components.filter((c) => !c.rigidbody);
        else if (b) b.body_type = kind;
        else a.components.push(rigidbodyComponent(kind));
      }),
    );
    if (body) {
      if (!threeD) check("Simulated", body.simulated, (v, b) => (b.simulated = v));
      if (body.body_type !== "Static")
        advanced("Rigidbody", () => {
          if (body.body_type === "Dynamic") {
            const explicit = body.mass.mode === "Explicit";
            menu(
              "Mass source",
              ["Explicit", "Density"],
              body.mass.mode,
              (mode) =>
                update((a, b) => (b.mass = mode === "Explicit" ? { mode, mass: 1 } : { mode, density: 1 })),
              false,
            );
            if (explicit) input("Mass (kg)", body.mass.mass, (v, b) => (b.mass.mass = v), 0.001, 1e6);
            else input("Density", body.mass.density, (v, b) => (b.mass.density = v), 0.001, 1e4);
            check("Use gravity", body.use_gravity, (v, b) => (b.use_gravity = v));
            if (body.use_gravity)
              input("Gravity scale", body.gravity_scale, (v, b) => (b.gravity_scale = v), -100, 100, {
                wide: true,
              });
            input("Drag", body.linear_damping, (v, b) => (b.linear_damping = v), 0, 1e4);
            input("Angular drag", body.angular_damping, (v, b) => (b.angular_damping = v), 0, 1e4);
            input("Max speed", body.max_linear_velocity, (v, b) => (b.max_linear_velocity = v), 0.01, 1e6);
            input("Max spin", body.max_angular_velocity, (v, b) => (b.max_angular_velocity = v), 0.01, 1e6);
          }
          const detection = ["Discrete", "Continuous"];
          if (threeD) detection.push("ContinuousDynamic", "ContinuousSpeculative");
          menu("Collision detection", detection, body.collision_detection, (mode) =>
            update((a, b) => (b.collision_detection = mode)),
          );
          for (const axis of threeD ? [0, 1, 2] : [0, 1])
            check(
              "Freeze position " + "XYZ"[axis],
              body.constraints.freeze_position[axis],
              (v, b) => (b.constraints.freeze_position[axis] = v),
            );
          for (const axis of threeD ? [0, 1, 2] : [2])
            check(
              "Freeze rotation " + "XYZ"[axis],
              body.constraints.freeze_rotation[axis],
              (v, b) => (b.constraints.freeze_rotation[axis] = v),
            );
        });
    }

    const type = shapeName(collider);
    menu(
      "Collider",
      parts.map((c, i) => [c.name || i + 1 + ". " + (names[shapeName(c)] ?? shapeName(c)), c.id]),
      collider.id,
      (id) => {
        active.set(actor.id, id);
        inspect(actor, running);
      },
    );
    button("Add collider", add).disabled = parts.length >= 8;
    button("Remove collider", (a) => {
      a.components = a.components.filter(
        (c) => c.collider?.id !== collider.id && (parts.length > 1 || !c.rigidbody),
      );
      active.set(actor.id, parts[Math.max(0, index - 1)].id);
    }).disabled = parts.length > 1 && collider.enabled && !parts.some((c) => c !== collider && c.enabled);
    const choices = threeD
      ? ["Box", "Sphere", "Capsule"]
      : ["Rect", "Circle", "Capsule2d", "Polygon", "Edge", "Chain"];
    menu("Collider shape", ["FromLook", ...choices], type, (kind) =>
      update((a, b, c) => (c.geometry = colliderGeometry(visual(a), threeD, kind))),
    );
    const shape = collider.geometry.shape;
    if (shape?.size)
      shape.size.forEach((v, i) =>
        input(
          ["Collider width", "Collider height", "Collider depth"][i],
          v,
          (n, b, c) => (c.geometry.shape.size[i] = n),
          0.0001,
          1e5,
        ),
      );
    if (shape?.radius != null)
      input("Collider radius", shape.radius, (v, b, c) => (c.geometry.shape.radius = v), 0.0001, 1e5);
    if (type === "Capsule") {
      input("Total height", shape.height, (v, b, c) => (c.geometry.shape.height = v), 0.0001, 1e5);
      menu("Capsule axis", ["X", "Y", "Z"], shape.axis, (axis) =>
        update((a, b, c) => (c.geometry.shape.axis = axis)),
      );
    }
    if (type === "Capsule2d")
      check("Horizontal", shape.horizontal, (v, b, c) => (c.geometry.shape.horizontal = v));
    if (type === "Edge") {
      for (const end of ["a", "b"])
        for (const i of [0, 1])
          input(
            end.toUpperCase() + " " + "XY"[i],
            shape[end][i],
            (v, b, c) => (c.geometry.shape[end][i] = v),
          );
    }
    if (shape?.points) {
      const points = document.createElement("textarea");
      points.rows = 4;
      points.maxLength = 4096;
      points.value = shape.points.map((pair) => pair.join(", ")).join("\n");
      points.onchange = () => update((a, b, c) => (c.geometry.shape.points = readPoints(points.value)));
      field("Points (X, Y)", points, true);
      if (type === "Polygon")
        note("Enter one point per line in counterclockwise order. Keep the polygon convex.");
      else check("Closed chain", shape.closed, (v, b, c) => (c.geometry.shape.closed = v));
    }
    menu(
      "Physics material",
      ["Default", "Ice", "Rubber", "No Bounce"],
      collider.material.name ?? "Default",
      (name) =>
        update((a, b, c) => {
          c.material = name === "Default" ? { kind: name } : { kind: "BuiltIn", name };
          delete c.material_overrides;
        }),
    );
    check("Is trigger", collider.trigger, (v, b, c) => {
      c.trigger = v;
      if (v) c.one_way = false;
    });
    if (!threeD && !collider.trigger)
      check("One-way collider", collider.one_way, (v, b, c) => (c.one_way = v));
    advanced("Collider properties", () => {
      input("Collider name", collider.name, (v, b, c) => (c.name = v), 0, 0, { type: "text", wide: true });
      check("Collider enabled", collider.enabled, (v, b, c) => (c.enabled = v)).disabled =
        collider.enabled && !parts.some((c) => c !== collider && c.enabled);
      check("Include in queries", collider.queryable, (v, b, c) => (c.queryable = v));
      for (const i of threeD ? [0, 1, 2] : [0, 1])
        input("Center " + "XYZ"[i], collider.center[i], (v, b, c) => (c.center[i] = v));
      for (const i of threeD ? [0, 1, 2] : [2])
        input("Angle " + "XYZ"[i] + " (°)", collider.rotation[i], (v, b, c) => (c.rotation[i] = v));
      input("Collider layer", collider.layer, (v, b, c) => (c.layer = v), 1, 8, { integer: true });
      input("Layer mask", collider.legacy_mask ?? 255, (v, b, c) => (c.legacy_mask = v), 0, 255, {
        integer: true,
      });
      if (threeD) {
        for (const [key, label] of [
          ["static_friction", "Static friction"],
          ["dynamic_friction", "Sliding friction"],
          ["bounciness", "Bounciness"],
        ]) {
          input(
            label,
            collider.material_overrides?.[key],
            (v, b, c) => {
              if (v != null) (c.material_overrides ??= {})[key] = v;
              else if (c.material_overrides) {
                delete c.material_overrides[key];
                if (!Object.keys(c.material_overrides).length) delete c.material_overrides;
              }
            },
            0,
            key === "bounciness" ? 1 : 10,
            { optional: true },
          );
        }
      }
    });
  };
}
