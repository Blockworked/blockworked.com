import test from "node:test";
import assert from "node:assert/strict";
import { providers, puterProvider } from "../public/ai-puter.js";
import { listen } from "../isolated-puter/bridge.js";

const policy = {
  reviewed: true,
  studio: "https://studio.example",
  bridge: "https://isolated.example",
};
const consent = { consent: true };
const prompt = { text: "add a coin", model: "gpt-4o-mini" };

function fakeWindow(origin) {
  const listeners = new Map();
  return {
    location: { origin },
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener: (name) => listeners.delete(name),
    emit: (name, event) => listeners.get(name)?.(event),
    listeners,
  };
}

function setup(t, chat = async () => ({ message: { content: '{"type":"coin","points":2}' } })) {
  const host = fakeWindow(policy.studio);
  const popup = fakeWindow(policy.bridge);
  const calls = [];
  Object.assign(host, {
    open(url) {
      popup.location.hash = new URL(url).hash;
      return popup;
    },
    setTimeout(fn) {
      host.timeout = fn;
    },
    clearTimeout() {
      delete host.timeout;
    },
    setInterval(fn) {
      host.tick = fn;
    },
    clearInterval() {
      delete host.tick;
    },
    postMessage(nonce, target) {
      assert.equal(target, policy.studio);
      host.hello = { data: nonce, source: popup, origin: policy.bridge };
    },
  });
  Object.assign(popup, {
    top: popup,
    opener: host,
    history: {
      replaceState() {
        popup.location.hash = "";
      },
    },
    close() {
      popup.closed = true;
      popup.port?.close();
    },
    postMessage(nonce, target, ports) {
      assert.equal(target, policy.bridge);
      popup.port = ports[0];
      popup.hello = { data: nonce, origin: policy.studio, source: host, ports };
    },
  });
  const provider = puterProvider(policy, host);
  const start = (signal) => {
    const connected = provider.connect(consent, signal);
    listen(popup, policy, async () => {
      assert.equal(popup.opener, null);
      assert.equal(popup.location.hash, "");
      return {
        auth: { isSignedIn: () => true },
        ai: {
          chat(...args) {
            calls.push(args);
            return chat();
          },
        },
      };
    });
    return connected;
  };
  async function connect() {
    const ready = start();
    host.emit("message", host.hello);
    await popup.emit("message", popup.hello);
    return ready;
  }
  t.after(() => host.emit("pagehide"));
  return { host, popup, provider, start, connect, calls };
}

test("default, unreviewed, insecure, wrong and same origins stay blocked", async (t) => {
  const { host, popup, provider } = setup(t);
  for (const item of [
    providers[0],
    ...[
      { reviewed: false },
      { bridge: policy.studio },
      { bridge: "http://example.com" },
      { studio: policy.studio + ".bad" },
      { bridge: policy.bridge + "/path" },
    ].map((change) => puterProvider({ ...policy, ...change }, host)),
  ]) {
    assert.equal(item.availability, "blocked");
    await assert.rejects(item.connect({ ...consent, ...policy }), /review/);
  }
  await assert.rejects(provider.connect({ consent: "true" }), /Confirm/);
  await assert.rejects(provider.connect(consent, AbortSignal.abort()), { name: "AbortError" });
  assert.equal(popup.location.hash, undefined);
  host.open = () => null;
  await assert.rejects(provider.connect(consent), /popup/);
});

test("both windows require exact origin, source and nonce before SDK access", async (t) => {
  const { start, host, popup } = setup(t);
  const ready = start();
  for (const target of [host, popup]) {
    for (const patch of [
      { source: {} },
      { origin: target.hello.origin + ".bad" },
      { data: "bad" },
    ]) {
      target.emit("message", { ...target.hello, ...patch });
      assert(target.listeners.has("message"));
    }
    await target.emit("message", target.hello);
    assert(!target.listeners.has("message"));
  }
  const session = await ready;
  session.disconnect();
  assert(popup.closed);
  assert.equal(host.listeners.size, 0);
  await assert.rejects(session.reply(prompt), /disconnected/);
});

test("only current prompt and fixed instructions reach the fake SDK", async (t) => {
  const { connect, calls, popup } = setup(t);
  const session = await connect();
  assert.deepEqual(session.models, [prompt.model]);
  await assert.rejects(session.reply({ ...prompt, text: "x".repeat(4001) }));
  await assert.rejects(session.reply({ ...prompt, model: "other" }));
  const first = session.reply({ ...prompt, project: "SECRET", history: "SECRET", key: "SECRET" });
  await assert.rejects(session.reply(prompt), /busy/);
  assert.deepEqual(await first, { type: "coin", points: 2 });
  const nonce = popup.hello.data;
  popup.port.postMessage({ nonce, id: 1, failed: true });
  popup.port.postMessage({ nonce: "wrong", id: 2, failed: true });
  await session.reply({ ...prompt, text: "next" });
  assert.equal(calls.length, 2);
  assert(!JSON.stringify(calls).includes("SECRET"));
  assert.deepEqual(calls[1][0], [calls[0][0][0], { role: "user", content: "next" }]);
  assert.equal(calls[1][1].model, prompt.model);
});

test("rejects malformed, oversized, out-of-bounds and privileged output", async (t) => {
  for (const content of [
    "bad",
    "x".repeat(4097),
    '{"type":"actors","apply":true}',
    '{"type":"coin","points":0}',
    '{"type":"coin","points":1.5}',
    '{"type":"coin","points":1,"y":241}',
    '{"type":"answer","answer":{}}',
  ]) {
    const { connect, popup } = setup(t, () => ({ message: { content } }));
    const session = await connect();
    await assert.rejects(session.reply(prompt), /failed/);
    assert(popup.closed);
  }
});

test("abort, timeout, page exit and popup closure tear down pending work", async (t) => {
  for (const phase of ["connect", "reply"]) {
    for (const action of ["abort", "timeout", "exit", "close"]) {
      const { host, popup, connect, start } = setup(t, () => new Promise(() => {}));
      const controller = new AbortController();
      const { signal } = controller;
      const pending =
        phase === "connect" ? start(signal) : (await connect()).reply({ ...prompt, signal });
      if (action === "abort") controller.abort();
      if (action === "timeout") host.timeout();
      if (action === "exit") host.emit("pagehide");
      if (action === "close") {
        popup.close();
        host.tick();
      }
      await assert.rejects(
        pending,
        action === "abort" ? { name: "AbortError" } : /timed out|disconnected/,
      );
      assert(popup.closed);
      assert.equal(host.listeners.size, 0);
      assert(!host.timeout && !host.tick);
    }
  }
});

test("isolated side drops extra fields, stale ids and invalid prompts before inference", async (t) => {
  const { connect, popup, calls } = setup(t);
  const session = await connect();
  const request = { nonce: popup.hello.data, id: 1, text: "hi" };
  for (const change of [
    { history: [] },
    { project: {} },
    { key: "SECRET" },
    { nonce: "" },
    { id: 2 },
    { text: "" },
    { text: "x".repeat(4001) },
  ]) {
    await popup.port.onmessage({ data: { ...request, ...change } });
  }
  assert.equal(calls.length, 0);
  await session.reply(prompt);
  await popup.port.onmessage({ data: request });
  assert.equal(calls.length, 1);
});
