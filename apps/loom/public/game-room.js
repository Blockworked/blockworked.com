import { usesTracing } from "./requirements.js";
import { playHostedRoom } from "./hosted-room.js";
import {
  mapFrame,
  readMapFrame,
  cameraViews,
  validTransformTail,
  validEnvironmentRow,
  applyDirector,
} from "./scene-frame.js";
import { icon } from "./icons.js";
import { withLegacySkin } from "./playback.js";
import { playShared, playerView } from "./player.js";
import { addFullscreen, button, element as el, enterFullscreen, notice, touchFirst } from "./ui.js";

const controls = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space"];
const component = (actor, type) => actor.components.find((part) => part.component === type);
const bounded = (n) => Number.isFinite(n) && Math.abs(n) <= 1e6;
const color = (c) => typeof c === "string" && /^#[\da-f]{6}$/i.test(c);

// Relay only the fields changed by the preview, in published actor order.
function snapshot(actor, threeD, source) {
  const { position, rotation, scale, stretch = [1, 1, 1] } = component(actor, "Place").placement;
  const values = [...position, rotation[2], scale, stretch[0], stretch[1]];
  const look = component(actor, "Look").visual;
  const tint = look.shape === "Model" ? look.tint : look.color;
  const camera = component(actor, "Camera")?.camera;
  const light = component(actor, "Light")?.light;
  const material = component(actor, "Material")?.material;
  const say = actor.say
    .slice(0, 80)
    .toWellFormed()
    .replace(/[\u0000-\u001f]/g, " ");
  const pack = (n) => (bounded(n) ? Math.round(n * 1000) / 1000 : Math.sign(n || 0) * 1e6);
  const samples = (pose) =>
    pose.map(([name, time, weight]) => [
      component(source, "Animation").animation.clips.findIndex((c) => (c.rig_animation || c.name) === name),
      pack(time),
      pack(weight),
    ]);
  return [
    ...values.map(pack),
    component(actor, "Render")?.visible !== false,
    color(tint) ? tint : "#000000",
    JSON.stringify(say).length > 120 ? say.slice(0, 40).toWellFormed() : say,
    ...(!threeD && actor.rigPose
      ? [actor.rigPose.map((part) => part.map(pack))]
      : !threeD && Number.isInteger(actor.sprite)
        ? [actor.sprite, actor.spriteClip ?? 0, ...(actor.spriteFade ?? []).map(pack)]
        : []),
    ...(threeD ? [rotation[0], rotation[1], stretch[2]].map(pack) : []),
    ...(threeD && (camera || light || material)
      ? [
          camera ? cameraViews.indexOf(camera.view) : 0,
          camera?.pitch ?? 0,
          camera?.fov ?? 45,
          light?.intensity ?? 0,
          material?.emissive_energy ?? 0,
        ].map(pack)
      : []),
    ...(threeD && actor.modelPose ? [samples(actor.modelPose)] : []),
    ...(threeD && actor.modelPose && actor.doll?.transforms.length
      ? [[pack(actor.doll.blend), samples(actor.doll.pose), actor.doll.transforms.map((t) => t.map(pack))]]
      : []),
    ...(look.tilemap
      ? [
          pack(actor.tileTime ?? 0),
          mapFrame(look.tilemap.tiles, component(source, "Look").visual.tilemap.tiles),
        ]
      : []),
  ];
}

// Rooms send one row per published actor. Clones stay on the host, and a
// deleted actor is sent hidden at its starting place.
function roomActor(frame, source) {
  const live = frame.find((actor) => actor.id === source.id);
  if (live) return live;
  const hidden = structuredClone(source);
  hidden.say = "";
  hidden.components = hidden.components.filter((c) => c.component !== "Render");
  hidden.components.push({ component: "Render", visible: false });
  return hidden;
}

