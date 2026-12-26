import { icon } from "./icons.js";
import { element as el } from "./ui.js";
import { imageArea, imageEdge } from "./limits.js";
import { validateDrawing } from "./art-source.js";
import { downloadSvg } from "./art-file.js";
import { editorPinch } from "./touch.js";

const tools = {
  select: ["Select", "mouse-pointer-2", "V", "Drag to move a shape. Drag a handle to resize it."],
  brush: ["Brush", "pencil", "B", "Drag to draw. Use Select to move or recolor your strokes."],
  line: ["Line", "slash", "L", "Drag to draw a line. Hold Shift to snap its angle."],
  rect: ["Rectangle", "square", "R", "Drag to draw a rectangle. Hold Shift for a square."],
  ellipse: ["Ellipse", "circle", "O", "Drag to draw an ellipse. Hold Shift for a circle."],
  polygon: ["Polygon", "pentagon", "P", "Click to add corners. Click the first point or press Enter to finish."],
  reshape: ["Reshape", "spline", "A", "Drag a point or click a polygon edge to add a corner."],
  erase: ["Eraser", "eraser", "E", "Click or drag across shapes to remove them."],
  sample: ["Pick color", "pipette", "I", "Click a color in the image to use it."],
  pan: ["Pan", "hand", "H", "Scroll to zoom and drag to pan. On touchscreens, pinch to zoom and pan."],
};
const swatches = [
  "#ffffff",
  "#d9dfe8",
  "#98a6b9",
  "#64748b",
  "#384252",
  "#1d3557",
  "#101010",
  "#fa6756",
  "#f4994a",
  "#ffc052",
  "#49b69b",
  "#4c97ff",
  "#ad83ea",
  "#ec73a7",
  "#b72b44",
  "#a97252",
  "#e4c68f",
  "#2b8458",
  "#2158c7",
  "#7041b5",
  "#b83981",
];
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
const round = (n) => Math.round(n * 100) / 100;
const point = (x, y) => [x, y].map((n) => round(clamp(n, -65536, 65536)));
const filled = (kind) => kind === "rect" || kind === "ellipse" || kind === "polygon";
const dot = (shape) => shape.kind === "brush" && shape.points.length === 1;
const distance = ([x, y], [x2, y2]) => Math.hypot(x - x2, y - y2);
const maxBrush = 8192;
const maxPoints = 32768;

