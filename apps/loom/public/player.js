import { mapSize } from "./sprites.js";
import { playbackScenes } from "./playback.js";
import { showInterface } from "./interface-preview.js";
import { createRenderer } from "./gpu.js";

const component = (actor, name) => actor.components.find((c) => c.component === name);
function bounds(actors) {
  let left = Infinity,
    right = -Infinity,
    top = -Infinity,
    bottom = Infinity;
  for (const actor of actors) {
    if (component(actor, "Render")?.visible === false) continue;
    const {
      position: [x, y],
      scale,
      stretch = [1, 1],
      rotation,
    } = component(actor, "Place").placement;
    const { size: base, radius, tilemap } = component(actor, "Look").visual;
    const size = tilemap ? mapSize(tilemap) : base;
    const angle = (rotation[2] * Math.PI) / 180,
      c = Math.abs(Math.cos(angle)),
      s = Math.abs(Math.sin(angle));
    const sx = Math.abs(stretch[0] * scale) * (size ? size[0] / 2 : radius);
    const sy = Math.abs(stretch[1] * scale) * (size ? size[1] / 2 : radius);
    const w = sx * c + sy * s,
      h = sx * s + sy * c;
    left = Math.min(left, x - w);
    right = Math.max(right, x + w);
    bottom = Math.min(bottom, y - h);
    top = Math.max(top, y + h);
  }
  if (!Number.isFinite(left)) return { center: [0, 0], width: 960, height: 720 };
  return {
    center: [(left + right) / 2, (bottom + top) / 2],
    width: Math.max(1, right - left),
    height: Math.max(1, top - bottom),
  };
}

export function playerView(container, project, signal, fail, onClick) {
  signal?.throwIfAborted();
  let previous;
  let framing;
  const root = document.createElement("div");
  root.style.cssText = "position:relative;width:100%;height:100%;overflow:hidden";
  const canvas = document.createElement("canvas");
  canvas.tabIndex = 0;
  canvas.setAttribute("aria-label", "Playing project");
  canvas.style.cssText = "display:block;width:100%;height:100%";
  const speech = document.createElement("div");
  let renderer;
  signal.addEventListener("abort", () => {
    renderer?.destroy();
    root.remove();
  });
  canvas.addEventListener("renderererror", fail, { signal });
  async function init() {
    renderer = await createRenderer(canvas, project.world);
    if (signal.aborted) renderer.destroy();
    if (container.closest("[data-tracing=off]")) renderer.disableTracing?.();
    if (renderer.pick && onClick)
      canvas.addEventListener("click", (event) => onClick(renderer.pick(event)), { signal });
    signal.throwIfAborted();
    return !!renderer.tracing;
  }
  function draw(actors, index, world = project.scenes[index].world) {
    const scene = project.scenes[index];
    if (previous !== scene) {
      framing = bounds(scene.world.mode === "ThreeD" ? [] : scene.actors);
      showInterface(overlay, scene.world.interface);
      previous = scene;
    }
    const { center, width, height } = framing;
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    const zoom = Math.min(4, Math.max(0.02, 0.84 * Math.min(w / width, h / height)));
    renderer.draw(
      { actors, world, plugin_resources: project.plugin_resources },
      { center, zoom, selected: null, grid: false },
    );
    let count = 0;
    for (const actor of actors) {
      if (!actor.say || component(actor, "Render")?.visible === false) continue;
      const bubble = speech.children[count++] ?? speech.appendChild(document.createElement("span"));
      const {
        position: [x, y],
        scale,
      } = component(actor, "Place").placement;
      const look = component(actor, "Look").visual;
      const rise =
        (look.radius ??
          (look.size?.[1] ?? look.scale?.[1] ?? (look.tilemap ? mapSize(look.tilemap)[1] : 0)) / 2) *
        Math.abs(scale);
      if (!bubble.style.position)
        bubble.style.cssText =
          "position:absolute;transform:translate(-50%,calc(-100% - 8px));max-width:min(280px,90%);overflow-wrap:anywhere;padding:6px 10px;border-radius:10px;background:var(--panel);color:var(--text);pointer-events:none";
      bubble.style.left = w / 2 + (x - center[0]) * zoom + "px";
      bubble.style.top = h / 2 - (y + rise - center[1]) * zoom + "px";
      if (bubble.textContent !== actor.say) bubble.textContent = actor.say;
      renderer.speech?.(bubble, actor.id);
    }
    while (speech.childElementCount > count) speech.lastChild.remove();
  }
  const overlay = document.createElement("div");
  overlay.style.cssText = "position:absolute;inset:0";
  root.append(canvas, overlay, speech);
  container.replaceChildren(root);
  return { root, canvas, init, draw };
}

