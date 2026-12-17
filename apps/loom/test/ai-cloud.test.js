import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { providers } from "../public/ai-cloud.js";

const key = "sk-ant-api-fake-test-key";
const values = {
  key,
  consent: true,
  url: "https://invalid.example",
  history: "private",
};
const endpoints = {
  claude: "https://api.anthropic.com/v1/messages",
  gemini:
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-carbon:generateContent",
  "opencode-go": "https://opencode.ai/inference/go/openai/v1/chat/completions",
  "opencode-zen": "https://opencode.ai/inference/openai/v1/chat/completions",
};

// Compile an isolated copy with approvals. Keep test switches out of the shipped module.
const source = await readFile(
  new URL("../public/ai-cloud.js", import.meta.url),
  "utf8",
);
const fixture = source
  .replace(
    "./chat-intent.js",
    new URL("../public/chat-intent.js", import.meta.url).href,
  )
  .replace(
    'const approved = new Set(["claude"]);',
    "const approved = new Set(" + JSON.stringify(Object.keys(endpoints)) + ");",
  );
const { providers: approved } = await import(
  "data:text/javascript;base64," + Buffer.from(fixture).toString("base64")
);

test("hosted gates never ask for keys or allow connection", async (t) => {
  const request = t.mock.method(globalThis, "fetch", () => {
    throw Error();
  });
  assert.deepEqual(
    providers.map((p) => p.id),
    [...Object.keys(endpoints), "chatgpt"],
  );
  assert.equal(providers[0].availability, "experimental");
  await assert.rejects(providers[0].connect({...values,key:"sk-ant-oat-fake"}));
  for (const p of providers.slice(1)) {
    assert.equal(p.availability, "blocked");
    assert.deepEqual(p.fields, []);
    assert.ok(p.payer && p.reason);
    await assert.rejects(p.connect({ ...values, approved: true }), {
      message: p.reason,
    });
  }
  assert.equal(request.mock.callCount(), 0);
});

function result(id, text) {
  if (id === "claude")
    return { stop_reason: "end_turn", content: [{ type: "text", text }] };
  if (id === "gemini")
    return {
      candidates: [{ finishReason: "STOP", content: { parts: [{ text }] } }],
    };
  return { choices: [{ finish_reason: "stop", message: { content: text } }] };
}

for (const p of approved.filter((p) => p.id in endpoints)) {
  test(
    p.id +
      " sends only one message to the fixed endpoint with explicit consent",
    async (t) => {
      const intent = { type: "coin", points: 5, x: -12, y: 42 };
      const request = t.mock.method(globalThis, "fetch", async () =>
        Response.json(result(p.id, JSON.stringify(intent))),
      );
      await assert.rejects(p.connect({ key, consent: "true" }));
      await assert.rejects(p.connect({ consent: true }));
      await assert.rejects(p.connect(values, AbortSignal.abort()));
      const session = await p.connect(values);
      const text = "place a 5-point coin at (-12,42)";
      const model = session.models[0];
      await assert.rejects(session.reply({ text, model: "other" }));
      await assert.rejects(
        session.reply({ text, model, signal: AbortSignal.abort() }),
      );
      assert.equal(request.mock.callCount(), 0);
      assert.deepEqual(
        await session.reply({
          text,
          model,
          project: "private",
          history: "private",
        }),
        intent,
      );
      session.disconnect();
      await assert.rejects(session.reply({ text, model }));
      assert.equal(request.mock.callCount(), 1);
      const [url, init] = request.mock.calls[0].arguments;
      assert.equal(url, endpoints[p.id]);
      assert.equal(init.method, "POST");
      assert.equal(init.credentials, "omit");
      assert.equal(init.redirect, "error");
      assert.equal(init.referrerPolicy, "no-referrer");
      assert.equal(init.cache, "no-store");
      assert.ok(!init.body.includes(key) && !init.body.includes("private"));
      const body = JSON.parse(init.body);
      if (p.id === "gemini") {
        assert.equal(init.headers["x-goog-api-key"], key);
        assert.deepEqual(body.contents, [{ role: "user", parts: [{ text }] }]);
        assert.ok(body.systemInstruction.parts[0].text);
      } else {
        assert.equal(body.model, model);
        if (p.id === "claude") {
          assert.equal(init.headers["x-api-key"], key);
          assert.equal(
            init.headers["anthropic-dangerous-direct-browser-access"],
            "true",
          );
          assert.ok(body.system);
          assert.equal(body.messages.length, 1);
        } else {
          assert.equal(init.headers.Authorization, "Bearer " + key);
          assert.equal(body.messages.length, 2);
          assert.equal(body.messages[0].role, "system");
        }
        assert.deepEqual(body.messages.at(-1), { role: "user", content: text });
      }
    },
  );
}

test("rejects malformed intents, redacts errors and disconnects on auth failure without retry", async (t) => {
  const p = approved[0];
  const replies = [
    "oops",
    '{"type":"actors","save":true}',
    '{"type":"coin","points":100}',
  ];
  const request = t.mock.method(globalThis, "fetch", async () => {
    if (replies.length) return Response.json(result(p.id, replies.shift()));
    if (request.mock.callCount() === 3) throw Error(key);
    return new Response(key, { status: 401 });
  });
  const session = await p.connect(values);
  for (let i = 0; i < 6; i++) {
    await assert.rejects(
      session.reply({ model: session.models[0], text: "hello" }),
      (e) => !e.message.includes(key),
    );
  }
  assert.equal(request.mock.callCount(), 5);
});

test("disconnect cancels outstanding work and discards late replies", async (t) => {
  const session = await approved[0].connect(values);
  const request = t.mock.method(globalThis, "fetch", async () =>
    Response.json(result("claude", '{"type":"actors"}')),
  );
  const reply = session.reply({ model: session.models[0], text: "who?" });
  session.disconnect();
  assert.ok(request.mock.calls[0].arguments[1].signal.aborted);
  await assert.rejects(reply);
});
