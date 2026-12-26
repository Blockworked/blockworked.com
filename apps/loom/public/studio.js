import { assetFiles, measure, withinBudget, separate, restore, mediaFields, byteSize } from "./media.js";
import { openDraft } from "./draft-store.js";
import { mountAssets } from "./assets.js";
import { sceneLabel, openScenes } from "./scenes.js";
import { gameAudio } from "./audio.js";
import { withLegacySkin, playbackScenes } from "./playback.js";
import { maxPlayers, playerLimit } from "./multiplayer.js";
import { meshOps } from "./plugin-data.js";
import { $, localKey, notice, api, hasParts, exportFile } from "./ui.js";
import { icon } from "./icons.js";
import { mountDevices } from "./devices.js";
import { mountGame } from "./game.js";
import { touchScreen } from "./touch.js";

const params = new URLSearchParams(location.search);
const id = params.get("id");
const example = id ? null : params.get("example");
// A share link opens a separate local copy, never the visitor's own draft.
const edit = id || example ? null : params.get("edit");
const threeD = !id && !example && !edit && params.get("mode") === "3d";
const key = edit
  ? "blockloom.edit.v1." + edit
  : threeD
    ? localKey + ".3d"
    : example
      ? "blockloom.example.v1." + example
      : localKey;
const code = $("#code-frame"),
  stage = $("#stage");
let saved, raw, info, game, account, active, modulePromise;
// GPUI owns selection, scene edits and history. Mirror only the immutable
// payload handles, including those still reachable through Undo and Redo.
let media = new Map(),
  pendingMedia,
  baselineMedia,
  savedMedia;
const undoMedia = [],
  redoMedia = [];
function decoded(text, assets) {
  const doc = JSON.parse(text);
  restore(doc.project, assets);
  return doc;
}
const draft = () => decoded(raw, media);
function encode(doc) {
  const pack = measure(doc.project);
  withinBudget(pack);
  const next = new Map();
  for (const [path, chunks] of pack.media) {
    // Reimport creates a fresh asset ID. Preserve the original arrays across
    // ordinary property edits that cloned the scene.
    const old = media.get(path);
    next.set(
      path,
      old && old.length === chunks.length && old.every((v, i) => v === chunks[i]) ? old : chunks,
    );
  }
  pendingMedia = next.size === media.size && [...next].every(([k, v]) => media.get(k) === v) ? media : next;
  return JSON.stringify({ ...doc, project: pack.manifest });
}
function editScene(next) {
  try {
    command("scene", encode(next));
  } finally {
    pendingMedia = undefined;
  }
}
let guest, sharing;
const dirty = () => (id ? raw !== saved : guest?.dirty);

function status() {
  $("#saved").textContent = !id ? guest.status : dirty() ? "Unsaved changes" : "Saved to account";
  const { project } = draft();
  sceneLabel(project);
  multiplayer.dataset.enabled = String(project.multiplayer?.enabled === true);
  return project;
}

// Account projects never enter the anonymous draft slot. A local draft is
// copied to the account only by the explicit Save to account action.
function write(next, action = "init", limit = 0) {
  const payloads =
    action === "undo" ? undoMedia.at(-1) : action === "redo" ? redoMedia.at(-1) : (pendingMedia ?? media);
  const doc = JSON.parse(next);
  let extra = 0;
  for (const { item, key } of mediaFields(doc.project)) {
    const ref = item[key];
    extra += ref[2] + ref[1] * 3 + 1 - JSON.stringify(ref).length;
  }
  const size = byteSize(doc.project);
  withinBudget({ bytes: size + extra, size });
  restore(doc.project, payloads);
  if (!id) {
    if (extra > 1024 * 1024) guest.write(next, payloads);
    else guest.write(payloads.size ? JSON.stringify(doc) : next);
  }
  if (action === "undo") {
    undoMedia.pop();
    redoMedia.push(media);
  } else if (action !== "select_actor") {
    if (action === "redo") redoMedia.pop();
    else redoMedia.length = 0;
    undoMedia.push(media);
    if (undoMedia.length > limit) undoMedia.splice(0, undoMedia.length - limit);
  }
  media = payloads;
  pendingMedia = undefined;
  raw = next;
  const project = status();
  assets.refresh();
  return project;
}

