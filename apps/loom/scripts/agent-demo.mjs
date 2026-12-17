// A new local identity, database, bucket and browser profile for each run.
import { chromium } from "playwright";
import { once } from "node:events";
import { local } from "./local.js";
import { run } from "./agent-client.mjs";

if (process.env.LOOM_CONNECTED_AGENTS !== "1") throw Error("Set LOOM_CONNECTED_AGENTS=1 to run this demo.");
const smoke = process.argv.includes("--smoke");
const { origin, sessions, close } = await local(0, { connectedAgents: true });
let browser;
try {
  browser = await chromium.launch({
    headless: smoke,
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  const context = await browser.newContext();
  // Scope the disposable cookie away from the loopback client's callback.
  await context.addCookies(
    ["/api", "/authorize"].map((path) => ({
      domain: "127.0.0.1",
      path,
      name: "session",
      value: sessions.creator,
      httpOnly: true,
    })),
  );
  const api = async (path, options) => {
    const response = await context.request.fetch(origin + "/api/" + path, options);
    if (!response.ok()) throw Error("Loom demo request failed with status " + response.status());
    return response.json();
  };
  const { csrf } = await api("session");
  const project = await api("examples/platformer");
  const { id } = await api("projects", {
    method: "POST",
    headers: { Origin: origin, "X-Loom-CSRF": csrf },
    data: { title: "Local platformer", project, kind: "game" },
  });
  const page = await context.newPage();
  const review = await run(origin, id, async (url) => {
    await page.goto(url);
    if (smoke) await page.getByRole("button", { name: "Allow" }).click();
  });
  const link = new URL(review);
  if (link.origin !== origin || link.pathname !== "/studio" || link.searchParams.get("id") !== id)
    throw Error("Unexpected review link.");
  const candidate = await api("projects/" + id + "/agents/" + link.searchParams.get("candidate"));
  if (candidate.proposal.projectId !== id || candidate.proposal.baseRevision !== 1)
    throw Error("Incorrect proposal.");
  if (smoke) console.log("Consent, callback, token exchange, MCP and creator retrieval passed.");
  else {
    await page.goto(review);
    console.log("Close the browser to discard this demo.");
    if (browser.isConnected()) await once(browser, "disconnected");
  }
} finally {
  await browser?.close();
  await close();
}
