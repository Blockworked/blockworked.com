export function grassLayer(density = 12) {
  return {
    name: "Grass",
    layer: 0,
    density,
    height: [0.12, 0.3],
    width: 0.055,
    base_color: "#325328",
    tip_color: "#A0BD62",
    variation: 0.2,
    stiffness: 0.5,
    wind: 1,
    max_slope: 40,
    fade_start: 30,
    cull_distance: 60,
    density_map: "",
    seed: 1,
  };
}

const terrainOf = (actor) => actor?.components.find((c) => c.component === "Terrain")?.terrain;
const lookOf = (actor) => actor.components.find((c) => c.component === "Look").visual;
const numeric = (label, key, value, min, max, step = "any") =>
  `<label>${label}<input name="${key}" value="${value}" type="number" min="${min}" max="${max}" step="${step}" required></label>`;
const toggle = (title, key) =>
  `<label class="game-wide game-visible"><input type="checkbox" name="${key}">${title}</label>`;

export function mountTerrain({
  canvas,
  fields,
  renderer,
  selected,
  getDraft,
  change,
  report,
  schedule,
  commitDraft,
  getWasm,
  on,
}) {
  const panel = document.createElement("fieldset");
  panel.setAttribute("aria-label", "Terrain");
  panel.innerHTML = `
  <button type="button" class="game-wide" name="add">Add terrain</button>
  <button type="button" name="brush" aria-pressed="false">Brush</button>
  <button type="button" name="remove">Remove</button>
  <label class="game-wide">Target<select name="target">
    <option value="Heights">Heights</option><option value="Holes">Holes</option>
    <option value="0">Grass</option><option value="1">Soil</option>
    <option value="2">Rock</option><option value="3">Sand</option>
  </select></label>
  <label class="game-wide">Brush action<select name="action"></select></label>
  ${numeric("Radius (m)", "brushRadius", 1.5, 0.05, 100)}
  ${numeric("Strength", "strength", 0.7, 0, 1)}
  ${numeric("Falloff", "falloff", 0.6, 0, 1)}
  ${numeric("Step (m)", "step", 0.25, 0.01, 100)}
  ${numeric("Noise size", "noise", 2, 0.01, 100)}
  <label>Layer color<input type="color" name="tint"></label>
  ${toggle("Automatic coverage", "auto")}
  ${numeric("Min slope (°)", "slopeMin", 0, 0, 90)}
  ${numeric("Max slope (°)", "slopeMax", 90, 0, 90)}
  ${numeric("Min height", "altMin", 0, -100000, 100000)}
  ${numeric("Max height", "altMax", 8, -100000, 100000)}
  ${numeric("Ridge bias", "curvature", 0, -1, 1)}
  ${numeric("Softness", "softness", 0.3, 0, 1)}
  ${numeric("Height (m)", "maxHeight", 8, 0.01, 20000)}
  ${toggle("Collide with terrain", "collision")}
  ${toggle("Grow grass", "grass")}
  ${numeric("Blades / m²", "density", 12, 0.1, 100)}
  `;
  fields.before(panel);
  const preview = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  preview.setAttribute("viewBox", "0 0 100 100");
  preview.setAttribute("preserveAspectRatio", "none");
  preview.setAttribute("aria-hidden", "true");
  preview.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
  preview.innerHTML =
    '<polygon fill="#2196ff26" stroke="#84d5ff" stroke-width="1.5" vector-effect="non-scaling-stroke"/>';
  canvas.after(preview);
  const ring = preview.firstChild;
  const clearRing = () => ring.removeAttribute("points");
  const navigate = () => canvas.matches("[data-pan],[data-orbit],[data-camera]") || space;
  const showRing = (point) => {
    if (point) ring.setAttribute("points", point.ring(f.brushRadius.valueAsNumber));
    else clearRing();
  };
  const f = panel.elements;
  let wasm,
    active = false,
    actorId,
    running = false,
    stroke,
    space = false,
    loading;
  function load() {
    if (!loading)
      loading = getWasm()
        .then((m) => {
          wasm = m;
          return m;
        })
        .catch((error) => {
          loading = null;
          throw error;
        });
    return loading;
  }
  function options() {
    const actions =
      f.target.value === "Heights"
        ? ["Raise", "Lower", "Smooth", "Flatten", "Noise", "Terrace"]
        : ["Paint", "Erase"];
    if (f.action.options[0]?.value !== actions[0])
      f.action.replaceChildren(...actions.map((name) => new Option(name, name)));
  }
  function inspect(actor, playing) {
    const look = lookOf(actor);
    const t = terrainOf(actor);
    if (playing || actorId !== actor.id || !t) {
      cancel();
      active = false;
    }
    actorId = actor.id;
    running = playing;
    const available = look.shape === "Plane" && !actor.components.some((c) => c.component === "Collider");
    panel.style.display = available ? "grid" : "none";
    panel.disabled = playing;
    fields.elements.shape.disabled = !!t;
    fields.elements.color.disabled = !!t;
    fields.elements.body.disabled = !!t;
    fields.elements.width.min = t ? "1" : "0.001";
    fields.elements.depth.min = t ? "1" : "0.001";
    if (!available) return;
    options();
    const layer = t?.layers[Number(f.target.value)];
    const rules = layer?.rules;
    f.add.style.display = t ? "none" : "";
    for (const el of [f.brush, f.remove]) el.style.display = t ? "" : "none";
    f.brush.setAttribute("aria-pressed", String(active));
    const visible = new Set();
    if (t) {
      visible.add("maxHeight").add("collision").add("grass");
      f.maxHeight.value = t.height;
      f.collision.checked = t.collision;
      f.grass.checked = !!t.grass.length;
      if (t.grass.length) {
        visible.add("density");
        f.density.value = t.grass[0].density;
      }
      if (active) {
        visible.add("target").add("action").add("brushRadius").add("strength").add("falloff");
        if (f.action.value === "Terrace") visible.add("step");
        if (f.action.value === "Noise") visible.add("noise");
        if (layer) {
          visible.add("tint");
          f.tint.value = layer.color;
          if (Number(f.target.value) > 0) visible.add("auto");
          f.auto.checked = rules.enabled;
          if (visible.has("auto") && rules.enabled) {
            visible
              .add("slopeMin")
              .add("slopeMax")
              .add("altMin")
              .add("altMax")
              .add("curvature")
              .add("softness");
            [f.slopeMin.value, f.slopeMax.value] = rules.slope;
            [f.altMin.value, f.altMax.value] = rules.height;
            f.curvature.value = rules.curvature;
            f.softness.value = rules.softness;
          }
        }
      }
    }
    for (const input of panel.querySelectorAll("label>*"))
      input.parentElement.hidden = !visible.has(input.name);
  }
  on(f.add, "click", async () => {
    const id = actorId;
    f.add.disabled = true;
    try {
      await load();
      if (actorId !== id || running) return;
      change((next) => {
        const actor = selected(next);
        if (terrainOf(actor) || lookOf(actor).shape !== "Plane") return;
        if (next.project.actors.filter(terrainOf).length >= 4)
          throw new Error("Remove a terrain before adding a fifth.");
        const look = lookOf(actor);
        const terrain = JSON.parse(wasm.web_terrain(...look.size));
        look.size = terrain.size;
        look.color = terrain.layers[0].color;
        const body = actor.components.find((c) => c.component === "Body");
        if (body) body.physics.body = "Static";
        actor.components.push({ component: "Terrain", terrain });
        active = true;
      });
    } catch (error) {
      report(error);
    } finally {
      f.add.disabled = false;
    }
  });
  on(f.remove, "click", () =>
    change((next) => {
      const actor = selected(next);
      actor.components = actor.components.filter((c) => c.component !== "Terrain");
    }),
  );
  on(f.brush, "click", async () => {
    const id = actorId;
    try {
      await load();
      if (id !== actorId || running) return;
      active = !active;
      inspect(selected(getDraft()), running);
    } catch (error) {
      report(error);
    }
  });
  on(panel, "keydown", (event) => {
    if (event.key === "Enter") event.target.blur();
  });
  on(panel, "change", ({ target }) => {
    if (!target.reportValidity()) return;
    const key = target.name;
    if (["target", "action", "strength", "falloff", "brushRadius", "step", "noise"].includes(key)) {
      inspect(selected(getDraft()), running);
      return;
    }
    change((next) => {
      const actor = selected(next);
      const t = terrainOf(actor);
      const layer = t.layers[Number(f.target.value)];
      const n = target.valueAsNumber;
      switch (key) {
        case "collision":
          t.collision = target.checked;
          break;
        case "grass":
          t.grass = target.checked ? [grassLayer()] : [];
          break;
        case "density":
          t.grass[0].density = n;
          break;
        case "maxHeight":
          t.height = n;
          break;
        case "tint":
          layer.color = target.value.toUpperCase();
          if (f.target.value === "0") lookOf(actor).color = layer.color;
          break;
        case "auto":
          layer.rules.enabled = target.checked;
          break;
        case "curvature":
        case "softness":
          layer.rules[key] = n;
          break;
        default: {
          const range = key.startsWith("slope") ? layer.rules.slope : layer.rules.height;
          range[key.endsWith("Min") ? 0 : 1] = n;
          if (range[0] > range[1]) throw new Error("Choose a minimum below the maximum.");
        }
      }
    });
  });

  // Every pointer stroke owns one working grid and commits one history entry.
  function cancel() {
    clearRing();
    if (!stroke) return;
    const { pointerId, brush } = stroke;
    stroke = null;
    brush.free();
    if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
    schedule();
  }
  function stamp(point) {
    const { brush, terrain, key, previous, radius } = stroke;
    const { x, z } = point;
    const { x: a, z: b } = previous ?? point;
    const len = Math.hypot(x - a, z - b);
    if (previous && len < radius * 0.05) return;
    const count = Math.max(1, Math.min(64, Math.ceil(len / (radius * 0.25))));
    const points = new Float32Array(2 * count);
    for (let i = 0; i < count; i++) {
      points[2 * i] = a + ((x - a) * (i + 1)) / count;
      points[2 * i + 1] = b + ((z - b) * (i + 1)) / count;
    }
    terrain[key] = brush.stamp(points);
    stroke.previous = point;
    schedule();
  }
  on(canvas, "keydown", (e) => {
    if (e.code === "Space") space = true;
    if (e.code === "Escape") cancel();
  });
  on(window, "keyup", (e) => {
    if (e.code === "Space") space = false;
  });
  on(window, "blur", () => {
    space = false;
    cancel();
  });
  on(
    canvas,
    "pointerdown",
    (event) => {
      if (
        navigate() ||
        !active ||
        running ||
        !wasm ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.button !== 0 ||
        !event.isPrimary ||
        stroke
      )
        return;
      const point = renderer.terrainPoint(event, actorId);
      if (!point) return;
      event.stopImmediatePropagation();
      if (Array.from(f).some((el) => el.offsetWidth && !el.reportValidity())) return;
      canvas.focus();
      const draft = structuredClone(getDraft());
      const terrain = terrainOf(selected(draft));
      if (!terrain) return;
      const target = f.target.value;
      const settings = {
        target:
          target === "Heights" || target === "Holes"
            ? { kind: target }
            : { kind: "Layer", layer: Number(target) },
        op: f.action.value,
        radius: f.brushRadius.valueAsNumber,
        strength: f.strength.valueAsNumber,
        falloff: f.falloff.valueAsNumber,
        step: f.step.valueAsNumber,
        scale: f.noise.valueAsNumber,
      };
      try {
        const brush = new wasm.TerrainBrush(JSON.stringify(terrain), JSON.stringify(settings));
        stroke = {
          draft,
          terrain,
          brush,
          pointerId: event.pointerId,
          radius: settings.radius,
          key: target === "Heights" ? "heights" : target === "Holes" ? "holes" : "splat",
        };
        canvas.setPointerCapture(event.pointerId);
        stamp(point);
      } catch (error) {
        cancel();
        report(error);
      }
    },
    { capture: true },
  );
  on(canvas, "pointerleave", clearRing);
  on(canvas, "wheel", clearRing);
  on(
    canvas,
    "pointermove",
    (event) => {
      if (stroke?.pointerId !== event.pointerId) {
        if (
          active &&
          !running &&
          !event.buttons &&
          !navigate() &&
          !event.altKey &&
          !event.shiftKey &&
          !event.ctrlKey
        )
          showRing(renderer.terrainPoint(event, actorId));
        else clearRing();
        return;
      }
      event.stopImmediatePropagation();
      const point = renderer.terrainPoint(event, actorId);
      showRing(point);
      try {
        if (point) stamp(point);
        else stroke.previous = null;
      } catch (error) {
        cancel();
        report(error);
      }
    },
    { capture: true },
  );
  on(
    canvas,
    "pointerup",
    (event) => {
      if (stroke?.pointerId !== event.pointerId) return;
      event.stopImmediatePropagation();
      const { draft } = stroke;
      cancel();
      commitDraft(draft);
    },
    { capture: true },
  );
  for (const type of ["lostpointercapture", "pointercancel"])
    on(canvas, type, (e) => {
      if (stroke?.pointerId === e.pointerId) cancel();
    });
  return {
    inspect,
    cancel,
    get draft() {
      return stroke?.draft;
    },
  };
}
