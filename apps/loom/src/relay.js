import { check } from "../public/chat-filter.js";

// Rooms for playable Web builds. The game's own plugin gives the data its
// meaning and must check it, so Loom only bounds the size and filters chat.
const HOST_MAX = 64 * 1024;
const GUEST_MAX = 4 * 1024;
const CHAT_MAX = 200;
export const CHAT_GAP = 500;
export const RELAY_LIFETIME = 12 * 60 * 60_000;

const plain = (text) =>
  typeof text === "string" &&
  text.length > 0 &&
  text.length <= CHAT_MAX &&
  !/[\x00-\x1f\x7f]/.test(text) &&
  text.isWellFormed();

export function relayPacket(text, seat) {
  if (typeof text !== "string" || text.length > (seat ? GUEST_MAX : HOST_MAX)) return null;
  let message;
  try {
    message = JSON.parse(text);
  } catch {
    return null;
  }
  const keys = message && typeof message === "object" ? Object.keys(message) : [];
  if (message?.type === "leave") return keys.length === 1 ? message : null;
  if (keys.length !== 2) return null;
  if (message.type === "data" && typeof message.data === "string") return message;
  if (message.type === "chat" && plain(message.text))
    return { type: "chat", text: check(message.text) ? "[message filtered]" : message.text };
  return null;
}
