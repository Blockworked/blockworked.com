import { decodeImage } from "./image-codec.js";
import { unpack } from "./model-data.js";

// Draws a game's interface from what Blockloom's UI core laid out: the
// player's paint list on a canvas over the game, and, once someone turns
// it on, a hidden copy of its accessibility tree in the page for screen
// readers. A hidden text field over the focused input takes typing and
// input methods. The core decides everything; this page only paints and
// reports the pointer, the wheel and the keys.

const FONT = "Blockloom UI";
// The site's own face, for the names on touch controls.
const LABEL = 'Atkinson, "Atkinson Hyperlegible Next", sans-serif';
let font,
  fontReady = false;
function loadFont() {
  const label = document.fonts.load(`600 16px ${LABEL}`);
  font ??= new FontFace(FONT, 'url("/fonts/FiraMono-subset.ttf")')
    .load()
    .then((face) => (document.fonts.add(face), label))
    .catch(() => {})
    .finally(() => (fontReady = true));
  return font;
}

// AccessKit's action bits, as the core sets them.
const CLICK = 1,
  DECREMENT = 1 << 6,
  INCREMENT = 1 << 7;
const DISABLED = 1 << 9,
  MODAL = 1 << 6;
const ROLES = {
  button: "button",
  canvas: "img",
  comboBox: "combobox",
  dialog: "dialog",
  group: "group",
  image: "img",
  list: "list",
  listBox: "listbox",
  listBoxOption: "option",
  progressIndicator: "progressbar",
  scrollBar: "scrollbar",
  slider: "slider",
  switch: "switch",
  tabList: "tablist",
  textInput: "textbox",
  tooltip: "tooltip",
  window: "region",
};
const finite = (n) => typeof n === "number" && Number.isFinite(n);
// The browser's own font size over the usual 16px, 1 to 2: someone who
// asked their browser for bigger text gets it in the game's screens too.
// Read once a second, as it rarely changes.
let textRead = -Infinity,
  textSize = 1;
function textScale() {
  const now = performance.now();
  if (now - textRead > 1000) {
    textRead = now;
    const root = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
    textSize = finite(root) ? Math.min(2, Math.max(1, root)) : 1;
  }
  return textSize;
}
const numbers = (v, n) => Array.isArray(v) && v.length === n && v.every(finite);
const text = (v, max = 4096) => (typeof v === "string" ? v.slice(0, max) : "");
const READER = "loom-screen-reader";
function readerWanted() {
  try {
    return localStorage.getItem(READER) === "on";
  } catch {
    return false;
  }
}

// A project's pictures by Library id, each decoded the first time it is drawn.
export function projectPictures(project) {
  const library = project.plugin_resources?.find((r) => r.type_id === "Library")?.payload ?? {};
  const made = new Map();
  function decode({ width, height, pixels }) {
    const bytes =
      pixels[0] === "rgba1" ? decodeImage(pixels, width * height * 4) : unpack(pixels, Uint8Array);
    const picture = document.createElement("canvas");
    picture.width = width;
    picture.height = height;
    picture.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(bytes), width, height), 0, 0);
    return picture;
  }
  return (id) => {
    if (!Object.hasOwn(library, id) || !library[id].pixels) return null;
    if (!made.has(id)) made.set(id, decode(library[id]));
    return made.get(id);
  };
}

// Where each part of a picture goes for a fit: source then target boxes,
// the target from the middle of a w by h box. `scale` is pixels to the unit.
export function pictureParts(fit, [pw, ph], [w, h], scale) {
  if (fit === "Contain") {
    const by = Math.min(w / pw, h / ph);
    return [[0, 0, pw, ph, (-pw * by) / 2, (-ph * by) / 2, pw * by, ph * by]];
  }
  const border = fit?.Sliced?.border;
  if (!numbers(border, 4)) return [[0, 0, pw, ph, -w / 2, -h / 2, w, h]];
  // Corners keep their size, and shrink together when they don't fit.
  const [left, right, top, bottom] = border;
  const by = Math.min(scale, w / Math.max(1, left + right), h / Math.max(1, top + bottom));
  const line = (size, from, to, across) => [
    [0, from, -across / 2, from * by],
    [from, size - from - to, -across / 2 + from * by, across - (from + to) * by],
    [size - to, to, across / 2 - to * by, to * by],
  ];
  return line(ph, top, bottom, h).flatMap(([sy, sh, y, th]) =>
    line(pw, left, right, w)
      .map(([sx, sw, x, tw]) => [sx, sy, sw, sh, x, y, tw, th])
      .filter(([, , sw, , , , tw]) => sw > 0 && sh > 0 && tw > 0 && th > 0),
  );
}

