import { copyProject } from "./media.js";
import { interfaceLayer, projectPictures } from "./interface-paint.js";
import { icon } from "./icons.js";
import { prepareViews } from "./playback.js";
import { gameTouches, hasOrbit } from "./touch.js";

// Logical screen sizes, in landscape CSS pixels. No device discovery or permissions.
const profiles = [
  ["Phone", "smartphone", 844, 390],
  ["Small phone", "smartphone", 640, 360],
  ["Tablet", "tablet", 1024, 768],
  ["Desktop", "monitor", 1280, 720],
];

export async function mountDevices(container, { getDraft, startPreview }) {
  const root = document.createElement("div");
  root.className = "device-panel";
  root.innerHTML = `
    <aside>
      <h2>Screen profiles</h2>
      <div class="device-list" role="group" aria-label="Screen profiles"></div>
      <div class="device-framing">
        <h3>Framing</h3>
        <div>
          <button data-mode="fit" aria-pressed="true">Fit stage</button>
          <button data-mode="project" aria-pressed="false">Project zoom</button>
        </div>
        <p>Fit stage shows the full 960 × 540 area. Project zoom uses the camera scale at the selected screen size.</p>
      </div>
      <div class="device-desktop">
        <h3>Android devices</h3>
        <p>Use Blockloom desktop to install the Android SDK, deploy to a phone or emulator, and mirror its screen.</p>
      </div>
    </aside>
    <div class="device-main">
      <div class="device-bar">
        <h2>Device screen</h2>
        <select aria-label="Screen profile"></select>
        <span class="device-size"></span>
        <select aria-label="Framing">
          <option value="fit">Fit stage</option><option value="project">Project zoom</option>
        </select>
        <button data-device="rotate">Rotate</button>
        <button data-device="play" class="primary"></button>
      </div>
      <div class="device-stage">
        <div class="device-screen">
          <canvas tabindex="0" aria-label="Device preview"></canvas>
          <div class="interface-layer"></div>
          <div class="game-bubbles"></div>
        </div>
        <div class="game-error" role="alert" hidden></div>
      </div>
      <div class="device-status"><span></span><span></span></div>
    </div>`;
  const find = (query) => root.querySelector(query);
  let canvas = find("canvas"),
    renderer,
    touches;
  const scene = find(".device-screen");
  const overlay = find(".interface-layer");
  const stage = find(".device-stage");
  const bubbles = find(".game-bubbles");
  const error = find(".game-error");
  const rotate = find('[data-device="rotate"]');
  const play = find('[data-device="play"]');
  const select = find('[aria-label="Screen profile"]');
  const framing = find('[aria-label="Framing"]');
  const size = find(".device-size");
  const status = find(".device-status");
  const modes = root.querySelectorAll("[data-mode]");
  const list = find(".device-list");
  const events = new AbortController();
  const on = (el, type, fn) => el.addEventListener(type, fn, { signal: events.signal });
  let project = getDraft().project;
  // The game's screens while it plays, as the player's UI core lays them out.
  let uiActs = [];
  // The actor clicked since the last step, and the finger that did it.
  let clicked;
  let pictures = projectPictures(project);
  const act = (json) => uiActs.length < 32 && uiActs.push(json);
  const ui = interfaceLayer(overlay, scene, act, events.signal, (id) => pictures(id));
  const views = await prepareViews(canvas, project, events.signal);
  const modeKey = views.items
    .map((item) => item.mode)
    .sort()
    .join("/");
  function useWorld(world) {
    ({ canvas, renderer, touches } = views.select(world));
    touches.clear();
    bubbles.replaceChildren();
    find(".device-framing").hidden = framing.hidden = world.mode === "ThreeD";
    status.lastElementChild.textContent = renderer.backend;
    resize();
  }
  const keys = new Set();
  // Hold short taps through VM startup and at least one 60 Hz simulation tick.
  const taps = new Map();
  function releaseKeys() {
    keys.clear();
    taps.clear();
  }
  let runtime,
    previous = 0,
    frame = 0,
    generation = 0;
  let profile = 0,
    portrait = false,
    fit = true,
    zoom,
    // The chosen screen in device pixels, and its scale on this page.
    device = [960, 540],
    factor = 1,
    // What the last frame drew: its centre and zoom.
    shown = { center: [0, 0], zoom: 1 },
    running = false,
    disposed = false;

  for (const item of views.items) {
    item.canvas.style.touchAction = "none";
    item.touches = gameTouches(item.canvas, events.signal, () => !!runtime, () => hasOrbit(runtime?.scene));
    on(item.canvas, "renderererror", (e) => report(e.detail));
  }
  rotate.prepend(icon("rotate-cw"));
  find(".device-bar h2").prepend(icon("monitor"));
  profiles.forEach(([name, glyph], index) => {
    const button = document.createElement("button");
    const label = document.createElement("span");
    label.append(name, document.createElement("small"));
    button.append(icon(glyph), label, icon("check"));
    list.append(button);
    select.add(new Option(name, String(index)));
    on(button, "click", () => choose(index));
  });

  function choose(index) {
    profile = index;
    resize();
    if (running) canvas.focus();
  }
  on(select, "change", () => choose(select.selectedIndex));
  on(rotate, "click", () => {
    portrait = !portrait;
    choose(profile);
  });
  function setMode(mode) {
    fit = mode === "fit";
    framing.value = mode;
    for (const button of modes) button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
    choose(profile);
  }
  on(framing, "change", () => setMode(framing.value));
  for (const button of modes) on(button, "click", () => setMode(button.dataset.mode));

  function resize() {
    if (!stage.clientWidth || !stage.clientHeight) return;
    let width, height;
    select.selectedIndex = profile;
    profiles.forEach(([, , w, h], index) => {
      const x = portrait ? h : w,
        y = portrait ? w : h;
      const button = list.children[index];
      button.setAttribute("aria-pressed", String(profile === index));
      button.querySelector("small").textContent = x + " × " + y;
      if (profile === index) {
        width = x;
        height = y;
      }
    });
    factor = Math.max(
      0.01,
      Math.min((stage.clientWidth - 48) / width, (stage.clientHeight - 48) / height),
    );
    device = [width, height];
    overlay.style.setProperty("--device-scale", String(factor));
    scene.style.width = Math.round(width * factor) + "px";
    scene.style.height = Math.round(height * factor) + "px";
    size.textContent = width + " × " + height + " (" + Math.round(factor * 100) + "%)";
    const { camera2d, camera } = (runtime?.scene ?? project).world;
    const scale = camera2d.zoom_height > 0 ? height / camera2d.zoom_height : (camera2d.zoom ?? camera.zoom);
    zoom = factor * (fit ? Math.min(width / 960, height / 540) : scale);
    schedule();
  }

  function schedule() {
    if (!disposed && !frame) frame = requestAnimationFrame(draw);
  }

  function speech(actors) {
    let count = 0;
    for (const actor of actors) {
      if (!actor.say || actor.components.some((c) => c.component === "Render" && !c.visible)) continue;
      const bubble = bubbles.children[count++] ?? bubbles.appendChild(document.createElement("span"));
      if (bubble.textContent !== actor.say) bubble.textContent = actor.say;
      if (renderer.speech) {
        renderer.speech(bubble, actor.id);
        continue;
      }
      const [x, y] = actor.components.find((c) => c.component === "Place").placement.position;
      const mid = canvas.clientWidth / 2;
      const edge = bubble.offsetWidth / 2;
      const [cx, cy] = shown.center;
      bubble.style.left = Math.max(edge, Math.min(canvas.clientWidth - edge, mid + (x - cx) * shown.zoom)) + "px";
      bubble.style.top = Math.max(bubble.offsetHeight + 12, canvas.clientHeight / 2 - (y - cy) * shown.zoom - 12) + "px";
    }
    while (bubbles.childElementCount > count) bubbles.lastChild.remove();
  }

  function report(reason) {
    error.textContent = reason.message || String(reason);
    error.hidden = false;
    stop();
  }
  let renderedScene;
  function draw(time) {
    frame = 0;
    if (!canvas.clientWidth || !canvas.clientHeight) return;
    try {
      let current = project;
      if (runtime) {
        const dt = previous ? Math.min(0.1, (time - previous) / 1000) : 0;
        const input = [...keys];
        for (const [code, left] of taps) {
          if (!keys.has(code)) input.push(code);
          if (dt >= left) taps.delete(code);
          else taps.set(code, left - dt);
        }
        runtime.input({
          ui,
          acts: uiActs.splice(0),
          clicked,
          touches: touches.sample(renderer, shown.center, shown.zoom),
          orbit: touches.orbit(),
        });
        clicked = undefined;
        const actors = runtime.step(dt, input);
        previous = time;
        current = { ...runtime.scene, actors };
        if (renderedScene !== runtime.scene.id) {
          renderedScene = runtime.scene.id;
          useWorld(current.world);
        }
        renderer.pluginMeshes?.(runtime.pluginMeshes());
        const paint = runtime.interface();
        if (paint !== undefined && !ui.draw(paint)) throw new Error("The game's interface could not be drawn.");
      }
      // Fit stage keeps its zoom and follows the view's centre.
      const eye = runtime && current.world.mode === "TwoD" && runtime.view?.(...device);
      shown = eye ? { center: [eye[0], eye[1]], zoom: fit ? zoom : eye[2] * factor } : { center: [0, 0], zoom };
      renderer.draw(current, shown);
      if (runtime) speech(current.actors);
      if (runtime) schedule();
    } catch (e) {
      report(e);
    }
  }

  function controls() {
    play.replaceChildren(icon(running ? "square" : "play"), running ? "Stop" : "Play");
    status.firstElementChild.textContent = running
      ? runtime
        ? "Keyboard and touch input. Press Esc to stop"
        : "Starting preview…"
      : "Browser preview";
  }
  function stop() {
    generation++;
    releaseKeys();
    touches.clear();
    if (!running) return;
    running = false;
    runtime?.destroy();
    runtime = null;
    ui.clear();
    uiActs = [];
    clicked = undefined;
    renderer.pluginMeshes?.([{ op: "clear" }]);
    if (renderedScene !== project.active_scene) {
      renderedScene = project.active_scene;
      useWorld(project.world);
    }
    bubbles.replaceChildren();
    controls();
    schedule();
  }
  on(play, "click", async () => {
    if (running) return stop();
    const current = ++generation;
    running = true;
    controls();
    error.hidden = true;
    canvas.focus();
    pictures = projectPictures(project);
    try {
      const preview = await startPreview(copyProject(project), views.tracing, scene);
      if (generation !== current) return preview.destroy();
      runtime = preview;
      controls();
      previous = 0;
      schedule();
    } catch (e) {
      if (generation === current) report(e);
    }
  });
  on(scene, "click", (event) => {
    if (event.target === canvas && runtime && renderer.pick)
      clicked = { actor: renderer.pick(event), finger: ui.clicker(event) };
  });
  on(scene, "keydown", (e) => {
    if (!running || e.altKey || e.metaKey || e.ctrlKey || e.key === "Tab") return;
    e.preventDefault();
    if (e.key === "Escape") return stop();
    if (!e.repeat) taps.set(e.code, 1 / 60);
    keys.add(e.code);
  });
  on(window, "keyup", (e) => keys.delete(e.code));
  on(scene, "focusout", () =>
    queueMicrotask(() => {
      if (!scene.contains(document.activeElement)) releaseKeys();
    }),
  );
  on(window, "blur", releaseKeys);
  function refresh() {
    stop();
    project = getDraft().project;
    renderedScene = project.active_scene;
    error.hidden = true;
    useWorld(project.world);
  }
  const observer = new ResizeObserver(resize);
  container.append(root);
  controls();
  renderedScene = project.active_scene;
  useWorld(project.world);
  observer.observe(stage);
  return {
    modeKey,
    refresh,
    stop,
    destroy() {
      disposed = true;
      stop();
      observer.disconnect();
      events.abort();
      cancelAnimationFrame(frame);
      root.remove();
    },
  };
}
