import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { gpuOptions, hostedSite } from "./hosted-fixture.js";

const build = process.env.LOOM_TEST_BUILD;
test(
  "Studio plays a private snapshot in the registered engine and returns to editing",
  {
    skip: !build,
    timeout: 120000,
  },
  async (t) => {
    const { origin } = await hostedSite(t, build);
    const browser = await chromium.launch(gpuOptions);
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const uploads = [];
    page.on("request", (request) => {
      if (request.method() !== "GET" && /\/api\/(projects|uploads|builds)/.test(request.url()))
        uploads.push(request.url());
    });
    await page.goto(origin + "/studio?view=game");
    const read = () => page.evaluate(() => JSON.parse(window.loomWorkspace.read()).project);
    await page.locator("#run:enabled").waitFor();
    const original = await read();
    for (const [button, container] of [
      ["#run", ".game-stage"],
      ['[data-device="play"]', ".device-screen"],
    ]) {
      if (button !== "#run") await page.locator("#devices-tab").click();
      await page.locator(button).click();
      const frame = page.locator(container + " .draft-player iframe");
      await frame.waitFor();
      assert.match(await frame.getAttribute("src"), /^\/api\/engines\/player-[a-f0-9]{64}\.pack\/frame$/);
      const game = await (await frame.elementHandle()).contentFrame();
      assert.equal(await game.evaluate(() => self.origin), "null");
      await game.waitForFunction(
        () => window.blockloom && Object.keys(JSON.parse(blockloom.game_actors())).length,
      );
      await page.locator(button).click();
      await frame.waitFor({ state: "detached" });
      assert.deepEqual(await read(), original);
    }
    assert.deepEqual(uploads, []);
    assert.deepEqual(errors, []);
  },
);
