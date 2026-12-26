import assert from "node:assert/strict";
import test from "node:test";
import { workspaceLayout } from "../public/studio-layout.js";
import { matches } from "../public/studio-commands.js";

test("Studio reserves space for the palette and gives a stacked game its full row", () => {
  const full = workspaceLayout("split", 1440, 740, {}, {});
  assert.equal(full.actors, 224);
  assert.equal(full.inspector, true);
  assert.ok(full.palette >= 290);
  assert.ok(full.code - full.palette >= 320);
  assert.ok(1440 - full.stageLeft - full.stageRight >= 320);
  assert.equal(full.stageLeft, full.actors + full.code + 6);
  assert.equal(full.stageRight, 240);
  const narrow = workspaceLayout("split", 800, 635, { inspector: true }, {});
  assert.equal(narrow.stacked, true);
  assert.ok(narrow.top > 200 && narrow.top < 450);
  assert.equal(narrow.stageLeft, 0);
  assert.equal(narrow.stageRight, 0);
  assert.equal(narrow.actors + narrow.code + 240, 800);
});

test("Default panels leave scripts readable at phone, tablet and laptop widths", () => {
  for (const width of [320, 390, 559, 600, 800, 910, 1024, 1160, 1280, 1366, 1424, 1440]) {
    for (const view of ["split", "code"]) {
      const layout = workspaceLayout(view, width, 720, {}, {});
      assert.ok(layout.code - layout.palette >= 310, view + " at " + width);
      if (width < 560) assert.equal(layout.palette, 0);
      if (width >= 800) assert.ok(layout.palette >= 250, view + " at " + width);
    }
  }
});

test("Explicit panel choices work on phones and survive incompatible wide-screen sizes", () => {
  for (const width of [320, 390, 610, 760, 909, 910, 1000, 1200, 1440, 2200]) {
    const sizes = { actor: 480, palette: 600, split: 0.85 };
    const prefs = { actors: true, inspector: true, palette: true };
    const left = workspaceLayout("split", width, 700, { ...prefs, preferActors: true }, sizes);
    const right = workspaceLayout("split", width, 700, prefs, sizes);
    const look = workspaceLayout("split", width, 700, { ...prefs, look: true }, sizes);
    assert.ok(left.actors >= 208);
    assert.ok(right.inspector);
    assert.ok(look.look && !look.inspector);
    for (const layout of [left, right, look]) {
      assert.ok(layout.actors + layout.code + (layout.inspector ? 240 : 0) <= width);
      assert.ok(layout.code > layout.palette);
      if (!layout.stacked)
        assert.ok(width - layout.stageLeft - layout.stageRight - (layout.look ? 240 : 0) >= 256);
    }
  }
});

test("Search matches several terms and prefers an exact command to a group or substring", () => {
  const rows = [
    { group: "Assets", name: "New drawing", hint: "Draw a vector image or sprite" },
    { group: "Project", name: "Multiplayer" },
    { group: "Panels", name: "Assets" },
    { group: "Playback", name: "Play" },
  ];
  assert.equal(matches(rows, "assets")[0].name, "Assets");
  assert.equal(matches(rows, "play")[0].name, "Play");
  assert.equal(matches(rows, " sprite   PAINT ")[0].name, "New drawing");
  assert.deepEqual(matches(rows, "not-present"), []);
  assert.deepEqual(matches(rows, ""), rows);
});
