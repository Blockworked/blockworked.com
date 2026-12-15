import assert from "node:assert/strict";
import test from "node:test";
import { decode, encode } from "fast-png";
import { chromium } from "playwright";
import { local } from "../scripts/local.js";
import { validateProject } from "../src/validate.js";

async function launch(t) {
  const { origin, close, sessions } = await local();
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
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on("pageerror", (e) => {
    console.error(e.message);
    errors.push(e.message);
  });
  page.on("console", (m) => {
    if (m.type() === "error" || m.text().includes("valid CSS color")) errors.push(m.text().slice(0, 200));
  });
  t.after(() => assert.deepEqual(errors, []));
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  const read = () => page.evaluate(() => JSON.parse(window.loomWorkspace.read()).project);
  const ready = () => page.frameLocator("#code-frame").locator("[data-editor=ready] canvas").waitFor();
  return { origin, sessions, page, click, read, ready };
}

test("Asset tray saves a sprite sheet, scrubs markers and plays both cells after publication", async (t) => {
  const { origin, sessions, page, click, read, ready } = await launch(t);
  await page.context().addCookies([{ url: origin, name: "session", value: sessions.creator }]);
  await page.goto(origin);
  await click("Create");
  await page.getByLabel("Title").fill("Two colors");
  await click("Create project");
  await ready();
  await click("Game");
  await click("Assets");
  const sprite = encode({ width: 2, height: 1, data: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255]) });
  await page
    .getByLabel("Asset files")
    .setInputFiles({ name: "Flag.png", mimeType: "image/png", buffer: Buffer.from(sprite) });
  const flag = page.getByRole("button", { name: "Flag", exact: true });
  const view = page.locator(".game-stage canvas");
  const { width, height } = await view.boundingBox();
  await flag.dragTo(view, { targetPosition: { x: width / 2, y: height * 0.16 } });
  await page.getByRole("button", { name: "Add clip" }).waitFor();
  const handle = page.getByRole("separator", { name: "Asset tray height" });
  const tray = page.locator(".asset-tray");
  const original = (await tray.boundingBox()).height;
  await handle.press("ArrowUp");
  assert.ok((await tray.boundingBox()).height > original);
  await click("Add clip");
  const sheet = page.getByRole("group", { name: "Sprite sheet" });
  const set = async (label, value) => {
    const input = sheet.getByLabel(label, { exact: true });
    await input.fill(value);
    await input.press("Enter");
  };
  await set("Columns", "2");
  await click("Frame 1");
  await page.keyboard.press("End");
  await set("Marker", "Green");
  await set("FPS", "3");
  await click("Show collider");
  if (process.env.LOOM_ROOM_SHOTS)
    await page.screenshot({ path: process.env.LOOM_ROOM_SHOTS + "/clips.png" });
  await click("Preview clip");
  await click("Pause clip");
  const p = await read();
  validateProject(p, { publish: true });
  const clip = p.actors[0].components.find((c) => c.component === "Animation").animation.clips[0];
  assert.deepEqual(clip.markers, [{ name: "Green", frame: 1 }]);
  assert.equal(clip.fps, 3);
  assert.equal(clip.sheet.count, 2);
  await click("Undo");
  assert.equal(
    (await read()).actors[0].components.find((c) => c.component === "Animation").animation.clips[0].fps,
    8,
  );
  await click("Redo");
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
  const share = new URL(page.url()).searchParams.get("share");
  const cover = await page.request.get(origin + "/preview/share/" + share + ".png");
  assert.equal(cover.status(), 200);
  assert.ok(decode(await cover.body()).width === 960);
  await click("Play");
  const canvas = page.getByLabel("Playing project");
  let red = false,
    green = false;
  for (let i = 0; i < 16 && !(red && green); i++) {
    const { data, channels } = decode(await canvas.screenshot());
    for (let j = 0; j < data.length; j += channels) {
      if (data[j] > 245 && data[j + 1] < 10 && data[j + 2] < 10) red = true;
      if (data[j + 1] > 245 && data[j] < 10 && data[j + 2] < 10) green = true;
    }
    await page.waitForTimeout(70);
  }
  assert.ok(red && green, "both sprite frames should be drawn");
});

test("Asset tray imports reusable meshes and palettes, filters and removes unused entries", async (t) => {
  const { origin, page, click, read, ready } = await launch(t);
  await page.goto(origin + "/studio?view=game&mode=3d");
  await ready();
  await click("Assets");
  await page.getByLabel("Asset files").setInputFiles([
    {
      name: "Triangle.obj",
      mimeType: "text/plain",
      buffer: Buffer.from("v 0 1 0\nv -1 -1 0\nv 1 -1 0\nf 1 2 3\n"),
    },
    {
      name: "Lights.gpl",
      mimeType: "text/plain",
      buffer: Buffer.from("GIMP Palette\nName: Lights\n#\n255 0 0 Red\n"),
    },
  ]);
  await click("Lights");
  await click("Load palette");
  await page.locator(".palette-swatches button").first().click();
  await page.getByLabel("Search assets").fill("tri");
  assert.equal(await page.locator(".asset-item").count(), 1);
  await click("Apply to actor");
  const p = await read();
  validateProject(p, { publish: true });
  assert.equal(p.actors[0].components.find((c) => c.component === "Look").visual.shape, "Model");
  assert.ok(await page.getByRole("button", { name: "Remove asset" }).isDisabled());
  await click("Undo");
  await click("Remove asset");
  assert.equal((await read()).plugin_resources.length, 1);
  await click("Undo");
  await page.reload();
  await ready();
  await click("Assets");
  await click("Triangle");
  const title = page.getByLabel("Asset name");
  await title.fill("Fin");
  await title.press("Enter");
  await click("Fin");
  await click("Undo");
  await click("Triangle");
});
