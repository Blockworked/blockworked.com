import assert from "node:assert/strict";
import test from "node:test";
import { launch } from "./studio-session.js";
import { validateProject } from "../src/validate.js";

test("2D physics settings, controllers and separate collider identities survive scene duplication", async (t) => {
  const { origin, page, click, read, ready } = await launch(t);
  await page.goto(origin + "/studio?mode=2d&view=game");
  await ready();
  const change = async (name, value) => {
    const field = page.getByLabel(name, { exact: true });
    await field.fill(String(value));
    await field.press("Enter");
  };
  const part = (project, key) => project.actors[0].components.find((c) => c[key])?.[key];
  await change("Mass (kg)", 3);
  await change("Gravity Y", -400);
  const edited = await read();
  assert.equal(part(edited, "physics").mass, 3);
  assert.equal(edited.world.gravity[1], -400);
  await page.getByRole("checkbox", { name: "Character controller", exact: true }).check();
  await page.getByRole("checkbox", { name: "Character motor", exact: true }).check();
  await page.getByRole("checkbox", { name: "Top-down movement" }).check();
  const moving = await read();
  assert.equal(part(moving, "controller").height, 64);
  assert.equal(part(moving, "motor").top_down, true);
  assert.equal(part(moving, "motor").walk_speed, 240);
  validateProject(moving, { publish: true });
  await click("Undo");
  await click("Undo");
  await click("Undo");
  assert.deepEqual(await read(), edited);
  await click("Convert to colliders");
  const before = await read();
  await click("Manage scenes");
  await click("Duplicate");
  const after = await read();
  assert.equal(after.scenes.length, 2);
  for (const key of ["rigidbody", "collider"]) {
    const original = part(before, key);
    const copy = part(after, key);
    assert.notEqual(copy.id, original.id);
    assert.deepEqual({ ...copy, id: original.id }, original);
  }
  validateProject(after, { publish: true });
});
