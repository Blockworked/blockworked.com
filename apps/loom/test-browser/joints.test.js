import { stageEngine, gpuOptions } from "./hosted-fixture.js";
import assert from "node:assert/strict";
import test from "node:test";
import { decode } from "fast-png";
import { chromium } from "playwright";
import { local } from "../scripts/local.js";
import { validateProject } from "../src/validate.js";

test("3D joints support motors, multiple constraints, undo and reload", async (t) => {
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
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.goto(origin + "/studio?mode=3d&view=game");
  await page.getByText(build ? /^Web(GPU|GL2)$/ : process.env.LOOM_3D_WEBGPU ? "WebGPU" : "WebGL2", { exact: true }).waitFor();
  await ready();
  const initial = await read();
  const group = page.getByRole("group", { name: "Joints", exact: true });
  const field = (name) => group.getByLabel(name, { exact: true });
  const enter = async (name, value) => {
    await field(name).fill(String(value));
    await field(name).press("Enter");
  };
  const links = (p) =>
    p.actors[0].components.filter((c) => c.component === "Constraint").map((c) => c.constraint);
  await click("Add joint");
  await enter("Joint name", "Axle");
  await field("Joint type").selectOption("Hinge");
  await field("Connect to").selectOption(initial.actors[1].id);
  await field("Joint motor").selectOption("Velocity");
  await enter("Speed (°/s)", 90);
  await click("Add joint");
  await field("Joint type").selectOption("Distance");
  await enter("Max length", 2.5);
  const both = await read();
  validateProject(both, { publish: true });
  assert.equal(links(both).length, 2);
  assert.equal(links(both)[0].name, "Axle");
  assert.equal(links(both)[0].target, initial.actors[1].id);
  assert.equal(links(both)[0].motor.target, 90);
  assert.equal(links(both)[1].max_distance, 2.5);
  await click("Remove joint");
  await click("Undo");
  assert.deepEqual(await read(), both);
  await click("Redo");
  const joined = await read();
  assert.equal(links(joined).length, 1);
  await page.reload();
  await ready();
  assert.deepEqual(await read(), joined);
  async function play() {
    await click("Play");
    const preview = page.getByLabel("Playing project");
    const game = await (await preview.elementHandle()).contentFrame();
    await game.waitForFunction(() => window.blockloom?.game_ready());
    await page.waitForTimeout(1050);
    const { data, channels, width } = decode(await preview.screenshot());
    let matches = 0,
      sum = 0;
    for (let i = 0; i < data.length; i += channels) {
      if (data[i + 2] > 170 && data[i + 2] - data[i] > 95 && data[i + 1] > 75) {
        matches++;
        sum += Math.floor(i / channels / width);
      }
    }
    assert.ok(matches > 80);
    await click("Stop");
    return sum / matches;
  }
  // Actor tree and delete confirmation live on the GPUI canvas.
  const tree = page.frameLocator("#code-frame").locator("[data-editor=ready] canvas");
  const tap = (x, y) => tree.click({ position: { x, y } });
  const count = (n) =>
    page.waitForFunction((n) => JSON.parse(window.loomWorkspace.read()).project.actors.length === n, n);
  await tap(110, 733);
  await count(3);
  const copied = await read();
  const other = copied.actors.find((a) => joined.actors.every((old) => old.id !== a.id));
  const copy = other.components.find((c) => c.component === "Constraint").constraint;
  assert.notEqual(copy.id, links(joined)[0].id);
  assert.equal(copy.target, joined.actors[1].id);
  validateProject(copied, { publish: true });
  await click("Undo");
  assert.deepEqual(await read(), joined);
  await tap(68, 128);
  await page.waitForFunction(
    (id) => JSON.parse(window.loomWorkspace.read()).selected_actor === id,
    joined.actors[1].id,
  );
  await tap(179, 733);
  await page.waitForTimeout(350);
  await tap(831, 424);
  await count(1);
  const removed = await read();
  assert.equal(links(removed).length, 0);
  validateProject(removed, { publish: true });
  await click("Undo");
  assert.deepEqual(await read(), joined);
  await click("Redo");
  assert.deepEqual(await read(), removed);
  await click("Undo");
  await tap(68, 96);
  await page.waitForFunction(
    (id) => JSON.parse(window.loomWorkspace.read()).selected_actor === id,
    joined.actors[0].id,
  );
  const y = build ? await play() : null;
  await click("Remove joint");
  assert.equal(links(await read()).length, 0);
  if (build) assert.ok((await play()) > y + 30, "detached actor should fall");
  assert.deepEqual(errors, []);
});
