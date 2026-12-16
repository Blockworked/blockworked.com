import assert from "node:assert/strict";
import test from "node:test";
import { launch } from "./studio-session.js";
import { validateProject } from "../src/validate.js";

const part = (actor, key) => actor.components.find((c) => c.component === key);
for (const mode of ["2d", "3d"])
  test(
    mode + " inspector scopes component edits, copy, order and history to the selected actor",
    async (t) => {
      const { page, origin, read, ready, click } = await launch(t);
      await page.goto(origin + "/studio?view=game&mode=" + mode);
      await ready();
      const panel = page.getByRole("group", { name: "Scene components", exact: true });
      const action = (name) => panel.getByRole("button", { name, exact: true }).click();
      const field = (name) => panel.getByLabel(name, { exact: true });
      const set = async (name, value) => {
        await field(name).fill(String(value));
        await field(name).press("Enter");
      };
      const project = await read();
      await click("Components");
      await action("Add Room");
      await field("Width").fill("110");
      await field("Height").click();
      assert.ok(await field("Height").evaluate((el) => el === document.activeElement));
      await set("Height", 120);
      await click("Undo");
      assert.deepEqual(part((await read()).actors[0], "Room").room.size, [110, 720]);
      await click("Redo");
      assert.deepEqual(part((await read()).actors[0], "Room").room.size, [110, 120]);
      await action("Move up");
      const parts = (await read()).actors[0].components.map((c) => c.component);
      assert.ok(parts.indexOf("Room") < parts.indexOf("Render"));
      await action("Copy component");
      const code = page.frameLocator("#code-frame").locator("[data-editor=ready] canvas");
      const top = (await code.boundingBox()).y;
      const select = async (index) => {
        await page.mouse.click(84, top + 96 + index * 32);
        await page.waitForFunction(
          (id) => JSON.parse(window.loomWorkspace.read()).selected_actor === id,
          project.actors[index].id,
        );
      };
      await select(1);
      await action("Paste Room");
      await set("Width", 70);
      const copied = await read();
      assert.equal(part(copied.actors[1], "Room").room.size[0], 70);
      assert.equal(part(copied.actors[0], "Room").room.size[0], 110);
      await action("Remove component");
      assert.equal(part((await read()).actors[1], "Room"), undefined);
      await click("Undo");
      assert.deepEqual(await read(), copied);
      await select(0);
      if (mode === "2d") {
        await action("Add Conveyor belt");
        await set("Speed (px/s)", -150);
        await action("All components");
        await action("Add Hurt volume");
        await set("Message", "  bumped  ");
        assert.equal(part((await read()).actors[0], "Conveyor").conveyor.speed, -150);
        assert.equal(part((await read()).actors[0], "Hazard").hazard.message, "bumped");
      } else {
        await action("Edit Room");
        await set("Depth", 8);
        await action("All components");
        await action("Add Light");
        await field("Light type").selectOption("Spot");
        await set("Inner (°)", 5);
        await action("All components");
        await action("Add Camera");
        await field("View").selectOption("ThirdPerson");
        await set("Distance", 12);
        const actor = (await read()).actors[0];
        assert.equal(part(actor, "Room").room.depth, 8);
        assert.equal(part(actor, "Light").light.inner_angle, 5);
        assert.equal(part(actor, "Camera").camera.distance, 12);
      }
      const saved = await read();
      validateProject(saved, { publish: true });
      if (process.env.LOOM_ROOM_SHOTS)
        await page.screenshot({ path: process.env.LOOM_ROOM_SHOTS + "/components-" + mode + ".png" });
      await click("Done");
      await page.reload();
      await ready();
      assert.deepEqual(await read(), saved);
    },
  );
