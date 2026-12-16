import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright";

const executablePath = process.env.CHROMIUM || "/usr/bin/chromium";
test(
  "Interface previews anchor, scale and nest without taking input or loading project markup",
  {
    skip: !existsSync(executablePath) && "Set CHROMIUM to a local browser",
  },
  async (t) => {
    const browser = await chromium.launch({ executablePath, headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1000, height: 760 }, offline: true });
    const requests = [];
    page.on("request", (r) => {
      if (/^https?:/.test(r.url())) requests.push(r.url());
    });
    await page.setContent(
      '<canvas width="1000" height="760"></canvas><div id="overlay" style="position:absolute;top:0;left:0;width:480px;height:360px"></div>',
    );
    const source = readFileSync(new URL("../public/interface-preview.js", import.meta.url), "utf8");
    const result = await page.evaluate(async (code) => {
      const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
      const { showInterface } = await import(url);
      URL.revokeObjectURL(url);
      const overlay = document.getElementById("overlay");
      const widget = (kind, id, parent = "", content = "") => ({
        element: { id, kind, parent, content, anchor: "Center", offset: [0, 0], size: [120, 40] },
      });
      const button = widget("Button", "button", "canvas", '<img src="https://invalid.example/test">');
      button.style = { normal: { background: "#987654", text_color: "#ffffff", text_size: 20, radius: 6 } };
      const canvas = widget("Canvas", "canvas");
      Object.assign(canvas.element, { anchor: "BottomRight", size: [200, 160], offset: [-10, -8] });
      const doc = {
        reference_size: [960, 720],
        theme: "Light",
        scale: "ScaleWithSize",
        widgets: [button, canvas],
      };
      const before = JSON.stringify(doc);
      showInterface(overlay, doc);
      const bounds = (el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return [x, y, width, height];
      };
      const child = overlay.firstChild.firstChild.firstChild;
      const initial = {
        bounds: bounds(child),
        text: child.textContent,
        markup: !!overlay.querySelector("img,script"),
        fill: getComputedStyle(child).backgroundColor,
        font: getComputedStyle(child).fontSize,
        pointer: document.elementFromPoint(410, 315)?.tagName,
        unchanged: before === JSON.stringify(doc),
      };
      overlay.style.width = "960px";
      overlay.style.height = "720px";
      const resized = bounds(child);
      button.layout = { width: { Percent: 50 }, height: { Percent: 25 } };
      button.fx = { offset: [10, -5], rotation: 90, opacity: 0.5 };
      showInterface(overlay, doc);
      const transformed = overlay.firstChild.firstChild.firstChild;
      const effect = { bounds: bounds(transformed), opacity: getComputedStyle(transformed).opacity };
      button.layout.absolute = true;
      showInterface(overlay, doc);
      const absolute = bounds(overlay.firstChild.firstChild.firstChild);
      const row = widget("HorizontalBox", "row");
      Object.assign(row.element, { anchor: "TopLeft", size: [360, 80] });
      const one = widget("Button", "left", "row", "First");
      const two = widget("Label", "right", "row", "Second");
      two.style = { normal: { background: "url(https://invalid.example/private)" } };
      overlay.style.setProperty("--device-scale", "0.5");
      showInterface(overlay, {
        scale: "ConstantPixel",
        theme: "HighContrast",
        safe_area: [20, 10, 0, 0],
        widgets: [row, one, two],
      });
      const [left, right] = overlay.firstChild.firstChild.children;
      const flow = {
        left: bounds(left),
        right: bounds(right),
        text: getComputedStyle(left).color,
        image: getComputedStyle(right).backgroundImage,
      };
      overlay.style.setProperty("--device-scale", "1");
      const rotated = bounds(right);
      const slider = widget("Slider", "slider");
      slider.element.range = [-25, 75];
      const select = widget("Select", "select");
      select.items = ["A", "B"];
      const cycle = widget("Canvas", "cycle", "cycle");
      const image = widget("Image", "image", "", "https://invalid.example/input.png");
      showInterface(overlay, { widgets: [slider, select, cycle, image] });
      const controls = overlay.firstChild.children;
      const shapes = {
        count: controls.length,
        fill: controls[0].firstChild.firstChild.style.width,
        selected: controls[1].firstChild.textContent,
        image: controls[2].childElementCount,
      };
      showInterface(overlay, { widgets: [] });
      return {
        initial,
        resized,
        effect,
        absolute,
        flow,
        rotated,
        shapes,
        empty: overlay.childElementCount === 0,
      };
    }, source);
    assert.deepEqual(result.initial, {
      bounds: [395, 306, 60, 20],
      text: '<img src="https://invalid.example/test">',
      markup: false,
      fill: "rgb(152, 118, 84)",
      font: "10px",
      pointer: "CANVAS",
      unchanged: true,
    });
    assert.deepEqual(result.resized, [790, 612, 120, 40]);
    assert.deepEqual(result.effect, { bounds: [840, 577, 40, 100], opacity: "0.5" });
    assert.deepEqual(result.absolute, [790, 517, 40, 100]);
    assert.deepEqual(result.flow, {
      left: [10, 5, 60, 20],
      right: [74, 5, 60, 20],
      text: "rgb(255, 255, 255)",
      image: "none",
    });
    assert.deepEqual(result.rotated, [148, 10, 120, 40]);
    assert.deepEqual(result.shapes, { count: 3, fill: "25%", selected: "A", image: 0 });
    assert(result.empty);
    assert.deepEqual(requests, []);
  },
);
