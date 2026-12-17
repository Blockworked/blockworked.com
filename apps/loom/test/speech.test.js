import assert from "node:assert/strict";
import test from "node:test";
import starter from "../src/starter.json" with { type: "json" };
import { validateProject } from "../src/validate.js";
import { bubbleStyle } from "../public/speech.js";

function styled(edit) {
  const project = structuredClone(starter);
  edit(project.world.speech_bubble);
  project.scenes[0].world = project.world;
  return project;
}

test("A world's speech bubble style validates within the desktop's limits", () => {
  validateProject(
    styled((s) => {
      s.background = "#102030";
      s.font_size = 24;
      s.max_width = 400;
      s.padding = [16, 4];
      s.offset = [10, -30];
    }),
    { publish: true },
  );
  assert.throws(
    () => validateProject(styled((s) => (s.font_asset = "fonts/round.ttf"))),
    /custom bubble font/,
  );
  assert.throws(() => validateProject(styled((s) => (s.max_width = 20))));
  assert.throws(() => validateProject(styled((s) => (s.padding = [-1, 0]))));
  assert.throws(() => validateProject(styled((s) => (s.text = "red"))));
});

test("Bubbles take the world's colors, size, padding and offset", () => {
  const css = bubbleStyle({
    ...starter.world.speech_bubble,
    padding: [16, 4],
    offset: [10, -30],
  });
  assert.match(css, /--bubble-background:#FFFFFF/);
  assert.match(css, /--bubble-border:#B8C0CC/);
  assert.match(css, /font-size:18px/);
  assert.match(css, /max-width:min\(260px,90%\)/);
  assert.match(css, /padding:4px 16px/);
  assert.match(css, /translate\(calc\(-50% \+ 10px\),calc\(-100% \+ -30px\)\)/);
});
