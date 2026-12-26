import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { encode } from "fast-png";
import { launch } from "./studio-session.js";
import { library, unpack } from "../public/model-data.js";
import { validateProject } from "../src/validate.js";

async function editor(t) {
  const { origin, click, page, ready, read } = await launch(t);
  await page.goto(origin + "/studio?view=game");
  await ready();
  await click("Assets");
  const tray = page.locator(".asset-tray");
  const dialog = page.getByRole("dialog", { name: "Drawing", exact: true });
  const canvas = dialog.getByLabel("Drawing canvas");
  const press = (name) => dialog.getByRole("button", { name, exact: true }).click();
  const draw = async (x, y, x2 = x, y2 = y) => {
    const box = await canvas.boundingBox();
    const at = (u, v) => [box.x + u * box.width, box.y + v * box.height];
    await page.mouse.move(...at(x, y));
    await page.mouse.down();
    await page.mouse.move(...at(x2, y2), { steps: 6 });
    await page.mouse.up();
  };
  const result = async () => {
    await dialog.waitFor({ state: "hidden" });
    const project = await read();
    validateProject(project, { publish: true });
    const [item] = Object.values(library(project));
    const pixels = unpack(item.pixels, Uint8Array);
    const pixel = (x, y) => {
      const offset = (y * item.width + x) * 4;
      return Array.from(pixels.slice(offset, offset + 4));
    };
    return { pixel, ...item.drawing };
  };
  return { tray, dialog, canvas, press, page, draw, result, read };
}

test("A touch user can finish a polygon and remove a corner", async (t) => {
  const { tray, dialog, canvas, press, page, result } = await editor(t);
  await page.setViewportSize({ width: 390, height: 800 });
  await tray.getByRole("button", { name: "New drawing" }).click();
  await press("Polygon");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  const tap = async (u, v) => {
    const { x, y, width, height } = await canvas.boundingBox();
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ id: 1, x: x + width * u, y: y + height * v }],
    });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  await tap(0.2, 0.2);
  await tap(0.8, 0.2);
  await tap(0.8, 0.8);
  await tap(0.2, 0.8);
  await press("Finish");
  await press("Remove point");
  await tap(0.2, 0.8);
  await dialog.getByRole("button", { name: "Remove point" }).waitFor({ state: "hidden" });
  await press("Save image");
  assert.equal((await result()).shapes[0].points.length, 3);
});

