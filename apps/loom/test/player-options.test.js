import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const script = readFileSync(new URL("../scripts/player-options.js", import.meta.url), "utf8");
const graphicsPack = runInNewContext(script + "\ngraphicsPack");

test("launch options preserve packed IDs, 2D worlds and other render settings", () => {
  const world = { mode: "ThreeD", post: { ssr: { enabled: false, thickness: 0.18 } } };
  const text = JSON.stringify({
    project: {
      seed: "seedValue",
      world,
      settings: { quality: { preset: "High", resolution_scale: 0.9 } },
      scenes: [{ world }, { world: { mode: "TwoD" } }],
    },
  }).replace('"seedValue"', "18446744073709551615");
  assert.equal(graphicsPack(text, {}), text);
  const result = graphicsPack(text, { preset: "Medium", rayTracing: "on" });
  assert.ok(result.includes("18446744073709551615"));
  const { project } = JSON.parse(result);
  assert.deepEqual(project.settings.quality, { preset: "Medium", resolution_scale: 0.9 });
  assert.deepEqual(project.world.post.ssr, world.post.ssr);
  assert.equal(project.world.lighting.ray_tracing.enabled, true);
  const off = JSON.parse(graphicsPack(result, { rayTracing: "off" }));
  assert.equal(off.project.world.lighting.ray_tracing.enabled, false);
  assert.deepEqual(project.scenes[0].world, project.world);
  assert.deepEqual(project.scenes[1].world, { mode: "TwoD" });
});
