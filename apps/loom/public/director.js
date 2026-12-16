import { element as el } from "./ui.js";
import { tracks, weatherFields, saveWeather, stamp, writeKey, sample } from "./director-data.js";
import { library } from "./model-data.js";
import {
  saveEnvironment,
  updateEnvironment,
  revertEnvironment,
  linkEnvironment,
  differences,
} from "./director-links.js";

function section(parent, title) {
  const fields = el("fieldset");
  fields.setAttribute("aria-label", title);
  parent.append(el("details", "game-wide", el("summary", "", title), fields));
  return fields;
}
function button(parent, label, action) {
  const b = el("button", "", label);
  b.type = "button";
  b.onclick = action;
  parent.append(b);
  return b;
}
function control(parent, label, type = "text") {
  const input = el(type === "select" ? "select" : "input");
  if (type !== "select") input.type = type;
  input.setAttribute("aria-label", label);
  const row =
    type === "checkbox"
      ? el("label", "game-visible game-wide", input, label)
      : el("label", type === "number" ? "" : "game-wide", label, input);
  parent.append(row);
  return input;
}
function number(parent, label, action, min = -1e6, max = 1e6) {
  const input = control(parent, label, "number");
  Object.assign(input, { min, max, step: "any", required: true });
  input.onkeydown = (e) => {
    if (e.key === "Enter") input.blur();
  };
  input.onchange = () => {
    if (input.reportValidity()) action(input.valueAsNumber);
  };
  return input;
}
function checkbox(parent, label, action) {
  const input = control(parent, label, "checkbox");
  input.onchange = () => action(input.checked);
  return input;
}
function options(input, entries, current) {
  input.replaceChildren(...entries.map(([key, label]) => new Option(label, key)));
  if (entries.some(([key]) => key === current)) input.value = current;
}

function links(parent, change) {
  const fields = section(parent, "Linked environment");
  const name = control(fields, "Environment name");
  name.maxLength = 64;
  const create = button(fields, "Save as asset", () =>
    change(({ project }) => {
      saveEnvironment(project, name.value);
      name.value = "";
    }),
  );
  create.className = "game-wide";
  const assets = control(fields, "Environment asset", "select");
  const apply = button(fields, "Link environment", () =>
    change(({ project }) => linkEnvironment(project, assets.value)),
  );
  apply.className = "game-wide";
  const update = button(fields, "Update asset", () => change(({ project }) => updateEnvironment(project)));
  update.title = "Update linked scenes and retain their local overrides";
  const unlink = button(fields, "Unlink", () => change(({ project }) => delete project.world.environment));
  const overrides = control(fields, "Override", "select");
  const revert = button(fields, "Revert", () =>
    change(({ project }) => revertEnvironment(project, overrides.value)),
  );
  const all = button(fields, "Revert all", () => change(({ project }) => revertEnvironment(project)));
  return (project) => {
    const { world } = project;
    const entries = library(project);
    const list = Object.entries(entries)
      .filter(([, v]) => v.environment)
      .map(([id, v]) => [id, v.name]);
    const current = world.environment?.source.path;
    const linked = current && entries[current]?.environment;
    options(assets, list, current ?? assets.value);
    assets.disabled = !!linked;
    assets.parentElement.hidden = !list.length;
    name.parentElement.hidden = create.hidden = !!linked;
    update.hidden = unlink.hidden = !linked;
    apply.hidden = !!linked || !list.length;
    const changed = linked ? differences(world, linked) : [];
    options(
      overrides,
      changed.map((k) => [k, k]),
      overrides.value,
    );
    update.disabled = !changed.length;
    overrides.parentElement.hidden = revert.hidden = all.hidden = !changed.length;
  };
}

