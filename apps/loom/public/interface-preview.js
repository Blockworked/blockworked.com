// A passive projection of the authored scene. No controls, bindings or actions
// run here. Only text, bounded dimensions and hex colors enter the DOM.
const containers = new Set([
  "Panel",
  "Canvas",
  "VerticalBox",
  "HorizontalBox",
  "Grid",
  "WrapBox",
  "SizeBox",
  "List",
]);
const themes = {
  Dark: {
    text: "#edf2fa",
    panel: "#121721e0",
    button: "#293347f2",
    input: "#0a0d14f2",
    accent: "#5c99f0",
    track: "#596173",
  },
  Light: {
    text: "#141a24",
    panel: "#f0f5fcf0",
    button: "#d1dbeafa",
    input: "#fff",
    accent: "#1a61c7",
    track: "#a6b0c2",
  },
  HighContrast: {
    text: "#fff",
    panel: "#000",
    button: "#1f1f1f",
    input: "#000",
    accent: "#ffd900",
    track: "#fff",
  },
};
function color(value, fallback) {
  return typeof value === "string" && /^#[\da-f]{6}([\da-f]{2})?$/i.test(value) ? value : fallback;
}
function finite(value, fallback = 0) {
  return Number.isFinite(value) ? Math.max(-1e6, Math.min(1e6, value)) : fallback;
}
const unit = (n) => `calc(var(--ui-unit) * ${finite(n)})`;
const physical = (n) => `calc(${Math.max(0, finite(n))}px * var(--device-scale, 1))`;

function part(parent, style, text) {
  const box = parent.ownerDocument.createElement("div");
  Object.assign(box.style, { boxSizing: "border-box", minWidth: "0", flex: "none" }, style);
  if (typeof text === "string") box.textContent = text;
  parent.append(box);
  return box;
}

function contents(box, widget, palette) {
  const { kind, content, range, value } = widget.element;
  const label = (text) =>
    part(
      box,
      {
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: "ellipsis",
        maxWidth: "100%",
        flexShrink: "1",
      },
      text,
    );
  if (containers.has(kind)) {
    if (content) label(content);
    return;
  }
  if (kind === "Spacer" || kind === "Image") return;
  if (["Progress", "RadialProgress", "Slider", "Scrollbar"].includes(kind)) {
    const [low, high] = range || [0, 100];
    const fraction = high > low ? (finite(value?.value) - low) / (high - low) : 0;
    const amount = Math.min(1, Math.max(0, finite(fraction))) * 100 + "%";
    if (kind === "RadialProgress") {
      part(box, {
        height: "100%",
        maxWidth: "100%",
        aspectRatio: "1",
        borderRadius: "50%",
        background: `conic-gradient(${palette.accent} ${amount}, ${palette.track} 0)`,
        maskImage: "radial-gradient(transparent 48%, black 50%)",
      });
      return;
    }
    const bar = part(box, {
      width: "92%",
      height: unit(6),
      borderRadius: unit(3),
      backgroundColor: palette.track,
      position: "relative",
    });
    part(bar, { width: amount, height: "100%", borderRadius: "inherit", backgroundColor: palette.accent });
    if (kind !== "Progress")
      part(bar, {
        position: "absolute",
        left: amount,
        top: "50%",
        transform: "translate(-50%, -50%)",
        width: unit(14),
        height: unit(14),
        borderRadius: "50%",
        backgroundColor: palette.accent,
      });
    return;
  }
  if (kind === "Toggle") {
    const on = value?.value === true;
    const track = part(box, {
      width: unit(30),
      height: unit(16),
      borderRadius: unit(8),
      backgroundColor: on ? palette.accent : palette.track,
      padding: unit(2),
    });
    part(track, {
      width: unit(12),
      height: unit(12),
      borderRadius: "50%",
      backgroundColor: palette.input,
      marginLeft: on ? "auto" : "0",
    });
  }
  if (kind === "ListView" || kind === "Tabs" || kind === "Select") {
    const items = Array.isArray(widget.items) ? widget.items.slice(0, 32) : [];
    if (kind === "Select") {
      label(items[0] || content || "Select");
      label("▾");
    } else {
      if (kind === "ListView") box.style.flexDirection = "column";
      for (const text of items) label(text);
    }
    return;
  }
  label(content || (kind === "Input" ? "" : kind));
}

