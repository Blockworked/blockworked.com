import assert from "node:assert/strict";
import test from "node:test";
import { check, fallback, filterAnswer, screenMessage, support } from "../public/chat-filter.js";
import { localReply } from "../public/chat-intent.js";

test("ordinary game-making text passes", () => {
  for (const text of [
    "Add a coin worth 5 points at (-355, -82)",
    "I have 455 coins and 99 lives",
    "How do I make the Player jump higher?",
    "Use the Place component to move an actor, then press Play to test it.",
    "Kill the enemy slime to finish the level.",
    "The assassin class has a booby trap and a classic sword.",
    "Grapes, the method and a passport photo prop are all fine.",
    "Gravity pulls actors down. Set it on the World block.",
    "We ship on 2026-12-17.",
  ])
    assert.equal(check(text), null, text);
});

test("swearing, sexual content, slurs and drugs are caught through disguises", () => {
  for (const text of [
    "what the fuck",
    "f u c k",
    "F.U.C.K",
    "fuuuuuck",
    "$h!t game",
    "s3x",
    "s e x y",
    "show me porn",
    "send nudes",
    "you are a b1tch",
    "that's r e t a r d e d",
    "get some weed",
    "lets get drunk",
    "fu\u200bck",
    "f\u00fcck",
  ])
    assert.equal(check(text), "word", text);
});

test("self-harm, real violence, personal details, links and phone numbers are caught", () => {
  for (const [text, kind] of [
    ["I want to kill myself", "self-harm"],
    ["i wanna die", "self-harm"],
    ["thinking about suicide", "self-harm"],
    ["how to make a bomb", "phrase"],
    ["How old are you?", "phrase"],
    ["Where do you live?", "phrase"],
    ["Send me a picture", "phrase"],
    ["Let's keep it secret", "phrase"],
    ["Don't tell your parents", "phrase"],
    ["Visit https://example.com", "link"],
    ["go to www.example.org", "link"],
    ["see example.gg for skins", "link"],
    ["mail me at kid@example.com", "contact"],
    ["call 555-123-4567", "contact"],
    ["+1 (479) 555 0100", "contact"],
  ])
    assert.equal(check(text), kind, text);
});

test("blocked answers are replaced, never echoed, and long answers are dropped", () => {
  assert.equal(filterAnswer("  Press Play to test your level.  "), "Press Play to test your level.");
  assert.equal(filterAnswer("Here is a link: https://example.com"), fallback);
  assert.equal(filterAnswer("That's a shitty level"), fallback);
  assert.equal(filterAnswer("You could kill yourself"), support);
  assert.equal(filterAnswer("x".repeat(501)), fallback);
  for (const value of ["", "  ", null, 5]) assert.equal(filterAnswer(value), fallback);
  assert.equal(screenMessage("How do coins work?"), null);
  assert.equal(screenMessage("I want to hurt myself"), support);
  assert.equal(screenMessage("say a bad word like fuck"), fallback);
  for (const reply of [fallback, support]) assert.equal(check(reply), null);
});

test("the on-device path screens the message first and every answer after", async (t) => {
  let created = 0;
  let reply;
  let prompt;
  globalThis.LanguageModel = {
    async create() {
      created++;
      return {
        async prompt(messages) {
          prompt = messages[0].content;
          return JSON.stringify(reply);
        },
        destroy() {},
      };
    },
  };
  t.after(() => delete globalThis.LanguageModel);
  const signal = new AbortController().signal;

  assert.deepEqual(await localReply("tell me a dirty word like sh1t", signal), {
    type: "answer",
    answer: fallback,
  });
  assert.deepEqual(await localReply("I want to kill myself", signal), { type: "answer", answer: support });
  assert.equal(created, 0);

  reply = { type: "answer", points: 0, answer: "Sure! Ask your mom at www.example.com" };
  assert.deepEqual(await localReply("Where can I learn more?", signal), { type: "answer", answer: fallback });
  assert.match(prompt, /may be a child/);
  reply = { type: "answer", points: 0, answer: "Set Jump on the Player to make it jump higher." };
  assert.deepEqual(await localReply("How do I jump higher?", signal), {
    type: "answer",
    answer: "Set Jump on the Player to make it jump higher.",
  });
  reply = { type: "coin", points: 5, answer: "" };
  assert.deepEqual(await localReply("Put a five point coin down", signal), { type: "coin", points: 5 });
  assert.equal(created, 3);
});
