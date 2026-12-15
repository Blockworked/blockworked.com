import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import starter from "../src/starter.json" with { type: "json" };
import { validateProject } from "../src/validate.js";

const id = () => crypto.randomUUID().replaceAll("-", "");
const number = (value) => ({ kind: "Number", value });
const op = (op, ...args) => ({ kind: "Op", op, args, saved: number(0) });
const block = (type, fields) => ({ id: id(), kind: { type, ...fields } });
const strand = (...instructions) => ({ id: id(), x: 0, y: 0, instructions });
const move = (axis, by) => block("ChangePosition", { axis, by: number(by) });
const when = (condition, ...body) => block("If", { condition, body });
const key = (player, value) => op("PlayerKeyDown", number(player), { kind: "Text", value });

function projectWithControls() {
  const project = structuredClone(starter);
  project.multiplayer = { enabled: true, max_guests: 8, port: 7777, announce: false };
  const actor = project.actors[0];
  actor.components = actor.components.filter((c) => c.component !== "Body");
  actor.components.find((c) => c.component === "Place").placement.position = [0, 0, 0];
  actor.strands = [
    strand(block("WhenPlayerJoins", { player: "2" }), move("Y", 10)),
    strand(block("WhenPlayerLeaves", { player: "" }), move("Y", -10)),
    strand(block("WhenPlayerJoins", { player: "3" }), move("Y", 100)),
    strand(block("WhenKeyPressed", { key: "space" }), move("Y", 1)),
    strand(
      block("WhenStarted"),
      block("Forever", {
        body: [
          block("Say", { text: op("PlayerCount") }),
          when(key(1, "right arrow"), move("X", 1)),
          when(key(2, "right arrow"), move("X", 2)),
          when(op("PlayerConnected", number(2)), when(key(2, "space"), move("X", 4))),
        ],
      }),
    ),
  ];
  project.scenes[0].actors = project.actors;
  return project;
}

test("the multiplayer blocks can be shared without enabling LAN discovery", () => {
  const project = projectWithControls();
  validateProject(project, { publish: true });
  project.multiplayer.announce = true;
  assert.throws(() => validateProject(project), /Unsupported network settings/);
});

const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
test(
  "the browser VM isolates guest controls and fires one hat per seat change",
  { skip: !existsSync(bundle) && "Build the browser editor to run the online VM" },
  async (t) => {
    const { default: init, Preview } = await import("../public/blockloom_web.js");
    globalThis.document = { getElementById: () => null };
    try {
      await init({ module_or_path: gunzipSync(readFileSync(bundle)) });
    } finally {
      delete globalThis.document;
    }
    const solo = new Preview(JSON.stringify(starter));
    t.after(() => solo.free());
    assert.throws(() => solo.stepOnline(1 / 60, "[]", "[]"), /Multiplayer is off/);
    const vm = new Preview(JSON.stringify(projectWithControls()));
    t.after(() => vm.free());
    for (const bad of ['["KeyA"]', '["ArrowUp","ArrowUp"]', "{}", "bad", " ".repeat(129)]) {
      assert.throws(() => vm.stepOnline(1 / 60, "[]", bad), /Invalid guest controls/);
    }
    function check(frame, x, y, count) {
      const [actor] = JSON.parse(frame);
      const { position } = actor.components.find((c) => c.component === "Place").placement;
      assert.deepEqual(position, [x, y, 0]);
      assert.equal(actor.say, String(count));
    }
    const tick = (host, guest) => vm.stepOnline(1 / 60, JSON.stringify(host), JSON.stringify(guest));
    check(tick(["ArrowRight"], null), 1, 0, 1);
    check(tick([], []), 1, 10, 2);
    check(tick([], ["ArrowRight", "Space"]), 7, 10, 2);
    check(tick(["Space"], []), 7, 11, 2);
    check(tick([], null), 7, 1, 1);
    check(tick([], null), 7, 1, 1);
    check(tick([], ["ArrowRight"]), 9, 11, 2);
    check(vm.step(1 / 60, "[]"), 9, 1, 1);

    const group = projectWithControls();
    group.multiplayer.max_guests = 7;
    const body = group.actors[0].strands.at(-1).instructions[1].kind.body;
    body.push(when(key(8, "left arrow"), move("X", -8)));
    // The VM restarts a hat if it fires twice in a tick. Use distinct hats to count simultaneous departures.
    group.actors[0].strands[1].instructions[0].kind.player = "2";
    group.actors[0].strands.push(strand(block("WhenPlayerLeaves", { player: "5" }), move("Y", -10)));
    const room = new Preview(JSON.stringify(group));
    t.after(() => room.free());
    const step = (guests) => room.stepRoom(1 / 60, "[]", JSON.stringify(guests));
    assert.throws(() => step([[], []]), /Room size/);
    assert.throws(() => step([[], null, null, null, null, null, ["KeyA"]]), /Invalid guest/);
    assert.throws(() => vm.stepRoom(1 / 60, "[]", "[[],[]]"), /Room size/);
    check(step([["ArrowRight"], [], [], [], [], [], ["ArrowLeft"]]), -6, 110, 8);
    check(step([null, [], [], null, [], [], ["ArrowLeft"]]), -14, 90, 6);
    check(step([null, [], [], null, [], [], []]), -14, 90, 6);
    check(step([[], [], [], null, [], [], []]), -14, 100, 7);
  },
);
