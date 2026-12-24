import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { local } from "../scripts/local.js";

test("the touch overlay holds and releases the keys a project uses", async (t) => {
  const { origin, close } = await local();
  t.after(close);
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || "/usr/bin/chromium" });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await page.goto(origin);
  const show = (id) =>
    page.evaluate(async (id) => {
      const { touchKeys } = await import("/hosted-controls.js");
      const project = id && (await (await fetch("/api/examples/" + id)).json());
      const scene = document.createElement("div");
      scene.style.cssText = "position:relative;height:500px";
      const tools = document.createElement("div");
      tools.className = "tools";
      tools.append(document.createElement("button"));
      const stage = document.createElement("div");
      stage.append(scene, tools);
      document.body.replaceChildren(stage);
      const frame = document.createElement("iframe");
      scene.append(frame);
      window.sent = [];
      window.stopKeys = new AbortController();
      touchKeys(scene, frame, { postMessage: (m) => sent.push(m) }, stopKeys.signal, project);
    }, id);
  const labels = () => page.locator(".action-keys button").allTextContents();
  const sent = () => page.evaluate(() => sent.splice(0).filter((m) => m.code));
  const stick = page.locator(".move-stick");

  await show("pixel-art");
  await page.getByRole("button", { name: "Controls" }).click();
  assert.deepEqual(await labels(), ["1", "2", "3", "4", "5", "6", "Space", "C"]);
  assert.equal(await stick.innerText(), "Arrows");
  const box = await stick.boundingBox();
  await page.mouse.move(box.x + box.width - 5, box.y + box.height / 2);
  await page.mouse.down();
  assert.deepEqual(await sent(), [{ code: "ArrowRight", down: true }]);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  assert.deepEqual(await sent(), [{ code: "ArrowRight", down: false }]);
  await page.mouse.up();
  await page.getByRole("button", { name: "C", exact: true }).click();
  assert.deepEqual(await sent(), [
    { code: "KeyC", down: true },
    { code: "KeyC", down: false },
  ]);
  await page.evaluate(() => stopKeys.abort());
  assert.equal(await page.locator(".touch-keys").count(), 0);

  await show("workshop");
  await page.getByRole("button", { name: "Controls" }).click();
  assert.equal(await stick.isVisible(), false);
  await show(null);
  await page.getByRole("button", { name: "Controls" }).click();
  assert.equal(await stick.innerText(), "WASD");
  assert.deepEqual(await labels(), ["Q", "E", "F", "Esc", "Shift", "Space"]);
});
