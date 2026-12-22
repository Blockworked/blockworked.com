import { readFileSync } from "node:fs";
import { join } from "node:path";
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

test(
  "path tracing draws fresh paths and filters the wall without changing its mean brightness",
  { timeout: 120000, skip: !build },
  async (t) => {
    const { origin } = await hostedSite(t, build);
    const browser = await chromium.launch(gpuOptions);
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1250, height: 850 } });
    const failures = [];
    page.on("pageerror", (e) => failures.push(e.message));
    page.on("console", (m) => {
      if (/ERROR|validation error|compilation failed/i.test(m.text())) failures.push(m.text());
    });
    const option = (name) => page.getByRole("combobox", { name, exact: true });
    async function sample(denoiser, paths) {
      await page.goto(origin + "/?example=cradle");
      await option("Lighting").selectOption("PathTraced");
      await option("Paths per pixel").selectOption(String(paths));
      await option("Bounces").selectOption("2");
      await option("Denoising").selectOption(denoiser);
      await page.getByRole("button", { name: "Play", exact: true }).click();
      await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
      assert.ok(await option("Bounces").isDisabled());
      await page.waitForTimeout(1600);
      const frame = page.locator("iframe");
      const read = async () => {
        const { data, width, height, channels } = decode(await frame.screenshot());
        const pixels = [];
        for (let y = Math.floor(height * 0.07); y < height * 0.19; y++) {
          for (let x = Math.floor(width * 0.25); x < width * 0.75; x++) {
            pixels.push(data[(x + width * y) * channels + 1]);
          }
        }
        return pixels;
      };
      const first = await read();
      const next = await read();
      const mean = first.reduce((sum, x) => sum + x, 0) / first.length;
      const variance = first.reduce((sum, x) => sum + (x - mean) ** 2, 0) / first.length;
      const change = next.reduce((sum, x, i) => sum + Math.abs(x - first[i]), 0) / first.length;
      return { mean, variance, change };
    }
    const raw = await sample("None", 1);
    const more = await sample("None", 4);
    const filtered = await sample("Filter", 1);
    const detail = JSON.stringify({ raw, more, filtered });
    assert.deepEqual(failures, []);
    assert.ok(raw.change > 5 && raw.variance > more.variance * 1.3, detail);
    assert.ok(filtered.variance < raw.variance * 0.25 && filtered.change < raw.change * 0.5, detail);
    assert.ok(filtered.mean > 60 && Math.abs(filtered.mean - more.mean) < 40, detail);
  },
);

const game = process.env.LOOM_TEST_RAY_GAME;

test(
  "a reviewed 3D release can path trace with a full material layout",
  {
    timeout: 90000,
    skip: !game,
  },
  async (t) => {
    const { register, bucket } = await hostedSite(t, game);
    const { player, opening } = JSON.parse(readFileSync(join(game, "scenes.json")));
    const { url } = await register(game);
    await bucket.put("engines/" + player.file + "." + opening.file + ".rays.json", JSON.stringify(player));
    const browser = await chromium.launch(gpuOptions);
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1100, height: 740 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.text().includes("%cERROR%c")) errors.push(m.text().slice(0, 300));
    });
    await page.addInitScript(() => {
      if (!window.GPURenderPassEncoder) return;
      const set = GPURenderPassEncoder.prototype.setPipeline;
      window.draws = new Set();
      GPURenderPassEncoder.prototype.setPipeline = function (pipeline) {
        window.draws.add(pipeline.label);
        return set.call(this, pipeline);
      };
    });
    await page.goto(url);
    await page.getByRole("checkbox", { name: "Ray tracing" }).check();
    await page.getByRole("combobox", { name: "Lighting" }).selectOption("PathTraced");
    await page.getByRole("combobox", { name: "Denoising" }).selectOption("Filter");
    await page.getByRole("button", { name: /^Play( solo)?$/ }).click();
    await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
    await page
      .frames()[1]
      .waitForFunction(() => window.draws.has("web_paths") && window.draws.has("web_svgf_resolve"));
    assert.deepEqual(errors, []);
  },
);
