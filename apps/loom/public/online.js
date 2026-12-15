import { createRenderer } from "./gpu.js";
import { icon } from "./icons.js";
import { addFullscreen, button, element as el, notice } from "./ui.js";

const solo = "/?example=penalty-kicks";
const directions = { ArrowLeft: -1, ArrowRight: 1 };

// Use the starter's own parts and offsets. Only the server moves the players,
// resolves collisions and awards points. No project code runs on this page.
async function pitch(canvas, project, signal) {
  const renderer = await createRenderer(canvas);
  if (signal.aborted) {
    renderer.destroy();
    return;
  }
  const actors = new Map(project.actors.map((actor) => [actor.name, actor.components]));
  const component = (name, type) => actors.get(name).find((c) => c.component === type);
  const group = (...names) => {
    const parts = names.map((name) => {
      const position = component(name, "Place").placement.position;
      return { position, x: position[0], y: position[1], render: component(name, "Render") };
    });
    return (x, y, visible = true) => {
      for (const part of parts) {
        part.position[0] = x + part.x - parts[0].x;
        part.position[1] = y + part.y - parts[0].y;
        part.render.visible = visible;
      }
    };
  };
  const ball = group("Ball", "Ball patch", "Ball shadow");
  const aim = group("Aim", "Aim center");
  const keeper = group(
    "Keeper",
    "Keeper shadow",
    "Left glove",
    "Right glove",
    "Left cuff",
    "Right cuff",
    "Left boot",
    "Right boot",
    "Head",
    "Hair",
    "Shirt",
  );
  const lamps = Array.from({ length: 5 }, (_, i) => component("Shot " + (i + 1), "Look").visual);
  const draw = () => {
    const zoom = Math.min(canvas.clientWidth / 960, canvas.clientHeight / 540);
    if (zoom > 0) renderer.draw(project, { zoom });
  };
  aim(0, 155, false);
  const resize = new ResizeObserver(draw);
  resize.observe(canvas);
  signal.addEventListener("abort", () => {
    resize.disconnect();
    renderer.destroy();
  });
  return (match, role) => {
    ball(match.ballX, match.ballY);
    keeper(match.keeperX, 119);
    aim(match.aimX ?? 0, 155, role === "shooter" && match.aimX !== null);
    lamps.forEach((lamp, i) => {
      const shot = match.shots[i];
      lamp.color = shot === "goal" ? "#73F8A0" : shot === "save" ? "#FF6659" : "#52657A";
    });
    draw();
  };
}

function controls({ canvas, left, right, kick, signal, send }) {
  const held = new Map();
  let direction = 0,
    repeat;
  function update() {
    const next = Array.from(held.values()).at(-1) ?? 0;
    if (next === direction) return;
    direction = next;
    left.setAttribute("aria-pressed", direction === -1);
    right.setAttribute("aria-pressed", direction === 1);
    clearInterval(repeat);
    const input = () => send({ type: "input", direction });
    input();
    if (direction) repeat = setInterval(input, 250);
  }
  function press(key, value) {
    held.set(key, value);
    update();
  }
  function up(key) {
    if (held.delete(key)) update();
  }
  function release() {
    held.clear();
    update();
  }
  function shoot() {
    if (!kick.hidden && !kick.disabled) send({ type: "input", direction, kick: true });
  }
  kick.addEventListener("click", () => {
    shoot();
    canvas.focus({ preventScroll: true });
  });
  for (const [control, value] of [
    [left, -1],
    [right, 1],
  ]) {
    control.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || control.disabled) return;
      event.preventDefault();
      control.setPointerCapture(event.pointerId);
      press(event.pointerId, value);
      canvas.focus({ preventScroll: true });
    });
    control.addEventListener("lostpointercapture", (event) => up(event.pointerId));
    // Keyboard and assistive activation have no pointer events.
    control.addEventListener("click", (event) => {
      if (event.detail !== 0) return;
      press(control, value);
      up(control);
    });
  }
  window.addEventListener(
    "keydown",
    (event) => {
      if (left.disabled || event.ctrlKey || event.altKey || event.metaKey) return;
      if (event.target !== canvas && event.target !== document.body) return;
      const move = directions[event.code];
      if (!move && event.code !== "Space") return;
      event.preventDefault();
      if (event.repeat) return;
      if (!move) return shoot();
      press(event.code, move);
    },
    { signal },
  );
  window.addEventListener("keyup", (event) => up(event.code), { signal });
  window.addEventListener("blur", release, { signal });
  document.addEventListener("visibilitychange", release, { signal });
  signal.addEventListener("abort", release);
  return release;
}

function control(label, glyph, style = "") {
  const node = el("button", style, icon(glyph), label);
  node.type = "button";
  node.disabled = true;
  return node;
}

