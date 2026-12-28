import assert from "node:assert/strict";
import test from "node:test";
import { launch } from "./studio-session.js";
import { library } from "../public/model-data.js";
import { validateProject } from "../src/validate.js";

test("prefab authoring, placement, per-property undo, Apply and Unpack share GPUI history", async (t) => {
  const { origin, page, click, read, ready } = await launch(t);
  await page.goto(origin + "/studio?view=game");
  await ready();
  const panel = page.getByRole("group", { name: "Prefab", exact: true });
  const field = page.getByRole("group", { name: "Actor and world" });
  const change = async (name, value) => {
    const input = field.getByLabel(name, { exact: true });
    await input.fill(String(value));
    await input.press("Enter");
  };
  const look = (a) => a.components.find((c) => c.component === "Look").visual;
  const link = (a) => a.components.find((c) => c.component === "Prefab")?.prefab;
  await click("Create prefab");
  await panel.getByText("No overrides on this actor").waitFor();
  const made = await read();
  const source = link(made.actors[0]).source.path;
  assert.equal(library(made)[source].name, "Player");
  await click("Assets");
  const tray = page.locator(".asset-tray");
  const asset = tray.getByRole("button", { name: "Player", exact: true });
  await asset.click();
  assert.equal(await tray.getByRole("button", { name: "Remove asset" }).isDisabled(), true);
  await click("Place prefab");
  await click("Assets");
  assert.equal((await read()).actors.length, 3);
  await change("Name", "Second");
  await change("X", 155);
  await panel.getByText("No overrides on this actor").waitFor();
  await change("Width", 80);
  await change("Gravity scale", 2);
  await panel.getByText("2 overrides").waitFor();
  await click("Revert Body.physics");
  await panel.getByText("1 override").waitFor();
  assert.deepEqual(link((await read()).actors[2]).overrides, ["Look.visual"]);
  await click("Undo");
  await panel.getByText("2 overrides").waitFor();
  await click("Revert all");
  await panel.getByText("No overrides on this actor").waitFor();
  await change("Width", 123);
  await click("Apply to prefab");
  await panel.getByRole("button", { name: "Cancel" }).click();
  assert.equal(look((await read()).actors[0]).size[0], 60);
  await click("Apply to prefab");
  await panel.getByRole("button", { name: "Apply", exact: true }).click();
  await panel.getByText("No overrides on this actor").waitFor();
  const applied = await read();
  assert.equal(look(applied.actors[0]).size[0], 123);
  assert.equal(look(library(applied)[source].prefab).size[0], 123);
  assert.equal(applied.actors[2].name, "Second");
  assert.equal(applied.actors[2].components.find((c) => c.component === "Place").placement.position[0], 155);
  validateProject(applied, { publish: true });
  await click("Undo");
  assert.equal(look((await read()).actors[0]).size[0], 60);
  await click("Redo");
  assert.deepEqual(await read(), applied);
  await page.reload();
  await ready();
  assert.deepEqual(await read(), applied);
  await click("Unpack");
  await click("Unpack");
  const unpacked = await read();
  assert.equal(link(unpacked.actors[2]), undefined);
  assert.deepEqual(look(unpacked.actors[2]), look(applied.actors[2]));
  await click("Undo");
  assert.deepEqual(await read(), applied);
  if (process.env.LOOM_TEST_BUILD) {
    await click("Play");
    await page.getByLabel("Playing project").waitFor();
    await click("Stop");
  }
  assert.deepEqual(await read(), applied);
});

test("the asset tray keeps each prefab in its own scene dimension", async (t) => {
  const { origin, page, click, read, ready } = await launch(t);
  await page.goto(origin + "/studio?view=game");
  await ready();
  await click("Create prefab");
  await click("Manage scenes");
  await click("New scene");
  await page.locator("#scenes").getByLabel("Scene type").selectOption("3d");
  await click("Create scene");
  const actor = page.getByRole("group", { name: "Actor and world" });
  await actor.getByLabel("Z", { exact: true }).waitFor();
  await click("Assets");
  const tray = page.locator(".asset-tray");
  await tray.getByRole("button", { name: "Player", exact: true }).click();
  const use = tray.getByRole("button", { name: "Place prefab", exact: true });
  assert.ok(await use.isDisabled());
  assert.match(await use.getAttribute("title"), /2D scene/);
  await click("Assets");
  await click("Create prefab");
  const project = await read();
  assert.equal(project.world.mode, "ThreeD");
  assert.deepEqual(
    Object.values(library(project))
      .map((v) => v.mode)
      .sort(),
    ["ThreeD", "TwoD"],
  );
  validateProject(project, { publish: true });
  await page.reload();
  await ready();
  assert.deepEqual(await read(), project);
});
