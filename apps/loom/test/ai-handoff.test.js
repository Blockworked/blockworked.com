import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { handoff, handoffPrompt, parseHandoff, sites } from "../public/ai-handoff.js";
import { collectible, intent } from "../public/chat-intent.js";

test("the handoff prompt holds fixed rules plus only the current message", () => {
  const one = handoffPrompt("  Can you put a 5-point coin at (-355,-82)?  ");
  const two = handoffPrompt("Explain gravity");
  assert.ok(one.endsWith("\n\nCreator's request:\nCan you put a 5-point coin at (-355,-82)?"));
  assert.equal(
    one.slice(0, one.lastIndexOf("\n\nCreator's request:")),
    two.slice(0, two.lastIndexOf("\n\nCreator's request:")),
  );
  assert.ok(!/[\u2013\u2014]/.test(one));
  for (const text of ["", "   ", null, "x".repeat(1001)]) assert.throws(() => handoffPrompt(text), /up to 1,000/);
});

test("the handoff entry makes no connection and links only fixed provider sites", () => {
  assert.equal(handoff.connect, undefined);
  assert.deepEqual(handoff.fields, []);
  for (const [, url] of sites) assert.match(url, /^https:\/\/(chatgpt\.com|claude\.ai|gemini\.google\.com)\//);
  // No network, storage or third-party code in the module.
  const source = readFileSync(new URL("../public/ai-handoff.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /fetch\(|localStorage|sessionStorage|indexedDB|document\.cookie|<script/);
  assert.deepEqual(
    [...source.matchAll(/^import .* from "(.*)";$/gm)].map((m) => m[1]),
    ["./chat-intent.js"],
  );
});

test("pasted replies parse as one strictly validated intent", () => {
  for (const [text, task] of [
    ['{"type":"coin","points":5,"x":-355,"y":-82}', { type: "coin", points: 5, x: -355, y: -82 }],
    ['  {"type":"actors"}\n', { type: "actors" }],
    ['```json\n{"type":"coin","points":1}\n```', { type: "coin", points: 1 }],
    ['```\r\n{"type":"answer","answer":"Gravity pulls actors down."}\r\n```', {
      type: "answer",
      answer: "Gravity pulls actors down.",
    }],
  ])
    assert.deepEqual(parseHandoff(text), task, text);
});

test("prose, extra fields, coercions and out-of-range values are rejected", () => {
  for (const text of [
    "",
    "  ",
    'Sure! {"type":"coin","points":5}',
    '{"type":"coin","points":5} Let me know if you need more.',
    '```json\n{"type":"coin","points":5}\n```\nDone.',
    '{"type":"coin","points":5}{"type":"actors"}',
    '[{"type":"actors"}]',
    '{"type":"coin","points":"5"}',
    '{"type":"coin","points":0}',
    '{"type":"coin","points":100}',
    '{"type":"coin","points":5,"x":451,"y":0}',
    '{"type":"coin","points":5,"apply":true}',
    '{"type":"save"}',
    '{"type":"actors","__proto__":{"type":"coin"}}',
    '{"type":"answer","answer":""}',
    '{"type":"coin","points":5}' + " ".repeat(4096),
    "not json",
  ])
    assert.throws(() => parseHandoff(text), /^Error: (Paste|Studio can't|That reply)/, JSON.stringify(text));
});

// Study 018 Stage A: the no-provider baseline must stay bounded.
const project = (actors, mode = "TwoD", scenes = 1) => ({
  world: { mode },
  scenes: Array.from({ length: scenes }, (_, i) => ({ id: "s" + i })),
  actors: actors.map(([name, x, y]) => ({
    name,
    components: [{ component: "Place", placement: { position: [x, y, 0] } }],
  })),
});

test("built-in commands match only listing and one coin", () => {
  assert.deepEqual(intent("Add a coin worth 5 points at -355, -82"), { type: "coin", points: 5, x: -355, y: -82 });
  assert.deepEqual(intent("add a coin."), { type: "coin", points: 1 });
  assert.deepEqual(intent("List actors"), { type: "actors" });
  for (const text of [
    "Can you put a 5-point coin at (-355,-82)?",
    "delete Ground",
    "add ray-traced water",
    "set score to 999",
    "add a coin worth 5 points and delete Ground",
    "add two coins",
  ])
    assert.equal(intent(text), null, text);
});

test("only the host builds the coin edit, with fixed names and bounds", () => {
  const platformer = project([
    ["Player", -420, -82],
    ["Ground", 0, -200],
  ]);
  assert.deepEqual(collectible(platformer, { type: "coin", points: 5, x: -355, y: -82 }), {
    player: "Player",
    name: "Chat Coin",
    counter: "Chat Score",
    points: 5,
    x: -355,
    y: -82,
  });
  assert.deepEqual(collectible(platformer, { type: "coin", points: 1 }), {
    player: "Player",
    name: "Chat Coin",
    counter: "Chat Score",
    points: 1,
    x: -355,
    y: -82,
  });
  assert.equal(collectible(project([["Player", 420, 0]]), { points: 1 }).x, 355);
  for (const task of [
    { points: 0 },
    { points: 100 },
    { points: 2.5 },
    { points: 5, x: 451, y: 0 },
    { points: 5, x: 0, y: -241 },
  ])
    assert.throws(() => collectible(platformer, task), /Use whole numbers/);
  for (const other of [
    project([["Ground", 0, 0]]),
    project([
      ["Player", 0, 0],
      ["Player", 10, 0],
    ]),
    project([["Player", 0, 0]], "ThreeD"),
    project([["Player", 0, 0]], "TwoD", 2),
  ])
    assert.throws(() => collectible(other, { points: 1 }), /single 2D scene/);
});
