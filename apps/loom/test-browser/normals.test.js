import assert from "node:assert/strict";
import test from "node:test";
import { decode, encode } from "fast-png";
import { library } from "../public/model-data.js";
import { validateProject } from "../src/validate.js";
import { launch } from "./studio-session.js";

async function addRamp(page, click, width = 16, height = 16) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    const v = 17 * ((i / 4) % 16);
    data.set([v, v, v, 255], i);
  }
  await click("Assets");
  await page.getByLabel("Asset files").setInputFiles({
    name: "Ramp.png",
    mimeType: "image/png",
    buffer: Buffer.from(encode({ width, height, data })),
  });
  await page.locator(".asset-tray").getByRole("button", { name: "Ramp", exact: true }).waitFor();
  await click("Assets");
}

const screenshot = async (canvas) => decode(await canvas.screenshot());
const applied = (p) => p.actors[0].components.find((c) => c.material).material.normal_texture;

test("Preview a normal, relight it, bake once and apply it to the 3D game view", async (t) => {
  const { page, origin, read, ready, click } = await launch(t);
  page.setDefaultTimeout(18000);
  await page.goto(origin + "/studio?mode=3d&view=game");
  await ready();
  await addRamp(page, click);
  const scale = page.getByRole("group", { name: "Actor and world" }).getByLabel("Scale", { exact: true });
  await scale.fill("2.5");
  await scale.press("Enter");
  await page.getByRole("checkbox", { name: "Material", exact: true }).check();
  const panel = page.locator(".normal-tools");
  await panel.locator("summary").click();
  const before = await read();
  await panel.getByRole("button", { name: "Preview", exact: true }).click();
  const thumb = panel.locator("canvas");
  await thumb.waitFor();
  const gray = () => thumb.evaluate((c) => c.getContext("2d").getImageData(80, 80, 1, 1).data[0]);
  const initial = await gray();
  await thumb.click({ position: { x: 154, y: 80 } });
  assert.ok(initial > (await gray()) + 50);
  assert.deepEqual(await read(), before);
  await click("Bake normal map");
  const baked = await read();
  assert.equal(applied(baked), "");
  assert.equal(Object.keys(library(baked)).length, 2);
  const game = page.locator(".game-stage canvas[tabindex]");
  const original = await screenshot(game);
  await click("Use as normal texture");
  const after = await read();
  validateProject(after, { publish: true });
  assert.equal(library(after)[applied(after)].name, "Ramp_n");
  let changed = 0;
  for (let i = 0; i < 10 && changed < 500; i++) {
    const next = await screenshot(game);
    assert.equal(next.data.length, original.data.length);
    changed = 0;
    for (let j = 0; j < next.data.length; j += next.channels)
      if (Math.abs(next.data[j + 2] - original.data[j + 2]) > 8) changed++;
    if (changed < 500) await page.waitForTimeout(100);
  }
  assert.ok(changed >= 500, "The normal texture should change lighting on the sphere.");
  await click("Undo");
  assert.deepEqual(await read(), baked);
  await click("Redo");
  await page.reload();
  await ready();
  assert.deepEqual(await read(), after);
  if (process.env.LOOM_TEST_BUILD) {
    await click("Play");
    await page.getByLabel("Playing project").waitFor();
    await click("Stop");
  }
});

test("2D previews keep bakes as independent assets", async (t) => {
  const { page, origin, read, ready, click } = await launch(t);
  await page.goto(origin + "/studio?view=game");
  await ready();
  await addRamp(page, click, 1600, 640);
  const panel = page.locator(".normal-tools");
  await panel.locator("summary").click();
  await panel.getByText("2D lighting does not use normal maps.").waitFor();
  const before = await read();
  await click("Bake normal map");
  await panel.getByText("Saved Ramp_n", { exact: true }).waitFor();
  const after = await read();
  assert.equal(Object.keys(library(after)).length, 2);
  assert.deepEqual(after.actors, before.actors);
  for (const image of Object.values(library(after))) {
    assert.equal(image.pixels[0], "rgba1");
    assert.deepEqual([image.width, image.height], [1600, 640]);
  }
  validateProject(after, { publish: true });
  await click("Undo");
  assert.deepEqual(await read(), before);
});
