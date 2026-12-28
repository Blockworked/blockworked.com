import { stageEngine, gpuOptions } from "./hosted-fixture.js";
import assert from "node:assert/strict";
import test from "node:test";
import { decode, encode } from "fast-png";
import { chromium } from "playwright";
import { local } from "../scripts/local.js";
import { validateProject } from "../src/validate.js";

async function grass(canvas) {
  const { width, data, channels } = decode(await canvas.screenshot({ scale: "css" }));
  let points = [];
  for (let i = 0; i < data.length; i += channels) {
    if (data[i + 1] > 70 && data[i + 1] > data[i] * 1.5 && data[i + 1] > data[i + 2] * 1.4) {
      points.push({ x: (i / channels) % width, y: Math.floor(i / channels / width) });
    }
  }
  return points;
}
async function target(canvas) {
  for (let i = 0; i < 20; i++) {
    const points = await grass(canvas);
    if (points.length > 1500) return points[Math.floor(points.length * 0.7)];
    await canvas.page().waitForTimeout(100);
  }
  assert.fail("The Voxel mesh was not rendered.");
}

test("Generate, edit and share a Voxel mesh with the linked palette importer", async (t) => {
  const { origin, sessions, close, mf } = await local();
  t.after(close);
  const build = process.env.LOOM_TEST_BUILD;
  if (build) await stageEngine(mf, build);
  const browser = await chromium.launch(build ? gpuOptions : {
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    args: [
      "--enable-unsafe-swiftshader",
      "--use-angle=swiftshader",
      ...(process.env.LOOM_3D_WEBGPU
        ? ["--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-vulkan=swiftshader"]
        : ["--disable-webgpu"]),
    ],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (e) => {
    if (e.type() === "error") errors.push(e.text().slice(0, 200));
  });
  await page.context().addCookies([{ url: origin, name: "session", value: sessions.creator }]);
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  const read = () => page.evaluate(() => JSON.parse(window.loomWorkspace.read()).project);
  const ready = () => page.frameLocator("#code-frame").locator("[data-editor=ready] canvas").waitFor();
  await page.goto(origin);
  await click("Create");
  await page.getByLabel("Title").fill("Geology");
  await page.getByRole("combobox", { name: "Scene" }).selectOption("3d");
  await click("Create project");
  await ready();
  await click("Game");

  await page.locator("summary").getByText("Voxel plugin", { exact: true }).click();
  const panel = page.getByRole("group", { name: "Voxel plugin" });
  await panel.getByLabel("World").selectOption("flat");
  await click("Generate world");
  await click("Orbit");
  await click("Edit blocks");
  const mesh = (p) => Object.values(p.plugin_resources[0].payload)[0];
  const before = await read();
  assert.deepEqual(mesh(before).voxel, { side: 16, preset: "flat", seed: 1, edits: [] });
  const canvas = page.getByLabel("Game view", { exact: true });
  await panel.getByLabel("Tool").selectOption("paint");
  await panel.getByRole("combobox", { name: "Block", exact: true }).selectOption("4");
  const pos = await target(canvas);
  const row = (await grass(canvas)).filter((p) => p.y === pos.y);
  const left = row[Math.floor(row.length * 0.25)];
  const right = row[Math.floor(row.length * 0.75)];
  const rect = await canvas.boundingBox();
  const drag = async () => {
    await canvas.hover({ position: left });
    assert.equal(await canvas.evaluate((c) => c.style.cursor), "crosshair");
    await page.mouse.down();
    await page.mouse.move(rect.x + right.x, rect.y + right.y);
    assert.deepEqual(await read(), before, "brush stroke remains a preview until release");
  };
  await drag();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  assert.deepEqual(await read(), before, "cancelled strokes leave no edits");
  await click("Edit blocks");
  await drag();
  await page.mouse.up();
  const painted = mesh(await read()).voxel.edits;
  assert.ok(painted.length >= 3 && painted.every((e) => e[3] === 4));
  await click("Undo");
  assert.deepEqual(await read(), before, "undo removes the whole drag");
  await panel.getByLabel("Tool").selectOption("ball");
  await panel.getByLabel("Ball radius").selectOption("1");
  await canvas.click({ position: pos });
  const ball = mesh(await read()).voxel.edits;
  assert.ok(ball.length >= 4 && ball.length <= 7);
  await click("Undo");
  assert.deepEqual(await read(), before);
  await panel.getByLabel("Tool").selectOption("paint");
  await canvas.click({ position: pos });
  await page.waitForFunction(
    () =>
      Object.values(JSON.parse(window.loomWorkspace.read()).project.plugin_resources[0].payload)[0].voxel
        .edits.length > 0,
  );
  const edited = await read();
  const changes = mesh(edited).voxel.edits;
  assert.equal(changes.length, 1);
  assert.equal(changes[0][3], 4);
  assert.notDeepEqual(mesh(edited).positions, mesh(before).positions);
  await click("Done editing");
  await click("Undo");
  assert.deepEqual(await read(), before);
  await click("Redo");
  assert.deepEqual(await read(), edited);
  await page.locator("summary").getByText("Palette plugin", { exact: true }).click();
  await page.getByLabel("Palette file").setInputFiles({
    name: "test.gpl",
    mimeType: "text/plain",
    buffer: Buffer.from("GIMP Palette\nName: Test\n0 255 0 Moss\n"),
  });
  await click("Moss #00ff00");
  const project = await read();
  assert.equal(
    project.actors[0].components.find((c) => c.component === "Look").visual.tint.toLowerCase(),
    "#00ff00",
  );
  const palette = page.getByRole("group", { name: "Palette plugin" });
  assert.equal(
    await palette.getByRole("button", { name: "Moss #00ff00" }).getAttribute("aria-pressed"),
    "true",
  );
  for (const field of ["background", "light_color", "ambient_color"]) {
    await palette.getByLabel("Apply to").selectOption(field);
    await click("Moss #00ff00");
    const world = (await read()).world;
    assert.equal(
      (field === "background" ? world.background : world.lighting[field]).toLowerCase(),
      "#00ff00",
    );
    await click("Undo");
    assert.deepEqual(await read(), project);
  }
  validateProject(project, { publish: true });
  await click("Save");
  await page.getByText("Saved to account").waitFor();
  await page.reload();
  await ready();
  assert.deepEqual(await read(), project);
  await page.locator("#back").click();
  await click("Publish");
  await page.getByRole("checkbox").check();
  await click("Publish now");
  const href = await page.getByRole("link", { name: "Share", exact: true }).getAttribute("href");
  await page.context().clearCookies();
  await page.goto(origin + href);
  if (build) {
    await click("Play");
    await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
    await target(page.getByLabel("Playing project"));
  }
  // A palette is local to this editor session. Project data gets the chosen color only.
  await page.goto(origin + "/studio?view=game");
  await ready();
  const actor = (await read()).actors[0];
  const color = actor.components.find((c) => c.component === "Look").visual.color;
  await page.locator("summary").getByText("Palette plugin", { exact: true }).click();
  await page.getByLabel("Palette file").setInputFiles({
    name: "tiny.gpl",
    mimeType: "text/plain",
    buffer: Buffer.from("GIMP Palette\nName: <b>Test</b>\n250 200 10 Gold\n"),
  });
  await page.getByText("<b>Test</b> (1)", { exact: true }).waitFor();
  await click("Gold #fac80a");
  assert.equal(
    (await read()).actors[0].components.find((c) => c.component === "Look").visual.color,
    "#FAC80A",
  );
  assert.ok(!JSON.stringify(await read()).includes("<b>Test</b>"));
  await click("Undo");
  assert.equal((await read()).actors[0].components.find((c) => c.component === "Look").visual.color, color);
  // A sprite has no color field. Applying a palette to the background must leave its visual intact.
  await click("Assets");
  await page.getByLabel("Asset files").setInputFiles([
    {
      name: "Tile.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        encode({ width: 1, height: 1, channels: 4, data: Uint8Array.of(255, 125, 0, 255) }),
      ),
    },
    { name: "Primary.gpl", mimeType: "text/plain", buffer: Buffer.from("GIMP Palette\n0 0 255 Blue\n") },
  ]);
  await click("Tile");
  await click("Apply to actor");
  const image = (await read()).actors[0].components.find((c) => c.component === "Look").visual;
  assert.equal(image.shape, "Image");
  await click("Primary");
  await click("Load palette");
  await click("#0000ff");
  const after = await read();
  assert.equal(after.world.background.toLowerCase(), "#0000ff");
  assert.deepEqual(after.actors[0].components.find((c) => c.component === "Look").visual, image);
  validateProject(after, { publish: true });
  assert.deepEqual(errors, []);
});
