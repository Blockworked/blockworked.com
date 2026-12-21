import assert from "node:assert/strict";
import test from "node:test";
import { decode } from "fast-png";
import { chromium } from "playwright";
import { gpuOptions, hostedSite } from "./hosted-fixture.js";

const build = process.env.LOOM_TEST_RAY_BUILD;

test(
  "windows behind the camera change the reflection in the steel balls",
  {
    timeout: 90000,
    skip: !build,
  },
  async (t) => {
    const { origin } = await hostedSite(t, build);
    const browser = await chromium.launch(gpuOptions);
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1250, height: 850 } });
    let light;
    await page.route("**/api/examples/cradle", async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      for (const actor of json.actors.filter((a) => a.name.startsWith("Window "))) {
        const source = actor.components.find((c) => c.component === "Material").material;
        source.emissive = light;
        source.emissive_energy = 6;
        actor.components.find((c) => c.component === "Look").visual.color = light;
      }
      await route.fulfill({ response, json });
    });
    async function highlights(color, enabled) {
      light = color;
      await page.goto(origin + "/?example=cradle");
      const rays = page.getByLabel("Ray tracing", { exact: true });
      assert.equal(await rays.isChecked(), true);
      await rays.setChecked(enabled);
      await page.getByRole("button", { name: "Play", exact: true }).click();
      await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
      await page.waitForTimeout(1200);
      const { data, width, height, channels } = decode(await page.locator("iframe").screenshot());
      let red = 0,
        blue = 0;
      for (let y = Math.floor(height * 0.58); y < height * 0.71; y++) {
        for (let x = Math.floor(width * 0.31); x < width * 0.71; x++) {
          const i = (y * width + x) * channels;
          if (data[i] > 205 && data[i] - data[i + 2] > 80) red++;
          if (data[i + 2] > 205 && data[i + 2] - data[i] > 80) blue++;
        }
      }
      return { red, blue };
    }
    const warm = await highlights("#FF0000", true);
    const cool = await highlights("#0000FF", true);
    const off = await highlights("#0000FF", false);
    assert.ok(
      warm.red > cool.red + 20 && cool.blue > warm.blue + 20 && cool.blue > off.blue + 20,
      JSON.stringify({ warm, cool, off }),
    );
  },
);
