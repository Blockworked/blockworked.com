// Editable source travels with the baked pixels or geometry in the same library entry.
function check(ok) {
  if (!ok) throw Error("Invalid editable artwork: reopen a saved copy or import the rendered file.");
}
function fields(value, keys) {
  check(value && Object.getPrototypeOf(value) === Object.prototype &&
    keys.length === Object.keys(value).length && keys.every((key) => Object.hasOwn(value, key)));
}
const range = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
const color = (s) => typeof s === "string" && /^#[0-9a-f]{6}$/i.test(s);
const tuple = (v, count, min, max) => Array.isArray(v) && v.length === count && v.every((n) => range(n, min, max));

export function validateDrawing({ drawing, width, height }) {
  const keys = ["version", "width", "height", "shapes"];
  if (drawing && Object.hasOwn(drawing, "background")) {
    keys.push("background");
    const url = drawing.background;
    const prefix = "data:image/png;base64,";
    check(typeof url === "string" && url.length <= 3 * 1024 * 1024 && url.startsWith(prefix));
    const encoded = url.slice(prefix.length);
    check(encoded.length >= 44 && encoded.length % 4 === 0 && /^[a-z0-9+/]+={0,2}$/i.test(encoded));
    const png = atob(encoded.slice(0, 32));
    check(png.startsWith("\x89PNG\r\n\x1a\n\0\0\0\rIHDR"));
    const view = new DataView(Uint8Array.from(png, (c) => c.charCodeAt(0)).buffer);
    check(view.getUint32(16) === width && view.getUint32(20) === height);
  }
  fields(drawing, keys);
  check(drawing.version === 1 && drawing.width === width && drawing.height === height);
  check(Array.isArray(drawing.shapes) && drawing.shapes.length <= 512);
  let total = 0;
  for (const shape of drawing.shapes) {
    fields(shape, ["kind", "points", "fill", "stroke", "width", "opacity"]);
    const { kind, points, fill, stroke } = shape;
    check(["brush", "line", "rect", "ellipse", "polygon"].includes(kind));
    check((stroke === null || color(stroke)) && (fill === null || color(fill)) && (stroke || fill));
    if (kind === "brush" || kind === "line") check(stroke && !fill);
    check(range(shape.width, 1, 256) && range(shape.opacity, 0.01, 1));
    check(Array.isArray(points));
    if (kind === "brush") check(range(points.length, 1, 8192));
    else if (kind === "polygon") check(range(points.length, 3, 512));
    else check(points.length === 2);
    total += points.length;
    check(total <= 32768 && points.every((p) => tuple(p, 2, -65536, 65536)));
  }
}

export function validateModelSource(source) {
  fields(source, ["version", "parts"]);
  check(source.version === 1 && Array.isArray(source.parts) && range(source.parts.length, 1, 32));
  for (const part of source.parts) {
    fields(part, ["kind", "color", "position", "size", "rotation"]);
    check(["box", "sphere", "cylinder", "cone"].includes(part.kind) && color(part.color));
    check(tuple(part.position, 3, -100, 100) && tuple(part.size, 3, 0.01, 100) &&
      tuple(part.rotation, 3, -360, 360));
  }
}
