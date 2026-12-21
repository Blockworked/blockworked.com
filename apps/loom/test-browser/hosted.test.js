import test from "node:test";
import assert from "node:assert/strict";
import { decode } from "fast-png";
import { chromium } from "playwright";
import { gpuOptions, hostedSite } from "./hosted-fixture.js";

const build = process.env.LOOM_TEST_BUILD;
test("hosted game cancellation, sandbox and replay", { skip: !build, timeout: 120000 }, async (t) => {
  const { register } = await hostedSite(t, build);
  const { url } = await register(build);
  const browser = await chromium.launch(gpuOptions);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
  page.setDefaultTimeout(20000);
  // Force the same refusal as a rapid click after Escape, in the real player.
  await page.addInitScript(() => {
    const lock = Element.prototype.requestPointerLock;
    Element.prototype.requestPointerLock = function (...args) {
      if (window.refuseLock) {
        window.refuseLock = false;
        return Promise.reject(new DOMException("Mouse recently released", "SecurityError"));
      }
      return lock.apply(this, args);
    };
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" || m.text().includes("%cERROR%c")) {
      if (!m.text().includes("Incomplete game files")) console.log(m.text().slice(0, 220));
      errors.push(m.text().slice(0, 220));
    }
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.goto(url);
  const engineTransfers = () =>
    page.evaluate(() =>
      performance
        .getEntriesByType("resource")
        .filter((e) => /player-.*\.pack$/.test(e.name))
        .map((e) => e.transferSize),
    );
  async function visibleFrame() {
    // Check inside the rounded corners, excluding the surrounding page.
    const { data, width, height } = decode(await page.locator("iframe").screenshot());
    const channels = data.length / (width * height);
    const colors = new Set();
    for (let y = 16; y < height - 16; y += 4) {
      for (let x = 16; x < width - 16; x += 4) {
        const i = (y * width + x) * channels;
        colors.add(data[i] * 65536 + data[i + 1] * 256 + data[i + 2]);
      }
    }
    return colors.size > 12;
  }
  const start = async (action = "Play") => {
    const now = Date.now();
    await button(action).click();
    await button("Stop").or(button("Retry")).waitFor();
    assert.equal(await button("Retry").count(), 0, await page.locator(".play-stage .tools").innerText());
    const frame = page.frames().find((f) => f !== page.mainFrame());
    assert.equal(await frame.evaluate(() => self.origin), "null");
    assert.equal(await frame.locator("#cover").count(), 0);
    assert.equal(await frame.evaluate(() => blockloom.game_ready?.() ?? true), true);
    await frame.waitForFunction(() => Object.keys(JSON.parse(blockloom.game_actors())).length > 0);
    console.log("Play to scene ready", Date.now() - now);

    assert.equal(await frame.locator("[data-blockloom-error]").count(), 0);
    // The compositor can present the canvas on a later frame.
    for (let n = 0; n < 24; n++) {
      if (await visibleFrame()) {
        console.log("Play to visible game", Date.now() - now);
        return frame;
      }
      await page.waitForTimeout(250);
    }
    assert.fail("The game must draw a nonblank frame");
  };
  const engineUrl = /\/api\/engines\/player-.*\.pack$/;
  const blocked = Promise.withResolvers();
  await page.route(engineUrl, (route) => blocked.resolve(route), { times: 1 });
  await button("Play").click();
  await page.frameLocator("iframe").locator("#cover").waitFor();
  const request = await blocked.promise;
  await button("Cancel").click();
  await request.abort();
  assert.equal(await page.locator("iframe").count(), 0);
  await page.reload();
  await button("Play").waitFor();
  const parts = [];
  page.on("response", (res) => {
    if (/\/(opening|scene)-.*\.pack\?revision=/.test(res.url())) parts.push(res.status());
  });
  const began = Date.now();
  const frame = await start();
  const actors = () => frame.evaluate(() => Object.values(JSON.parse(blockloom.game_actors())));
  if ((await actors()).some((a) => a.name === "BowserTitle")) {
    await page.waitForTimeout(400);
    const box = await page.locator("iframe").boundingBox();
    await page.mouse.click(box.x + box.width * 0.24, box.y + box.height * 0.505, { delay: 150 });
    await frame.waitForFunction(() =>
      Object.values(JSON.parse(blockloom.game_actors())).some((a) => a.name === "ArenaFloor"),
    );
    await page.waitForTimeout(500);
    const z = (await actors()).find((a) => a.name === "Player").position[2];
    await page.keyboard.down("w");
    await frame.waitForFunction(
      (z) =>
        Object.values(JSON.parse(blockloom.game_actors())).find((a) => a.name === "Player").position[2] <
        z - 1,
      z,
    );
    await page.keyboard.up("w");
    console.log("Play to movement including menu pause", Date.now() - began);
    assert.ok(await visibleFrame(), "Arena must draw after streaming");
    await frame.evaluate(() => {
      document.exitPointerLock();
      window.refuseLock = true;
    });
    await frame.waitForFunction(() => !document.pointerLockElement);
    const click = () => page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await click();
    await frame.waitForFunction(() => !window.refuseLock);
    await frame.locator("#mouse-hint").waitFor();
    await click();
    await frame.waitForFunction(() => document.pointerLockElement === document.querySelector("canvas"));
    // The lock changes before pointerlockchange fires. Beat the four-second hint timeout.
    await frame.locator("#mouse-hint").waitFor({ state: "hidden", timeout: 2000 });
    await frame.evaluate(() => document.exitPointerLock());
  }
  assert.ok(
    (await engineTransfers()).some((n) => n > 0),
    "First play should fetch the player",
  );
  assert.ok(parts.length && parts.every((status) => status === 200));
  await button("Stop").click();
  const downloads = parts.splice(0).length;
  const replay = await start();
  await replay.locator("#scene-loading").waitFor({ state: "hidden" });
  assert.deepEqual(parts, Array(downloads).fill(304), "Revalidate without downloading the packs");
  assert.ok(
    (await engineTransfers()).slice(1).every((n) => n === 0),
    "Replay should reuse the player",
  );
  await button("Stop").click();
  if (process.env.LOOM_TEST_SECOND) {
    await page.goto((await register(process.env.LOOM_TEST_SECOND)).url);
    await start();
    assert.ok(
      (await engineTransfers()).every((n) => n === 0),
      "Second game should reuse the player",
    );
    if (await page.evaluate(() => !!document.pointerLockElement)) {
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.pointerLockElement);
    }
    await button("Stop").click();
  }
  assert.deepEqual(errors, []);
  await page.route(/\/opening-.*\.pack\?revision=/, (route) => route.fulfill({ body: "short" }), {
    times: 1,
  });
  await button("Play").click();
  await button("Retry").waitFor();
  assert.match(await page.locator(".play-stage .tools").innerText(), /Incomplete game files/);
  assert.equal(await page.locator("iframe").count(), 0);
  await start("Retry");
  assert.deepEqual(
    errors.filter((e) => !e.includes("Incomplete game files")),
    [],
  );
});

