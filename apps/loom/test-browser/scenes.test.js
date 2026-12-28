import assert from "node:assert/strict";
import { decode } from "fast-png";
import test from "node:test";
import { chromium } from "playwright";
import { local } from "../scripts/local.js";
import { validateProject } from "../src/validate.js";

test("Scenes, gradient sky, wind, post processing and fog survive GPUI edits, undo and reload", async (t) => {
  const { origin, close } = await local();
  t.after(close);
  const browser = await chromium.launch({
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
  const p = await browser.newPage({ viewport: { width: 1380, height: 840 }, colorScheme: "dark" });
  p.setDefaultTimeout(12000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(String(e)));
  p.on("console", (m) => {
    if (m.type() === "error" || /validation error|shader error/i.test(m.text()))
      errors.push(m.text().slice(0, 400));
  });
  const click = (name) => p.getByRole("button", { name, exact: true }).click();
  const read = () => p.evaluate(() => JSON.parse(window.loomWorkspace.read()).project);
  const ready = () => p.frameLocator("#code-frame").locator("[data-editor=ready] canvas").waitFor();
  await p.goto(origin + "/studio?mode=3d&view=game");
  await ready();
  await click("Manage scenes");
  await click("New scene");
  await p.getByLabel("Scene name").fill("Night");
  await click("Create scene");
  const added = await read();
  assert.equal(added.scenes.length, 2);
  assert.equal(added.active_scene, added.scenes[1].id);
  await click("Undo");
  assert.equal((await read()).scenes.length, 1);
  await click("Redo");
  const input = (key) => p.locator('[name="' + key + '"]');
  const edit = async (key, value) => {
    await input(key).fill(value);
    await input(key).press("Enter");
  };
  const canvas = p.locator(".game-stage canvas[tabindex]");
  await p.getByText(process.env.LOOM_3D_WEBGPU ? "WebGPU" : "WebGL2", { exact: true }).waitFor();
  const before = await canvas.screenshot();
  await input("sky.kind").selectOption("Gradient");
  await edit("sky.gradient.horizon_offset", "-0.2");
  await edit("sky.gradient.softness", "0.08");
  const sky = await canvas.screenshot();
  if (process.env.LOOM_ROOM_SHOTS)
    await canvas.screenshot({ path: process.env.LOOM_ROOM_SHOTS + "/sky.png" });
  assert.deepEqual(errors, []);
  assert.equal(await p.locator(".game-error").innerText(), "");
  const { data, width, height, channels } = decode(sky);
  const pixel = (x, y) => Array.from(data.slice((y * width + x) * channels, (y * width + x) * channels + 3));
  const column = Math.floor(width / 4);
  const top = pixel(column, 10);
  assert.ok(
    top.every((c, i) => Math.abs(c - [47, 107, 196][i]) <= 3),
    JSON.stringify(top),
  );
  const horizon = Array.from({ length: Math.floor(height / 3) }, (_, y) => pixel(column, y));
  assert.ok(horizon.some(([r, g, b]) => r > 160 && g > 190 && b > 220));
  async function changed(previous, message) {
    for (let i = 0; i < 6; i++) {
      const shot = await canvas.screenshot();
      if (!shot.equals(previous)) return shot;
    }
    assert.fail(message);
  }
  await input("sky.lighting").uncheck();
  const unlit = await changed(sky, "Sky lighting affects visible surfaces");
  await input("sky.reflections").uncheck();
  await changed(unlit, "Sky reflections affect visible surfaces");
  await input("sky.lighting").check();
  await input("sky.reflections").check();
  await input("sky.background").uncheck();
  await changed(sky, "The sky can be hidden");
  await input("sky.background").check();
  await edit("wind.speed", "7");
  await edit("wind.direction", "123");
  await input("post.bloom_enabled").check();
  await edit("post.bloom_threshold", "0.1");
  await edit("post.vignette_strength", "0.75");
  await input("post.tonemapping").selectOption("AcesFitted");
  await input("fog.height.enabled").check();
  await edit("fog.height.distance", "7");
  await p.waitForTimeout(500);
  const after = await canvas.screenshot();
  if (process.env.LOOM_ROOM_SHOTS)
    await p.screenshot({ path: process.env.LOOM_ROOM_SHOTS + "/environment.png" });
  assert.ok(!before.equals(after));
  assert.deepEqual(errors, []);
  assert.equal(await p.locator(".game-error").innerText(), "");
  await click("Manage scenes");
  await click("Set as start scene");
  await click("Open");
  const edited = await read();
  assert.equal(edited.default_scene, edited.scenes[1].id);
  assert.equal(edited.scenes[1].world.wind.speed, 7);
  assert.equal(edited.scenes[1].world.wind.direction, 123);
  assert.equal(edited.scenes[1].world.sky.kind, "Gradient");
  assert.equal(edited.scenes[1].world.sky.gradient.horizon_offset, -0.2);
  assert.equal(edited.scenes[0].world.sky.kind, "Flat");
  assert.equal(edited.scenes[1].world.fog.height.distance, 7);
  assert.equal(edited.scenes[0].world.fog.height.enabled, false);
  validateProject(edited, { publish: true });
  await p.reload();
  await ready();
  assert.deepEqual(await read(), edited);
  await click("Manage scenes");
  await click("Duplicate");
  assert.equal((await read()).scenes.length, 3);
  await click("Manage scenes");
  p.once("dialog", (d) => d.accept());
  await click("Delete");
  await click("Open");
  assert.equal((await read()).scenes.length, 2);
  assert.deepEqual(errors, []);
});
