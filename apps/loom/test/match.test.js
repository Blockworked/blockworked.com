import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { buildExample } from "../src/examples.js";
import { createMatch, matchView, stepMatch, TICK_MS } from "../src/match.js";
import starter from "../src/starter.json" with { type: "json" };

function advance(match, ticks, shooter, keeper) {
  for (let i = 0; i < ticks; i++) stepMatch(match, shooter, keeper);
}

test("online play starts on the same pitch as the editable starter", () => {
  const project = buildExample("penalty-kicks", starter);
  const position = (name) =>
    project.actors.find((actor) => actor.name === name).components.find((c) => c.component === "Place")
      .placement.position;
  const match = createMatch();
  assert.deepEqual(position("Ball"), [match.ballX, match.ballY, 0]);
  assert.deepEqual(position("Aim"), [match.aimX, 155, 0]);
  assert.deepEqual(position("Keeper"), [match.keeperX, 119, 0]);
  assert.equal(matchView(match, "shooter").aimX, -125);
  assert.equal(matchView(match, "keeper").aimX, null);
  assert.deepEqual(Object.keys(matchView(match, "keeper")), [
    "tick",
    "phase",
    "aimX",
    "keeperX",
    "ballX",
    "ballY",
    "shots",
    "goals",
  ]);
});

test("controls are bounded and only the shooter can kick", () => {
  const match = createMatch();
  advance(match, 30, { move: 1 }, { move: -1, kick: true });
  assert.equal(match.phase, "ready");
  assert.equal(match.aimX, 160);
  assert.equal(match.keeperX, -148);
  advance(match, 50, { move: -1 }, { move: 1 });
  assert.equal(match.aimX, -160);
  assert.equal(match.keeperX, 148);
  stepMatch(match, { move: 50, kick: 1, goals: 50, ballX: 200 }, { move: "-1", keeperX: 0 });
  assert.deepEqual(match, { ...createMatch(), tick: 81, aimX: -160, keeperX: 148 });
});

test("the kick locks the aim and the keeper can still reach the ball in flight", () => {
  const miss = createMatch();
  stepMatch(miss, { kick: true });
  const save = structuredClone(miss);
  assert.equal(miss.phase, "flight");
  const ticks = Math.round(420 / TICK_MS);
  advance(miss, ticks - 1, { move: 1 });
  advance(save, ticks - 1, { move: -1 }, { move: -1 });
  assert.deepEqual(miss.shots, []);
  assert.ok(miss.ballY < 121);
  assert.equal(miss.ballX, save.ballX);
  assert.equal(miss.ballY, save.ballY);
  stepMatch(miss);
  stepMatch(save, {}, { move: -1 });
  assert.deepEqual([miss.aimX, miss.ballX, miss.ballY], [-125, -125, 121]);
  assert.deepEqual([miss.phase, miss.goals, miss.shots], ["goal", 1, ["goal"]]);
  assert.deepEqual([save.phase, save.goals, save.shots], ["save", 0, ["save"]]);
  advance(miss, 6);
  advance(save, 6);
  assert.equal(miss.ballY, 193);
  assert.equal(save.ballY, 22);
});

test("a held kick plays one shot, a fifth result ends the round, and replay is independent", () => {
  const match = createMatch();
  advance(match, 110, { kick: true });
  assert.equal(match.phase, "ready");
  assert.deepEqual(match.shots, ["goal"]);
  assert.deepEqual([match.ballX, match.ballY], [0, -130]);
  const first = matchView(match, "shooter");
  for (let i = 0; i < 4; i++) {
    stepMatch(match);
    stepMatch(match, { kick: true });
    advance(match, 40);
  }
  assert.equal(match.phase, "finished");
  assert.equal(match.goals, 5);
  assert.equal(match.shots.length, 5);
  assert.equal(first.shots.length, 1);
  const final = structuredClone(match);
  advance(match, 10, { move: 1, kick: true }, { move: -1 });
  assert.deepEqual(match, final);
  const replay = createMatch();
  assert.equal(replay.phase, "ready");
  assert.deepEqual(replay.shots, []);
  assert.equal(replay.goals, 0);
});

// The online host runs no uploaded code. Compare the trusted starter's
// actual block logic with the server on each side of the catch boundary.
const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
test(
  "online catches agree with the solo Wasm VM at the edge of the glove",
  { skip: !existsSync(bundle) && "Build the browser editor to compare the solo game" },
  async (t) => {
    const { default: init, Preview } = await import("../public/blockloom_web.js");
    globalThis.document = { getElementById: () => null };
    try {
      await init({ module_or_path: gunzipSync(readFileSync(bundle)) });
    } finally {
      delete globalThis.document;
    }
    for (const offset of [73, 74]) {
      const match = createMatch();
      match.keeperX = match.aimX + offset;
      stepMatch(match, { kick: true });
      advance(match, 24);

      const project = buildExample("penalty-kicks", starter);
      const keeper = project.actors.find((actor) => actor.name === "Keeper");
      keeper.strands = []; // Hold the keeper in the same spot for both shots.
      keeper.components.find((c) => c.component === "Place").placement.position[0] = match.keeperX;
      const vm = new Preview(JSON.stringify(project));
      t.after(() => vm.free());
      vm.step(1 / 60, '["Space"]');
      let frame;
      for (let i = 0; i < 48; i++) frame = vm.step(1 / 60, "[]");
      const actors = JSON.parse(frame);
      const ball = actors.find((actor) => actor.name === "Ball");
      const lamp = actors.find((actor) => actor.name === "Shot 1");
      const position = ball.components.find((c) => c.component === "Place").placement.position;
      assert.deepEqual(position, [match.ballX, match.ballY, 0]);
      const color = lamp.components.find((c) => c.component === "Look").visual.color;
      assert.equal(color, match.phase === "save" ? "#FF6659" : "#73F8A0");
    }
  },
);
