import assert from "node:assert/strict";
import test from "node:test";
import { decode, encode } from "fast-png";
import { launch } from "./studio-session.js";
import { validateProject } from "../src/validate.js";

test("Paint a map, undo whole strokes, save to account and play as a guest", async (t) => {
  const { origin, sessions, page, click, read, ready } = await launch(t);
  await page.context().addCookies([{ url: origin, name: "session", value: sessions.creator }]);
  await page.goto(origin);
  await click("Create");
  await page.getByLabel("Title").fill("Tile test");
  await click("Create project");
  await ready();
  await click("Game");
  await click("Assets");
  const sprite = encode({ width: 2, height: 1, data: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255]) });
  await page
    .getByLabel("Asset files")
    .setInputFiles({ name: "Bricks.png", mimeType: "image/png", buffer: Buffer.from(sprite) });
  // Delay the Studio module independently of the GPUI frame.
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  await page.route("**/blockloom_web.bin", async (route) => {
    await gate;
    await route.continue();
  });
  await click("New tilemap");
  try {
    await page.getByRole("button", { name: "Loading brushes…" }).waitFor();
    assert.equal((await read()).actors.length, 2);
  } finally {
    release();
  }
  const panel = page.getByRole("group", { name: "Tilemap", exact: true });
  await panel.waitFor();
  const canvas = page.locator(".game-stage canvas[tabindex]");
  const map = (p) => p.actors.at(-1).components.find((c) => c.component === "Look").visual.tilemap;
  const input = async (name, value) => {
    const field = panel.getByLabel(name, { exact: true });
    await field.fill(value);
    await field.press("Enter");
  };
  await input("Map columns", "12");
  await panel.getByLabel("Solid map").check();
  await click("Tile 2");
  await panel.getByLabel("Brush", { exact: true }).selectOption("line");
  const { x, y, width, height } = await canvas.boundingBox();
  const cx = x + width / 2,
    cy = y + height / 2;
  await page.mouse.move(cx - 65, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 65, cy, { steps: 8 });
  await page.mouse.up();
  const first = map(await read());
  assert.equal(first.width, 12);
  assert.ok(first.solid && first.tiles.filter((t) => t === 1).length >= 3);
  await click("Undo");
  assert.ok(map(await read()).tiles.every((t) => t === -1));
  await click("Redo");
  assert.deepEqual(map(await read()), first);
  await click("Tile 1");
  await panel.getByLabel("Brush", { exact: true }).selectOption("fill");
  await page.mouse.click(cx + 30, cy + 38);
  await panel.getByText("Tile properties").click();
  await input("Animation frames", "1, 2");
  await input("FPS", "3");
  await panel.getByLabel("Region").selectOption("Water");
  await panel.getByLabel("Pass through").check();
  const p = await read();
  assert.ok(map(p).tiles.every((t) => t !== -1));
  assert.deepEqual(map(p).passable, [0]);
  assert.deepEqual(map(p).animations, [{ tile: 0, frames: [0, 1], fps: 3 }]);
  assert.deepEqual(map(p).regions, [{ tile: 0, kind: "Water" }]);
  validateProject(p, { publish: true });
  if (process.env.LOOM_ROOM_SHOTS)
    await page.screenshot({ path: process.env.LOOM_ROOM_SHOTS + "/tilemap.png" });
  await click("Save");
  await page.getByText("Saved to account").waitFor();
  await page.reload();
  await ready();
  assert.deepEqual(await read(), p);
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
  assert.ok(decode(await cover.body()).width === 960);
  if (!process.env.LOOM_TEST_BUILD) return;
  await click("Play");
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ timeout: 30000 });
  const guestCanvas = page.getByLabel("Playing project");
  let red = false,
    green = false;
  for (let i = 0; i < 16 && !(red && green); i++) {
    const { data, channels } = decode(await guestCanvas.screenshot());
    for (let j = 0; j < data.length; j += channels) {
      if (data[j] > 245 && data[j + 1] < 10 && data[j + 2] < 10) red = true;
      if (data[j + 1] > 245 && data[j] < 10 && data[j + 2] < 10) green = true;
    }
    await page.waitForTimeout(70);
  }
  assert.ok(red && green, "animated tiles should be drawn");
});
