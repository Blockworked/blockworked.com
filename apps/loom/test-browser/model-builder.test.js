import assert from "node:assert/strict";
import test from "node:test";
import { decode } from "fast-png";
import { launch } from "./studio-session.js";
import { library } from "../public/model-data.js";

test("Model builder picks, moves, colors and reshapes parts without changing the project until Save", async (t) => {
  const { page, origin, read, click, ready } = await launch(t);
  page.setDefaultTimeout(16000);
  await page.goto(origin + "/studio?view=game&mode=3d");
  await ready();
  const initial = await read();
  await click("Assets");
  await click("New model");
  const dialog = page.locator("#model-builder");
  const button = (name) => dialog.getByRole("button", { name, exact: true });
  const input = (name) => dialog.getByLabel(name, { exact: true });
  const enter = async (name, value) => {
    await input(name).fill(value);
    await input(name).press("Enter");
  };
  const canvas = dialog.locator("canvas");
  await dialog.waitFor();
  await dialog.locator(".builder-loading").waitFor({ state: "detached" });
  await button("Front").click();
  await dialog.getByRole("button", { name: "Front", pressed: true }).waitFor();
  const { data, channels, width, height } = decode(await canvas.screenshot());
  const center = (Math.floor(height / 2) * width + Math.floor(width / 2)) * channels;
  assert.ok(data[center + 2] > data[center] + 40, "the blue starter cube is visible");
  assert.ok(await button("Delete").isDisabled());
  const rect = await canvas.boundingBox();
  const drag = async (x, y, dx, dy) => {
    await page.mouse.move(rect.x + x, rect.y + y);
    await page.mouse.down();
    await page.mouse.move(rect.x + x + dx, rect.y + y + dy, { steps: 5 });
    await page.mouse.up();
  };
  await drag(40, 50, 55, 13);
  await dialog.getByRole("button", { name: "Front", pressed: false }).waitFor();
  assert.ok(await button("Undo").isDisabled(), "orbit stays out of edit history");
  await button("Zoom in").click();
  await dialog.getByText("125%").waitFor();
  await button("Reset view").click();
  await dialog.getByText("100%").waitFor();

  await button("Sphere").click();
  await button("Front").click();
  await dialog.getByRole("button", { name: "Front", pressed: true }).waitFor();
  const x = rect.width / 2 - rect.height * 0.15;
  await canvas.click({ position: { x, y: rect.height / 2 } });
  assert.equal(await button("Box 1").getAttribute("aria-pressed"), "true");
  await button("Duplicate").click();
  assert.equal(await input("Position X").inputValue(), "-1", "duplicate does not cover the sphere");
  await button("Undo").click();
  await enter("Position Z", "0.415");
  await button("Move").click();
  await page.mouse.move(rect.x + x, rect.y + rect.height / 2);
  await page.mouse.down();
  await page.mouse.move(rect.x + x + 25, rect.y + rect.height / 2 - 20);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  assert.equal(await input("Position X").inputValue(), "0", "Escape cancels the active gesture");
  await drag(x, rect.height / 2, -50, -45);
  assert.ok(Number(await input("Position X").inputValue()) < 0);
  assert.ok(Number(await input("Position Y").inputValue()) > 0);
  assert.equal(await input("Position Z").inputValue(), "0.415");
  await page.keyboard.press("Control+z");
  assert.equal(await input("Position X").inputValue(), "0");
  await button("Redo").click();
  assert.ok(Number(await input("Position X").inputValue()) < 0);

  await button("Duplicate").click();
  await button("Box 3").waitFor();
  await button("Delete").click();
  assert.equal(await button("Box 3").count(), 0);
  await button("Sphere 2").click();
  await input("Part shape").selectOption("cone");
  await enter("Size X", "0");
  await button("Save model").click();
  await dialog.getByText(/Size out of range/).waitFor();
  await enter("Size X", "0.6");
  await enter("Position Z", "-1.5");
  await enter("Rotation Y", "45");
  await button("#ef7662").click();
  assert.equal(await input("Color hex").inputValue(), "#ef7662");
  await enter("Color hex", "#a79c58");
  await input("Model name").fill("Signal");
  assert.deepEqual(await read(), initial);
  await button("Close").click();
  await button("Keep editing").click();
  await button("Save model").click();
  await dialog.waitFor({ state: "detached" });
  const saved = await read();
  const item = Object.values(library(saved)).find((item) => item.name === "Signal");
  assert.equal(item.builder.parts.length, 2);
  assert.deepEqual(item.builder.parts[1], {
    kind: "cone",
    color: "#a79c58",
    position: [1, 0, -1.5],
    size: [0.6, 1, 1],
    rotation: [0, 45, 0],
  });

  await click("Edit model");
  await page.setViewportSize({ width: 390, height: 800 });
  await button("Cone 2").click();
  assert.equal(await input("Color hex").inputValue(), "#a79c58");
  assert.ok(await dialog.evaluate((node) => node.scrollWidth === node.clientWidth));
  await button("Cylinder").click();
  await page.keyboard.press("Escape");
  await button("Discard").click();
  assert.deepEqual(await read(), saved);
});
