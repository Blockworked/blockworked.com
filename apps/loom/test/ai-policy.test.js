import assert from "node:assert/strict";
import test from "node:test";
import { local } from "../scripts/local.js";
import worker from "../src/index.js";

const canary = "https://loom.canary.blockworked.com";
const loopback = "http://127.0.0.1:8796";
const documentHeaders = { "Sec-Fetch-Dest": "document" };
const marker = '<meta name="loom-browser-ai" content="1">';
const paths = [
  "https://api.anthropic.com/v1/messages",
  "https://openrouter.ai/api/v1/auth/keys",
  "https://openrouter.ai/api/v1/key",
  "https://openrouter.ai/api/v1/chat/completions",
  "http://127.0.0.1:11434/api/tags",
  "http://127.0.0.1:11434/api/chat",
  "http://127.0.0.1:1234/v1/models",
  "http://127.0.0.1:1234/v1/chat/completions",
];

test("only an explicitly enabled, matching site can request the Studio rewrite", async () => {
  for (const [site, flag, origin = site] of [
    [canary, undefined],
    [canary, "true"],
    [canary, "local"],
    [loopback, "1"],
    [canary, "1", "https://loom.blockworked.com"],
    ["https://loom.blockworked.com", "1", canary],
    ["https://loom.blockworked.com", "1"],
    [canary + ".example.org", "1"],
    [canary + ":8443", "1"],
    [canary.replace("https:", "http:"), "1"],
    ["http://localhost:8796", "local"],
    ["http://127.0.0.1.example.org:8796", "local"],
    [loopback, "local", "http://127.0.0.1:8797"],
  ]) {
    const asset = new Response("<title>Studio</title>", {
      headers: {
        "Content-Type": "text/html",
        "Content-Security-Policy": "default-src 'none'; connect-src 'self';",
      },
    });
    const request = new Request(origin + "/studio?browserAI=1", { headers: documentHeaders });
    const result = await worker.fetch(request, {
      SITE_URL: site,
      LOOM_BROWSER_AI: flag,
      ASSETS: { fetch: () => asset },
    });
    assert.equal(result, asset, [origin, site, flag].join(" "));
  }
});

test("canary re-fetches the document and fails closed on unexpected assets", async () => {
  for (const [status, type, policy] of [
    [200, "text/html", "default-src 'none'; connect-src 'none';"],
    [200, "text/javascript", "default-src 'none'; connect-src 'self';"],
    [404, "text/html", "default-src 'none'; connect-src 'self';"],
  ]) {
    const asset = new Response("<title>Studio</title>", {
      status,
      headers: {
        "Content-Type": type,
        "Content-Security-Policy": policy,
      },
    });
    const request = new Request(canary + "/studio", {
      headers: { ...documentHeaders, "If-None-Match": '"strict"' },
    });
    const result = await worker.fetch(request, {
      SITE_URL: canary,
      LOOM_BROWSER_AI: "1",
      ASSETS: {
        fetch(req) {
          assert.equal(req.headers.has("If-None-Match"), false);
          return asset;
        },
      },
    });
    assert.equal(result, asset);
  }
});

test("disposable Worker only changes connect-src on opted-in top-level Studio HTML", async (t) => {
  const strict = await local();
  t.after(strict.close);
  const enabled = await local(0, { browserAI: true });
  t.after(enabled.close);
  const get = ({ mf, origin }, path, headers = documentHeaders) =>
    mf.dispatchFetch(origin + path, { headers, redirect: "manual" });
  const csp = (r) => r.headers.get("Content-Security-Policy");
  const original = await get(strict, "/studio?browserAI=1");
  assert.equal(original.status, 200);
  assert.match(csp(original), /; connect-src 'self';/);
  const html = await original.text();
  assert.ok(!html.includes(marker));
  const page = await get(enabled, "/studio?id=project&endpoint=https://example.org", {
    ...documentHeaders,
    "If-None-Match": original.headers.get("etag") ?? "*",
  });
  assert.equal(page.status, 200);
  assert.equal(
    csp(page),
    csp(original).replace("connect-src 'self';", "connect-src 'self' " + paths.join(" ") + ";"),
  );
  assert.equal(page.headers.get("Referrer-Policy"), "no-referrer");
  assert.equal(page.headers.get("Cache-Control"), "no-store");
  assert.equal(page.headers.get("etag"), null);
  assert.equal(await page.text(), html.replace("<title>", marker + "<title>"));

  for (const dest of ["iframe", "frame", "empty", "worker", ""]) {
    const response = await get(enabled, "/studio", dest ? { "Sec-Fetch-Dest": dest } : {});
    assert.equal(csp(response), csp(original));
    assert.equal(await response.text(), html);
  }
  for (const path of [
    "/",
    "/community",
    "/code",
    "/studio.html",
    "/studio/",
    "/openrouter-callback",
    "/player-frame",
    "/player-frame.html",
    "/player-worker.js",
    "/image-worker.js",
    "/shader-worker.js",
    "/studio.js",
    "/ai-providers.js",
    "/api/session",
  ]) {
    const before = await get(strict, path);
    const after = await get(enabled, path);
    assert.equal(after.status, before.status, path);
    assert.equal(csp(after), csp(before), path);
    if (path === "/openrouter-callback") {
      assert.equal(after.status, 200);
      assert.equal(csp(after), csp(original));
      assert.equal(after.headers.get("Referrer-Policy"), "no-referrer");
      assert.equal(after.headers.get("Cross-Origin-Opener-Policy"), null);
    }
    if (path === "/player-frame") assert.match(csp(after), /connect-src 'none';/);
    assert.ok(!(await after.text()).includes(marker), path);
    await before.body?.cancel();
  }
});
