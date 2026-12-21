import { encode } from "fast-png";

const width = 960,
  height = 540;
const rgb = (hex) =>
  hex
    .slice(1)
    .match(/../g)
    .map((pair) => parseInt(pair, 16));

// Rasterize the same bounded, flat-color shapes as the gallery. Each convex
// shape covers one span per row, even for actors far outside the viewport.
export function coverPng(cover) {
  const { background, shapes, polygons = [] } = JSON.parse(cover);
  const data = new Uint16Array(width * height);
  const palette = [rgb(background)];
  const left = new Int32Array(height),
    right = new Int32Array(height);
  for (const [x, y, w, h, angle, kind, color] of shapes) {
    const a = (-angle * Math.PI) / 180;
    const c = Math.cos(a),
      s = Math.sin(a);
    const point = (u, v) => [width / 2 + x + c * u - s * v, height / 2 - y + s * u + c * v];
    const corners =
      kind === "Circle"
        ? Array.from({ length: 96 }, (_, i) =>
            point((w / 2) * Math.cos((i * Math.PI) / 48), (h / 2) * Math.sin((i * Math.PI) / 48)),
          )
        : [point(-w / 2, -h / 2), point(w / 2, -h / 2), point(w / 2, h / 2), point(-w / 2, h / 2)];
    paint(corners, color);
  }
  for (const [points, fill] of polygons)
    paint(
      points.map(([x, y]) => [width / 2 + x, height / 2 + y]),
      fill,
    );
  function paint(corners, color) {
    left.fill(width);
    right.fill(0);
    let from = corners.at(-1);
    for (const to of corners) {
      const [[x0, y0], [x1, y1]] = from[1] < to[1] ? [from, to] : [to, from];
      from = to;
      for (let row = Math.max(0, Math.ceil(y0 - 0.5)); row < height && row + 0.5 < y1; row++) {
        const edge = Math.ceil(x0 + ((row + 0.5 - y0) * (x1 - x0)) / (y1 - y0) - 0.5);
        const col = Math.max(0, Math.min(width, edge));
        left[row] = Math.min(left[row], col);
        right[row] = Math.max(right[row], col);
      }
    }
    const index = palette.push(rgb(color)) - 1;
    for (let row = 0; row < height; row++) {
      if (left[row] < right[row]) data.fill(index, row * width + left[row], row * width + right[row]);
    }
  }
  if (palette.length <= 256)
    return encode({ width, height, channels: 1, depth: 8, palette, data: new Uint8Array(data) });
  const pixels = new Uint8Array(data.length * 3);
  for (let i = 0; i < data.length; i++) pixels.set(palette[data[i]], i * 3);
  return encode({ width, height, channels: 3, depth: 8, data: pixels });
}

function escape(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

// Chat clients read the initial HTML without starting JavaScript or the VM.
export function previewHtml(response, origin, source, item) {
  const title = item?.title || "Blockloom Community";
  const description = item
    ? [item.author && "By " + item.author, item.description].filter(Boolean).join(". ") || "Play on Blockloom"
    : "Discover games and apps made with Blockloom.";
  const url = item ? origin + "/?" + source + "=" + item.id : origin + "/";
  const image = item ? origin + "/preview/" + source + "/" + item.id + ".png" : origin + "/logo.png";
  const hosted = item?.object_key?.startsWith("builds/");
  const fields = {
    "og:type": "website",
    "og:site_name": "Blockloom",
    "og:url": url,
    "og:title": title,
    "og:description": description,
    "og:image": image,
    "og:image:type": "image/png",
    "og:image:width": hosted ? 640 : item ? width : 256,
    "og:image:height": hosted ? 360 : item ? height : 256,
    "og:image:alt": hosted ? title : item ? "Opening scene of " + title : "Blockloom",
    "twitter:card": item ? "summary_large_image" : "summary",
    "twitter:image": image,
    "twitter:title": title,
    "twitter:description": description,
    description,
  };
  const tags = Object.entries(fields)
    .map(
      ([key, value]) =>
        `<meta ${key.startsWith("og:") ? "property" : "name"}="${key}" content="${escape(String(value))}">`,
    )
    .join("\n");
  const page = new HTMLRewriter()
    .on("title", {
      element(tag) {
        tag.before(tags, { html: true });
        if (item) tag.setInnerContent(title + " - Blockloom");
      },
    })
    .transform(response);
  page.headers.delete("etag");
  page.headers.set("Cache-Control", "no-store");
  return page;
}
