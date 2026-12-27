import assert from "node:assert/strict";
import test from "node:test";
import { imagePixels, library } from "../public/model-data.js";
import { hexPixels, spriteCover } from "../src/sprite-cover.js";
import { cover3D } from "../src/cover3d.js";
import { start3D } from "../public/scene.js";
import starter from "../src/starter.json" with { type: "json" };

const path = "image-" + "a".repeat(32);
const part = (actor, component) => actor.components.find((c) => c.component === component);

function sheet(p) {
  const width = 2048,
    height = 512;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i + (i < data.length / 2 ? 0 : 1)] = 255;
    data[i + 3] = 255;
  }
  const pixels = imagePixels(data, width, height);
  assert.equal(pixels[0], "rgba1");
  library(p, true)[path] = { name: "Lamp", width, height, pixels };
}

test("Legacy covers read exact model and sprite pixels across mixed chunk sizes", () => {
  const sample = hexPixels(["ff", "fe00", "aa02", "04", "06ff"]);
  assert.equal(sample(0), 0xfffe00aa);
  assert.equal(sample(4), 0x020406ff);
});

test("Multiple actors sample separate frames of one compressed sheet in the opening cover", () => {
  const p = structuredClone(starter);
  sheet(p);
  for (const [first, a] of p.actors.entries()) {
    part(a, "Look").visual = { shape: "Image", path, size: [64, 64] };
    a.components.push({
      component: "Animation",
      animation: {
        clips: [{ name: "Lamp", sheet: { image: path, columns: 1, rows: 2, first, count: 1 } }],
        states: [],
        initial: "",
      },
    });
  }
  const draw = spriteCover(p);
  for (const [i, a] of p.actors.entries()) {
    const shapes = [];
    draw(
      shapes,
      part(a, "Look").visual,
      part(a, "Place").placement,
      part(a, "Animation").animation.clips[0].sheet,
      0,
    );
    assert.equal(shapes.length, 256);
    assert.deepEqual([...new Set(shapes.map((s) => s[6]))], [i === 0 ? "#ff0000" : "#00ff00"]);
  }
});

test("3D map covers read both cells of a large compressed tileset", () => {
  const p = start3D(structuredClone(starter));
  sheet(p);
  const ground = p.actors[1];
  part(ground, "Place").placement.rotation = [-90, 0, 0];
  part(ground, "Look").visual = {
    shape: "Tilemap",
    tilemap: {
      tileset: path,
      width: 2,
      height: 1,
      tiles: [0, 1],
      tile_size: [3, 3],
      sheet_columns: 1,
      sheet_rows: 2,
      animations: [],
    },
  };
  const { polygons } = JSON.parse(cover3D(p));
  assert.ok(polygons.some(([, color]) => /^#..0000$/i.test(color)));
  assert.ok(polygons.some(([, color]) => /^#00..00$/i.test(color)));
});

test("static sprite covers merge solid runs without joining across transparency", () => {
  const p = structuredClone(starter);
  const [actor] = p.actors;
  const visual = { shape: "Image", path, size: [50, 10] };
  part(actor, "Look").visual = visual;
  const placement = { position: [0, 0], rotation: [0, 0, 90], scale: 1 };
  library(p, true)[path] = {
    name: "Stripes",
    width: 5,
    height: 1,
    pixels: ["ff0000ffff0000ff00000000ff0000ffff0000ff"],
  };
  const shapes = [];
  spriteCover(p)(shapes, visual, placement, undefined, 0);
  assert.deepEqual(shapes.map((shape) => shape[1]), [-15, 15]);
  assert.ok(shapes.every((shape) => shape[2] >= 20 && shape[6] === "#ff0000"));
});