window.addEventListener("beforeunload", (event) => {
  if (dirty()) {
    event.preventDefault();
    event.returnValue = true;
  }
});

async function save() {
  const snapshot = raw,
    snapshotMedia = media;
  const { project } = draft();
  const result = await api(
    id ? "projects/" + id : "projects",
    id ? "PUT" : "POST",
    {
      project,
      title: info.title,
      kind: info.kind,
      description: info.description,
      revision: info.revision,
    },
    {
      reuse: savedMedia === snapshotMedia,
      progress: (text) => {
        if (raw === snapshot) $("#saved").textContent = text;
      },
    },
  ).finally(status);
  if (!id) {
    if (snapshot === raw) location.assign("/studio?id=" + result.id + "&view=" + active);
    else notice("Saved a copy to My projects. Your newer changes are still in this browser.");
    return;
  }
  info.revision = result.revision;
  saved = snapshot;
  baselineMedia = snapshotMedia;
  savedMedia = hasParts(result) ? snapshotMedia : undefined;
  status();
}

async function loadPreview() {
  const wasm = await import("./blockloom_web.js");
  const response = await fetch("/blockloom_web.bin");
  if (!response.ok) throw new Error("Player unavailable. Reload and try again.");
  const body = response.body.pipeThrough(new DecompressionStream("gzip"));
  await wasm.default({
    module_or_path: new Response(body, { headers: { "Content-Type": "application/wasm" } }),
  });
  return wasm;
}

const guestKeys = {
  KeyA: "ArrowLeft",
  KeyD: "ArrowRight",
  KeyW: "ArrowUp",
  KeyS: "ArrowDown",
  KeyF: "Space",
};
let testGuest = 2;
function getWasm() {
  modulePromise ??= loadPreview().catch((e) => {
    modulePromise = null;
    throw e;
  });
  return modulePromise;
}
async function startPreview(project, tracing, host) {
  project=await withLegacySkin(project);
  const { Preview, addFile } = await getWasm();
  for (const [id, bytes] of assetFiles(project)) addFile(id, bytes);
  const vm = new Preview(JSON.stringify(separate(project).manifest));
  vm.setTracingAvailable(!!tracing);
  vm.setUiTouch?.(touchScreen());
  const playback = playbackScenes(project);
  const audio = gameAudio(project, host);
  const syncAudio = () => audio.sync(
    vm.audioV2 ? vm.audioV2() : vm.audio?.(), vm.thunderSound?.(), vm.captions?.(), vm.audioRoom?.(),
  );
  const count = playerLimit(project);
  const guestPlayer = Math.min(testGuest, count);
  const simulate = project.multiplayer?.enabled && guestPlayer && active !== "devices";
  return {
    get scene() {
      return playback.scenes[vm.sceneIndex()];
    },
    step(seconds, keys) {
      if (!simulate) {
        const frame = vm.step(seconds, JSON.stringify(keys));
        syncAudio();
        return playback.actors(vm.sceneIndex(), frame, vm.environment?.());
      }
      const guest = keys.map((key) => guestKeys[key]).filter(Boolean);
      const host = keys.filter((key) => !guestKeys[key]);
      const guests = Array.from({ length: count - 1 }, (_, i) => (i + 2 === guestPlayer ? guest : []));
      const frame = vm.stepRoom(seconds, JSON.stringify(host), JSON.stringify(guests));
      syncAudio();
      return playback.actors(vm.sceneIndex(), frame, vm.environment?.());
    },
    // The 2D view the player framed as desktop does, as [x, y, pixels per unit].
    view(width, height) {
      vm.setViewport?.(width, height);
      const view = vm.view2d?.();
      return view ? JSON.parse(view) : null;
    },
    // What the page saw before a step: the game's screens first, as a press
    // they take isn't the world's, then the clicked actor, drags and touches.
    input({ ui, acts = [], clicked, touches, orbit }) {
      const [viewport, pointer] = [ui.viewport(), ui.pointer()];
      const [fingers, wheel, edits] = [ui.fingers(), ui.wheel(), ui.edits()];
      vm.setUiViewport?.(...viewport.slice(0, 3));
      if (typeof viewport[3] === "number") vm.setUiTextScale?.(viewport[3]);
      for (const act of acts.slice(0, 32)) {
        try {
          vm.uiAct?.(act);
        } catch {}
      }
      if (fingers) vm.setFingers?.(fingers);
      vm.uiPointer?.(...pointer);
      if (wheel) vm.uiWheel?.(pointer[0], pointer[1], wheel);
      if (typeof edits === "string") {
        try {
          vm.uiEdit?.(edits);
        } catch {}
      }
      if (clicked?.actor) vm.click(clicked.actor, clicked.finger);
      if (orbit) vm.orbit(...orbit);
      if (touches) vm.setTouches(touches);
    },
    interface() {
      return vm.interface?.();
    },
    // Mesh changes the game's plugins made since the last call.
    pluginMeshes() {
      for (const line of JSON.parse(vm.takeLog?.() ?? "[]").slice(0, 32)) console.warn("Game:", line);
      return meshOps(vm.takePluginMeshes?.());
    },
    destroy() {
      audio.destroy();
      vm.free();
    },
  };
}

