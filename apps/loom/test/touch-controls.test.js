import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { validateProject } from "../src/validate.js";
import { hopPicture, jumpPicture, touchControlsProject } from "./touch-controls-fixture.js";

const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
let loaded;
async function open(t, project) {
  validateProject(project, { publish: true });
  const wasm = await import("../public/blockloom_web.js");
  globalThis.document = { getElementById: () => null };
  try {
    await (loaded ??= wasm.default({ module_or_path: gunzipSync(readFileSync(bundle)) }));
  } finally {
    delete globalThis.document;
  }
  const vm = new wasm.Preview(JSON.stringify(project));
  t.after(() => vm.free());
  vm.setUiTouch(true);
  vm.setUiViewport(800, 360, 1);
  let items = [];
  const game = {
    vm,
    step(fingers, keys = []) {
      if (fingers) vm.setFingers(JSON.stringify(fingers));
      const [player] = JSON.parse(vm.step(1 / 60, JSON.stringify(keys)));
      const paint = vm.interface();
      if (paint) items = JSON.parse(paint).items;
      return { say: player.say, x: player.components.find((c) => c.component === "Place").placement.position[0] };
    },
    labels: () => items.filter((i) => i[0] === "l").map((i) => i[3]),
    pictures: () => items.filter((i) => i[0] === "i").map((i) => i[3]),
    // The middle of a named button, or of a picture.
    at: (name) => items.find((i) => (i[0] === "l" || i[0] === "i") && i[3] === name)[1].slice(4),
    // The stick's track is the widest shape at the left.
    stick: () => items.filter((i) => i[0] === "r" && i[1][4] < 400).sort((a, b) => b[2][0] - a[2][0])[0],
  };
  game.step();
  return game;
}

test("automatic touch controls press what the blocks read", { skip: !existsSync(bundle) }, async (t) => {
  const game = await open(t, touchControlsProject());
  assert.deepEqual(game.labels(), ["Q"]);
  assert.deepEqual(game.pictures(), [jumpPicture]);
  const [, [, , , , x, y], [w]] = game.stick();
  const right = [1, x + w * 0.45, y];
  const jump = [2, ...game.at(jumpPicture)];
  game.step([right, jump]);
  assert.equal(game.step([right, jump]).say, "true/false/true/false");
  game.step([right]);
  assert.equal(game.step([right]).say, "false/false/true/false");
  // A tap between two frames is one press, whatever its finger did since.
  const q = [3, ...game.at("Q")];
  const before = game.step([]).x;
  game.step([q]);
  for (let i = 0; i < 3; i++) game.step([]);
  const after = game.step([]);
  assert.equal(after.x, before + 1);
  assert.equal(after.say, "false/false/false/false");
  // A keyboard puts them away, and a touch anywhere brings them back.
  game.step(null, ["KeyW"]);
  assert.deepEqual(game.labels(), []);
  game.step([[4, 400, 180]]);
  assert.deepEqual(game.labels(), ["Q"]);
  assert.throws(() => game.vm.setFingers("[[1,2]]"), /Invalid touch/);
});

test("a game's own control replaces the automatic one", { skip: !existsSync(bundle) }, async (t) => {
  const game = await open(t, touchControlsProject({ own: true }));
  assert.deepEqual(game.pictures(), [hopPicture]);
  const finger = [1, ...game.at(hopPicture)];
  game.step([finger]);
  assert.equal(game.step([finger]).say, "true/false/false/false");
  const off = touchControlsProject({ own: true });
  off.settings.input.touch_controls = false;
  const plain = await open(t, off);
  assert.deepEqual(plain.labels(), []);
  plain.step([finger]);
  assert.equal(plain.step([finger]).say, "true/false/false/false");
});

test("a finger on a control isn't the world's", { skip: !existsSync(bundle) }, async (t) => {
  const project = touchControlsProject();
  const [player] = project.actors;
  const said = (value) => ({ kind: "Text", value });
  player.strands = [
    ...player.strands.slice(1),
    ...["WhenClicked", "WhenTouched"].map((type) => ({
      id: crypto.randomUUID(),
      x: 0,
      y: 0,
      instructions: [
        { id: crypto.randomUUID(), kind: { type } },
        { id: crypto.randomUUID(), kind: { type: "Say", text: said(type) } },
      ],
    })),
  ];
  const game = await open(t, project);
  const press = (id, at) => {
    game.vm.setFingers(JSON.stringify([[id, ...at]]));
    game.vm.setTouches(JSON.stringify([[{ id, position: [0, 0] }], true]));
    game.step([[id, ...at]]);
    game.step([]);
    // The page reports the click after the finger is up.
    game.vm.click(player.id, id);
    return game.step([]).say;
  };
  assert.equal(press(1, game.at("Q")), "");
  assert.notEqual(press(2, [400, 180]), "");
});

test("uploads keep touch settings and refuse malformed ones", () => {
  const good = () => touchControlsProject({ own: true });
  const project = good();
  project.settings.input.touch_controls = false;
  validateProject(project, { publish: true });
  const node = (p) => p.world.interface.nodes[0];
  for (const break_ of [
    (p) => (p.settings.input.touch_controls = "no"),
    (p) => (p.settings.input.actions[0].touch_image = "assets/jump.png"),
    (p) => (p.settings.input.actions[0].touch_label = "x".repeat(65)),
    (p) => (node(p).touch.control = "Tap"),
    (p) => (node(p).touch.action = 4),
    (p) => (node(p).touch.speed = 4),
    (p) => (node(p).touch.touch_only = 1),
  ]) {
    const bad = good();
    break_(bad);
    assert.throws(() => validateProject(bad, { publish: true }));
  }
});
