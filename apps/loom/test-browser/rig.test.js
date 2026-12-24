import assert from "node:assert/strict";
import test from "node:test";
import { decode, encode } from "fast-png";
import { launch } from "./studio-session.js";
import { validateProject } from "../src/validate.js";
import { signal } from "../test/rig-fixture.js";

test("Skeleton import, pose scrub, blend points and save round trip render in Game", async (t) => {
  const { origin, page, ready, click, read } = await launch(t);
  await page.goto(origin + "/studio?view=game");
  await ready();
  await click("Assets");
  const red = encode({ width: 1, height: 1, data: new Uint8Array([255, 0, 0, 255]) });
  await page.getByLabel("Asset files").setInputFiles([
    { name: "lens.png", mimeType: "image/png", buffer: Buffer.from(red) },
    { name: "Signal.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(signal)) },
  ]);
  await page.getByRole("button", { name: "Signal", exact: true }).dblclick();
  const group = page.getByRole("group", { name: "Skeleton", exact: true });
  await group.waitFor();
  await click("Assets");
  const clip = group.getByLabel("Clip", { exact: true });
  await clip.selectOption("Swing");
  await group.getByLabel("Skeleton time").press("End");
  await click("Preview clip");
  await click("Pause clip");
  await group.getByRole("combobox", { name: "Skin", exact: true }).selectOption("spare");
  await group.getByRole("combobox", { name: "Skin", exact: true }).selectOption("");
  await click("States");
  await click("Add state");
  await click("Add transition");
  await page.getByRole("combobox", { name: "When", exact: true }).selectOption("Marker");
  assert.equal(
    await page.getByRole("combobox", { name: "Marker name", exact: true }).inputValue(),
    "Midpoint",
  );
  await click("Remove transition");
  await page.getByLabel("Blend space").selectOption("2");
  await click("Add blend point");
  const y = page.getByLabel("Point Y", { exact: true });
  await y.fill("1");
  await y.press("Enter");
  await page.getByLabel("Preview X", { exact: true }).press("End");
  await page.getByLabel("Preview Y", { exact: true }).press("End");
  await page.locator(".animation-states [role=status]").getByText("100%", { exact: false }).waitFor();
  const project = await read();
  validateProject(project, { publish: true });
  const state = project.actors[0].components.find((c) => c.component === "Animation").animation.states[0];
  assert.deepEqual(
    state.blend.points.map((p) => p.clip),
    ["Swing", "Left", "Right"],
  );
  assert.equal(state.blend.points[2].y, 1);
  await page.reload();
  await ready();
  assert.deepEqual(await read(), project);
  await click("Play");
  const view = page.locator(".game-stage canvas[tabindex]");
  const centers = [];
  for (let i = 0; i < 12; i++) {
    const { data, width, channels } = decode(await view.screenshot());
    let x = 0,
      count = 0;
    for (let j = 0; j < data.length; j += channels) {
      if (data[j] > 245 && data[j + 1] < 10 && data[j + 2] < 10) {
        x += (j / channels) % width;
        count++;
      }
    }
    if (count > 50) centers.push(x / count);
    if (Math.max(...centers) - Math.min(...centers) > 4) break;
    await page.waitForTimeout(70);
  }
  assert.ok(Math.max(...centers) - Math.min(...centers) > 4, "a solved red region should move on the canvas");
  await click("Stop");
});