const main = $("main"),
  devicesPanel = $("#devices");
const tabs = { code: "blocks", game: "gamepad-2", interface: "layout-grid", devices: "smartphone" };
// Match the desktop panel widths. Reserve a usable block canvas and GPU viewport.
const sizes = { actor: 224 };
const prefs = {};
let command,
  devices,
  deviceMount,
  mounting,
  layout,
  fromGame = false,
  playing = false;

function tool(name, glyph, action, parent) {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "tool";
  el.append(icon(glyph));
  el.onclick = async () => {
    if (el.dataset.busy) return;
    el.dataset.busy = "1";
    try {
      await action();
    } catch (error) {
      notice(error.message || String(error));
    } finally {
      delete el.dataset.busy;
    }
  };
  el.title = name;
  el.setAttribute("aria-label", name);
  $(parent).append(el);
  return el;
}
function historyEdit(action) {
  if (playing) game?.stop();
  command?.(action, "");
}
const undo = tool("Undo", "undo-2", () => historyEdit("undo"), "#actions");
const redo = tool("Redo", "redo-2", () => historyEdit("redo"), "#actions");
undo.disabled = redo.disabled = true;
const settings = $("#multiplayer-settings");
const enabled = $("#online-enabled");
const controls = $("#control-player");
const limit = $("#player-limit");
const testSeat = $("#test-guest");
for (let i = 2; i <= maxPlayers; i++) limit.add(new Option(String(i), String(i)));
function explainTest() {
  $("#test-keys").textContent =
    testSeat.value === "0"
      ? "Play alone with the usual controls."
      : "Use arrows and Space for player 1, WASD and F for player " +
        testSeat.value +
        "." +
        (Number(limit.value) > 2 ? " Other guests are connected but idle." : "");
}
function seatOptions(control, guest) {
  controls.replaceChildren(new Option("Keep existing scripts", ""), new Option("Player 1 (host)", "1"));
  testSeat.replaceChildren(new Option("Host only", "0"));
  for (let i = 2; i <= Number(limit.value); i++) {
    controls.add(new Option("Player " + i, String(i)));
    testSeat.add(new Option("Control player " + i + " alongside the host", String(i)));
  }
  controls.value = control <= Number(limit.value) ? String(control) : "";
  testSeat.value = String(Math.min(guest, Number(limit.value)));
  explainTest();
}
limit.onchange = () => seatOptions(controls.value, Number(testSeat.value));
testSeat.onchange = explainTest;
const settingsError = settings.querySelector('[role="alert"]');
const multiplayer = tool(
  "Multiplayer",
  "users",
  () => {
    const { project, selected_actor } = draft();
    $("#control-actor").textContent = project.actors.find((a) => a.id === selected_actor)?.name;
    enabled.checked = !!project.multiplayer?.enabled;
    settings.querySelector("fieldset").disabled = !enabled.checked;
    limit.value = String(playerLimit(project));
    seatOptions("", testGuest);
    settingsError.textContent = "";
    settings.showModal();
  },
  "#actions",
);
multiplayer.id = "multiplayer";
multiplayer.append("Multiplayer");
multiplayer.disabled = true;
enabled.onchange = () => (settings.querySelector("fieldset").disabled = !enabled.checked);
$("#cancel-multiplayer").onclick = () => settings.close();
settings.querySelector("form").onsubmit = (event) => {
  event.preventDefault();
  try {
    const player = enabled.checked && controls.value ? Number(controls.value) : null;
    if (playing) game.stop();
    const { project } = draft();
    const players = Number(limit.value);
    if (
      player ||
      enabled.checked !== !!project.multiplayer?.enabled ||
      (enabled.checked && players !== playerLimit(project))
    ) {
      command("multiplayer", JSON.stringify({ enabled: enabled.checked, controls: player, players }));
    }
    testGuest = Number(testSeat.value);
    settings.close();
    if (player && !["split", "code"].includes(active)) switchView("split").catch((e) => notice(e.message));
  } catch (error) {
    settingsError.textContent = error.message || String(error);
  }
};
const split = tool(
  "Split Code and Game",
  "columns-2",
  () => switchView(active === "split" ? "code" : "split"),
  "#pane-tools",
);
function toggle(name, glyph, key, parent = "#panel-tools") {
  return tool(
    name,
    glyph,
    () => {
      prefs[key] = !layout[key];
      if (key === "actors" && prefs.actors && !layout.actors) prefs.inspector = false;
      resize();
    },
    parent,
  );
}
split.append("Split");
const blocks = toggle("Blocks", "panels-top-left", "palette", "#pane-tools");
const actors = toggle("Actors", "panel-left", "actors");
const inspector = toggle("Inspector", "sliders-horizontal", "inspector");
const appearance = tool(
  "Appearance",
  "palette",
  () => {
    prefs.look = !stage.classList.contains("properties");
    prefs.inspector = true;
    resize();
  },
  "#panel-tools",
);
const assets = mountAssets({
  scene: (edit) => command("manage_scene", JSON.stringify(edit)),
  getDraft: draft,
  save: editScene,
  getWasm,
  game: () => game,
  playing: () => playing,
  async showGame(properties) {
    if (properties) {
      prefs.inspector = true;
      prefs.look = true;
    }
    if (active !== "split" && active !== "game") await switchView("split");
    if (properties && !stage.classList.contains("properties") && main.clientWidth < 860)
      await switchView("game");
    if (showingGame()) await ensureGame();
    resize();
  },
});
function setRun(on) {
  if (playing !== on) document.querySelector(".asset-tray").inert = on;
  playing = on;
  $("#run").dataset.running = String(on);
  $("#run").replaceChildren(icon(on ? "square" : "play"), on ? "Stop" : "Play");
}
window.loomWorkspace = {
  read: () => (media.size ? JSON.stringify(draft()) : raw),
  readEditor: () => raw,
  download: () => exportFile(draft().project),
  fail(message) {
    $("#loading").textContent = message;
    $("#loading").hidden = false;
  },
  write(next) {
    const doc = JSON.parse(next);
    return this.writeEditor(doc.project?.plugin_resources ? encode(doc) : next);
  },
  writeEditor(next, action, limit) {
    const project = write(next, action, limit);
    if (game && game.mode !== project.world.mode) {
      game.destroy();
      game = null;
      if (showingGame()) {
        $("#run").disabled = true;
        ensureGame().catch((error) => notice(error.message));
      }
    } else if (!fromGame) game?.refresh();
    if (devices && devices.modeKey !== modeKey(project)) {
      devices.destroy();
      devices = null;
    }
    if (active === "devices") ensureDevices().catch((error) => notice(error.message));
  },
  sendEdits(bytes) {
    sharing?.edits(bytes);
  },
  state(canUndo, canRedo, modal) {
    undo.disabled = !canUndo;
    redo.disabled = !canRedo;
    main.classList.toggle("covered", modal);
  },
  connect(fn) {
    command = fn;
    if (id && account?.user && account.connectedAgents === true) {
      import("./agents.js")
        .then(({ mountAgents }) =>
          mountAgents({
            id,
            csrf: account.csrf,
            candidate: params.get("candidate"),
            getProject: () => JSON.parse(raw).project,
            tool,
            command,
            project: (text) => decoded(text, media).project,
            stop() {
              if (playing) game?.stop();
              devices?.stop();
            },
            snapshot() {
              if (dirty() || pendingMedia || media !== baselineMedia)
                throw Error("Unsaved changes. Save your draft and request a new proposal.");
              if (
                !Number.isSafeInteger(info.revision) ||
                info.revision < 0 ||
                main.classList.contains("covered")
              )
                throw Error("Editor unavailable. Finish editing and reopen this proposal.");
              return { raw, media, revision: info.revision };
            },
          }),
        )
        .catch(() => {
          if (params.has("candidate")) notice("Proposal unavailable. Check access and reopen the link.");
        });
    } else if (!id) {
      import("./studio-chat.js").then(({mountChat}) => mountChat({
        tool, getProject: () => JSON.parse(raw).project,
        stop() { if (playing) game?.stop(); devices?.stop(); },
      })).catch(() => notice("Chat unavailable. Reload Studio to retry."));
    }
    mountShare();
    $("#scene").disabled = false;
    multiplayer.disabled = false;
    resize();
  },
};

