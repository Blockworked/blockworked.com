import assert from "node:assert/strict";
import test from "node:test";
import { decode } from "fast-png";
import { launch } from "./studio-session.js";
import { validateProject } from "../src/validate.js";

// Written for the retired flat interface format and the old designer's
// layout: its clicks and its reads of world.interface.widgets need redoing
// against the tree designer before it can run again.
test("GPUI aligns a mixed selection and spaces widgets with one undo per gesture", { skip: "Redo for the tree designer" }, async (t) => {
  const { page, origin, click, ready, read } = await launch(t);
  page.setDefaultTimeout(18000);
  await page.goto(origin + "/studio");
  await ready();
  await click("Interface");
  const canvas = page.frameLocator("#code-frame").locator("[data-editor=ready] canvas");
  const paint = () =>
    page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        ),
    );
  // Native GPUI controls share a single canvas inside the editor frame.
  const press = async (x, y, modifiers = []) => {
    await canvas.click({ position: { x, y }, modifiers });
    await paint();
  };
  const positions = async () => (await read()).world.interface.widgets.map((w) => w.element.offset);
  await paint();
  await press(47, 217);
  const field = async (y, value) => {
    await press(1340, y);
    await page.keyboard.press("Control+a");
    await page.keyboard.type(value);
    await page.keyboard.press("Enter");
    await paint();
  };
  await field(625, "45");
  assert.equal((await read()).world.interface.widgets[0].fx.rotation, 45);
  // The rotated GPUI label is an SVG mask. Sample its centre, away from the resize handles.
  const { x, y } = await canvas.boundingBox();
  const { data, channels } = decode(
    await page.screenshot({ clip: { x: x + 320, y: y + 83, width: 18, height: 18 } }),
  );
  let white = 0;
  for (let i = 0; i < data.length; i += channels) if (data[i] > 190) white++;
  assert.ok(white > 8, "The rotated button should retain its label");
  await field(658, "0.5");
  await field(692, "15");
  await field(726, "10");
  const effect = await read();
  assert.deepEqual(effect.world.interface.widgets[0].fx, { offset: [15, 10], opacity: 0.5, rotation: 45 });
  validateProject(effect, { publish: true });
  for (let i = 0; i < 4; i++) await click("Undo");
  assert.equal((await read()).world.interface.widgets[0].fx, undefined);
  for (const x of [145, 47, 145]) await press(x, 217);
  await press(335, 141);
  await page.keyboard.press("Shift+ArrowDown");
  await paint();
  const initial = await positions();
  assert.deepEqual(initial, [
    [20, 20],
    [32, 78],
    [44, 116],
    [56, 164],
  ]);

  await press(330, 90, ["Control"]);
  await press(150, 568); // Select multiple
  await press(354, 190); // Button on stage
  await press(62, 684); // Toggle in the hierarchy
  if (process.env.LOOM_ROOM_SHOTS)
    await page.screenshot({
      path: process.env.LOOM_ROOM_SHOTS + "/interface.png",
    });
  await press(150, 568); // Done selecting
  assert.deepEqual(await positions(), initial);
  await press(1325, 116); // Align center
  const centered = initial.map(([, y]) => [38, y]);
  assert.deepEqual(await positions(), centered);
  await press(1379, 213); // Space evenly down
  const spaced = await read();
  assert.deepEqual(await positions(), [
    [38, 20],
    [38, 68],
    [38, 116],
    [38, 164],
  ]);
  validateProject(spaced, { publish: true });
  await click("Undo");
  assert.deepEqual(await positions(), centered);
  await click("Undo");
  assert.deepEqual(await positions(), initial);
  await click("Redo");
  await click("Redo");
  assert.deepEqual(await read(), spaced);
  await page.reload();
  await ready();
  assert.deepEqual(await read(), spaced);
  await click("Game");
  const widgets = page.locator("#stage .interface-layer > div > div");
  await widgets.nth(3).waitFor();
  const boxes = await widgets.evaluateAll((nodes) => nodes.map((el) => el.getBoundingClientRect().toJSON()));
  assert.equal(boxes.length, 4);
  for (const [i, box] of boxes.entries()) {
    assert.equal(box.x, boxes[0].x);
    assert.ok(Math.abs(box.y - boxes[0].y - i * box.height * 1.2) < 0.1);
  }
});
