import assert from "node:assert/strict";

import test from "node:test";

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
