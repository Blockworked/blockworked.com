import test from "node:test";
import assert from "node:assert/strict";
import { encode } from "fast-png";
import { library } from "../public/model-data.js";
import { validateProject } from "../src/validate.js";
import { launch } from "./studio-session.js";
import { triangleGLB } from "../test/model-fixture.js";

const image = (color) => ({
  name: "Badge.png",
  mimeType: "image/png",
  buffer: Buffer.from(encode({ width: 1, height: 1, data: new Uint8Array([...color, 255]) })),
});

test("Asset folders, cross-scene references and reimport survive history and reopening", async (t) => {
  const { page, origin, read, ready, click } = await launch(t);
  await page.goto(origin + "/studio?view=game");
  await ready();
  await click("Assets");
  const tray = page.locator(".asset-tray");
  const button = (name) => tray.getByRole("button", { name, exact: true });
  const create = async (type, name) => {
    await button("New " + type).click();
    await tray.getByRole("textbox", { name: type + " name" }).fill(name);
    await button("Create").click();
  };
  await create("folder", "Artwork");
  await page.getByLabel("Asset files").setInputFiles(image([220, 20, 0]));
  await button("Badge").dragTo(button("Artwork"));
  await button("Artwork").dblclick();
  await click("List view");
  await button("Badge").click();
  await button("Apply to actor").click();
  await click("Add clip");
  await create("scene", "Night");
  await page.getByLabel("Search assets").fill("Bad");
  await button("Apply to actor").click();
  assert.equal(await tray.locator(".asset-references button").count(), 2);
  await button("Scene 1 / Player").click();
  assert.equal((await read()).scenes.find((s) => s.name === "Scene 1").id, (await read()).active_scene);
  const before = await read();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button("Reimport").click()]);
  await chooser.setFiles(image([0, 220, 20]));
  await page.waitForFunction(() =>
    JSON.parse(window.loomWorkspace.read()).project.plugin_resources.some((r) =>
      Object.values(r.payload).some((v) => v.pixels?.[0] === "00dc14ff"),
    ),
  );
  const updated = await read();
  validateProject(updated, { publish: true });
  const id = Object.keys(library(updated)).find((k) => k.startsWith("image-"));
  for (const scene of updated.scenes)
    assert.equal(scene.actors[0].components.find((c) => c.component === "Look").visual.path, id);
  assert.equal(
    updated.actors[0].components.find((c) => c.component === "Animation").animation.clips[0].sheet.image,
    id,
  );
  await click("Undo");
  assert.deepEqual(await read(), before);
  await click("Redo");
  await page.reload();
  await ready();
  assert.deepEqual(await read(), updated);
  await click("Assets");
  await button("Artwork").dblclick();
  await button("Badge").click();
  assert.ok(await button("Remove asset").isDisabled());
  await page.getByLabel("Move to folder").selectOption({ label: "Project root" });
  await click("Up one folder");
  await button("Artwork").click();
  await click("Remove asset");
  await button("Badge").click();
  if (process.env.LOOM_ROOM_SHOTS)
    await page.screenshot({ path: process.env.LOOM_ROOM_SHOTS + "/library.png" });
  await button("Scenes").dblclick();
  await button("Night").dblclick();
  assert.equal((await read()).scenes.find((s) => s.name === "Night").id, (await read()).active_scene);
});

test("Animate from model creates editable native locomotion states for a skinned GLB", async (t) => {
  const { page, origin, read, ready, click } = await launch(t);
  await page.goto(origin + "/studio?view=game&mode=3d");
  await ready();
  const model = triangleGLB((doc) => {
    doc.animations = ["Idle", "Walk", "Jump"].map((name) => ({ ...doc.animations[0], name }));
  });
  await page
    .getByLabel("Model file")
    .setInputFiles({ name: "Steps.glb", mimeType: "model/gltf-binary", buffer: Buffer.from(model) });
  await click("Animate from model");
  const group = page.getByRole("group", { name: "Animation states" });
  await group.getByLabel("Blend space").selectOption("2");
  await group.getByLabel("Blend point", { exact: true }).selectOption({ index: 1 });
  const y = group.getByLabel("Point Y");
  await y.fill("2");
  await y.press("Enter");
  await group.getByLabel("Preview X").press("End");
  await group.getByLabel("Preview Y").press("End");
  await group.getByText("Walk 100%").waitFor();
  if (process.env.LOOM_ROOM_SHOTS)
    await page.screenshot({ path: process.env.LOOM_ROOM_SHOTS + "/model-states.png" });
  await group.getByLabel("State", { exact: true }).selectOption("Jump");
  const marker = page.getByLabel("Marker", { exact: true });
  await marker.fill("Lift");
  await marker.press("Enter");
  const project = await read();
  const spec = project.actors[0].components.find((c) => c.component === "Animation").animation;
  assert.equal(spec.initial, "Locomotion");
  assert.equal(spec.states[0].blend.points[1].y, 2);
  assert.equal(spec.clips[2].loop_mode, "Once");
  assert.equal(spec.clips[2].markers[0].name, "Lift");
  validateProject(project, { publish: true });
  await page.reload();
  await ready();
  assert.deepEqual(await read(), project);
  if (process.env.LOOM_TEST_BUILD) {
    await click("Play");
    await page.getByLabel("Playing project").waitFor();
    await click("Stop");
  }
  await click("Remove animation states");
  assert.ok(!(await read()).actors[0].components.some((c) => c.component === "Animation"));
  await click("Undo");
  assert.deepEqual(await read(), project);
});
