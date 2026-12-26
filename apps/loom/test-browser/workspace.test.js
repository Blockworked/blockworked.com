import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { local } from "../scripts/local.js";
import { validateProject } from "../src/validate.js";
import { launch } from "./studio-session.js";

test("Code and Game share native panels, history and scene interface without a frame reload", async (t) => {
  const site = await local();
  t.after(site.close);
  const hardware = process.env.LOOM_WEBGPU === "1";
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    headless: process.env.LOOM_HEADED !== "1",
    ignoreDefaultArgs: ["--enable-unsafe-swiftshader"],
    args: hardware
      ? [
          "--enable-features=Vulkan",
          "--use-angle=vulkan",
          process.env.LOOM_HEADED === "1" ? "--ozone-platform=wayland" : "--disable-vulkan-surface",
        ]
      : ["--disable-webgpu", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 850 }, colorScheme: "dark" });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  const button = (name) => page.getByRole("button", { name, exact: true });
  const read = () => page.evaluate(() => JSON.parse(window.loomWorkspace.read()));
  const paint = () =>
    page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        ),
    );
  await page.goto(site.origin + "/studio");
  const code = page.frameLocator("#code-frame").locator("[data-editor=ready] canvas");
  const game = page.getByLabel("Game view", { exact: true });
  await code.waitFor();
  await game.waitFor();
  await page.locator("#loading").waitFor({ state: "hidden" });
  await paint();
  const original = await code.elementHandle();
  if (hardware) {
    for (const surface of [code, game]) {
      const actual = await surface.evaluate(async (canvas) => {
        const adapter = await navigator.gpu.requestAdapter();
        return {
          fallback: adapter.info.isFallbackAdapter,
          vendor: adapter.info.vendor,
          format: canvas.getContext("webgpu").getConfiguration().format,
          preferred: navigator.gpu.getPreferredCanvasFormat(),
        };
      });
      assert.equal(actual.fallback, false);
      assert.equal(actual.format, actual.preferred);
      t.diagnostic(JSON.stringify(actual));
    }
  }
  for (const name of ["Code", "Game", "Actors", "Inspector", "Blocks", "Split Code and Game"])
    assert.equal(await button(name).getAttribute("aria-pressed"), "true");
  const draft = await read();
  const divider = page.locator("#split-divider");
  const rect = await divider.boundingBox();
  const width = (await game.boundingBox()).width;
  await page.mouse.move(rect.x + 3, rect.y + 140);
  await page.mouse.down();
  await page.mouse.move(rect.x - 44, rect.y + 140, { steps: 6 });
  await page.mouse.up();
  await paint();
  assert.ok((await game.boundingBox()).width >= width + 42);
  await button("Inspector").click();
  assert.ok((await game.boundingBox()).width > width + 90);
  await button("Inspector").click();
  await button("Blocks").click();
  await button("Blocks").click();
  await paint();
  // Actual GPUI actor rows and visibility control in the split view.
  const top = (await code.boundingBox()).y;
  await page.mouse.click(84, top + 128);
  await page.waitForFunction(
    (id) => JSON.parse(window.loomWorkspace.read()).selected_actor === id,
    draft.project.actors[1].id,
  );
  await page.mouse.click(82, top + 96);
  await page.waitForFunction(
    (id) => JSON.parse(window.loomWorkspace.read()).selected_actor === id,
    draft.project.actors[0].id,
  );
  await paint();
  await page.mouse.click(1221, top + 314);
  await page.waitForFunction(
    () =>
      JSON.parse(window.loomWorkspace.read()).project.actors[0].components.find(
        (c) => c.component === "Render",
      ).visible === false,
  );
  await button("Undo").click();
  await page.waitForFunction(
    () =>
      JSON.parse(window.loomWorkspace.read()).project.actors[0].components.find(
        (c) => c.component === "Render",
      ).visible,
  );
  await button("Interface").click();
  await paint();
  await page.mouse.click(47, top + 217);
  await page.waitForFunction(
    () => JSON.parse(window.loomWorkspace.read()).project.world.interface.nodes.length === 1,
  );
  const edited = await read();
  assert.equal(edited.project.world.interface.nodes[0].widget.kind, "Button");
  validateProject(edited.project, { publish: true });
  await button("Split Code and Game").waitFor({ state: "hidden" });
  await button("Code").click();
  await button("Split Code and Game").click();
  // The Game panel draws the interface only while the game runs, so these
  // read the project instead.
  const nodes = (n) =>
    page.waitForFunction((n) => JSON.parse(window.loomWorkspace.read()).project.world.interface.nodes.length === n, n);
  await nodes(1);
  assert.ok(await original.evaluate((element) => element.isConnected));
  await button("Undo").click();
  await nodes(0);
  await button("Redo").click();
  assert.deepEqual((await read()).project, edited.project);
  await page.reload();
  await code.waitFor();
  await nodes(1);
  await page.setViewportSize({ width: 600, height: 820 });
  await paint();
  const upper = await code.boundingBox(),
    lower = await game.boundingBox();
  assert.ok(upper.y + upper.height <= lower.y && lower.height > 100);
  assert.deepEqual(errors, []);
});

test("A direct Code link opens all Studio tools for a new project", async (t) => {
  const { origin, page, ready, read } = await launch(t);
  await page.goto(origin + "/code?mode=3d");
  await page.waitForURL(origin + "/studio?mode=3d&view=code");
  await ready();
  assert.equal((await read()).world.mode, "ThreeD");
  assert.ok(await page.getByRole("button", { name: "Create menu" }).isVisible());
  assert.ok(await page.getByRole("button", { name: "Build model", exact: true }).isVisible());
  assert.ok(await page.getByRole("button", { name: "Draw", exact: true }).isVisible());
});