// A remote host can animate the published actors, never replace a component or run a script.
function applyFrame(actors, rows, threeD, source) {
  if (!Array.isArray(rows) || rows.length !== actors.length) return false;
  for (let [i, row] of rows.entries()) {
    if (!Array.isArray(row) || !validTransformTail(row, threeD) || !row.slice(0, 7).every(bounded))
      return false;
    const [x, y, z, angle, scale, sx, sy, visible, tint, say] = row;
    if (typeof visible !== "boolean" || !color(tint) || typeof say !== "string" || say.length > 80)
      return false;
    const actor = actors[i];
    const place = component(actor, "Place").placement;
    place.position = [x, y, z];
    place.rotation[2] = angle;
    if (threeD) place.rotation = [row[10], row[11], angle];
    place.scale = scale;
    place.stretch = [sx, sy, threeD ? row[12] : 1];
    const look = component(actor, "Look").visual;
    delete actor.doll;
    if (threeD && [15, 20].includes(row.length) && Array.isArray(row.at(-1))) {
      const spec = component(source[i], "Animation")?.animation;
      if (look.shape !== "Model" || !spec?.ragdoll) return false;
      const [blend, samples, transforms] = row.at(-1);
      const pose = [];
      for (const [index, time, weight] of samples) {
        const clip = spec.clips[index];
        if (!clip || time > clip.seconds + 0.001) return false;
        pose.push([clip.rig_animation || clip.name, time, weight]);
      }
      actor.doll = { blend, pose, transforms };
      row = row.slice(0, -1);
    }
    const modelPose = threeD && Array.isArray(row.at(-1));
    if (modelPose && look.shape !== "Model") return false;
    if (look.shape === "Model") {
      if (typeof row.at(-1) === "string") return false;
      look.tint = tint;
      actor.modelPose = [];
      if (modelPose) {
        const spec = component(source[i], "Animation")?.animation;
        if (!spec) return false;
        for (const [index, time, weight] of row.at(-1)) {
          const clip = spec.clips[index];
          if (!clip || time > clip.seconds + 0.001) return false;
          actor.modelPose.push([clip.rig_animation || clip.name, time, weight]);
        }
      }
    } else if (look.shape === "Image") {
      if (typeof row[11] === "string") return false;
      if (Array.isArray(row[10])) {
        if (!component(actor, "Animation")?.animation.rig) return false;
        actor.rigPose = row[10];
      } else actor.sprite = row[10] ?? 0;
      actor.spriteClip = row[11] ?? 0;
      actor.spriteFade = row.length === 15 ? row.slice(12) : undefined;
    } else if (look.tilemap) {
      if (threeD ? ![15, 20].includes(row.length) : row.length !== 12) return false;
      const base = component(source[i], "Look").visual.tilemap;
      const cells = readMapFrame(row.at(-1), base);
      if (!cells) return false;
      look.tilemap.tiles = cells;
      actor.tileTime = row.at(-2);
    } else look.color = tint;
    if (row.length === (look.tilemap ? 20 : modelPose ? 19 : 18)) {
      const camera = component(actor, "Camera")?.camera;
      if (camera) Object.assign(camera, { view: cameraViews[row[13]], pitch: row[14], fov: row[15] });
      const light = component(actor, "Light")?.light;
      if (light) light.intensity = row[16];
      const material = component(actor, "Material")?.material;
      if (material) material.emissive_energy = row[17];
    }
    const render = component(actor, "Render");
    if (render) render.visible = visible;
    else if (!visible) actor.components.push({ component: "Render", layer: 0, visible });
    actor.say = say;
  }
  return true;
}