function mountShare() {
  if (!account?.user) {
    if (edit) notice("Sign in to your Blockworked account to edit this shared project.");
    return;
  }
  import("./sharing.js")
    .then(({ mountSharing }) => {
      sharing = mountSharing({
        tool,
        csrf: account.csrf,
        room: edit,
        editor: () => code.contentWindow.sharing,
        hasMedia: () => media.size > 0 || !mediaFields(draft().project).next().done,
        status: (text) => ($("#saved").textContent = text),
      });
    })
    .catch((error) => notice(error.message || "Sharing unavailable. Reload Studio to retry."));
}

const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
function resize() {
  if (!active) return;
  const w = main.clientWidth;
  const both = active === "split",
    showGame = both || active === "game",
    showCode = both || active === "code";
  const editing = showGame || showCode;
  const stacked = both && w < 720;
  const min = both && !stacked ? 620 : 370;
  const right = editing && (prefs.inspector ?? w >= (both ? 1220 : 920)) && w >= min + 240;
  const compactGame = active === "game" && w < 610;
  const look = (compactGame && prefs.look) || (right && showGame && (prefs.look ?? active === "game"));
  const room = w - (right ? 240 : 0);
  const left =
    editing && (prefs.actors ?? true) && room >= min + 208
      ? clamp(sizes.actor, 208, Math.min(480, room - min))
      : 0;
  const center = room - left;
  const cw = showCode
    ? both && !stacked
      ? clamp(Math.round(center * (sizes.split ?? 0.56)), 370, center - 256)
      : center
    : 0;
  const palette =
    cw >= 370 && (prefs.palette ?? true)
      ? clamp(sizes.palette ?? Math.round(Math.min(304, cw * 0.42)), 190, Math.min(600, cw - 180))
      : 0;
  const top = stacked ? Math.round(main.clientHeight * (sizes.vertical ?? 0.55)) : 0;
  layout = {
    actors: left,
    inspector: right,
    code: cw,
    palette,
    interface: active === "interface",
    center,
    stacked,
  };
  stage.classList.toggle("properties", look);
  stage.hidden = !showGame;
  stage.style.left = left + (both && !stacked ? cw + 6 : 0) + "px";
  stage.style.right = (right && !look ? 240 : 0) + "px";
  stage.style.top = (stacked ? top + 6 : 0) + "px";
  code.style.height = stacked ? top + "px" : "100%";
  const divider = (name, x, visible) => {
    const handle = $("#" + name + "-divider");
    handle.hidden = !visible;
    handle.style.left = x + "px";
    handle.style.height = stacked ? top + "px" : "100%";
  };
  divider("actor", left - 3, !!left);
  divider("palette", left + palette - 3, !!palette);
  divider("split", stacked ? 0 : left + cw, both);
  const handle = $("#split-divider");
  handle.style.top = stacked ? top + "px" : "0";
  handle.style.width = stacked ? "100%" : "6px";
  handle.style.height = stacked ? "6px" : "100%";
  handle.style.cursor = stacked ? "row-resize" : "col-resize";
  handle.setAttribute("aria-orientation", stacked ? "horizontal" : "vertical");
  for (const [control, show, on] of [
    [split, editing, both],
    [blocks, cw >= 370, !!palette],
    [actors, editing && w >= min + 208, !!left],
    [inspector, editing && w >= min + 240, right],
    [appearance, compactGame || (showGame && w >= min + 240), look],
  ]) {
    control.hidden = !show;
    control.setAttribute("aria-pressed", String(on));
  }
  assets.update(!!command, editing);
  $("#pane-tools").hidden = !editing;
  $("#run").hidden = active === "devices" || active === "interface";
  $("#run").disabled = !command || (showGame && !game);
  $("#loading").hidden = !!command || active === "devices";
  command?.("layout", JSON.stringify({ ...layout, inspector: right && !look }));
}
for (const name of ["actor", "palette", "split"]) {
  const handle = $("#" + name + "-divider");
  handle.setAttribute("role", "separator");
  handle.setAttribute("aria-label", name === "split" ? "Resize Code and Game" : "Resize " + name + " panel");
  handle.tabIndex = 0;
  let last;
  function adjust(delta) {
    if (name === "split") {
      if (layout.stacked)
        sizes.vertical = clamp((sizes.vertical ?? 0.55) + delta / main.clientHeight, 0.25, 0.75);
      else sizes.split = clamp((layout.code + delta) / layout.center, 0.15, 0.85);
    } else sizes[name] = (name === "actor" ? layout.actors : layout.palette) + delta;
    resize();
  }
  handle.onpointerdown = (e) => {
    last = e;
    handle.setPointerCapture(e.pointerId);
    handle.classList.add("dragging");
  };
  handle.onpointermove = (e) => {
    if (!handle.hasPointerCapture(e.pointerId)) return;
    adjust(name === "split" && layout.stacked ? e.clientY - last.clientY : e.clientX - last.clientX);
    last = e;
  };
  handle.onlostpointercapture = () => handle.classList.remove("dragging");
  handle.ondblclick = () => {
    delete sizes[name];
    if (name === "actor") sizes.actor = 224;
    if (name === "split") delete sizes.vertical;
    resize();
  };
  handle.onkeydown = (e) => {
    if (e.key.startsWith("Arrow")) {
      e.preventDefault();
      adjust(["ArrowUp", "ArrowLeft"].includes(e.key) ? -16 : 16);
    }
  };
}
new ResizeObserver(resize).observe(main);

