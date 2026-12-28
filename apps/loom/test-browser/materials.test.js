import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { launch } from "./studio-session.js";
import { validateProject } from "../src/validate.js";
import { materialId } from "../public/materials.js";
import { library } from "../public/model-data.js";

test("save, assign and update a linked material with shared undo and local overrides", async (t) => {
  const { page, origin, ready, click, read } = await launch(t);
  page.setDefaultTimeout(18000);
  await page.goto(origin + "/studio?mode=3d&view=game");
  await ready();
  const material = (p, i = 0) => p.actors[i].components.find((c) => c.component === "Material");
  const field = (name) => page.locator(".actor-surface").getByLabel(name, { exact: true });
  const panel = page.getByRole("group", { name: "Material asset", exact: true });
  const action = (name) => panel.getByRole("button", { name, exact: true }).click();
  const enter = async (name, value) => {
    await field(name).fill(String(value));
    await field(name).press("Enter");
  };
  await field("Material").check();
  await enter("Metallic", 0.6);
  await action("Save material");
  await panel.getByLabel("Material name").fill("Copper");
  await action("Save asset");
  const saved = await read();
  const id = materialId(material(saved));
  assert.equal(library(saved)[id].name, "Copper");
  validateProject(saved, { publish: true });
  const tree = page.frameLocator("#code-frame").locator("[data-editor=ready] canvas");
  await tree.click({ position: { x: 68, y: 128 } });
  await page.waitForFunction(
    (id) => JSON.parse(window.loomWorkspace.read()).selected_actor === id,
    saved.actors[1].id,
  );
  await click("Assets");
  const tray = page.locator(".asset-tray");
  await tray.getByRole("button", { name: "Copper", exact: true }).click();
  await click("Apply to actor");
  await click("Assets");
  const both = await read();
  assert.deepEqual(material(both, 1), material(both));
  await enter("Roughness", 0.3);
  await enter("Metallic", 0.75);
  await action("Revert Roughness");
  const local = await read();
  assert.deepEqual(material(local, 1).source.overrides, ["metallic"]);
  assert.equal(material(local).material.metallic, 0.6);
  await action("Apply to asset");
  await action("Cancel");
  assert.deepEqual(await read(), local);
  await action("Apply to asset");
  await action("Replace asset");
  const updated = await read();
  assert.equal(material(updated).material.metallic, 0.75);
  assert.deepEqual(material(updated, 1), material(updated));
  assert.equal(library(updated)[id].material.material.metallic, 0.75);
  validateProject(updated, { publish: true });
  await click("Undo");
  assert.deepEqual(await read(), local);
  await click("Redo");
  assert.deepEqual(await read(), updated);
  await action("Unlink");
  const detached = await read();
  assert.ok(!material(detached, 1).source);
  assert.deepEqual(material(detached, 1).material, material(updated).material);
  await click("Undo");
  await page.reload();
  await ready();
  assert.deepEqual(await read(), updated);
  const [download] = await Promise.all([page.waitForEvent("download"), action("Export material")]);
  assert.equal(download.suggestedFilename(), "Copper.blockmaterial");
  const buffer = await readFile(await download.path());
  assert.deepEqual(JSON.parse(buffer).material, material(updated).material);
  await click("Assets");
  await page
    .getByLabel("Asset files")
    .setInputFiles({ name: "Brass.blockmaterial", mimeType: "application/json", buffer });
  await tray.getByRole("button", { name: "Brass", exact: true }).dblclick();
  const imported = await read();
  const fresh = materialId(material(imported, 1));
  assert.notEqual(fresh, id);
  assert.equal(library(imported)[fresh].name, "Brass");
  validateProject(imported, { publish: true });
  if (process.env.LOOM_TEST_BUILD) {
    await click("Play");
    await page.getByLabel("Playing project").waitFor();
    await click("Stop");
  }
});
