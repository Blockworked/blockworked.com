import { copyProject } from "./media.js";
import { reconcileActorSounds } from "./audio.js";
import { PlaybackKeys, prepareViews, sceneBounds } from "./playback.js";
import { mountClouds } from "./clouds.js";
import { mountPrefabs } from "./prefab.js";
import { mountComponents } from "./components.js";
import { markEnvironment } from "./director-links.js";
import { editorPinch, gameTouches, hasOrbit } from "./touch.js";
import { mountNormals } from "./normals.js";
import { mountBodies } from "./bodies.js";
import { validateSceneBodies, physicsMaterials } from "./body-data.js";
import { mountTilemap } from "./tilemap.js";
import { mapSize } from "./sprites.js";
import { mountClips } from "./clips.js";
import { mountPalette } from "./palette.js";
import { reconcileJoints, mountJoints } from "./joints.js";
import { mountController } from "./controller.js";
import { mountVoxel } from "./voxel.js";
import { sceneTools } from "./scene-tools.js";
import { sceneInspector } from "./scene-inspector.js";
import { flatDrag, flatHandles } from "./scene-transform.js";
import { installEnvironment } from "./environment.js";
import { mountSurfaces } from "./surface.js";
import { mountTerrain } from "./terrain.js";
import { installModels, pruneModels } from "./models.js";
import { library } from "./model-data.js";
import { bodyComponent, primitive, solids } from "./scene.js";
import { interfaceLayer, projectPictures } from "./interface-paint.js";
import { createRenderer, pickActor } from "./gpu.js";
import { icon } from "./icons.js";

const component = (actor, type) => actor.components.find((c) => c.component === type);
const placement = (actor) => component(actor, "Place").placement;
const visual = (actor) => component(actor, "Look").visual;
const selected = (draft) =>
  draft.project.actors.find((a) => a.id === draft.selected_actor) ?? draft.project.actors[0];
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const round = (x) => Math.round(x * 100) / 100;

