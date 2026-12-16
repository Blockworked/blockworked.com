import test from "node:test";
import assert from "node:assert/strict";
import { decode } from "fast-png";
import { launch } from "./studio-session.js";
import { validateProject } from "../src/validate.js";

async function light(canvas) {
  const { data, channels } = decode(await canvas.screenshot());
  let sum = 0;
  for (let i = 0; i < data.length; i += channels) sum += data[i];
  return (sum * channels) / data.length;
}

test("Cloud layers render, keep independent strokes and reopen with their painted images", async (t) => {
  const { origin, page, click, read, ready } = await launch(t);
  page.setDefaultTimeout(20000);
  await page.goto(origin + "/studio?view=game&mode=3d");
  await ready();
  await page.locator(".cloud-panel summary").first().click();
  const panel = page.locator(".cloud-panel");
  const field = (label) => panel.getByLabel(label, { exact: true });
  const change = async (name, n) => {
    await field(name).fill(String(n));
    await field(name).press("Enter");
  };
  await click("Add cloud layer");
  const tile = panel.locator("canvas:not([aria-busy])");
  await tile.waitFor();
  await click("View sky");
  const game = page.getByLabel("Game view", { exact: true });
  await change("Coverage", 0);
  const clear = await light(game);
  await change("Coverage", 1);
  const cloudy = await light(game);
  assert.ok(cloudy > clear + 25, "clouds should brighten the dark sky (" + clear + ", " + cloudy + ")");
  await change("Coverage", 0.5);
  await panel.getByRole("combobox", { name: "Brush", exact: true }).selectOption("Eraser");
  await change("Strength (%)", 100);
  await tile.click();
  const after = await read();
  const first = after.world.cloud_layers[0];
  assert.equal(first.revision, 1);
  assert.ok(first.coverage_texture.startsWith("cloud-"));
  await click("Undo");
  assert.equal((await read()).world.cloud_layers[0].coverage_texture, "");
  await click("Redo");
  assert.deepEqual((await read()).world.cloud_layers[0], first);
  await click("Add cloud layer");
  await tile.click();
  await panel.getByRole("combobox", { name: "Layer", exact: true }).selectOption("0");
  await panel.getByRole("combobox", { name: "Brush", exact: true }).selectOption("Cloud");
  await tile.click();
  const twice = await read();
  assert.equal(twice.world.cloud_layers[0].revision, 2);
  await click("Undo stroke");
  const edited = await read();
  assert.deepEqual(edited.world.cloud_layers[0], first);
  assert.deepEqual(edited.world.cloud_layers[1], twice.world.cloud_layers[1]);
  validateProject(edited, { publish: true });
  if (process.env.LOOM_ROOM_SHOTS)
    await page.screenshot({ path: process.env.LOOM_ROOM_SHOTS + "/clouds.png" });
  await click("Restore view");
  await page.reload();
  await ready();
  assert.deepEqual(await read(), edited);
  await click("Play");
  await click("Stop");
  assert.equal(await page.locator(".game-error").innerText(), "");
});