function gamepad(pad, scene, signal, send) {
  const held = new Map();
  const buttons = new Map();
  const options = { signal };
  let lastSent = -Infinity,
    timer;
  let current = [];
  function transmit() {
    clearTimeout(timer);
    send({ type: "input", keys: current });
    lastSent = performance.now();
    if (current.length) timer = setTimeout(transmit, 250);
  }
  function update() {
    current = [...new Set(Array.from(held.values(), (press) => press.key))];
    for (const [key, node] of buttons) node.setAttribute("aria-pressed", current.includes(key));
    if (!send) return;
    // Coalesce changes to stay under the room's input rate limit.
    clearTimeout(timer);
    const delay = lastSent + 50 - performance.now();
    if (delay > 0) timer = setTimeout(transmit, delay);
    else transmit();
  }
  function down(id, key) {
    clearTimeout(held.get(id)?.timer);
    held.set(id, { key, at: performance.now() });
    update();
  }
  function up(id) {
    const press = held.get(id);
    if (!press) return;
    // A tap can begin and end between two samples.
    const release = () => {
      held.delete(id);
      update();
    };
    const delay = press.at + (send ? 55 : 20) - performance.now();
    if (delay > 0) press.timer = setTimeout(release, delay);
    else release();
  }
  function reset() {
    for (const press of held.values()) clearTimeout(press.timer);
    held.clear();
  }
  function clear() {
    if (!held.size) return;
    reset();
    update();
  }
  for (const key of controls) {
    const direction = key.slice(5).toLowerCase();
    const node = el("button");
    node.type = "button";
    if (key === "Space") node.textContent = key;
    else {
      const glyph = icon(direction === "up" ? "chevron-down" : "chevron-" + direction);
      if (direction === "up") glyph.style.transform = "rotate(180deg)";
      node.setAttribute("aria-label", "Move " + direction);
      node.append(glyph);
    }
    node.addEventListener(
      "pointerdown",
      (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        node.setPointerCapture(event.pointerId);
        scene.querySelector("canvas")?.focus({ preventScroll: true });
        down(event.pointerId, key);
      },
      options,
    );
    node.addEventListener("lostpointercapture", (event) => up(event.pointerId), options);
    node.addEventListener(
      "click",
      (event) => {
        if (event.detail !== 0) return;
        scene.querySelector("canvas")?.focus({ preventScroll: true });
        down(node, key);
        up(node);
      },
      options,
    );
    buttons.set(key, node);
  }
  pad.replaceChildren(...buttons.values());
  // Scene changes can replace the canvas. Keep the controls on its stable parent.
  scene.addEventListener(
    "keydown",
    (event) => {
      if (!event.target.matches("canvas")) return;
      if (event.ctrlKey || event.metaKey || event.altKey || !buttons.has(event.code)) return;
      event.preventDefault();
      if (!event.repeat) down(event.code, event.code);
    },
    options,
  );
  scene.addEventListener("keyup", (event) => up(event.code), options);
  scene.addEventListener(
    "focusout",
    () => {
      queueMicrotask(() => {
        if (!signal.aborted && document.activeElement !== scene.querySelector("canvas")) clear();
      });
    },
    options,
  );
  window.addEventListener("blur", clear, options);
  document.addEventListener("visibilitychange", clear, options);
  signal.addEventListener("abort", () => {
    reset();
    clearTimeout(timer);
    pad.replaceChildren();
  });
  return () => current;
}

