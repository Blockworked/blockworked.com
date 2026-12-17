import assert from "node:assert/strict";
import test from "node:test";
import { providers } from "../public/ai-openrouter.js";

const [provider] = providers;
const origin = "https://loom.canary.blockworked.com";

function mock(t) {
  const env = {
    calls: [],
    closed: 0,
    result: (state) => "?code=one&state=" + state,
    data: { limit: 5, limit_reset: null, expires_at: new Date(Date.now() + 3500000).toISOString() },
    status: 200,
    content: '{"type":"actors"}',
  };
  const window = new EventTarget();
  window.top = window;
  window.open = () => {
    const popup = {
      close() {
        env.closed++;
      },
      location: {
        replace(url) {
          const params = new URL(url).searchParams;
          this.href = params.get("callback_url");
          popup.openRouterResult = env.result(params.get("state"));
        },
      },
    };
    return popup;
  };
  const fetch = async (url, options) => {
    env.calls.push({ url, options });
    if (url.endsWith("/auth/keys")) return Response.json({ key: "secret" });
    if (url.endsWith("/key")) return Response.json({ data: env.data });
    if (env.status === 0) throw Error("secret");
    return Response.json(
      { choices: [{ finish_reason: "stop", message: { content: env.content } }] },
      { status: env.status },
    );
  };
  const originals = { fetch: globalThis.fetch };
  Object.assign(globalThis, {
    window,
    document: { querySelector: () => true },
    location: { origin, pathname: "/studio" },
    fetch,
  });
  t.after(() => {
    window.dispatchEvent(new Event("pagehide"));
    globalThis.fetch = originals.fetch;
    delete globalThis.window;
    delete globalThis.location;
    delete globalThis.document;
  });
  return env;
}

const connect = (signal) => provider.connect({ adult: true }, signal);

test("OpenRouter requires explicit adult consent and enabled Studio", async (t) => {
  const env = mock(t);
  for (const adult of [false, "true", undefined])
    await assert.rejects(provider.connect({ adult }), /consent/);
  await assert.rejects(connect(AbortSignal.abort()), { name: "AbortError" });
  window.open = () => null;
  await assert.rejects(connect(), /popups/);
  document.querySelector = () => null;
  await assert.rejects(connect(), /enabled Studio/);
  assert.equal(env.calls.length, 0);
});

test("OpenRouter refuses denial, duplicate, missing, stale and expired state before exchange", async (t) => {
  const env = mock(t);
  let stale;
  for (const result of [
    (state) => {
      stale = state;
      return "?error=denied";
    },
    () => "?code=x",
    () => "?code=x&state=" + stale,
    (state) => "?code=x&state=" + state + "&state=" + state,
    (state) => "?code=x&state=" + state + "&error=denied",
  ]) {
    env.result = result;
    await assert.rejects(connect(), /denied or invalid/);
  }
  const now = Date.now();
  env.result = (state) => {
    t.mock.method(Date, "now", () => now + 301000);
    return "?code=x&state=" + state;
  };
  await assert.rejects(connect(), /timed out/);
  assert.equal(env.closed, 6);
  assert.equal(env.calls.length, 0);
});

test("OpenRouter checks actual cap and expiry before chat", async (t) => {
  const env = mock(t);
  const valid = env.data;
  for (const change of [
    { limit: null },
    { limit: 6 },
    { limit_reset: "daily" },
    { expires_at: null },
    { expires_at: new Date(0).toISOString() },
    { expires_at: new Date(Date.now() + 7200000).toISOString() },
  ]) {
    env.data = { ...valid, ...change };
    await assert.rejects(connect(), /Revoke/);
  }
  assert.ok(env.calls.every((call) => !call.url.endsWith("/chat/completions")));
});

test("OpenRouter sends only current text with fixed instructions and validates every intent", async (t) => {
  const env = mock(t);
  const session = await connect();
  const [model] = session.models;
  const reply = (text) => session.reply({ model, text, project: "private", history: ["private"] });
  await assert.rejects(session.reply({ model: "other", text: "hello" }));
  await assert.rejects(session.reply({ model, text: "hello", signal: AbortSignal.abort() }));
  assert.equal(env.calls.length, 2);
  assert.deepEqual(await reply("show my cast"), { type: "actors" });
  env.content = '{"type":"answer","answer":"No changes."}';
  assert.equal((await reply("do not add coins")).type, "answer");
  env.content = '{"type":"coin","points":4,"x":-100,"y":240}';
  assert.deepEqual(await reply("add one"), { type: "coin", points: 4, x: -100, y: 240 });
  const { options } = env.calls.at(-1);
  const body = JSON.parse(options.body);
  assert.equal(body.model, model);
  assert.equal(body.provider.allow_fallbacks, false);
  assert.deepEqual(body.provider.only, ["openai"]);
  assert.equal(body.messages[0].role, "system");
  assert.deepEqual(body.messages.slice(1), [{ role: "user", content: "add one" }]);
  assert.doesNotMatch(options.body, /private|secret|show my cast|do not add coins/);
  for (const { options } of env.calls) {
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    assert.equal(options.cache, "no-store");
    assert.equal(options.referrerPolicy, "no-referrer");
  }
  for (env.content of [
    "secret{",
    '{"type":"actors","extra":true}',
    '{"type":"coin","points":100}',
    '{"type":"coin","points":2.5}',
    '{"type":"coin","points":1,"x":451}',
    '{"type":"save"}',
  ])
    await assert.rejects(reply("bad"), /invalid/i);
  for (env.status of [402, 429, 0, 401])
    await assert.rejects(reply("error"), (error) => !error.message.includes("secret"));
  await assert.rejects(reply("again"), /Reconnect/);
});

test("OpenRouter clears the session on disconnect, pagehide and expiry", async (t) => {
  mock(t);
  for (const end of [
    (s) => s.disconnect(),
    () => window.dispatchEvent(new Event("pagehide")),
    () => {
      const now = Date.now();
      t.mock.method(Date, "now", () => now + 3600000);
    },
  ]) {
    const session = await connect();
    end(session);
    await assert.rejects(session.reply({ model: session.models[0], text: "hi" }), /Reconnect/);
  }
});

test("A different callback path cannot exchange a valid state, and cancellation closes the popup", async (t) => {
  const env = mock(t);
  const controller = new AbortController();
  const open = window.open;
  window.open = () => {
    const popup = open();
    const replace = popup.location.replace;
    popup.location.replace = function (url) {
      replace.call(this, url);
      this.href += "-wrong";
      setTimeout(() => controller.abort(), 10);
    };
    return popup;
  };
  await assert.rejects(connect(controller.signal), { name: "AbortError" });
  assert.equal(env.closed, 1);
  assert.equal(env.calls.length, 0);
});

test("each listed model sends only to the selected upstream without fallback", async (t) => {
  const env = mock(t);
  const session = await connect();
  const routes = {
    "openai/gpt-4o-mini": "openai",
    "anthropic/claude-haiku-4.5": "anthropic",
    "google/gemini-3-flash-preview": "google-vertex/global",
    "deepseek/deepseek-v4.1-flash-1214": "deepseek",
  };
  assert.deepEqual(session.models, Object.keys(routes));
  for (const model of session.models) {
    assert.ok(session.modelLabel(model));
    await session.reply({ model, text: "Who is here?" });
    const body = JSON.parse(env.calls.at(-1).options.body);
    assert.equal(body.model, model);
    assert.deepEqual(body.provider, { only: [routes[model]], allow_fallbacks: false });
  }
  session.disconnect();
});
