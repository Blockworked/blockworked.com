import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { gpuOptions, hostedSite } from "./hosted-fixture.js";

const build = process.env.LOOM_TEST_BUILD;
test(
  "all starter links play with the registered engine and keep their source",
  { skip: !build, timeout: 240000 },
  async (t) => {
    const { origin } = await hostedSite(t, build);
    const browser = await chromium.launch(gpuOptions);
    t.after(() => browser.close());
    const catalog = await (await fetch(origin + "/api/examples")).json();
    const ids = [...catalog.map(({ id }) => id), "sunset-hop", "orbit-dial", "bloom-keys"];
    const player = await (await fetch(origin + "/api/engines/current")).json();
    const controls = {
      platformer: ["Player", "ArrowRight", 0],
      "penalty-kicks": ["Ball", "Space", 1],
      "pixel-art": ["Cursor", "ArrowDown", 1],
      crossing: ["Player", "ArrowUp", 2],
      "marble-run": ["Marble", "Space", 2],
      "air-hockey": ["Puck", "Space", 0],
      cradle: ["Ball 1", "ArrowLeft", 0],
      henhouse: ["Hen", "w", 2],
      "sunset-hop": ["Jumper", "ArrowRight", 0],
    };
    for (const id of ids) await t.test(id, async (t) => {
      const page = await browser.newPage({ viewport: { width: 1120, height: 780 }, hasTouch: true });
      t.after(() => page.close());
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      const button = (name) => page.getByRole("button", { name, exact: true });
      // SwiftShader can take seconds per ray-traced frame. Exercise the low preset on those starters.
      const low = process.env.LOOM_SOFTWARE_GPU && ["air-hockey", "cradle", "henhouse"].includes(id);
      await page.goto(origin + "/?example=" + id + (low ? "" : "&play=1"));
      if (low) {
        await page.getByLabel("Graphics quality").selectOption("Low");
        const tracing = page.getByRole("checkbox", { name: "Ray tracing" });
        if (await tracing.count()) await tracing.uncheck();
        await button("Play").click();
      }
      await button("Stop").or(button("Retry")).waitFor();
      assert.equal(
        await button("Retry").count(),
        0,
        id + ": " + (await page.locator(".play-stage .tools").innerText()),
      );
      const frame = page.frames()[1];
      assert.equal(frame.url(), origin + "/api/engines/" + player.file + "/frame");
      assert.equal(await frame.evaluate(() => self.origin), "null");
      assert.equal(
        await page.getByRole("link", { name: "Edit", exact: true }).getAttribute("href"),
        "/studio?example=" + id,
      );
      assert.ok(await button("Download source").isVisible());
      await frame.waitForFunction(() => blockloom.game_ready() && Object.keys(JSON.parse(blockloom.game_actors())).length > 0);
      if (id === "doorways") {
        const waitFor = (name, axis, target) => frame.waitForFunction(
          ({ name, axis, target }) => {
            const actors = Object.values(JSON.parse(blockloom.game_actors()));
            const actor = actors.find((a) => a.name === name);
            return actors.filter((a) => a.name === "Crate").length === 1 &&
              Math.abs(actor.position[axis] - target) < 0.05;
          },
          { name, axis, target },
          { timeout: 15000 },
        );
        for (const [key, name, axis, target] of [
          ["2", "Camera", 0, -1.88],
          ["d", "Crate", 0, 3],
          ["a", "Player", 0, -5.95],
          ["3", "Camera", 1, -1.62],
          ["s", "Crate", 0, -5.37],
          ["w", "Return", 1, 2.45],
          ["1", "Camera", 2, 6.2],
        ]) {
          t.diagnostic("Doorways " + key + " moves " + name);
          await frame.locator("#blockloom-canvas").press(key, { delay: 250 });
          await waitFor(name, axis, target);
        }
      }
      if (id === "workshop") {
        const blades = await frame.evaluate(() =>
          Object.values(JSON.parse(blockloom.game_actors())).find((a) => a.name === "Blades"),
        );
        assert.ok(Math.abs(blades.position[1] - 2.2) < 0.05);
      }
      if (controls[id]) {
        const [name, key, axis] = controls[id];
        const before = await frame.evaluate(
          ({ name, axis }) =>
            Object.values(JSON.parse(blockloom.game_actors())).find((a) => a.name === name).position[axis],
          { name, axis },
        );
        if (id === "henhouse") {
          await frame.waitForFunction(() => {
            const y = Object.values(JSON.parse(blockloom.game_actors())).find((a) => a.name === "Hen")
              .position[1];
            return y > 0.7 && y < 0.81;
          });
        }
        if (id === "cradle") assert.ok(Math.abs(before + 1.64) < 0.01);
        await frame.locator("#blockloom-canvas").focus();
        await frame.waitForFunction(() => document.hasFocus());
        // Software rendering can expose the first snapshot before the game accepts input.
        const attempts = process.env.LOOM_SOFTWARE_GPU ? 3 : 1;
        for (let attempt = 1; attempt <= attempts; attempt++) {
          await page.keyboard.down(key);
          try {
            await frame.waitForFunction(
              ({ name, axis, before }) => {
                const a = Object.values(JSON.parse(blockloom.game_actors())).find((a) => a.name === name);
                return Math.abs(a.position[axis] - before) > 0.2;
              },
              { name, axis, before },
              { timeout: 5000 },
            );
            break;
          } catch (error) {
            if (error.name !== "TimeoutError" || attempt === attempts) throw error;
          } finally {
            await page.keyboard.up(key);
          }
          await frame.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
        }
        if (id === "cradle") {
          await frame.waitForFunction(
            (spacing) => {
              const actors = Object.values(JSON.parse(blockloom.game_actors()));
              const x = (n) => actors.find((a) => a.name === "Ball " + n).position[0];
              return (
                x(5) > 2 * spacing + 1.4 &&
                [1, 2, 3, 4].every((n) => Math.abs(x(n) - (n - 3) * spacing) < 0.05)
              );
            },
            0.82,
            { timeout: 10000 },
          );
        }
      }
      if (await page.locator(".play-stage:is(:fullscreen, .filled)").count()) {
        await page.locator(".show-tools").waitFor({ state: "detached" });
        await page.touchscreen.tap(120, 15);
        await page.waitForFunction(() => {
          const tools = document.querySelector(".show-tools > .tools");
          return tools && getComputedStyle(tools).opacity === "1";
        });
      }
      await button("Stop").press("Enter");
      await page.locator(".play-stage:is(:fullscreen, .filled)").waitFor({ state: "detached" });
      assert.equal(await page.locator("iframe").count(), 0);
      assert.deepEqual(errors, []);
    });
  },
);