function weather(parent, change) {
  const fields = section(parent, "Weather presets");
  const choice = control(fields, "Weather preset", "select");
  const name = control(fields, "New preset name");
  name.maxLength = 64;
  let director,
    builtins = [];
  const current = () => [...builtins, ...director.presets].find((p) => p.name === choice.value);
  const edit = (fn) =>
    change(({ project }) => {
      const d = project.world.director;
      fn(
        d,
        d.presets.findIndex((p) => p.name === choice.value),
      );
    });
  const copy = button(fields, "Save copy", () =>
    edit((d) => {
      saveWeather(d, current(), name.value);
      name.value = "";
      choice.add(new Option(d.presets.at(-1).name));
      choice.value = d.presets.at(-1).name;
    }),
  );
  const remove = button(fields, "Delete preset", () =>
    edit((d, i) => {
      if (i >= 0) d.presets.splice(i, 1);
    }),
  );
  const hint = el(
    "span",
    "game-wide",
    "Save a copy to edit. Use the “blend weather to” block to play a preset.",
  );
  fields.append(hint);
  const values = el("div", "director-values");
  const controls = Object.entries(weatherFields).map(([key, [label, min, max]]) => [
    key,
    number(values, label, (value) => edit((d, i) => (d.presets[i].values[key] = value)), min, max),
  ]);
  function sync() {
    const preset = current();
    const custom = !!preset && director.presets.includes(preset);
    copy.disabled = !preset;
    copy.className = custom ? "" : "game-wide";
    remove.hidden = !custom;
    hint.hidden = custom;
    if (!custom) return values.remove();
    if (!values.parentElement) fields.append(values);
    for (const [key, input] of controls) input.value = preset.values[key];
  }
  choice.onchange = sync;
  name.onkeydown = (e) => {
    if (e.key === "Enter") copy.click();
  };
  return (d, list) => {
    director = d;
    builtins = list;
    options(
      choice,
      [...list, ...d.presets].map((p) => [p.name, p.name]),
      choice.value,
    );
    sync();
  };
}

function graph(fields, edit) {
  const canvas = el("canvas", "game-wide");
  canvas.width = 480;
  canvas.height = 268;
  canvas.setAttribute("aria-label", "Director curve");
  canvas.title = "Click to add a key. Drag to move it. Double-click to remove it.";
  fields.append(canvas);
  const ctx = canvas.getContext("2d");
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  let track, selected, hour, low, high, drag;
  const x = (t) => 32 + (192 * t) / 24;
  const y = (v) => clamp(110 - (100 * (v - low)) / (high - low), 10, 110);
  function draw(data, index) {
    if (!fields.parentElement.open) return;
    const style = getComputedStyle(canvas);
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, 240, 134);
    ctx.strokeStyle = style.getPropertyValue("--border");
    ctx.fillStyle = style.getPropertyValue("--dim");
    ctx.font = "11px sans-serif";
    ctx.textAlign = "center";
    ctx.beginPath();
    for (const t of [0, 6, 12, 18, 24]) {
      ctx.fillText(String(t), x(t), 126);
      ctx.moveTo(x(t), 10);
      ctx.lineTo(x(t), 110);
    }
    for (const v of [low, (low + high) / 2, high]) {
      ctx.fillText(String(+v.toFixed(3)), 16, y(v) + 3, 26);
      ctx.moveTo(32, y(v));
      ctx.lineTo(224, y(v));
    }
    ctx.stroke();
    ctx.fillRect(x(hour), 10, 1, 100);
    ctx.strokeStyle = style.getPropertyValue("--accent");
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (data.keys.length) for (let i = 0; i <= 192; i++) ctx.lineTo(32 + i, y(sample(data, i / 8)));
    ctx.stroke();
    for (const [i, key] of data.keys.entries()) {
      ctx.beginPath();
      ctx.arc(x(key.time), y(key.value), i === index ? 4.5 : 3.5, 0, 2 * Math.PI);
      ctx.fillStyle = style.getPropertyValue(i === index ? "--text" : "--accent");
      ctx.fill();
    }
  }
  const point = (e) => {
    const rect = canvas.getBoundingClientRect();
    const px = (240 * (e.clientX - rect.left)) / rect.width,
      py = (134 * (e.clientY - rect.top)) / rect.height;
    const index = track.keys.findIndex((k) => Math.hypot(x(k.time) - px, y(k.value) - py) <= 8);
    return {
      index,
      time: clamp(Math.round((px - 32) * 12.5) / 100, 0, 23.99),
      value: +clamp(low + ((110 - py) / 100) * (high - low), low, high).toFixed(4),
    };
  };
  canvas.onpointerdown = (e) => {
    if (e.button !== 0 || !e.isPrimary || fields.matches(":disabled")) return;
    e.preventDefault();
    drag = point(e);
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (!drag || !canvas.hasPointerCapture(e.pointerId)) return;
    const { time, value } = point(e);
    const preview = { ...track };
    try {
      const i = writeKey(preview, drag.index, {
        in_tangent: 0,
        out_tangent: 0,
        ...track.keys[drag.index],
        time,
        value,
      });
      draw(preview, i);
    } catch {
      draw(track, selected);
    }
  };
  canvas.onpointerup = (e) => {
    if (!drag || !canvas.hasPointerCapture(e.pointerId)) return;
    const { time, value } = point(e);
    const { index, time: t, value: v } = drag;
    drag = null;
    if (index >= 0 && time === t && value === v) edit(index);
    else edit(index, { time, value });
  };
  canvas.onlostpointercapture = () => {
    if (drag) {
      drag = null;
      draw(track, selected);
    }
  };
  canvas.ondblclick = (e) => {
    if (fields.matches(":disabled")) return;
    const { index } = point(e);
    if (index >= 0) edit(index, null);
  };
  return (data, index, clock, range) => {
    track = data;
    selected = index;
    hour = clock;
    [, low, high] = range;
    draw(track, index);
  };
}

