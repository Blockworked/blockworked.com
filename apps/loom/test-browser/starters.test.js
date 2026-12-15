import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { local } from "../scripts/local.js";
import { validateProject } from "../src/validate.js";

test("Discover starters open as editable 3D projects with independent drafts", async (t) => {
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
  const page = await browser.newPage({ viewport: { width: 1380, height: 850 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  const ready = () => page.frameLocator("#code-frame").locator("[data-editor=ready] canvas").waitFor();
  const read = () => page.evaluate(() => JSON.parse(window.loomWorkspace.read()).project);
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  for (const id of ["crossing", "marble-run", "workshop", "air-hockey", "cradle", "henhouse"]) {
    await page.goto(origin);
    const edit = page.locator('a[href="/studio?example=' + id + '"]');
    if (id === "air-hockey" || id === "cradle") {
      const card = page.locator(".starter").filter({ has: edit });
      await card.getByRole("link", { name: "Play", exact: true }).click();
      await page
        .locator(".device-requirement span")
        .filter({ hasText: /requires WebGPU|detected|available/ })
        .waitFor();
      assert.equal(await page.getByLabel("Playing project").count(), 0);
      if (process.env.LOOM_3D_WEBGPU) await page.getByRole("checkbox", { name: "Ray tracing" }).check();
      await click("Play");
      await page.getByLabel("Playing project").waitFor();
      await click("Stop");
    }
    await edit.click();
    await ready();
    await page.getByText(process.env.LOOM_3D_WEBGPU ? "WebGPU" : "WebGL2", { exact: true }).waitFor();
    const original = await read();
    assert.equal(original.world.mode, "ThreeD");
    assert.ok(original.actors[0].strands.length > 0);
    await click("Game");
    const name = page
      .getByRole("group", { name: "Actor and world" })
      .getByRole("textbox", { name: "Name", exact: true });
    await name.fill("Edited " + id);
    await name.press("Enter");
    const changed = await read();
    assert.equal(changed.actors[0].name, "Edited " + id);
    validateProject(changed, { publish: true });
    await click("Play");
    await page.waitForTimeout(450);
    await click("Stop");
    await page.reload();
    await ready();
    assert.deepEqual(await read(), changed);
  }
  assert.deepEqual(errors, []);
});
