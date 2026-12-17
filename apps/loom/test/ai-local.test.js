import test from "node:test";
import assert from "node:assert/strict";
import { providers } from "../public/ai-local.js";

const url = "http://127.0.0.1:1234/v1";
const options = { consent: true, url, key: "test-only" };
const [ollama, studio, custom] = providers;

test("consent and exact base checks precede any network activity", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", () => assert.fail("unexpected request"));
  await import("../public/ai-local.js?no-probing");
  for (const provider of providers) {
    assert.ok(provider.fields.some((f) => f.key === "consent" && f.type === "checkbox"));
    for (const consent of [false, undefined, "true", 1])
      await assert.rejects(provider.connect({ ...options, consent }), /permission/);
  }
  for (const base of [
    undefined,
    "http://127.0.0.1:11434/v1",
    "http://localhost:1234/v1",
    "http://127.0.0.1:1235/v1",
    "https://example.org/v1",
    "http://user@127.0.0.1:1234/v1",
    url + "/../v1",
    url + "?token=test",
    url + "#fragment",
    url + "/other",
  ])
    await assert.rejects(custom.connect({ ...options, url: base }), /not allowed/);
  assert.equal(fetch.mock.callCount(), 0);
});

for (const provider of providers) {
  test(provider.label + " uses only approved routes and the current message", async (t) => {
    const native = provider === ollama;
    const intents = [
      { type: "actors" },
      { type: "coin", points: 4, x: 1, y: -2 },
      { type: "answer", answer: "hi" },
    ];
    let i = 0;
    const fetch = t.mock.method(globalThis, "fetch", async () => {
      if (!i++) return Response.json(native ? { models: [{ name: "one" }] } : { data: [{ id: "one" }] });
      const message = { content: JSON.stringify(intents[i - 2]) };
      return Response.json(native ? { message } : { choices: [{ message }] });
    });
    const session = await provider.connect(options);
    assert.deepEqual(session.models, ["one"]);
    const reply = { model: "one", text: "request", project: "private", history: ["private"] };
    await assert.rejects(session.reply({ ...reply, model: "two" }), /Unknown model/);
    for (const [index, intent] of intents.entries())
      assert.deepEqual(await session.reply({ ...reply, text: String(index) }), intent);
    session.disconnect();
    await assert.rejects(session.reply(reply), { name: "AbortError" });
    assert.equal(fetch.mock.callCount(), 4);
    let system;
    for (const [index, call] of fetch.mock.calls.entries()) {
      const [target, init] = call.arguments;
      assert.equal(
        target,
        native
          ? "http://127.0.0.1:11434/api/" + (index ? "chat" : "tags")
          : url + (index ? "/chat/completions" : "/models"),
      );
      assert.equal(init.method, index ? "POST" : "GET");
      assert.equal(init.credentials, "omit");
      assert.equal(init.cache, "no-store");
      assert.equal(init.redirect, "error");
      assert.equal(init.referrerPolicy, "no-referrer");
      assert.equal(init.headers.Authorization, native ? undefined : "Bearer test-only");
      if (!index) {
        assert.equal(init.body, undefined);
        continue;
      }
      const body = JSON.parse(init.body);
      system ??= body.messages[0].content;
      assert.deepEqual(body, {
        model: "one",
        stream: false,
        ...(native && { format: "json" }),
        messages: [
          { role: "system", content: system },
          { role: "user", content: String(index - 1) },
        ],
      });
    }
  });
}

test("connection errors give guidance without echoing secrets", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw Error(options.key);
  });
  await assert.rejects(
    studio.connect(options),
    (e) => e.message.includes("CORS") && !e.message.includes(options.key),
  );
  fetch.mock.mockImplementation(async () => new Response(options.key, { status: 401 }));
  await assert.rejects(
    studio.connect(options),
    (e) => e.message.includes("401") && !e.message.includes(options.key),
  );
  fetch.mock.mockImplementation(async () => Response.json({ data: [] }));
  await assert.rejects(studio.connect(options), /No models/);
});

test("cancellation, disconnect and malformed output cannot produce an intent", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ models: [{ name: "one" }] }));
  await assert.rejects(ollama.connect(options, AbortSignal.abort()), { name: "AbortError" });
  assert.equal(fetch.mock.callCount(), 0);
  const session = await ollama.connect(options);
  const input = { model: "one", text: "hello" };
  for (const content of ["not json", '{"type":"coin","points":100}', '{"type":"actors","code":"x"}']) {
    fetch.mock.mockImplementation(async () => Response.json({ message: { content } }));
    await assert.rejects(session.reply(input), /Invalid model reply/);
  }
  fetch.mock.mockImplementation(
    (_, { signal }) =>
      new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
  );
  const controller = new AbortController();
  const first = session.reply({ ...input, signal: controller.signal });
  controller.abort();
  await assert.rejects(first, { name: "AbortError" });
  const second = session.reply(input);
  session.disconnect();
  await assert.rejects(second, { name: "AbortError" });
});
