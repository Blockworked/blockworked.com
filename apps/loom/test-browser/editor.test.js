import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { chromium } from "playwright";

const url = "http://127.0.0.1:8796/";
const hardware = process.env.LOOM_WEBGPU === "1";
const headed = process.env.LOOM_HEADED === "1";
const key = "blockloom.draft.v1";

test("edit the GPUI canvas, save, reload and export", async (t) => {
  const browser = await chromium.launch({
    headless: !headed,
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    ignoreDefaultArgs: ["--enable-unsafe-swiftshader"],
    args: hardware
      ? ["--enable-features=Vulkan", "--use-angle=vulkan", headed ? "--ozone-platform=wayland" : "--disable-vulkan-surface"]
      : ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--disable-webgpu"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1120, height: 760 }, colorScheme: "dark" });
  const errors = new Set();
  page.on("pageerror", (error) => errors.add(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.add(message.text().slice(0, 300));
  });
  const draft = () => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
  async function ready() {
    await page.locator('[data-editor="ready"] canvas').waitFor();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  }
  async function drag(x, y, toX, toY) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(toX, toY, { steps: 12 });
    await page.mouse.up();
  }
  async function changed(action) {
    const before = await page.evaluate(k => localStorage.getItem(k), key);
    await action();
    await page.waitForFunction(([k, old]) => localStorage.getItem(k) !== old, [key, before], {timeout: 5000});
    await ready();
    return draft();
  }
  const player = d => d.project.actors[0].strands;
  const click = x => changed(() => page.mouse.click(x, 23));

  await page.goto(url);
  await ready();
  const backend = await page.locator("canvas").evaluate(async canvas => {
    if (!canvas.getContext("webgpu")) return { renderer: "WebGL2" };
    const adapter = await navigator.gpu.requestAdapter();
    const { vendor, architecture, isFallbackAdapter } = adapter.info;
    return { renderer: "WebGPU", vendor, architecture, isFallbackAdapter };
  });
  t.diagnostic(JSON.stringify(backend));
  assert.equal(backend.renderer, hardware ? "WebGPU" : "WebGL2");
  if (hardware) assert.equal(backend.isFallbackAdapter, false);
  await page.bringToFront();
  await page.mouse.click(730, 340);
  await ready();
  const first = await changed(() => drag(112, 183, 531, 179));
  assert.equal(player(first)[0].instructions[0].kind.type, "WhenStarted");
  await page.mouse.click(35, 225);
  await ready();
  const second = await changed(() => drag(112, 155, 531, 230));
  assert.equal(player(second)[0].instructions[1].kind.type, "Move");
  await page.mouse.dblclick(618, 230);
  await page.keyboard.press("Control+a");
  await page.keyboard.type("42");
  await page.keyboard.press("Enter");
  await page.waitForFunction(k => JSON.parse(localStorage.getItem(k)).project.actors[0]
    .strands[0].instructions[1].kind.steps.value === 42, key);
  await ready();
  const edited = await draft();
  if (process.env.LOOM_SCREENSHOT) await page.screenshot({ path: process.env.LOOM_SCREENSHOT });
  const undone = await click(850);
  assert.notDeepEqual(player(undone), player(edited));
  assert.deepEqual(player(await click(850)), player(edited));
  const ground = await click(200);
  assert.equal(ground.selected_actor, ground.project.actors[1].id);
  assert.deepEqual(ground.project.actors[1].strands, []);
  await page.reload();
  await ready();
  assert.deepEqual(await draft(), ground);
  const restored = await click(125);
  assert.deepEqual(restored, edited);

  const [file] = await Promise.all([page.waitForEvent("download"), page.mouse.click(937, 23)]);
  assert.equal(file.suggestedFilename(), "Untitled.blockloom");
  assert.deepEqual(JSON.parse(await readFile(await file.path(), "utf8")), edited.project);
  if (process.env.LOOM_EXPORT) await file.saveAs(process.env.LOOM_EXPORT);
  assert.deepEqual([...errors], []);

  // A second writer or an unreadable save must never silently lose the draft.
  await page.evaluate(k => localStorage.setItem(k, "broken"), key);
  await page.mouse.click(200, 23);
  await ready();
  assert.equal(await page.evaluate(k => localStorage.getItem(k), key), "broken");
  await page.reload();
  await page.locator("#status.error").waitFor();
  assert.match(await page.locator("#status").innerText(), /Unreadable draft/);
  assert.equal(await page.evaluate(k => localStorage.getItem(k), key), "broken");
});
