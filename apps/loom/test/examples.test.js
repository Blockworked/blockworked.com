import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { buildExample, examples } from "../src/examples.js";
import starter from "../src/starter.json" with { type: "json" };
import { usesTracing } from "../public/requirements.js";
import { validateProject } from "../src/validate.js";

test("examples make independent, editable projects with complete public covers", () => {
  const before = structuredClone(starter);
  const ids = new Set();
  for (const { id, title, description, kind } of examples) {
    const project = buildExample(id, starter);
    assert.match(id, /^[a-z0-9-]+$/);
    assert.ok(["game", "app"].includes(kind) && description.length > 0);
    assert.equal(project.name, title);
    assert.ok(project.actors[0].strands.length > 0);
    assert.equal(usesTracing(project), ["air-hockey", "cradle"].includes(id));
    assert.ok(project.actors.length <= 128);
    assert.ok(
      project.actors.every((actor) => {
        const camera = actor.components.some((c) => c.component === "Camera");
        return actor.components.some((c) => c.component === "Render" && c.visible === !camera);
      }),
    );
    validateProject(JSON.parse(JSON.stringify(project)), { publish: true });
    assert.ok(!ids.has(id));
    ids.add(id);
  }
  assert.equal(ids.size, 10);
  assert.equal(buildExample("missing", starter), null);
  assert.deepEqual(starter, before);
});

test("Crossing, Henhouse and Doorways share imported models and keep detailed covers on save", async () => {
  const { cover3D } = await import("../src/cover3d.js");
  for (const id of ["crossing", "henhouse", "doorways"]) {
    const project = buildExample(id, starter);
    const models = project.plugin_resources[0].payload;
    const visible = project.actors.filter((a) => a.components.some((c) => c.component === "Render" && c.visible));
    assert.ok(Object.keys(models).length < visible.length);
    for (const actor of visible) {
      const visual = actor.components.find((c) => c.component === "Look").visual;
      assert.equal(visual.shape, "Model", actor.name);
      assert.ok(models[visual.path]?.normals);
      assert.equal(models[visual.path].voxel, undefined);
    }
    const cover = cover3D(project);
    assert.equal(cover3D(JSON.parse(JSON.stringify(project))), cover);
    assert.ok(new Set(JSON.parse(cover).polygons.map(([, fill]) => fill)).size > 30);
  }
});

