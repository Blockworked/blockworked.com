import assert from "node:assert/strict";
import test from "node:test";
import { begin } from "../scripts/agent-client.mjs";
import { buildExample } from "../src/examples.js";
import starter from "../src/starter.json" with { type: "json" };
import { library } from "../public/model-data.js";
import { packImage } from "../public/image-codec.js";
import { launch } from "./studio-session.js";

// Drive the registered local client. Intercept the callback before it leaves the browser.
async function connect(page, origin, id) {
  const resource = origin + "/mcp";
  const flow = begin(origin, id);
  await page.goto(flow.url);
  let redirect;
  await page.route(origin + "/authorize?**", async (route) => {
    redirect = await route.fetch({ maxRedirects: 0 });
    await route.fulfill({ contentType: "text/html", body: "Connected" });
  });
  await page.getByRole("button", { name: "Allow" }).click();
  assert.equal(redirect.status(), 303);
  const response = await fetch(origin + "/token", {
    method: "POST",
    body: new URLSearchParams(flow.exchange(redirect.headers().location)),
  });
  assert.equal(response.status, 200);
  const { access_token } = await response.json();
  return async (name, args) => {
    const response = await fetch(resource, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + access_token },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: crypto.randomUUID(),
        method: "tools/call",
        params: { name, arguments: args },
      }),
    });
    assert.equal(response.status, 200);
    const { result, error } = await response.json();
    assert.equal(error, undefined);
    return result.structuredContent;
  };
}

