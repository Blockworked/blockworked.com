import assert from "node:assert/strict";
import test from "node:test";
import { decode } from "fast-png";
import { chromium } from "playwright";
import { local } from "../scripts/local.js";
import { validateProject } from "../src/validate.js";

async function redPixels(canvas) {
  const { data, channels } = decode(await canvas.screenshot({ scale: "css" }));
  let count = 0;
  for (let i = 0; i < data.length; i += channels)
    if (data[i] > 100 && data[i + 1] < 60 && data[i + 2] < 60) count++;
  return count;
}

test("edit native graph nodes and import desktop metadata into the 3D renderer", async (t) => {
  const { origin, sessions, close } = await local();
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
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (e) => {
    if (e.type() === "error") errors.push(e.text().slice(0, 200));
  });
  await page.context().addCookies([{ url: origin, name: "session", value: sessions.creator }]);
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  const read = () => page.evaluate(() => JSON.parse(window.loomWorkspace.read()).project);
  const ready = () => page.frameLocator("#code-frame").locator("[data-editor=ready] canvas").waitFor();
  await page.goto(origin);
  await click("Create");
  await page.getByLabel("Title").fill("Surface study");
  await page.getByRole("combobox", { name: "Scene" }).selectOption("3d");
  await click("Create project");
  await ready();
  await click("Game");
  await page.getByRole("checkbox", { name: "Material", exact: true }).check();
  await click("New graph");
  const node = page.getByLabel("Edit node", { exact: true });
  assert.equal(await node.inputValue(), "12. Mix");
  const source = (project) =>
    project.actors[0].components.find((c) => c.component === "Material").material.shader.source;
  const original = await read();
  validateProject(original, { publish: true });
  await click("Add node");
  assert.equal(await node.inputValue(), "13. Const");
  const constant = await read();
  assert.notEqual(source(original), source(constant));
  await click("Undo");
  assert.deepEqual(await read(), original);
  await click("Redo");
  assert.deepEqual(await read(), constant);
  // Exercise every desktop operation in one reachable graph. The final
  // mix must resolve to the red constant for all UVs and times.
  const graph = {
    nodes: [
      { node: "Const", color: [1, 0, 0, 1] },
      { node: "Uv" },
      { node: "X", x: 1 },
      { node: "Y", x: 1 },
      { node: "Dot", a: 2, b: 3 },
      { node: "Time" },
      { node: "Speed" },
      { node: "Mul", a: 5, b: 6 },
      { node: "Add", a: 4, b: 7 },
      { node: "Sin", x: 8 },
      { node: "Fract", x: 9 },
      { node: "Strength" },
      { node: "Step", edge: 11, x: 10 },
      { node: "Base" },
      { node: "Secondary" },
      { node: "Mix", a: 13, b: 14, t: 12 },
      { node: "Const", color: [2, 2, 2, 2] },
      { node: "Const", color: [3, 3, 3, 3] },
      { node: "Smoothstep", lo: 16, hi: 17, x: 15 },
      { node: "Mix", a: 0, b: 15, t: 18 },
    ],
    output: 19,
  };
  const canvas = page.locator("canvas[aria-label='Game view']");
  const before = await redPixels(canvas);
  await page.getByLabel("Shader graph file").setInputFiles({
    name: "red.wesl",
    mimeType: "text/plain",
    buffer: Buffer.from("// Blockloom ShaderGraph v1: " + JSON.stringify(graph) + "\nno executable code"),
  });
  await page.waitForFunction(() => document.querySelector('[aria-label="Edit node"]')?.value === "20. Mix");
  let delta = 0;
  for (let i = 0; i < 12 && delta < 500; i++) {
    delta = (await redPixels(canvas)) - before;
    if (delta < 500) await page.waitForTimeout(80);
  }
  assert.deepEqual(errors, []);
  assert.ok(delta >= 500, "Imported graph should override the blue surface, gained " + delta + " red pixels");
  await node.selectOption({ index: 0 });
  const blue = page.getByLabel("Blue", { exact: true });
  await blue.fill("0.6");
  await blue.press("Enter");
  const edited = await read();
  validateProject(edited, { publish: true });
  assert.deepEqual(edited.plugin_resources[0].payload[source(edited)].nodes[0].color, [1, 0, 0.6, 1]);
  await click("Save");
  await page.getByText("Saved to account").waitFor();
  await page.reload();
  await ready();
  assert.deepEqual(await read(), edited);
  assert.deepEqual(errors, []);
});
