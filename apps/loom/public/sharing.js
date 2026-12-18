// Co-editing through the site's relay (src/edit-rooms.js). The editor frame
// merges Loro updates; this page owns the socket and the Share control.
import { notice } from "./ui.js";

const UPDATE = 0,
  PART = 1,
  LAST = 2;
const FRAME = 1024 * 1024 - 1;
const roomPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const reasons = {
  4000: "Sharing ended.",
  4001: "This project is open in another tab.",
  4002: "Sharing stopped after an unexpected edit. Reload to rejoin.",
  4003: "This shared project is full. Ask the host for room.",
  4004: "This share link has expired. Ask the host for a new one.",
  4005: "Too many unsaved edits. Ask the host to reconnect.",
};

export const shareLink = (room) => location.origin + "/studio?edit=" + room;
export const isRoom = (room) => roomPattern.test(room);

// `editor()` returns the frame's sharing exports. `room` joins an existing share.
export function mountSharing({ tool, editor, csrf, hasMedia, room, status }) {
  let socket,
    host = false,
    joined = false,
    merged = 0,
    parts = [],
    queue = [],
    retries = 0,
    stopped = false;
  // Editor calls run in order, even while the co-editing module downloads.
  let work = Promise.resolve();
  const run = (step) => {
    work = work.then(step).catch((error) => {
      notice(error.message || String(error));
      stop(false);
    });
  };

  const button = tool("Share", "share-2", () => (socket ? copyLink() : share()), "#actions");
  const end = tool("Stop sharing", "users", () => stop(true), "#actions");
  end.hidden = true;

  function shown() {
    button.title = socket ? "Copy share link" : "Share";
    button.setAttribute("aria-label", button.title);
    end.hidden = !socket;
  }

  async function copyLink() {
    const link = shareLink(room);
    try {
      await navigator.clipboard.writeText(link);
      notice("Share link copied. Anyone signed in with it can edit with you.");
    } catch {
      notice("Share link: " + link);
    }
  }

  async function share() {
    if (hasMedia()) throw new Error("Sharing can't carry images or sounds yet. Remove them to share.");
    const snapshot = await editor().share();
    const response = await fetch("/api/edits", {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream", "X-Loom-CSRF": csrf },
      body: snapshot,
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      editor().stop();
      throw new Error(result.error || "Sharing failed. Try again.");
    }
    room = result.room;
    host = joined = true;
    connect();
    await copyLink();
  }

  function stop(tell) {
    stopped = true;
    if (tell && socket?.readyState === WebSocket.OPEN)
      socket.send(JSON.stringify({ type: host ? "end" : "leave" }));
    socket?.close();
    socket = null;
    try {
      editor().stop();
    } catch {
      // The editor may already have closed.
    }
    shown();
    status?.("Sharing ended. Your copy stays in this browser.");
  }

  function send(kind, bytes) {
    const frame = new Uint8Array(bytes.length + 1);
    frame[0] = kind;
    frame.set(bytes, 1);
    socket.send(frame);
  }

  function compact() {
    const snapshot = editor().snapshot();
    // Covers every update merged so far, and none still queued.
    socket.send(JSON.stringify({ type: "snapshot", upto: merged }));
    for (let at = 0; at < snapshot.length; at += FRAME)
      send(at + FRAME >= snapshot.length ? LAST : PART, snapshot.subarray(at, at + FRAME));
  }

  function message({ data }) {
    if (typeof data === "string") {
      const event = JSON.parse(data);
      if (event.type === "welcome") {
        host = event.role === "host";
        retries = 0;
        for (const bytes of queue.splice(0)) send(UPDATE, bytes);
      } else if (event.type === "people") {
        const names = event.people.map((p) => p.name + (p.host ? " (host)" : ""));
        status?.(names.length > 1 ? "Editing with " + names.join(", ") : "Waiting for others to join");
      } else if (event.type === "compact" && host) run(compact);
      else if (event.type === "closed") {
        notice(reasons[event.code] || "Sharing ended.");
        stop(false);
      }
      return;
    }
    const bytes = new Uint8Array(data);
    const at = new DataView(data).getUint32(1);
    const body = bytes.slice(5);
    if (bytes[0] === UPDATE) {
      // The relay sends the snapshot before any update.
      if (joined)
        run(() => {
          editor().receive(body);
          merged = Math.max(merged, at);
        });
      return;
    }
    // A reconnecting peer already has the shared project.
    if (joined) return;
    parts.push(body);
    if (bytes[0] !== LAST) return;
    const snapshot = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let offset = 0;
    for (const p of parts) {
      snapshot.set(p, offset);
      offset += p.length;
    }
    parts = [];
    joined = true;
    run(async () => {
      await editor().join(snapshot);
      merged = Math.max(merged, at);
    });
  }

  function connect() {
    stopped = false;
    const url = new URL("/api/edits/" + room + "/socket", location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    socket = new WebSocket(url, ["loom.edit.v1", "csrf." + csrf]);
    socket.binaryType = "arraybuffer";
    socket.onmessage = message;
    const current = socket;
    socket.onclose = ({ code }) => {
      if (stopped || socket !== current) return;
      if (code >= 4000) {
        notice(reasons[code] || "Sharing ended.");
        return stop(false);
      }
      // Network loss: rejoin the same room, keeping local edits queued.
      if (++retries > 5) {
        notice("Lost the connection to your shared project. Reload to rejoin.");
        return stop(false);
      }
      status?.("Reconnecting…");
      setTimeout(() => !stopped && connect(), 1000 * retries);
    };
    shown();
  }

  // Called by the editor frame after each local edit.
  function edits(bytes) {
    if (socket?.readyState === WebSocket.OPEN) send(UPDATE, bytes);
    else if (socket) queue.push(bytes.slice());
  }

  if (room) {
    if (!isRoom(room)) throw new Error("Invalid share link. Ask the host for a new one.");
    status?.("Joining…");
    connect();
  }
  return { edits };
}