function draw(parent, widget, palette, free) {
  const { kind, anchor, offset, size } = widget.element;
  const normal = widget.style?.normal;
  const layout = widget.layout;
  const group = containers.has(kind);
  const row = ["HorizontalBox", "Grid", "WrapBox"].includes(kind);
  const bg = ["Panel", "List", "ListView", "Tooltip"].includes(kind)
    ? palette.panel
    : ["Button", "Toggle", "Select", "Tabs"].includes(kind)
      ? palette.button
      : kind === "Input"
        ? palette.input
        : "transparent";
  const length = (spec, value, fallback) =>
    Number.isFinite(spec?.Percent)
      ? finite(spec.Percent) + "%"
      : unit(finite(spec?.Px, finite(value, fallback)));
  const box = part(parent, {
    position: free ? "absolute" : "relative",
    display: "flex",
    overflow: "hidden",
    flexDirection: group && !row ? "column" : "row",
    flexWrap: kind === "Grid" || kind === "WrapBox" ? "wrap" : "nowrap",
    gap: unit(finite(layout?.gap, 8)),
    width: length(layout?.width, size?.[0], 100),
    height: length(layout?.height, size?.[1], 32),
    fontSize: `clamp(8px, ${unit(finite(normal?.text_size, 16))}, 128px)`,
    lineHeight: "1.2",
    color: color(normal?.text_color, palette.text),
    backgroundColor: color(normal?.background, bg),
    borderRadius: unit(finite(normal?.radius, 5)),
    alignItems: group ? "stretch" : "center",
    justifyContent: group || kind === "Input" ? "start" : kind === "Select" ? "space-between" : "center",
  });
  if (free) {
    // UiAnchor uses the same fractional point on the parent and on the widget.
    const a = layout?.absolute === true ? "TopLeft" : typeof anchor === "string" ? anchor : "Center";
    const x = a.endsWith("Left") ? 0 : a.endsWith("Right") ? 100 : 50;
    const y = a.startsWith("Top") ? 0 : a.startsWith("Bottom") ? 100 : 50;
    Object.assign(box.style, {
      left: x + "%",
      top: y + "%",
      marginLeft: unit(offset?.[0]),
      marginTop: unit(offset?.[1]),
      transform: `translate(${-x}%, ${-y}%)`,
    });
  }
  if (widget.fx) {
    // Apply the visual offset after anchoring and rotate about the widget's centre.
    const { offset, rotation, opacity } = widget.fx;
    box.style.opacity = String(Math.min(1, Math.max(0, finite(opacity, 1))));
    box.style.transform += ` translate(${unit(offset?.[0])}, ${unit(offset?.[1])}) rotate(${finite(rotation)}deg)`;
  }
  if (Array.isArray(layout?.padding)) {
    const [l, t, r, b] = layout.padding;
    box.style.padding = [t, r, b, l].map(unit).join(" ");
  } else if (["Button", "Input", "Toggle", "Select"].includes(kind)) box.style.paddingInline = unit(8);
  contents(box, widget, palette);
  return box;
}

export function showInterface(container, doc) {
  container.replaceChildren();
  Object.assign(container.style, {
    pointerEvents: "none",
    userSelect: "none",
    overflow: "hidden",
    containerType: "size",
  });
  container.setAttribute("aria-hidden", "true");
  if (!Array.isArray(doc?.widgets) || !doc.widgets.length) return;

  const palette = Object.hasOwn(themes, doc.theme) ? themes[doc.theme] : themes.Dark;
  const [l, t, r, b] = (doc.safe_area || [0, 0, 0, 0]).map(physical);
  const root = part(container, { position: "absolute", inset: [t, r, b, l].join(" ") });
  // Match the runtime's available-viewport scale. CSS resolves the same scene
  // after resizing or rotating a device, without JS measuring or polling it.
  const [w, h] = (doc.reference_size || [960, 720]).map((v) => Math.max(1, finite(v)));
  root.style.setProperty(
    "--ui-unit",
    doc.scale === "ScaleWithSize"
      ? `max(0.01px, min((100cqw - ${l} - ${r}) / ${w}, (100cqh - ${t} - ${b}) / ${h}))`
      : physical(1),
  );

  const children = new Map();
  const ids = new Set();
  for (const widget of doc.widgets.slice(0, 256)) {
    const e = widget?.element;
    if (!e?.id || ids.has(e.id)) continue;
    ids.add(e.id);
    const parent = e.parent || "";
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(widget);
  }
  function drawGroup(parent, id, free, depth) {
    if (depth > 32) return;
    for (const widget of children.get(id) || []) {
      const box = draw(parent, widget, palette, free || widget.layout?.absolute === true);
      const e = widget.element;
      if (containers.has(e.kind)) drawGroup(box, e.id, e.kind === "Canvas", depth + 1);
    }
  }
  drawGroup(root, "", true, 0);
}