function bounds({ points }) {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

function handles(shape, reshape = false) {
  if (dot(shape)) return [];
  if (shape.kind === "line" || (reshape && (shape.kind === "polygon" || shape.kind === "brush")))
    return shape.points;
  const [x, y, x2, y2] = bounds(shape);
  return [
    [x, y],
    [x2, y],
    [x2, y2],
    [x, y2],
  ];
}

function edgeAt(points, [x, y], tolerance) {
  let edge = -1;
  for (let i = 0; i < points.length; i++) {
    const [a, b] = points[i];
    const [u, v] = points[(i + 1) % points.length];
    const dx = u - a, dy = v - b;
    const t = clamp(((x - a) * dx + (y - b) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    const d = Math.hypot(x - a - dx * t, y - b - dy * t);
    if (d < tolerance) {
      tolerance = d;
      edge = i;
    }
  }
  return edge;
}

function transform(shape, map) {
  return { ...shape, points: shape.points.map(([x, y]) => map(x, y)) };
}

function move(shape, dx, dy) {
  return transform(shape, (x, y) => point(x + dx, y + dy));
}

function constrain([x, y], [x2, y2], line) {
  const dx = x2 - x;
  const dy = y2 - y;
  if (line) {
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    const length = Math.hypot(dx, dy);
    return point(x + length * Math.cos(angle), y + length * Math.sin(angle));
  }
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  return point(x + (dx < 0 ? -side : side), y + (dy < 0 ? -side : side));
}

function resize(shape, handle, end, shift) {
  if (shape.kind === "line") {
    const points = shape.points.slice();
    points[handle] = shift ? constrain(points[1 - handle], end, true) : end;
    return { ...shape, points };
  }
  const corners = handles(shape);
  const [x, y] = corners[(handle + 2) % 4];
  const [x2, y2] = corners[handle];
  let sx = x2 === x ? 1 : (end[0] - x) / (x2 - x);
  let sy = y2 === y ? 1 : (end[1] - y) / (y2 - y);
  if (shift) {
    const scale = Math.max(Math.abs(sx), Math.abs(sy));
    sx = sx < 0 ? -scale : scale;
    sy = sy < 0 ? -scale : scale;
  }
  return transform(shape, (px, py) => point(x + (px - x) * sx, y + (py - y) * sy));
}

function pathFor(shape) {
  const path = new Path2D();
  const [[x, y], end] = shape.points;
  if (shape.kind === "rect") path.rect(x, y, end[0] - x, end[1] - y);
  else if (shape.kind === "ellipse") {
    const [x2, y2] = end;
    path.ellipse((x + x2) / 2, (y + y2) / 2, Math.abs(x2 - x) / 2, Math.abs(y2 - y) / 2, 0, 0, Math.PI * 2);
  } else if (dot(shape)) {
    path.arc(x, y, shape.width / 2, 0, Math.PI * 2);
  } else {
    path.moveTo(x, y);
    for (let i = 1; i < shape.points.length; i++) path.lineTo(...shape.points[i]);
    if (shape.kind === "polygon") path.closePath();
  }
  return path;
}

function pen(ctx, width) {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = width;
}

function paint(ctx, { shapes, width, height }, background) {
  if (background) ctx.drawImage(background, 0, 0, width, height);
  for (const shape of shapes) {
    const path = pathFor(shape);
    ctx.globalAlpha = shape.opacity;
    if (shape.fill || dot(shape)) {
      ctx.fillStyle = shape.fill || shape.stroke;
      ctx.fill(path);
    }
    if (shape.stroke && !dot(shape)) {
      ctx.strokeStyle = shape.stroke;
      pen(ctx, shape.width);
      ctx.stroke(path);
    }
  }
  ctx.globalAlpha = 1;
}

function hit(ctx, shapes, [x, y], tolerance) {
  return shapes.findLastIndex((shape) => {
    const path = pathFor(shape);
    if ((shape.fill || dot(shape)) && ctx.isPointInPath(path, x, y)) return true;
    pen(ctx, (shape.stroke && !dot(shape) ? shape.width : 0) + tolerance * 2);
    return ctx.isPointInStroke(path, x, y);
  });
}

function outline(ctx, shape, scale, accent, reshape, pending = false) {
  const [x, y, x2, y2] = bounds(shape);
  ctx.save();
  ctx.lineWidth = 1.5 / scale;
  ctx.strokeStyle = accent;
  ctx.fillStyle = "#ffffff";
  ctx.setLineDash([5 / scale, 3 / scale]);
  const inset = dot(shape) ? shape.width / 2 + 2 / scale : 0;
  if (reshape && shape.kind !== "line") ctx.stroke(pathFor(shape));
  else ctx.strokeRect(x - inset, y - inset, x2 - x + inset * 2, y2 - y + inset * 2);
  ctx.setLineDash([]);
  let previous;
  for (const handle of handles(shape, reshape)) {
    if (previous && shape.kind === "brush" && distance(previous, handle) * scale < 10) continue;
    const first = pending && !previous;
    previous = handle;
    ctx.beginPath();
    ctx.fillStyle = first ? accent : "#ffffff";
    ctx.arc(...handle, (first ? 6 : 4.5) / scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function action(label, glyph, fn, shortcut, text = false) {
  const button = el("button", "", icon(glyph));
  button.type = "button";
  button.setAttribute("aria-label", label);
  button.title = shortcut ? label + " (" + shortcut + ")" : label;
  if (text) button.append(el("span", "", label));
  button.onclick = fn;
  return button;
}

function newImage(background) {
  const source = {
    version: 1,
    width: background?.width ?? 512,
    height: background?.height ?? 512,
    shapes: [],
  };
  if (background) {
    source.background = background.toDataURL("image/png");
    if (!source.background.startsWith("data:image/png;base64,") || source.background.length > 3 * 1024 * 1024)
      throw Error("The background is too large: use a smaller image or start a blank drawing.");
  }
  return source;
}

// Only the drawing source enters local history. The rendered image goes to the project on Save.
export async function openDrawing({ name = "Drawing", source, background, save, useOnActor = false }) {
  if (document.querySelector("#drawing-editor")) return;
  const initial = source ?? newImage(background);
  validateDrawing({ drawing: initial, width: initial.width, height: initial.height });
  let image = initial;
  let base = source ? null : background;
  if (source?.background) {
    base = new Image();
    base.src = source.background;
    try {
      await base.decode();
    } catch {
      throw Error("Cannot read this background: reopen the original image.");
    }
    if (document.querySelector("#drawing-editor")) return;
  }
  let selected = -1;
  let tool = "brush";
  let previousTool = tool;
  let colorTarget = "stroke";
  const style = { fill: "#4c97ff", stroke: "#4c97ff", width: 6, opacity: 1 };
  let useFill = true;
  let useStroke = false;
  let zoom = 1;
  let scale = 1;
  let drag;
  const corners = [];
  const undo = [],
    redo = [];

  const dialog = el("dialog");
  dialog.id = "drawing-editor";
  dialog.setAttribute("aria-label", "Drawing");
  dialog.innerHTML = `
    <div class="drawing-title">
      <strong>Drawing</strong>
      <input type="text" aria-label="Image name" maxlength="64" spellcheck="false">
    </div>
    <div class="drawing-tools" role="group" aria-label="Drawing tools"></div>
    <div class="drawing-workspace">
      <div class="drawing-viewport">
        <canvas aria-label="Drawing canvas" aria-describedby="drawing-hint" tabindex="0" autofocus></canvas>
      </div>
      <div class="drawing-view">
        <button data-size title="Resize image"></button>
        <span class="drawing-zoom"></span>
      </div>
    </div>
    <div class="drawing-inspector">
      <div class="drawing-style" role="group" aria-label="Style">
        <div class="drawing-color">
          <strong>Style</strong>
          <input type="text" aria-label="Color hex" maxlength="7" pattern="#[0-9A-Fa-f]{6}" required spellcheck="false">
        </div>
        <div class="drawing-paint" data-fill>
          <input type="color" aria-label="Fill color">
          <button>Fill</button>
          <input type="checkbox" aria-label="Use fill">
        </div>
        <div class="drawing-paint" data-stroke>
          <input type="color" aria-label="Stroke color">
          <button>Stroke</button>
          <input type="checkbox" aria-label="Use stroke">
        </div>
        <div class="drawing-swatches" role="group"></div>
        <label>Stroke width <input type="number" min="1" max="256" step="any" aria-label="Stroke width" data-width> px</label>
        <label>Opacity <input type="range" min="1" max="100" aria-label="Opacity" data-opacity><span data-percent></span></label>
      </div>
      <div class="drawing-layers" role="group" aria-label="Shapes">
        <strong>Shapes <span class="dim"></span></strong>
        <div class="drawing-arrange"></div>
        <div class="drawing-list"></div>
      </div>
    </div>
    <div class="drawing-footer">
      <span id="drawing-hint"></span>
      <span role="alert"></span>
    </div>
    <dialog data-dimensions aria-label="Resize image">
      <strong>Resize image</strong>
      <label>Width <input type="number" min="1" required></label>
      <label>Height <input type="number" min="1" required></label>
      <p role="alert"></p>
      <div class="buttons"><button>Cancel</button><button class="primary">Resize</button></div>
    </dialog>
    <dialog data-discard aria-label="Discard changes?">
      <strong>Discard changes to this image?</strong>
      <div class="buttons"><button>Keep editing</button><button class="danger">Discard</button></div>
    </dialog>`;
  const find = (selector) => dialog.querySelector(selector);
  const title = find(".drawing-title");
  const filename = title.querySelector("input");
  filename.value = name;
  const viewport = find(".drawing-viewport");
  const canvas = find("canvas");
  const ctx = canvas.getContext("2d");
  const hint = find("#drawing-hint");
  const error = find(".drawing-footer [role=alert]");
  const size = find("[data-size]");
  const zoomLabel = find(".drawing-zoom");
  const list = find(".drawing-list");
  const colors = find(".drawing-swatches");
  const hex = find(".drawing-color input");
  const width = find("[data-width]");
  const opacity = find("[data-opacity]");
  const dimensions = find("[data-dimensions]");
  const discard = find("[data-discard]");
  const current = () => image.shapes[selected];
  const dirty = () => image !== initial || corners.length > 0 || filename.value !== name;
  const undoButton = action("Undo", "undo-2", () => history(undo, redo), "Ctrl+Z");
  const redoButton = action("Redo", "redo-2", () => history(redo, undo), "Ctrl+Shift+Z");
  const apply = action(useOnActor ? "Save and use" : "Save image", "save", () => submit(), "Ctrl+S", true);
  apply.className = "primary";
  const svg = action("Export SVG", "download", () => submit(true), "", true);
  svg.className = "drawing-export";
  title.append(undoButton, redoButton, svg, apply, action("Close", "x", close, "Esc"));
  const finish = action("Finish", "check", () => finishPolygon(), "Enter", true);
  const cancel = action("Cancel polygon", "x", cancelPolygon, "Esc");
  const removePoint = action("Remove point", "minus", () => {
    const armed = removePoint.getAttribute("aria-pressed") !== "true";
    removePoint.setAttribute("aria-pressed", String(armed));
    hint.textContent = armed ? "Tap a point to remove it." : tools.reshape[3];
    message("");
  }, "Alt-click", true);
  find(".drawing-footer").append(finish, cancel, removePoint);
  const buttons = {};
  for (const [id, [label, glyph, key]] of Object.entries(tools)) {
    buttons[id] = action(label, glyph, () => choose(id), key, true);
    buttons[id].append(el("kbd", "", key));
    find(".drawing-tools").append(buttons[id]);
  }
  const actions = [
    action("Move forward", "move-up", () => reorder(1)),
    action("Move backward", "move-down", () => reorder(-1)),
    action("Duplicate", "copy", duplicate, "Ctrl+D"),
    action("Delete", "trash-2", remove, "Delete"),
    action("Flip horizontally", "flip-horizontal-2", () => turn(-1, 1)),
    action("Flip vertically", "flip-vertical-2", () => turn(1, -1)),
    action("Rotate clockwise", "rotate-cw", () => turn(1, 1)),
    action("Center shape", "locate-fixed", center),
  ];
  find(".drawing-arrange").append(...actions);
  const zoomOut = action("Zoom out", "minus", () => magnify(zoom / 1.5));
  const zoomIn = action("Zoom in", "plus", () => magnify(zoom * 1.5));
  zoomLabel.before(zoomOut);
  zoomLabel.after(
    zoomIn,
    action("Fit", "maximize", () => magnify(1), "Ctrl+0", true),
  );

  function message(text) {
    error.textContent = text;
    hint.hidden = !!text;
  }

  function draw(preview, next) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.scale(canvas.width / image.width, canvas.height / image.height);
    paint(ctx, image, base);
    const accent = getComputedStyle(dialog).getPropertyValue("--accent");
    if (current() && (tool === "select" || tool === "reshape"))
      outline(ctx, current(), scale, accent, tool === "reshape");
    if (corners.length) {
      const shape = { kind: "polygon", points: corners, ...stroke("polygon") };
      const points = next ? [...corners, next] : corners;
      if (points.length >= 3) paint(ctx, { shapes: [{ ...shape, points }] });
      if (next) {
        ctx.beginPath();
        ctx.moveTo(...corners.at(-1));
        ctx.lineTo(...next);
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.5 / scale;
        ctx.stroke();
      }
      outline(ctx, shape, scale, accent, true, true);
    }
    if (preview && preview !== current()) {
      const path = pathFor(preview);
      pen(ctx, 2 / scale);
      ctx.strokeStyle = "#ffffff";
      ctx.stroke(path);
      ctx.setLineDash([5 / scale, 4 / scale]);
      ctx.strokeStyle = getComputedStyle(dialog).getPropertyValue("--accent");
      ctx.stroke(path);
    }
    ctx.restore();
  }

  function layout() {
    const fit = Math.min(
      (viewport.clientWidth - 32) / image.width,
      (viewport.clientHeight - 32) / image.height,
    );
    scale = Math.max(0.001, fit * zoom);
    // The preview can be zoomed well past the image's saved resolution.
    const ratio = Math.min(scale * devicePixelRatio, 4096 / Math.max(image.width, image.height));
    canvas.style.width = image.width * scale + "px";
    canvas.style.height = image.height * scale + "px";
    canvas.width = Math.max(1, Math.round(image.width * ratio));
    canvas.height = Math.max(1, Math.round(image.height * ratio));
    size.replaceChildren(icon("sliders-horizontal"), image.width + " × " + image.height + " px");
    size.disabled = !!image.background || !!corners.length;
    size.title = size.disabled ? "The background sets the image size" : "Resize image";
    zoomLabel.textContent = Math.round(scale * 100) + "%";
    zoomOut.disabled = zoom <= 0.25;
    zoomIn.disabled = zoom >= 8;
    draw();
  }

  function magnify(next, anchor) {
    const box = viewport.getBoundingClientRect();
    const cx = anchor?.clientX ?? box.left + viewport.clientWidth / 2;
    const cy = anchor?.clientY ?? box.top + viewport.clientHeight / 2;
    const [x, y] = position({ clientX: cx, clientY: cy });
    zoom = clamp(next, 0.25, 8);
    layout();
    const rect = canvas.getBoundingClientRect();
    viewport.scrollLeft += rect.left + x * scale - cx;
    viewport.scrollTop += rect.top + y * scale - cy;
  }
  canvas.onwheel = (event) => {
    if (drag || event.ctrlKey || event.metaKey || !event.deltaY) return;
    event.preventDefault();
    magnify(zoom * 1.2 ** -Math.sign(event.deltaY), event);
  };

  function layers() {
    const scroll = list.scrollTop;
    const focused = list.contains(document.activeElement);
    list.replaceChildren();
    find(".drawing-layers strong span").textContent = image.shapes.length;
    let row;
    for (let i = image.shapes.length - 1; i >= 0; i--) {
      const shape = image.shapes[i];
      const [label, glyph] = tools[shape.kind];
      const button = action(label + " " + (i + 1), glyph, () => select(i), "", true);
      button.setAttribute("aria-pressed", String(i === selected));
      // Trace the shape before selecting it so similar layers are easy to tell apart.
      button.onmouseenter = button.onfocus = () => draw(shape);
      button.onmouseleave = button.onblur = () => draw();
      const chip = el("span", "drawing-chip");
      chip.style.background = shape.fill || shape.stroke;
      chip.style.opacity = String(shape.opacity);
      button.append(chip);
      list.append(button);
      if (i === selected) row = button;
    }
    if (base) list.append(el("small", "", "Background image"));
    if (!image.shapes.length) list.append(el("small", "", "Draw a shape to edit it here."));
    list.scrollTop = scroll;
    row?.scrollIntoView({ block: "nearest" });
    if (focused) (row ?? canvas).focus({ preventScroll: true });
    actions.forEach((button) => (button.disabled = !current()));
    if (current()) {
      actions[0].disabled = selected === image.shapes.length - 1;
      actions[1].disabled = !selected;
    }
  }

  const paints = {};
  for (const key of ["fill", "stroke"]) {
    const group = find("[data-" + key + "]");
    const target = group.querySelector("button");
    const field = group.querySelector("[type=color]");
    const enabled = group.querySelector("[type=checkbox]");
    paints[key] = { target, field, enabled };
    target.title = "Apply palette colors to the " + key;
    target.onclick = () => {
      colorTarget = key;
      properties();
    };
    field.onchange = () => color(key, field.value);
    enabled.onchange = () => {
      useFill = key === "fill" ? enabled.checked : useFill || !enabled.checked;
      useStroke = key === "stroke" ? enabled.checked : useStroke || !enabled.checked;
      colorTarget = enabled.checked ? key : key === "fill" ? "stroke" : "fill";
      restyle();
    };
  }
  for (const hex of swatches) {
    const button = el("button");
    button.setAttribute("aria-label", hex);
    button.title = hex;
    button.style.backgroundColor = hex;
    button.onclick = () => color(colorTarget, hex);
    colors.append(button);
  }
  function color(key, hex) {
    style[key] = hex;
    colorTarget = key;
    if (key === "fill") useFill = true;
    else if (filled(current()?.kind ?? tool)) useStroke = true;
    restyle();
  }
  hex.onchange = () => {
    if (!hex.checkValidity()) {
      hex.value = style[colorTarget];
      return message("Invalid color: use a hex code such as #4c97ff.");
    }
    message("");
    color(colorTarget, hex.value);
  };

  function properties() {
    const shape = current();
    const canFill = filled(shape?.kind ?? (tool === "sample" ? previousTool : tool));
    if (!canFill) colorTarget = "stroke";
    hex.value = style[colorTarget];
    for (const [key, { target, field, enabled }] of Object.entries(paints)) {
      target.setAttribute("aria-pressed", String(key === colorTarget));
      field.value = style[key];
      target.disabled = field.disabled = !canFill && key === "fill";
      enabled.disabled = !canFill;
      enabled.checked = key === "fill" ? canFill && useFill : !canFill || useStroke;
    }
    colors.setAttribute("aria-label", "Palette for " + colorTarget);
    for (const button of colors.children)
      button.setAttribute("aria-pressed", String(style[colorTarget].toLowerCase() === button.title));
    width.value = style.width;
    width.disabled = canFill && !useStroke;
    opacity.value = Math.round(style.opacity * 100);
    find("[data-percent]").textContent = opacity.value + "%";
  }

  function stroke(kind) {
    return {
      fill: filled(kind) && useFill ? style.fill : null,
      stroke: !filled(kind) || useStroke ? style.stroke : null,
      width: style.width,
      opacity: style.opacity,
    };
  }

  function restyle() {
    const shape = current();
    if (shape) replace({ ...shape, ...stroke(shape.kind) });
    else {
      properties();
      if (corners.length) draw();
    }
  }
  width.onchange = () => {
    style.width = clamp(width.valueAsNumber || 1, 1, 256);
    restyle();
  };
  opacity.oninput = () => {
    find("[data-percent]").textContent = opacity.value + "%";
    if (current()) {
      const original = image;
      image = changed({ ...current(), opacity: opacity.valueAsNumber / 100 });
      draw();
      image = original;
    }
  };
  opacity.onchange = () => {
    style.opacity = opacity.valueAsNumber / 100;
    restyle();
  };

  function refresh() {
    message("");
    hint.textContent = tools[tool][3];
    undoButton.disabled = !undo.length && !corners.length;
    redoButton.disabled = !redo.length || !!corners.length;
    finish.hidden = cancel.hidden = !corners.length;
    finish.disabled = corners.length < 3;
    size.disabled = !!image.background || !!corners.length;
    for (const [id, button] of Object.entries(buttons))
      button.setAttribute("aria-pressed", String(id === tool));
    canvas.style.cursor = tool === "pan" ? "grab" : tool === "select" ? "default" : "crosshair";
    const shape = current();
    removePoint.hidden = tool !== "reshape" || !(
      (shape?.kind === "polygon" && shape.points.length > 3) ||
      (shape?.kind === "brush" && shape.points.length > 1)
    );
    removePoint.setAttribute("aria-pressed", "false");
    if (shape) {
      if (shape.fill) style.fill = shape.fill;
      if (shape.stroke) style.stroke = shape.stroke;
      style.width = shape.width;
      style.opacity = shape.opacity;
      if (filled(shape.kind)) {
        useFill = !!shape.fill;
        useStroke = !!shape.stroke;
      }
    }
    properties();
    layers();
    draw();
  }

  function choose(id) {
    if (corners.length && !finishPolygon()) return;
    if (id === "sample" && tool !== id) previousTool = tool;
    if (id !== "sample") {
      if (id !== "select" && id !== "pan" && id !== "reshape") selected = -1;
      colorTarget = filled(current()?.kind ?? id) && useFill ? "fill" : "stroke";
    }
    tool = id;
    refresh();
  }
  function select(i) {
    if (corners.length && !finishPolygon()) return;
    selected = i;
    tool = "select";
    colorTarget = current()?.fill ? "fill" : "stroke";
    refresh();
  }

  function snapshot() {
    return { image, selected };
  }

  function commit(before) {
    if (before.image !== image) {
      undo.push(before);
      if (undo.length > 100) undo.shift();
      redo.length = 0;
    }
    refresh();
  }

  function restore(state) {
    const resizeCanvas = image.width !== state.image.width || image.height !== state.image.height;
    image = state.image;
    selected = state.selected;
    if (current()) tool = "select";
    if (resizeCanvas) magnify(1);
    refresh();
  }

  function history(from, to) {
    if (corners.length) {
      if (from === undo) corners.pop();
      refresh();
      return;
    }
    if (!from.length || drag) return;
    to.push(snapshot());
    restore(from.pop());
  }

  function changed(shape) {
    const shapes = image.shapes.slice();
    shapes[selected] = shape;
    return { ...image, shapes };
  }

  function replace(shape) {
    if (!current()) return;
    const before = snapshot();
    image = changed(shape);
    commit(before);
  }

  function remove() {
    if (!current()) return;
    const before = snapshot();
    image = { ...image, shapes: image.shapes.filter((_, i) => i !== selected) };
    selected = -1;
    commit(before);
  }

  function reorder(step) {
    const to = selected + step;
    if (!current() || !image.shapes[to]) return;
    const before = snapshot();
    const shapes = image.shapes.slice();
    [shapes[selected], shapes[to]] = [shapes[to], shapes[selected]];
    selected = to;
    image = { ...image, shapes };
    commit(before);
  }

  function turn(sx, sy) {
    if (!current()) return;
    const [x, y, x2, y2] = bounds(current());
    const cx = (x + x2) / 2,
      cy = (y + y2) / 2;
    replace(
      transform(current(), (px, py) =>
        sx === sy ? point(cx - (py - cy), cy + (px - cx)) : point(cx + (px - cx) * sx, cy + (py - cy) * sy),
      ),
    );
  }

  function center() {
    const [x, y, x2, y2] = bounds(current());
    replace(move(current(), (image.width - x - x2) / 2, (image.height - y - y2) / 2));
  }

  function remaining() {
    return maxPoints - image.shapes.reduce((n, s) => n + s.points.length, 0);
  }
  function fits(points) {
    if (image.shapes.length < 512 && remaining() >= points) return true;
    message("Drawing limit reached: remove some shapes or start another image.");
    return false;
  }
  function duplicate() {
    if (!current() || !fits(current().points.length)) return;
    const before = snapshot();
    image = { ...image, shapes: [...image.shapes, move(current(), 10, 10)] };
    selected = image.shapes.length - 1;
    commit(before);
  }

  function position(event) {
    const rect = canvas.getBoundingClientRect();
    return point(
      ((event.clientX - rect.left) * image.width) / rect.width,
      ((event.clientY - rect.top) * image.height) / rect.height,
    );
  }

  function sample([x, y]) {
    const pixel = el("canvas");
    pixel.width = pixel.height = 1;
    const context = pixel.getContext("2d");
    context.translate(-Math.floor(x), -Math.floor(y));
    paint(context, image, base);
    const [r, g, b, alpha] = context.getImageData(0, 0, 1, 1).data;
    if (!alpha) return message("This pixel is transparent: pick a visible color.");
    tool = previousTool;
    color(colorTarget, "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join(""));
    refresh();
  }

  function handleAt(p, touch) {
    if (!current()) return -1;
    let closest = touch ? 14 : 8;
    let index = -1;
    handles(current(), tool === "reshape").forEach((h, i) => {
      const d = distance(h, p) * scale;
      if (d < closest) {
        closest = d;
        index = i;
      }
    });
    return index;
  }

  function cancelPolygon() {
    corners.length = 0;
    refresh();
  }

  function finishPolygon() {
    if (corners.length < 3) {
      message("Unfinished polygon: add at least three points or press Escape to cancel.");
      return false;
    }
    const before = snapshot();
    const shape = { kind: "polygon", points: corners.splice(0), ...stroke("polygon") };
    selected = image.shapes.length;
    image = { ...image, shapes: [...image.shapes, shape] };
    tool = "reshape";
    commit(before);
    return true;
  }

  function addCorner(p, touch, shift) {
    if (corners.length >= 3 && distance(p, corners[0]) * scale < (touch ? 17 : 9))
      return finishPolygon();
    if (corners.length >= 512) return message("Polygon limit reached: finish the shape or undo a point.");
    if (!fits(Math.max(3, corners.length + 1))) return;
    const last = corners.at(-1);
    if (last && distance(last, p) * scale < 1) return;
    corners.push(last && shift ? constrain(last, p, true) : p);
    refresh();
  }

  function beginReshape(gesture, p, touch, remove) {
    const shape = current();
    const index = handleAt(p, touch);
    if (remove && index < 0) {
      message("No point here: tap a marked point to remove it.");
      return false;
    }
    if (index < 0) {
      if (shape?.kind === "polygon") {
        const edge = edgeAt(shape.points, p, (touch ? 12 : 6) / scale);
        if (edge >= 0) {
          if (shape.points.length >= 512 || !remaining()) {
            message("Point limit reached: remove a point before inserting one.");
            return false;
          }
          const points = shape.points.slice();
          points.splice(edge + 1, 0, p);
          image = changed({ ...shape, points });
          gesture.original = current();
          gesture.vertex = edge + 1;
          return true;
        }
      }
      selected = hit(ctx, image.shapes, p, (touch ? 8 : 3) / scale);
      colorTarget = current()?.fill ? "fill" : "stroke";
      refresh();
      return touch;
    }
    if (remove && (shape.kind === "polygon" || shape.kind === "brush")) {
      if (shape.points.length <= (shape.kind === "polygon" ? 3 : 1))
        message("Too few points: delete the shape or drag a corner instead.");
      else replace({ ...shape, points: shape.points.filter((_, i) => i !== index) });
      return false;
    }
    if (shape.kind === "rect" && remaining() < 2) {
      message("Point limit reached: remove some points or shapes first.");
      return false;
    }
    gesture.original = shape;
    gesture.vertex = index;
    return true;
  }

  function reshape(shape, i, p, shift) {
    if (shape.kind === "line" || shape.kind === "ellipse") return resize(shape, i, p, shift);
    const points = handles(shape, true).slice();
    points[i] = p;
    return { ...shape, kind: shape.kind === "rect" ? "polygon" : shape.kind, points };
  }

  function erase(p) {
    const i = hit(ctx, image.shapes, p, 3 / scale);
    if (i >= 0) image = { ...image, shapes: image.shapes.filter((_, index) => index !== i) };
  }

  function start(kind, p) {
    const shape = { kind, ...stroke(kind), points: kind === "brush" ? [p] : [p, p] };
    selected = image.shapes.length;
    image = { ...image, shapes: [...image.shapes, shape] };
  }

  // Keep a second touch on a tool from changing an unfinished stroke.
  dialog.addEventListener(
    "pointerdown",
    (event) => {
      if (drag && event.target !== canvas) cancelDrag();
    },
    true,
  );

  canvas.onpointerdown = (event) => {
    const touch = event.pointerType === "touch";
    if (touch && drag?.finger) {
      event.preventDefault();
      const { before, finger } = drag;
      const origin = canvas.getBoundingClientRect();
      drag = { pinch: editorPinch(canvas, finger, event, {}, [0, 0], zoom), origin };
      restore(before);
      return;
    }
    if (drag || (event.button !== 0 && event.button !== 1)) return;
    event.preventDefault();
    canvas.focus({ preventScroll: true });
    message("");
    const p = position(event);
    const mode = event.button === 1 ? "pan" : tool;
    if (mode === "sample") return sample(p);
    const before = snapshot();
    const gesture = { mode, before, start: p, id: event.pointerId, finger: touch && event };
    if (mode === "pan") {
      gesture.origin = [viewport.scrollLeft + event.clientX, viewport.scrollTop + event.clientY];
      canvas.style.cursor = "grabbing";
    } else if (mode === "select") {
      gesture.handle = handleAt(p, touch);
      if (gesture.handle < 0) select(hit(ctx, image.shapes, p, (touch ? 8 : 3) / scale));
      if (!current() && !touch) return;
      gesture.original = current();
    } else if (mode === "reshape") {
      if (!beginReshape(gesture, p, touch, event.altKey || removePoint.getAttribute("aria-pressed") === "true")) return;
    } else if (mode === "polygon") {
      // Wait for pointer-up so a pinch never leaves a stray corner.
      draw(null, p);
    } else if (mode === "erase") {
      erase(p);
      gesture.last = p;
    } else {
      if (!fits(mode === "brush" ? 1 : 2)) return;
      gesture.limit = Math.min(maxBrush, remaining());
      start(mode, p);
    }
    drag = gesture;
    canvas.setPointerCapture(event.pointerId);
    if (mode !== "polygon") draw();
  };

  function update(event, final) {
    if (drag?.pinch?.has(event.pointerId)) {
      const { center, zoom: next } = drag.pinch.move(event);
      zoom = clamp(next, 0.25, 8);
      layout();
      // The scene uses positive Y up. Canvas scrolling goes down.
      const rect = canvas.getBoundingClientRect();
      viewport.scrollLeft += rect.x - drag.origin.x + (rect.width - drag.origin.width) / 2 + center[0] * zoom;
      viewport.scrollTop +=
        rect.y - drag.origin.y + (rect.height - drag.origin.height) / 2 - center[1] * zoom;
      return;
    }
    const p = position(event);
    if (!drag) {
      if (tool === "polygon" && corners.length) draw(null, p);
      else if (tool === "select" && current()) {
        const handle = handleAt(p, false);
        canvas.style.cursor = handle >= 0 ? (handle % 2 ? "nesw-resize" : "nwse-resize") : "default";
      }
      return;
    }
    if (drag.id !== event.pointerId) return;
    if (drag.finger) drag.finger = event;
    const { mode, start, original, handle, origin } = drag;
    if (mode === "pan") {
      viewport.scrollLeft = origin[0] - event.clientX;
      viewport.scrollTop = origin[1] - event.clientY;
      return;
    }
    if (mode === "polygon") {
      draw(null, p);
      return;
    }
    if (mode === "reshape") {
      if (!original || (!drag.moved && !distance(p, start))) return;
      drag.moved = true;
      image = changed(reshape(original, drag.vertex, p, event.shiftKey));
    } else if (mode === "select") {
      if (!original) return;
      if (!drag.moved && !distance(p, start)) return;
      drag.moved = true;
      image = changed(
        handle < 0
          ? move(original, p[0] - start[0], p[1] - start[1])
          : resize(original, handle, p, event.shiftKey),
      );
    } else if (mode === "erase") {
      if (distance(p, drag.last) * scale < 4) return;
      erase(p);
      drag.last = p;
    } else if (mode === "brush") {
      const points = current().points;
      const length = distance(points.at(-1), p);
      if (!length || (!final && length * scale < 1)) return;
      if (points.length >= drag.limit) {
        drag.full = true;
        return;
      }
      points.push(p);
    } else {
      current().points[1] = event.shiftKey ? constrain(start, p, mode === "line") : p;
    }
    draw();
  }
  canvas.onpointermove = (event) => update(event, false);
  canvas.onpointerup = (event) => {
    if (drag?.pinch?.has(event.pointerId)) return cancelDrag();
    if (drag?.id !== event.pointerId) return;
    update(event, true);
    const { mode, before, full } = drag;
    drag = null;
    if (mode === "polygon") return addCorner(position(event), event.pointerType === "touch", event.shiftKey);
    if (mode === "brush") selected = -1;
    if (mode !== "pan" && mode !== "reshape" && current() && current().kind !== "brush") {
      const [x, y, x2, y2] = bounds(current());
      if (current().kind === "line" ? x === x2 && y === y2 : x === x2 || y === y2) return restore(before);
      tool = "select";
    }
    commit(before);
    if (full) message("Stroke limit reached: release and start another stroke or remove some shapes.");
  };

  function cancelDrag() {
    const { before, id, pinch } = drag;
    drag = null;
    if (pinch) return pinch.end();
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    restore(before);
  }
  canvas.onlostpointercapture = canvas.onpointercancel = (event) => {
    if (drag?.id === event.pointerId || drag?.pinch?.has(event.pointerId)) cancelDrag();
  };

  const [w, h] = dimensions.querySelectorAll("input");
  const invalid = dimensions.querySelector("[role=alert]");
  w.max = h.max = imageEdge;
  size.onclick = () => {
    w.value = image.width;
    h.value = image.height;
    invalid.textContent = "";
    dimensions.showModal();
    w.select();
  };
  function resizeImage() {
    if (!w.reportValidity() || !h.reportValidity()) return;
    const width = w.valueAsNumber;
    const height = h.valueAsNumber;
    if (width * height > imageArea) {
      invalid.textContent = "Image is too large: use at most 16,777,216 pixels.";
      return;
    }
    dimensions.close();
    if (width === image.width && height === image.height) return;
    const before = snapshot();
    const sx = width / image.width;
    const sy = height / image.height;
    const shapes = image.shapes.map((shape) => ({
      ...transform(shape, (x, y) => point(x * sx, y * sy)),
      width: clamp(round(shape.width * Math.sqrt(sx * sy)), 1, 256),
    }));
    image = { ...image, width, height, shapes };
    magnify(1);
    commit(before);
  }
  dimensions.querySelector("button").onclick = () => dimensions.close();
  dimensions.querySelector(".primary").onclick = resizeImage;
  dimensions.onkeydown = (event) => {
    if (event.key === "Enter" && event.target.matches("input")) {
      event.preventDefault();
      resizeImage();
    }
  };

  function submit(asSvg = false) {
    if (drag || (corners.length && !finishPolygon())) return;
    const title = filename.value.trim();
    if (!title || title.length > 64 || /[\x00-\x1f\\/]/.test(title)) {
      message("Invalid image name: use up to 64 characters without slashes or control characters.");
      filename.focus();
      return;
    }
    if (!image.shapes.length && !base && !source) {
      message("The drawing is empty: draw something before saving.");
      return;
    }
    try {
      if (asSvg) {
        downloadSvg(title, image);
        return;
      }
      const output = el("canvas");
      output.width = image.width;
      output.height = image.height;
      paint(output.getContext("2d"), image, base);
      save({ name: title, source: image, canvas: output });
      dialog.close();
    } catch (err) {
      message(err.message || String(err));
    }
  }

  function close() {
    if (drag) cancelDrag();
    else if (corners.length) cancelPolygon();
    else if (dirty()) discard.showModal();
    else dialog.close();
  }
  discard.querySelector("button").onclick = () => discard.close();
  discard.querySelector(".danger").onclick = () => {
    discard.close();
    dialog.close();
  };
  dialog.oncancel = (event) => {
    event.preventDefault();
    close();
  };
  function unload(event) {
    if (dirty()) {
      event.preventDefault();
      event.returnValue = true;
    }
  }

  dialog.onkeydown = (event) => {
    event.stopPropagation();
    const key = event.key.toLowerCase();
    const command = event.ctrlKey || event.metaKey;
    if (command && key === "s") {
      event.preventDefault();
      if (drag || dimensions.open || discard.open) return;
      if (event.target === width || event.target === hex) event.target.blur();
      submit();
      return;
    }
    if (drag || dimensions.open || discard.open || event.altKey) return;
    if ((event.target === width || event.target === hex) && key === "enter") {
      event.preventDefault();
      canvas.focus();
      return;
    }
    if (event.target.matches("input")) return;
    if (command) {
      if (key === "z" && !event.shiftKey) history(undo, redo);
      else if (key === "y" || key === "z") history(redo, undo);
      else if (key === "d") duplicate();
      else if (key === "0") magnify(1);
      else return;
    } else if (key === "enter" && corners.length && event.target === canvas) finishPolygon();
    else if (key === "delete" || key === "backspace") {
      if (corners.length) history(undo, redo);
      else remove();
    }
    else if (key === "+" || key === "=") magnify(zoom * 1.5);
    else if (key === "-") magnify(zoom / 1.5);
    else if (key.startsWith("arrow") && current()) {
      const step = event.shiftKey ? 10 : 1;
      const dx = key === "arrowleft" ? -step : key === "arrowright" ? step : 0;
      const dy = key === "arrowup" ? -step : key === "arrowdown" ? step : 0;
      replace(move(current(), dx, dy));
    } else if (
      key === "enter" &&
      event.target === canvas &&
      ["rect", "ellipse", "line", "brush"].includes(tool)
    ) {
      if (!fits(2)) return;
      const before = snapshot();
      start(tool, point(image.width / 4, image.height / 4));
      current().points[1] = point(image.width * 0.75, image.height * 0.75);
      tool = "select";
      commit(before);
    } else {
      const id = Object.keys(tools).find((id) => tools[id][2].toLowerCase() === key);
      if (!id) return;
      choose(id);
    }
    event.preventDefault();
  };

  const observer = new ResizeObserver(() => {
    layout();
    list.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
  });
  window.addEventListener("beforeunload", unload);
  dialog.onclose = () => {
    observer.disconnect();
    window.removeEventListener("beforeunload", unload);
    dialog.remove();
  };
  document.body.append(dialog);
  dialog.showModal();
  observer.observe(viewport);
  layout();
  refresh();
}
