import assert from "node:assert/strict";
import test from "node:test";
import { Color, Vector3 } from "three/webgpu";
import { bakeModel } from "../src/model-builder-scene.js";
import { modelGeometry } from "../src/model-geometry.js";
import { validateProject } from "../src/validate.js";
import { applyModel } from "../public/models.js";
import { start3D } from "../public/scene.js";
import starter from "../src/starter.json" with { type: "json" };

function part(kind = "box", props) {
  return { kind, color: "#4c97ff", position: [0, 0, 0], rotation: [0, 0, 0], size: [1, 1, 1], ...props };
}
function build(parts) {
  const source = { version: 1, parts };
  const original = structuredClone(source);
  const { model, scale } = bakeModel(source);
  assert.deepEqual(source, original);
  const project = start3D(structuredClone(starter));
  applyModel({ project, selected_actor: project.actors[0].id }, { model, scale });
  validateProject(project, { publish: true });
  const visual = project.actors[0].components.find((c) => c.component === "Look").visual;
  return { scale, geometry: modelGeometry(visual, project.plugin_resources).scale(...scale) };
}

test("All model builder primitives bake centered, outward-facing geometry", () => {
  for (const kind of ["box", "cylinder", "cone", "sphere"]) {
    const size = [2, 3, 1];
    const { geometry, scale } = build([part(kind, { position: [3, 4, 5], size })]);
    assert.deepEqual(scale, size);
    geometry.computeBoundingBox();
    assert.deepEqual(geometry.boundingBox.getCenter(new Vector3()).toArray(), [0, 0, 0]);
    const { position, normal } = geometry.attributes;
    const indices = geometry.index.array;
    const point = (i) => new Vector3().fromBufferAttribute(position, indices[i]);
    for (let i = 0; i < indices.length; i += 3) {
      const a = point(i);
      const face = point(i + 1)
        .sub(a)
        .cross(point(i + 2).sub(a));
      assert.ok(face.dot(a) > 0, kind + " triangle " + i / 3 + " faces outward");
      const n = new Vector3().fromBufferAttribute(normal, indices[i]);
      assert.ok(face.dot(n) > 0);
    }
    geometry.dispose();
  }
});

test("The builder applies XYZ rotations in order and keeps linear vertex colors per part", () => {
  const { geometry, scale } = build([
    part("box", { position: [2, 0, -1], size: [2, 4, 6], rotation: [90, 90, 0] }),
    part("box", { position: [-1, 0, -1], color: "#ff0000" }),
  ]);
  assert.ok(new Vector3(...scale).distanceTo(new Vector3(5.5, 6, 2)) < 1e-5);
  const { position, color } = geometry.attributes;
  const rgb = (i) => new Vector3().fromBufferAttribute(color, i);
  assert.ok(rgb(0).distanceTo(new Vector3(...new Color("#4c97ff").toArray())) < 0.005);
  assert.deepEqual(rgb(color.count - 1).toArray(), [1, 0, 0]);
  assert.equal(geometry.index.count, 72);
  assert.ok(Math.abs(position.getX(0) - 2.75) < 0.005);
  assert.ok(Math.abs(position.getX(position.count - 1) + 2.75) < 0.005);
  geometry.dispose();
});

test("Maximum detail fits the project mesh limits and malformed parts cannot be baked", () => {
  const parts = Array.from({ length: 32 }, (_, i) => part("sphere", { position: [i, 0, 0] }));
  const { geometry } = build(parts);
  assert.equal(geometry.index.count / 3, 32 * 168);
  geometry.dispose();
  for (const invalid of [
    [],
    [...parts, part()],
    [part("invalid")],
    [part("box", { color: "red" })],
    [part("box", { rotation: [0, Infinity, 0] })],
    [part("box", { size: [0, 1, 2] })],
  ])
    assert.throws(() => bakeModel({ version: 1, parts: invalid }), /Invalid editable artwork/);
});