function editProperty(draft, key, value) {
  const actor = selected(draft),
    place = placement(actor),
    look = visual(actor);
  const size = look.size ?? look.scale;
  const { world } = draft.project;
  const physics = component(actor, "Body")?.physics;
  if (key === "body") {
    actor.components = actor.components.filter((c) => c.component !== "Body");
    if (value !== "None") actor.components.push(bodyComponent(value));
    return;
  }
  if (
    [
      "friction",
      "restitution",
      "gravity_scale",
      "lock_rotation",
      "density",
      "mass",
      "one_way",
      "trigger",
      "collision_layer",
      "collision_mask",
    ].includes(key)
  ) {
    physics[key] = key === "mass" && !Number.isFinite(value) ? null : value;
    return;
  }
  if (["light_color", "ambient_color", "illuminance", "ambient_brightness"].includes(key)) {
    world.lighting[key] = value;
    return;
  }
  if (/^(gravity|sun)[XYZ]$/.test(key)) {
    const vector = key.startsWith("sun") ? world.lighting.light_direction : world.gravity;
    vector["XYZ".indexOf(key.at(-1))] = value;
    if (key.startsWith("sun") && !Math.hypot(...world.lighting.light_direction))
      throw new Error("Choose a light direction.");
    return;
  }
  switch (key) {
    case "name":
      value = value.trim();
      if (!value || draft.project.actors.some((a) => a !== actor && a.name === value)) {
        throw new Error("Choose a unique actor name.");
      }
      if (value !== actor.name) reconcileActorSounds(draft.project, actor, value);
      actor.name = value;
      break;
    case "x":
      place.position[0] = value;
      break;
    case "y":
      place.position[1] = value;
      break;
    case "z":
      place.position[2] = value;
      break;
    case "rx":
    case "ry":
      place.rotation[key === "rx" ? 0 : 1] = value;
      break;
    case "depth":
      size[look.shape === "Plane" ? 1 : 2] = value;
      break;
    case "rotation":
      place.rotation[2] = value;
      break;
    case "scale":
      place.scale = value;
      break;
    case "color":
      if (look.shape === "Image" || look.tilemap) return;
      look[look.shape === "Model" ? "tint" : "color"] = value.toUpperCase();
      break;
    case "background":
      draft.project.world.background = value.toUpperCase();
      break;
    case "shape":
      if (value === "Plane" && component(actor, "CharacterController"))
        throw Error("Remove the character controller before switching to a plane.");
      if (look.shape === value) return;
      if (world.mode === "ThreeD") {
        actor.components = actor.components.filter((c) => c.component !== "Animation");
        component(actor, "Look").visual = primitive(value, look.tint ?? look.color);
        break;
      }
      if (look.shape === "Image") {
        actor.components = actor.components.filter((c) => c.component !== "Animation");
        delete look.path;
        look.color = "#4095FF";
        if (value === "Rect") {
          look.shape = value;
          break;
        }
      }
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
    case "width":
      size[0] = value;
      break;
    case "height":
      if (look.shape === "Capsule") look.height = value;
      else size[1] = value;
      break;
    case "radius":
      look.radius = value;
      break;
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
  const terrain = component(actor, "Terrain");
  if (terrain && ["width", "depth"].includes(key)) terrain.terrain.size = [...size];
}

export async function mountGame(container, { getDraft, commit, startPreview, onPlay, onScene, historyEdit, getWasm, editArt }) {
  const copyDraft = () => ({ ...draft, project: copyProject(draft.project) });
  const world = getDraft().project.world;
  const threeD = world.mode === "ThreeD";
  const root = document.createElement("section");
  root.className = "game-view";
  root.innerHTML = `
    <div class="game-main">
      <div class="game-toolbar" role="group" aria-label="View controls">
        <button type="button" data-tool="locate-fixed" title="Center on actor" aria-keyshortcuts="F"><span>Center</span><kbd>F</kbd></button>
        <span class="game-spacer"></span>
        <button type="button" data-tool="grid-3x3" title="Show grid" aria-keyshortcuts="G" aria-pressed="true"><span>Grid</span></button>
        <button type="button" data-tool="minus" title="Zoom out"></button>
        <button type="button" data-tool="reset" title="Reset view">100%</button>
        <button type="button" data-tool="plus" title="Zoom in"></button>
        <button type="button" data-tool="maximize" title="Fit scene"><span>Fit</span></button>
      </div>
      <div class="game-stage">
        <canvas tabindex="0" aria-label="Game view"></canvas>
        <div class="interface-layer"></div>
        <div class="game-bubbles"></div>
        <div class="game-error" role="alert" hidden></div>
      </div>
      <div class="game-status">
        <button type="button" data-tool="circle-question-mark" title="Viewport controls" aria-haspopup="dialog">Controls</button>
        <span></span><span></span>
      </div>
    </div>
    <aside class="game-properties" aria-label="Scene">
      <div class="game-heading"><h2>Inspector</h2>
        <button type="button" data-tool="trash-2" title="Delete actor"></button>
      </div>
      <fieldset aria-label="Actor and world">
        <h3 class="game-wide game-section">Transform</h3>
        <label class="game-wide">Name<input name="name" maxlength="150" required></label>
        <label>X<input name="x" type="number" min="-1000000" max="1000000" step="any" required></label>
        <label>Y<input name="y" type="number" min="-1000000" max="1000000" step="any" required></label>
        <label>Rotation (°)<input name="rotation" type="number" min="-1000000" max="1000000" step="any" required></label>
        <label>Scale<input name="scale" type="number" min="-1000" max="1000" step="any" required></label>
        <h3 class="game-wide game-section">Appearance</h3>
        <button type="button" class="game-wide" data-edit-look hidden></button>
        <label>Shape<select name="shape"><option value="Rect">Rectangle</option><option value="Circle">Circle</option><option value="Image" disabled>Image</option></select></label>
        <label>Color<input name="color" type="color"></label>
        <label>Width<input name="width" type="number" min="0.001" max="100000" step="any" required></label>
        <label>Height<input name="height" type="number" min="0.001" max="100000" step="any" required></label>
        <label>Radius<input name="radius" type="number" min="0.001" max="100000" step="any" required></label>
        <label>Layer<input name="layer" type="number" min="-32767" max="32767" required></label>
        <label class="game-visible"><input name="visible" type="checkbox">Visible</label>
        <label class="game-wide">Background<input name="background" type="color"></label>
      </fieldset>
    </aside>`;
  root.inert = true;
  container.replaceChildren(root);
  const find = (selector) => root.querySelector(selector);
  const canvas = find("canvas"),
    stage = find(".game-stage"),
    fields = find("fieldset");
  const numeric = (name, label, min = -1e6, max = 1e6) =>
    `<label>${label}<input name="${name}" type="number" min="${min}" max="${max}" step="any" required></label>`;
  fields.elements.background.parentElement.insertAdjacentHTML(
    "beforebegin",
    `
      <h3 class="game-wide game-section game-physics">Physics</h3>
      <label class="game-wide">Body<select name="body" aria-label="Physics">
        <option>None</option><option>Static</option><option>Dynamic</option><option>Kinematic</option>
      </select></label>
      ${numeric("friction", "Friction", 0, 10)}${numeric("restitution", "Bounce", 0, 1)}
      ${numeric("gravity_scale", "Gravity scale", -100, 100)}
      ${numeric("density", "Density", 0.001, 10000)}
      <label>Mass (kg)<input name="mass" type="number" placeholder="Auto" min="0.001" max="1000000" step="any"></label>
      <label class="game-visible"><input name="one_way" type="checkbox">One-way</label>
      <label class="game-visible"><input name="trigger" type="checkbox">Trigger</label>
      <label class="game-visible"><input name="lock_rotation" type="checkbox">Lock rotation</label>
      ${numeric("collision_layer", "Physics layer", 1, 8)}${numeric("collision_mask", "Mask", 0, 255)}
      <h3 class="game-wide game-section">World</h3>`,
  );
  fields.elements.collision_layer.step = "1";
  fields.elements.collision_mask.step = "1";
  if (!threeD) {
    fields.insertAdjacentHTML(
      "beforeend",
      numeric("gravityX", "Gravity X", -100000, 100000) + numeric("gravityY", "Gravity Y", -100000, 100000),
    );
  }
  if (threeD) {
    const vector = (name, title) =>
      ["X", "Y", "Z"].map((axis) => numeric(name + axis, title + " " + axis, -100000, 100000)).join("");
    const shape = fields.elements.shape;
    shape.replaceChildren(...solids.map((kind) => new Option(kind === "Cuboid" ? "Box" : kind, kind)));
    const modelOption = new Option("Model", "Model");
    modelOption.hidden = true;
    shape.append(modelOption);
    fields.elements.y.parentElement.insertAdjacentHTML("afterend", numeric("z", "Z"));
    fields.elements.rotation.parentElement.firstChild.data = "Rotate Z (°)";
    fields.elements.rotation.parentElement.insertAdjacentHTML(
      "beforebegin",
      numeric("rx", "Rotate X (°)") + numeric("ry", "Rotate Y (°)"),
    );
    fields.elements.height.parentElement.insertAdjacentHTML(
      "afterend",
      numeric("depth", "Depth", 0.001, 100000),
    );
    fields.elements.layer.parentElement.remove();
    fields.insertAdjacentHTML(
      "beforeend",
      `
      <label>Sun<input name="light_color" type="color"></label>
      ${numeric("illuminance", "Lux", 0, 100000)}
      <label>Ambient<input name="ambient_color" type="color"></label>
      ${numeric("ambient_brightness", "Brightness", 0, 1000)}
      ${vector("sun", "Sun")}${vector("gravity", "Gravity")}`,
    );
    const saveCamera = document.createElement("button");
    saveCamera.className = "game-set-camera";
    saveCamera.type = "button";
    saveCamera.setAttribute("aria-label", "Set camera");
    const caption = document.createElement("span");
    caption.textContent = "Set camera";
    saveCamera.append(icon("save"), caption);
    saveCamera.title = "Use this view when playing";
    saveCamera.onclick = () =>
      change((next) => {
        const view = renderer.camera();
        if ([...view.look_at, ...view.position].some((v) => Math.abs(v) > 1e6))
          throw new Error("Move the camera closer.");
        next.project.world.camera = view;
      });
    find(".game-toolbar").prepend(saveCamera);
  }
  const bubbles = find(".game-bubbles"),
    error = find(".game-error"),
    hint = find(".game-status span");
  const tools = Object.fromEntries(
    Array.from(root.querySelectorAll("[data-tool]"), (button) => {
      const key = button.dataset.tool;
      if (key !== "reset") button.prepend(icon(key));
      if (button.title) button.setAttribute("aria-label", button.title);
      return [key, button];
    }),
  );
  // The game's screens while it runs, as the player's UI core lays them out.
  const overlay = find(".interface-layer");
  let ui = null,
    uiActs = [],
    // The actor clicked since the last step, and the finger that did it.
    clicked;
  const renderer = await createRenderer(canvas, world);
  let draft = getDraft();
  // Undo, redo or opening another scene can race a cold renderer import.
  if (draft.project.world.mode !== world.mode) {
    renderer.destroy();
    root.remove();
    return null;
  }
  root.inert = false;
  const backend = find(".game-status span:last-child");
  backend.textContent = renderer.backend;
  const events = new AbortController();
  const on = (target, event, fn, options = {}) =>
    target.addEventListener(event, fn, { ...options, signal: events.signal });
  const keys = new PlaybackKeys();
  let gesture = null,
    panned = false,
    runtime = null,
    running = false,
    paused = false,
    pendingSteps = 0,
    frameActors,
    disposed = false;
  let center = [0, 0],
    zoom = 1,
    grid = true,
    frame = 0,
    generation = 0,
    previous = 0;
  let autoFit = !threeD;
  let mode = "translate",
    snap = false,
    cameraPreview = false,
    lastFly = 0;
  const touches = gameTouches(canvas, events.signal, () => !!runtime && !paused, () => hasOrbit(runtime?.scene));
  const editorView = { canvas, renderer, touches };
  let view = editorView,
    views,
    playEvents,
    playScene,
    framing;
  let playCenter = center,
    playZoom = zoom;
  const options = {
    threeD,
    root,
    canvas,
    fields,
    renderer,
    selected,
    getDraft: () => draft,
    change,
    report,
    schedule,
    commitDraft,
    chooseMode,
    inspect,
    getWasm,
    on,
  };
  const prefabs = mountPrefabs(options);
  const clips = threeD ? null : mountClips(options);
  const paletteColors = mountPalette(options);
  const tiles = mountTilemap(options);
  const inspectModel = threeD ? installModels(options) : null;
  const voxel = threeD ? mountVoxel(options) : null;
  const controller = mountController(options);
  const joints = mountJoints(options);
  const bodies = mountBodies(options);
  const surfaces = threeD ? mountSurfaces(options) : mountNormals(fields, options);
  const environment = threeD ? installEnvironment(fields, change, renderer.tracing, getWasm) : null;
  const components = mountComponents(options);
  const clouds = threeD ? mountClouds(options) : null;
  const terrain = threeD ? mountTerrain(options) : null;
  const palette = sceneTools(root, threeD, chooseMode, on);
  const handles = threeD ? null : flatHandles(stage);
  const inspector = sceneInspector(fields, threeD);
  const editLook = find("[data-edit-look]");
  editLook.onclick = () => editArt(editLook.dataset.id, editLook.dataset.actor);
  function cursor() {
    canvas.dataset.mode = running ? "play" : mode;
    canvas.toggleAttribute("data-pan", !running && (keys.has("Space") || mode === "pan"));
    canvas.toggleAttribute("data-orbit", !running && mode === "orbit");
    canvas.toggleAttribute("data-camera", cameraPreview && !running);
  }
  function chooseMode(name) {
    if (gesture || running) return;
    if (name === "snap") snap = !snap;
    else if (name === "camera") cameraPreview = !cameraPreview;
    else {
      tiles.finish();
      mode = name;
      cameraPreview = false;
    }
    canvas.focus({ preventScroll: true });
    inspect();
  }

  function report(reason) {
    error.hidden = !reason;
    error.textContent = reason?.message || (reason ? String(reason) : "");
  }

  function commitDraft(next) {
    if (disposed) return;
    const { actors, world, scenes } = next.project;
    const active = scenes.find((s) => s.id === next.project.active_scene);
    active.actors = actors;
    active.world = world;
    try {
      if (threeD) {
        markEnvironment(next.project);
        pruneModels(next.project);
      }
      reconcileJoints(actors);
      validateSceneBodies(actors, threeD, physicsMaterials(next.project));
      commit(next);
      draft = getDraft();
      report();
    } catch (e) {
      report(e);
    }
    inspect();
  }

  function change(edit) {
    if (disposed || running || gesture) return;
    const next = copyDraft();
    try {
      edit(next);
      commitDraft(next);
    } catch (e) {
      report(e);
      inspect();
    }
  }

  function viewHint() {
    if (running) return paused ? "Paused. Step advances one tick." : "Preview. Press Esc to stop.";
    if (cameraPreview) return "Game camera. Press C to edit the scene.";
    if (mode === "pan") return "Drag to pan. Press W to move actors.";
    if (mode === "orbit") return "Drag to orbit. Press W to move actors.";
    if (mode === "rotate") return "Drag the ring to rotate. Press X to toggle snapping.";
    if (mode === "scale") return threeD ? "Drag a handle to scale." : "Drag up to grow or down to shrink.";
    return threeD ? "Drag to move. Shift lifts. Alt orbits." : "Drag to move. Space-drag pans.";
  }

  function inspect() {
    if (disposed) return;
    const actor = selected(draft),
      place = placement(actor),
      look = visual(actor),
      render = component(actor, "Render");
    tools["trash-2"].disabled = running || draft.project.actors.length < 2;
    fields.disabled = running;
    const asset = look.tilemap?.tileset ?? look.path;
    const art = library(draft.project)[asset];
    const primitive = !component(actor, "Terrain") &&
      (threeD ? ["Cuboid", "Sphere", "Plane", "Capsule"] : ["Rect", "Circle"]).includes(look.shape);
    editLook.hidden = !editArt || !(primitive || art?.pixels || art?.builder);
    if (!editLook.hidden) {
      editLook.dataset.actor = actor.id;
      editLook.dataset.id = primitive ? "" : asset;
      editLook.textContent = primitive
        ? (threeD ? "Build model for actor" : "Draw for actor")
        : art.builder ? "Edit actor model" : art.drawing ? "Edit actor drawing" : "Draw on actor image";
      editLook.title = primitive ? "Create artwork for " + actor.name : art.name;
    }
    cursor();
    const lockView = cameraPreview || (running && draft.project.scenes.some((s) => s.world.mode === "ThreeD"));
    for (const button of root.querySelectorAll(".game-toolbar button"))
      button.disabled = lockView || (running && button.dataset.tool === "grid-3x3");
    tools["circle-question-mark"].disabled = running;
    stage.toggleAttribute("data-playing", running);
    stage.toggleAttribute("data-paused", paused);
    overlay.inert = paused;
    onPlay?.(running, paused);
    hint.textContent = viewHint();
    const body = component(actor, "Body")?.physics;
    const values = {
      body: look.tilemap ? undefined : (body?.body ?? "None"),
      friction: body?.friction,
      restitution: body?.restitution,
      density: body?.mass == null ? body?.density : undefined,
      mass: body?.body === "Dynamic" ? (body.mass ?? "") : undefined,
      one_way: !threeD && body?.body === "Static" ? body.one_way : undefined,
      trigger: body?.trigger,
      collision_layer: body?.collision_layer,
      collision_mask: body?.collision_mask,
      gravity_scale: body?.gravity_scale,
      lock_rotation: body?.lock_rotation,
      gravityX: draft.project.world.gravity[0],
      gravityY: draft.project.world.gravity[1],
      name: actor.name,
      x: place.position[0],
      y: place.position[1],
      rotation: place.rotation[2],
      scale: place.scale,
      shape: look.tilemap ? undefined : look.shape,
      color: look.tint ?? look.color,
      width: (look.size ?? look.scale)?.[0],
      height: look.shape === "Plane" ? undefined : (look.height ?? (look.size ?? look.scale)?.[1]),
      radius: look.radius,
      visible: render?.visible ?? true,
      layer: render?.layer ?? 0,
      background: draft.project.world.background,
    };
    if (threeD) {
      const { lighting, gravity } = draft.project.world;
      Object.assign(values, {
        z: place.position[2],
        rx: place.rotation[0],
        ry: place.rotation[1],
        depth: (look.size ?? look.scale)?.[look.shape === "Plane" ? 1 : 2],
        light_color: lighting.light_color,
        ambient_color: lighting.ambient_color,
        illuminance: lighting.illuminance,
        ambient_brightness: lighting.ambient_brightness,
      });
      for (const [i, axis] of ["X", "Y", "Z"].entries()) {
        values["sun" + axis] = lighting.light_direction[i];
        values["gravity" + axis] = gravity[i];
      }
    }
    for (const input of fields.elements) {
      if (input === editLook || input.closest(".body-editor")) continue;
      const value = values[input.name];
      input.parentElement.hidden = value === undefined;
      if (input.type === "checkbox") input.checked = value;
      else if (input.type !== "color" || value !== undefined) input.value = value ?? "";
    }
    inspectModel?.(draft);
    tiles.inspect(actor, running || cameraPreview);
    palette.update(mode, snap, cameraPreview, running, tiles.painting);
    if (!running && tiles?.loading) hint.textContent = "Loading tile brushes…";
    if (tiles.painting)
      hint.textContent = threeD
        ? "Drag to paint. Right drag erases. F faces the map. Alt orbits."
        : "Drag to paint. Right drag erases. Space + drag pans.";
    prefabs(actor, running);
    clips?.(actor, running);
    paletteColors(actor, running);
    surfaces?.(actor, running);
    bodies(actor, running);
    joints(actor, running);
    controller(actor, running);
    voxel?.(actor, running);
    environment?.(draft.project.world, running, draft.project);

    clouds?.(running);
    terrain?.inspect(actor, running);
    components(actor, running);
    inspector.update(actor);
    schedule();
  }

  function fit() {
    if (threeD) {
      renderer.fit();
      return schedule();
    }
    const bounds = sceneBounds(draft.project.actors);
    center = bounds.center;
    zoom = fitZoom(bounds);
    schedule();
  }

  function fitZoom(bounds) {
    if (!stage.clientWidth || !stage.clientHeight) return 1;
    return clamp(
      0.84 * Math.min(stage.clientWidth / bounds.width, stage.clientHeight / bounds.height),
      0.02,
      4,
    );
  }

  function scaleAt(factor, dx = 0, dy = 0) {
    autoFit = false;
    if (threeD) {
      renderer.zoom(factor);
      return schedule();
    }
    const next = clamp(zoom * factor, 0.02, 20);
    center = [center[0] + dx * (1 / zoom - 1 / next), center[1] + dy * (1 / zoom - 1 / next)];
    zoom = next;
    schedule();
  }

  function speak(actors, { canvas, renderer }, center, zoom) {
    let count = 0;
    for (const actor of actors) {
      if (!actor.say || component(actor, "Render")?.visible === false) continue;
      const bubble = bubbles.children[count++] ?? bubbles.appendChild(document.createElement("span"));
      if (bubble.textContent !== actor.say) bubble.textContent = actor.say;
      if (renderer.speech) {
        renderer.speech(bubble, actor.id);
        continue;
      }
      const { position, scale } = placement(actor),
        look = visual(actor);
      const h =
        (look.radius ?? (look.tilemap ? mapSize(look.tilemap) : (look.size ?? look.scale))[1] / 2) *
        Math.abs(scale);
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
    if (!stage.clientWidth || !stage.clientHeight) return;
    const current = terrain?.draft ?? gesture?.next ?? draft;
    let scene = current.project;
    try {
      if (runtime) {
        // Resize can repaint a paused frame without advancing the VM.
        if (!paused || pendingSteps || !frameActors) {
          runtime.input({
            ui,
            acts: uiActs.splice(0),
            clicked,
            touches: view.touches.sample(view.renderer, playCenter, playZoom),
            orbit: view.touches.orbit(),
          });
          clicked = undefined;
          const elapsed = previous ? Math.min(0.1, (time - previous) / 1000) : 0;
          const dt = pendingSteps ? 1 / Math.fround(draft.project.world.fixed_rate) : elapsed;
          if (pendingSteps) pendingSteps--;
          frameActors = runtime.step(dt, keys.sample(dt, draft.project.world.fixed_rate));
          previous = paused ? 0 : time;
        }
        scene = { ...runtime.scene, actors: frameActors };
        if (playScene !== scene.id) {
          if (playScene) view.touches.clear();
          playScene = scene.id;
          onScene?.(scene);
          bubbles.replaceChildren();
          view = views.select(scene.world);
          backend.textContent = view.renderer.backend;
          framing =
            scene.world.mode === "TwoD" && scene.id !== draft.project.active_scene
              ? sceneBounds(runtime.scene.actors)
              : null;
        }
        const paint = runtime.interface();
        if (paint !== undefined && !ui.draw(paint)) throw new Error("The game's interface could not be drawn.");
        view.renderer.pluginMeshes?.(runtime.pluginMeshes());
        playCenter = framing?.center ?? center;
        playZoom = framing ? fitZoom(framing) : zoom;
        const eye = scene.world.mode === "TwoD" && runtime.view?.(stage.clientWidth, stage.clientHeight);
        if (eye) {
          playCenter = [eye[0], eye[1]];
          playZoom = eye[2];
        }
      }
      if (gesture?.drag?.look) {
        renderer.fly(keys, Math.min(0.1, (time - lastFly) / 1000));
        lastFly = time;
      }
      if (!runtime && inspectModel?.preview) scene = inspectModel.preview(scene, time);
      if (!runtime && clips?.preview) scene = clips.preview(scene);
      view.renderer.draw(scene, {
        tool: mode,
        snap,
        cameraPreview,
        center: runtime ? playCenter : center,
        zoom: runtime ? playZoom : zoom,
        editing: !running,
        painting: !running && tiles?.painting,
        selected: running || cameraPreview || voxel?.editing ? null : current.selected_actor,
        grid: grid && !running && !cameraPreview,
      });
      handles?.draw(running || tiles.painting ? null : selected(current), mode, center, zoom);
      if (runtime) speak(scene.actors, view, playCenter, playZoom);
      const amount =
        scene.world.mode === "ThreeD"
          ? running
            ? scene.world.camera.zoom
            : renderer.camera().zoom
          : runtime
            ? playZoom
            : zoom;
      const label = Math.round(amount * 100) + "%";
      if (tools.reset.textContent !== label) tools.reset.textContent = label;
      if (runtime ? !paused || pendingSteps : view.renderer.animated || gesture?.drag?.look) schedule();
    } catch (e) {
      if (running) stop();
      report(e);
    }
  }

  function cancelDrag() {
    if (!gesture) return;
    if (gesture.pinch) {
      gesture.pinch.end();
      gesture = null;
      return;
    }
    gesture.drag?.end?.(true);
    const { pointerId, origin, next } = gesture;
    gesture = null;
    if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
    if (!next && !threeD) center = origin;
    keys.clear();
    inspect();
  }

  function pause() {
    if (!running) return;
    paused = !paused;
    keys.clear();
    clicked = undefined;
    view.touches.clear();
    previous = pendingSteps = 0;
    runtime?.pause?.(paused);
    view.canvas.focus({ preventScroll: true });
    inspect();
  }

  function step() {
    if (!running || !paused) return;
    pendingSteps++;
    schedule();
  }

  function stop() {
    touches.clear();
    terrain?.cancel();
    cancelDrag();
    generation++;
    keys.clear();
    if (!running) return;
    running = paused = false;
    pendingSteps = 0;
    frameActors = null;
    runtime?.destroy();
    runtime = null;
    playEvents.abort();
    ui?.clear();
    ui = null;
    uiActs = [];
    view = editorView;
    views = playScene = framing = null;
    backend.textContent = renderer.backend;
    bubbles.replaceChildren();
    inspect();
  }

  // Kept for the next step, once the core knows whose press it was.
  function playClick(renderer, event) {
    if (runtime && !paused) clicked = { actor: renderer.pick(event), finger: ui.clicker(event) };
  }

  async function play() {
    if (running) return stop();
    cancelDrag();
    keys.clear();
    const id = ++generation;
    playEvents = new AbortController();
    const { signal } = playEvents;
    running = true;
    const act = (json) => uiActs.length < 32 && uiActs.push(json);
    ui = interfaceLayer(overlay, stage, act, signal, projectPictures(draft.project));
    clicked = undefined;
    report();
    inspect();
    canvas.focus();
    try {
      const prepared = await prepareViews(canvas, draft.project, signal, renderer);
      if (signal.aborted) return;
      views = prepared;
      for (const item of views.items) {
        if (item.canvas === canvas) {
          item.touches = touches;
          continue;
        }
        const target = item.canvas;
        item.touches = gameTouches(target, signal, () => !!runtime && !paused, () => hasOrbit(runtime?.scene));
        target.addEventListener("blur", releaseKeys, { signal });
        target.addEventListener("contextmenu", (e) => e.preventDefault(), { signal });
        target.addEventListener("renderererror", rendererError, { signal });
        target.addEventListener("click", (e) => playClick(item.renderer, e), { signal });
      }
      playCenter = center;
      playZoom = zoom;
      const player = await startPreview(copyProject(draft.project), views.tracing, stage);
      if (generation !== id) return player.destroy();
      runtime = player;
      if (paused) runtime.pause?.(true);
      previous = 0;
      schedule();
    } catch (e) {
      if (generation !== id) return;
      stop();
      report(e);
    }
  }

  on(root, "click", (event) => {
    const button = event.target.closest("button");
    if (!button || gesture) return;
    switch (button.dataset.tool) {
      case "circle-question-mark":
        return palette.showControls();
      case "grid-3x3":
        grid = !grid;
        button.setAttribute("aria-pressed", String(grid));
        break;
      case "maximize":
        autoFit = !threeD;
        return fit();
      case "plus":
        return scaleAt(1.2);
      case "minus":
        return scaleAt(1 / 1.2);
      case "reset":
        if (threeD) {
          renderer.reset(draft.project.world.camera);
          break;
        }
        autoFit = false;
        center = [0, 0];
        zoom = 1;
        break;
      case "locate-fixed":
        if (threeD) {
          renderer.fit(selected(draft).id);
          break;
        }
        autoFit = false;
        center = placement(selected(draft)).position.slice(0, 2);
        break;
      case "trash-2":
        if (!confirm("Delete " + selected(draft).name + " and its scripts?")) return;
        return change((next) => {
          reconcileActorSounds(next.project, selected(next));
          next.project.actors = next.project.actors.filter((a) => a.id !== next.selected_actor);
          next.selected_actor = next.project.actors[0].id;
        });
    }
    schedule();
  });

  on(fields, "change", ({ target }) => {
    if (!target.reportValidity()) return inspect();
    const value =
      target.type === "checkbox"
        ? target.checked
        : target.type === "number"
          ? target.valueAsNumber
          : target.value;
    change((next) => editProperty(next, target.name, value));
  });
  on(fields, "keydown", (event) => {
    if (event.key === "Enter") event.target.blur();
  });

  function rendererError(event) {
    stop();
    report(event.detail);
  }
  on(canvas, "renderererror", rendererError);

  on(
    canvas,
    "wheel",
    (event) => {
      event.preventDefault();
      if (gesture?.drag?.look) {
        const speed = renderer.speed(Math.exp(-event.deltaY * 0.002));
        hint.textContent = "Fly speed " + speed.toFixed(1) + " m/s";
        return;
      }
      if (gesture || (threeD && (running || cameraPreview))) return;
      const rect = canvas.getBoundingClientRect();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1);
      scaleAt(
        Math.exp(-delta * 0.0015),
        event.clientX - rect.left - rect.width / 2,
        rect.top + rect.height / 2 - event.clientY,
      );
    },
    { passive: false },
  );
  on(canvas, "click", (event) => {
    if (!panned) playClick(renderer, event);
  });
  on(canvas, "contextmenu", (event) => event.preventDefault());
  on(canvas, "auxclick", (event) => event.preventDefault());
  on(canvas, "pointerdown", (event) => {
    panned = false;
    if (running && event.pointerType === "touch") return;
    if (event.pointerType === "touch" && gesture?.finger) {
      event.preventDefault();
      // Drop any uncommitted actor drag when the second finger takes over.
      gesture.drag?.end?.(!gesture.drag.navigation);
      gesture = { pinch: editorPinch(canvas, gesture.finger, event, renderer, center, zoom) };
      autoFit = false;
      inspect();
      schedule();
      return;
    }
    if (gesture || event.button > 2 || (threeD && (running || cameraPreview))) return;
    event.preventDefault();
    canvas.focus({ preventScroll: true });
    const rect = canvas.getBoundingClientRect();
    const x = center[0] + (event.clientX - rect.left - rect.width / 2) / zoom;
    const y = center[1] - (event.clientY - rect.top - rect.height / 2) / zoom;
    if (tiles?.loading && event.button !== 1 && !keys.has("Space")) return;
    if (
      tiles.painting &&
      !keys.has("Space") &&
      !event.shiftKey &&
      !(threeD && event.altKey) &&
      event.button !== 1
    ) {
      const next = copyDraft();
      const paint = tiles.begin(next, x, y, event.button === 2, event);
      if (!paint) return;
      gesture = { next, paint, pointerId: event.pointerId };
      canvas.setPointerCapture(event.pointerId);
      movePointer(event);
      return;
    }
    const drag = threeD && renderer.gesture(event, mode, keys.has("Space"));
    if (drag?.look) {
      lastFly = performance.now();
      hint.textContent = "WASD to fly, Q/E for height. Shift boosts speed.";
    }
    const actor = threeD
      ? drag.transform
        ? selected(draft)
        : draft.project.actors.find((a) => a.id === drag.id)
      : !running &&
        event.button === 0 &&
        mode !== "pan" &&
        !event.shiftKey &&
        !keys.has("Space") &&
        (handles.hit(event.clientX - rect.left, event.clientY - rect.top)
          ? selected(draft)
          : pickActor(draft.project, x, y));
    const next = actor ? copyDraft() : null;
    if (next) next.selected_actor = actor.id;
    gesture = {
      drag,
      finger: event.pointerType === "touch" ? event : null,
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      origin: actor ? placement(actor).position : center,
      flat: !threeD && actor ? flatDrag(mode, placement(actor), x, y, zoom) : null,
      next,
      moved: false,
    };
    canvas.setPointerCapture(event.pointerId);
    schedule();
  });
  function movePointer(event) {
    if (gesture?.pinch?.has(event.pointerId)) {
      const view = gesture.pinch.move(event);
      if (view) ({ center, zoom } = view);
      return schedule();
    }
    if (!gesture && threeD && !running && !cameraPreview && renderer.hover(event)) schedule();
    if (gesture?.pointerId !== event.pointerId) return;
    if (gesture.finger) gesture.finger = event;
    if (gesture.paint) {
      const rect = canvas.getBoundingClientRect();
      try {
        gesture.paint(
          center[0] + (event.clientX - rect.left - rect.width / 2) / zoom,
          center[1] - (event.clientY - rect.top - rect.height / 2) / zoom,
          event,
        );
        gesture.moved = true;
        schedule();
      } catch (e) {
        cancelDrag();
        report(e);
      }
      return;
    }
    const { x, y, origin, next } = gesture;
    const dx = event.clientX - x,
      dy = event.clientY - y;
    if (!gesture.moved && Math.hypot(dx, dy) < 3) return;
    gesture.moved = true;
    if (threeD) {
      const delta = gesture.drag.move(event, next ? placement(selected(next)) : null);
      if (delta && next) {
        const place = placement(selected(next));
        place.position = origin.map((v, i) =>
          clamp(snap ? Math.round((v + delta[i]) * 4) / 4 : round(v + delta[i]), -1e6, 1e6),
        );
        for (const [i, key] of ["x", "y", "z"].entries()) fields.elements[key].value = place.position[i];
      } else if (gesture.drag.navigation) gesture.next = null;
    } else if (next) {
      const place = placement(selected(next));
      hint.textContent = gesture.flat(place, dx, dy, snap !== event.ctrlKey);
      fields.elements.rotation.value = place.rotation[2];
      fields.elements.scale.value = place.scale;
      fields.elements.x.value = place.position[0];
      fields.elements.y.value = place.position[1];
    } else {
      autoFit = false;
      center = [origin[0] - dx / zoom, origin[1] + dy / zoom];
    }
    schedule();
  }
  on(canvas, "pointermove", movePointer);
  on(canvas, "pointerup", (event) => {
    if (gesture?.pinch?.has(event.pointerId)) return cancelDrag();
    if (gesture?.pointerId !== event.pointerId) return;
    movePointer(event);
    if (!gesture) return;
    const { next, moved, drag } = gesture;
    panned = running && moved;
    drag?.end?.(false);
    gesture = null;
    if (drag?.look) {
      keys.clear();
      inspect();
    }
    schedule();
    if (next && (moved || next.selected_actor !== draft.selected_actor)) commitDraft(next);
  });
  for (const type of ["lostpointercapture", "pointercancel"]) {
    on(canvas, type, (e) => {
      if (gesture?.pointerId === e.pointerId || gesture?.pinch?.has(e.pointerId)) cancelDrag();
    });
  }
  on(window, "blur", () => {
    keys.clear();
    cancelDrag();
  });
  on(root, "keydown", (event) => {
    if (event.key === "Escape") {
      if (event.target.matches("input,select")) inspect();
      if (cameraPreview) chooseMode("camera");
      return stop();
    }
    if (event.target.matches("input,select,textarea")) return;
    if (!running && event.target === canvas && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (event.code === "Space" || gesture?.drag?.look) {
        if (event.code === "Tab") return;
        keys.add(event.code);
        cursor();
        event.preventDefault();
        return;
      }
      if (!gesture && !event.repeat) {
        const mode = palette.shortcuts.get(event.code);
        if (mode) palette.buttons.get(mode).click();
        if (event.code === "KeyF") tools["locate-fixed"].click();
        if (event.code === "KeyG") tools["grid-3x3"].click();
        if (!threeD && !tiles.painting && event.code.startsWith("Arrow")) {
          event.preventDefault();
          const axis = event.code === "ArrowLeft" || event.code === "ArrowRight" ? 0 : 1;
          const sign = event.code === "ArrowLeft" || event.code === "ArrowDown" ? -1 : 1;
          change((next) => {
            const { position } = placement(selected(next));
            position[axis] = clamp(position[axis] + sign * (event.shiftKey || snap ? 10 : 1), -1e6, 1e6);
          });
        }
      }
    }
    if (
      running &&
      event.target === view.canvas &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      event.key !== "Tab"
    ) {
      event.preventDefault();
      keys.press(event.code);
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      historyEdit(event.shiftKey ? "redo" : "undo");
    }
  });
  on(window, "keyup", (event) => {
    keys.delete(event.code);
    cursor();
  });
  function releaseKeys() {
    // Portal swaps focus the replacement canvas before the next frame.
    queueMicrotask(() => {
      if (document.activeElement === view.canvas) return;
      keys.clear();
      cursor();
    });
  }
  on(canvas, "blur", () => {
    releaseKeys();
    cancelDrag();
  });
  const resize = new ResizeObserver(() => (autoFit ? fit() : schedule()));
  resize.observe(stage);
  inspect();
  if (autoFit) fit();

  return {
    mode: world.mode,
    play,
    pause,
    step,
    sections: inspector.sections,
    jumpTo: inspector.jumpTo,
    get paused() {
      return paused;
    },
    action(name) {
      if (disposed || running || gesture) return;
      const button = palette.buttons.get(name) ?? tools[name];
      if (!button || button.disabled) return;
      canvas.focus({ preventScroll: true });
      button.click();
    },
    loadPalette: paletteColors.loadPalette,
    actorAt(event) {
      if (event.target !== canvas) return;
      if (threeD) return renderer.pick(event);
      const box = canvas.getBoundingClientRect();
      return pickActor(
        draft.project,
        center[0] + (event.clientX - box.left - box.width / 2) / zoom,
        center[1] - (event.clientY - box.top - box.height / 2) / zoom,
      )?.id;
    },
    refresh() {
      stop();
      const lastScene = draft.project.active_scene;
      draft = getDraft();
      if (threeD && draft.project.active_scene !== lastScene) renderer.reset(draft.project.world.camera);
      inspect();
      if (autoFit) fit();
    },
    stop,
    destroy() {
      disposed = true;
      if (running) onPlay?.(false);
      stop();
      events.abort();
      clips?.dispose();
      surfaces?.dispose?.();
      resize.disconnect();
      cancelAnimationFrame(frame);
      renderer.destroy();
      root.remove();
    },
  };
}
