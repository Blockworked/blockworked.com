import { stageEngine, gpuOptions } from "./hosted-fixture.js";
import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { local } from "../scripts/local.js";
import { validateProject } from "../src/validate.js";

test("a 3D plane can be sculpted, painted, undone, reopened and played", async (t) => {
  const { origin, close, mf } = await local();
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
  const page = await browser.newPage({ viewport: { width: 1380, height: 850 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  const ready = () => page.frameLocator("#code-frame").locator("[data-editor=ready] canvas").waitFor();
  const read = () => page.evaluate(() => JSON.parse(window.loomWorkspace.read()).project);
  const terrain = async () =>
    (await read()).actors[1].components.find((c) => c.component === "Terrain")?.terrain;
  const canvas = page.getByLabel("Game view", { exact: true });
  const panel = page.getByRole("group", { name: "Terrain", exact: true });
  await page.goto(origin + "/studio?mode=3d&view=game");
  await page.getByText(build ? /^Web(GPU|GL2)$/ : process.env.LOOM_3D_WEBGPU ? "WebGPU" : "WebGL2", { exact: true }).waitFor();
  await ready();
  const box = await canvas.boundingBox();
  const x = box.x + box.width * 0.31;
  const y = box.y + box.height * 0.62;
  await page.mouse.click(x, y);
  await click("Add terrain");
  await panel.getByRole("combobox", { name: "Target" }).waitFor();
  const drag = async () => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 60, y + 35, { steps: 5 });
    await page.mouse.up();
  };
  await canvas.focus();
  await page.keyboard.down("Space");
  await drag();
  await page.keyboard.up("Space");
  assert.equal((await terrain()).heights, "");
  await page.mouse.move(x, y);
  await page.locator(".game-stage svg polygon[points]").first().waitFor({ state: "attached" });
  await drag();
  const raised = await terrain();
  assert.ok(raised.heights?.startsWith("grid1:"));
  await click("Undo");
  assert.equal((await terrain()).heights, "");
  await click("Redo");
  assert.deepEqual(await terrain(), raised);
  await panel.getByRole("combobox", { name: "Target" }).selectOption("2");
  await drag();
  assert.ok((await terrain()).splat.startsWith("grid1:"));
  await panel.getByLabel("Grow grass").check();
  const speed = page.getByLabel("Wind speed", { exact: true });
  await speed.fill("8");
  await speed.press("Enter");
  await page.mouse.move(x - 10, y);
  if (process.env.LOOM_TERRAIN_SHOT) await page.screenshot({ path: process.env.LOOM_TERRAIN_SHOT });
  const painted = await terrain();
  assert.equal(painted.grass.length, 1);
  validateProject(await read(), { publish: true });
  await page.reload();
  await ready();
  assert.equal((await read()).world.wind.speed, 8);
  assert.deepEqual(await terrain(), painted);
  if (build) {
    await click("Play");
    await page.getByLabel("Playing project").waitFor();
    await click("Stop");
  }
  assert.deepEqual(await terrain(), painted);
  assert.deepEqual(errors, []);
});
