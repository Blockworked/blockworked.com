import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { local } from "../scripts/local.js";

test("Games publish immediately and apps wait for review across separate sessions", async (t) => {
  const { origin, sessions, close } = await local();
  t.after(close);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--disable-webgpu"],
  });
  t.after(() => browser.close());
  const errors = [];
  async function visit(who) {
    const page = await browser.newPage({ viewport: { width: 1120, height: 812 }, colorScheme: "dark" });
    page.setDefaultTimeout(12000);
    page.on("pageerror", (e) => errors.push(e.message));
    if (who) await page.context().addCookies([{ url: origin, name: "session", value: sessions[who] }]);
    await page.goto(origin);
    await page.getByText("Starter projects", { exact: true }).waitFor();
    return page;
  }
  const click = (page, name) => page.getByRole("button", { name, exact: true }).click();
  const creator = await visit("creator");
  if (process.env.LOOM_GALLERY) await creator.screenshot({ path: process.env.LOOM_GALLERY });
  await creator.setViewportSize({ width: 360, height: 800 });
  await creator.getByLabel("Toggle light/dark theme").click();
  assert.equal(await creator.locator("html").getAttribute("data-theme"), "light");
  assert.ok(await creator.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  if (process.env.LOOM_GALLERY) await creator.screenshot({ path: process.env.LOOM_GALLERY + ".mobile.png" });
  await creator.getByRole("link", { name: "Apps", exact: true }).click();
  const apps = creator.locator(".gallery article");
  for (const title of ["Pixel editor", "Desk fan", "Newton’s cradle"])
    await apps.getByText(title, { exact: true }).waitFor();
  assert.equal(await apps.count(), 3);
  assert.equal(await creator.locator("html").getAttribute("data-theme"), "light");
  await creator.setViewportSize({ width: 1120, height: 812 });
  await click(creator, "Create");
  await creator.getByLabel("Title").fill("Blue sky");
  await creator.getByLabel("Description").fill("Move the player");
  await click(creator, "Create project");
  await creator.frameLocator("#code-frame").locator('[data-editor="ready"] canvas').waitFor();
  await click(creator, "Game");
  const field = creator.locator("input[name=x]");
  await creator.getByText("WebGL2", { exact: true }).waitFor();
  await field.fill("72");
  await field.press("Enter");
  await creator.getByText("Unsaved changes").waitFor();
  await click(creator, "Code");
  await creator.frameLocator("#code-frame").locator('[data-editor="ready"] canvas').waitFor();
  const code = creator.frameLocator("#code-frame").locator('[data-editor="ready"] canvas');
  await code.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  const box = await code.boundingBox();
  box.x += 224;
  box.y -= 48;
  await creator.mouse.click(box.x + 424, box.y + 340);
  await creator.mouse.move(box.x + 112, box.y + 183);
  await creator.mouse.down();
  await creator.mouse.move(box.x + 531, box.y + 179, { steps: 12 });
  await creator.mouse.up();
  await creator.waitForFunction(
    () => JSON.parse(window.loomWorkspace.read()).project.actors[0].strands.length === 1,
  );
  await click(creator, "Interface");
  await creator.waitForTimeout(350);
  await creator.mouse.click(50, 310);
  await creator.waitForFunction(
    () => JSON.parse(window.loomWorkspace.read()).project.world.interface.nodes.length === 1,
  );
  await click(creator, "Save");
  await creator.getByText("Saved to account").waitFor();
  assert.equal(await creator.evaluate(() => localStorage.getItem("blockloom.draft.v1")), null);
  await creator.locator("#back").click();
  await creator.locator(".card .cover").click();
  await creator.getByText("Move the player").waitFor();
  await creator.getByText("Game by creator Private draft").waitFor();
  assert.equal(await creator.locator("#workspace-tabs, #code-frame").count(), 0);
  assert.equal(await creator.getByRole("button", { name: "Copy link" }).count(), 0);
  const privateURL = creator.url();
  await click(creator, "Play");
  await creator.getByLabel("Playing project").waitFor();
  await click(creator, "Stop");
  await creator.getByRole("link", { name: "Edit", exact: true }).click();
  await creator.frameLocator("#code-frame").locator('[data-editor="ready"] canvas').waitFor();
  await creator.locator("#back").click();
  await click(creator, "Publish");
  await creator.getByText("Publish game?", { exact: true }).waitFor();
  await creator.getByRole("checkbox").check();
  await click(creator, "Publish now");
  await creator.locator("article").getByText("Published", { exact: true }).waitFor();
  assert.doesNotMatch(await creator.locator("article").innerText(), /·|\bv\d+\b/);
  const share = await creator.getByRole("link", { name: "Share", exact: true }).getAttribute("href");

  const visitor = await visit();
  await visitor.goto(privateURL);
  await visitor.getByText("Unable to open projects").waitFor();
  assert.equal(await visitor.getByText("Move the player").count(), 0);
  await visitor.goto(origin);
  await visitor.getByText("Blue sky").click();
  assert.equal(visitor.url(), origin + share);
  await visitor.getByRole("button", { name: "Download source" }).waitFor();
  assert.equal(await visitor.getByText(/Review downloaded source/).count(), 0);
  assert.equal(await visitor.getByRole("button", { name: "Remove game" }).count(), 0);
  await click(visitor, "Play");
  await visitor.getByRole("button", { name: "Stop", exact: true }).waitFor();
  await visitor.getByLabel("Playing project").waitFor();
  const running = await visitor.getByLabel("Playing project").elementHandle();
  await click(visitor, "Fullscreen");
  await visitor.waitForFunction(() => document.fullscreenElement?.classList.contains("play-stage"));
  await visitor.waitForFunction((canvas) => canvas.clientWidth === innerWidth, running);
  await click(visitor, "Exit fullscreen");
  await visitor.waitForFunction(() => !document.fullscreenElement);
  await visitor.waitForFunction((canvas) => document.activeElement === canvas, running);
  assert.equal(await running.evaluate((canvas) => canvas.isConnected), true);
  await click(visitor, "Stop");
  assert.equal(await visitor.locator(".player iframe").count(), 0);
  const [download] = await Promise.all([visitor.waitForEvent("download"), click(visitor, "Download source")]);
  const file = await download.path();
  const { readFile } = await import("node:fs/promises");
  const project = JSON.parse(await readFile(file, "utf8"));
  assert.equal(project.actors[0].components[0].placement.position[0], 72);
  assert.equal(project.name, "Blue sky");
  assert.equal(project.world.interface.nodes[0].widget.kind, "Button");
  assert.equal(project.actors[0].strands[0].instructions[0].kind.type, "WhenStarted");
  await creator.reload();
  await click(creator, "Details");
  await creator.getByText("Publishing history").click();
  await creator.getByText("v2 published").waitFor();
  await click(creator, "Withdraw");
  await click(creator.locator("dialog").last(), "Withdraw");
  await creator.locator("article").getByText("Private draft", { exact: true }).waitFor();
  await visitor.reload();
  await visitor.getByText("Unable to open projects").waitFor();

  await click(creator, "Upload");
  await creator.locator("input[type=file]").setInputFiles(file);
  await creator.waitForFunction(
    () => document.querySelector("dialog input:not([type=file])")?.value === "Blue sky",
  );
  await creator.getByLabel("Title").fill("Imported copy");
  await creator.getByRole("combobox", { name: "Type" }).selectOption("app");
  await click(creator.locator("dialog"), "Upload");
  await creator.getByText("Imported copy").waitFor();
  await click(creator, "Game");
  await creator.getByText("WebGL2", { exact: true }).waitFor();
  assert.equal(await field.inputValue(), "72");
  await creator.locator("#back").click();
  await click(creator, "Submit for review");
  await creator.getByRole("checkbox").check();
  await click(creator, "Submit");
  await creator.getByText("In review", { exact: true }).waitFor();
  const reviewer = await visit("reviewer");
  assert.equal(await reviewer.getByText("Imported copy").count(), 0);
  await reviewer.getByRole("link", { name: "Review", exact: true }).click();
  await click(reviewer, "Approve");
  await click(reviewer.locator("dialog"), "Approve");
  await reviewer.getByText("All caught up").waitFor();
  await visitor.goto(origin);
  await visitor.getByText("Imported copy").waitFor();
  await visitor.getByText("Platformer").click();
  await visitor.getByText("Game by Blockworked Starter project").waitFor();
  assert.equal(await visitor.locator("#workspace-tabs, #code-frame").count(), 0);
  await visitor.setViewportSize({ width: 360, height: 800 });
  assert.ok(await visitor.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await click(visitor, "Play");
  // No player is registered on this disposable site. Keep editing available.
  await visitor.getByText("Player unavailable. Try again later.", { exact: true }).waitFor();
  assert.ok(await visitor.getByRole("button", { name: "Retry" }).isVisible());
  assert.equal(
    await visitor.getByRole("link", { name: "Edit", exact: true }).getAttribute("href"),
    "/studio?example=platformer",
  );
  assert.equal(await visitor.evaluate(() => localStorage.getItem("blockloom.draft.v1")), null);

  const game = creator.locator("article").filter({ hasText: "Blue sky" });
  await click(game, "Details");
  await click(creator, "Save details");
  await click(game, "Publish");
  await creator.getByRole("checkbox").check();
  await click(creator, "Publish now");
  await game.getByText("Published", { exact: true }).waitFor();
  const next = await game.getByRole("link", { name: "Share", exact: true }).getAttribute("href");
  await click(game, "Details");
  await click(creator, "Save details");
  await game.getByText("Unpublished changes", { exact: true }).waitFor();
  await click(game, "Publish");
  await creator.getByRole("checkbox").check();
  await click(creator, "Publish now");
  await game.getByText("Published", { exact: true }).waitFor();
  const current = await game.getByRole("link", { name: "Share", exact: true }).getAttribute("href");
  assert.match(current, /^\/\?game=/);
  assert.equal(current, next);
  assert.equal(current, share);
  assert.doesNotMatch(await game.innerText(), /·|\bv\d+\b|Withdraw/);
  if (process.env.LOOM_ROOM_SHOTS)
    await creator.screenshot({ path: process.env.LOOM_ROOM_SHOTS + "/cards.png" });
  await click(game, "Details");
  await creator.getByText("Publishing history").click();
  const history = creator.locator("dialog .history");
  assert.deepEqual(await history.locator(".line span").allTextContents(), [
    "v4 published",
    "v3 published",
    "v2 withdrawn",
  ]);
  const pinned = await history
    .getByRole("link", { name: "Share" })
    .evaluateAll((links) => links.map((a) => a.getAttribute("href")));
  assert.equal(pinned.length, 2);
  assert.notEqual(pinned[0], pinned[1]);
  for (const link of pinned) assert.match(link, /^\/\?share=/);
  await visitor.goto(origin + pinned[1]);
  await visitor.getByRole("button", { name: "Download source" }).waitFor();
  await click(history.locator(".line").first(), "Withdraw");
  await click(creator.locator("dialog").last(), "Cancel");
  await history.getByText("v3 published").waitFor();
  await click(creator, "Cancel");
  await reviewer.goto(origin + next);
  await click(reviewer, "Remove game");
  await click(reviewer.locator("dialog"), "Remove game");
  await reviewer.getByText("Starter projects", { exact: true }).waitFor();
  await visitor.goto(origin + next);
  await visitor.getByText("Unable to open projects").waitFor();
  assert.deepEqual(errors, []);
});
