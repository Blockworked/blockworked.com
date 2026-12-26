import assert from "node:assert/strict";
import test from "node:test";
import { start3D } from "../public/scene.js";
import starter from "../src/starter.json" with { type: "json" };
import { validateProject } from "../src/validate.js";
import { launch } from "./studio-session.js";

const text = (value) => ({ kind: "Text", value });
const script = (...steps) => ({
  id: crypto.randomUUID(),
  x: 0,
  y: 0,
  instructions: steps.map((kind) => ({ id: crypto.randomUUID(), kind })),
});

function stages() {
  const p = structuredClone(starter);
  const next = start3D(structuredClone(starter));
  const level = {
    ...next.scenes[0],
    actors: next.actors,
    name: "Town",
    id: "town",
    path: "assets/scenes/Town.blockscene",
  };
  for (const actor of level.actors) actor.id = crypto.randomUUID();
  p.scenes.push(level);
  for (const scene of p.scenes) {
    const player = scene.actors[0];
    const other = p.scenes.find((s) => s !== scene);
    player.components = player.components.filter((c) => c.component !== "Body");
    player.strands = [
      script({ type: "WhenSceneStarts" }, { type: "Say", text: text(scene.name) }),
      script(
        { type: "WhenKeyPressed", key: scene === level ? "a" : "space" },
        { type: "SwitchScene", scene: text(other.name), transition: text("Cut") },
      ),
    ];
  }
  p.world = level.world;
  p.actors = level.actors;
  p.active_scene = level.id;
  validateProject(p, { publish: true });
  return p;
}

test("Devices and the isolated player switch dimension both ways without losing input", async (t) => {
  const { origin, page } = await launch(t);
  page.setDefaultTimeout(16000);
  const project = stages();
  await page.addInitScript((project) => {
    if (window === window.top)
      localStorage.setItem(
        "blockloom.draft.v1.3d",
        JSON.stringify({ project, selected_actor: project.actors[0].id }),
      );
  }, project);
  const check = async (root, title, key) => {
    if (key) await page.keyboard.down(key);
    const bubble = root.getByText(title, { exact: true });
    await bubble.waitFor();
    if (key) await page.keyboard.up(key);
    const canvas = root.locator("canvas[tabindex='0']");
    assert.equal(await canvas.count(), 1);
    assert.equal(await root.locator(".sound-controls").count(), 1);
    assert.ok(await canvas.evaluate((c) => c === document.activeElement));
    // Compare the canvas separately from the speech bubble's antialiased border.
    await bubble.evaluate((node) => { node.style.visibility = "hidden"; });
    try {
      return await canvas.screenshot();
    } finally {
      await bubble.evaluate((node) => node.style.removeProperty("visibility"));
    }
  };
  await page.goto(origin + "/studio?mode=3d&view=devices");
  const devices = page.locator(".device-panel");
  await devices.getByRole("button", { name: "Play", exact: true }).click();
  const in3D = await check(devices, "Town");
  const frame = devices.locator(".device-framing");
  assert.ok(await frame.isHidden());
  const in2D = await check(devices, "Scene 1", "a");
  assert.ok(!in3D.equals(in2D));
  assert.ok(await frame.isVisible());
  await check(devices, "Town", "Space");
  await check(devices, "Scene 1", "a");
  await devices.getByRole("button", { name: "Stop", exact: true }).click();
  assert.equal(await devices.locator(".sound-controls").count(), 0);
  assert.ok(await frame.isHidden());
  assert.equal(await devices.locator(".game-error").textContent(), "");

  await page.goto(origin);
  await page.evaluate(async (project) => {
    const { playShared } = await import("/player.js");
    const target = document.createElement("div");
    target.id = "mixed-player";
    target.style.cssText = "width:640px;height:480px;position:fixed;inset:0;z-index:999";
    document.body.append(target);
    window.stopShared = await playShared(target, project);
  }, project);
  const player = page.locator("#mixed-player");
  const boot = await check(player, "Scene 1");
  const town = await check(player, "Town", "Space");
  assert.ok(!boot.equals(town));
  const again = await check(player, "Scene 1", "a");
  assert.ok(boot.equals(again));
  await page.evaluate(() => window.stopShared());
  assert.equal(await player.locator("canvas,iframe,.sound-controls,.sound-captions").count(), 0);
});
