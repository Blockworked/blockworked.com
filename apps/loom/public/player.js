import { assetFiles, measure, withinBudget } from "./media.js";
import { mapSize } from "./sprites.js";
import { gameTouches, hasOrbit, touchScreen } from "./touch.js";
import { gameAudio } from "./audio.js";
import { padRumble, padSample } from "./gamepad.js";
import { PlaybackKeys, withLegacySkin, playbackScenes, prepareViews, sceneBounds } from "./playback.js";
import { interfaceLayer, projectPictures } from "./interface-paint.js";
import { bubbleStyle, speechSheet } from "./speech.js";

// A game's saved variables stay in this browser, every slot in one entry.
const SAVE_BYTES = 256 * 1024;
export function gameSaves(key) {
  const name = key ? "loom-saves:" + key : null;
  let kept = "{}";
  if (name) {
    try {
      const text = localStorage.getItem(name);
      const parsed = text && text.length <= SAVE_BYTES ? JSON.parse(text) : null;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) kept = text;
    } catch {
      // Storage may be blocked or hold something unreadable. The game starts fresh.
    }
  }
  return {
    read: () => kept,
    write(text) {
      kept = text;
      if (!name) return;
      try {
        localStorage.setItem(name, text);
      } catch {
        // A full or blocked storage keeps this run's saves in memory only.
      }
    },
  };
}

// Mouse buttons held over the game by the desktop's names. A press lasts
// until one sample has seen it, so a quick click between frames still counts.
const MOUSE_BUTTONS = ["left", "middle", "right"];
export function mouseButtons(root, signal) {
  const held = new Set(),
    seen = new Set();
  const options = { signal };
  root.addEventListener(
    "pointerdown",
    (event) => {
      const name = event.pointerType === "mouse" && MOUSE_BUTTONS[event.button];
      if (name) held.add(name), seen.add(name);
    },
    options,
  );
  const up = (event) => {
    if (event.pointerType === "mouse") held.delete(MOUSE_BUTTONS[event.button]);
  };
  window.addEventListener("pointerup", up, options);
  window.addEventListener("pointercancel", up, options);
  window.addEventListener("blur", () => held.clear(), options);
  // The right button belongs to the game, not the page's menu.
  root.addEventListener("contextmenu", (event) => event.preventDefault(), options);
  return {
    sample() {
      const names = [...new Set([...held, ...seen])];
      seen.clear();
      return JSON.stringify(names);
    },
  };
}

const component = (actor, name) => actor.components.find((c) => c.component === name);