// The generated Wasm bundle is local to a built checkout. Exercise the actual
// block interpreter there rather than maintaining a second interpreter in JS.
const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
test(
  "play the examples with browser keyboard codes",
  {
    skip: !existsSync(bundle) && "Build the browser editor to run the Wasm controls test",
  },
  async (t) => {
    const { default: init, Preview } = await import("../public/blockloom_web.js");
    // The editor bootstrap checks for a status element to distinguish preview mode.
    globalThis.document = { getElementById: () => null };
    try {
      await init({ module_or_path: gunzipSync(readFileSync(bundle)) });
    } finally {
      delete globalThis.document;
    }
    function play(id) {
      const vm = new Preview(JSON.stringify(buildExample(id, starter)));
      t.after(() => vm.free());
      return (ticks, ...codes) => {
        let frame;
        for (let i = 0; i < ticks; i++) frame = vm.step(1 / 60, JSON.stringify(codes));
        return JSON.parse(frame);
      };
    }
    const place = (actor) => actor.components.find((c) => c.component === "Place").placement;
    const cross = play("crossing");
    const startTile = place(cross(1)[0]).position;
    for (let tile = 3; tile >= -4; tile--) {
      cross(1, "ArrowUp");
      const player = cross(1)[0];
      assert.equal(place(player).position[2], tile);
      if (tile === -4) assert.equal(player.say, "Made it!");
    }
    assert.deepEqual(place(cross(75)[0]).position, startTile);
    const crash = play("crossing");
    crash(22);
    crash(1, "ArrowUp");
    assert.equal(place(crash(1)[0]).position[2], 3);
    crash(1, "ArrowUp");
    assert.deepEqual(place(crash(1)[0]).position, startTile);
    crash(1, "ArrowLeft");
    assert.deepEqual(place(crash(1, "KeyR")[0]).position, startTile);
    const lights = (frame) =>
      frame.flatMap((a) => a.components.filter((c) => c.component === "Light").map((c) => c.light.intensity));
    crash(1, "KeyL");
    assert.deepEqual(lights(crash(3)), Array(8).fill(190));
    crash(1, "KeyL");
    assert.deepEqual(lights(crash(3)), Array(8).fill(0));
    const rally = play("air-hockey");
    const intensity = (actors, name) =>
      actors.find((a) => a.name === name).components.find((c) => c.component === "Material").material
        .emissive_energy;
    rally(1);
    for (let i = 1; i <= 3; i++) {
      rally(1, "Space");
      const end = rally(65);
      assert.equal(end[0].say, i === 3 ? "Orange wins" : "Orange scores");
      assert.equal(intensity(end, "Orange paddle score " + i), 3);
    }
    rally(1, "Space");
    rally(12, "ArrowDown");
    const goal = rally(143);
    assert.equal(goal[0].say, "You score!");
    assert.equal(intensity(goal, "Blue paddle score 1"), 3);
    assert.equal(intensity(goal, "Orange paddle score 1"), 0);

    const ballX = (actors, n) => place(actors.find((a) => a.name === "Ball " + n)).position[0];
    for (const key of ["ArrowLeft", "ArrowRight"]) {
      const [first, opposite] = key === "ArrowLeft" ? [1, 5] : [5, 1];
      const swing = play("cradle");
      const hanging = swing(2);
      swing(1, key);
      function checkPeak(peak, active) {
        for (let n = 1; n <= 5; n++) {
          const dx = ballX(peak, n) - ballX(hanging, n);
          if (n === active) assert.ok((n === 1 ? -dx : dx) > 1.4, `${key}: ball ${n} should swing out`);
          else assert.ok(Math.abs(dx) < 0.05, `${key}: ball ${n} moved ${dx} m during ball ${active}'s swing`);
        }
      }
      // Sample the first three peaks at 60 frames per second, including the return.
      checkPeak(swing(44), first);
      checkPeak(swing(93), opposite);
      checkPeak(swing(93), first);
    }

    const farm = play("henhouse");
    const eggs = (actors) =>
      actors.filter(
        (a) => a.name.startsWith("Egg ") && a.components.find((c) => c.component === "Render").visible,
      ).length;
    assert.equal(eggs(farm(5)), 3);
    farm(72, "KeyW");
    farm(18);
    farm(51, "KeyA", "Space");
    const first = farm(12);
    assert.equal(eggs(first), 2);
    assert.ok(place(first[0]).position[1] > 1.5, "The motor landed on the raised nest");
    farm(52, "KeyW", "KeyD", "Space");
    farm(24);
    farm(29, "KeyD");
    assert.equal(eggs(farm(8)), 1);
    farm(72, "KeyS");
    farm(15);
    const last = farm(68, "KeyD", "Space");
    assert.equal(eggs(last), 0);
    assert.equal(last[0].say, "Got all three!");
    assert.equal(eggs(farm(135)), 3);

    // The solver can leave a small separation or penetration at rest.
    const atSpawn = (actor, spawn) =>
      assert.ok(place(actor).position.every((v, i) => Math.abs(v - spawn[i]) < 0.01));
    const run = play("platformer");
    const roof = place(run(2)[0]).position;
    run(30, "ArrowRight");
    atSpawn(run(2, "KeyR")[0], roof);
    run(2);
    for (let i = 0; i < 4; i++) {
      run(1, "Space", "ArrowRight");
      run(49, "ArrowRight");
      const frame = run(19);
      if (i < 3) {
        const coin = frame.find((a) => a.name === "Coin " + (i + 1));
        assert.equal(coin.components.find((c) => c.component === "Render").visible, false);
      } else assert.equal(frame[0].say, "3 of 3 coins");
    }
    const reset = run(120);
    atSpawn(reset[0], roof);
    assert.ok(
      reset
        .filter((a) => a.name.startsWith("Coin "))
        .every((a) => a.components.find((c) => c.component === "Render").visible),
    );

    const color = (actor) => actor.components.find((c) => c.component === "Look").visual.color;
    const shoot = play("penalty-kicks");
    shoot(2);
    let frame;
    for (let kick = 0; kick < 5; kick++) {
      shoot(1, "Space");
      frame = shoot(81);
    }
    const score = (actors) => actors.filter((a) => a.name.startsWith("Shot ")).map(color);
    assert.deepEqual(score(frame), ["#73F8A0", "#FF6659", "#73F8A0", "#FF6659", "#73F8A0"]);
    assert.equal(frame[0].say, "3 out of 5");
    const aim = (actors) => place(actors.find((a) => a.name === "Aim")).position[0];
    assert.ok(aim(shoot(12, "ArrowRight")) > aim(frame));
    assert.deepEqual(score(shoot(3, "Space")), Array(5).fill("#52657A"));

    // Two players share the same blocks. The keeper steers, then they swap.
    const vm = new Preview(JSON.stringify(buildExample("penalty-kicks", starter)));
    t.after(() => vm.free());
    const both = (ticks, host, guest) => {
      let frame;
      for (let i = 0; i < ticks; i++)
        frame = vm.stepOnline(1 / 60, JSON.stringify(host), JSON.stringify(guest));
      return JSON.parse(frame);
    };
    const x = (actors, name) => place(actors.find((a) => a.name === name)).position[0];
    const shown = (actors, name) =>
      actors.find((a) => a.name === name).components.find((c) => c.component === "Render").visible;
    assert.ok(shown(both(2, [], null), "Aim"));
    let match = both(3, [], []);
    assert.equal(match[0].say, "Player 1 shoots");
    assert.ok(!shown(match, "Aim") && !shown(match, "Aim center"), "The marker would show the shot");
    const still = x(match, "Keeper");
    assert.equal(x(both(20, ["ArrowRight"], []), "Keeper"), still, "Only the keeper moves the keeper");
    assert.equal(x(both(90, [], ["ArrowRight"]), "Keeper"), 146);
    const kick = (shooter, keeper, side) => {
      both(1, [], []);
      const keys = [side, "Space"].filter(Boolean);
      both(4, ...(shooter === 1 ? [keys, keeper] : [keeper, keys]));
      return both(95, ...(shooter === 1 ? [[], keeper] : [keeper, []]));
    };
    kick(1, [], "ArrowLeft");
    kick(1, [], "ArrowRight");
    kick(1, [], "ArrowLeft");
    kick(1, [], "ArrowLeft");
    match = kick(1, [], "ArrowRight");
    assert.deepEqual(score(match), ["#73F8A0", "#FF6659", "#73F8A0", "#73F8A0", "#FF6659"]);
    assert.equal(match[0].say, "3 out of 5. Player 2 shoots next");
    assert.equal(x(both(90, ["ArrowLeft"], []), "Keeper"), -146);
    match = kick(1, [], "ArrowRight");
    assert.equal(score(match)[0], "#73F8A0", "Player 1 is in goal and cannot kick");
    match = kick(2, [], "ArrowRight");
    assert.deepEqual(score(match), ["#73F8A0", ...Array(4).fill("#52657A")]);
    match = both(3, [], null);
    assert.ok(shown(match, "Aim"), "Solo play resumes when the guest leaves");
    assert.notEqual(x(both(5, [], null), "Keeper"), x(match, "Keeper"));

    const paint = play("pixel-art");
    const pixels = (actors) => actors.filter((a) => a.name.startsWith("Pixel ")).map(color);
    const startPixels = pixels(paint(1));
    assert.equal(startPixels.length, 64);
    paint(1, "Digit5");
    paint(2, "Space");
    const edited = pixels(paint(2, "ArrowRight", "Space"));
    assert.deepEqual(edited.slice(0, 2), ["#6476E8", "#6476E8"]);
    assert.deepEqual(edited.slice(2), startPixels.slice(2));
    assert.deepEqual(pixels(paint(2, "KeyC")), Array(64).fill("#222323"));

    // Old share links still run their original games.
    const hop = play("sunset-hop");
    const start = place(hop(2)[0]).position;
    hop(30, "ArrowRight");
    atSpawn(hop(1, "KeyR")[0], start);
    hop(2);
    let ball;
    for (let i = 0; i < 3; i++) {
      hop(1, "ArrowRight", "Space");
      hop(51, "ArrowRight");
      ball = hop(4)[0];
      assert.ok(place(ball).position[1] > start[1] + i * 63);
    }
    assert.equal(ball.say, "You made it!");

    const dial = play("orbit-dial");
    dial(27);
    assert.equal(dial(1, "Space")[0].say, "Locked!");
    dial(40);
    assert.equal(dial(1, "Space")[0].say, "Try again!");

    const bloom = play("bloom-keys");
    const flowers = (actors) => actors.filter((a) => a.name.endsWith("petal 0")).map(place);
    const before = flowers(bloom(1));
    const chord = flowers(bloom(1, "KeyA", "KeyS", "KeyD", "KeyF"));
    assert.equal(chord.length, 4);
    assert.ok(chord.every((p) => p.scale > 1));
    assert.ok(flowers(bloom(15)).every((p, i) => p.scale === 1 && p.rotation[2] !== before[i].rotation[2]));
  },
);

