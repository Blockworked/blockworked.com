import assert from "node:assert/strict";
import test from "node:test";
import { loadProviders, modelReply } from "../public/ai-providers.js";
import { validateIntent } from "../public/chat-intent.js";

test("a missing adapter leaves other providers selectable", async () => {
  const providers = await loadProviders([
    [
      "Absent",
      async () => {
        throw Error();
      },
    ],
    ["Working", async () => ({ providers: [{ id: "working" }] })],
  ]);
  assert.equal(providers[0].availability, "blocked");
  assert.equal(providers[1].id, "working");
});

test("only exact intent shapes and bounded integers enter Studio", () => {
  for (const task of [
    { type: "answer", answer: "Hello!" },
    { type: "actors" },
    { type: "coin", points: 1, x: -450 },
    { type: "coin", points: 99, y: 240 },
    { type: "coin", points: 5, x: -355, y: -82 },
  ])
    assert.deepEqual(validateIntent(task), task);
  for (const task of [
    null,
    [],
    "actors",
    { type: "save" },
    { type: "actors", answer: "" },
    { type: "answer", answer: 42 },
    { type: "answer", answer: " " },
    Object.create({ type: "actors" }),
    JSON.parse('{"type":"actors","__proto__":{}}'),
    ...[
      {},
      { points: "5" },
      { points: 0 },
      { points: 100 },
      { points: 1.5 },
      { points: 5, apply: true },
      { points: 1, x: null },
      { points: 1, x: 451 },
      { points: 1, y: -241 },
    ].map((data) => ({ type: "coin", ...data })),
  ])
    assert.throws(() => validateIntent(task), /Invalid model/);
});

test("only the current message and model go to the selected session, late replies are dropped", async () => {
  const controller = new AbortController();
  const session = {
    reply: async (args) => {
      assert.deepEqual(args, { text: "Hello", model: "fake", signal: controller.signal });
      controller.abort();
      return { type: "actors" };
    },
  };
  await assert.rejects(modelReply(session, "Hello", "fake", controller.signal), { name: "AbortError" });
  await assert.rejects(
    modelReply(
      {
        reply() {
          throw Error("private");
        },
      },
      "Hi",
      "fake",
      controller.signal,
    ),
    (error) => !error.message.includes("private"),
  );
});
