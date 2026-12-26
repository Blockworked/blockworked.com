import assert from "node:assert/strict";
import test from "node:test";
import { encode } from "fast-png";
import { validateProject } from "../src/validate.js";
import { library } from "../public/model-data.js";
import starter from "../src/starter.json" with { type: "json" };

function setup() {
  const project = structuredClone(starter);
  const shape = {
    kind: "brush", points: Array.from({ length: 4096 }, (_, i) => [i / 4096, 1]),
    stroke: "#aabbcc", fill: null, opacity: 1, width: 2,
  };
  const background = encode({ width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) });
  const drawing = {
    version: 1, width: 1, height: 1, shapes: [shape],
    background: "data:image/png;base64," + Buffer.from(background).toString("base64"),
  };
  const image = { name: "Drawing", width: 1, height: 1, pixels: ["aabbccff"], drawing };
  library(project, true)["image-" + "a".repeat(32)] = image;
  return { project, image, drawing, shape };
}

test("only structured drawing data can carry a PNG and long strokes", () => {
  const publish = (project) => validateProject(project, { publish: true });
  publish(setup().project);
  for (const mutate of [
    ({ image, drawing }) => { image.name = drawing.background; },
    ({ drawing }) => { drawing.background = "https://example.com/file.png"; },
    ({ drawing }) => { drawing.background = "data:image/png;base64," + "a".repeat(64); },
    ({ drawing }) => { drawing.extra = "private"; },
    ({ drawing }) => { drawing.version = 2; },
    ({ drawing }) => { drawing.width = 2; },
    ({ shape }) => { shape.kind = "ellipse"; },
    ({ shape }) => { shape.stroke = "url(https://example.com)"; },
    ({ shape }) => { shape.points[0] = ["data:secret", 0]; },
    ({ shape }) => { shape.points[0][0] = NaN; },
    ({ shape }) => { shape.points.length = 8193; },
    ({ shape }) => { shape.opacity = 2; },
    ({ drawing, shape }) => { drawing.shapes = Array(9).fill(shape); },
  ]) {
    const sample = setup();
    mutate(sample);
    assert.throws(() => publish(sample.project));
  }
});

test("polygon sources accept three to 512 corners", () => {
  const { project, shape } = setup();
  shape.kind = "polygon";
  shape.fill = "#112233";
  for (const length of [2, 3, 512, 513]) {
    shape.points = Array.from({ length }, (_, i) => [i, i % 3]);
    const publish = () => validateProject(project, { publish: true });
    if (length === 2 || length === 513) assert.throws(publish);
    else publish();
  }
});