test(
  "touch controls keep focus and release keys on cancellation",
  { skip: !build, timeout: 90000 },
  async (t) => {
    const { register } = await hostedSite(t, build);
    const { url } = await register(build);
    const browser = await chromium.launch(gpuOptions);
    t.after(() => browser.close());
    const page = await browser.newPage({
      hasTouch: true,
      isMobile: true,
      viewport: { width: 420, height: 800 },
    });
    const button = (name) => page.getByRole("button", { name, exact: true });
    await page.goto(url);
    await button("Play").tap();
    await button("Stop").waitFor();
    assert.equal(await page.locator(".touch-keys").isVisible(), false);
    const frame = page.frames()[1];
    await frame.evaluate(() => {
      window.events = [];
      for (const event of ["keydown", "keyup"])
        document.querySelector("canvas").addEventListener(event, (e) => window.events.push([e.code, e.type]));
    });
    await button("Controls").tap();
    const box = await page.locator(".move-stick").boundingBox();
    const action = await button("Space").boundingBox();
    const client = await page.context().newCDPSession(page);
    const forward = { id: 1, x: box.x + box.width / 2, y: box.y + 8 };
    const jump = { id: 2, x: action.x + 10, y: action.y + 10 };
    const touch = (type, touchPoints) => client.send("Input.dispatchTouchEvent", { type, touchPoints });
    await touch("touchStart", [forward]);
    await touch("touchStart", [forward, jump]);
    await frame.waitForFunction(() => window.events.length >= 2);
    await touch("touchCancel", []);
    await frame.waitForFunction(() => window.events.length >= 4);
    for (const key of ["KeyW", "Space"]) {
      assert.deepEqual(await frame.evaluate((code) => window.events.filter(([k]) => k === code), key), [
        [key, "keydown"],
        [key, "keyup"],
      ]);
    }
    await button("Controls").tap();
    assert.equal(await page.locator(".touch-keys").isVisible(), false);
    await button("Stop").tap();
    assert.equal(await button("Controls").count(), 0);
  },
);
