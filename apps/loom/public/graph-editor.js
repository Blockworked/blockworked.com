import { graphFor, graphLimit, inputs, parseGraph, setGraph } from "./shader-graph.js";

const material = (actor) => actor.components.find((c) => c.component === "Material")?.material;
const initialGraph = {
  nodes: [
    { node: "Base" },
    { node: "Secondary" },
    { node: "Time" },
    { node: "Speed" },
    { node: "Mul", a: 2, b: 3 },
    { node: "Sin", x: 4 },
    { node: "Const", color: [0.5, 0.5, 0.5, 0.5] },
    { node: "Mul", a: 5, b: 6 },
    { node: "Add", a: 7, b: 6 },
    { node: "Strength" },
    { node: "Mul", a: 8, b: 9 },
    { node: "Mix", a: 0, b: 1, t: 10 },
  ],
  output: 11,
};

function choices(label, values, index, update) {
  const field = document.createElement("select");
  field.setAttribute("aria-label", label);
  for (const value of values) field.add(new Option(value));
  field.selectedIndex = index;
  field.onchange = () => update(field.selectedIndex);
  const row = document.createElement("label");
  row.className = "game-wide";
  row.append(label, field);
  return row;
}

export function mountGraph(group, { change, getDraft, selected, report }) {
  const pane = document.createElement("div");
  const controls = document.createElement("fieldset");
  pane.append(controls);
  group.after(pane);
  controls.innerHTML = `
    <button type="button">New graph</button>
    <button type="button" title="Read only the graph metadata from a desktop shader or JSON file">Import graph</button>
    <input type="file" accept=".json,.wesl" aria-label="Shader graph file" hidden>
    <button type="button" class="game-wide">Export JSON</button>`;
  const [create, open, save] = controls.querySelectorAll("button");
  const file = controls.querySelector("input");
  const editor = document.createElement("fieldset");
  pane.append(editor);
  let index = 0,
    lastActor,
    lastSource;
  function assign(graph) {
    index = graph.output;
    change((next) => setGraph(next.project, material(selected(next)), graph));
  }
  create.onclick = () => assign(structuredClone(initialGraph));
  open.onclick = () => file.click();
  file.onchange = async () => {
    const item = file.files[0];
    file.value = "";
    if (!item) return;
    const before = getDraft();
    try {
      if (item.size > 128 * 1024) throw new Error("Choose a shader graph under 128 KiB.");
      const graph = parseGraph(await item.text());
      if (controls.isConnected && !controls.disabled && before === getDraft()) assign(graph);
    } catch (e) {
      report(e);
    }
  };
  save.onclick = () => {
    const { project } = getDraft();
    const graph = graphFor(project.plugin_resources, lastSource);
    if (!graph) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(graph, null, 2)], { type: "application/json" }));
    a.download = "graph.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  function render(graph) {
    editor.replaceChildren();
    if (!graph) return;
    const { nodes, output } = graph;
    index = Math.min(index, nodes.length - 1);
    const node = nodes[index];
    const labels = nodes.map(({ node }, i) => i + 1 + ". " + node);
    function edit(update) {
      const previous = lastSource;
      change((next) => {
        const copy = structuredClone(graph);
        update(copy);
        setGraph(next.project, material(selected(next)), copy);
      });
      // If validation failed the draft still contains the original graph.
      if (previous === lastSource) render(graph);
    }
    editor.append(
      choices("Surface output", labels, output, (i) => edit((g) => (g.output = i))),
      choices("Edit node", labels, index, (i) => {
        index = i;
        render(graph);
      }),
    );
    const types = Object.keys(inputs);
    editor.append(
      choices("Operation", types, types.indexOf(node.node), (i) =>
        edit((g) => {
          const type = types[i];
          // Pick an independent input, appending a base node if necessary.
          let ref = g.nodes.findIndex((n, j) => j !== index && !inputs[n.node].length);
          if (inputs[type].length && ref === -1) ref = g.nodes.push({ node: "Base" }) - 1;
          const next = { node: type };
          for (const key of inputs[type]) next[key] = ref;
          if (type === "Const") next.color = [1, 1, 1, 1];
          g.nodes[index] = next;
        }),
      ),
    );
    for (const key of inputs[node.node]) {
      editor.append(
        choices("Input " + key, labels, node[key], (i) => edit((g) => (g.nodes[index][key] = i))),
      );
    }
    if (node.node === "Const")
      node.color.forEach((value, i) => {
        const row = document.createElement("label");
        const field = document.createElement("input");
        field.type = "number";
        field.step = "any";
        field.min = "-65536";
        field.max = "65536";
        field.required = true;
        field.value = value;
        field.onkeydown = (e) => {
          if (e.key === "Enter") field.blur();
        };
        field.onchange = () => {
          if (field.reportValidity()) edit((g) => (g.nodes[index].color[i] = field.valueAsNumber));
        };
        row.append(["Red", "Green", "Blue", "Alpha"][i], field);
        editor.append(row);
      });
    const add = document.createElement("button");
    add.type = "button";
    add.textContent = "Add node";
    add.disabled = nodes.length >= graphLimit;
    add.onclick = () =>
      edit((g) => {
        index = g.nodes.push({ node: "Const", color: [1, 1, 1, 1] }) - 1;
      });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Remove";
    remove.disabled = index === output || nodes.some((n) => inputs[n.node].some((key) => n[key] === index));
    if (remove.disabled) remove.title = "Disconnect this node before removing it.";
    remove.onclick = () =>
      edit((g) => {
        g.nodes.splice(index, 1);
        if (g.output > index) g.output--;
        for (const n of g.nodes) for (const key of inputs[n.node]) if (n[key] > index) n[key]--;
      });
    editor.append(add, remove);
  }
  return (actor, running) => {
    const spec = material(actor);
    pane.hidden = !spec;
    controls.disabled = editor.disabled = running;
    const source = spec?.shader?.source;
    if (lastActor === actor.id && lastSource === source) return;
    const graph = graphFor(getDraft().project.plugin_resources, source);
    if (graph && lastActor !== actor.id) index = graph.output;
    lastActor = actor.id;
    lastSource = source;
    create.hidden = !!graph;
    open.className = graph ? "game-wide" : "";
    save.hidden = !graph;
    render(graph);
  };
}
