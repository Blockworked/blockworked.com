import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright";
import { local } from "../scripts/local.js";

test("Devices previews the current unsaved scene at different sizes without editing it", async (t) => {
  const site = await local();
  t.after(site.close);
  const hardware = process.env.LOOM_WEBGPU === "1";
  const headed = process.env.LOOM_HEADED === "1";
  const browser = await chromium.launch({
    headless: !headed,
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    ignoreDefaultArgs: ["--enable-unsafe-swiftshader"],
    args: hardware
      ? [
          "--enable-features=Vulkan",
          "--use-angle=vulkan",
          headed ? "--ozone-platform=wayland" : "--disable-vulkan-surface",
        ]
      : ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--disable-webgpu"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1120, height: 812 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const project = JSON.parse(readFileSync(new URL("../test/fixtures/starter.blockloom", import.meta.url)));
  const strand = project.actors[0].strands[0];
  strand.instructions[0].kind = { type: "WhenKeyPressed", key: "a" };
  strand.instructions[1].kind = { type: "Say", text: { kind: "Text", value: "Key A" } };
  project.scenes[0].actors = project.actors;
  const key = "blockloom.draft.v1";
  const original = JSON.stringify({ project, selected_actor: project.actors[0].id });
  await page.addInitScript(
    ([key, raw]) => {
      if (window === window.top) localStorage.setItem(key, raw);
    },
    [key, original],
  );
  const read = () => page.evaluate((key) => localStorage.getItem(key), key);
  await page.goto(site.origin + "/studio?view=devices");
  const root = page.locator("#devices .device-panel");
  const canvas = root.getByLabel("Device preview", { exact: true });
  const button = (name) => root.getByRole("button", { name });
  const bubble = root.locator(".game-bubbles span");
  await root.getByText(hardware ? "WebGPU" : "WebGL2", { exact: true }).waitFor();
  const shape = async (w, h) => {
    await page.waitForFunction(
      ({ w, h }) => {
        const canvas = document.querySelector('#devices canvas[aria-label="Device preview"]');
        return canvas?.clientWidth > 50 && Math.abs(canvas.clientWidth / canvas.clientHeight - w / h) < 0.015;
      },
      { w, h },
    );
  };
  await shape(844, 390);
  assert.ok(await page.locator("#run").isHidden());
  await button("Tablet").click();
  await shape(1024, 768);
  await button("Project zoom").click();
  await button("Rotate").click();
  await shape(768, 1024);
  async function play() {
    await button("Play").click();
    await page.keyboard.press("a");
    await bubble.filter({ hasText: "Key A" }).waitFor();
  }
  await play();
  await button("Rotate").click();
  await shape(1024, 768);
  assert.equal(await bubble.textContent(), "Key A");
  await page.keyboard.press("Escape");
  await button("Play").waitFor();
  assert.equal(await bubble.count(), 0);
  assert.equal(await read(), original);

  await page.locator("#game-tab").click();
  await page.frameLocator("#code-frame").locator('[data-editor="ready"]').waitFor({ state: "attached" });
  await page
    .locator("#stage .game-status")
    .getByText(hardware ? "WebGPU" : "WebGL2", { exact: true })
    .waitFor();
  const x = page.locator("#stage input[name=x]");
  await x.fill("220");
  await x.press("Enter");
  await page.waitForFunction(
    (key) =>
      JSON.parse(localStorage.getItem(key)).project.actors[0].components.find((c) => c.component === "Place")
        .placement.position[0] === 220,
    key,
  );
  const edited = await read();
  await page.locator("#devices-tab").click();
  await play();
  const bounds = await canvas.boundingBox();
  const label = await bubble.boundingBox();
  assert.ok(label.x + label.width / 2 > bounds.x + bounds.width * 0.65);
  await page.locator("#game-tab").click();
  await page.locator("#devices-tab").click();
  await button("Play").waitFor();
  assert.equal(await bubble.count(), 0);
  assert.equal(await read(), edited);

  await page.setViewportSize({ width: 375, height: 704 });
  await root.getByLabel("Screen profile", { exact: true }).selectOption({ label: "Small phone" });
  await shape(640, 360);
  await root.getByLabel("Framing", { exact: true }).selectOption("fit");
  await play();
  await button("Stop").click();
  assert.equal(await bubble.count(), 0);
  assert.equal(await read(), edited);
  assert.ok(await root.evaluate((el) => el.scrollWidth <= el.clientWidth));
  assert.deepEqual(errors, []);
});
