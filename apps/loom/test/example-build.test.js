import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { decode } from "fast-png";
import { library, unpack } from "../public/model-data.js";
import { projectBuild } from "../public/project-build.js";
import { buildExample, examples } from "../src/examples.js";
import { validateBuild } from "../src/hosted-build.js";
import starter from "../src/starter.json" with { type: "json" };

test("starter packs keep source projects editable and contain only game data", async () => {
  const player = { file: "player-" + "a".repeat(64) + ".pack", bytes: 100 };
  const previous = ["sunset-hop", "orbit-dial", "bloom-keys"].map((id) => ({ id }));
  for (const { id, player_world } of [...examples, ...previous]) {
    const source = buildExample(id, starter);
    const before = structuredClone(source);
    const { data, build } = await projectBuild(source, player, player_world ?? {});
    assert.deepEqual(source, before);
    validateBuild(build, (_, error) => assert.fail(error));
    assert.equal(build.player, player);
    const compressed = Buffer.from(await data.arrayBuffer());
    assert.equal(build.opening.bytes, compressed.length);
    assert.equal(
      build.opening.file,
      "opening-" + createHash("sha256").update(compressed).digest("hex") + ".pack",
    );
    const bytes = gunzipSync(compressed);
    let at = 0;
    function field() {
      const size = bytes.readUInt32LE(at);
      at += 4;
      const value = bytes.subarray(at, at + size);
      at += size;
      return value;
    }
    const files = new Map();
    while (at < bytes.length) {
      const path = field().toString();
      const value = field();
      assert.ok(!files.has(path), "Repeated pack entry " + path);
      files.set(path, path.endsWith(".png") ? decode(value) : JSON.parse(value));
    }
    assert.equal(at, bytes.length);
    const { project } = files.get("game/game.pack");
    assert.equal(project.multiplayer, undefined, "Sandboxed players never open a LAN server");
    if (id !== "cradle") assert.deepEqual(project.world.lighting, source.world.lighting);
    else {
      assert.equal(project.world.post.tonemapping, "None");
      assert.equal(project.world.post.exposure_ev, 11);
      assert.equal(project.world.lighting.ambient_brightness, 720);
    }
    if (id === "air-hockey") {
      const paddles = (p) =>
        p.actors
          .filter((a) => a.name.endsWith(" paddle"))
          .map((a) => a.components.find((c) => c.component === "Look").visual.path);
      assert.equal(new Set(paddles(source)).size, 1);
      assert.equal(new Set(paddles(project)).size, 2, "Each player keeps their team color");
    }
    if (id === "marble-run") {
      const ball = project.actors[0].components.find((c) => c.component === "Look");
      assert.equal(ball.visual.shape, "Sphere", "The Web player can tint the rolling ball");
      assert.equal(ball.visual.radius, 0.41);
    }
    assert.equal(project.default_scene, build.boot);
    assert.deepEqual(project.scenes[0].actors, project.actors);
    assert.deepEqual(project.scenes[0].world, project.world);
    files.delete("game/game.pack");
    const referenced = new Set();
    for (const actor of project.actors) {
      const visual = actor.components.find((c) => c.component === "Look")?.visual;
      if (visual?.shape === "Image") {
        const path = "game/" + visual.path;
        const key = path.match(/^game\/assets\/(image-[a-f0-9]{32})\.png$/)[1];
        const { width, height, pixels } = library(source)[key];
        const file = files.get(path);
        assert.deepEqual([file.width, file.height], [width, height]);
        assert.deepEqual(file.data, unpack(pixels, Uint8Array));
        referenced.add(path);
      }
      if (visual?.shape === "Model") {
        const path = "game/" + visual.path;
        assert.match(path, /^game\/assets\/mesh-[a-f0-9]{32}(?:-[a-fA-F0-9]{6})?\.gltf$/);
        assert.equal(files.get(path).asset.version, "2.0");
        referenced.add(path);
      }
    }
    assert.deepEqual(new Set(files.keys()), referenced);
    if (project.world.mode === "TwoD") assert.ok(referenced.size > 0, id);
  }
});

test("tabletop models retain round collision and shared mesh references", () => {
  for (const id of ["marble-run", "workshop", "air-hockey", "cradle"]) {
    const project = buildExample(id, starter);
    const look = (actor) => actor.components.find((c) => c.component === "Look").visual;
    const models = project.actors.filter((actor) => look(actor).shape === "Model");
    assert.equal(look(project.actors[0]).shape, "Model");
    assert.ok(models.length > new Set(models.map((actor) => look(actor).path)).size);
    assert.ok(JSON.stringify(project).length < 1000000);
    for (const actor of models.filter((actor) => /^(Marble|Ball [1-5])$/.test(actor.name))) {
      const { shape } = actor.components.find((c) => c.collider).collider.geometry;
      assert.equal(shape.kind, "Sphere");
      assert.deepEqual(look(actor).scale, Array(3).fill(shape.radius * 2));
    }
  }
});
