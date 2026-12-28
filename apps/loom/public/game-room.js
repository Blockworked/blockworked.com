import { playHostedRoom } from "./hosted-room.js";
import { addFullscreen, button, element as el, enterFullscreen, notice, touchFirst } from "./ui.js";

export function openGameRoom({ main, item, room, csrf, query, tracing, profile, invited }) {
  const game = "/" + query;
  const inviteUrl = location.origin + game + "#room=" + room;
  const url = new URL("/api/rooms/" + room + "/socket" + query, location.origin);
  url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const status = el("strong", "online-status");
  status.role = "status";
  const scene = el("div", "player");
  const retry = button("Reconnect", "refresh-cw", connect);
  const toolbar = el("div", "tools", retry);
  const stage = el("div", "play-stage", el("div", "online-bar", status), scene, toolbar);
  if (tracing) stage.dataset.tracing = tracing;
  addFullscreen(stage, toolbar, true);
  const roster = el("dl", "online-seats");
  const hint = el("p");
  const manual = Object.assign(el("input"), { readOnly: true, value: inviteUrl, hidden: true });
  manual.setAttribute("aria-label", "Invite link");
  const invite = button("Copy invite link", "link", async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      notice("Invite link copied.");
      scene.querySelector("iframe")?.focus({ preventScroll: true });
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
  if (invited && touchFirst()) enterFullscreen(stage, true).catch(() => {});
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
    socket.onclose = ended;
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
