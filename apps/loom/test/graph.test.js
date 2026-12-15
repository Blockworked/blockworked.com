import { applyModel } from "../public/models.js";
import { importGeometry } from "../src/model-import.js";
import assert from "node:assert/strict";
import test from "node:test";
import { start3D } from "../public/scene.js";
import { defaults } from "../public/surface-defaults.js";
import {
  graphFor,
  graphOrder,
  inputs,
  parseGraph,
  setGraph,
  validateGraphs,
} from "../public/shader-graph.js";
import { pruneModels } from "../public/model-data.js";
import { materialFor } from "../src/surface3d.js";
import { buildExample } from "../src/examples.js";
import { validateProject } from "../src/validate.js";
import starter from "../src/starter.json" with { type: "json" };

const simple = {
  nodes: [{ node: "Add", a: 1, b: 2 }, { node: "Const", color: [1, 0, 0, 1] }, { node: "Base" }],
  output: 0,
};
function create() {
  const project = start3D(structuredClone(starter));
  const part = structuredClone(defaults.Material);
  project.actors[0].components.push(part);
  setGraph(project, part.material, simple);
  return { project, material: part.material };
}

test("desktop metadata imports only the graph and validates every node, including unused branches", () => {
  assert.deepEqual(
    parseGraph("// Blockloom ShaderGraph v1: " + JSON.stringify(simple) + "\nignored"),
    simple,
  );
  assert.deepEqual(graphOrder(simple), [1, 2, 0]);
  assert.throws(() => parseGraph("fn graph_main() {}"));
  for (const node of [
    { node: "__proto__" },
    { node: "constructor" },
    { node: "Uv", code: "unused" },
    { node: "X", x: 3 },
    { node: "Step", edge: 42, x: 0 },
    { node: "Const", color: [1, 0, 0, Infinity] },
    { node: "Const", color: [1, 0, 0, 1e20] },
    { node: "Const", color: [1, 0, 0] },
    null,
  ])
    assert.throws(() => graphOrder({ ...simple, nodes: [...simple.nodes, node] }));
  assert.throws(() => graphOrder({ ...simple, output: -1 }));
  const nodes = [{ node: "Uv" }];
  for (let i = 0; i < 10; i++) nodes.push({ node: "Mul", a: i, b: i });
  assert.throws(() => graphOrder({ nodes, output: 10 }), /repeats/);
  assert.throws(() => graphOrder({ nodes: Array(49).fill({ node: "Time" }), output: 0 }), /48/);
});

test("all 17 native graph operations construct Three node materials", () => {
  const { project, material } = create();
  assert.equal(Object.keys(inputs).length, 17);
  for (const [node, keys] of Object.entries(inputs)) {
    const n = node === "Const" ? simple.nodes[1] : { node, ...Object.fromEntries(keys.map((k) => [k, 0])) };
    setGraph(project, material, { nodes: [{ node: "Base" }, n], output: 1 });
    validateProject(project, { publish: true });
    assert.ok(materialFor(project.actors[0], null, null, project.plugin_resources).colorNode.isNode);
  }
});

test("project validation rejects shader paths, excess work, unknown records and missing graphs", () => {
  for (const edit of [
    (p, m) => (m.shader.source = "https://example.com/graph"),
    (p, m) => (m.shader.source = "graph-" + "a".repeat(32)),
    (p) => (p.plugin_resources[0].type_id = "Arbitrary"),
    (p) => (p.plugin_resources[0].plugin = "other"),
    (p) => p.plugin_resources.push(p.plugin_resources[0]),
    (p) => delete p.plugin_resources,
    (p) => (p.plugin_resources[0].payload.freeform = {}),
    (p) => (p.plugin_resources[0].extra = "bad"),
  ]) {
    const { project, material } = create();
    edit(project, material);
    assert.throws(() => validateProject(project));
  }
});

test("graph copy-on-write and pruning preserve meshes and shared actors", () => {
  const p = buildExample("workshop", starter);
  const get = (a) => {
    let spec = a.components.find((c) => c.component === "Material");
    if (!spec) {
      spec = structuredClone(defaults.Material);
      a.components.push(spec);
    }
    return spec.material;
  };
  const first = get(p.actors[0]),
    other = get(p.actors[1]);
  setGraph(p, first, simple);
  other.shader = structuredClone(first.shader);
  setGraph(p, first, { nodes: [{ node: "Base" }], output: 0 });
  validateProject(p, { publish: true });
  assert.deepEqual(graphFor(p.plugin_resources, other.shader.source), simple);
  assert.notEqual(first.shader.source, other.shader.source);
  first.shader = other.shader = null;
  pruneModels(p);
  assert.deepEqual(
    p.plugin_resources.map((r) => r.type_id),
    ["Meshes"],
  );
  validateProject(p, { publish: true });
});

test("scene budget counts each actor drawing the same graph", () => {
  const { project, material } = create();
  const nodes = [{ node: "Base" }];
  while (nodes.length < 48) nodes.push({ node: "Sin", x: nodes.length - 1 });
  setGraph(project, material, { nodes, output: 47 });
  const scene = project.scenes[0];
  scene.actors = Array(10).fill(project.actors[0]);
  validateGraphs(project);
  scene.actors.push(project.actors[0]);
  assert.throws(() => validateGraphs(project), /fewer shader nodes/);
});

test("importing a model when a graph already exists keeps both resource records", async () => {
  const { project, material } = create();
  const data = await importGeometry(
    "face.obj",
    new TextEncoder().encode("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3").buffer,
  );
  applyModel({ project, selected_actor: project.actors[0].id }, data);
  validateProject(project, { publish: true });
  assert.deepEqual(
    project.plugin_resources.map((r) => r.type_id),
    ["Meshes", "Graphs"],
  );
  assert.deepEqual(graphFor(project.plugin_resources, material.shader.source), simple);
  project.actors[0].components[1].visual = structuredClone(project.actors[1].components[1].visual);
  pruneModels(project);
  validateProject(project, { publish: true });
  assert.deepEqual(
    project.plugin_resources.map((r) => r.type_id),
    ["Graphs"],
  );
});
