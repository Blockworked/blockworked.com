import { graphOrder, inputs } from "./shader-graph.js";

const width = 150,
  gap = 56,
  header = 32,
  row = 25,
  margin = 16;
const names = { Uv: "UV", Mul: "Multiply", Sin: "Sine", Fract: "Fraction", Const: "Constant" };
const labels = { t: "Amount", lo: "Low", hi: "High", edge: "Edge" };

// Match GPUI's right-to-left ordering, preserving asset indices even for detached nodes.
export function diagram(graph) {
  graphOrder(graph);
  const { nodes, output } = graph;
  const consumers = nodes.map(() => 0);
  const depth = nodes.map(() => 0);
  const wires = [];
  nodes.forEach((n, target) =>
    inputs[n.node].forEach((key, slot) => {
      consumers[n[key]]++;
      wires.push({ source: n[key], target, slot, key });
    }),
  );
  const order = consumers.flatMap((count, id) => (count ? [] : [id]));
  for (const id of order) {
    const n = nodes[id];
    for (const key of inputs[n.node]) {
      const source = n[key];
      depth[source] = Math.max(depth[source], depth[id] + 1);
      if (--consumers[source] === 0) order.push(source);
    }
  }
  const last = Math.max(...depth);
  const top = Array(last + 1).fill(32);
  const cards = [];
  for (const id of order) {
    const column = last - depth[id];
    const height = 2 + header + row * (inputs[nodes[id].node].length + Number(output === id));
    cards[id] = { x: margin + column * (width + gap), y: top[column], width, height };
    top[column] += height + margin;
  }
  return { cards, wires };
}

function curve(a, b, lane) {
  const bend = gap / 2;
  if (b.x - a.x > gap && lane !== undefined) {
    const left = a.x + bend,
      right = b.x - bend;
    return `M${a.x} ${a.y} C${left} ${a.y} ${left - bend} ${lane} ${left + bend} ${lane} H${right - bend} C${right + bend} ${lane} ${right} ${b.y} ${b.x} ${b.y}`;
  }
  return `M${a.x} ${a.y} C${a.x + bend} ${a.y} ${b.x - bend} ${b.y} ${b.x} ${b.y}`;
}

