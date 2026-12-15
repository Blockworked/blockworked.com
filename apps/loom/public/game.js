import { createRenderer, pickActor } from "./gpu.js";
import { icon } from "./icons.js";

const component = (actor, type) => actor.components.find(c => c.component === type);
const placement = actor => component(actor, "Place").placement;
const visual = actor => component(actor, "Look").visual;
const selected = draft => draft.project.actors.find(a => a.id === draft.selected_actor) ?? draft.project.actors[0];
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const round = x => Math.round(x * 100) / 100;

function newActor(actors, [x, y]) {
  let name = "Actor";
  for (let n = 2; actors.some(actor => actor.name === name); n++) name = "Actor " + n;
  return {
    id: crypto.randomUUID().replaceAll("-", ""), name,
    components: [
      { component: "Place", placement: { position: [round(x), round(y), 0], rotation: [0, 0, 0], scale: 1 } },
      { component: "Look", visual: { shape: "Rect", color: "#4C97FF", size: [60, 60] } },
      { component: "Render", visible: true, layer: 0 },
    ],
    strands: [], floating_values: [], comments: [], variables: [], lists: [], dicts: [], block_defs: [],
  };
}

function editProperty(draft, key, value) {
  const actor = selected(draft), place = placement(actor), look = visual(actor);
  switch (key) {
    case "name":
      value = value.trim();
      if (!value || draft.project.actors.some(a => a !== actor && a.name === value)) {
        throw new Error("Choose a unique actor name.");
      }
      actor.name = value;
      break;
    case "x": place.position[0] = value; break;
    case "y": place.position[1] = value; break;
    case "rotation": place.rotation[2] = value; break;
    case "scale": place.scale = value; break;
    case "color": look.color = value.toUpperCase(); break;
    case "background": draft.project.world.background = value.toUpperCase(); break;
    case "shape":
      if (look.shape === value) return;
      if (value === "Circle") {
        look.radius = Math.min(...look.size) / 2;
        delete look.size;
      } else {
        const size = Math.min(100000, look.radius * 2);
        look.size = [size, size];
        delete look.radius;
      }
      look.shape = value;
      break;
    case "width": look.size[0] = value; break;
    case "height": look.size[1] = value; break;
    case "radius": look.radius = value; break;
    case "layer":
    case "visible": {
      let render = component(actor, "Render");
      if (!render) {
        render = { component: "Render", layer: 0, visible: true };
        actor.components.push(render);
      }
      render[key] = value;
      break;
    }
  }
}

