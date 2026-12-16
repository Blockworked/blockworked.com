import test from "node:test";
import assert from "node:assert/strict";
import { launch } from "./studio-session.js";

test("Large guest drafts keep rapid edits across immediate reload, reject stale writers and shrink to localStorage", async (t) => {
  const { page, origin, ready } = await launch(t);
  page.setDefaultTimeout(30000);
  await page.goto(origin + "/studio?view=game");
  await ready();
  await page.evaluate(async () => {
    const { library, pack } = await import("/model-data.js");
    const workspace = window.loomWorkspace;
    const next = JSON.parse(workspace.read());
    const clips = library(next.project, true);
    for (let i = 0; i < 16; i++)
      clips["audio-" + i.toString(16).repeat(32)] = { name: "Clip" + i, audio: pack(new Int16Array(220500)) };
    next.project.name = "First";
    workspace.write(JSON.stringify(next));
    next.project.name = "Last";
    workspace.write(JSON.stringify(next));
    if (document.querySelector("#saved").textContent !== "Saving…") throw Error("Missing pending indicator");
    location.reload();
  });
  await page.getByText("Last", { exact: true }).waitFor();
  await ready();
  assert.ok(await page.evaluate(() => window.loomWorkspace.read().length > 13 * 1024 * 1024));
  await page.evaluate(async () => {
    const { openDraft } = await import("/draft-store.js");
    window.stale = await openDraft("blockloom.draft.v1", () => {});
  });
  const x = page.locator(".game-view:not([inert]) input[name=x]");
  await x.fill("17");
  await x.press("Enter");
  await page.locator("#saved").getByText("Saved in this browser").waitFor();
  await assert.rejects(
    page.evaluate(() => window.stale.write("surprise")),
    /Another tab/,
  );
  await page.goto(origin + "/code");
  await page.waitForURL(origin + "/studio?view=code");
  await ready();
  await page.locator("#game-tab").click();
  assert.equal(Number(await x.inputValue()), 17);
  const name = await page.evaluate(() => {
    const workspace = window.loomWorkspace;
    const next = JSON.parse(workspace.read());
    delete next.project.plugin_resources;
    workspace.write(JSON.stringify(next));
    return JSON.parse(localStorage.getItem("blockloom.draft.v1")).project.name;
  });
  assert.equal(name, "Last");
});

test("A failed large guest save leaves the prior revision intact and reports unsaved changes", async (t) => {
  const { origin, page, ready } = await launch(t);
  await page.goto(origin + "/studio?view=game");
  await ready();
  await page.evaluate(() => {
    const proto = IDBTransaction.prototype;
    window.commit = proto.commit;
    proto.commit = proto.abort;
    const w = window.loomWorkspace;
    const draft = JSON.parse(w.read());
    draft.project.name = "a".repeat(6 * 1024 * 1024);
    w.write(JSON.stringify(draft));
  });
  await page.locator("#saved").getByText("Unsaved changes").waitFor();
  await page
    .locator("#notice")
    .getByText(/Download your project/)
    .waitFor();
  await page.evaluate(() => {
    IDBTransaction.prototype.commit = window.commit;
    const stored = localStorage.getItem("blockloom.draft.v1");
    if (JSON.parse(stored).project.name !== "Untitled") throw Error("Overwrote the last draft");
    window.loomWorkspace.write(stored);
  });
  await page.locator("#saved").getByText("Saved in this browser").waitFor();
});