export function mountBoard(pane, editor, select, connect) {
  const dialog = document.createElement("dialog");
  dialog.className = "graph-dialog";
  dialog.setAttribute("aria-label", "Node graph");
  dialog.innerHTML = `
    <div class="graph-toolbar"><h2>Node graph</h2>
      <button type="button" data-zoom="-1" aria-label="Zoom out of graph">−</button>
      <button type="button" data-zoom="0" title="Reset zoom">100%</button>
      <button type="button" data-zoom="1" aria-label="Zoom into graph">+</button>
      <button type="button" data-layout>Arrange</button>
      <button type="button" data-done class="primary">Done</button>
    </div>
    <div class="graph-workspace">
      <div class="graph-board" role="region" aria-label="Shader nodes" tabindex="0">
        <div class="graph-space"><div class="graph-cards"></div></div>
      </div>
      <div class="graph-fields"></div>
    </div>
    <div class="graph-guide"><span role="status"></span><button type="button" hidden>Cancel link</button></div>`;
  pane.append(dialog);
  const board = dialog.querySelector(".graph-board");
  const space = board.firstElementChild;
  const tiles = space.firstElementChild;
  const message = dialog.querySelector('[role="status"]');
  const cancel = message.nextElementSibling;
  const zoom = dialog.querySelector('[data-zoom="0"]');
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("aria-hidden", "true");
  let scale = 1,
    current,
    index,
    pending,
    gesture,
    layout,
    temporary;
  let moved = false;
  function note(error) {
    cancel.hidden = !pending;
    message.toggleAttribute("data-error", !!error);
    message.textContent =
      error ||
      (pending
        ? "Choose a source for #" + (pending.target + 1) + " input " + pending.label + "."
        : "Click an input, then its source. Drag a socket to connect nodes or drag the canvas to pan.");
  }
  function bounds() {
    const w = Math.max(...layout.cards.map((c) => c.x + width)) + margin;
    const h = Math.max(...layout.cards.map((c) => c.y + c.height)) + margin;
    space.style.width = w * scale + "px";
    space.style.height = h * scale + "px";
    tiles.style.width = w + "px";
    tiles.style.height = h + "px";
    tiles.style.transform = "scale(" + scale + ")";
    zoom.textContent = Math.round(scale * 100) + "%";
  }
  function reveal() {
    const card = layout.cards[index];
    for (const [start, length, scroll, size] of [
      [card.x, width, "scrollLeft", board.clientWidth],
      [card.y, card.height, "scrollTop", board.clientHeight],
    ]) {
      if ((start - margin) * scale < board[scroll]) board[scroll] = (start - margin) * scale;
      else if ((start + length + margin) * scale > board[scroll] + size)
        board[scroll] = (start + length + margin) * scale - size;
    }
  }
  function from(source) {
    const { x, y } = layout.cards[source];
    return { x: x + width, y: y + 1 + header / 2 };
  }
  function to({ target, slot }) {
    const { x, y } = layout.cards[target];
    return { x, y: y + 1 + header + row * (slot + 0.5) };
  }
  function route(wire) {
    wire.path.setAttribute("d", curve(from(wire.source), to(wire), 8 + 4 * (wire.source % 5)));
  }
  function highlight() {
    for (const [id, card] of layout.cards.entries())
      card.title.setAttribute("aria-pressed", String(id === index));
    for (const wire of layout.wires) {
      const armed = pending?.target === wire.target && pending.key === wire.key;
      wire.port.setAttribute("aria-pressed", String(armed));
      const active = pending ? armed : wire.source === index || wire.target === index;
      wire.path.classList.toggle("active", active);
      wire.port.classList.toggle("active", active);
      if (active) svg.append(wire.path);
    }
    note();
  }
  function point(event) {
    const rect = tiles.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / scale, y: (event.clientY - rect.top) / scale };
  }
  const valid = () => editor.querySelector(":invalid")?.reportValidity() ?? true;
  function choose(id) {
    if (!valid()) return;
    if (pending) {
      const { target, key } = pending;
      try {
        if (current.nodes[target][key] !== id) connect(target, key, id);
        pending = null;
        highlight();
      } catch (error) {
        note(error.message);
      }
    } else select(id);
  }
  function arm(wire) {
    if (!valid()) return;
    pending = wire;
    select(wire.target);
  }
  function draw(keepPositions = false) {
    end();
    const previous = layout;
    moved = keepPositions;
    layout = diagram(current);
    svg.replaceChildren();
    tiles.replaceChildren(svg);
    for (const [id, card] of layout.cards.entries()) {
      if (keepPositions) {
        card.x = previous.cards[id].x;
        card.y = previous.cards[id].y;
      }
      const n = current.nodes[id];
      const title = names[n.node] || n.node;
      const element = document.createElement("div");
      element.className = "graph-card";
      element.style.cssText = `left:${card.x}px;top:${card.y}px;width:${width}px;height:${card.height}px`;
      element.innerHTML = `<button type="button" class="graph-title" aria-label="Node ${id + 1} ${title}">
        <span>#${id + 1}</span>${title}<i data-output></i></button>`;
      card.title = element.firstElementChild;
      card.element = element;
      card.title.onclick = () => choose(id);
      card.title.onpointerdown = (e) => begin(e, e.target.hasAttribute("data-output") ? "out" : "move", id);
      for (const wire of layout.wires.filter((w) => w.target === id)) {
        const port = document.createElement("button");
        wire.port = port;
        wire.label = labels[wire.key] || wire.key.toUpperCase();
        port.type = "button";
        port.setAttribute("aria-label", `Node ${id + 1} input ${wire.label} from node ${wire.source + 1}`);
        port.innerHTML = `<i></i>${wire.label}<span>#${wire.source + 1}</span>`;
        port.onclick = () => arm(wire);
        port.onpointerdown = (e) => begin(e, "in", id, wire);
        element.append(port);
        wire.path = document.createElementNS(svg.namespaceURI, "path");
        svg.append(wire.path);
      }
      if (current.output === id) {
        const output = document.createElement("div");
        output.textContent = "Surface output";
        element.append(output);
      }
      tiles.append(element);
    }
    for (const wire of layout.wires) route(wire);
    temporary = document.createElementNS(svg.namespaceURI, "path");
    temporary.setAttribute("class", "active");
    svg.append(temporary);
    bounds();
  }
  function begin(e, mode, id, wire) {
    if (e.button !== 0 || gesture || !e.isPrimary) return;
    gesture = {
      mode,
      id,
      wire,
      pointer: e.pointerId,
      start: point(e),
      x: e.clientX,
      y: e.clientY,
      left: board.scrollLeft,
      top: board.scrollTop,
      initial: { ...layout.cards[id] },
    };
  }
  board.onpointerdown = (e) => {
    if (!e.target.closest(".graph-card")) begin(e, "pan");
  };
  board.onpointermove = (e) => {
    const g = gesture;
    if (!g || e.pointerId !== g.pointer) return;
    const dx = e.clientX - g.x,
      dy = e.clientY - g.y;
    if (!g.dragging && Math.hypot(dx, dy) < 4) return;
    if (!g.dragging) {
      board.setPointerCapture(e.pointerId);
      g.dragging = true;
      board.dataset.drag = g.mode;
    }
    const p = point(e);
    if (g.mode === "pan") {
      board.scrollTo(g.left - dx, g.top - dy);
    } else if (g.mode === "move") {
      const card = layout.cards[g.id];
      moved = true;
      card.x = Math.max(margin, g.initial.x + p.x - g.start.x);
      card.y = Math.max(32, g.initial.y + p.y - g.start.y);
      card.element.style.left = card.x + "px";
      card.element.style.top = card.y + "px";
      for (const wire of layout.wires) if (wire.source === g.id || wire.target === g.id) route(wire);
      bounds();
    } else {
      temporary.setAttribute("d", g.wire ? curve(p, to(g.wire)) : curve(from(g.id), p));
    }
  };
  function end() {
    gesture = null;
    delete board.dataset.drag;
    temporary?.removeAttribute("d");
  }
  board.onpointerup = (e) => {
    const g = gesture;
    if (!g || e.pointerId !== g.pointer) return;
    end();
    if (!g.dragging || !["in", "out"].includes(g.mode)) return;
    const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest("button");
    const source = g.wire ? layout.cards.findIndex((card) => card.title === hit) : g.id;
    const wire = g.wire || layout.wires.find((w) => w.port === hit);
    if (source < 0 || !wire || !valid()) return;
    arm(wire);
    choose(source);
  };
  board.onpointerleave = () => {
    if (!gesture?.dragging) end();
  };
  board.onpointercancel = board.onlostpointercapture = (event) => {
    if (event.target === board || event.type === "pointercancel") end();
  };
  dialog.querySelector("[data-layout]").onclick = () => {
    draw();
    highlight();
    reveal();
  };
  for (const button of dialog.querySelectorAll("[data-zoom]"))
    button.onclick = () => {
      const delta = Number(button.dataset.zoom);
      scale = delta ? Math.max(0.4, Math.min(2, scale + delta * 0.2)) : 1;
      bounds();
      reveal();
    };
  function disarm() {
    pending = null;
    highlight();
  }
  cancel.onclick = disarm;
  dialog.oncancel = (e) => {
    if (pending) {
      e.preventDefault();
      disarm();
    } else if (!valid()) e.preventDefault();
  };
  dialog.querySelector("[data-done]").onclick = () => {
    if (valid()) dialog.close();
  };
  dialog.onclose = () => {
    end();
    moved = false;
    pane.append(editor);
    pending = current = layout = null;
    tiles.replaceChildren();
  };
  return {
    show(graph, selected) {
      if (!valid()) return;
      dialog.querySelector(".graph-fields").append(editor);
      dialog.showModal();
      this.update(graph, selected);
    },
    update(graph, selected) {
      if (!dialog.open) return;
      if (!graph) return dialog.close();
      index = selected;
      if (current !== graph) {
        const keepPositions =
          moved &&
          graph.nodes.length === current.nodes.length &&
          graph.nodes.every((n, i) => n.node === current.nodes[i].node);
        current = graph;
        pending = null;
        draw(keepPositions);
      } else if (pending?.target !== index) pending = null;
      highlight();
      reveal();
    },
    error(reason) {
      if (dialog.open) note(reason);
    },
  };
}