test("the table does not cover any of the three gates in a shared Marble run preview", async () => {
  const { decode } = await import("fast-png");
  const { cover3D } = await import("../src/cover3d.js");
  const { coverPng } = await import("../src/preview.js");
  const png = decode(coverPng(cover3D(buildExample("marble-run", starter))));
  let gates = 0,
    lastRedRow = -10;
  for (let y = 0; y < png.height; y++) {
    let red = 0;
    for (let x = 0; x < png.width; x++) {
      const offset = (y * png.width + x) * png.channels;
      const [r, g, b] = png.palette ? png.palette[png.data[offset]] : png.data.subarray(offset, offset + 3);
      if (r > 160 && g < 130 && b < 100) red++;
    }
    // A gate can include alternating red and white sections.
    if (red > 80) {
      if (y - lastRedRow > 6) gates++;
      lastRedRow = y;
    }
  }
  assert.equal(gates, 3);
});

test("Doorways links the hall to this project's shaft and rejects invalid openings", () => {
  const project = buildExample("doorways", starter);
  const room = (name) =>
    project.actors.find((a) => a.name === name).components.find((c) => c.component === "Room").room;
  const hall = room("Hall");
  const shaft = project.actors.find((a) => a.name === "Shaft");
  const original = hall.doorway_3d;
  assert.equal(original.to, shaft.id);
  for (const invalid of [
    { to: project.actors.find((a) => a.name === "Hall").id },
    { to: project.actors.find((a) => a.name === "Crate").id },
    { to: "missing" },
    { face: "Diagonal" },
    { offset: [0] },
    { size: [-1, 2] },
    { extra: true },
  ]) {
    hall.doorway_3d = { ...original, ...invalid };
    assert.throws(() => validateProject(project, { publish: true }));
  }
  hall.doorway_3d = original;
  validateProject(project, { publish: true });
});
