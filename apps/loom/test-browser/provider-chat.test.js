import assert from "node:assert/strict";
import test from "node:test";
import { launch } from "./studio-session.js";
import { buildExample } from "../src/examples.js";
import starter from "../src/starter.json" with { type: "json" };

test("external providers stay absent without the Studio flag", async (t) => {
  const { origin, page, click, ready } = await launch(t);
  const imports = [];
  page.on("request", (request) => {
    if (/\/ai-(local|cloud|puter|openrouter)\.js/.test(request.url())) imports.push(request.url());
  });
  await page.goto(origin + "/studio?example=platformer&view=code");
  await ready();
  await click("Studio chat");
  assert.equal(await page.getByLabel("Provider", { exact: true }).inputValue(), "commands");
  assert.deepEqual(imports, []);
});

test("provider settings, switching, validation and consent stay separate from model input", async (t) => {
  const { origin, sessions, page, click, ready } = await launch(t, {
    browserAI: true,
    connectedAgents: true,
  });
  await page.context().addCookies([{ url: origin, name: "session", value: sessions.creator }]);
  await page.goto(origin);
  const { id } = await page.evaluate(
    async (project) => {
      const { api } = await import("/ui.js");
      await api("session");
      return api("projects", "POST", { project, title: "Private game", kind: "game" });
    },
    buildExample("platformer", starter),
  );
  await page.route(origin + "/ai-openrouter.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `export const providers = [{
      id: "openrouter", label: "Fake router", payer: "Your credits.", availability: "experimental",
      fields: [{key:"adult", type:"checkbox", label:"Adult consent"}],
      async connect(values, signal) {
        if (!navigator.userActivation.isActive || values.adult !== true) throw Error();
        window.connected = true;
        return { models: [], disconnect() { window.connected = false; },
          async reply(args) {
            window.lastInput = {...args, signal: args.signal instanceof AbortSignal};
            if (args.text === "malformed") return {type:"coin", points:1, apply:true};
            if (args.text === "failed") throw Error("secret error");
            if (args.text === "delayed") await new Promise(resolve => window.release = resolve);
            return {type:"coin", points:5, x:-355, y:-82};
          }
        }
      }
    }];`,
    }),
  );
  await page.addInitScript(() => {
    const real = window.fetch;
    window.calls = [];
    window.fetch = (url, init) => {
      if (!/^http:\/\/127\.0\.0\.1:(11434|1234)\//.test(url)) return real(url, init);
      window.calls.push({ url, key: init.headers.Authorization, body: init.body });
      return Promise.resolve(
        Response.json(
          url.endsWith("/api/tags")
            ? { models: [{ name: "one" }] }
            : url.endsWith("/models")
              ? { data: [{ id: "one" }, { id: "two" }] }
              : {
                  choices: [
                    { message: { content: JSON.stringify({ type: "answer", answer: "Local answer" }) } },
                  ],
                },
        ),
      );
    };
  });
  await page.goto(origin + "/studio?id=" + id + "&view=code");
  await ready();
  await click("Studio chat");
  const chat = page.locator("#studio-chat");
  const provider = chat.getByLabel("Provider", { exact: true });
  const message = chat.getByLabel("Message Studio");
  async function send(text) {
    await message.fill(text);
    await message.press("Enter");
  }
  await send("List actors");
  await chat.getByText(/84 actors/).waitFor();
  assert.equal(await provider.locator('option[value="puter"]').count(), 0);
  assert.equal(await chat.getByRole("button", { name: "Connect", exact: true }).count(), 0);
  await provider.selectOption("ollama");
  await click("Connect");
  assert.deepEqual(await page.evaluate(() => window.calls), []);
  await chat.getByRole("checkbox").check();
  await click("Connect");
  await chat.getByLabel("Model", { exact: true }).waitFor();
  await provider.selectOption("lm-studio");
  await chat.getByLabel(/API key/).fill("fake-tab-token");
  await chat.getByRole("checkbox").check();
  await click("Connect");
  await chat.getByLabel("Model", { exact: true }).selectOption("two");
  await send("Explain gravity");
  await chat.getByText("Local answer").waitFor();
  await click("Provider settings");
  await chat.getByText(/Disconnect to change/).waitFor();
  await provider.selectOption("openai-compatible");
  assert.equal(await chat.getByLabel(/API key/).inputValue(), "");
  await chat.getByLabel(/base URL/).fill("http://127.0.0.1:1234/v1");
  await chat.getByRole("checkbox").check();
  await click("Connect");
  await click("Disconnect");
  const calls = await page.evaluate(() => window.calls);
  assert.equal(calls.length, 4);
  assert.deepEqual(
    calls.map((c) => c.key),
    [undefined, "Bearer fake-tab-token", "Bearer fake-tab-token", undefined],
  );
  const body = JSON.parse(calls[2].body);
  assert.equal(body.model, "two");
  assert.deepEqual(body.messages.slice(1), [{ role: "user", content: "Explain gravity" }]);
  assert.doesNotMatch(calls[2].body, /Private game|Player|List actors|fake-tab-token/);
  assert.equal(
    await page.evaluate(() =>
      JSON.stringify([localStorage, sessionStorage, location.href, document.body.innerText]).includes(
        "fake-tab-token",
      ),
    ),
    false,
  );
  await provider.selectOption("openrouter");
  await chat.getByText("Your credits.").waitFor();
  await chat.getByLabel("Adult consent").check();
  await click("Connect");
  await chat.getByLabel("Model ID").fill("manual");
  await send("malformed");
  await chat.getByText(/Invalid model reply/).waitFor();
  await send("failed");
  await chat.getByText(/Model request failed/).waitFor();
  assert.doesNotMatch(await chat.innerText(), /secret error/);
  await send("delayed");
  await page.waitForFunction(() => !!window.release);
  await provider.selectOption("commands");
  await page.evaluate(() => window.release());
  assert.equal(await page.evaluate(() => window.connected), false);
  await chat.getByText("Local answer").waitFor();
  await provider.selectOption("openrouter");
  await chat.getByLabel("Adult consent").check();
  await click("Connect");
  await chat.getByLabel("Model ID").fill("manual");
  await send("Can you put a five-point coin there?");
  await chat.getByText(/Connect Studio chat to Private game/).waitFor();
  assert.deepEqual(await page.evaluate(() => window.lastInput), {
    text: "Can you put a five-point coin there?",
    model: "manual",
    signal: true,
  });
  await click("Cancel");
  await chat.getByText(/Cancelled/).waitFor();
  const read = () => page.evaluate(() => window.loomWorkspace.read());
  const before = await read();
  await send("Can you put a five-point coin there?");
  await click("Allow for 15 minutes");
  await page.locator("#agents").getByText("Chat Score 0", { exact: true }).waitFor({ timeout: 15000 });
  assert.equal((await read()) === before, true);
  await page.reload();
  await ready();
  await click("Studio chat");
  await provider.locator('option[value="openrouter"]').waitFor({ state: "attached" });
  assert.equal(await provider.inputValue(), "commands");
});

test("guests can configure local models but cannot start OpenRouter authorization", async (t) => {
  const { origin, page, click, ready } = await launch(t, { browserAI: true });
  await page.addInitScript(() => {
    window.popups = 0;
    window.open = () => {
      window.popups++;
      return null;
    };
  });
  await page.goto(origin + "/studio?example=platformer&view=code");
  await ready();
  await click("Studio chat");
  const chat = page.locator("#studio-chat");
  await page.setViewportSize({ width: 360, height: 640 });
  const picker = chat.getByLabel("Provider", { exact: true });
  await picker.selectOption("openrouter");
  await chat.getByText(/Sign in, save to your account and open that project to use OpenRouter/).waitFor();
  assert.equal(await chat.getByRole("checkbox").count(), 0);
  assert.equal(await chat.getByRole("button", { name: "Connect", exact: true }).count(), 0);
  await chat.getByLabel("Message Studio").fill("Explain gravity");
  await click("Send");
  await chat.getByText("Choose an available provider.").waitFor();
  assert.equal(await page.evaluate(() => window.popups), 0);
  assert.equal(
    await picker.locator('option[value="gemini"], option[value="puter"],option[value="chatgpt"]').count(),
    0,
  );
  await picker.selectOption("lm-studio");
  assert.ok(
    await chat.evaluate(
      (el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth,
    ),
  );
  await chat.getByRole("checkbox").waitFor();
  await chat.getByRole("button", { name: "Connect", exact: true }).waitFor();
});

test("direct Claude uses only Anthropic and forgets the API key on close", async (t) => {
  const { origin, sessions, page, click, ready } = await launch(t, {
    browserAI: true,
    connectedAgents: true,
  });
  const requests = [];
  await page.context().route("**/*", (route) => {
    const r = route.request();
    if (new URL(r.url()).origin === origin) return route.continue();
    requests.push(r);
    return route.fulfill({
      headers: { "access-control-allow-origin": origin },
      json: {
        stop_reason: "end_turn",
        content: [{ type: "text", text: JSON.stringify({ type: "answer", answer: "Direct reply" }) }],
      },
    });
  });
  await page.context().addCookies([{ url: origin, name: "session", value: sessions.creator }]);
  await page.goto(origin);
  const { id } = await page.evaluate(async () => {
    const { api } = await import("/ui.js");
    await api("session");
    return api("projects", "POST", {
      project: await api("examples/platformer"),
      kind: "game",
      title: "Private game",
    });
  });
  await page.goto(origin + "/studio?id=" + id + "&view=code");
  await ready();
  await click("Studio chat");
  const chat = page.locator("#studio-chat");
  const picker = chat.getByLabel("Provider", { exact: true });
  await picker.selectOption("claude");
  const key = "sk-ant-api-fake-browser-key";
  await chat.getByLabel("Your Anthropic API key").fill(key);
  await chat.getByRole("checkbox").check();
  await click("Connect");
  await chat.getByLabel("Model", { exact: true }).waitFor();
  assert.equal(requests.length, 0);
  await chat.getByLabel("Message Studio").fill("Explain gravity");
  await click("Send");
  await chat.getByText("Direct reply").waitFor();
  assert.deepEqual(
    requests.map((r) => r.url()),
    ["https://api.anthropic.com/v1/messages"],
  );
  assert.equal(requests[0].headers()["x-api-key"], key);
  assert.doesNotMatch(requests[0].postData(), /Private game|sk-ant-api/);
  await click("Close");
  await page.waitForFunction(() => document.querySelector("#studio-chat select").value === "commands");
  await click("Studio chat");
  await picker.selectOption("claude");
  assert.equal(await chat.getByLabel("Your Anthropic API key").inputValue(), "");
});
