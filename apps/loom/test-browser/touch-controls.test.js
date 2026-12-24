import assert from "node:assert/strict";
import test from "node:test";
import { touchControlsProject } from "../test/touch-controls-fixture.js";
import { launch } from "./studio-session.js";

const jumpGreen = [0, 255, 0];
const hopRed = [255, 0, 0];

// Finds what a game's screen canvas drew, in page coordinates.
function screen(area) {
  const canvas = area.locator('canvas[aria-hidden="true"]');
  const middle = (color) =>
    canvas.evaluate((canvas, color) => {
      const { width, height } = canvas;
      if (!width || !height) return null;
      const { data } = canvas.getContext("2d").getImageData(0, 0, width, height);
      let left = width, right = -1, top = height, bottom = -1;
      for (let i = 0; i < data.length; i += 4) {
        const x = (i / 4) % width, y = Math.floor(i / 4 / width);
        // With no color, the stick: whatever is drawn at the left.
        const hit = color ? data[i + 3] > 200 && color.every((c, n) => Math.abs(data[i + n] - c) < 24) : data[i + 3] && x < width * 0.4;
        if (!hit) continue;
        left = Math.min(left, x), right = Math.max(right, x);
        top = Math.min(top, y), bottom = Math.max(bottom, y);
      }
      if (right < 0) return null;
      const box = canvas.getBoundingClientRect(), by = box.width / width;
      return { x: box.x + ((left + right) / 2) * by, y: box.y + ((top + bottom) / 2) * by, width: (right - left) * by };
    }, color);
  async function wait(color, shown = true) {
    for (let i = 0; i < 120; i++) {
      const found = await middle(color);
      if (!!found === shown) return found;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.fail(`${color ?? "stick"} should ${shown ? "" : "not "}be drawn`);
  }
  const says = (text) => area.locator("span").filter({ hasText: text }).first().waitFor();
  return { wait, says };
}

async function touching(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  return (type, ...touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
}

const shot = async (page, name) =>
  process.env.LOOM_TOUCH_SHOTS && (await page.screenshot({ path: `${process.env.LOOM_TOUCH_SHOTS}/${name}.png` }));

async function shared(page, project) {
  await page.evaluate(async (project) => {
    window.stopPlayback?.();
    document.querySelector("#touch-test")?.remove();
    const { playShared } = await import("/player.js");
    const target = document.createElement("div");
    target.id = "touch-test";
    target.style.cssText = "position:fixed;inset:50px;width:720px;height:405px;z-index:1000";
    document.body.append(target);
    window.stopPlayback = await playShared(target, project);
  }, project);
  return page.locator("#touch-test");
}

test("A shared game's touch controls press what its blocks read", async (t) => {
  const { page, origin } = await launch(t);
  const send = await touching(page);
  await page.goto(origin);
  const area = await shared(page, touchControlsProject());
  const game = screen(area);
  await game.says(/^false\/false\/false\/false$/);
  const jump = await game.wait(jumpGreen);
  const stick = await game.wait(null);
  await shot(page, "automatic");
  const thumb = { id: 2, x: stick.x + stick.width * 0.4, y: stick.y };
  const finger = { id: 3, x: jump.x, y: jump.y };
  await send("touchStart", thumb);
  await game.says(/^false\/false\/true\/false$/);
  await send("touchStart", thumb, finger);
  await game.says(/^true\/false\/true\/false$/);
  await shot(page, "pressed");
  await send("touchMove", { ...thumb, x: stick.x - stick.width * 0.4 }, finger);
  await game.says(/^true\/true\/false\/false$/);
  await send("touchCancel");
  await game.says(/^false\/false\/false\/false$/);
  await area.locator("canvas").first().focus();
  await page.keyboard.down("w");
  await game.wait(jumpGreen, false);
  await page.keyboard.up("w");
  const { x, y, width, height } = await area.boundingBox();
  await send("touchStart", { id: 1, x: x + width / 2, y: y + height / 2 });
  await send("touchEnd");
  await game.wait(jumpGreen);

  const off = touchControlsProject({ own: true });
  off.settings.input.touch_controls = false;
  const own = screen(await shared(page, off));
  const hop = await own.wait(hopRed);
  await shot(page, "own");
  await send("touchStart", { id: 1, x: hop.x, y: hop.y });
  await own.says(/^true\/false\/false\/false$/);
  await own.wait(jumpGreen, false);
  await send("touchEnd");
  await own.says(/^false\/false\/false\/false$/);
  await page.evaluate(() => window.stopPlayback());
});

test("Studio's Game and Devices views play a game's own touch controls", async (t) => {
  const { page, ready, click, origin } = await launch(t);
  const send = await touching(page);
  const project = touchControlsProject({ own: true });
  await page.addInitScript((project) => {
    if (window === window.top)
      localStorage.setItem("blockloom.draft.v1", JSON.stringify({ project, selected_actor: project.actors[0].id }));
  }, project);
  await page.goto(origin + "/studio?view=game");
  await ready();
  await click("Play");
  async function hold(area) {
    const game = screen(area);
    const { x, y } = await game.wait(hopRed);
    await send("touchStart", { id: 1, x, y });
    await game.says(/^true\/false\/false\/false$/);
    await send("touchEnd");
    await game.says(/^false\/false\/false\/false$/);
    return { game, x, y };
  }
  const { game, x, y } = await hold(page.locator(".game-stage"));
  // The game's own button already does Jump, so its picture stays away.
  await game.wait(jumpGreen, false);
  await game.wait(null);
  await shot(page, "studio");
  await page.mouse.move(x, y);
  await page.mouse.down();
  await game.says(/^true\/false\/false\/false$/);
  await page.mouse.up();
  await game.says(/^false\/false\/false\/false$/);
  await click("Stop");
  await page.locator("#devices-tab").click();
  const device = page.locator(".device-panel");
  await device.getByRole("button", { name: "Play", exact: true }).click();
  await hold(device);
  await shot(page, "device");
});
