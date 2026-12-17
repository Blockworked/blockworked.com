import { validateIntent } from "./chat-intent.js";

// Reuse a creator's own AI chat without any provider call, login or key in Studio.
// Studio hands out a prompt holding only the current message and reads back
// pasted JSON as data. The usual intent checks, preview and review still apply.
export const handoff = {
  id: "handoff",
  label: "Your own AI chat · Copy and paste",
  availability: "ready",
  payer: "Uses your own ChatGPT, Claude or Gemini plan or free allowance, under that site's terms.",
  reason:
    "Studio sends nothing to them. Copy the prompt into your chat, then paste the reply back here. Nothing changes until you review the preview.",
  fields: [],
};

export const sites = [
  ["ChatGPT", "https://chatgpt.com/"],
  ["Claude", "https://claude.ai/new"],
  ["Gemini", "https://gemini.google.com/app"],
];

const rules = [
  "You are helping a creator in Blockloom's Loom Studio. You cannot see or change their project.",
  "Reply with exactly one JSON object and nothing else: no explanation, no code fence.",
  'To list the actors in the scene, reply {"type":"actors"}.',
  'Only for an explicit request to add one collectible coin, reply {"type":"coin","points":1}, using the requested whole number of points from 1 to 99 (default 1).',
  'Add whole numbers "x" (-450 to 450) and "y" (-240 to 240) only when the creator gives both.',
  'For questions, negations, unclear or invalid requests and any other edit, reply {"type":"answer","answer":"short plain text"}.',
  "Never claim to have made changes. No other fields.",
];

export function handoffPrompt(text) {
  const message = typeof text === "string" ? text.trim() : "";
  if (!message || message.length > 1000) throw Error("Enter a message of up to 1,000 characters.");
  return rules.join("\n") + "\n\nCreator's request:\n" + message;
}

const example = '{"type":"coin","points":5}';

// Pasted text is untrusted. Accept one bare JSON object, optionally inside a
// single Markdown code fence that chat sites add, then validate it strictly.
export function parseHandoff(text) {
  if (typeof text !== "string" || !text.trim())
    throw Error("Paste the AI's reply first, for example " + example + ".");
  if (text.length > 4096) throw Error("That reply is too long. Paste only the JSON object.");
  let body = text.trim();
  const fence = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n?```$/i.exec(body);
  if (fence) body = fence[1].trim();
  let value;
  try {
    if (!body.startsWith("{") || !body.endsWith("}")) throw Error();
    value = JSON.parse(body);
  } catch {
    throw Error("Paste only the JSON object from the reply, for example " + example + ".");
  }
  try {
    return validateIntent(value);
  } catch {
    throw Error(
      "Studio can't use that reply. Ask your chat for one coin from 1 to 99 points, the actor list or a short answer.",
    );
  }
}
