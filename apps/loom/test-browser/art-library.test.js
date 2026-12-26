import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import test from "node:test";
import { launch } from "./studio-session.js";
import { validateProject } from "../src/validate.js";
import { library } from "../public/model-data.js";

const visual = (p) => p.actors[0].components.find((c) => c.component === "Look").visual;
const button = (node, name) => node.getByRole("button", { name, exact: true });

for (const model of [false, true]) {
  const label = model ? "Build model for actor" : "Draw for actor";
  test(label + " assigns the new asset and undoes both changes together", async (t) => {
    const { origin, page, ready, read, click } = await launch(t);
    page.setDefaultTimeout(18000);
    await page.goto(origin + "/studio?view=game" + (model ? "&mode=3d" : ""));
    await ready();
    const before = await read();
    await click(label);
    const dialog = page.locator(model ? "#model-builder" : "#drawing-editor");
    await dialog.waitFor();
    assert.equal(await dialog.getByLabel(model ? "Model name" : "Image name").inputValue(), before.actors[0].name);
    if (!model) await dialog.getByLabel("Drawing canvas").click();
    await button(dialog, "Save and use").click();
    await dialog.waitFor({ state: "hidden" });
    const project = await read();
    validateProject(project, { publish: true });
    assert.equal(visual(project).shape, model ? "Model" : "Image");
    const item = library(project)[visual(project).path];
    assert.ok(model ? item.builder : item.drawing);
    assert.equal(project.actors.length, before.actors.length);
    await click("Undo");
    assert.deepEqual(visual(await read()), visual(before));
    assert.deepEqual(library(await read()), library(before));
    await click("Redo");
    await click(model ? "Edit actor model" : "Edit actor drawing");
    await dialog.waitFor();
  });
}

