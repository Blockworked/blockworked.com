import { icon } from "./icons.js";
import { defaults } from "./surface-defaults.js";

// The subset of the native registry with independent settings and no resource IDs.
const sceneParts = {
  Room: {
    component: "Room",
    room: { size: [1280, 720], depth: 720, camera: true, blend: 0.4, stream: false },
  },
  Conveyor: { component: "Conveyor", conveyor: { speed: 96, enabled: true } },
  Hazard: {
    component: "Hazard",
    hazard: { enabled: true, knockback: 288, lift: 0.5, invulnerability: 1, message: "hurt" },
  },
};
const types = {
  ...sceneParts,
  Render: { component: "Render", visible: true, layer: 0 },
  Camera: defaults.Camera,
  Light: defaults.Light,
};
const titles = {
  Room: "Room",
  Conveyor: "Conveyor belt",
  Hazard: "Hurt volume",
  Render: "Render",
  Camera: "Camera",
  Light: "Light",
};
const supports = (type, threeD) =>
  ["Render", "Room", ...(threeD ? ["Light", "Camera"] : ["Conveyor", "Hazard"])].includes(type);

function check(valid) {
  if (!valid) throw Error("Invalid component: check the fields and scene type.");
}

export function validateComponent(part, threeD) {
  const type = part.component;
  check(Object.hasOwn(sceneParts, type) && supports(type, threeD));
  const key = type.toLowerCase();
  const value = part[key];
  const keys = Object.keys(sceneParts[type][key]);
  const linked = threeD && type === "Room" && value && Object.hasOwn(value, "doorway_3d");
  if (linked) keys.push("doorway_3d");
  check(
    Object.keys(part).length === 2 &&
      value &&
      Object.getPrototypeOf(value) === Object.prototype &&
      Object.keys(value).length === keys.length &&
      keys.every((k) => Object.hasOwn(value, k)),
  );
  const within = (v, min, max) => Number.isFinite(v) && v >= min && v <= max;
  if (type === "Room") {
    check(Array.isArray(value.size) && value.size.length === 2 && value.size.every((n) => within(n, 1, 1e6)));
    check(within(value.depth, 0.01, 1e6) && within(value.blend, 0, 5));
    check(typeof value.camera === "boolean" && typeof value.stream === "boolean");
    if (linked) {
      const door = value.doorway_3d;
      const fields = ["to", "face", "to_face", "offset", "to_offset", "size"];
      check(door && Object.getPrototypeOf(door) === Object.prototype);
      check(Object.keys(door).length === fields.length && fields.every((k) => Object.hasOwn(door, k)));
      check(typeof door.to === "string" && door.to.length > 0 && door.to.length <= 128);
      const faces = ["Left", "Right", "Top", "Bottom", "Front", "Back"];
      check(faces.includes(door.face) && faces.includes(door.to_face));
      for (const pair of [door.offset, door.to_offset, door.size]) {
        check(Array.isArray(pair) && pair.length === 2 && pair.every((n) => within(n, -1e6, 1e6)));
      }
      check(door.size.every((n) => n > 0));
    }
    return;
  }
  check(typeof value.enabled === "boolean");
  if (type === "Conveyor") check(within(value.speed, -10000, 10000));
  else {
    check(
      within(value.knockback, 0, 10000) && within(value.lift, 0, 1) && within(value.invulnerability, 0, 60),
    );
    check(
      typeof value.message === "string" && value.message.length <= 150 && !/[\x00-\x1f]/.test(value.message),
    );
  }
}

const find = (actor, type) => actor.components.find((c) => c.component === type);
const settings = (part) => (part.component === "Render" ? part : part[part.component.toLowerCase()]);
const ordered = (actor, threeD) => actor.components.filter((c) => supports(c.component, threeD));

export function putComponent(project, actor, type, copy) {
  const threeD = project.world.mode === "ThreeD";
  check(supports(type, threeD) && (!copy || copy.component === type));
  const part = structuredClone(copy ?? types[type]);
  const index = actor.components.findIndex((c) => c.component === type);
  if (index >= 0) {
    if (copy) actor.components[index] = part;
    return;
  }
  if (actor.components.length >= 26) throw Error("Actor full: remove a component first.");
  if (type === "Light" && project.actors.filter((a) => find(a, type)).length >= 8)
    throw Error("Eight lights in use: remove another light first.");
  if (type === "Camera" && project.actors.some((a) => find(a, type)))
    throw Error("Camera in use: remove the other camera first.");
  actor.components.push(part);
}

