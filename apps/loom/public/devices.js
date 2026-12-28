import { playDraft } from "./draft-player.js";
import { icon } from "./icons.js";
import { prepareViews } from "./playback.js";

// Logical screen sizes, in landscape CSS pixels. No device discovery or permissions.
const profiles = [
  ["Phone", "smartphone", 844, 390],
  ["Small phone", "smartphone", 640, 360],
  ["Tablet", "tablet", 1024, 768],
  ["Desktop", "monitor", 1280, 720],
];

export async function mountDevices(container, { getDraft }) {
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
        </div>
        <div class="game-error" role="alert" hidden></div>
      </div>
      <div class="device-status"><span></span><span></span></div>
    </div>`;
  const find = (query) => root.querySelector(query);
  let canvas = find("canvas"), renderer;
  const scene = find(".device-screen");
  const stage = find(".device-stage");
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
  const views = await prepareViews(canvas, project, events.signal);
  const modeKey = views.items
    .map((item) => item.mode)
    .sort()
    .join("/");
  function useWorld(world) {
    ({ canvas, renderer } = views.select(world));
    find(".device-framing").hidden = framing.hidden = world.mode === "ThreeD";
    status.lastElementChild.textContent = renderer.backend;
    resize();
  }
  let playback, frame = 0;
  let profile = 0,
    portrait = false,
    fit = true,
    zoom,
    factor = 1,
    running = false,
    disposed = false;

  for (const item of views.items) {
    item.canvas.style.touchAction = "none";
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
    scene.style.width = Math.round(width * factor) + "px";
    scene.style.height = Math.round(height * factor) + "px";
    size.textContent = width + " × " + height + " (" + Math.round(factor * 100) + "%)";
    const { camera2d, camera } = project.world;
    const scale = camera2d.zoom_height > 0 ? height / camera2d.zoom_height : (camera2d.zoom ?? camera.zoom);
    zoom = factor * (fit ? Math.min(width / 960, height / 540) : scale);
    schedule();
  }

  function schedule() {
    if (!disposed && !frame) frame = requestAnimationFrame(draw);
  }

  function report(reason) {
    error.textContent = reason.message || String(reason);
    error.hidden = false;
    stop();
  }
  function draw() {
    frame = 0;
    if (running || !canvas.clientWidth || !canvas.clientHeight) return;
    try {
      renderer.draw(project, { center: [0, 0], zoom });
    } catch (e) {
      report(e);
    }
  }

  function controls() {
    play.replaceChildren(icon(running ? "square" : "play"), running ? "Stop" : "Play");
    framing.disabled = running;
    status.firstElementChild.textContent = running ? "Playing" : "Device preview";
  }
  function stop() {
    if (!running) return;
    running = false;
    playback.abort();
    status.lastElementChild.textContent = renderer.backend;
    controls();
    schedule();
  }
  on(play, "click", async () => {
    if (running) return stop();
    error.hidden = true;
    playback = new AbortController();
    running = true;
    controls();
    status.lastElementChild.textContent = "Loading WebGPU player…";
    await playDraft(scene, project, playback.signal, () => {
      status.lastElementChild.textContent = "WebGPU";
    }, report, stop);
  });
  function refresh() {
    stop();
    project = getDraft().project;
    error.hidden = true;
    useWorld(project.world);
  }
  const observer = new ResizeObserver(resize);
  container.append(root);
  controls();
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
