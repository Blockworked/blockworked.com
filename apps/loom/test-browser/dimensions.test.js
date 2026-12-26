import assert from "node:assert/strict";
import test from "node:test";
import { triangleGLB } from "../test/model-fixture.js";
import { validateProject } from "../src/validate.js";
import { launch } from "./studio-session.js";

async function create3D(page, click) {
  await click("Manage scenes");
  await click("New scene");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Scene name").fill("Atrium");
  await dialog.getByLabel("Scene type").selectOption("3d");
  await click("Create scene");
  await dialog.waitFor({ state: "hidden" });
}
async function openScene(page, click, id) {
  await click("Manage scenes");
  await page.getByRole("dialog").getByRole("combobox", { name: "Scene", exact: true }).selectOption(id);
  await click("Open");
}

test("Mixed scene creation, undo during GPU startup, GLB editing and reopening keep the GPUI session", async (t) => {
  const { page, origin, read, ready, click } = await launch(t);
  page.setDefaultTimeout(20000);
  await page.goto(origin + "/studio?view=game");
  await ready();
  await click("Devices");
  const devices = page.locator(".device-panel");
  await devices.locator(".device-framing").waitFor();
  await click("Game");
  const frame = page.frameLocator("#code-frame").locator("[data-editor=ready] canvas");
  const original = await frame.elementHandle();
  const inspector = page.getByRole("group", { name: "Actor and world" });
  const layer = inspector.getByLabel("Layer", { exact: true });
  const depth = inspector.getByLabel("Z", { exact: true });
  await layer.waitFor();
  const { promise: hold, resolve: release } = Promise.withResolvers();
  await page.route(
    "**/renderer3d.js",
    async (route) => {
      await hold;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    await Promise.all([page.waitForRequest("**/renderer3d.js"), create3D(page, click)]);
    assert.equal((await read()).world.mode, "ThreeD");
    await click("Undo");
    assert.equal((await read()).world.mode, "TwoD");
  } finally {
    release();
  }
  await layer.waitFor();
  await click("Redo");
  await depth.waitFor();
  const [flat, volume] = (await read()).scenes;
  await click("Devices");
  await devices.waitFor();
  await devices.locator(".device-framing").waitFor({ state: "hidden" });
  assert.equal(await devices.locator('canvas[aria-label="Device preview"]').count(), 1);
  await click("Game");
  await depth.fill("2");
  await depth.press("Enter");
  await page.getByLabel("Model file").setInputFiles({
    name: "Flag.glb",
    mimeType: "model/gltf-binary",
    buffer: Buffer.from(triangleGLB()),
  });
  await page.getByRole("button", { name: "Replace model" }).waitFor();
  const model = (await read()).actors[0];
  assert.equal(model.components.find((c) => c.visual).visual.shape, "Model");
  assert.equal(model.components.find((c) => c.placement).placement.position[2], 2);
  await openScene(page, click, flat.id);
  await layer.waitFor();
  assert.ok(await original.evaluate((c) => c.isConnected));
  assert.equal(await page.locator(".game-stage > canvas").count(), 1);
  const mixed = await read();
  validateProject(mixed, { publish: true });
  assert.equal(mixed.world.mode, "TwoD");
  assert.deepEqual(mixed.scenes[1].actors[0], model);
  await page.reload();
  await ready();
  await layer.waitFor();
  await openScene(page, click, volume.id);
  await depth.waitFor();
  assert.deepEqual((await read()).actors[0], model);
  assert.equal(await page.locator(".game-error").innerText(), "");
});

test("Studio follows Switch scene blocks in both directions and restores the edited 2D scene on Stop", async (t) => {
  const { page, origin, read, ready, click } = await launch(t);
  page.setDefaultTimeout(16000);
  await page.goto(origin + "/studio?view=game");
  await ready();
  await create3D(page, click);
  const project = await read();
  const text = (value) => ({ kind: "Text", value });
  const stack = (...blocks) => ({
    id: crypto.randomUUID(),
    x: 0,
    y: 0,
    instructions: blocks.map((kind) => ({ id: crypto.randomUUID(), kind })),
  });
  for (const scene of project.scenes) {
    const actor = scene.actors[0];
    const other = project.scenes.find((s) => s !== scene);
    actor.components = actor.components.filter((c) => c.component !== "Body");
    // With one actor in the 2D scene, fit centers it on every screen.
    if (scene.world.mode === "TwoD") scene.actors = [actor];
    actor.strands = [
      stack({ type: "WhenSceneStarts" }, { type: "Say", text: text("In " + scene.name) }),
      stack({ type: "WhenClicked" }, { type: "SwitchScene", scene: text(other.name), transition: text("Cut") }),
      stack(
        { type: "WhenKeyPressed", key: scene.world.mode === "ThreeD" ? "a" : "space" },
        { type: "SwitchScene", scene: text(other.name), transition: text("Cut") },
      ),
    ];
  }
  const flat = project.scenes[0];
  project.active_scene = flat.id;
  project.world = flat.world;
  project.actors = flat.actors;
  validateProject(project, { publish: true });
  await page.evaluate((project) => {
    localStorage.setItem(
      "blockloom.draft.v1",
      JSON.stringify({ project, selected_actor: project.actors[0].id }),
    );
  }, project);
  await page.reload();
  await ready();
  const canvas = page.locator(".game-stage > canvas");
  const original = await canvas.elementHandle();
  async function check(name, key) {
    if (key) await page.keyboard.press(key, { delay: 250 });
    await page
      .locator(".game-bubbles")
      .getByText("In " + name, { exact: true })
      .waitFor();
    assert.equal(await page.locator("#scene").getAttribute("data-name"), name);
    assert.equal(await page.locator("#selection").textContent(), "Playing " + name);
    assert.equal(await canvas.count(), 1);
    assert.ok(await canvas.evaluate((c) => c === document.activeElement));
    assert.equal(await original.evaluate((c) => c.isConnected), name === flat.name);
    assert.equal(await page.locator(".game-error").innerText(), "");
    return canvas.screenshot();
  }
  await click("Play");
  const first = await check(flat.name);
  const second = await check("Atrium", "Space");
  assert.ok(!first.equals(second));
  await check(flat.name, "a");
  await canvas.click();
  await check("Atrium");
  await click("Stop");
  assert.equal(await page.locator("#scene").getAttribute("data-name"), flat.name);
  assert.equal(await page.locator("#selection").textContent(), "Selected actor: " + flat.actors[0].name);
  await click("Run log");
  await page.getByRole("log").getByText("Switched to Atrium", { exact: true }).first().waitFor();
  assert.ok(await original.evaluate((c) => c.isConnected));
  assert.deepEqual(await read(), project);
});
