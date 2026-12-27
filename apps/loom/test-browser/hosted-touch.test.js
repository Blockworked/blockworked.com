import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { decode, encode } from "fast-png";
import { chromium } from "playwright";
import { exportGame, gpuOptions, hostedSite, shell } from "./hosted-fixture.js";

const green = [0, 255, 0],
  red = [255, 0, 0];
const picture = (color) =>
  encode({ width: 16, height: 16, channels: 3, data: new Uint8Array(Array(256).fill(color).flat()) });

// Jump has a green picture for its automatic button, Kick the game's own red one.
function touchGame(dir) {
  const by = (event, axis, value) => ({
    id: event.key ?? event.action,
    x: 0,
    y: 0,
    instructions: [
      { id: axis + value, kind: event },
      { id: axis + value + "by", kind: { type: "ChangePosition", axis, by: { kind: "Number", value } } },
    ],
  });
  const key = (name) => ({ type: "WhenKeyPressed", key: name });
  const action = (name) => ({ type: "WhenActionPressed", action: name });
  const press = (key) => [{ binding: "Key", key }];
  return exportGame(dir, {
    name: "Touch",
    project: {
      settings: {
        input: {
          actions: [
            { name: "Jump", bindings: press("space"), touch_image: "assets/jump.png" },
            { name: "Kick", bindings: press("k") },
          ],
        },
      },
    },
    components: [
      {
        component: "Interface",
        screen: {
          nodes: [
            {
              name: "kick",
              widget: { kind: "Image", image: "assets/kick.png" },
              place: {
                mode: {
                  Anchored: { anchor_min: [0.5, 0], anchor_max: [0.5, 0], pivot: [0.5, 0], position: [0, 20] },
                },
                size: [80, 80],
              },
              touch: { control: "Hold", action: "Kick" },
            },
          ],
        },
      },
    ],
    actors: [
      {
        id: "counter",
        name: "Counter",
        strands: [
          by(action("Jump"), "Y", 10),
          by(action("Kick"), "Y", 1000),
          by(key("left arrow"), "X", -10),
          by(key("right arrow"), "X", 10),
        ],
      },
    ],
    files: { "assets/jump.png": picture(green), "assets/kick.png": picture(red) },
  });
}

test("A hosted game draws its own touch controls on a phone", { skip: !shell, timeout: 120000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "loom-touch-"));
  let browser;
  t.after(async () => {
    await browser?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const build = touchGame(dir);
  const { register } = await hostedSite(t, build);
  const { url } = await register(build);
  browser = await chromium.launch(gpuOptions);
  const page = await browser.newPage({ hasTouch: true, isMobile: true, viewport: { width: 800, height: 700 } });
  page.setDefaultTimeout(20000);
  await page.goto(url);
  await page.getByRole("button", { name: "Play", exact: true }).tap();
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
  const frame = page.frames()[1];
  const position = () =>
    frame.evaluate(
      () => Object.values(JSON.parse(blockloom.game_actors())).find((a) => a.name === "Counter").position,
    );
  // Reads the middle of a color from the page, as the player's canvas is WebGPU.
  async function find(color) {
    for (let i = 0; i < 40; i++) {
      const png = decode(await page.screenshot());
      const at = [];
      for (let y = 0; y < png.height; y++)
        for (let x = 0; x < png.width; x++) {
          const i = (y * png.width + x) * png.channels;
          if (color.every((c, n) => Math.abs(png.data[i + n] - c) < 40)) at.push([x, y]);
        }
      if (at.length > 200) {
        const middle = (n) => at.reduce((sum, p) => sum + p[n], 0) / at.length;
        return [middle(0), middle(1)];
      }
      await page.waitForTimeout(250);
    }
    assert.fail(`${color} should be drawn`);
  }
  async function moves(act, wanted) {
    await act();
    for (let i = 0; i < 40; i++) {
      const [x, y] = await position();
      if (Math.abs(x - wanted[0]) < 1 && Math.abs(y - wanted[1]) < 1) return;
      await page.waitForTimeout(100);
    }
    assert.deepEqual((await position()).slice(0, 2), wanted);
  }
  const jump = await find(green);
  const kick = await find(red);
  if (process.env.LOOM_TOUCH_SHOTS) await page.screenshot({ path: process.env.LOOM_TOUCH_SHOTS + "/hosted.png" });
  await moves(() => page.touchscreen.tap(...jump), [0, 10]);
  await moves(() => page.touchscreen.tap(...kick), [0, 1010]);
  // The stick sits in the other bottom corner, as far in as the button.
  const box = await page.locator("iframe").boundingBox();
  const cdp = await page.context().newCDPSession(page);
  const send = (type, ...touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  await moves(() => send("touchStart", { x: box.x + 20 + 110, y: jump[1] - 20 }), [10, 1010]);
  await send("touchEnd");
  // The game fills a phone's screen. A tap at the top shows the way out.
  const full = () => page.evaluate(() => !!document.querySelector(".play-stage:is(:fullscreen, .filled)"));
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  async function leave() {
    assert.ok(await full());
    await page.locator(".show-tools").waitFor({ state: "detached" });
    await page.touchscreen.tap(400, 15);
    await page.locator(".show-tools").waitFor();
    await stop.tap();
    assert.equal(await page.locator("iframe").count(), 0);
    await page.waitForFunction(() => !document.querySelector(":fullscreen, .filled"));
  }
  await leave();

  // An iPhone offers a page no fullscreen of its own.
  await page.addInitScript(() => Object.defineProperty(document, "fullscreenEnabled", { value: false }));
  await page.reload();
  await page.getByRole("button", { name: "Play", exact: true }).tap();
  await stop.waitFor();
  await find(green);
  const filled = await page.locator(".play-stage.filled").boundingBox();
  assert.deepEqual(filled, { x: 0, y: 0, width: 800, height: 700 });
  await leave();
});
