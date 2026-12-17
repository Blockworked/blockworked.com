import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { launch } from "./studio-session.js";

test("Studio uses the same popup for PKCE and scrubs the callback", async (t) => {
  const { page, origin, ready, sessions, click } = await launch(t, {
    browserAI: true,
    connectedAgents: true,
  });
  const context = page.context();
  const calls = [];
  // No network access outside the local Worker, including the popup's first request.
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === origin) return route.continue();
    if (url.origin !== "https://openrouter.ai") return route.abort();
    if (url.pathname === "/auth")
      return route.fulfill({ contentType: "text/html", body: "Mock authorization" });
    calls.push(request);
    const responses = {
      "/api/v1/auth/keys": { key: "mock-spendable" },
      "/api/v1/key": { data: { limit: 5, expires_at: new Date(Date.now() + 3500000).toISOString() } },
      "/api/v1/chat/completions": {
        choices: [{ finish_reason: "stop", message: { content: '{"type":"actors"}' } }],
      },
    };
    return route.fulfill({
      headers: { "access-control-allow-origin": origin },
      json: responses[url.pathname],
    });
  });
  await context.addCookies([{ url: origin, name: "session", value: sessions.creator }]);
  await page.goto(origin);
  const { id } = await page.evaluate(async () => {
    const { api } = await import("/ui.js");
    await api("session");
    return api("projects", "POST", {
      project: await api("examples/platformer"),
      kind: "game",
      title: "Test game",
    });
  });
  await page.goto(origin + "/studio?id=" + id + "&view=code");
  await ready();
  await click("Studio chat");
  const chat = page.locator("#studio-chat");
  await chat.getByLabel("Provider", { exact: true }).selectOption("openrouter");
  await chat.getByRole("checkbox").check();
  const opened = context.waitForEvent("page", { timeout: 6000 });
  await click("Connect");
  const popup = await opened;
  popup.setDefaultTimeout(5000);
  await popup.waitForURL("https://openrouter.ai/auth?**");
  assert.equal(await popup.evaluate(() => opener === null), true);
  const params = new URL(popup.url()).searchParams;
  assert.equal(params.get("callback_url"), origin + "/openrouter-callback");
  assert.equal(params.get("limit"), "5");
  assert.equal(params.get("expiration"), "1-hour");
  assert.equal(params.get("code_challenge_method"), "S256");
  assert.match(params.get("state"), /^[\w-]{43}$/);
  const query = "?code=sample&state=" + params.get("state");
  const other = await context.newPage();
  await other.goto(params.get("callback_url") + query);
  assert.equal(other.url(), params.get("callback_url"));
  await other.close();
  assert.equal(calls.length, 0);
  await popup.evaluate((url) => location.replace(url), params.get("callback_url") + query);
  const models = chat.getByLabel("Model", { exact: true });
  await models.waitFor();
  assert.equal(await models.locator("option").count(), 4);
  await models.selectOption("anthropic/claude-haiku-4.5");
  await chat.getByLabel("Message Studio").fill("Who is here?");
  await click("Send");
  await chat.getByText(/84 actors/).waitFor();
  assert.equal(calls[2].postDataJSON().model, "anthropic/claude-haiku-4.5");
  assert.deepEqual(calls[2].postDataJSON().provider.only, ["anthropic"]);
  await click("Disconnect");
  assert.equal(popup.isClosed(), true);
  assert.deepEqual(
    calls.map((r) => r.method()),
    ["POST", "GET", "POST"],
  );
  const exchange = calls[0].postDataJSON();
  assert.equal(exchange.code, "sample");
  assert.equal(
    createHash("sha256").update(exchange.code_verifier).digest("base64url"),
    params.get("code_challenge"),
  );
  assert.equal(calls[1].headers().authorization, "Bearer mock-spendable");
  assert.equal(calls[2].headers().authorization, "Bearer mock-spendable");
  assert.equal(calls[2].headers().referer, undefined);
  assert.doesNotMatch(
    await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, document.cookie, location.href])),
    /mock-spendable/,
  );
});
