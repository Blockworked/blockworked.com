import { stageEngine, gpuOptions } from "./hosted-fixture.js";
import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { local } from "../scripts/local.js";
import { validateProject } from "../src/validate.js";

test("3D view navigation takes priority over actor edits and supports camera, shader and light changes", async (t) => {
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
  const canvas = page.getByLabel("Game view", { exact: true });
  await page.goto(origin + "/studio?mode=3d&view=game");
  await page.getByText(build ? /^Web(GPU|GL2)$/ : process.env.LOOM_3D_WEBGPU ? "WebGPU" : "WebGL2", { exact: true }).waitFor();
  await ready();
  const initial = await read();
  const { x, y, width, height } = await canvas.boundingBox();
  const drag = async (button, modifier, options = {}) => {
    await canvas.focus();
    if (modifier) await page.keyboard.down(modifier);
    await page.mouse.move(
      x + width * (options.ground ? 0.28 : 0.5),
      y + height * (options.ground ? 0.7 : 0.5),
    );
    await page.mouse.down({ button });
    await page.mouse.move(
      x + width * (options.ground ? 0.28 : 0.5) + 27,
      y + height * (options.ground ? 0.7 : 0.5) + 15,
      { steps: 5 },
    );
    if (options.cancel) await page.keyboard.press("Escape");
    if (options.fly) {
      await page.keyboard.down("w");
      await page.waitForTimeout(300);
      await page.keyboard.up("w");
    }
    await page.mouse.up({ button });
    if (modifier) await page.keyboard.up(modifier);
  };
  const setCamera = async () => {
    await click("Set camera");
    const project = await read();
    assert.deepEqual(project.actors, initial.actors);
    return project.world.camera;
  };
  let prev = initial.world.camera;
  for (const [button, key, ground] of [["left", "Shift", true], ["middle"], ["left", "Space"], ["left"]]) {
    if (button === "left" && !key) await click("Pan");
    await drag(button, key, { ground });
    const cam = await setCamera();
    assert.ok(cam.position[0] < prev.position[0]);
    assert.ok(cam.position[1] > prev.position[1]);
    for (let i = 0; i < 3; i++)
      assert.ok(Math.abs(cam.position[i] - cam.look_at[i] - (prev.position[i] - prev.look_at[i])) < 0.00001);
    prev = cam;
  }
  await drag("middle", null, { cancel: true });
  assert.deepEqual(await setCamera(), prev);
  await drag("right");
  const look = await setCamera();
  assert.deepEqual(look.position, prev.position);
  assert.notDeepEqual(look.look_at, prev.look_at);
  await drag("right", null, { fly: true });
  const fly = await setCamera();
  assert.notDeepEqual(fly.position, look.position);
  await canvas.focus();
  for (const [key, name] of [
    ["e", "Rotate"],
    ["r", "Scale"],
    ["w", "Move"],
    ["x", "Snap"],
  ]) {
    await page.keyboard.press(key);
    assert.equal(
      await page
        .locator(".scene-tools")
        .getByRole("button", { name, exact: true })
        .getAttribute("aria-pressed"),
      "true",
    );
  }
  const panel = page.locator(".actor-surface");
  for (const name of ["Material", "Light", "Camera"]) await panel.getByLabel(name, { exact: true }).check();
  const field = (name) => panel.locator('[name="' + name + '"]');
  await field("effect").selectOption("Pulse");
  await field("metallic").fill("0.6");
  await field("metallic").press("Enter");
  await field("kind").selectOption("Spot");
  await field("shadows").check();
  await field("view").selectOption("ThirdPerson");
  await click("Game camera");
  await page.waitForTimeout(400);
  await click("Game camera");
  const edited = await read();
  const part = (name) => edited.actors[0].components.find((c) => c.component === name);
  assert.equal(part("Material").material.shader.mode, "Pulse");
  assert.equal(part("Light").light.shadows, true);
  assert.equal(part("Camera").camera.view, "ThirdPerson");
  validateProject(edited, { publish: true });
  await page.reload();
  await ready();
  assert.deepEqual(await read(), edited);
  if (build) {
    await click("Play");
    await page.getByLabel("Playing project").waitFor();
    await click("Stop");
  }
  assert.deepEqual(errors, []);
});
