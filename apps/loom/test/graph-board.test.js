import test from "node:test";
import assert from "node:assert/strict";
import { diagram } from "../public/graph-board.js";
import { graphFor, pruneGraphs, setGraph, validateGraphs } from "../public/shader-graph.js";

test("Graph board keeps node indices, forward references and repeated inputs at distinct ports", () => {
  const graph = {
    nodes: [{ node: "Mix", a: 1, b: 2, t: 2 }, { node: "Sin", x: 2 }, { node: "Time" }, { node: "Base" }],
    output: 0,
  };
  const { cards, wires } = diagram(graph);
  assert.equal(cards.length, graph.nodes.length);
  for (const [index, card] of cards.entries()) {
    for (const other of cards.slice(0, index))
      assert.ok(
        card.x + card.width <= other.x ||
          other.x + other.width <= card.x ||
          card.y + card.height <= other.y ||
          other.y + other.height <= card.y,
      );
  }
  assert.deepEqual(
    wires.map(({ source, target, key }) => [source, target, key]),
    [
      [1, 0, "a"],
      [2, 0, "b"],
      [2, 0, "t"],
      [2, 1, "x"],
    ],
  );
  for (const wire of wires) {
    const { x, width } = cards[wire.source];
    assert.ok(x + width < cards[wire.target].x);
  }
  graph.nodes[1].x = 0;
  assert.throws(() => diagram(graph), /own output/);
});

test("Copy-on-write preserves saved materials and prefab shader graphs after actor edits", () => {
  const material = {};
  const actors = [{ components: [{ component: "Material", material }] }];
  const world = { mode: "ThreeD" };
  const project = { actors, world, active_scene: "one", scenes: [{ world, actors, id: "one" }] };
  const graph = { nodes: [{ node: "Base" }], output: 0 };
  setGraph(project, material, graph);
  const id = material.shader.source;
  const surface = "surface-" + "a".repeat(32);
  const prefab = "prefab-" + "b".repeat(32);
  const payload = {
    [surface]: { material: structuredClone(actors[0].components[0]) },
    [prefab]: { mode: "ThreeD", prefab: structuredClone(actors[0]) },
  };
  project.plugin_resources.push({ type_id: "Library", payload });
  setGraph(project, material, { nodes: [{ node: "Secondary" }], output: 0 });
  assert.deepEqual(graphFor(project.plugin_resources, id), graph);
  payload[surface].material.material.shader.source = "graph-" + "c".repeat(32);
  assert.throws(() => validateGraphs(project));
  delete payload[surface];
  pruneGraphs(project);
  assert.deepEqual(graphFor(project.plugin_resources, id), graph);
  delete payload[prefab];
  pruneGraphs(project);
  assert.equal(graphFor(project.plugin_resources, id), undefined);
});