export async function openRoom({ main, item, room, csrf }) {
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  let socket;
  function send(message) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }
  function close() {
    lifecycle.abort();
    socket?.close();
  }
  window.addEventListener("pagehide", close, { once: true });

  const canvas = el("canvas");
  canvas.tabIndex = 0;
  canvas.setAttribute("aria-label", "Online penalty kicks");
  const status = el("strong", "online-status", "Connecting…");
  status.role = "status";
  const score = el("span", "online-score");
  const left = control("Move left", "chevron-left");
  const right = control("Move right", "chevron-right");
  const kick = control("Kick", "play", "primary");
  const replay = button(
    "Play again",
    "rotate-cw",
    () => {
      send({ type: "replay" });
      canvas.focus({ preventScroll: true });
    },
    "primary",
  );
  const retry = button("Reconnect", "refresh-cw", () => connect());
  const pad = el("div", "online-pad", left, right, kick);
  const toolbar = el("div", "tools", pad, replay, retry);
  const stage = el(
    "div",
    "play-stage",
    el("div", "online-bar", status, score),
    el("div", "player", canvas),
    toolbar,
  );
  replay.hidden = retry.hidden = kick.hidden = true;
  addFullscreen(stage, toolbar);
  const inviteUrl = location.origin + solo + "#room=" + room;
  const manual = Object.assign(el("input"), { readOnly: true, value: inviteUrl, hidden: true });
  manual.setAttribute("aria-label", "Invite link");
  const invite = button("Copy invite link", "link", async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      notice("Invite link copied.");
      canvas.focus({ preventScroll: true });
    } catch {
      manual.hidden = false;
      manual.select();
    }
  });
  invite.hidden = true;
  const leave = button("Leave room", "log-out", () => {
    send({ type: "leave" });
    close();
    location.replace(solo);
  });
  const shooter = el("dd", "online-person", "Waiting…");
  const keeper = el("dd", "online-person", "Waiting…");
  const hint = el("p");
  const info = el(
    "section",
    "",
    el("h1", "", item.title),
    el("dl", "online-seats", el("dt", "", "Shooter"), shooter, el("dt", "", "Keeper"), keeper),
    hint,
    el("div", "tools", invite, leave),
    manual,
  );
  main.setAttribute("aria-live", "off");
  main.replaceChildren(el("div", "details online", stage, info));
  document.title = item.title + " online · Blockloom";

  const release = controls({ canvas, left, right, kick, signal, send });
  let draw;
  try {
    draw = await pitch(canvas, item.project, signal);
  } catch (error) {
    close();
    disconnected(error.message, false);
    return;
  }
  if (signal.aborted) return;
  canvas.addEventListener("renderererror", () => {
    close();
    disconnected("Graphics device lost. Reload to reconnect.", false);
  });

  function disconnected(message, reconnect) {
    release();
    left.disabled = right.disabled = kick.disabled = true;
    pad.hidden = replay.hidden = invite.hidden = manual.hidden = true;
    retry.hidden = !reconnect;
    status.textContent = message;
    hint.textContent = reconnect ? "Check your connection and reconnect to continue." : "";
  }

  let lastDisplay = "";
  function show({ role, players, match, replay: votes }) {
    draw(match, role);
    const shooting = role === "shooter";
    const opponent = shooting ? "keeper" : "shooter";
    const active = !!players[opponent];
    const finished = match.phase === "finished";
    const display = JSON.stringify([role, players, match.phase, match.shots, votes]);
    if (lastDisplay === display) return;
    lastDisplay = display;
    const name = (seat) => (players[seat] ? players[seat] + (seat === role ? " (you)" : "") : "Waiting…");
    shooter.textContent = name("shooter");
    keeper.textContent = name("keeper");
    score.textContent =
      match.goals + (match.goals === 1 ? " goal" : " goals") + " · " + match.shots.length + " of 5 shots";
    hint.textContent = shooting
      ? "Aim with the arrow keys and press Space to kick."
      : "Move with the arrow keys to block the shot.";
    invite.hidden = active;
    if (active) manual.hidden = true;
    kick.hidden = !shooting;
    pad.hidden = finished;
    left.disabled = right.disabled = !active || finished;
    kick.disabled = !active || !shooting || match.phase !== "ready";
    if (left.disabled) release();
    replay.hidden = !active || !finished || votes[role];
    if (!active) {
      status.textContent = "Waiting for the other player";
      hint.textContent =
        "Send the private invite link to your friend. The room closes after three minutes of inactivity.";
    } else if (finished) {
      status.textContent = votes[role]
        ? "Waiting for a rematch"
        : votes[opponent]
          ? "Rematch requested"
          : "Round over";
      hint.textContent = "Play again to switch roles.";
    } else {
      status.textContent =
        { goal: "Goal!", save: "Saved!", flight: "Shot in progress" }[match.phase] ??
        (shooting ? "You’re shooting" : "You’re in goal");
    }
  }

  function connect() {
    lastDisplay = "";
    retry.hidden = true;
    status.textContent = "Connecting…";
    const url = new URL("/api/rooms/" + room + "/socket", location.origin);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    socket = new WebSocket(url, ["loom.v1", "csrf." + csrf]);
    socket.onopen = () => canvas.focus({ preventScroll: true });
    socket.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.type === "closed" && message.code === 4001) {
        socket.close(4001);
        close();
        disconnected("You opened this room in another tab.", false);
        return;
      }
      if (message.type === "state") show(message);
    };
    socket.onclose = (event) => {
      if (signal.aborted) return;
      const reason = {
        4000: "This room has ended.",
        4001: "You opened this room in another tab.",
        4002: "Input rejected. Reconnect to resume.",
        4003: "This room is full.",
        4004: "This room has expired.",
      }[event.code];
      disconnected(reason || "Connection lost.", !reason || event.code === 4002);
    };
  }
  connect();
}