// `layer` covers the game view; the pointer is read where `area` takes it.
// `act` gets each request the screen reader mirror makes, as JSON, and
// `pictures` gives a picture to draw for its Library id.
export function interfaceLayer(layer, area, act, signal, pictures = () => null) {
  loadFont();
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
  const mirror = document.createElement("div");
  mirror.style.cssText = "position:absolute;inset:0;overflow:hidden;opacity:0;pointer-events:none";
  // The mirror costs a page of elements every frame, so, as Flutter does,
  // it waits for someone to ask: a button only a keyboard or a screen
  // reader finds, kept on for later games once pressed.
  let reading = readerWanted(),
    lastTree = null;
  const enable = document.createElement("button");
  enable.type = "button";
  enable.textContent = "Turn on screen reader support";
  enable.style.cssText =
    "position:absolute;left:0;top:0;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0;padding:0;margin:-1px";
  enable.addEventListener(
    "click",
    () => {
      reading = true;
      try {
        localStorage.setItem(READER, "on");
      } catch {}
      enable.remove();
      access(lastTree);
      mirror.querySelector("button,input,[tabindex]")?.focus({ preventScroll: true });
    },
    { signal },
  );
  // Typing goes through a text field the page keeps over the focused input,
  // so phones show their keyboard and input methods compose in place.
  const field = document.createElement("textarea");
  field.setAttribute("aria-hidden", "true");
  field.tabIndex = -1;
  field.autocomplete = "off";
  field.spellcheck = false;
  field.setAttribute("autocapitalize", "off");
  field.style.cssText =
    "position:absolute;left:0;top:0;width:1px;height:1px;opacity:0;padding:0;border:0;margin:0;resize:none;overflow:hidden;color:transparent;background:transparent;caret-color:transparent;pointer-events:none";
  layer.replaceChildren(canvas, mirror, field);
  if (!reading) layer.append(enable);
  const context = canvas.getContext("2d");

  // A press between two frames still reaches the core as one frame held.
  let x = 0,
    y = 0,
    inside = false,
    down = false,
    pressed = false;
  // In the layer's own CSS pixels, should a page scale it.
  function spot(event) {
    const box = layer.getBoundingClientRect();
    return [
      ((event.clientX - box.left) * layer.clientWidth) / (box.width || 1),
      ((event.clientY - box.top) * layer.clientHeight) / (box.height || 1),
    ];
  }
  const within = (x, y) => x >= 0 && y >= 0 && x < layer.clientWidth && y < layer.clientHeight;
  function move(event) {
    [x, y] = spot(event);
    inside = within(x, y);
  }
  // Fingers go to the core apart from the mouse, which sorts out whose each
  // is. A tap stays until one sample has seen it.
  const fingers = new Map();
  let told = true,
    lifted;
  const touched = (event) => event.pointerType === "touch";
  const fingerId = (event) => event.pointerId >>> 0;
  function lift(event) {
    const finger = fingers.get(fingerId(event));
    if (!finger) return;
    if (finger.seen) fingers.delete(fingerId(event));
    else finger.up = true;
    told = false;
  }
  function liftAll() {
    if (!fingers.size) return;
    fingers.clear();
    told = false;
  }
  const options = { signal, passive: true };
  area.addEventListener(
    "pointermove",
    (event) => {
      if (!touched(event)) return move(event);
      const finger = fingers.get(fingerId(event));
      if (finger && !finger.up) finger.at = spot(event);
    },
    options,
  );
  area.addEventListener(
    "pointerdown",
    (event) => {
      let at;
      if (touched(event)) {
        at = spot(event);
        if (within(...at) && fingers.size < 16) fingers.set(fingerId(event), { at });
      } else {
        lifted = undefined;
        move(event);
        at = [x, y];
        if (event.button === 0 && inside) down = pressed = true;
      }
      const [px, py] = at;
      // A phone opens its keyboard only for a focus inside the tap itself,
      // so a tap on an input takes the field now, before the core agrees.
      const input = inputs.find(([ix, iy, iw, ih]) => px >= ix && py >= iy && px <= ix + iw && py <= iy + ih);
      if (input && event.button === 0) place(input, true);
    },
    options,
  );
  // Wheel turns in CSS pixels down, however the device counts them.
  let wheel = 0;
  area.addEventListener(
    "wheel",
    (event) => {
      move(event);
      if (!inside || !finite(event.deltaY)) return;
      const unit = event.deltaMode === 1 ? 24 : event.deltaMode === 2 ? layer.clientHeight || 1 : 1;
      wheel = Math.max(-10000, Math.min(10000, wheel + event.deltaY * unit));
    },
    options,
  );
  window.addEventListener(
    "pointerup",
    (event) => {
      if (touched(event)) {
        lifted = fingerId(event);
        lift(event);
      } else if (event.button === 0) down = false;
    },
    options,
  );
  window.addEventListener(
    "pointercancel",
    (event) => {
      if (touched(event)) lift(event);
      else down = false;
    },
    options,
  );
  window.addEventListener("blur", liftAll, options);
  // Leaving the game for the page around it lets go, as its keys do.
  area.addEventListener("focusout", (event) => area.contains(event.relatedTarget) || liftAll(), options);
  document.addEventListener("visibilitychange", () => document.hidden && liftAll(), options);
  area.addEventListener(
    "pointerleave",
    (event) => {
      if (!touched(event) && !(event.pointerType === "mouse" && down)) inside = false;
    },
    options,
  );

  // Edits for the focused input since the last frame, as the core reads them.
  let edits = [],
    typing = null,
    composing = false,
    before = null;
  // Where the screen's text inputs are, in CSS pixels, for a tap's focus.
  let inputs = [];
  const edit = (...e) => edits.length < 256 && edits.push(e);
  function place([ix, iy, iw, ih], take) {
    field.style.left = `${ix}px`;
    field.style.top = `${iy}px`;
    field.style.width = `${Math.max(1, iw)}px`;
    field.style.height = `${Math.max(1, ih)}px`;
    field.style.fontSize = `${Math.max(1, ih * 0.5)}px`;
    if (take && document.activeElement !== field && !mirror.contains(document.activeElement)) {
      before ??= document.activeElement;
      field.focus({ preventScroll: true });
    }
  }
  function letGo() {
    if (document.activeElement !== field) return;
    const back = before;
    before = null;
    if (back?.isConnected && back !== document.body) back.focus({ preventScroll: true });
    else field.blur();
  }
  field.addEventListener(
    "keydown",
    (event) => {
      // The game hears none of what is typed into its interface.
      event.stopPropagation();
      if (composing || event.isComposing) return;
      const shift = event.shiftKey;
      const command = event.ctrlKey || event.metaKey;
      let handled = true;
      if (event.key === "Escape" || event.key === "Enter") edit("release");
      else if (event.key === "Backspace") edit("backspace");
      else if (event.key === "Delete") edit("delete");
      else if (event.key === "ArrowLeft") edit("step", -1, shift);
      else if (event.key === "ArrowRight") edit("step", 1, shift);
      else if (event.key === "Home") edit("home", shift);
      else if (event.key === "End") edit("end", shift);
      else if (command && event.key.toLowerCase() === "a") edit("selectAll");
      else if (event.key === "Tab") edit("release");
      else handled = false;
      if (handled) event.preventDefault();
    },
    { signal },
  );
  field.addEventListener(
    "beforeinput",
    (event) => {
      if (event.isComposing || event.inputType === "insertCompositionText") return;
      if ((event.inputType === "insertText" || event.inputType === "insertFromPaste" || event.inputType === "insertReplacementText") && typeof event.data === "string") {
        edit("insert", event.data.slice(0, 4096));
      } else if (event.inputType === "insertFromPaste" || event.inputType === "insertFromDrop") {
        const pasted = event.dataTransfer?.getData("text/plain");
        if (pasted) edit("insert", pasted.slice(0, 4096));
      } else if (event.inputType === "deleteContentBackward") edit("backspace");
      else if (event.inputType === "deleteContentForward") edit("delete");
      else if (event.inputType === "insertLineBreak" || event.inputType === "insertParagraph") edit("release");
      event.preventDefault();
    },
    { signal },
  );
  field.addEventListener("compositionstart", () => (composing = true), { signal });
  field.addEventListener("compositionupdate", (event) => edit("preedit", text(event.data)), { signal });
  field.addEventListener(
    "compositionend",
    (event) => {
      composing = false;
      edit("commit", text(event.data));
      field.value = "";
    },
    { signal },
  );
  // Leaving the field some other way hands the keyboard back too.
  field.addEventListener(
    "blur",
    () => {
      if (typing) edit("release");
      composing = false;
      field.value = "";
    },
    { signal },
  );

  const nodes = new Map();
  let scale = 1,
    latest = null;
  function request(action, id, data) {
    act(JSON.stringify(data === undefined ? { action, targetNode: id } : { action, targetNode: id, data }));
  }
  function element(id, role) {
    const tag = role === "button" || role === "switch" ? "button" : role === "textInput" ? "input" : role === "slider" ? "input" : "div";
    let el = nodes.get(id);
    if (el?.localName === tag && el.dataset.role === role) return el;
    el = document.createElement(tag);
    el.dataset.role = role;
    if (tag === "button") el.type = "button";
    if (role === "slider") el.type = "range";
    if (tag === "button") el.addEventListener("click", () => request("click", id));
    if (role === "textInput") el.addEventListener("change", () => request("setValue", id, { value: el.value.slice(0, 4096) }));
    if (role === "slider")
      el.addEventListener("input", () => {
        const value = Number(el.value);
        if (Number.isFinite(value)) request("setValue", id, { numericValue: value });
      });
    el.addEventListener("focus", () => request("focus", id));
    nodes.set(id, el);
    return el;
  }
  function access(tree) {
    if (!tree || !Array.isArray(tree.nodes) || tree.nodes.length > 4096) return;
    lastTree = tree;
    const parsed = new Map();
    const found = [];
    for (const pair of tree.nodes) {
      if (!Array.isArray(pair) || typeof pair[0] !== "string" || !pair[1] || typeof pair[1] !== "object") continue;
      parsed.set(pair[0], pair[1]);
      const b = pair[1].properties?.bounds;
      if (pair[1].role === "textInput" && !(pair[1].flags & DISABLED) && b && [b.x0, b.y0, b.x1, b.y1].every(finite) && found.length < 64)
        found.push([b.x0 / scale, b.y0 / scale, (b.x1 - b.x0) / scale, (b.y1 - b.y0) / scale]);
    }
    inputs = found;
    if (!reading) return;
    const seen = new Set();
    function build(id, parent, depth) {
      const node = parsed.get(id);
      if (!node || seen.has(id) || depth > 64) return;
      seen.add(id);
      const role = typeof node.role === "string" ? node.role : "genericContainer";
      const props = node.properties && typeof node.properties === "object" ? node.properties : {};
      const el = element(id, role);
      const aria = ROLES[role];
      if (aria && el.localName === "div") el.setAttribute("role", aria);
      const label = text(props.label) || (role === "label" ? text(props.value) : "") || text(props.description);
      if (label) el.setAttribute("aria-label", label);
      else el.removeAttribute("aria-label");
      if (role === "label" && label) el.textContent = label;
      const flags = finite(node.flags) ? node.flags : 0;
      el.toggleAttribute("disabled", !!(flags & DISABLED) && el.localName !== "div");
      el.setAttribute("aria-disabled", String(!!(flags & DISABLED)));
      if (flags & MODAL) el.setAttribute("aria-modal", "true");
      if (props.toggled !== undefined) el.setAttribute("aria-checked", String(props.toggled === "true" || props.toggled === true));
      if (typeof props.expanded === "boolean") el.setAttribute("aria-expanded", String(props.expanded));
      if (role === "textInput") {
        if (document.activeElement !== el) el.value = text(props.value);
        el.placeholder = text(props.placeholder, 200);
      }
      if (role === "slider" || role === "progressIndicator") {
        const [min, max, value, step] = [props.minNumericValue, props.maxNumericValue, props.numericValue, props.numericValueStep];
        if (el.localName === "input") {
          if (finite(min)) el.min = min;
          if (finite(max)) el.max = max;
          el.step = finite(step) && step > 0 ? step : "any";
          if (finite(value) && document.activeElement !== el) el.value = value;
        } else if (finite(value)) el.setAttribute("aria-valuenow", value);
      }
      const actions = finite(node.actions) ? node.actions : 0;
      if (el.localName === "div") {
        if (actions & CLICK) el.tabIndex = 0;
        else el.removeAttribute("tabindex");
        el.onclick = actions & CLICK ? () => request("click", id) : null;
        el.onkeydown =
          actions & (INCREMENT | DECREMENT)
            ? (event) => {
                if (event.key === "ArrowUp" || event.key === "ArrowRight") request("increment", id);
                if (event.key === "ArrowDown" || event.key === "ArrowLeft") request("decrement", id);
              }
            : null;
      }
      const b = props.bounds;
      if (b && [b.x0, b.y0, b.x1, b.y1].every(finite)) {
        el.style.cssText = `position:absolute;left:${b.x0 / scale}px;top:${b.y0 / scale}px;width:${(b.x1 - b.x0) / scale}px;height:${(b.y1 - b.y0) / scale}px;margin:0;padding:0`;
      }
      parent.append(el);
      const children = Array.isArray(props.children) ? props.children : [];
      for (const child of children) if (typeof child === "string") build(child, el.localName === "div" ? el : parent, depth + 1);
    }
    const root = tree.tree && typeof tree.tree.root === "string" ? tree.tree.root : tree.nodes[0]?.[0];
    const keep = document.createDocumentFragment();
    build(root, keep, 0);
    for (const [id, el] of nodes) if (!seen.has(id)) nodes.delete(id);
    const focused = mirror.contains(document.activeElement);
    mirror.replaceChildren(keep);
    if (focused && typeof tree.focus === "string") nodes.get(tree.focus)?.focus({ preventScroll: true });
  }

  // The core only ever tints a picture by how solid it is.
  function image(ctx, picture, fit, [w, h], tint) {
    const solid = Number(/,\s*([\d.]+)\)$/.exec(text(tint, 64))?.[1] ?? 1);
    ctx.globalAlpha = finite(solid) ? Math.min(1, solid) : 1;
    if (fit === "Tiled") {
      ctx.save();
      ctx.translate(-w / 2, -h / 2);
      ctx.scale(scale, scale);
      ctx.fillStyle = ctx.createPattern(picture, "repeat");
      ctx.fillRect(0, 0, w / scale, h / scale);
      ctx.restore();
    } else
      for (const part of pictureParts(fit, [picture.width, picture.height], [w, h], scale))
        ctx.drawImage(picture, ...part);
    ctx.globalAlpha = 1;
  }

  function paint(items) {
    const ctx = context;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    let clips = 0;
    for (const item of items) {
      if (!Array.isArray(item)) continue;
      const [kind, t, size] = item;
      if (kind === "c" && numbers(t, 4)) {
        const [cx, cy, cw, ch] = t;
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.beginPath();
        const far = 1e6;
        ctx.rect(item[2] ? cx : -far, item[3] ? cy : -far, item[2] ? cw : 2 * far, item[3] ? ch : 2 * far);
        ctx.clip();
        clips++;
        continue;
      }
      if (kind === "u") {
        if (clips) {
          ctx.restore();
          clips--;
        }
        continue;
      }
      if (!numbers(t, 6) || !numbers(size, 2)) continue;
      const [w, h] = size;
      ctx.setTransform(t[0], t[1], t[2], t[3], t[4], t[5]);
      if (kind === "r") {
        const [, , , fill, radius, border, line, shadow] = item;
        const r = finite(radius) ? Math.max(0, Math.min(radius, w / 2, h / 2)) : 0;
        ctx.save();
        if (Array.isArray(shadow) && numbers(shadow.slice(1), 3)) {
          ctx.shadowColor = text(shadow[0], 64);
          ctx.shadowOffsetX = shadow[1];
          ctx.shadowOffsetY = shadow[2];
          ctx.shadowBlur = shadow[3];
        }
        ctx.beginPath();
        ctx.roundRect(-w / 2, -h / 2, w, h, r);
        ctx.fillStyle = text(fill, 64);
        ctx.fill();
        ctx.restore();
        if (finite(border) && border > 0) {
          const half = border / 2;
          ctx.beginPath();
          ctx.roundRect(-w / 2 + half, -h / 2 + half, Math.max(0, w - border), Math.max(0, h - border), Math.max(0, r - half));
          ctx.lineWidth = border;
          ctx.strokeStyle = text(line, 64);
          ctx.stroke();
        }
      } else if (kind === "i") {
        const picture = pictures(text(item[3]));
        if (picture) image(ctx, picture, item[5], [w, h], item[4]);
        else {
          // One that didn't travel with the game: its tint marks the place.
          ctx.fillStyle = text(item[4], 64);
          ctx.globalAlpha = 0.35;
          ctx.fillRect(-w / 2, -h / 2, w, h);
          ctx.globalAlpha = 1;
        }
      } else if (kind === "l") {
        const [, , , label, px, color] = item;
        if (!finite(px)) continue;
        ctx.font = `600 ${px}px ${LABEL}`;
        ctx.fillStyle = text(color, 64);
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(text(label, 200), 0, 0, w * 0.92);
        ctx.textAlign = "start";
        ctx.textBaseline = "alphabetic";
      } else if (kind === "t" && Array.isArray(item[3]) && Array.isArray(item[4])) {
        const looks = item[4];
        for (const seg of item[3]) {
          if (!Array.isArray(seg) || typeof seg[0] !== "string" || !numbers(seg.slice(2), 3)) continue;
          const look = Array.isArray(looks[seg[1]]) ? looks[seg[1]] : ["rgba(255,255,255,1)", false, false];
          ctx.font = `${look[2] ? "italic " : ""}${look[1] ? "bold " : ""}${seg[4]}px "${FONT}", monospace`;
          ctx.fillStyle = text(look[0], 64);
          ctx.fillText(seg[0].slice(0, 4096), -w / 2 + seg[2], -h / 2 + seg[3]);
        }
      }
    }
    while (clips--) ctx.restore();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  return {
    // The game's view in CSS pixels, with the device pixel ratio and how
    // much bigger the person wants text.
    viewport() {
      return [layer.clientWidth, layer.clientHeight, devicePixelRatio || 1, textScale()];
    },
    // `[x, y, down, inside]` in CSS pixels over the view.
    pointer() {
      const held = down || pressed;
      pressed = false;
      return [x, y, held, inside];
    },
    // The fingers down as JSON `[[id, x, y], ...]` in CSS pixels over the
    // view, or null when there are none and the core knows.
    fingers() {
      if (!fingers.size && told) return null;
      const down = [];
      for (const [id, finger] of fingers) {
        down.push([id, ...finger.at]);
        finger.seen = true;
        if (finger.up) fingers.delete(id);
      }
      told = !down.length;
      return JSON.stringify(down);
    },
    // Which finger made a click, or undefined for the mouse. A browser may
    // send a plain mouse event for it, just after the finger lifts.
    clicker(event) {
      if (event.pointerType) return touched(event) ? fingerId(event) : undefined;
      return lifted;
    },
    // CSS pixels of wheel down since the last frame.
    wheel() {
      const dy = wheel;
      wheel = 0;
      return dy;
    },
    // The focused input's edits since the last frame, as JSON, or null.
    edits() {
      if (!edits.length) return null;
      const out = JSON.stringify(edits);
      edits = [];
      return out;
    },
    // A frame's `{scale, items, access, typing}` from the core, as JSON. Answers
    // false for anything that isn't one.
    draw(json) {
      if (typeof json !== "string" || json.length > 1024 * 1024) return false;
      let frame;
      try {
        frame = JSON.parse(json);
      } catch {
        return false;
      }
      if (!frame || typeof frame !== "object" || Array.isArray(frame) || !Array.isArray(frame.items ?? [])) return false;
      scale = finite(frame.scale) && frame.scale > 0 ? frame.scale : devicePixelRatio || 1;
      const [w, h] = [layer.clientWidth, layer.clientHeight].map((n) => Math.max(1, Math.round(n * scale)));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      paint(frame.items ?? []);
      access(frame.access);
      typing = numbers(frame.typing, 4) ? frame.typing : null;
      if (typing) place(typing, true);
      else letGo();
      // The first frames may beat the font; draw the latest again once it loads.
      if (!fontReady) {
        latest = frame.items ?? [];
        font.then(() => {
          if (!signal?.aborted && latest) paint(latest);
          latest = null;
        });
      }
      return true;
    },
    clear() {
      latest = null;
      liftAll();
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, canvas.width, canvas.height);
      nodes.clear();
      mirror.replaceChildren();
      lastTree = null;
      inputs = [];
      edits = [];
      wheel = 0;
      typing = null;
      letGo();
    },
  };
}
