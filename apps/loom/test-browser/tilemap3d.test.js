import assert from "node:assert/strict";
import test from "node:test";
import { decode, encode } from "fast-png";
import { launch } from "./studio-session.js";
import { validateProject } from "../src/validate.js";

async function green(canvas) {
  const { data, channels } = decode(await canvas.screenshot());
  let pixels = 0;
  for (let i = 0; i < data.length; i += channels)
    if (data[i + 1] > 100 && data[i + 1] - data[i] > 70 && data[i + 1] - data[i + 2] > 70) pixels++;
  return pixels;
}

test("Paint a 3D floor and wall through the game camera, then open the published game", async (t) => {
  const { origin, sessions, page, click, read, ready } = await launch(t);
  page.setDefaultTimeout(18000);
  await page.context().addCookies([{ url: origin, name: "session", value: sessions.creator }]);
  await page.goto(origin);
  await click("Create");
  await page.getByLabel("Title").fill("Tile floor");
  await page.getByRole("combobox", { name: "Scene" }).selectOption("3d");
  await click("Create project");
  await ready();
  await click("Game");
  await click("Assets");
  const sprite = encode({ width: 2, height: 1, data: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255]) });
  await page
    .getByLabel("Asset files")
    .setInputFiles({ name: "Lawn.png", mimeType: "image/png", buffer: Buffer.from(sprite) });
  await click("New tilemap");
  const panel = page.getByRole("group", { name: "Tilemap", exact: true });
  await panel.waitFor();
  const actor = (p) => p.actors.at(-1);
  const map = (p) => actor(p).components.find((c) => c.component === "Look").visual.tilemap;
  const orientation = panel.getByLabel("Orientation");
  assert.equal(await orientation.inputValue(), "Floor");
  const canvas = page.locator(".game-stage canvas[tabindex]");
  await panel.getByLabel("Solid map").check();
  await click("Tile 2");
  const brush = panel.getByLabel("Brush", { exact: true });
  await brush.selectOption("fill");
  const { x, y, width, height } = await canvas.boundingBox();
  const cx = x + width / 2,
    cy = y + height / 2;
  await page.mouse.click(cx, cy + height / 8);
  const floor = await read();
  assert.ok(map(floor).solid && map(floor).tiles.every((n) => n === 1));
  assert.ok((await green(canvas)) > 500);
  await click("Undo");
  assert.ok(map(await read()).tiles.every((n) => n === -1));
  await click("Redo");
  assert.deepEqual(map(await read()), map(floor));
  const face = async (value) => {
    await orientation.selectOption(value);
    await canvas.focus();
    await page.evaluate(() => new Promise(requestAnimationFrame));
    await page.keyboard.press("f");
    await page.evaluate(() => new Promise(requestAnimationFrame));
  };
  await face("Side wall");
  assert.ok((await green(canvas)) > 500);
  await face("Wall");
  await click("Tile 1");
  await brush.selectOption("pick");
  await page.mouse.click(cx, cy);
  assert.equal(await panel.getByRole("button", { name: "Tile 2" }).getAttribute("aria-pressed"), "true");
  await page.mouse.click(cx, cy, { button: "right" });
  const wall = await read();
  assert.deepEqual(actor(wall).components.find((c) => c.component === "Place").placement.rotation, [0, 0, 0]);
  assert.equal(map(wall).tiles.filter((n) => n === -1).length, 1);
  await click("Done");
  validateProject(wall, { publish: true });
  await click("Save");
  await page.getByText("Saved to account").waitFor();
  await page.reload();
  await ready();
  assert.deepEqual(await read(), wall);
  await page.locator("#back").click();
  await click("Publish");
  await page.getByRole("checkbox").check();
  await click("Publish now");
  const href = await page.getByRole("link", { name: "Share", exact: true }).getAttribute("href");
  await page.context().clearCookies();
  await page.goto(origin + href);
  const game = new URL(page.url()).searchParams.get("game");
  assert.ok(game);
  const cover = await page.request.get(origin + "/preview/game/" + game + ".png");
  assert.equal(cover.status(), 200);
  assert.equal(decode(await cover.body()).width, 960);
  if (!process.env.LOOM_TEST_BUILD) return;
  await click("Play");
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ timeout: 30000 });
  const guest = page.getByLabel("Playing project");
  for (let i = 0; i < 32; i++) {
    if ((await green(guest)) > 500) return;
    await page.waitForTimeout(120);
  }
  assert.fail("The published wall should be visible in the guest player");
});
