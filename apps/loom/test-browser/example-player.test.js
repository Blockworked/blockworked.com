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
    const page = await browser.newPage({ viewport: { width: 1120, height: 780 }, hasTouch: true });
    const catalog = await (await fetch(origin + "/api/examples")).json();
    const ids = [...catalog.map(({ id }) => id), "sunset-hop", "orbit-dial", "bloom-keys"];
    const player = await (await fetch(origin + "/api/engines/current")).json();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const button = (name) => page.getByRole("button", { name, exact: true });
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
    for (const id of ids) {
      t.diagnostic("Checking " + id);
      // SwiftShader can take seconds per ray-traced frame. Exercise the low preset on those starters.
      const low = process.env.LOOM_SOFTWARE_GPU && ["air-hockey", "henhouse"].includes(id);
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
      if (id === "penalty-kicks") assert.ok(await button("Play online").isDisabled());
      await frame.waitForFunction(() => blockloom.game_ready() && Object.keys(JSON.parse(blockloom.game_actors())).length > 0);
      await button("Controls").waitFor();
      if (id === "pixel-art") {
        await button("Controls").tap();
        const stick = await page.locator(".move-stick").boundingBox();
        const x = () =>
          frame.evaluate(
            () =>
              Object.values(JSON.parse(blockloom.game_actors())).find((a) => a.name === "Cursor").position[0],
          );
        const start = await x();
        const client = await page.context().newCDPSession(page);
        await client.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [{ x: stick.x + stick.width - 6, y: stick.y + stick.height / 2 }],
        });
        await frame.waitForFunction(
          (start) =>
            Object.values(JSON.parse(blockloom.game_actors())).find((a) => a.name === "Cursor").position[0] >
            start,
          start,
        );
        await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await button("Controls").tap();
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
        if (id === "cradle") assert.ok(Math.abs(before + 1.602) < 0.05);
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
      }
      await button("Stop").click();
      assert.equal(await page.locator("iframe").count(), 0);
      if (id === "penalty-kicks") assert.ok(await button("Play online").isEnabled());
      assert.deepEqual(errors, []);
    }
  },
);
