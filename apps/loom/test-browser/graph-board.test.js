import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { launch } from "./studio-session.js";
import { graphFor, parseGraph } from "../public/shader-graph.js";

const graph = {
  nodes: [{ node: "Base" }, { node: "Sin", x: 0 }, { node: "Mul", a: 0, b: 1 }, { node: "Time" }],
  output: 2,
};
function saved(project) {
  const source = project.actors[0].components.find((c) => c.component === "Material").material.shader.source;
  return graphFor(project.plugin_resources, source);
}

test("Pan, move and rewire shader nodes, retry a cycle, check WESL and export a desktop graph", async (t) => {
  const { page, origin, click, read, ready } = await launch(t);
  page.setDefaultTimeout(16000);
  await page.goto(origin + "/studio?view=game&mode=3d");
  await ready();
  await page.getByRole("checkbox", { name: "Material", exact: true }).check();
  await click("New graph");
  await click("Node graph");
  await click("Node 7 Constant");
  const red = page.getByLabel("Red", { exact: true });
  await red.fill("99000");
  await click("Node 12 input A from node 1");
  assert.equal(await red.inputValue(), "99000");
  await red.press("Escape");
  assert.equal(await red.inputValue(), "0.5");
  await click("Node 12 Mix");
  const canvas = page.getByRole("region", { name: "Shader nodes" });
  const rect = await canvas.boundingBox();
  const pan = () => canvas.evaluate((el) => el.scrollLeft);
  const before = await pan();
  assert.ok(before > 0);
  await page.mouse.move(rect.x + 30, rect.y + rect.height - 45);
  await page.mouse.down();
  await page.mouse.move(rect.x + 150, rect.y + rect.height - 45, { steps: 6 });
  await page.mouse.up();
  assert.ok((await pan()) < before);
  await click("Done");
  await page.getByLabel("Shader graph file").setInputFiles({
    name: "signal.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(graph)),
  });
  await page.waitForFunction(() => document.querySelector('[aria-label="Edit node"]')?.value === "3. Mul");
  const initial = await read();
  assert.deepEqual(saved(initial), graph);
  await click("Node graph");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const source = button("Node 4 Time");
  const p = await source.boundingBox();
  await page.mouse.move(p.x + 40, p.y + 10);
  await page.mouse.down();
  await page.mouse.move(p.x + 40, p.y + 110, { steps: 6 });
  await page.mouse.up();
  assert.ok((await source.boundingBox()).y > p.y + 80);
  await click("Node 2 input X from node 1");
  await click("Node 3 Multiply");
  await page.getByText("A shader node cannot depend on its own output.").waitFor();
  assert.deepEqual(await read(), initial);
  await click("Node 4 Time");
  assert.equal(saved(await read()).nodes[1].x, 3);
  assert.ok((await source.boundingBox()).y > p.y + 80);
  await click("Arrange");
  const target = button("Node 3 input A from node 1");
  await source.locator("i").dragTo(target);
  assert.equal(saved(await read()).nodes[2].a, 3);
  await click("Node 3 input B from node 2");
  await page.keyboard.press("Escape");
  assert.equal(await canvas.isVisible(), true);
  await click("Zoom into graph");
  await button("120%").waitFor();
  if (process.env.LOOM_ROOM_SHOTS)
    await page.screenshot({ path: process.env.LOOM_ROOM_SHOTS + "/graph.png" });
  await click("Done");
  await click("Undo");
  assert.equal(saved(await read()).nodes[2].a, 0);
  await click("Redo");
  const updated = await read();
  assert.equal(saved(updated).nodes[2].a, 3);
  await click("Check shader");
  const status = page.locator(".graph-check");
  await page.waitForFunction(
    () => !document.querySelector(".graph-check")?.textContent.startsWith("Checking"),
  );
  assert.equal(await status.textContent(), "Shader check passed.");
  const [file] = await Promise.all([page.waitForEvent("download"), click("Export WESL")]);
  const code = await readFile(await file.path(), "utf8");
  assert.deepEqual(parseGraph(code), saved(updated));
  assert.match(code, /fn graph_main/);
  await page.getByLabel("Check WESL file").setInputFiles({
    name: "changed.wesl",
    mimeType: "text/plain",
    buffer: Buffer.from(code.replaceAll("fn graph_main", "fn changed")),
  });
  await page.waitForFunction(
    () => !document.querySelector(".graph-check")?.textContent.startsWith("Checking"),
  );
  assert.match(await status.textContent(), /no graph_main/);
  assert.deepEqual(await read(), updated);
  await page.reload();
  await ready();
  assert.deepEqual(await read(), updated);
});
