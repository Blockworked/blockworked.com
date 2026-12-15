import { icon } from "./icons.js";
import { playShared, playerView } from "./player.js";
import { addFullscreen, button, element as el, notice } from "./ui.js";

const controls = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space"];
const component = (actor, type) => actor.components.find((part) => part.component === type);
const bounded = (n) => Number.isFinite(n) && Math.abs(n) <= 1e6;
const color = (c) => typeof c === "string" && /^#[\da-f]{6}$/i.test(c);

// Relay only the fields changed by the 2D preview, in published actor order.
function snapshot(actor) {
  const { position, rotation, scale, stretch = [1, 1] } = component(actor, "Place").placement;
  const values = [...position, rotation[2], scale, stretch[0], stretch[1]];
  const tint = component(actor, "Look").visual.color;
  const say = actor.say
    .slice(0, 80)
    .toWellFormed()
    .replace(/[\u0000-\u001f]/g, " ");
  return [
    ...values.map((n) => (bounded(n) ? Math.round(n * 1000) / 1000 : Math.sign(n || 0) * 1e6)),
    component(actor, "Render")?.visible !== false,
    color(tint) ? tint : "#000000",
    JSON.stringify(say).length > 120 ? say.slice(0, 40).toWellFormed() : say,
  ];
}

// A remote host can animate the published actors, never replace a component or run a script.
function applyFrame(actors, rows) {
  if (!Array.isArray(rows) || rows.length !== actors.length) return false;
  for (const [i, row] of rows.entries()) {
    if (!Array.isArray(row) || row.length !== 10 || !row.slice(0, 7).every(bounded)) return false;
    const [x, y, z, angle, scale, sx, sy, visible, tint, say] = row;
    if (typeof visible !== "boolean" || !color(tint) || typeof say !== "string" || say.length > 80)
      return false;
    const actor = actors[i];
    const place = component(actor, "Place").placement;
    place.position = [x, y, z];
    place.rotation[2] = angle;
    place.scale = scale;
    place.stretch = [sx, sy, 1];
    component(actor, "Look").visual.color = tint;
    const render = component(actor, "Render");
    if (render) render.visible = visible;
    else if (!visible) actor.components.push({ component: "Render", layer: 0, visible });
    actor.say = say;
  }
  return true;
}

function gamepad(pad, canvas, signal, send) {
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
        canvas.focus({ preventScroll: true });
        down(event.pointerId, key);
      },
      options,
    );
    node.addEventListener("lostpointercapture", (event) => up(event.pointerId), options);
    node.addEventListener(
      "click",
      (event) => {
        if (event.detail !== 0) return;
        canvas.focus({ preventScroll: true });
        down(node, key);
        up(node);
      },
      options,
    );
    buttons.set(key, node);
  }
  pad.replaceChildren(...buttons.values());
  canvas.addEventListener(
    "keydown",
    (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey || !buttons.has(event.code)) return;
      event.preventDefault();
      if (!event.repeat) down(event.code, event.code);
    },
    options,
  );
  canvas.addEventListener("keyup", (event) => up(event.code), options);
  canvas.addEventListener("blur", clear, options);
  window.addEventListener("blur", clear, options);
  document.addEventListener("visibilitychange", clear, options);
  signal.addEventListener("abort", () => {
    reset();
    clearTimeout(timer);
    pad.replaceChildren();
  });
  return () => current;
}

