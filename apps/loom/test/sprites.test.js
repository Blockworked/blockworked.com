import assert from "node:assert/strict";
import test from "node:test";
import { mapFrame, readMapFrame, validTransformTail } from "../public/scene-frame.js";
import { animatedTiles, tileCell } from "../public/sprites.js";

test("A room frame carries only valid sprite poses and map cells, including late joins and resets", () => {
  const ok = (...args) => validTransformTail([...Array(10), ...args], false);
  assert.ok(ok(5, 0) && ok(7, 1, 0, 3, 0.25) && ok(127, 15));
  for (const args of [
    [1, 16],
    [0, -1],
    [1, 0, 2, 3, 1.1],
    [1, 0, 0, 128, 0.5],
    [7, 0, 0],
    [5, "A"],
    [1, "/="],
    [2, "A".repeat(8194)],
  ])
    assert.equal(ok(...args), false);
  const map = { sheet_columns: 32, sheet_rows: 32, tiles: Array(4096).fill(-1) };
  const tiles = map.tiles.map((_, i) => (i % 1025) - 1);
  const data = mapFrame(tiles, map.tiles);
  assert.equal(data.length, 8192);
  assert.ok(ok(1.5, data));
  assert.deepEqual(readMapFrame(data, map), tiles);
  assert.deepEqual(readMapFrame(mapFrame(map.tiles, map.tiles), map), map.tiles);
  assert.equal(readMapFrame(data, { ...map, sheet_rows: 1 }), null);
  assert.equal(readMapFrame("AA", map), null);
});

test("Tile picking agrees with the desktop's y-up transform and absolute scale", () => {
  const map = { tile_size: [10, 20], width: 2, height: 2, animations: [{ tile: 2, frames: [2, 3], fps: 2 }] };
  const place = { position: [10, 0], rotation: [0, 0, 90], scale: -2, stretch: [2, 1] };
  assert.deepEqual(tileCell(map, place, -10, -20), [0, 0]);
  assert.deepEqual(tileCell(map, place, 30, 20), [1, 1]);
  assert.equal(tileCell(map, place, 70, 20), null);
  assert.equal(animatedTiles(map, 0.5).get(2), 3);
  assert.equal(animatedTiles(map, 1).get(2), 2);
});