async function switchView(view) {
  if (view === active) return;
  if (active === "devices") devices?.stop();
  if (view !== "split" && view !== "game") game?.stop();
  active = view;
  params.set("view", view);
  history.replaceState(null, "", "?" + params);
  for (const name in tabs)
    $("#" + name + "-tab").setAttribute(
      "aria-pressed",
      String(view === name || (view === "split" && ["code", "game"].includes(name))),
    );
  devicesPanel.hidden = view !== "devices";
  code.hidden = view === "devices";
  if (view !== "devices" && !code.hasAttribute("src")) code.src = "/code";
  resize();
  if (view === "devices") await ensureDevices();
  if (showingGame()) await ensureGame();
}
const showingGame = () => active === "game" || active === "split";
const modeKey = (project) => [...new Set(project.scenes.map((scene) => scene.world.mode))].sort().join("/");

async function ensureDevices() {
  if (devices) return devices.refresh();
  if (deviceMount) return deviceMount;
  deviceMount = (async () => {
    while (active === "devices") {
      const mounted = await mountDevices(devicesPanel, { getDraft: draft, startPreview });
      if (mounted.modeKey === modeKey(draft().project)) {
        devices = mounted;
        return devices.refresh();
      }
      mounted.destroy();
    }
  })();
  try {
    await deviceMount;
  } finally {
    deviceMount = null;
  }
}