export function openGameRoom({ main, item, room, csrf, share }) {
  const game = "/?share=" + encodeURIComponent(share);
  const inviteUrl = location.origin + game + "#room=" + room;
  const url = new URL("/api/rooms/" + room + "/socket", location.origin);
  url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("share", share);
  const status = el("strong", "online-status");
  status.role = "status";
  const scene = el("div", "player");
  const pad = el("div", "online-pad");
  const retry = button("Reconnect", "refresh-cw", connect);
  const toolbar = el("div", "tools", pad, retry);
  const stage = el("div", "play-stage", el("div", "online-bar", status), scene, toolbar);
  addFullscreen(stage, toolbar);
  const host = el("dd", "online-person");
  const guest = el("dd", "online-person");
  let hadGuest = false;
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
  const leave = button("Leave room", "log-out", () => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "leave" }));
    stop();
    location.replace(game);
  });
  const info = el(
    "section",
    "",
    el("h1", "", item.title),
    el("dl", "online-seats", el("dt", "", "Player 1"), host, el("dt", "", "Player 2"), guest),
    hint,
    el("div", "tools", invite, leave),
    manual,
  );
  main.setAttribute("aria-live", "off");
  main.replaceChildren(el("div", "details online", stage, info));
  document.title = item.title + " online · Blockloom";
  let socket, stop;
  window.addEventListener("pagehide", () => stop(), { once: true });

  function connect() {
    const lifecycle = new AbortController();
    const { signal } = lifecycle;
    status.textContent = "Connecting…";
    retry.hidden = invite.hidden = manual.hidden = true;
    host.textContent = guest.textContent = "Waiting…";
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
    let role,
      both,
      ready = false;
    let guestKeys = [],
      lastInput = 0,
      nextFrame = 0,
      lastFrame;
    let keys, drawGuest, pending;
    const actors = item.project.actors.map(({ id, components }) => ({
      id,
      components: structuredClone(components),
    }));
    function update() {
      if (!ready) return;
      const hosting = role === "host";
      status.textContent = both
        ? hosting
          ? "You’re player 1"
          : "You’re player 2"
        : "Waiting for the other player";
      invite.hidden = both || !hosting;
      if (invite.hidden) manual.hidden = true;
      hint.textContent = both
        ? "Use the arrow keys and Space, or the controls below the game."
        : hosting
          ? hadGuest
            ? "Player 2 can return with the same link. The game keeps running on your device."
            : "Send the private invite link to your friend. The room closes after three minutes of inactivity."
          : "Player 1 runs the game. It will restart when they reconnect.";
    }
    async function start() {
      status.textContent = "Loading game…";
      if (role === "host") {
        await playShared(scene, item.project, signal, {
          keys: () => keys?.() ?? [],
          guestKeys: () => (both ? (performance.now() - lastInput < 1000 ? guestKeys : []) : null),
          frame(frame) {
            const now = performance.now();
            if (
              !both ||
              now < nextFrame ||
              socket.readyState !== WebSocket.OPEN ||
              socket.bufferedAmount > 65536
            )
              return;
            nextFrame = now + 1000 / 15;
            const data = JSON.stringify({ type: "frame", actors: frame.map(snapshot) });
            if (data === lastFrame || data.length > 32768) return;
            socket.send(data);
            lastFrame = data;
          },
          fail: (message) => disconnect(message),
        });
        if (signal.aborted) return;
        keys = gamepad(pad, scene.querySelector("canvas"), signal);
      } else {
        const view = playerView(scene, item.project, signal, () =>
          disconnect("Graphics device lost. Reload to reconnect."),
        );
        await view.init();
        if (signal.aborted) return;
        drawGuest = () => view.draw(actors);
        if (pending) applyFrame(actors, pending);
        pending = null;
        drawGuest();
        const resize = new ResizeObserver(drawGuest);
        resize.observe(view.canvas);
        signal.addEventListener("abort", () => resize.disconnect());
        gamepad(pad, view.canvas, signal, (message) => {
          if (both && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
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
        const players = message.players;
        both = !!players.host && !!players.guest;
        if (players.guest) hadGuest = true;
        host.textContent = players.host ? players.host + (role === "host" ? " (you)" : "") : "Waiting…";
        guest.textContent = players.guest ? players.guest + (role === "guest" ? " (you)" : "") : "Waiting…";
        lastFrame = null;
        guestKeys = [];
        if (first) start().catch(() => disconnect("Game unavailable. Reload to try again."));
        else update();
      } else if (message.type === "input" && role === "host" && both) {
        guestKeys = message.keys.filter((key) => controls.includes(key));
        lastInput = performance.now();
      } else if (message.type === "frame" && role === "guest" && both) {
        if (!drawGuest) pending = message.actors;
        else if (applyFrame(actors, message.actors)) drawGuest();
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
