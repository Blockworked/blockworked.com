import { strict as assert } from "node:assert";
import test from "node:test";
import { chromium } from "playwright";
import { local } from "../scripts/local.js";

const hardware = process.env.LOOM_WEBGPU === "1";
const headed = process.env.LOOM_HEADED === "1";
const key = "blockloom.draft.v1";
const actor = (draft) => draft.project.actors[0];
const position = (draft) => actor(draft).components.find((c) => c.component === "Place").placement.position;
const paint = (page) =>
  page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

// Measure the rendered starter Player. Gravity changes Y during playback, so find its center
// from the actual composited image instead of sampling a fixed pixel or inspecting VM state.
async function playerCenter(canvas) {
  const png = await canvas.screenshot({ scale: "css" });
  return canvas.evaluate(async (_, encoded) => {
    const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const { width, height } = image;
    const ctx = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
    ctx.drawImage(image, 0, 0);
    image.close();
    const pixels = ctx.getImageData(0, 0, width, height).data;
    let x = 0,
      y = 0,
      count = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const pixel = i / 4;
      if (pixels[i] > 110 || pixels[i + 1] < 120 || pixels[i + 2] < 220) continue;
      x += pixel % width;
      y += Math.floor(pixel / width);
      count++;
    }
    if (count < 2000) return null;
    return [x / count - width / 2, height / 2 - y / count];
  }, png.toString("base64"));
}

test("Game edits, GPUI script, VM playback and reload share a single draft", async (t) => {
  const site = await local();
  t.after(() => site.close());
  const browser = await chromium.launch({
    headless: !headed,
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    ignoreDefaultArgs: ["--enable-unsafe-swiftshader"],
    args: hardware
      ? [
          "--enable-features=Vulkan",
          "--use-angle=vulkan",
          headed ? "--ozone-platform=wayland" : "--disable-vulkan-surface",
        ]
      : ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--disable-webgpu"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 1120, height: 812 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text().slice(0, 300));
  });
  const draft = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), key);
  const game = page.locator(".game-view");
  const canvas = game.getByLabel("Game view", { exact: true });
  const tool = (name) =>
    name === "undo-2"
      ? page.getByRole("button", { name: "Undo", exact: true })
      : name === "redo-2"
        ? page.getByRole("button", { name: "Redo", exact: true })
        : name === "play"
          ? page.locator("#run")
          : game.locator(`[data-tool="${name}"]`);
  const field = game.locator("input[name=x]");
  async function drag(x, y, toX, toY) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(toX, toY, { steps: 12 });
    await page.mouse.up();
  }

  await page.goto(site.origin + "/studio?view=game");
  const backend = hardware ? "WebGPU" : "WebGL2";
  const ready = game.locator(".game-status").getByText(backend);
  await ready.waitFor();
  await page.frameLocator("#code-frame").locator('[data-editor="ready"] canvas').waitFor();
  await tool("reset").click();
  await field.fill("24");
  await field.press("Enter");
  assert.equal(position(await draft())[0], 24);
  const stage = await canvas.boundingBox();
  const x = stage.x + stage.width / 2 + 24,
    y = stage.y + stage.height / 2 - 160;
  await drag(x, y, x + 50, y + 40);
  assert.deepEqual(position(await draft()), [74, 120, 0]);
  await tool("undo-2").click();
  assert.deepEqual(position(await draft()), [24, 160, 0]);
  await tool("redo-2").click();

  await page.locator("#code-tab").click();
  const code = page.frameLocator("#code-frame").locator('[data-editor="ready"] canvas');
  await code.waitFor();
  for (const surface of [canvas, code]) {
    const graphics = await surface.evaluate(async (c) => {
      const gpu = c.getContext("webgpu");
      if (!gpu) return { renderer: "WebGL2" };
      const adapter = await navigator.gpu.requestAdapter();
      return {
        renderer: "WebGPU",
        vendor: adapter.info.vendor,
        fallback: adapter.info.isFallbackAdapter,
        format: gpu.getConfiguration().format,
        preferred: navigator.gpu.getPreferredCanvasFormat(),
      };
    });
    t.diagnostic(JSON.stringify(graphics));
    assert.equal(graphics.renderer, backend);
    if (hardware) {
      assert.equal(graphics.fallback, false);
      assert.equal(graphics.format, graphics.preferred);
    }
  }
  const box = await code.boundingBox();
  box.x += 224;
  box.y -= 48;

  async function addBlock(from, to, index) {
    await paint(page);
    await drag(box.x + 112, box.y + from, box.x + 531, box.y + to);
    await page.waitForFunction(
      ([k, i]) => JSON.parse(localStorage.getItem(k)).project.actors[0].strands[0]?.instructions[i],
      [key, index],
    );
  }
  // Let the palette finish expanding before the first drag.
  await paint(page);
  await addBlock(183, 179, 0);
  await page.mouse.click(box.x + 35, box.y + 225);
  await addBlock(155, 230, 1);
  await paint(page);
  await page.mouse.dblclick(box.x + 618, box.y + 230);
  await page.keyboard.press("Control+a");
  await page.keyboard.type("42");
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    (k) =>
      JSON.parse(localStorage.getItem(k)).project.actors[0].strands[0].instructions[1].kind.steps.value ===
      42,
    key,
  );
  const edited = await draft();
  assert.deepEqual(
    actor(edited).strands[0].instructions.map((i) => i.kind.type),
    ["WhenStarted", "Move"],
  );
  assert.deepEqual(position(edited), [74, 120, 0]);
  assert.deepEqual(edited.project.scenes[0].actors, edited.project.actors);

  await page.locator("#game-tab").click();
  await page.reload();
  await ready.waitFor();
  await page.frameLocator("#code-frame").locator('[data-editor="ready"] canvas').waitFor();
  await tool("reset").click();
  assert.equal(await field.inputValue(), "74");
  assert.deepEqual(await draft(), edited);
  await paint(page);
  async function expectPlayer(x, y) {
    const deadline = Date.now() + 15000;
    const error = game.locator(".game-error");
    let center;
    do {
      if (await error.isVisible()) assert.fail(await error.innerText());
      center = await playerCenter(canvas);
      if (center && Math.abs(center[0] - x) < 2 && (y === undefined || Math.abs(center[1] - y) < 2)) {
        return center;
      }
    } while (Date.now() < deadline);
    assert.fail(`Expected Player at ${x},${y ?? "*"}, got ${JSON.stringify(center)}`);
  }
  if (process.env.STUDIO_CHECK) await page.screenshot({ path: process.env.STUDIO_CHECK });
  const before = await expectPlayer(74, 120);
  await tool("play").click();
  assert.ok(await field.isDisabled());
  const moved = await expectPlayer(before[0] + 42);
  await tool("play").click();
  assert.ok(await field.isEnabled());
  assert.deepEqual(await expectPlayer(74, 120), before);
  assert.deepEqual(await draft(), edited);
  assert.deepEqual(errors, []);
  t.diagnostic(`${backend} Player moved ${(moved[0] - before[0]).toFixed(1)}px, restored after Stop`);
});
