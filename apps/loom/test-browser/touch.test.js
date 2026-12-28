import assert from "node:assert/strict";
import test from "node:test";
import { launch } from "./studio-session.js";

test("Two-finger navigation moves the editor view and preserves single-finger actor edits", async (t) => {
  const { page, ready, read, click, origin } = await launch(t);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  const send = (type, ...touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  for (const mode of ["2d", "3d"]) {
    await page.goto(origin + "/studio?view=game&mode=" + mode);
    await ready();
    const initial = await read();
    const canvas = page.locator(".game-stage canvas[tabindex]");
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
