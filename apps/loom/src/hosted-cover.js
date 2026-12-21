import { encode } from "fast-png";

// Keep a game's artwork with the build, separate from the immutable pack and listing.
export const artwork = (key) => key + "/cover.png";

export async function readArtwork(env, key) {
  const image = await env.PROJECTS.get(artwork(key));
  if (image)
    return new Response(image.body, {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
}

// Only accept fixed-size pixels. No creator-supplied image headers or metadata.
export async function saveArtwork(env, key, pixels, fail) {
  const width = 640,
    height = 360;
  if (typeof pixels !== "string" || pixels.length !== width * height * 4)
    fail(422, "Invalid thumbnail. Capture a new frame.");
  let data;
  try {
    data = Uint8Array.fromBase64(pixels);
  } catch {}
  if (data?.length !== width * height * 3) fail(422, "Invalid thumbnail. Capture a new frame.");
  await env.PROJECTS.put(artwork(key), encode({ width, height, channels: 3, depth: 8, data }));
}

// A different pixel landscape for each project until its creator chooses a frame.
export function defaultArtwork(id) {
  let seed = parseInt(id.slice(0, 8), 16);
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const [background, ...layers] = [
    ["#ffa878", "#fff1b3", "#d96960", "#823e59", "#382a4e"],
    ["#96d9ea", "#fff3bd", "#61aaa6", "#287b77", "#173d51"],
    ["#9da4e3", "#ffe1cc", "#7878b5", "#544581", "#292545"],
  ][Math.floor(random() * 3)];
  const shapes = [[random() * 540 - 270, 155, 132, 132, 0, "Circle", layers.shift()]];
  for (const [i, color] of layers.entries()) {
    let y = 120;
    for (let x = -460; x < 480; x += 40) {
      y = Math.max(40, Math.min(215, y + Math.round(random() * 4 - 2) * 20));
      const h = y + 175 - i * 106;
      shapes.push([x, h / 2 - 270, 41, h, 0, "Box", color]);
    }
  }
  return JSON.stringify({ background, shapes });
}
