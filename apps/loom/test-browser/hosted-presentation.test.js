import assert from "node:assert/strict";
import test from "node:test";
import { decode } from "fast-png";
import { chromium } from "playwright";
import { gpuOptions, hostedSite } from "./hosted-fixture.js";

const build = process.env.LOOM_TEST_BUILD;

test(
  "creator chooses a frame, public previews reuse it and fullscreen gives the game focus",
  { skip: !build, timeout: 90000 },
  async (t) => {
    const { origin, sessions, register } = await hostedSite(t, build);
    const { id, url } = await register(build);
    const browser = await chromium.launch(gpuOptions);
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1110, height: 740 } });
    await page.context().addCookies([{ url: origin, name: "session", value: sessions.creator }]);
    const button = (name) => page.getByRole("button", { name, exact: true });
    await page.goto(origin + "/?draft=" + id);
    const quality = page.getByLabel("Graphics quality");
    await quality.selectOption("Low");
    await button("Play").click();
    await button("Stop").waitFor();
    const frame = page.frames()[1];
    const focused = () =>
      frame.waitForFunction(
        () => document.hasFocus() && document.activeElement === document.querySelector("canvas"),
      );
    await focused();
    assert.ok(await quality.isDisabled());
    await button("Fullscreen").click();
    await page.waitForFunction(
      () =>
        document.fullscreenElement &&
        getComputedStyle(document.querySelector(".play-stage .tools")).opacity === "0",
    );
    await focused();
    await frame.evaluate(() => {
      document.addEventListener("keydown", (e) => (window.lastGameKey = [e.target.tagName, e.code]), {
        once: true,
      });
    });
    await page.keyboard.press("w");
    assert.deepEqual(await frame.evaluate(() => window.lastGameKey), ["CANVAS", "KeyW"]);
    await page.evaluate(() => document.exitPointerLock());
    await frame.evaluate(() => document.exitPointerLock());
    await page.mouse.move(150, 4);
    await page.waitForFunction(() => document.fullscreenElement?.classList.contains("show-tools"));
    await button("Exit fullscreen").click();
    await page.waitForFunction(() => !document.fullscreenElement);
    await focused();
    await button("Set thumbnail").click();
    await button("Use thumbnail").click();
    await page.getByText("Thumbnail saved.", { exact: true }).waitFor();
    await button("Stop").click();
    assert.ok(await quality.isEnabled());
    await page.goto(url);
    const src = await page.locator("img.cover").getAttribute("src");
    assert.match(src, /^\/preview\/share\//);
    const pixels = decode(new Uint8Array(await (await fetch(origin + src)).arrayBuffer()));
    assert.equal(pixels.width, 640);
    assert.equal(pixels.height, 360);
    assert.ok(new Set(pixels.data).size > 16);
    assert.equal(await button("Set thumbnail").count(), 0);
    await page.goto(origin);
    await page.locator('article img[src="' + src + '"]').waitFor();
    assert.equal(await page.locator("iframe").count(), 0);
  },
);
