import { mountBoard } from "./graph-board.js";
import { graphFor, graphOrder, graphLimit, inputs, parseGraph, setGraph } from "./shader-graph.js";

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

function checkSource(module, source) {
  return new Promise((resolve, reject) => {
    const worker = new Worker("/shader-worker.js", { type: "module" });
    function finish(reason) {
      clearTimeout(timer);
      worker.terminate();
      if (reason) reject(new Error(reason));
      else resolve();
    }
    const timer = setTimeout(() => finish("Check timed out. Try a smaller shader."), 10000);
    worker.onmessage = (event) => finish(event.data);
    worker.onerror = () => finish("Could not load the shader checker. Reload and try again.");
    worker.postMessage({ module, source });
  });
}

export function mountGraph(group, { change, getDraft, selected, report, getWasm }) {
  const pane = document.createElement("div");
  const controls = document.createElement("fieldset");
  pane.append(controls);
  group.after(pane);
  controls.innerHTML = `
    <button type="button">New graph</button>
    <button type="button" title="Read only the graph metadata from a desktop shader or JSON file">Import graph</button>
    <input type="file" accept=".json,.wesl" aria-label="Shader graph file" hidden>
    <button type="button">Node graph</button>
    <button type="button">Export JSON</button>
    <button type="button">Export WESL</button>
    <button type="button">Check shader</button>
    <button type="button" title="Check a desktop surface shader locally without importing it">Check file</button>
    <input type="file" accept=".wesl" aria-label="Check WESL file" hidden>
    <div class="game-wide graph-check" role="status" hidden></div>`;
  const [create, open, show, save, exportWesl, check, checkFile] = controls.querySelectorAll("button");
  const local = controls.querySelector('input[accept=".wesl"]');
  const status = controls.querySelector('[role="status"]');
  const file = controls.querySelector("input");
  const editor = document.createElement("fieldset");
  editor.oninput = (event) => {
    if (!event.target.matches("input")) return;
    const invalid = !event.target.validity.valid;
    for (const control of editor.elements) {
      if (control === event.target) continue;
      if (invalid && !control.disabled) {
        control.disabled = true;
        control.dataset.locked = "";
      } else if (!invalid && control.hasAttribute("data-locked")) {
        control.disabled = false;
        delete control.dataset.locked;
      }
    }
  };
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
  const current = () => graphFor(getDraft().project.plugin_resources, lastSource);
  const board = mountBoard(
    pane,
    editor,
    (id) => {
      index = id;
      render(current());
    },
    (id, key, source) => {
      const copy = structuredClone(current());
      copy.nodes[id][key] = source;
      graphOrder(copy);
      const previous = lastSource;
      change((next) => setGraph(next.project, material(selected(next)), copy));
      if (lastSource === previous) throw Error("Could not save the link. Check the project's graph limits.");
    },
  );
  show.onclick = () => board.show(current(), index);

  function download(name, text, type) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  save.onclick = () => download("graph.json", JSON.stringify(current(), null, 2), "application/json");
  let generation = 0;
  async function verify(item, exporting = false) {
    const request = ++generation;
    const graph = current();
    status.hidden = false;
    status.textContent = "Checking shader…";
    status.removeAttribute("data-error");
    check.disabled = checkFile.disabled = exportWesl.disabled = true;
    try {
      if (item && (item.size > 128 * 1024 || !/\.wesl$/i.test(item.name)))
        throw Error("Choose a WESL file up to 128 KiB.");
      const wasm = await getWasm();
      const source = item ? await item.text() : wasm.shader_asset(JSON.stringify(graph));
      await checkSource(wasm.shader_module(), source);
      if (request !== generation || !controls.isConnected) return;
      if (exporting) download("graph.wesl", source, "text/plain");
      status.textContent = item
        ? "File check passed. Check Bevy imports in desktop Play."
        : "Shader check passed.";
    } catch (error) {
      if (request !== generation) return;
      status.textContent = error.message || String(error);
      status.setAttribute("data-error", "");
    } finally {
      check.disabled = checkFile.disabled = exportWesl.disabled = false;
    }
  }
  check.onclick = () => verify();
  exportWesl.onclick = () => verify(null, true);
  checkFile.onclick = () => local.click();
  local.onchange = () => {
    const item = local.files[0];
    local.value = "";
    if (item) verify(item);
  };

  function render(graph) {
    editor.replaceChildren();
    if (!graph) return board.update(null);
    const { nodes, output } = graph;
    index = Math.min(index, nodes.length - 1);
    board.update(graph, index);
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
      if (previous === lastSource) {
        render(graph);
        board.error("Could not apply the change. Check the node inputs and graph limits.");
      }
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
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            field.value = value;
            field.dispatchEvent(new Event("input", { bubbles: true }));
          }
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
    generation++;
    status.hidden = true;
    checkFile.className = graph ? "" : "game-wide";
    show.hidden = check.hidden = exportWesl.hidden = save.hidden = !graph;
    render(graph);
  };
}
