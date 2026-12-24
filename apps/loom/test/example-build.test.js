import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { exampleBuild } from "../public/example-build.js";
import { buildExample, examples } from "../src/examples.js";
import { validateBuild } from "../src/hosted-build.js";
import starter from "../src/starter.json" with { type: "json" };

test("starter packs keep source projects editable and contain only game data", async () => {
  const player = { file: "player-" + "a".repeat(64) + ".pack", bytes: 100 };
  for (const { id, player_world } of examples) {
    const source = buildExample(id, starter);
    const before = structuredClone(source);
    const { data, build } = await exampleBuild(source, player, player_world);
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
      const value = bytes.toString("utf8", at, at + size);
      at += size;
      return value;
    }
    const files = new Map();
    while (at < bytes.length) files.set(field(), JSON.parse(field()));
    assert.equal(at, bytes.length);
    const { project } = files.get("game/game.pack");
    assert.equal(project.multiplayer, undefined, "Sandboxed players never open a LAN server");
    if (id !== "cradle") assert.deepEqual(project.world.lighting, source.world.lighting);
    else {
      assert.equal(project.world.post.tonemapping, "None");
      assert.equal(project.world.post.exposure_ev, 11);
      assert.equal(project.world.lighting.ambient_brightness, 720);
    }
    assert.equal(project.default_scene, build.boot);
    assert.deepEqual(project.scenes[0].actors, project.actors);
    assert.deepEqual(project.scenes[0].world, project.world);
    files.delete("game/game.pack");
    for (const actor of project.actors) {
      const visual = actor.components.find((c) => c.component === "Look")?.visual;
      if (visual?.shape === "Model") {
        const path = "game/" + visual.path;
        assert.match(path, /^game\/assets\/mesh-[a-f0-9]+\.gltf$/);
        assert.equal(files.get(path).asset.version, "2.0");
        files.delete(path);
      }
    }
    assert.equal(files.size, 0);
  }
});