export function openGameRoom({ main, item, room, csrf, query, tracing, profile, invited }) {
  // A playable build runs whole in every seat. An editable project runs on the host.
  const hosted = !!item.build?.online;
  const game = "/" + query;
  const inviteUrl = location.origin + game + "#room=" + room;
  const url = new URL("/api/rooms/" + room + "/socket" + query, location.origin);
  url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const status = el("strong", "online-status");
  status.role = "status";
  const scene = el("div", "player");
  const pad = el("div", "online-pad");
  const retry = button("Reconnect", "refresh-cw", connect);
  const toolbar = el("div", "tools", pad, retry);
  const stage = el("div", "play-stage", el("div", "online-bar", status), scene, toolbar);
  if (tracing) stage.dataset.tracing = tracing;
  addFullscreen(stage, toolbar, hosted);
  const roster = el("dl", "online-seats");
  const hint = el("p");
  const manual = Object.assign(el("input"), { readOnly: true, value: inviteUrl, hidden: true });
  manual.setAttribute("aria-label", "Invite link");
  const invite = button("Copy invite link", "link", async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      notice("Invite link copied.");
      scene.querySelector("canvas")?.focus({ preventScroll: true });
    } catch {
      manual.hidden = false;
      manual.select();
    }
  });
  let flush;
  const leave = button("Leave room", "log-out", async () => {
    if (flush) {
      leave.disabled = true;
      const saved = await flush();
      leave.disabled = false;
      if (!saved && !confirm("The latest changes could not be saved. Leave anyway?")) return;
    }
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "leave" }));
    stop();
    location.replace(game);
  });
  const info = el(
    "section",
    "",
    el("h1", "", item.title),
    roster,
    hint,
    el("div", "tools", invite, leave),
    manual,
  );
  main.setAttribute("aria-live", "off");
  main.replaceChildren(el("div", "details online", stage, info));
  document.title = item.title + " online - Blockloom";
  // A host still has an invite to send, so only guests go straight in.
  if (hosted && invited && touchFirst()) enterFullscreen(stage, true).catch(() => {});
  let socket, stop;
  window.addEventListener("pagehide", () => stop(), { once: true });

  function showSeats(seats, player) {
    roster.replaceChildren();
    for (const [index, { name, reserved }] of seats.entries()) {
      const number = index + 1;
      const display = name
        ? name + (number === player ? " (you)" : "")
        : reserved
          ? "Disconnected"
          : "Waiting…";
      roster.append(el("dt", "", "Player " + number), el("dd", "online-person", display));
    }
  }

  function connect() {
    const lifecycle = new AbortController();
    const { signal } = lifecycle;
    status.textContent = "Connecting…";
    retry.hidden = invite.hidden = manual.hidden = true;
    roster.replaceChildren();
    hint.textContent = "";
    socket = new WebSocket(url, ["loom.v1", "csrf." + csrf]);
    stop = () => {
      lifecycle.abort();
      socket.close();
    };
    function disconnect(reason, reconnect = false) {
      if (signal.aborted) return;
      stop();
      status.textContent = reason;
      retry.hidden = !reconnect;
      invite.hidden = manual.hidden = true;
      hint.textContent = reconnect ? "Check your connection and try again." : "";
    }
    if (hosted) {
      socket.onclose = ended;
      pad.hidden = true;
      flush = playHostedRoom({
        item,
        profile,
        scene,
        signal,
        socket,
        status,
        invite,
        manual,
        hint,
        leave,
        showSeats,
        disconnect,
        ended,
      });
      return;
    }
    let role,
      player,
      seats,
      active,
      ready = false;
    const inputs = new Map();
    let nextFrame = 0,
      lastFrame;
    let keys, drawGuest, pending;
    const sources = item.project.scenes;
    const sendsTracing = usesTracing(item.project);
    let sceneIndex = sources.findIndex((s) => s.id === item.project.default_scene);
    const copy = (index) =>
      sources[index].actors.map(({ id, components }) => ({ id, components: structuredClone(components) }));
    let actors = copy(sceneIndex);
    let world = structuredClone(sources[sceneIndex].world);
    function receive(message) {
      const index = message.scene ?? 0;
      if (!Number.isInteger(index) || !sources[index]) return false;
      const source = sources[index];
      const threeD = source.world.mode === "ThreeD";
      const nextActors = index === sceneIndex ? actors : copy(index);
      const nextWorld = index === sceneIndex ? world : structuredClone(source.world);
      if (message.environment !== undefined) {
        if (
          !threeD ||
          !validEnvironmentRow(message.environment) ||
          (!sendsTracing && message.environment.length >= 6)
        )
          return false;
        if (message.environment.length % 3 === 1 && !applyDirector(nextWorld, ...message.environment.at(-1)))
          return false;
        const rt = nextWorld.lighting.ray_tracing;
        if (message.environment.length >= 6)
          [rt.enabled, rt.bounces, rt.samples] = message.environment.slice(3);
        [nextWorld.post.exposure_ev, nextWorld.fog.height.enabled, nextWorld.fog.height.distance] =
          message.environment;
      }
      if (!applyFrame(nextActors, message.actors, threeD, source.actors)) return false;
      sceneIndex = index;
      actors = nextActors;
      world = nextWorld;
      return true;
    }
    function update() {
      if (!ready) return;
      const hosting = role === "host";
      const full = seats.every((seat) => seat.name);
      status.textContent = active
        ? "You’re player " + player
        : hosting
          ? seats.length === 2
            ? "Waiting for the other player"
            : "Waiting for players"
          : "Waiting for the host";
      invite.hidden = full || !hosting;
      if (invite.hidden) manual.hidden = true;
      hint.textContent = active
        ? "Use the arrow keys and Space, or the controls below the game."
        : hosting
          ? "Send the private invite link to friends. The room closes after three minutes of inactivity."
          : "Player 1 runs the game. It will restart when they reconnect.";
      if (hosting && seats.some((seat) => seat.reserved && !seat.name))
        hint.textContent = "Disconnected players can return with the same link. Their seats are reserved.";
      if (hosting && seats.length > 2) leave.replaceChildren(icon("log-out"), "End room");
    }
    function guestKeys() {
      const now = performance.now();
      return seats.slice(1).map(({ name }, index) => {
        if (!name) return null;
        const input = inputs.get(index + 2);
        return input && now - input.time < 1000 ? input.keys : [];
      });
    }
    async function start() {
      status.textContent = "Loading game…";
      if (role === "host") {
        await playShared(scene, item.project, signal, {
          keys: () => keys?.() ?? [],
          guestKeys,
          frame(frame, index, world) {
            const now = performance.now();
            if (
              !active ||
              now < nextFrame ||
              socket.readyState !== WebSocket.OPEN ||
              socket.bufferedAmount > 65536
            )
              return;
            nextFrame = now + 1000 / 15;
            const threeD = sources[index].world.mode === "ThreeD";
            const message = {
              type: "frame",
              ...(sources.length > 1 ? { scene: index } : {}),
              ...(threeD
                ? {
                    environment: [
                      world.post.exposure_ev,
                      world.fog.height.enabled,
                      world.fog.height.distance,
                      ...(sendsTracing
                        ? [
                            world.lighting.ray_tracing.enabled,
                            world.lighting.ray_tracing.bounces,
                            world.lighting.ray_tracing.samples,
                          ]
                        : []),
                      ...(world.directorFrame ? [world.directorFrame] : []),
                    ],
                  }
                : {}),
              actors: sources[index].actors.map((source) => snapshot(roomActor(frame, source), threeD, source)),
            };
            let data = JSON.stringify(message);
            // Preserve the existing room budget even if many characters fall together.
            if (data.length > 32768 && threeD) {
              for (const row of message.actors) {
                if ([15, 20].includes(row.length) && Array.isArray(row.at(-1))) row.pop();
              }
              data = JSON.stringify(message);
            }
            if (data === lastFrame || data.length > 32768) return;
            socket.send(data);
            lastFrame = data;
          },
          fail: (message) => disconnect(message),
        });
        if (signal.aborted) return;
        keys = gamepad(pad, scene, signal);
      } else {
        const view = playerView(scene, await withLegacySkin(item.project), signal, () =>
          disconnect("Graphics device lost. Reload to reconnect."),
        );
        await view.init();
        if (signal.aborted) return;
        drawGuest = () => view.draw(actors, sceneIndex, world);
        if (pending) receive(pending);
        pending = null;
        drawGuest();
        const resize = new ResizeObserver(drawGuest);
        resize.observe(view.root);
        signal.addEventListener("abort", () => resize.disconnect());
        gamepad(pad, scene, signal, (message) => {
          if (active && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
        });
        view.canvas.focus({ preventScroll: true });
      }
      ready = true;
      update();
    }
    socket.onmessage = ({ data }) => {
      if (signal.aborted) return;
      const message = JSON.parse(data);
      if (message.type === "closed") return ended(message);
      if (message.type === "state") {
        const first = !role;
        role = message.role;
        // Rooms opened before group play used the two named seats.
        player = message.player ?? (role === "host" ? 1 : 2);
        seats = message.seats ?? [{ name: message.players.host }, { name: message.players.guest }];
        active = !!seats[0].name && seats.slice(1).some((seat) => seat.name);
        showSeats(seats, player);
        for (const [index, { name }] of seats.entries()) if (!name) inputs.delete(index + 1);
        lastFrame = null;
        if (first) start().catch(() => disconnect("Game unavailable. Reload to try again."));
        else update();
      } else if (message.type === "input" && role === "host" && active) {
        const number = message.player ?? 2;
        if (seats[number - 1]?.name)
          inputs.set(number, {
            keys: message.keys.filter((key) => controls.includes(key)),
            time: performance.now(),
          });
      } else if (message.type === "frame" && role === "guest" && active) {
        if (!drawGuest) pending = message;
        else if (receive(message)) drawGuest();
      }
    };
    socket.onclose = ended;
    function ended({ code }) {
      const reason = {
        4000: "This room has ended.",
        4001: "You opened this room in another tab.",
        4002: "Input rejected. Reconnect to resume.",
        4003: "This room is full.",
        4004: "This room has expired.",
      }[code];
      disconnect(reason ?? "Connection lost.", !reason || code === 4002);
    }
  }
  connect();
}