export async function playShared(container, project, signal, online) {
  signal?.throwIfAborted();
  // Studio runs the scene being edited. Published and private play pages
  // start at the boot scene, even when another scene was last edited.
  const source = JSON.stringify({ ...project, active_scene: project.default_scene });
  const playback = playbackScenes(project);
  if (new TextEncoder().encode(source).length > 2 * 1024 * 1024 || project.actors.length > 128)
    throw new Error("Project exceeds playback limits.");
  const sandbox = document.createElement("iframe");
  sandbox.sandbox = "allow-scripts";
  sandbox.hidden = true;
  sandbox.referrerPolicy = "no-referrer";
  sandbox.setAttribute("credentialless", "");
  const { port1: port, port2 } = new MessageChannel();
  const lifecycle = new AbortController();
  const keys = new Set();
  let timer,
    frame,
    previous,
    booted = false,
    playing = false;
  const first = Promise.withResolvers();
  function stop() {
    if (lifecycle.signal.aborted) return;
    lifecycle.abort();
    signal?.removeEventListener("abort", stop);
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    port.close();
    port2.close();
    first.reject(new DOMException("Playback cancelled", "AbortError"));
  }
  function fail() {
    if (lifecycle.signal.aborted) return;
    const message = "Playback stopped. The project could not run within the player limits.";
    first.reject(new Error(message));
    stop();
    if (playing) {
      container.textContent = message;
      online?.fail(message);
    }
  }
  function budget(ms) {
    clearTimeout(timer);
    timer = setTimeout(fail, ms);
  }
  const options = { signal: lifecycle.signal };
  let clicked;
  const { root, canvas, init, draw } = playerView(container, project, lifecycle.signal, fail, (id) => {
    clicked = id;
  });
  function input(seconds) {
    const actor = clicked;
    clicked = undefined;
    return online
      ? { actor, seconds, keys: online.keys(), guestKeys: online.guestKeys() }
      : { actor, seconds, keys: [...keys] };
  }
  // A stalled VM cannot queue work. Only one frame is allowed in flight.
  function tick(now) {
    budget(2000);
    port.postMessage(input(previous ? Math.min(0.1, (now - previous) / 1000) : 1 / 60));
    previous = now;
  }
  port.onmessage = ({ data }) => {
    clearTimeout(timer);
    try {
      if (typeof data?.frame !== "string" || data.frame.length > 1024 * 1024 || !Number.isInteger(data.scene))
        return fail();
      if (
        data.environment !== undefined &&
        (typeof data.environment !== "string" || data.environment.length > 8192)
      )
        return fail();
      const actors = playback.actors(data.scene, data.frame, data.environment);
      const world = playback.scenes[data.scene].world;
      draw(actors, data.scene, world);
      online?.frame(actors, data.scene, world);
      if (!playing) {
        playing = true;
        canvas.focus({ preventScroll: true });
        first.resolve(stop);
      }
      frame = requestAnimationFrame(tick);
    } catch {
      fail();
    }
  };
  port.onmessageerror = fail;
  if (!online) {
    canvas.addEventListener(
      "keydown",
      (event) => {
        if (event.ctrlKey || event.metaKey || event.altKey || event.code === "Tab" || event.code === "Escape")
          return;
        if (event.code.startsWith("Arrow") || event.code === "Space") event.preventDefault();
        if (keys.size < 64) keys.add(event.code);
      },
      options,
    );
    canvas.addEventListener("keyup", (event) => keys.delete(event.code), options);
    canvas.addEventListener("blur", () => keys.clear(), options);
  }
  signal?.addEventListener("abort", stop, { once: true });
  budget(30000);
  const asset = async (path, method) => {
    const response = await fetch(path, { ...options, credentials: "omit", redirect: "error" });
    if (!response.ok) throw new Error("Player unavailable");
    return response[method]();
  };
  async function start() {
    const [glue, workerCode, bytes] = await Promise.all([
      asset("/blockloom_web.js", "text"),
      asset("/player-worker.js", "text"),
      asset("/blockloom_web.bin", "arrayBuffer"),
    ]);
    lifecycle.signal.throwIfAborted();
    const tracing = await init();
    window.addEventListener(
      "message",
      (event) => {
        if (event.source !== sandbox.contentWindow || event.origin !== "null") return;
        if (event.data === "loom-worker-error") return fail();
        if (event.data !== "loom-player-ready" || booted) return;
        booted = true;
        // Opaque destinations require '*'. Only this specific frame receives the capability.
        sandbox.contentWindow.postMessage({ glue, workerCode, bytes }, "*", [port2, bytes]);
        port.postMessage({ project: source, tracing, ...input(1 / 60) });
      },
      options,
    );
    sandbox.src = "/player-frame";
    root.append(sandbox);
  }
  start().catch(fail);
  return first.promise;
}