export function installDirector(parent, change, getWasm) {
  const root = el("div", "game-wide director");
  parent.append(root);
  const showLinks = links(root, change);
  const fields = section(root, "Director");
  let d,
    index = 0,
    moments = [],
    builtins = [],
    project;
  const edit = (fn) => change(({ project }) => fn(project.world.director));
  const enabled = checkbox(fields, "Enable Director", (v) => edit((data) => (data.enabled = v)));
  const loop = checkbox(fields, "Loop day", (v) => edit((data) => (data.loop_enabled = v)));
  const clock = number(fields, "Start hour", (v) => edit((data) => (data.time_of_day = v)), 0, 23.999999);
  const length = number(
    fields,
    "Seconds per day",
    (v) =>
      edit((data) => {
        if (v > 0 && v < 0.001) throw Error("Enter 0 to freeze the clock or at least 0.001 seconds.");
        data.day_length = v;
      }),
    0,
    86400,
  );
  length.title = "Use 0 for a fixed time of day";
  const stamps = el("div", "game-wide director-stamps");
  fields.append(stamps);
  const track = control(fields, "Curve track", "select");
  options(
    track,
    Object.entries(tracks).map(([key, [label]]) => [key, label]),
  );
  const cycle = checkbox(fields, "Loop past midnight", (v) =>
    edit((data) => (data[track.value].loop_enabled = v)),
  );
  function keyEdit(i, patch) {
    if (patch === undefined) {
      index = i;
      syncTrack();
      return;
    }
    edit((data) => {
      const t = data[track.value];
      if (patch === null) t.keys.splice(i, 1);
      else index = writeKey(t, i, { in_tangent: 0, out_tangent: 0, ...t.keys[i], ...patch });
    });
  }
  const draw = graph(fields, keyEdit);
  const add = button(fields, "Add at start hour", () =>
    keyEdit(-1, { time: d.time_of_day, value: sample(d[track.value], d.time_of_day) ?? 0 }),
  );
  const remove = button(fields, "Remove key", () => keyEdit(index, null));
  const step = (offset) => () => {
    const n = d[track.value].keys.length;
    index = (index + offset + n) % n;
    syncTrack();
  };
  const previous = button(fields, "Previous key", step(-1)),
    next = button(fields, "Next key", step(1));
  const keyControls = ["Key hour", "Key value", "In tangent", "Out tangent"].map((label, i) => {
    const key = ["time", "value", "in_tangent", "out_tangent"][i];
    return [
      key,
      number(fields, label, (v) => keyEdit(index, { [key]: v }), ...(i === 0 ? [0, 23.999999] : [])),
    ];
  });
  const showWeather = weather(root, change);
  track.onchange = () => {
    index = 0;
    syncTrack();
  };
  function syncTrack() {
    const data = d[track.value];
    index = Math.max(0, Math.min(index, data.keys.length - 1));
    const key = data.keys[index];
    cycle.checked = data.loop_enabled;
    draw(data, index, d.time_of_day, tracks[track.value]);
    remove.hidden = !key;
    add.className = key ? "" : "game-wide";
    previous.hidden = next.hidden = data.keys.length < 2;
    for (const [k, input] of keyControls) {
      input.parentElement.hidden = !key;
      if (key) input.value = key[k];
    }
  }
  function sync(next) {
    project = next;
    d = project.world.director;
    enabled.checked = d.enabled;
    loop.checked = d.loop_enabled;
    clock.value = d.time_of_day;
    length.value = d.day_length;
    syncTrack();
    showWeather(d, builtins);
    showLinks(project);
  }
  const message = el("span", "game-wide", "Loading presets…");
  stamps.append(message);
  let loading;
  root.addEventListener(
    "toggle",
    (e) => {
      if (e.target.open && e.target === fields.parentElement) syncTrack();
      if (!e.target.open || loading || e.target === root.firstElementChild) return;
      loading = getWasm()
        .then((wasm) => {
          [moments, builtins] = JSON.parse(wasm.director_presets());
          stamps.replaceChildren();
          for (const [label, template] of moments)
            button(stamps, label, () =>
              edit((data) => {
                stamp(data, template);
                index = data[track.value].keys.findIndex((k) => k.time === template.time_of_day);
              }),
            );
          sync(project);
        })
        .catch(() => {
          message.textContent = "Could not load presets. Reopen the panel to retry.";
          loading = null;
        });
    },
    true,
  );
  return sync;
}