// Checks the plugin meshes the player worker sends before the renderer draws them.
function pluginMeshes(ops) {
  const floats = (a) => a instanceof Float32Array;
  const point = (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
  return (
    Array.isArray(ops) &&
    ops.length <= 65536 &&
    ops.every(
      (op) =>
        op?.op === "clear" ||
        (typeof op?.key === "string" &&
          op.key.length <= 300 &&
          (op.op === "remove" ||
            (op.op === "visibility" && typeof op.visible === "boolean") ||
            (op.op === "put" &&
              floats(op.positions) &&
              op.positions.length % 3 === 0 &&
              floats(op.normals) &&
              floats(op.colors) &&
              op.indices instanceof Uint32Array &&
              op.indices.length % 3 === 0 &&
              op.indices.every((i) => i < op.positions.length / 3) &&
              point(op.origin) &&
              (op.emission === null || op.emission === undefined || point(op.emission)) &&
              Number.isFinite(op.roughness)))),
    )
  );
}
// The player's 2D view: JSON [x, y, pixels per world unit].
function validView(text) {
  if (typeof text !== "string" || text.length > 200) return false;
  const view = JSON.parse(text);
  return (
    Array.isArray(view) &&
    view.length === 3 &&
    view.every(Number.isFinite) &&
    view[2] > 0 &&
    view[2] <= 200
  );
}
// Letterbox bars, the fade wash and the 3D camera shake: JSON
// [bar, wash, white, x, y, z, spin x, y, z], bar and wash 0..1.
function validScreen(text) {
  if (typeof text !== "string" || text.length > 400) return false;
  const screen = JSON.parse(text);
  return (
    Array.isArray(screen) &&
    screen.length === 9 &&
    screen.every(Number.isFinite) &&
    screen.slice(0, 3).every((n) => n >= 0 && n <= 1) &&
    screen.slice(3).every((n) => Math.abs(n) <= 1)
  );
}
// Floating numbers: JSON [[x, y, rise px, alpha, label, tone]], at most 64.
function validFloaters(text) {
  if (typeof text !== "string" || text.length > 16384) return false;
  const list = JSON.parse(text);
  return (
    Array.isArray(list) &&
    list.length <= 64 &&
    list.every(
      (f) =>
        Array.isArray(f) &&
        f.length === 6 &&
        f.slice(0, 4).every(Number.isFinite) &&
        f[3] >= 0 &&
        f[3] <= 1 &&
        typeof f[4] === "string" &&
        f[4].length <= 32 &&
        [-1, 0, 1].includes(f[5]),
    )
  );
}
// A trail ghost: actor, x, y, z, rotation, scale, stretch x and y, frame and
// clip (-1 for none), alpha and the trail's color.
function validGhosts(text) {
  if (typeof text !== "string" || text.length > 262144) return false;
  const list = JSON.parse(text);
  return (
    Array.isArray(list) &&
    list.length <= 1024 &&
    list.every(
      (g) =>
        Array.isArray(g) &&
        g.length === 12 &&
        typeof g[0] === "string" &&
        g[0].length <= 64 &&
        g.slice(1, 11).every(Number.isFinite) &&
        [g[8], g[9]].every((i) => Number.isInteger(i) && i >= -1) &&
        g[10] >= 0 &&
        g[10] <= 0.5 &&
        typeof g[11] === "string" &&
        /^#[\da-f]{6}$/i.test(g[11]),
    )
  );
}
// Blockloom's smoke puffs, `[serial, x, y, z, radius]` each, with 64 by 64
// alpha bytes a puff after, as desktop's grid writes them.
export function smokePuffs(text, alpha) {
  if (typeof text !== "string" || text.length > 4096) return;
  const list = JSON.parse(text);
  if (
    !Array.isArray(list) ||
    list.length > 16 ||
    !(alpha instanceof Uint8Array) ||
    alpha.length !== list.length * 4096 ||
    !alpha.every((a) => a <= 180) ||
    !list.every(
      (p) =>
        Array.isArray(p) &&
        p.length === 5 &&
        Number.isSafeInteger(p[0]) &&
        p[0] > 0 &&
        p.every(Number.isFinite) &&
        p[4] > 0 &&
        p[4] <= 100,
    )
  )
    return;
  return list.length ? { list, alpha } : null;
}
// Blockloom's lightning flash, `[level, pulse, color]`: the 2D background
// washes towards the color as desktop's does.
export function lightningFlash(text) {
  if (typeof text !== "string" || text.length > 256) return;
  const flash = JSON.parse(text);
  if (
    !Array.isArray(flash) ||
    flash.length !== 3 ||
    !(flash[0] >= 0 && flash[0] <= 1) ||
    !(flash[1] >= 0 && flash[1] <= 1000) ||
    typeof flash[2] !== "string" ||
    !/^#[\da-f]{6}$/i.test(flash[2])
  )
    return;
  return flash[0] > 0 ? flash : null;
}
// Blockloom's 2D rain, snow and leaves, seven floats a mote: kind (0 rain,
// 1 snow, 2 leaf, 3 splash), left and top as screen fractions, width and
// height in pixels, clockwise radians and alpha.
export function weatherMotes(motes) {
  if (!(motes instanceof Float32Array) || motes.length % 7 || motes.length > 480 * 7) return;
  for (let i = 0; i < motes.length; i += 7) {
    const [kind, x, y, w, h, turn, alpha] = motes.subarray(i, i + 7);
    if (
      ![0, 1, 2, 3].includes(kind) ||
      !(x >= -0.1 && x <= 1.1 && y >= -0.1 && y <= 1.1) ||
      !(w > 0 && w <= 40 && h > 0 && h <= 40) ||
      !Number.isFinite(turn) ||
      !(alpha >= 0 && alpha <= 1)
    )
      return;
  }
  return motes.length ? motes : null;
}
// Desktop's mote colors: rain, snow, leaf and splash.
const MOTE_COLORS = ["191,217,255", "255,255,255", "217,128,38", "204,230,255"];
// Draws the motes as desktop's UI nodes: from their top left corner, turned
// about their middle, rain square and the rest rounded.
export function drawMotes(context, width, height, motes) {
  context.clearRect(0, 0, width, height);
  for (let i = 0; i < (motes?.length ?? 0); i += 7) {
    const [kind, x, y, w, h, turn, alpha] = motes.subarray(i, i + 7);
    context.save();
    context.translate(x * width + w / 2, y * height + h / 2);
    context.rotate(turn);
    context.fillStyle = `rgba(${MOTE_COLORS[kind]},${alpha})`;
    context.beginPath();
    if (kind === 0) context.rect(-w / 2, -h / 2, w, h);
    else context.roundRect(-w / 2, -h / 2, w, h, Math.min(w, h) / 2);
    context.fill();
    context.restore();
  }
}
// Desktop's bars each take a tenth of the height, over the interface.
function showScreen(chrome, [bar, wash, white]) {
  const [top, bottom, fade] = chrome.children;
  top.style.height = bottom.style.height = bar * 10 + "%";
  fade.style.background = white ? "#fff" : "#000";
  fade.style.opacity = String(wash);
}
export function playerView(container, project, signal, fail, onClick) {
  signal?.throwIfAborted();
  let previous;
  let framing, zoom, center;
  const root = document.createElement("div");
  root.style.cssText = "position:relative;width:100%;height:100%;overflow:hidden";
  let canvas = document.createElement("canvas");
  canvas.tabIndex = 0;
  canvas.setAttribute("aria-label", "Playing project");
  canvas.style.cssText = "display:block;width:100%;height:100%";
  const speech = document.createElement("div");
  let views, renderer, touches, shake;
  signal.addEventListener("abort", () => root.remove());
  async function init() {
    views = await prepareViews(canvas, project, signal);
    for (const item of views.items) {
      const { canvas, renderer } = item;
      canvas.addEventListener("renderererror", fail, { signal });
      if (container.closest("[data-tracing=off]")) renderer.disableTracing?.();
      if (onClick) {
        canvas.style.touchAction = "none";
        item.touches = gameTouches(canvas, signal, () => !!previous, () => hasOrbit(previous));
        if (renderer.pick)
          canvas.addEventListener("click", (event) => onClick(renderer.pick(event), ui.clicker(event)), { signal });
      }
    }
    return views.tracing;
  }
  // A 2D view the player framed as desktop does: centre and pixels per unit.
  function draw(actors, index, world = project.scenes[index].world, meshes, view, screen, floaters, ghosts, smoke, flash, motes) {
    const scene = project.scenes[index];
    if (previous !== scene) {
      ({ canvas, renderer, touches } = views.select(world));
      if (previous) touches?.clear();
      speech.replaceChildren();
      framing = sceneBounds(scene.world.mode === "ThreeD" ? [] : scene.actors);
      previous = scene;
    }
    if (meshes?.length) renderer.pluginMeshes?.(meshes);
    if (screen) {
      showScreen(chrome, screen);
      shake = screen.some((n, i) => i > 2 && n !== 0) ? screen : null;
    }
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    const { width, height } = framing;
    center = framing.center;
    if (view && world.mode !== "ThreeD") {
      center = [view[0], view[1]];
      zoom = view[2];
    } else zoom = Math.min(4, Math.max(0.02, 0.84 * Math.min(w / width, h / height)));
    renderer.draw(
      { actors, world, plugin_resources: project.plugin_resources, ghosts, smoke, flash },
      { center, zoom, selected: null, grid: false, shake: shake?.slice(3) },
    );
    if (motes || weather.dataset.drawn) {
      const scale = devicePixelRatio || 1;
      const width = Math.round(w * scale),
        height = Math.round(h * scale);
      if (weather.width !== width || weather.height !== height) {
        weather.width = width;
        weather.height = height;
      }
      const context = weather.getContext("2d");
      context.setTransform(scale, 0, 0, scale, 0, 0);
      drawMotes(context, w, h, motes);
      weather.dataset.drawn = motes ? "1" : "";
    }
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
      if (bubble.className !== "loom-speech" || bubble.dataset.world !== String(index)) {
        bubble.className = "loom-speech";
        bubble.dataset.world = String(index);
        bubble.style.cssText = bubbleStyle(scene.world.speech_bubble);
      }
      bubble.style.left = w / 2 + (x - center[0]) * zoom + "px";
      bubble.style.top = h / 2 - (y + rise - center[1]) * zoom + "px";
      if (bubble.textContent !== actor.say) bubble.textContent = actor.say;
      renderer.speech?.(bubble, actor.id);
    }
    while (speech.childElementCount > count) speech.lastChild.remove();
    // Floating numbers rise from where they started, red below zero and
    // green above, as on the desktop.
    if (floaters) {
      floating.replaceChildren(
        ...floaters.map(([x, y, rise, alpha, label, tone]) => {
          const number = document.createElement("span");
          number.textContent = label;
          number.style.cssText =
            "position:absolute;transform:translate(-50%,-100%);font:22px system-ui,sans-serif;white-space:nowrap";
          number.style.color = tone < 0 ? "rgb(255,77,64)" : tone > 0 ? "rgb(115,255,128)" : "#fff";
          number.style.opacity = String(alpha);
          number.style.left = w / 2 + (x - center[0]) * zoom + "px";
          number.style.top = h / 2 - (y - center[1]) * zoom - rise + "px";
          return number;
        }),
      );
    }
  }
  // Under the interface, as desktop's weather nodes are.
  const weather = document.createElement("canvas");
  weather.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
  // The game's screens, as the player's UI core lays them out.
  const overlay = document.createElement("div");
  overlay.style.cssText = "position:absolute;inset:0;pointer-events:none";
  const acts = [];
  const ui = interfaceLayer(overlay, root, (json) => acts.length < 32 && acts.push(json), signal, projectPictures(project));
  const chrome = document.createElement("div");
  chrome.style.cssText = "position:absolute;inset:0;pointer-events:none";
  for (const edge of ["top", "bottom", "inset"]) {
    const part = chrome.appendChild(document.createElement("div"));
    part.style.cssText =
      edge === "inset"
        ? "position:absolute;inset:0;opacity:0"
        : `position:absolute;left:0;right:0;${edge}:0;height:0;background:#000`;
  }
  const floating = document.createElement("div");
  floating.style.cssText = "position:absolute;inset:0;pointer-events:none;overflow:hidden";
  root.append(canvas, weather, overlay, speech, floating, chrome, speechSheet());
  container.replaceChildren(root);
  return {
    root,
    get canvas() {
      return canvas;
    },
    init,
    draw,
    orbit: () => touches?.orbit(),
    sample: () => touches?.sample(renderer, center, zoom),
    viewport: () => [canvas.clientWidth, canvas.clientHeight],
    ui,
    // What the screen reader mirror asked for since the last frame.
    takeActs: () => acts.splice(0),
  };
}