test("Connected agents preview, apply, undo, save and revoke in account Studio", async (t) => {
  let conflictUrl;
  const { origin, sessions, db, page, click, ready } = await launch(t, {
    connectedAgents: true,
    expectedConsoleError: (m) => conflictUrl && m.location().url === conflictUrl && m.text().includes("409"),
  });
  await page.context().addCookies([{ url: origin, name: "session", value: sessions.creator }]);
  await page.goto(origin);
  const project = buildExample("platformer", starter);
  const image = "image-" + "b".repeat(32);
  const pixels = packImage(new Uint8Array([255, 0, 0, 255]), 1, 1);
  library(project, true)[image] = {
    name: "Signal",
    width: 1,
    height: 1,
    pixels,
  };
  const { id, revision } = await page.evaluate(async (project) => {
    const { api } = await import("/ui.js");
    await api("session");
    return api("projects", "POST", {
      project,
      title: "Collectibles",
      kind: "game",
    });
  }, project);
  const call = await connect(page, origin, id);
  const proposal = {
    version: 1,
    projectId: id,
    baseRevision: revision,
    recipe: "add-collectible",
    args: {
      player: "Player",
      name: "Test Coin",
      counter: "Test Score",
      points: 1,
      x: -355,
      y: -82,
    },
  };

  const row = () => db.prepare("SELECT revision, object_key FROM drafts WHERE id=?").bind(id).first();
  const saved = await row();
  const { candidateId: key } = await call("stage_candidate", proposal);
  const { url } = await call("preview_candidate", { projectId: id, candidateId: key });
  assert.equal(url, origin + "/studio?id=" + id + "&candidate=" + key);
  await page.goto(url);
  await ready();
  const read = () => page.evaluate(() => window.loomWorkspace.read());
  const before = await read();
  const dialog = page.locator("#agents");
  const score = (n) => dialog.getByText("Test Score " + n, { exact: true });
  await score(0).waitFor({ timeout: 20000 });
  assert.equal(await dialog.locator("iframe").getAttribute("sandbox"), "allow-scripts");
  await dialog.getByLabel("Playing project").focus();
  await page.keyboard.down("ArrowRight");
  await score(1).waitFor();
  await page.keyboard.up("ArrowRight");
  assert.equal((await read()) === before, true);
  assert.deepEqual(await row(), saved);

  // Even a different valid proposal must not replace the one we played.
  const replace = (value) =>
    db.prepare("UPDATE agent_candidates SET proposal=? WHERE id=?").bind(JSON.stringify(value), key).run();
  await replace({ ...proposal, args: { ...proposal.args, points: 2 } });
  await click("Apply to editor");
  await dialog.getByText(/proposal changed/).waitFor();
  assert.equal((await read()) === before, true);
  await replace(proposal);
  await click("Back to connections");
  await click("Review");
  await score(0).waitFor();
  await click("Apply to editor");
  await dialog.waitFor({ state: "hidden" });
  const applied = await read();
  const result = JSON.parse(applied);
  assert.equal(result.selected_actor, JSON.parse(before).selected_actor);
  assert.deepEqual(library(result.project)[image].pixels, pixels);
  assert.deepEqual(
    result.project.actors.slice(-2).map((a) => a.name),
    ["Test Coin", "Test Score display"],
  );
  assert.deepEqual(await row(), saved);
  await click("Connected agents");
  await click("Review");
  await dialog.getByText(/Unsaved changes/).waitFor();
  await click("Close");
  await click("Undo");
  assert.equal((await read()) === before, true);
  await page.locator('#actions button[aria-label="Undo"]:disabled').waitFor();
  await click("Redo");
  assert.equal((await read()) === applied, true);
  await click("Save");
  await page.getByText("Saved to account").waitFor();
  assert.equal((await row()).revision, revision + 1);
  await page.goto(origin + "/studio?id=" + id + "&view=code");
  await ready();
  assert.deepEqual(JSON.parse(await read()), result);

  // Revert the recipe through an explicit account save so it can be proposed again.
  const saveElsewhere = () =>
    page.evaluate(
      async ({ id, project }) => {
        const { api } = await import("/ui.js");
        const { revision } = await api("projects/" + id);
        return api("projects/" + id, "PUT", { revision, project, title: "Other tab", kind: "game" });
      },
      { id, project },
    );
  const reverted = await saveElsewhere();
  const other = await call("stage_candidate", { ...proposal, baseRevision: reverted.revision });
  const link = await call("preview_candidate", { projectId: id, candidateId: other.candidateId });
  await page.goto(link.url);
  await ready();
  await score(0).waitFor();
  const unchanged = await read();
  const winner = await saveElsewhere();
  conflictUrl = origin + "/api/projects/" + id + "/agents/" + other.candidateId;
  const conflict = page.waitForResponse((r) => r.url() === conflictUrl && r.status() === 409);
  await click("Apply to editor");
  await conflict;
  await dialog.getByText(/Access unavailable/).waitFor();
  assert.equal((await read()) === unchanged, true);
  assert.equal((await row()).revision, winner.revision);
  // Keep the same grant open in another tab while the first tab revokes it.
  const pending = await call("stage_candidate", { ...proposal, baseRevision: winner.revision });
  const next = await call("preview_candidate", { projectId: id, candidateId: pending.candidateId });
  const second = await page.context().newPage();
  second.setDefaultTimeout(15000);
  await second.goto(next.url);
  await second.locator("#agents").getByText("Test Score 0", { exact: true }).waitFor();
  const pendingDraft = await second.evaluate(() => window.loomWorkspace.read());
  await click("Back to connections");
  await click("Revoke");
  await dialog.getByText("No agents have access.").waitFor();
  await click("Close");
  const revokedUrl = origin + "/api/projects/" + id + "/agents/" + pending.candidateId;
  const denied = second.waitForResponse((r) => r.url() === revokedUrl && r.status() === 404);
  await second.getByRole("button", { name: "Apply to editor" }).click();
  await denied;
  await second
    .locator("#agents")
    .getByText(/Access unavailable/)
    .waitFor();
  assert.equal((await second.evaluate(() => window.loomWorkspace.read())) === pendingDraft, true);
  assert.equal((await row()).revision, winner.revision);
  await second.close();
});