// Dimension changes replace the Game canvas and inspector, leaving the GPUI
// code frame and its history intact. Only one renderer initializes at a time.
async function ensureGame() {
  if (game) return;
  if (mounting) return mounting;
  mounting = (async () => {
    while (!game && showingGame()) {
      game = await mountGame(stage, {
        getDraft: draft,
        getWasm,
        startPreview,
        onPlay: setRun,
        historyEdit,
        commit(next) {
          if (!command) throw new Error("Editor is opening. Try again in a moment.");
          fromGame = true;
          try {
            editScene(next);
          } finally {
            fromGame = false;
          }
        },
      });
    }
  })();
  try {
    await mounting;
  } finally {
    mounting = null;
    resize();
  }
}
async function open() {
  if (id && !/^[a-f0-9-]{36}$/.test(id)) throw new Error("Invalid project link. Return to My projects.");
  try {
    account = await api("session");
  } catch (err) {
    if (id) throw err;
  }
  if (id) {
    info = await api("projects/" + id);
    raw = encode({ project: info.project, selected_actor: info.project.actors[0].id });
    media = pendingMedia;
    pendingMedia = undefined;
    delete info.project;
    if (hasParts(info)) savedMedia = media;
    $("#back").href = "/?tab=mine";
  } else {
    const entry = example && (await api("examples?id=" + encodeURIComponent(example)))[0];
    if (example && !entry) throw new Error("Starter project unavailable.");
    guest = await openDraft(key, (message) => {
      if (message) notice(message);
      if (guest) $("#saved").textContent = guest.status;
    });
    raw = guest.raw;
    delete guest.raw;
    if (guest.media) {
      media = guest.media;
      delete guest.media;
    } else if (raw) {
      raw = encode(JSON.parse(raw));
      media = pendingMedia;
      pendingMedia = undefined;
    }
    if (!raw) {
      let project;
      if (!account && !example && ["127.0.0.1", "localhost"].includes(location.hostname)) {
        modulePromise ??= loadPreview();
        project = JSON.parse((await modulePromise).browser_starter(threeD));
      } else project = await api(example ? "examples/" + example : threeD ? "starter?mode=3d" : "starter");
      write(encode({ project, selected_actor: project.actors[0].id }));
    }
    info = {
      title: draft().project.name,
      kind: entry?.kind || "game",
      description: entry?.description || "",
    };
  }
  saved = raw;
  baselineMedia = media;
  multiplayer.hidden = info.kind !== "game";
  document.title = info.title + " - Blockloom";
  $("#title").textContent = info.title;
  $("#back").append(icon("folder-open"));
  if (!account) $("#back").href = "/code";
  $("#scene").onclick = () => {
    if (playing) game.stop();
    if (active === "devices") devices?.stop();
    openScenes(
      () => draft().project,
      (edit) => command("manage_scene", JSON.stringify(edit)),
    );
  };
  if (account?.user) tool(id ? "Save" : "Save to account", "save", save, "#actions");
  tool("Download", "download", () => exportFile(draft().project), "#actions");
  status();
  setRun(false);
  for (const [name, glyph] of Object.entries(tabs)) {
    const tab = $("#" + name + "-tab");
    tab.prepend(icon(glyph));
    tab.onclick = () => switchView(name).catch((e) => notice(e.message || String(e)));
  }
  $("#run").onclick = async () => {
    try {
      if (active === "code") await switchView("split");
      game?.play();
    } catch (e) {
      notice(e.message || String(e));
    }
  };
  const play = example && params.get("play") === "1";
  params.delete("play");
  const view = params.get("view");
  await switchView(Object.hasOwn(tabs, view) ? view : "split");
  if (play && active === "game") game?.play();
}
window.addEventListener("pageshow", (e) => {
  if (id && e.persisted) location.reload();
});
open().catch((error) => {
  $("#loading").textContent = error.message || String(error);
  $("#loading").hidden = false;
  $("#title").textContent = "Blockloom";
});
