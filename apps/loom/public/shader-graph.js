// Mirror blockloom-core/src/material.rs GraphNode. Only the numeric wiring and
// values survive import. Paths, custom expressions and shader code never do.
import { prefabScenes } from "./prefab.js";

export const graphRecord = { plugin: "com.blockworked.loom", type_id: "Graphs", schema_version: 1 };
export const isGraphId = (v) => typeof v === "string" && /^graph-[a-f0-9]{32}$/.test(v);
export const graphLimit = 48;
export const inputs = {
  Const: [],
  Base: [],
  Secondary: [],
  Time: [],
  Speed: [],
  Strength: [],
  Uv: [],
  X: ["x"],
  Y: ["x"],
  Sin: ["x"],
  Fract: ["x"],
  Add: ["a", "b"],
  Mul: ["a", "b"],
  Dot: ["a", "b"],
  Mix: ["a", "b", "t"],
  Step: ["edge", "x"],
  Smoothstep: ["lo", "hi", "x"],
};

function check(ok, reason = "Unsupported shader graph. Check the node types and inputs.") {
  if (!ok) throw new Error(reason);
}
function shape(value, fields) {
  check(
    value &&
      Object.getPrototypeOf(value) === Object.prototype &&
      Object.keys(value).length === fields.length &&
      fields.every((k) => Object.hasOwn(value, k)),
  );
}

// Resolve forward references. Bound expanded size too, even if a backend
// decides to inline every shared input. Reject unused cycles as on desktop.
export function graphOrder(graph) {
  shape(graph, ["nodes", "output"]);
  const { nodes, output } = graph;
  check(Array.isArray(nodes) && nodes.length > 0 && nodes.length <= graphLimit, "Use 1 to 48 shader nodes.");
  const index = (i) => Number.isInteger(i) && i >= 0 && i < nodes.length;
  check(index(output));
  const state = [],
    cost = [],
    order = [];
  function visit(i) {
    check(index(i));
    check(state[i] !== 1, "A shader node cannot depend on its own output.");
    if (state[i] === 2) return cost[i];
    state[i] = 1;
    const node = nodes[i],
      type = node?.node;
    check(typeof type === "string" && Object.hasOwn(inputs, type));
    shape(node, type === "Const" ? ["node", "color"] : ["node", ...inputs[type]]);
    if (type === "Const")
      check(
        Array.isArray(node.color) &&
          node.color.length === 4 &&
          node.color.every((v) => Number.isFinite(v) && Math.abs(v) <= 65536),
      );
    cost[i] = 1 + inputs[type].reduce((total, key) => total + visit(node[key]), 0);
    check(cost[i] <= 512, "This shader graph repeats too much work. Use fewer shared branches.");
    state[i] = 2;
    order.push(i);
    return cost[i];
  }
  visit(output);
  const reachable = order.slice();
  for (let i = 0; i < nodes.length; i++) visit(i);
  return reachable;
}

export function parseGraph(text) {
  const header = "// Blockloom ShaderGraph v1: ";
  const metadata = text.startsWith(header) ? text.slice(header.length).split("\n", 1)[0] : text;
  let graph;
  try {
    graph = JSON.parse(metadata);
  } catch {
    throw new Error("Choose a graph JSON file or a shader saved by the Blockloom graph editor.");
  }
  graphOrder(graph);
  return graph;
}

export function graphFor(resources, id) {
  if (isGraphId(id)) return resources?.find((r) => r.type_id === graphRecord.type_id)?.payload?.[id];
}
function materialGraphs(project) {
  const items = project.plugin_resources?.find((r) => r.type_id === "Library")?.payload ?? {};
  return Object.entries(items)
    .filter(([id]) => /^surface-[a-f0-9]{32}$/.test(id))
    .map(([, item]) => item.material.material.shader?.source)
    .filter(Boolean);
}
const referenced = (scene) =>
  scene.actors
    .flatMap((a) =>
      a.components.filter((c) => c.component === "Material").map((c) => c.material.shader?.source),
    )
    .filter(Boolean);

export function validateGraphs(project) {
  const graphs = project.plugin_resources?.find((r) => r.type_id === graphRecord.type_id);
  const sizes = new Map();
  if (graphs) {
    shape(graphs, [...Object.keys(graphRecord), "payload"]);
    check(Object.keys(graphRecord).every((k) => graphs[k] === graphRecord[k]));
    check(graphs.payload && Object.getPrototypeOf(graphs.payload) === Object.prototype);
    const entries = Object.entries(graphs.payload);
    check(entries.length > 0 && entries.length <= 32);
    for (const [id, graph] of entries) {
      check(isGraphId(id));
      sizes.set(id, graphOrder(graph).length);
    }
  }
  for (const id of materialGraphs(project)) check(sizes.has(id));
  for (const scene of [...project.scenes, ...prefabScenes(project)]) {
    let nodes = 0;
    for (const id of referenced(scene)) {
      check(scene.world.mode === "ThreeD" && sizes.has(id));
      nodes += sizes.get(id);
    }
    check(nodes <= 512, "Use fewer shader nodes in this scene.");
  }
}

export function pruneGraphs(project) {
  const graphs = project.plugin_resources?.find((r) => r.type_id === graphRecord.type_id);
  if (!graphs) return;
  const used = new Set(
    [...project.scenes, ...prefabScenes(project)].flatMap(referenced).concat(materialGraphs(project)),
  );
  for (const id of Object.keys(graphs.payload)) if (!used.has(id)) delete graphs.payload[id];
  if (!Object.keys(graphs.payload).length)
    project.plugin_resources = project.plugin_resources.filter((r) => r !== graphs);
}

// Copy on write so a duplicated actor can keep its original graph. References
// also form the renderer's material cache key and survive undo and redo.
export function setGraph(project, material, graph) {
  graphOrder(graph);
  const resources = (project.plugin_resources ??= []);
  let graphs = resources.find((r) => r.type_id === graphRecord.type_id);
  if (!graphs) {
    graphs = { ...graphRecord, payload: {} };
    resources.push(graphs);
  }
  const source = "graph-" + crypto.randomUUID().replaceAll("-", "");
  graphs.payload[source] = graph;
  material.shader = { speed: 1, strength: 0.5, color: "#FFFFFF", ...material.shader, mode: "Solid", source };
  project.scenes.find((s) => s.id === project.active_scene).actors = project.actors;
  pruneGraphs(project);
  validateGraphs(project);
}
