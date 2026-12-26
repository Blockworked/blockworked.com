import assert from "node:assert/strict";
import test from "node:test";
import { launch } from "./studio-session.js";
import { validateProject } from "../src/validate.js";

const parts = (p) => p.actors[0].components;
const colliders = (p) =>
  parts(p)
    .filter((c) => c.collider)
    .map((c) => c.collider);
const body = (p) => parts(p).find((c) => c.rigidbody)?.rigidbody;
for (const mode of ["2d", "3d"])
  test(
    mode + " rigidbody and collider inspector supports compounds, joints, undo and playback",
    async (t) => {
      const { origin, page, click, read, ready } = await launch(t);
      page.setDefaultTimeout(15000);
      await page.goto(origin + "/studio?mode=" + mode + "&view=game");
      await ready();
      const group = page.getByRole("group", { name: "Physics components", exact: true });
      const field = (name) => group.getByLabel(name, { exact: true });
      const enter = async (name, value) => {
        await field(name).fill(String(value));
        await field(name).press("Enter");
      };
      const initial = await read();
      // Undo serializes the server starter with the current editor's effect defaults.
      const defaults = await page.frameLocator("#code-frame").locator("[data-editor=ready]").evaluate(
        async (_, threeD) => JSON.parse((await import("/blockloom_web.js")).browser_starter(threeD)).world,
        mode === "3d",
      );
      for (const { world } of [initial, ...initial.scenes]) {
        for (const key of ["clouds", "lighting2d"]) world[key] = { ...defaults[key], ...world[key] };
      }
      if (mode === "2d") await group.getByText(/Conversion uses/).waitFor();
      await click("Convert to colliders");
      const converted = await read();
      assert.equal(body(converted)?.body_type, "Dynamic");
      assert.equal(colliders(converted).length, 1);
      assert.ok(!parts(converted).some((c) => c.component === "Body"));
      assert.equal(colliders(converted)[0].geometry.kind, "FromLook");
      await click("Undo");
      assert.deepEqual(await read(), initial);
      await click("Redo");
      assert.deepEqual(await read(), converted);
      await group.getByText("Rigidbody", { exact: true }).click();
      await field("Mass source").selectOption("Explicit");
      await enter("Mass (kg)", 2);
      await enter("Drag", 0.25);
      await field("Collision detection").selectOption(mode === "2d" ? "Continuous" : "ContinuousSpeculative");
      await field("Freeze position X").check();
      await click("Add collider");
      await field("Collider shape").selectOption(mode === "2d" ? "Polygon" : "Capsule");
      if (mode === "2d") {
        const points = field("Points (X, Y)");
        await points.fill("0, 0\n0, 25\n20, 0");
        await points.blur();
        await page.locator(".game-error").waitFor();
        await points.fill("0, 0\n20, 0\n0, 25");
        await points.blur();
        assert.deepEqual(colliders(await read())[1].geometry.shape.points, [
          [0, 0],
          [20, 0],
          [0, 25],
        ]);
        await field("Collider shape").selectOption("Edge");
        await enter("A X", -11);
        assert.equal(colliders(await read())[1].geometry.shape.a[0], -11);
        await field("Collider shape").selectOption("Chain");
        await field("Closed chain").check();
      } else {
        await enter("Total height", 2);
        await field("Capsule axis").selectOption("X");
      }
      await field("Is trigger").check();
      await field("Physics material").selectOption("Rubber");
      await group.getByText("Collider properties").click();
      await enter("Collider name", "Contact");
      await enter("Center X", mode === "2d" ? 12 : 0.75);
      await enter("Collider layer", 3);
      if (mode === "3d") await enter("Sliding friction", 0.25);
      const compound = await read();
      validateProject(compound, { publish: true });
      assert.equal(colliders(compound).length, 2);
      assert.notEqual(colliders(compound)[0].id, colliders(compound)[1].id);
      const hit = colliders(compound)[1];
      assert.equal(hit.name, "Contact");
      assert.equal(hit.layer, 3);
      assert.equal(hit.material.name, "Rubber");
      assert.ok(hit.trigger);
      assert.equal(body(compound).linear_damping, 0.25);
      assert.equal(body(compound).mass.mass, 2);
      assert.ok(body(compound).constraints.freeze_position[0]);
      if (mode === "2d") assert.ok(hit.geometry.shape.closed);
      else {
        assert.equal(hit.geometry.shape.axis, "X");
        assert.equal(hit.material_overrides.dynamic_friction, 0.25);
      }
      await click("Add joint");
      await page.getByLabel("Joint type", { exact: true }).selectOption("Hinge");
      const joined = await read();
      assert.deepEqual(body(joined).constraints.freeze_rotation, [false, false, false]);
      validateProject(joined, { publish: true });
      await click("Remove joint");
      await click("Remove collider");
      assert.equal(colliders(await read()).length, 1);
      await click("Undo");
      const saved = await read();
      assert.equal(colliders(saved).length, 2);
      await page.reload();
      await ready();
      assert.deepEqual(await read(), saved);
      await click("Play");
      await page.waitForTimeout(700);
      await click("Stop");
      assert.equal(await page.locator(".game-error").innerText(), "");
      assert.deepEqual(await read(), saved);
      await field("Body type").selectOption("Static");
      const scenery = await read();
      validateProject(scenery, { publish: true });
      assert.equal(body(scenery)?.body_type, mode === "3d" ? undefined : "Static");
      await click("Remove collider");
      await click("Remove collider");
      assert.equal(colliders(await read()).length, 0);
      await click("Add collider");
      assert.equal(colliders(await read()).length, 1);
    },
  );