export async function mountGame(container, { getDraft, commit, startPreview }) {
  const root = document.createElement("section");
  root.className = "game-view";
  root.innerHTML = `
    <div class="game-main">
      <div class="game-toolbar">
        <button type="button" class="primary" data-tool="play">Play</button>
        <button type="button" data-tool="undo-2" title="Undo"></button>
        <button type="button" data-tool="redo-2" title="Redo"></button>
        <span class="game-spacer"></span>
        <button type="button" data-tool="grid-3x3" title="Show grid" aria-pressed="true"></button>
        <button type="button" data-tool="minus" title="Zoom out"></button>
        <button type="button" data-tool="reset" title="Reset view">100%</button>
        <button type="button" data-tool="plus" title="Zoom in"></button>
        <button type="button" data-tool="maximize" title="Fit scene"></button>
      </div>
      <div class="game-stage">
        <canvas tabindex="0" aria-label="Game view"></canvas>
        <div class="game-bubbles"></div>
        <div class="game-error" role="alert" hidden></div>
      </div>
      <div class="game-status"><span></span><span></span></div>
    </div>
    <aside class="game-properties" aria-label="Scene">
      <div class="game-heading"><h2>Actors</h2><button type="button" data-tool="add" title="Add actor"></button></div>
      <div class="game-actors" aria-label="Actors"></div>
      <div class="game-heading"><h2>Inspector</h2>
        <button type="button" data-tool="locate-fixed" title="Center on actor"></button>
        <button type="button" data-tool="trash-2" title="Delete actor"></button>
      </div>
      <fieldset>
        <label class="game-wide">Name<input name="name" maxlength="150" required></label>
        <label>X<input name="x" type="number" min="-1000000" max="1000000" step="any" required></label>
        <label>Y<input name="y" type="number" min="-1000000" max="1000000" step="any" required></label>
        <label>Rotation (°)<input name="rotation" type="number" min="-1000000" max="1000000" step="any" required></label>
        <label>Scale<input name="scale" type="number" min="-1000" max="1000" step="any" required></label>
        <label>Shape<select name="shape"><option value="Rect">Rectangle</option><option value="Circle">Circle</option></select></label>
        <label>Color<input name="color" type="color"></label>
        <label>Width<input name="width" type="number" min="0.001" max="100000" step="any" required></label>
        <label>Height<input name="height" type="number" min="0.001" max="100000" step="any" required></label>
        <label>Radius<input name="radius" type="number" min="0.001" max="100000" step="any" required></label>
        <label>Layer<input name="layer" type="number" min="-32767" max="32767" required></label>
        <label class="game-visible"><input name="visible" type="checkbox">Visible</label>
        <label class="game-wide game-background">Background<input name="background" type="color"></label>
      </fieldset>
    </aside>`;
  container.replaceChildren(root);
  const find = selector => root.querySelector(selector);
  const canvas = find("canvas"), list = find(".game-actors"), fields = find("fieldset");
  const bubbles = find(".game-bubbles"), error = find(".game-error"), hint = find(".game-status span");
  const tools = Object.fromEntries(Array.from(root.querySelectorAll("[data-tool]"), button => {
    const key = button.dataset.tool;
    if (key !== "reset") button.prepend(icon(key === "add" ? "plus" : key));
    if (button.title) button.setAttribute("aria-label", button.title);
    return [key, button];
  }));
  const renderer = await createRenderer(canvas);
  find(".game-status span:last-child").textContent = renderer.backend;
  const events = new AbortController();
  const on = (target, event, fn, options = {}) => target.addEventListener(event, fn, { ...options, signal: events.signal });
  const undo = [], redo = [], keys = new Set();
  let draft = getDraft(), gesture = null, runtime = null, running = false, disposed = false;
  let center = [0, 0], zoom = 1, grid = true, frame = 0, generation = 0, previous = 0;
  let autoFit = true;

  function report(reason) {
    error.hidden = !reason;
    error.textContent = reason?.message || (reason ? String(reason) : "");
  }

  function commitDraft(next, source, destination) {
    const { actors, world, scenes } = next.project;
    scenes[0].actors = actors;
    scenes[0].world = world;
    try {
      commit(next);
      source?.pop();
      if (destination) {
        destination.push(draft);
        if (destination.length > 20) destination.shift();
        if (!source) redo.length = 0;
      }
      draft = next;
      report();
    } catch (e) {
      report(e);
    }
    inspect();
  }

  function change(edit) {
    if (running || gesture) return;
    const next = structuredClone(draft);
    try {
      edit(next);
      commitDraft(next, null, undo);
    } catch (e) {
      report(e);
      inspect();
    }
  }

  function travel(source, destination) {
    if (source.length && !running && !gesture) commitDraft(structuredClone(source.at(-1)), source, destination);
  }

  function inspect() {
    const actor = selected(draft), place = placement(actor), look = visual(actor), render = component(actor, "Render");
    tools["undo-2"].disabled = running || !undo.length;
    tools["redo-2"].disabled = running || !redo.length;
    tools["trash-2"].disabled = running || draft.project.actors.length < 2;
    tools.add.disabled = running || draft.project.actors.length >= 128;
    tools["grid-3x3"].disabled = running;
    fields.disabled = running;
    find(".game-stage").toggleAttribute("data-playing", running);
    tools.play.replaceChildren(icon(running ? "square" : "play"), running ? "Stop" : "Play");
    hint.textContent = running ? "Preview · Esc to stop" : "Drag an actor to move it. Drag the background to pan.";
    // Reuse buttons so committing a field on blur preserves the pending row click.
    const actors = draft.project.actors;
    const changed = list.childElementCount !== actors.length ||
      actors.some((a, i) => list.children[i].dataset.id !== a.id);
    if (changed) {
      list.replaceChildren(...actors.map(a => {
        const row = document.createElement("button");
        row.type = "button";
        row.dataset.id = a.id;
        row.append(document.createElement("span"), document.createElement("span"), icon("eye-off"));
        return row;
      }));
    }
    for (const [index, a] of actors.entries()) {
      const row = list.children[index];
      row.disabled = running;
      row.setAttribute("aria-pressed", String(a === actor));
      const [swatch, text, eye] = row.children;
      swatch.className = visual(a).shape === "Circle" ? "game-swatch game-round" : "game-swatch";
      swatch.style.backgroundColor = visual(a).color;
      text.textContent = a.name;
      eye.style.display = component(a, "Render")?.visible === false ? "" : "none";
      if (changed && a === actor) row.scrollIntoView({ block: "nearest" });
    }
    const values = {
      name: actor.name, x: place.position[0], y: place.position[1], rotation: place.rotation[2], scale: place.scale,
      shape: look.shape, color: look.color, width: look.size?.[0], height: look.size?.[1], radius: look.radius,
      visible: render?.visible ?? true, layer: render?.layer ?? 0, background: draft.project.world.background,
    };
    for (const input of fields.elements) {
      const value = values[input.name];
      input.parentElement.hidden = value === undefined;
      if (input.type === "checkbox") input.checked = value;
      else input.value = value ?? "";
    }
    schedule();
  }

  function fit() {
    let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
    for (const actor of draft.project.actors) {
      if (component(actor, "Render")?.visible === false) continue;
      const { position: [x, y], rotation, scale } = placement(actor);
      const { size, radius } = visual(actor);
      const angle = rotation[2] * Math.PI / 180, c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
      const w = (size ? (size[0] * c + size[1] * s) / 2 : radius) * Math.abs(scale);
      const h = (size ? (size[0] * s + size[1] * c) / 2 : radius) * Math.abs(scale);
      left = Math.min(left, x - w); right = Math.max(right, x + w);
      bottom = Math.min(bottom, y - h); top = Math.max(top, y + h);
    }
    center = [0, 0]; zoom = 1;
    if (Number.isFinite(left) && canvas.clientWidth && canvas.clientHeight) {
      center = [(left + right) / 2, (bottom + top) / 2];
      zoom = clamp(0.84 * Math.min(canvas.clientWidth / Math.max(1, right - left),
        canvas.clientHeight / Math.max(1, top - bottom)), 0.02, 4);
    }
    schedule();
  }

  function scaleAt(factor, dx = 0, dy = 0) {
    autoFit = false;
    const next = clamp(zoom * factor, 0.02, 20);
    center = [center[0] + dx * (1 / zoom - 1 / next), center[1] + dy * (1 / zoom - 1 / next)];
    zoom = next;
    schedule();
  }

  function speak(actors) {
    let count = 0;
    for (const actor of actors) {
      if (!actor.say || component(actor, "Render")?.visible === false) continue;
      const bubble = bubbles.children[count++] ?? bubbles.appendChild(document.createElement("span"));
      if (bubble.textContent !== actor.say) bubble.textContent = actor.say;
      const { position, scale } = placement(actor), look = visual(actor);
      const h = (look.radius ?? look.size[1] / 2) * Math.abs(scale);
      bubble.style.left = canvas.clientWidth / 2 + (position[0] - center[0]) * zoom + "px";
      bubble.style.top = canvas.clientHeight / 2 - (position[1] + h - center[1]) * zoom + "px";
    }
    while (bubbles.childElementCount > count) bubbles.lastChild.remove();
  }

  function schedule() {
    if (!disposed && !frame) frame = requestAnimationFrame(draw);
  }

  function draw(time) {
    frame = 0;
    if (!canvas.clientWidth || !canvas.clientHeight) return;
    const current = gesture?.next ?? draft;
    let scene = current.project;
    try {
      if (runtime) {
        const actors = runtime.step(previous ? Math.min(0.1, (time - previous) / 1000) : 0, [...keys]);
        previous = time;
        scene = { ...scene, actors };
        speak(actors);
      }
      renderer.draw(scene, { center, zoom, selected: running ? null : current.selected_actor, grid: grid && !running });
      const label = Math.round(zoom * 100) + "%";
      if (tools.reset.textContent !== label) tools.reset.textContent = label;
      if (runtime) schedule();
    } catch (e) {
      if (running) stop();
      report(e);
    }
  }

  function cancelDrag() {
    if (!gesture) return;
    const { pointerId, origin, next } = gesture;
    gesture = null;
    if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
    if (!next) center = origin;
    inspect();
  }

  function stop() {
    cancelDrag();
    generation++;
    keys.clear();
    if (!running) return;
    running = false;
    runtime?.destroy();
    runtime = null;
    bubbles.replaceChildren();
    inspect();
  }

  async function play() {
    if (running) return stop();
    cancelDrag();
    const id = ++generation;
    running = true;
    report();
    inspect();
    canvas.focus();
    try {
      const player = await startPreview(structuredClone(draft.project));
      if (generation !== id) return player.destroy();
      runtime = player;
      previous = 0;
      schedule();
    } catch (e) {
      if (generation !== id) return;
      stop();
      report(e);
    }
  }

  on(root, "click", event => {
    const button = event.target.closest("button");
    if (!button || gesture) return;
    if (button.dataset.id && !running && button.dataset.id !== draft.selected_actor) {
      const next = structuredClone(draft);
      next.selected_actor = button.dataset.id;
      return commitDraft(next);
    }
    switch (button.dataset.tool) {
      case "play": return play();
      case "undo-2": return travel(undo, redo);
      case "redo-2": return travel(redo, undo);
      case "grid-3x3":
        grid = !grid;
        button.setAttribute("aria-pressed", String(grid));
        break;
      case "maximize": autoFit = true; return fit();
      case "plus": return scaleAt(1.2);
      case "minus": return scaleAt(1 / 1.2);
      case "reset": autoFit = false; center = [0, 0]; zoom = 1; break;
      case "locate-fixed": autoFit = false; center = placement(selected(draft)).position.slice(0, 2); break;
      case "add":
        return change(next => {
          const actor = newActor(next.project.actors, center);
          next.project.actors.push(actor);
          next.selected_actor = actor.id;
        });
      case "trash-2":
        if (!confirm("Delete " + selected(draft).name + " and its scripts?")) return;
        return change(next => {
          next.project.actors = next.project.actors.filter(a => a.id !== next.selected_actor);
          next.selected_actor = next.project.actors[0].id;
        });
    }
    schedule();
  });

  on(fields, "change", ({target}) => {
    if (!target.reportValidity()) return inspect();
    const value = target.type === "checkbox" ? target.checked : target.type === "number" ? target.valueAsNumber : target.value;
    change(next => editProperty(next, target.name, value));
  });
  on(fields, "keydown", event => {
    if (event.key === "Enter") event.target.blur();
  });

  on(canvas, "renderererror", event => {
    stop();
    report(event.detail);
  });

  on(canvas, "wheel", event => {
    event.preventDefault();
    if (gesture) return;
    const rect = canvas.getBoundingClientRect();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1);
    scaleAt(Math.exp(-delta * 0.0015), event.clientX - rect.left - rect.width / 2, rect.top + rect.height / 2 - event.clientY);
  }, { passive: false });
  on(canvas, "pointerdown", event => {
    if (gesture || event.button > 1) return;
    canvas.focus();
    const rect = canvas.getBoundingClientRect();
    const x = center[0] + (event.clientX - rect.left - rect.width / 2) / zoom;
    const y = center[1] - (event.clientY - rect.top - rect.height / 2) / zoom;
    const actor = !running && event.button === 0 && !event.shiftKey && pickActor(draft.project, x, y);
    const next = actor ? structuredClone(draft) : null;
    if (next) next.selected_actor = actor.id;
    gesture = {
      pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      origin: actor ? placement(actor).position : center, next, moved: false,
    };
    canvas.setPointerCapture(event.pointerId);
    schedule();
  });
  on(canvas, "pointermove", event => {
    if (gesture?.pointerId !== event.pointerId) return;
    const { x, y, origin, next } = gesture;
    const dx = event.clientX - x, dy = event.clientY - y;
    if (!gesture.moved && Math.hypot(dx, dy) < 3) return;
    gesture.moved = true;
    if (next) {
      const place = placement(selected(next));
      place.position[0] = clamp(round(origin[0] + dx / zoom), -1e6, 1e6);
      place.position[1] = clamp(round(origin[1] - dy / zoom), -1e6, 1e6);
      fields.elements.x.value = place.position[0];
      fields.elements.y.value = place.position[1];
    } else {
      autoFit = false;
      center = [origin[0] - dx / zoom, origin[1] + dy / zoom];
    }
    schedule();
  });
  on(canvas, "pointerup", event => {
    if (gesture?.pointerId !== event.pointerId) return;
    const { next, moved } = gesture;
    gesture = null;
    if (next && (moved || next.selected_actor !== draft.selected_actor)) commitDraft(next, null, moved ? undo : null);
  });
  on(canvas, "lostpointercapture", cancelDrag);
  on(canvas, "pointercancel", cancelDrag);
  on(window, "blur", () => { keys.clear(); cancelDrag(); });
  on(root, "keydown", event => {
    if (event.key === "Escape") {
      if (event.target.matches("input,select")) inspect();
      return stop();
    }
    if (event.target.matches("input,select,textarea")) return;
    if (running && event.target === canvas && !event.metaKey && !event.ctrlKey && !event.altKey && event.key !== "Tab") {
      event.preventDefault();
      keys.add(event.code);
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      if (event.shiftKey) travel(redo, undo); else travel(undo, redo);
    }
  });
  on(window, "keyup", event => keys.delete(event.code));
  on(canvas, "blur", () => keys.clear());
  const resize = new ResizeObserver(() => autoFit ? fit() : schedule());
  resize.observe(canvas);
  inspect();
  fit();

  return {
    refresh() {
      stop();
      draft = getDraft();
      undo.length = redo.length = 0;
      inspect();
      if (autoFit) fit();
    },
    stop,
    destroy() {
      disposed = true;
      stop();
      events.abort();
      resize.disconnect();
      cancelAnimationFrame(frame);
      renderer.destroy();
      root.remove();
    },
  };
}