export async function playShared(container, project, signal, online, onFailure, saveKey) {
  signal?.throwIfAborted();
  // Studio runs the scene being edited. Published and private play pages
  // start at the boot scene, even when another scene was last edited.
  project = await withLegacySkin(project);
  signal?.throwIfAborted();
  const pack = measure(project);
  withinBudget(pack);
  const source = JSON.stringify({ ...pack.manifest, active_scene: project.default_scene });
  const playback = playbackScenes(project);
  if (project.actors.length > 128) throw new Error("Project exceeds playback limits.");
  const sandbox = document.createElement("iframe");
  sandbox.sandbox = "allow-scripts";
  sandbox.hidden = true;
  sandbox.referrerPolicy = "no-referrer";
  sandbox.setAttribute("credentialless", "");
  const { port1: port, port2 } = new MessageChannel();
  const lifecycle = new AbortController();
  // Online play keeps saves for the run only, as the desktop server does.
  const saves = gameSaves(online ? null : saveKey);
  const keys = new PlaybackKeys();
  // The game asks for the pointer; a browser grants it only inside a click.
  let wantLock = false;
  // A trail's ghosts, kept between the worker's updates.
  let ghosts = [];
  // Its smoke puffs, likewise.
  let smoke = null;
  // And its lightning flash.
  let flash = null;
  // And its 2D weather.
  let motes = null;
  const held = () => !!document.pointerLockElement && document.pointerLockElement === view.canvas;
  function release() {
    if (root.contains(document.pointerLockElement)) document.exitPointerLock();
  }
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
    release();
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
      onFailure?.(message);
    }
  }
  function budget(ms) {
    clearTimeout(timer);
    timer = setTimeout(fail, ms);
  }
  const options = { signal: lifecycle.signal };
  let clicked;
  const view = playerView(container, project, lifecycle.signal, fail, (actor, finger) => {
    clicked = { actor, finger };
  });
  const { root, init, draw, sample } = view;
  const audio = gameAudio(project, root);
  lifecycle.signal.addEventListener("abort", audio.destroy);
  const mouse = online ? null : mouseButtons(root, lifecycle.signal);
  function input(seconds) {
    const { actor, finger } = clicked ?? {};
    clicked = undefined;
    const touch = sample();
    const ui = {
      uiViewport: view.ui.viewport(),
      uiPointer: view.ui.pointer(),
      uiFingers: view.ui.fingers(),
      uiActs: view.takeActs(),
      uiWheel: view.ui.wheel(),
      uiEdits: view.ui.edits(),
    };
    return online
      ? { actor, finger, seconds, touch, keys: online.keys(), guestKeys: online.guestKeys(), viewport: view.viewport(), ...ui }
      : { actor, finger, seconds, touch, orbit: view.orbit(), keys: keys.sample(seconds, project.world.fixed_rate), locked: held(), pad: JSON.stringify(padSample()), mouse: mouse.sample(), viewport: view.viewport(), ...ui };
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
      if (data.pointerLock !== undefined && typeof data.pointerLock !== "boolean") return fail();
      if (data.interface !== undefined && !view.ui.draw(data.interface)) return fail();
      if (data.saves !== undefined && (typeof data.saves !== "string" || data.saves.length > SAVE_BYTES))
        return fail();
      if (data.meshes !== undefined && !pluginMeshes(data.meshes)) return fail();
      if (data.view !== undefined && !validView(data.view)) return fail();
      if (data.screen !== undefined && !validScreen(data.screen)) return fail();
      if (data.floaters !== undefined && !validFloaters(data.floaters)) return fail();
      if (data.ghosts !== undefined && !validGhosts(data.ghosts)) return fail();
      if (data.ghosts !== undefined) ghosts = JSON.parse(data.ghosts);
      if (data.smoke !== undefined) {
        smoke = smokePuffs(data.smoke, data.smokeAlpha);
        if (smoke === undefined) return fail();
      }
      if (data.flash !== undefined) {
        flash = lightningFlash(data.flash);
        if (flash === undefined) return fail();
      }
      if (data.motes !== undefined) {
        motes = weatherMotes(data.motes);
        if (motes === undefined) return fail();
      }
      if (data.thunder !== undefined && !(data.thunder instanceof Int16Array && data.thunder.length <= 220500))
        return fail();
      if (data.rumble !== undefined && !padRumble(data.rumble)) return fail();
      if (data.log !== undefined && !(Array.isArray(data.log) && data.log.every((l) => typeof l === "string")))
        return fail();
      for (const line of data.log ?? []) console.warn("Game:", line.slice(0, 500));
      if (data.saves !== undefined) saves.write(data.saves);
      wantLock = !online && data.pointerLock === true;
      if (!wantLock || (document.pointerLockElement && !held())) release();
      const actors = playback.actors(data.scene, data.frame, data.environment);
      audio.sync(data.audio, data.thunder, data.captions, data.audioRoom);
      const world = playback.scenes[data.scene].world;
      draw(
        actors,
        data.scene,
        world,
        data.meshes,
        data.view && JSON.parse(data.view),
        data.screen && JSON.parse(data.screen),
        data.floaters && JSON.parse(data.floaters),
        ghosts,
        smoke,
        flash,
        motes,
      );
      online?.frame(actors, data.scene, world);
      if (!playing) {
        playing = true;
        view.canvas.focus({ preventScroll: true });
        first.resolve(stop);
      }
      frame = requestAnimationFrame(tick);
    } catch {
      fail();
    }
  };
  port.onmessageerror = fail;
  if (!online) {
    root.addEventListener(
      "keydown",
      (event) => {
        // Escape reaches the game too: it is the pause key, and it also frees a held pointer.
        if (event.ctrlKey || event.metaKey || event.altKey || event.code === "Tab") return;
        if (event.code.startsWith("Arrow") || event.code === "Space") event.preventDefault();
        keys.press(event.code);
      },
      options,
    );
    root.addEventListener("keyup", (event) => keys.delete(event.code), options);
    root.addEventListener(
      "focusout",
      () =>
        queueMicrotask(() => {
          if (!root.contains(document.activeElement)) keys.clear();
        }),
      options,
    );
    window.addEventListener("blur", () => keys.clear(), options);
    root.addEventListener(
      "click",
      () => {
        if (!wantLock || held()) return;
        try {
          Promise.resolve(view.canvas.requestPointerLock()).catch(() => {});
        } catch {
          // The page may refuse the lock, as in a frame without permission. The game reads unlocked.
        }
      },
      options,
    );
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
        const files = assetFiles(project);
        port.postMessage(
          {
            project: source, files, tracing, audioVersion: 2, roomVersion: 1,
            saves: saves.read(), touchScreen: touchScreen(), ...input(1 / 60),
          },
          files.map(([, bytes]) => bytes.buffer),
        );
      },
      options,
    );
    sandbox.src = "/player-frame";
    root.append(sandbox);
  }
  start().catch(fail);
  return first.promise;
}
