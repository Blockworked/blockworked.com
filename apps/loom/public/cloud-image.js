import { decodeCloud, paintedClouds, side } from "./cloud-data.js";
import { unpack } from "./model-data.js";

const smooth = (x) => x * x * x * (x * (x * 6 - 15) + 10);
const clamp = (x) => Math.max(0, Math.min(1, x));

// Tileable FBM from core/cloud_layers.rs, also used in the isolated player.
// Reuse each row of gradients until the texels cross a new cell boundary.
function bake({ seed, scale, octaves }) {
  const sum = new Float32Array(side * side);
  const v = new Float32Array(side),
    weight = new Float32Array(side);
  const index = new Uint16Array(side);
  for (let o = 0; o < octaves; o++) {
    const period = scale << o;
    if (period % (side * 2) === 0) break;
    const amp = 0.5 ** o;
    const stride = Math.min(period, side * 2);
    let first = new Float32Array(4 * side),
      second = new Float32Array(4 * side);
    function row(out, y) {
      const salt = Math.imul(y % period, 0xd8163841) + Math.imul(seed + o * 101, 0xcb1ab31f);
      for (let k = 0; k < stride; k++) {
        const x = period <= side * 2 ? k : index[k >> 1] + (k & 1);
        let h = (Math.imul(x % period, 0x8da6b343) + salt) >>> 0;
        h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
        h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
        const angle = ((h ^ (h >>> 15)) >>> 8) * ((2 * Math.PI) / 16777216);
        out[k * 2] = Math.cos(angle);
        out[k * 2 + 1] = Math.sin(angle);
      }
    }
    for (let i = 0; i < side; i++) {
      const p = ((i + 0.5) * period) / side;
      index[i] = Math.floor(p);
      v[i] = p - index[i];
      weight[i] = smooth(v[i]);
    }
    let cell = -2;
    for (let y = 0; y < side; y++) {
      if (index[y] !== cell) {
        if (index[y] === cell + 1) [first, second] = [second, first];
        else row(first, index[y]);
        cell = index[y];
        row(second, cell + 1);
      }
      for (let x = 0; x < side; x++) {
        const a = period <= side * 2 ? 2 * index[x] : 4 * x;
        const b = (a + 2) % (stride * 2);
        const u = v[x],
          t = v[y];
        const lo =
          (first[a] * u + first[a + 1] * t) * (1 - weight[x]) +
          (first[b] * (u - 1) + first[b + 1] * t) * weight[x];
        const hi =
          (second[a] * u + second[a + 1] * (t - 1)) * (1 - weight[x]) +
          (second[b] * (u - 1) + second[b + 1] * (t - 1)) * weight[x];
        sum[y * side + x] += amp * (lo + weight[y] * (hi - lo));
      }
    }
  }
  const gain = (2.2 * Math.SQRT1_2) / (2 * (1 - 0.5 ** octaves));
  return Uint8Array.from(sum, (n) => Math.round(255 * clamp(0.5 + n * gain)));
}

function sample(resources, id, size, flow) {
  const source = resources.find((r) => r.type_id === "Library").payload[id];
  const { width, height } = source;
  const rgba = unpack(source.pixels, Uint8Array);
  const data = new Uint8Array(size * size * (flow ? 2 : 1));
  for (let y = 0; y < size; y++) {
    const row = Math.floor(((y + 0.5) * height) / size) * width;
    for (let x = 0; x < size; x++) {
      const i = (row + Math.floor(((x + 0.5) * width) / size)) * 4,
        at = y * size + x;
      if (flow) {
        data[at * 2] = rgba[i];
        data[at * 2 + 1] = rgba[i + 1];
      } else data[at] = Math.round(0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2]);
    }
  }
  return data;
}

export function cloudKey(layer) {
  return layer.coverage_texture || [layer.seed, layer.scale, layer.octaves].join("/");
}

export function coverage(layer, resources) {
  const id = layer.coverage_texture;
  if (!id) return bake(layer);
  if (id.startsWith("image-")) return sample(resources, id, side, false);
  return decodeCloud(paintedClouds(resources)[id]);
}

export function flowMap(layer, resources) {
  return sample(resources, layer.flow_map, 128, true);
}