test("Polygon corners are editable and an unfinished shape never leaks into a save", async (t) => {
  const { tray, dialog, canvas, press, page, draw, result } = await editor(t);
  await tray.getByRole("button", { name: "New drawing" }).click();
  await press("Polygon");
  await draw(0.2, 0.2);
  await draw(0.8, 0.2);
  await press("Save image");
  await dialog.getByText(/Unfinished polygon/).waitFor();
  await canvas.press("Escape");
  assert.equal(await dialog.locator(".drawing-list button").count(), 0);
  await draw(0.2, 0.2);
  await draw(0.8, 0.2);
  await draw(0.7, 0.6);
  await canvas.press("Backspace");
  await draw(0.8, 0.8);
  await draw(0.2, 0.8);
  await draw(0.2, 0.2);
  await dialog.getByRole("button", { name: "Reshape", pressed: true }).waitFor();
  await draw(0.5, 0.2, 0.5, 0.5);
  await draw(0.8, 0.8, 0.65, 0.9);
  await press("Undo");
  await press("Redo");
  await press("Reshape");
  await page.keyboard.down("Alt");
  await draw(0.5, 0.5);
  await page.keyboard.up("Alt");
  await press("Undo");
  const download = page.waitForEvent("download");
  await press("Export SVG");
  const svg = await readFile(await (await download).path(), "utf8");
  assert.match(svg, /<polygon points="/);
  await press("Save image");
  const { shapes, pixel } = await result();
  assert.equal(shapes.length, 1);
  assert.equal(shapes[0].kind, "polygon");
  assert.equal(shapes[0].points.length, 5);
  assert.ok(Math.abs(shapes[0].points[3][1] - 0.9 * 512) < 3);
  assert.equal(pixel(256, 150)[3], 0);
  assert.equal(pixel(256, 350)[3], 255);
});

test("Drawing keeps geometry editable and saves pixels without handles or the checkerboard", async (t) => {
  const { tray, dialog, canvas, press, page, draw, result, read } = await editor(t);
  const before = await read();
  await tray.getByRole("button", { name: "New drawing" }).click();
  await press("Save image");
  await dialog.getByText(/drawing is empty/).waitFor();
  await press("512 × 512 px");
  const size = dialog.getByRole("dialog", { name: "Resize image" });
  await size.getByLabel("Width").fill("128");
  await size.getByLabel("Height").fill("128");
  await press("Resize");
  await canvas.press("r");
  await canvas.press("Enter");
  await canvas.press("ArrowRight");
  await canvas.press("Delete");
  await press("Rectangle");
  await draw(0.1, 0.1, 0.4, 0.4);
  await draw(0.4, 0.4, 0.6, 0.6);
  await draw(0.25, 0.25, 0.35, 0.35);
  await press("#fa6756");
  await press("Ellipse");
  await draw(0.3, 0.3, 0.8, 0.8);
  await press("#ffffff");
  await press("Move backward");
  await press("Duplicate");
  await press("Delete");
  await press("Undo");
  assert.equal(await dialog.locator(".drawing-list button").count(), 3);
  await press("Redo");
  assert.equal(await dialog.locator(".drawing-list button").count(), 2);
  await press("Brush");
  await press("Pick color");
  await draw(0.5, 0.5);
  assert.equal(await dialog.getByLabel("Color hex").inputValue(), "#fa6756");
  await dialog.getByLabel("Color hex").fill("#268674");
  await dialog.getByLabel("Color hex").press("Enter");
  await dialog.getByLabel("Stroke width").fill("3");
  await dialog.getByLabel("Stroke width").press("Enter");
  await draw(0.08, 0.95, 0.4, 0.95);
  await press("Eraser");
  await draw(0.28, 0.95);
  await canvas.press("Control+z");
  await press("Line");
  await draw(0.8, 0.05, 0.8, 0.35);
  await press("Rotate clockwise");
  await press("Flip horizontally");
  await dialog.getByLabel("Opacity").fill("50");
  await press("Zoom in");
  await press("Fit");
  await press("Close");
  await press("Keep editing");
  const downloading = page.waitForEvent("download");
  await press("Export SVG");
  const file = await downloading;
  assert.equal(file.suggestedFilename(), "Drawing.svg");
  const xml = await readFile(await file.path(), "utf8");
  const vector = await page.evaluate((xml) => {
    const svg = new DOMParser().parseFromString(xml, "image/svg+xml").documentElement;
    return {
      size: svg.getAttribute("viewBox"),
      elements: Array.from(svg.children, (node) => node.localName),
      color: svg.children[1].getAttribute("fill"),
      alpha: svg.lastElementChild.getAttribute("stroke-opacity"),
    };
  }, xml);
  assert.deepEqual(vector, {
    size: "0 0 128 128",
    elements: ["ellipse", "rect", "polyline", "polyline"],
    color: "#fa6756",
    alpha: "0.5",
  });
  assert.deepEqual(await read(), before);
  await canvas.press("Control+s");
  const { shapes, width, height, pixel } = await result();
  assert.deepEqual([width, height], [128, 128]);
  assert.deepEqual(
    shapes.map((s) => s.kind),
    ["ellipse", "rect", "brush", "line"],
  );
  assert.equal(shapes[1].fill, "#fa6756");
  assert.ok(Math.abs(shapes[1].points[0][0] - 25.6) < 1);
  assert.ok(Math.abs(shapes[1].points[1][1] - 89.6) < 1);
  assert.ok(shapes[2].points.length >= 3);
  assert.equal(shapes[2].width, 3);
  assert.equal(shapes[2].stroke, "#268674");
  assert.equal(shapes[3].opacity, 0.5);
  assert.ok(shapes[3].points[0][0] < shapes[3].points[1][0]);
  assert.deepEqual(pixel(0, 0), [0, 0, 0, 0]);
  assert.deepEqual(pixel(64, 64), [250, 103, 86, 255]);
  assert.deepEqual(pixel(95, 70), [255, 255, 255, 255]);
});

test("Imported artwork survives saving and removing overlays on a narrow screen", async (t) => {
  const { tray, dialog, canvas, press, page, draw, result, read } = await editor(t);
  const pixels = new Uint8Array(64 * 64 * 4).fill(255);
  const bytes = encode({ width: 64, height: 64, data: pixels });
  await page.getByLabel("Asset files").setInputFiles({
    name: "Paper.png",
    mimeType: "image/png",
    buffer: Buffer.from(bytes),
  });
  const paper = tray.getByRole("button", { name: "Paper" });
  await paper.waitFor();
  const search = tray.getByLabel("Search assets");
  await search.fill("Pap");
  await paper.click();
  await tray.getByRole("button", { name: "Draw on image" }).click();
  await dialog.waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await press("Brush");
  await press("#384252");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 });
  const touch = (type, ...touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  const { x, y, width, height } = await canvas.boundingBox();
  const finger = (id, u) => ({ id, x: x + width * u, y: y + height / 2 });
  await touch("touchStart", finger(1, 0.3), finger(2, 0.7));
  await touch("touchMove", finger(1, 0.1), finger(2, 0.9));
  await touch("touchEnd");
  assert.ok((await canvas.boundingBox()).width > width * 1.5);
  assert.equal(await dialog.locator(".drawing-list button").count(), 0);
  await press("Fit");
  await touch("touchStart", finger(1, 0.5));
  await touch("touchEnd");
  const bounds = await dialog.boundingBox();
  assert.ok(bounds.width <= 390 && bounds.height <= 844);
  assert.equal(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth), true);
  await press("Save image");
  const first = await result();
  assert.deepEqual(first.pixel(0, 0), [255, 255, 255, 255]);
  assert.equal(await search.inputValue(), "Pap");
  await search.clear();
  await tray.getByRole("button", { name: "Paper", pressed: true }).waitFor();
  assert.deepEqual(first.pixel(32, 32), [56, 66, 82, 255]);
  assert.match(first.background, /^data:image\/png;base64,/);
  await tray.getByRole("button", { name: "Edit drawing" }).click();
  await press("Brush 1");
  await press("Delete");
  await press("Save image");
  const second = await result();
  assert.equal(second.shapes.length, 0);
  assert.equal(second.background, first.background);
  assert.deepEqual(second.pixel(32, 32), [255, 255, 255, 255]);
  const before = await read();
  await tray.getByRole("button", { name: "Edit drawing" }).click();
  await press("Brush");
  await draw(0.3, 0.4);
  await page.keyboard.press("Escape");
  await press("Discard");
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(await read(), before);
});
