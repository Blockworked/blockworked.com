import { playHosted } from "./hosted.js";
import { roomStorage } from "./hosted-saves.js";
import { icon } from "./icons.js";

// Milliseconds between collecting messages from the game.
const POLL = 66;
const SAVE_WAIT = 3000;

// Rooms for playable Web builds. The page owns the socket. The sandboxed game
// can only send its own seat's messages, and Loom never reads what they mean.
export function playHostedRoom({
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
}) {
  let state, run, port, hostConnection, ready, onSaved;
  const failed = (reason) => disconnect(reason, true);
  signal.addEventListener("abort", () => run?.abort(), { once: true });

  function roster() {
    const seats = state.seats.map((seat) => seat.connection);
    port?.postMessage(JSON.stringify({ type: "roster", seats }));
  }

  function update() {
    const { player, seats } = state;
    const hosting = player === 1;
    showSeats(seats, player);
    invite.hidden = !hosting || seats.every((seat) => seat.name);
    if (invite.hidden) manual.hidden = true;
    if (hosting) leave.replaceChildren(icon("log-out"), "End room");
    hint.textContent = hosting
      ? "Keep this tab open. The game runs and saves in this browser."
      : "The host runs the game. Your own progress saves in this browser.";
    if (!seats[0].name) {
      run?.abort();
      run = port = null;
      ready = false;
      status.textContent = "Waiting for the host";
      return;
    }
    // A host that reloaded starts from its save, so guests start over too.
    if (run && hostConnection === seats[0].connection) return roster();
    run?.abort();
    hostConnection = seats[0].connection;
    start(player, hosting);
  }

  function start(player, hosting) {
    run = new AbortController();
    const current = run.signal;
    ready = false;
    port = null;
    status.textContent = "Loading game…";
    const storage = roomStorage(item, profile, hosting ? "host" : "guest");
    const room = {
      seat: player - 1,
      async connect(link) {
        let saved;
        try {
          saved = await storage.read();
        } catch {
          link.close();
          if (!current.aborted) failed("Could not read the room save. Allow site data and reconnect.");
          return;
        }
        if (current.aborted || port) return link.close();
        port = link;
        link.postMessage(saved);
        roster();
        let waiting = false;
        const timer = setInterval(() => {
          if (!ready || waiting || socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 65536)
            return;
          waiting = true;
          link.postMessage("poll");
        }, POLL);
        current.addEventListener(
          "abort",
          () => {
            clearInterval(timer);
            link.close();
          },
          { once: true },
        );
        link.onmessage = async ({ data }) => {
          if (current.aborted || !waiting) return;
          waiting = false;
          if (typeof data?.sent === "string" && data.sent && socket.readyState === WebSocket.OPEN) {
            for (const message of JSON.parse(data.sent)) {
              if (message?.type === "data" || message?.type === "chat") socket.send(JSON.stringify(message));
            }
          }
          if (typeof data?.saved !== "string" || !data.saved) return;
          const finish = onSaved;
          try {
            await storage.write(data.saved);
            finish?.(true);
          } catch {
            if (!current.aborted) hint.textContent = "Could not save. Free some browser storage.";
            finish?.(false);
          }
        };
      },
    };
    playHosted(
      scene,
      item,
      false,
      current,
      () => {
        if (!port) return failed("This game's player has no online play. Choose Play solo.");
        ready = true;
        status.textContent = "You’re player " + player;
      },
      failed,
      false,
      null,
      null,
      room,
    );
  }

  socket.onmessage = ({ data }) => {
    if (signal.aborted) return;
    const message = JSON.parse(data);
    if (message.type === "closed") return ended(message);
    if (message.type === "state") {
      state = message;
      return update();
    }
    if (ready && (message.type === "data" || message.type === "chat")) port?.postMessage(data);
  };

  // Asks the game for a last save. Resolves false when it could not be stored.
  return () =>
    new Promise((resolve) => {
      if (!ready || !port || signal.aborted) return resolve(true);
      const timeout = setTimeout(() => onSaved?.(false), SAVE_WAIT);
      onSaved = (stored) => {
        clearTimeout(timeout);
        onSaved = null;
        resolve(stored);
      };
      port.postMessage(JSON.stringify({ type: "save" }));
    });
}