export function mountComponents({ fields, root, getDraft, change, selected, threeD }) {
  const heading = root.querySelector(".game-heading");
  const toggle = document.createElement("button");
  toggle.type = "button";
  heading.querySelector("h2").after(toggle);
  const panel = document.createElement("fieldset");
  panel.className = "component-editor";
  panel.setAttribute("aria-label", "Scene components");
  heading.after(panel);
  let scope,
    active,
    clipboard,
    detail,
    open = false;
  const key = (project, actor) => JSON.stringify([project.id, project.active_scene, actor.id]);
  const redraw = () => inspect(selected(getDraft()), fields.disabled);
  toggle.onclick = () => {
    open = !open;
    active = null;
    redraw();
  };
  panel.onkeydown = (e) => {
    if (e.key === "Enter" && e.target.tagName === "INPUT") e.target.blur();
    if (e.key === "Escape") {
      if (active) active = null;
      else open = false;
      redraw();
      toggle.focus();
    }
  };
  function inspect(actor, running) {
    const current = key(getDraft().project, actor);
    if (scope !== current) {
      active = null;
      scope = current;
    }
    toggle.disabled = running;
    toggle.textContent = open ? "Done" : "Components";
    toggle.setAttribute("aria-expanded", String(open));
    panel.hidden = !open;
    panel.disabled = running;
    if (!open) {
      panel.replaceChildren();
      detail = null;
      return;
    }
    const part = active && find(actor, active);
    if (!part) active = null;
    const type = active;
    const parts = ordered(actor, threeD);
    // Keep the next field under the pointer while a blur commits the previous one.
    const layout =
      part &&
      JSON.stringify([
        current,
        type,
        parts.map((p) => p.component),
        part.room?.camera,
        part.light?.kind,
        part.camera?.view,
      ]);
    if (part && detail?.layout === layout) {
      for (const sync of detail.fields) sync(settings(part));
      return;
    }
    detail = part ? { layout, fields: [] } : null;
    panel.replaceChildren();
    function edit(callback) {
      change((next) => {
        const a = selected(next);
        if (current !== key(next.project, a)) throw Error("Selection changed: reopen the component.");
        const live = type && find(a, type);
        if (type && !live) throw Error("Component removed: add it again before editing.");
        callback(a, live, next.project);
      });
    }
    function button(parent, label, glyph, action, text = "") {
      const b = document.createElement("button");
      b.type = "button";
      b.title = label;
      b.setAttribute("aria-label", label);
      b.append(text, icon(glyph));
      b.onclick = action;
      parent.append(b);
      return b;
    }
    function row(title, className = "component-row") {
      const el = document.createElement("div");
      el.className = "game-wide " + className;
      el.textContent = title;
      panel.append(el);
      return el;
    }
    if (!part) {
      const item = (tag) => {
        const held = find(actor, tag);
        const title = titles[tag];
        const b = button(
          panel,
          (held ? "Edit " : "Add ") + title,
          held ? "chevron-right" : "plus",
          () => {
            active = tag;
            if (held) redraw();
            else edit((a, _, project) => putComponent(project, a, tag));
          },
          title,
        );
        b.className = "game-wide component-item";
      };
      row(actor.name, "component-title");
      for (const part of parts) item(part.component);
      if (clipboard) {
        const tag = clipboard.component;
        const label = "Paste " + titles[tag];
        button(
          panel,
          label,
          "copy",
          () => {
            active = tag;
            edit((a, _, project) => putComponent(project, a, tag, clipboard));
          },
          label,
        ).className = "game-wide";
      }
      const groups = [
        ["Level", ["Room", "Camera"]],
        ["Appearance", ["Render", "Light"]],
        ["Motion and effects", ["Conveyor", "Hazard"]],
      ];
      for (const [group, tags] of groups) {
        const available = tags.filter((tag) => supports(tag, threeD) && !find(actor, tag));
        if (available.length) row(group, "component-section");
        available.forEach(item);
      }
      return;
    }
    const title = titles[type];
    const bar = row("");
    button(bar, "All components", "chevron-left", () => {
      active = null;
      redraw();
    });
    const caption = document.createElement("strong");
    caption.textContent = title;
    bar.append(caption);
    button(bar, "Copy component", "copy", () => {
      clipboard = structuredClone(find(selected(getDraft()), type));
      active = null;
      redraw();
    });
    button(bar, "Remove component", "trash-2", () =>
      edit((a, live) => a.components.splice(a.components.indexOf(live), 1)),
    );
    const order = row("");
    for (const [step, label] of [
      [-1, "Move up"],
      [1, "Move down"],
    ]) {
      const other = parts[parts.indexOf(part) + step];
      button(
        order,
        label,
        "chevron-down",
        () =>
          edit((a, live) => {
            const i = a.components.indexOf(live);
            const j = a.components.indexOf(find(a, other.component));
            if (j < 0) throw Error("Order changed: reopen the component.");
            [a.components[i], a.components[j]] = [a.components[j], a.components[i]];
          }),
        label,
      ).disabled = !other;
    }
    const data = settings(part);
    function field(path, caption, min, max) {
      const parent = document.createElement("label");
      const [name, i] = path.split(".");
      const read = (record) => (i === undefined ? record[name] : record[name][i]);
      let before = read(data);
      const input = document.createElement(Array.isArray(min) ? "select" : "input");
      if (Array.isArray(min)) {
        input.setAttribute("aria-label", caption);
        parent.className = "game-wide";
        for (const opt of min) input.add(new Option(opt.replace(/([a-z])([A-Z])/g, "$1 $2"), opt));
        input.value = before;
      } else if (typeof before === "boolean") {
        input.type = "checkbox";
        input.checked = before;
        parent.className = "game-visible game-wide";
      } else if (typeof before === "number") {
        Object.assign(input, {
          type: "number",
          value: before,
          required: true,
          min,
          max,
          step: path === "layer" ? 1 : "any",
        });
      } else {
        input.type = name === "color" ? "color" : "text";
        input.maxLength = 150;
        input.value = before;
        parent.className = "game-wide";
      }
      detail.fields.push((record) => {
        before = read(record);
        if (input.type === "checkbox") input.checked = before;
        else if (input.value !== String(before)) input.value = before;
      });
      input.onchange = () => {
        if (!panel.contains(input)) return;
        if (!input.reportValidity()) {
          input.value = before;
          return;
        }
        const value =
          input.type === "number"
            ? input.valueAsNumber
            : input.type === "checkbox"
              ? input.checked
              : input.value.trim();
        if (value === before) return;
        edit((a, live) => {
          const body = settings(live);
          const target = i === undefined ? body : body[name];
          const prop = i ?? name;
          if (target[prop] !== before) throw Error("Component changed: reopen its settings.");
          target[prop] = value;
          if (live.light && body.inner_angle > body.outer_angle)
            throw Error("Invalid cone: keep the inner angle below the outer angle.");
          if (Object.hasOwn(sceneParts, type)) validateComponent(live, threeD);
        });
      };
      if (input.type === "checkbox") parent.append(input, caption);
      else parent.append(caption, input);
      panel.append(parent);
    }
    if (type === "Room") {
      field("size.0", "Width", 1, 1e6);
      field("size.1", "Height", 1, 1e6);
      if (threeD) field("depth", "Depth", 0.01, 1e6);
      row("Use When enter room to run blocks when an actor enters this area.", "component-note");
      row("Desktop settings", "component-section");
      field("camera", "Confine camera");
      if (data.camera) field("blend", "Blend (s)", 0, 5);
      field("stream", "Stream tilemaps");
    } else if (type === "Conveyor") {
      field("enabled", "Enabled");
      field("speed", "Speed (px/s)", -10000, 10000);
      row(
        "Carries character motors standing on this actor. Use a negative speed to reverse the belt.",
        "component-note",
      );
    } else if (type === "Hazard") {
      field("enabled", "Enabled");
      field("knockback", "Knockback", 0, 10000);
      field("lift", "Lift", 0, 1);
      field("invulnerability", "Invulnerability (s)", 0, 60);
      field("message", "Message");
      row("Pushes a touching character motor and broadcasts the message.", "component-note");
    } else if (type === "Render") {
      field("visible", "Visible");
      field("layer", "Layer", -32767, 32767);
    } else if (type === "Camera") {
      field("view", "View", ["Follow", "FirstPerson", "ThirdPerson"]);
      field("fov", "Field of view", 10, 150);
      if (data.view !== "Follow") {
        field("pitch", "Pitch (°)", -89, 89);
        if (data.view === "ThirdPerson") field("distance", "Distance", 0.01, 10000);
        for (let i = 0; i < 3; i++) field("offset." + i, "Offset " + "XYZ"[i], -10000, 10000);
      }
    } else if (type === "Light") {
      field("kind", "Light type", ["Point", "Spot"]);
      field("color", "Light color");
      field("intensity", "Lumens", 0, 1e6);
      field("range", "Range", 0.01, 1e4);
      field("shadows", "Shadows");
      if (data.kind === "Spot") {
        field("inner_angle", "Inner (°)", 0, 89);
        field("outer_angle", "Outer (°)", 1, 89);
      }
    }
  }
  return inspect;
}
