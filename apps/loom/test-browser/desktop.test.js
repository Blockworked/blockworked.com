import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import test from "node:test";
import { launch } from "./studio-session.js";

test("desktop consent posts from Loom and returns to the loopback listener", async (t) => {
  const { origin, page, sessions } = await launch(t, { desktopPublish: true });
  await page.context().addCookies([{ url: origin, name: "session", value: sessions.creator }]);
  const server = createServer((req, res) => {
    res.setHeader("Content-Type", "text/plain");
    res.end("Return to Blockloom");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const redirect_uri = "http://127.0.0.1:" + server.address().port + "/callback";
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const auth =
    origin +
    "/authorize?" +
    new URLSearchParams({
      client_id: "loom-desktop",
      resource: origin + "/api",
      scope: "loom:drafts loom:submissions",
      redirect_uri,
      state,
      response_type: "code",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      label: "Browser test",
    });
  for (const name of ["Cancel", "Allow"]) {
    await page.goto(auth);
    await page.getByRole("button", { name }).click();
    await page.waitForURL(redirect_uri + "?**");
    const query = new URL(page.url()).searchParams;
    assert.equal(query.get("state"), state);
    if (name === "Cancel") assert.equal(query.get("error"), "access_denied");
    else assert.match(query.get("code"), /^[\w-]{43}$/);
  }
});
