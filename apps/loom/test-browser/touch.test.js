import assert from "node:assert/strict";
import test from "node:test";
import { touchProject } from "../test/touch-fixture.js";
import { validateProject } from "../src/validate.js";
import { launch } from "./studio-session.js";

test("Two browser contacts drive native touch blocks in Game, Devices and the isolated 3D player", async (t) => {
  const { page, ready, click, origin, read } = await launch(t);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  const send = (type, ...touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  const points = async (canvas) => {
    const { x, y, width, height } = await canvas.boundingBox();
    return (id, u, v) => ({ id, x: x + width * u, y: y + height * v });
  };
  const project = touchProject();
  await page.addInitScript((project) => {
    if (window === window.top)
      localStorage.setItem(
        "blockloom.draft.v1",
        JSON.stringify({ project, selected_actor: project.actors[0].id }),
      );
  }, project);
  await page.goto(origin + "/studio?view=game");
  await ready();
  await click("Play");
  const stage = page.locator(".game-stage");
  const value = (target, pattern) => target.locator("span").filter({ hasText: pattern }).first().waitFor();
  await value(stage, /^0\/0\/0\/0$/);
  const canvas = stage.getByLabel("Game view", { exact: true });
  const point = await points(canvas);
  const left = point(8, 0.3, 0.3),
    right = point(13, 0.7, 0.7);
  await send("touchStart", left);
  await value(stage, /^Pressed 1$/);
  await value(stage, /^1\/-\d+\/\d+\/0$/);
  await send("touchStart", left, right);
  await value(stage, /^Pressed 2$/);
  await value(stage, /^2\/-\d+\/\d+\/[1-9]\d*$/);
  await send("touchMove", point(8, 0.6, 0.8), right);
  await value(stage, /^2\/[1-9]\d*\/-\d+\/[1-9]\d*$/);
  await canvas.evaluate((c) => c.blur());
  await value(stage, /^0\/0\/0\/0$/);
  await send("touchEnd");
  await click("Stop");
  assert.deepEqual((await read()).actors[0].strands, project.actors[0].strands);
  await page.locator("#devices-tab").click();
  const device = page.locator(".device-panel");
  await device.getByRole("button", { name: "Play", exact: true }).click();
  await value(device, /^0\/0\/0\/0$/);
  const devPoint = await points(device.getByLabel("Device preview", { exact: true }));
  await send("touchStart", devPoint(1, 0.25, 0.5));
  await value(device, /^1\/-\d+\/-?\d+\/0$/);
  await send("touchCancel");
  await value(device, /^0\/0\/0\/0$/);
  await page.goto(origin);
  const shared = touchProject(true);
  validateProject(shared, { publish: true });
  await page.evaluate(async (project) => {
    const { playShared } = await import("/player.js");
    const target = document.createElement("div");
    target.id = "touch-test";
    target.style.cssText = "position:fixed;inset:50px;width:640px;height:480px;z-index:1000";
    document.body.append(target);
    window.stopPlayback = await playShared(target, project);
  }, shared);
  const guest = page.locator("#touch-test");
  await value(guest, /^0\/0\/0\/0$/);
  const ground = await points(guest.getByLabel("Playing project", { exact: true }));
  await send("touchStart", ground(4, 0.5, 0.5));
  await value(guest, /^1\/-?0\/-?0\/0$/);
  await send("touchStart", ground(4, 0.5, 0.5), ground(12, 0.75, 0.5));
  await value(guest, /^Pressed 2$/);
  await value(guest, /^2\/-?0\/-?0\/[1-9]\d*$/);
  await send("touchMove", ground(4, 0.25, 0.7), ground(12, 0.75, 0.5));
  await value(guest, /^2\/-\d+\/[1-9]\d*\/[1-9]\d*$/);
  await send("touchEnd");
  await value(guest, /^0\/0\/0\/0$/);
  await page.evaluate(() => window.stopPlayback());
});

test("Two-finger navigation moves the editor view and preserves single-finger actor edits", async (t) => {
  const { page, ready, read, click, origin } = await launch(t);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  const send = (type, ...touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  for (const mode of ["2d", "3d"]) {
    await page.goto(origin + "/studio?view=game&mode=" + mode);
    await ready();
    const initial = await read();
    const canvas = page.locator(".game-stage > canvas");
    await canvas.waitFor();
    await page.getByRole("button", { name: "Reset view", exact: true }).click();
    const { x, y, width, height } = await canvas.boundingBox();
    const point = (id, u, v) => ({ id, x: x + u * width, y: y + v * height });
    await send("touchStart", point(1, 0.3, 0.5), point(2, 0.7, 0.5));
    await send("touchMove", point(1, 0.3, 0.65), point(2, 0.9, 0.65));
    await send("touchEnd");
    await page
      .locator('.game-view [data-tool="reset"]')
      .filter({ hasText: /^(149|150|151)%$/ })
      .waitFor();
    assert.deepEqual(await read(), initial);
    if (mode === "3d") {
      await click("Set camera");
      const after = await read();
      assert.ok(after.world.camera.position[0] < initial.world.camera.position[0]);
      assert.ok(after.world.camera.position[1] > initial.world.camera.position[1]);
      assert.deepEqual(after.actors, initial.actors);
    } else {
      const place = (p) => p.actors[0].components.find((c) => c.component === "Place").placement.position;
      const [px, py] = place(initial);
      const actor = point(1, 0.6 + (1.5 * px) / width, 0.65 - (1.5 * py) / height);
      await send("touchStart", actor);
      await send("touchMove", { ...actor, x: actor.x + 60, y: actor.y + 30 });
      await send("touchEnd");
      const [nx, ny] = place(await read());
      assert.ok(Math.abs(nx - px - 40) < 1 && Math.abs(ny - py + 20) < 1);
      await click("Undo");
      assert.deepEqual(place(await read()), place(initial));
    }
  }
});