test("Studio hides agent controls for a disabled Worker even with a candidate link", async (t) => {
  const { origin, sessions, page, ready } = await launch(t);
  await page.context().addCookies([{ url: origin, name: "session", value: sessions.creator }]);
  await page.goto(origin);
  const { id } = await page.evaluate(async () => {
    const { api } = await import("/ui.js");
    await api("session");
    return api("projects", "POST", { project: await api("starter"), kind: "game", title: "Private" });
  });
  const probes = [];
  page.on("request", (r) => {
    if (r.url().includes("/agents")) probes.push(r.url());
  });
  await page.goto(origin + "/studio?id=" + id + "&candidate=" + crypto.randomUUID() + "&view=code");
  await ready();
  assert.equal(await page.getByRole("button", { name: "Connected agents" }).count(), 0);
  assert.deepEqual(probes, []);
});

test("Studio chat consents inline, stages via MCP and keeps Apply undoable", async (t) => {
  const { origin, sessions, db, page, click, ready } = await launch(t, { connectedAgents: true });
  await page.context().addCookies([{ url: origin, name: "session", value: sessions.creator }]);
  await page.goto(origin);
  const { id } = await page.evaluate(
    async (project) => {
      const { api } = await import("/ui.js");
      await api("session");
      return api("projects", "POST", { project, title: "Chat game", kind: "game" });
    },
    buildExample("platformer", starter),
  );
  await page.goto(origin + "/studio?id=" + id + "&view=code");
  await ready();
  const read = () => page.evaluate(() => window.loomWorkspace.read());
  const before = await read();
  const requests = [];
  page.on("request", (r) => requests.push([r.url(), r.postData()]));
  await click("Studio chat");
  const chat = page.locator("#studio-chat");
  const send = async (text) => {
    const input = chat.getByRole("textbox");
    await input.fill(text);
    await input.press("Enter");
  };
  await send("List actors");
  await chat.getByText(/84 actors/).waitFor();
  const prompt = "Add a coin worth 5 points at -355, -82";
  await send(prompt);
  await chat.getByRole("button", { name: "Cancel" }).click();
  await chat.getByText(/Cancelled/).waitFor();
  assert.equal(await db.prepare("SELECT count(*) FROM agent_grants").first("count(*)"), 0);
  await send(prompt);
  await click("Allow for 15 minutes");
  const dialog = page.locator("#agents");
  await dialog.getByText("Chat Score 0", { exact: true }).waitFor({ timeout: 15000 });
  await dialog.getByLabel("Playing project").focus();
  await page.keyboard.down("ArrowRight");
  await dialog.getByText("Chat Score 5", { exact: true }).waitFor();
  await page.keyboard.up("ArrowRight");
  assert.equal((await read()) === before, true);
  assert.ok(
    requests.every(
      ([url, body]) => (url.startsWith(origin + "/") || url.startsWith("blob:")) && !body?.includes(prompt),
    ),
  );
  assert.ok(requests.some(([url]) => url === origin + "/token"));
  assert.deepEqual(
    requests
      .filter(([url]) => url === origin + "/mcp")
      .map(([, body]) => JSON.parse(body).params?.name)
      .filter(Boolean),
    ["get_project", "stage_candidate", "preview_candidate"],
  );
  await click("Apply to editor");
  await dialog.waitFor({ state: "hidden" });
  assert.equal(JSON.parse(await read()).project.actors.at(-2).name, "Chat Coin");
  await click("Undo");
  assert.equal((await read()) === before, true);
  await click("Connected agents");
  await dialog
    .getByText(/Studio chat/)
    .first()
    .waitFor();
  await click("Revoke");
  await dialog.getByRole("button", { name: "Revoke" }).waitFor({ state: "hidden" });
});

test("Guest chat lists actors and can opt into a browser model without a grant", async (t) => {
  const { origin, page, click, ready } = await launch(t);
  await page.addInitScript(() => {
    Object.defineProperty(window, "LanguageModel", {
      value: {
        availability: async () => "available",
        create: async () => ({
          destroy() {},
          async prompt(messages) {
            if (messages[0].content.includes("Player")) throw Error("Project data included");
            return JSON.stringify({ type: "answer", answer: "Test browser reply", points: 0 });
          },
        }),
      },
    });
  });
  await page.goto(origin + "/studio?example=platformer&view=code");
  await ready();
  await click("Studio chat");
  const chat = page.locator("#studio-chat");
  await click("List actors");
  await click("Send");
  await chat.getByText(/84 actors/).waitFor();
  await click("Add a coin worth 5 points");
  await click("Send");
  await chat.getByText(/Open a project saved/).waitFor();
  await click("Use on-device AI");
  await chat.getByRole("textbox").fill("What is a loop?");
  await click("Send");
  await chat.getByText("Test browser reply").waitFor();
});