test("Artwork is kept without replacing an actor's newer look during an edit", async (t) => {
  const { origin, page, ready, read, click } = await launch(t);
  page.setDefaultTimeout(18000);
  await page.goto(origin + "/studio?view=game");
  await ready();
  const before = await read();
  await click("Draw for actor");
  const dialog = page.locator("#drawing-editor");
  await dialog.getByLabel("Drawing canvas").click();
  // Commit a concurrent change through the same scene command as the inspector.
  await page.locator('input[type=color][name=color]').evaluate((input) => {
    input.value = "#123456";
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  assert.equal(visual(await read()).color, "#123456");
  await button(dialog, "Save and use").click();
  assert.deepEqual((await dialog.locator('[role="alert"]').allTextContents()).filter(Boolean), []);
  await dialog.waitFor({ state: "hidden" });
  await page.locator("#notice").getByText(/Actor changed/).waitFor();
  const project = await read();
  validateProject(project, { publish: true });
  assert.deepEqual(visual(project), { ...visual(before), color: "#123456" });
  assert.ok(Object.values(library(project)).some((item) => item.drawing?.shapes.length));
  await click("Assets");
  const tray = page.locator(".asset-tray");
  await button(tray, "Apply to actor").click();
  assert.equal(visual(await read()).shape, "Image");
});

test("A 2D project can import an editable GLB and add a 3D scene to use it", async (t) => {
  const { origin, page, ready, read, click } = await launch(t);
  page.setDefaultTimeout(16000);
  await page.goto(origin + "/studio?view=game");
  await ready();
  await click("Assets");
  const tray = page.locator(".asset-tray");
  await button(tray, "New model").click();
  const builder = page.locator("#model-builder");
  await builder.locator(".builder-loading").waitFor({ state: "hidden" });
  await button(builder, "Save model").click();
  const downloading = page.waitForEvent("download");
  await button(tray, "Save GLB").click();
  const file = await downloading;
  const input = page.getByLabel("Asset files");
  assert.match(await input.getAttribute("accept"), /\.glb/);
  await input.setInputFiles({
    name: "Rocket.glb",
    mimeType: "model/gltf-binary",
    buffer: await readFile(await file.path()),
  });
  await button(tray, "Rocket").click();
  assert.ok(await button(tray, "Apply to actor").isDisabled());
  assert.ok(await button(tray, "Edit model").isEnabled());
  assert.ok(await button(tray, "Reimport").isEnabled());
  await tray.getByText("Open a 3D scene to use this asset.").waitFor();
  await button(tray, "New 3D scene").click();
  const form = tray.locator(".asset-create");
  assert.equal(await form.locator("select").inputValue(), "3d");
  await form.locator("input").fill("Launch");
  await button(form, "Create").click();
  await button(tray, "Apply to actor").click();
  const p = await read();
  validateProject(p, { publish: true });
  assert.equal(p.world.mode, "ThreeD");
  assert.equal(library(p)[visual(p).path].name, "Rocket");
  await page.getByLabel("Model file").setInputFiles({
    name: "Another.glb",
    mimeType: "model/gltf-binary",
    buffer: await readFile(await file.path()),
  });
  await button(tray, "Another").waitFor();
  await click("Assets");
  await click("Edit actor model");
  await builder.waitFor();
  assert.equal(await builder.getByLabel("Model name").inputValue(), "Another");
});

for (const model of [false, true]) {
  test(`Studio ${model ? "model" : "drawing"} survives assignment, editing, undo and reload`, async (t) => {
    const { origin, page, ready, read, click, sessions } = await launch(t);
    await page.context().addCookies([{ url: origin, name: "session", value: sessions.creator }]);
    await page.goto(origin + "/studio?view=game" + (model ? "&mode=3d" : ""));
    await ready();
    await click("Assets");
    const tray = page.locator(".asset-tray");
    const dialog = page.locator(model ? "#model-builder" : "#drawing-editor");
    const edit = async (second) => {
      if (second) {
        await click("Assets");
        await click(model ? "Edit actor model" : "Edit actor drawing");
      } else await button(tray, model ? "New model" : "New drawing").click();
      await dialog.waitFor();
      if (!second) await dialog.getByLabel(model ? "Model name" : "Image name").fill("Beacon");
      if (model) {
        await button(dialog, second ? "Cylinder" : "Sphere").click();
      } else {
        await button(dialog, second ? "Ellipse" : "Rectangle").click();
        const canvas = await dialog.locator("canvas").boundingBox();
        const at = (fraction) => [canvas.x + canvas.width * fraction, canvas.y + canvas.height * fraction];
        await page.mouse.move(...at(second ? 0.5 : 0.3));
        await page.mouse.down();
        await page.mouse.move(...at(0.7), { steps: 4 });
        await page.mouse.up();
      }
      await button(dialog, model ? "Save model" : "Save image").click();
      await dialog.waitFor({ state: "hidden" });
    };
    const check = async (count) => {
      const p = await read();
      validateProject(p, { publish: true });
      const look = visual(p);
      const asset = library(p)[look.path];
      assert.equal(asset.name, "Beacon");
      assert.equal(model ? asset.builder.parts.length : asset.drawing.shapes.length, count);
      assert.equal(Object.keys(library(p)).length, 1);
      return look.path;
    };
    await edit(false);
    await button(tray, "Apply to actor").click();
    const count = model ? 2 : 1;
    const first = await check(count);
    await edit(true);
    assert.ok(await tray.isHidden());
    const second = await check(count + 1);
    assert.notEqual(first, second);
    await click("Undo");
    assert.equal(await check(count), first);
    await click("Redo");
    assert.equal(await check(count + 1), second);
    await page.reload();
    await ready();
    assert.equal(await check(count + 1), second);
    // Follow the reference in the GPUI actor tree, even with an asset filter.
    await click("Code");
    await click("Assets");
    await tray.locator('input[type="search"]').fill("No matches");
    await click("Close assets");
    const tree = page.frameLocator("#code-frame").locator("[data-editor=ready] canvas").first();
    await tree.dblclick({ position: { x: 83, y: 96 } });
    await button(tray, "Beacon").waitFor();
    assert.equal(await button(tray, "Beacon").getAttribute("aria-pressed"), "true");
    await click("Game");
    const downloading = page.waitForEvent("download");
    await button(tray, model ? "Save GLB" : "Save PNG").click();
    const file = await downloading;
    const extension = model ? ".glb" : ".png";
    assert.equal(file.suggestedFilename(), "Beacon" + extension);
    if (process.env.LOOM_ART_FILES) await file.saveAs(process.env.LOOM_ART_FILES + "/Beacon" + extension);
    await page.getByLabel("Asset files").setInputFiles({
      name: "Copy" + extension,
      mimeType: model ? "model/gltf-binary" : "image/png",
      buffer: await readFile(await file.path()),
    });
    await button(tray, "Copy").click();
    const p = await read();
    validateProject(p, { publish: true });
    const copy = Object.values(library(p)).find((item) => item.name === "Copy");
    const field = model ? "builder" : "drawing";
    assert.deepEqual(copy[field], library(p)[second][field]);
    await click("Save to account");
    await page.waitForURL(/\/studio\?id=/);
    await ready();
    assert.deepEqual(library(await read()), library(p));
    await click("Assets");
    await button(tray, "Copy").click();
    await button(tray, model ? "Edit model" : "Edit drawing").click();
    await dialog.waitFor();
  });
}

test("The block editor inspector opens the selected actor's scene and asset tools", async (t) => {
  const { origin, page, ready, read, click } = await launch(t);
  await page.goto(origin + "/studio");
  await ready();
  const original = await read();
  // The GPUI inspector is drawn into the iframe's canvas.
  const code = page.frameLocator("#code-frame").locator("[data-editor=ready] canvas").first();
  const inspect = async (y) => {
    const bounds = await code.boundingBox();
    await code.click({ position: { x: bounds.width - 120, y } });
  };
  await inspect(59);
  await page.getByRole("group", { name: "Scene components" }).waitFor();
  for (const [y, label] of [[348, "Appearance"], [382, "Physics"], [417, "World"]]) {
    await click("Inspector");
    await inspect(y);
    await page.waitForFunction((label) => document.activeElement.textContent === label, label);
  }
  await click("Inspector");
  await inspect(452);
  await page.locator(".asset-tray").waitFor();
  assert.deepEqual(await read(), original);
});
