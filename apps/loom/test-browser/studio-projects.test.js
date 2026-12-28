import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { launch } from "./studio-session.js";
import { addGpuiProjectDefaults } from "../test/gpui-defaults.js";
import { library, pack } from "../public/model-data.js";
import { validateProject } from "../src/validate.js";

const file = (data) => ({ name: "Example.blockloom", mimeType: "application/json", buffer: Buffer.from(data) });

test("Lily Pad Launch keeps both editable assets and plays across dimensions in its own copy", async (t) => {
  const { origin, click, read, ready, page } = await launch(t);
  page.setDefaultTimeout(22000);
  await page.goto(origin + "/studio");
  await ready();
  const original = await read();
  const slot = () => page.evaluate(() => localStorage.getItem("blockloom.draft.v1"));
  const saved = await slot();
  await click("Project menu");
  await click("Try Lily Pad Launch");
  await page.waitForURL(/studio\?local=/);
  await ready();
  const project = await read();
  validateProject(project, { publish: true });
  assert.equal(project.name, "Lily Pad Launch");
  assert.notEqual(project.actors[0].id, original.actors[0].id);
  assert.equal(await slot(), saved);
  const items = Object.values(library(project));
  assert.ok(items.find((item) => item.name === "Frog").drawing.shapes.length > 1);
  assert.ok(items.find((item) => item.name === "Rocket").builder.parts.length > 1);
  await click("Game");
  await page.locator(".game-stage > canvas").waitFor();
  if (process.env.LOOM_TEST_BUILD) {
    await click("Play");
    const frame = page.locator(".game-stage .draft-player iframe");
    const game = await (await frame.elementHandle()).contentFrame();
    const check = (name) => game.waitForFunction(
      (name) => window.blockloom?.game_ready() && Object.values(JSON.parse(blockloom.game_actors())).some((a) => a.name === name),
      name,
    );
    await check(project.scenes[0].actors[0].name);
    const canvas = game.locator("#blockloom-canvas");
    await canvas.press("Space", { delay: 300 });
    await check(project.scenes[1].actors[0].name);
    await canvas.press("r", { delay: 300 });
    await check(project.scenes[0].actors[0].name);
    await click("Stop");
  }
  assert.deepEqual(await read(), project);
});

test("Project menu opens a validated download in its own browser draft and keeps the original", async (t) => {
  const { origin, click, read, ready, page } = await launch(t);
  page.setDefaultTimeout(18000);
  const uploads = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" && request.url().includes("/projects")) uploads.push(request.url());
  });
  await page.goto(origin + "/studio?view=game");
  await ready();
  const original = await read();
  addGpuiProjectDefaults(original);
  const menu = page.locator("#projects");
  await click("Project menu");
  await click("Rename project");
  await menu.getByLabel("Project name").fill("Meadow");
  await click("Rename");
  await page.locator("#title").getByText("Meadow").waitFor();
  const download = page.waitForEvent("download");
  await click("Download");
  const exported = await download;
  assert.equal(exported.suggestedFilename(), "Meadow.blockloom");
  const bytes = await readFile(await exported.path());
  await click("Undo");
  assert.deepEqual(await read(), original);
  const [picker] = await Promise.all([page.waitForEvent("filechooser"), page.keyboard.press("Control+o")]);
  await picker.setFiles(file("{"));
  await menu.getByText(/Cannot read this project/).waitFor();
  await menu.getByLabel("Web project file").setInputFiles(file(JSON.stringify({ ...original, scenes: [] })));
  await menu.getByText(/Unsupported project/).waitFor();
  assert.deepEqual(await read(), original);
  await menu.getByLabel("Web project file").setInputFiles(file(bytes));
  await page.waitForURL(/studio\?local=[a-f0-9]{32}/);
  await ready();
  assert.equal((await read()).name, "Meadow");
  await page.reload();
  await ready();
  assert.equal((await read()).name, "Meadow");
  await click("Project menu");
  await menu.getByRole("button", { name: /Untitled/ }).click();
  await page.waitForURL((url) => !url.searchParams.has("local"));
  await ready();
  assert.deepEqual(await read(), original);
  await click("Project menu");
  await click("Remove Meadow");
  await click("Back");
  await click("Remove Meadow");
  await click("Remove");
  await menu.getByText("Meadow").waitFor({ state: "hidden" });
  assert.equal(await menu.locator(".project-entry").count(), 1);
  assert.deepEqual(uploads, []);
});

test("Small screens can create 3D projects and make copies without sharing a draft slot", async (t) => {
  const { origin, click, read, ready, page } = await launch(t);
  page.setDefaultTimeout(18000);
  await page.setViewportSize({ width: 320, height: 650 });
  await page.goto(origin + "/studio?view=game");
  await ready();
  await click("Project menu");
  const menu = page.locator("#projects");
  assert.ok(await menu.evaluate((m) => m.scrollWidth <= m.clientWidth && m.getBoundingClientRect().right <= innerWidth));
  await click("New browser project");
  await menu.getByLabel("Project name").fill("Ridge");
  await menu.getByLabel("First scene").selectOption("3d");
  await menu.getByRole("button", { name: "Create" }).click();
  await page.waitForURL(/studio\?local=/);
  await ready();
  const project = await read();
  const first = new URL(page.url()).searchParams.get("local");
  assert.equal(project.name, "Ridge");
  assert.equal(project.world.mode, "ThreeD");
  await click("Project menu");
  await click("Make a browser copy");
  await click("Make copy");
  await page.waitForURL((url) => url.searchParams.get("local") && url.searchParams.get("local") !== first);
  await ready();
  const copy = await read();
  assert.equal(copy.name, "Ridge copy");
  assert.deepEqual(copy.actors, project.actors);
});

test("Opening a large project waits for its media before navigating", async (t) => {
  const { origin, click, read, ready, page } = await launch(t);
  page.setDefaultTimeout(25000);
  await page.goto(origin + "/studio");
  await ready();
  const data = await read();
  data.name = "Tones";
  const assets = library(data, true);
  const audio = pack(new Int16Array(220500));
  for (let i = 0; i < 3; i++) assets["audio-" + String(i).repeat(32)] = { name: "Clip " + i, audio };
  await click("Project menu");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), click("Open from device")]);
  await chooser.setFiles(file(JSON.stringify(data)));
  await page.waitForURL(/studio\?local=/);
  await ready();
  assert.deepEqual(library(await read()), assets);
  await page.reload();
  await ready();
  assert.deepEqual(library(await read()), assets);
});