test("T3 Code connector uses consent, private review and revocation over stdio", async (t) => {
  const { spawn } = await import("node:child_process");
  const { createInterface } = await import("node:readline");
  const { origin, sessions, page, ready, click } = await launch(t, { connectedAgents: true });
  await page.context().addCookies(
    ["/authorize", "/api"].map((path) => ({
      domain: "127.0.0.1",
      path,
      name: "session",
      value: sessions.creator,
      httpOnly: true,
    })),
  );
  await page.goto(origin);
  const { id } = await page.evaluate(
    async (project) => {
      const { api } = await import("/ui.js");
      await api("session");
      return api("projects", "POST", { project, title: "T3 test", kind: "game" });
    },
    buildExample("platformer", starter),
  );
  await page.goto(origin + "/studio?id=" + id + "&view=code");
  await ready();
  await click("Connected agents");
  await page.setViewportSize({ width: 360, height: 640 });
  await page.getByText("Use T3 Code instead (optional)", { exact: true }).click();
  await page.getByText("Read setup prompt", { exact: true }).click();
  const panel = page.locator(".agent-setup");
  assert.ok(
    await page
      .locator("#agents")
      .evaluate((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth),
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  assert.ok((await panel.locator("code").innerText()).includes(id));
  const link = await panel.locator("a").getAttribute("href");
  const file = await page.request.get(origin + link);
  assert.equal(file.status(), 200);
  const { readFileSync } = await import("node:fs");
  assert.equal(
    (await file.text()) === readFileSync(new URL("../public/loom-mcp.mjs", import.meta.url), "utf8"),
    true,
  );
  await click("Open Chat");
  await page.locator("#studio-chat").waitFor();
  await click("Close");
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      'import {serve} from "./public/loom-mcp.mjs"; await serve(process.argv[1],process.argv[2]);',
      origin,
      id,
    ],
    { stdio: ["pipe", "pipe", "inherit"] },
  );
  t.after(() => child.kill());
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let seq = 0;
  async function rpc(method, params) {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: ++seq, method, params }) + "\n");
    const response = JSON.parse((await lines.next()).value);
    assert.equal(response.id, seq);
    return response.result;
  }
  const call = (name, args = {}) => rpc("tools/call", { name, arguments: args });
  const data = (r) => JSON.parse(r.content[0].text);
  assert.equal((await rpc("initialize", { protocolVersion: "2025-06-18" })).protocolVersion, "2025-06-18");
  assert.deepEqual(
    (await rpc("tools/list")).tools.map((t) => t.name),
    ["connect", "get_project", "propose_coin"],
  );
  assert.equal((await call("get_project")).isError, true);
  const consent = (await call("connect")).content[0].text.split("\n").at(-1);
  assert.equal(new URL(consent).searchParams.get("project_id"), id);
  const auth = await page.context().newPage();
  await auth.goto(consent);
  await auth.getByRole("button", { name: "Allow" }).click();
  await auth.getByText(/Consent received/).waitFor();
  let project = await call("get_project");
  for (let i = 0; i < 30 && project.isError; i++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    project = await call("get_project");
  }
  assert.equal(data(project).projectId, id);
  const proposal = data(
    await call("propose_coin", { revision: data(project).revision, points: 7, x: -355, y: -82 }),
  );
  assert.ok(proposal.url.startsWith(origin + "/studio?id=" + id + "&candidate="));
  await click("Connected agents");
  await click("Review");
  await page.getByText("Agent Score 0", { exact: true }).waitFor();
  await click("Back");
  await click("Revoke");
  await page.getByText("No agents have access.").waitFor();
  assert.equal((await call("get_project")).isError, true);
});
