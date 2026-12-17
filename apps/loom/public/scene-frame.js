// The room can only change runtime dials on existing components. Both the
// Worker and receiving client validate the same wire representation.
export const cameraViews = ["Follow", "FirstPerson", "ThirdPerson"];
const number = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
// All supplemental values are numeric. Never transmit asset IDs or texture data.
const limits = [
  [-1e6, 1e6],
  [-1e6, 1e6],
  [-1e6, 1e6],
  [0, 4e5],
  [0, 10],
  [-22, 22],
  [0, 1e4],
  [0, 360],
  [0, 1],
  [0, 1],
  [0, 10],
  [0, 1],
  [0, 40],
  [0, 4],
  [-10, 30],
  [0, 1],
  [0.1, 1e7],
];
const fits = (values, bounds) =>
  Array.isArray(values) &&
  values.length === bounds.length &&
  bounds.every(([min, max], i) => number(values[i], min, max));
export function validEnvironmentRow(row) {
  if (!Array.isArray(row) || ![3, 4, 6, 7].includes(row.length)) return false;
  if (!number(row[0], -10, 30) || typeof row[1] !== "boolean" || !number(row[2], 0.1, 1e7)) return false;
  if (
    row.length >= 6 &&
    !(
      typeof row[3] === "boolean" &&
      Number.isInteger(row[4]) &&
      number(row[4], 1, 8) &&
      Number.isInteger(row[5]) &&
      number(row[5], 1, 32)
    )
  )
    return false;
  if (row.length === 3 || row.length === 6) return true;
  const extra = row.at(-1);
  if (!Array.isArray(extra) || extra.length !== 2) return false;
  const [d, layers] = extra;
  return (
    fits(d, limits) &&
    Math.hypot(d[0], d[1], d[2]) > 0 &&
    Number.isInteger(d[8]) &&
    d[14] === row[0] &&
    d[15] === Number(row[1]) &&
    d[16] === row[2] &&
    Array.isArray(layers) &&
    layers.length <= 4 &&
    layers.every((l) =>
      fits(l, [
        [0, 1],
        [0, 1],
        [1, 16],
        [-10000, 100000],
        [-360, 360],
      ]),
    )
  );
}
export function applyDirector(world, values, layers) {
  if (layers.length !== world.cloud_layers.length) return false;
  const [
    x,
    y,
    z,
    illuminance,
    ambient_dimmer,
    exposure,
    speed,
    direction,
    enabled,
    coverage,
    density,
    cloud_type,
    bloom_intensity,
    saturation,
  ] = values;
  world.lighting = { ...world.lighting, light_direction: [x, y, z], illuminance };
  world.sky = { ...world.sky, ambient_dimmer, exposure };
  world.wind = { ...world.wind, speed, direction };
  world.clouds = { ...world.clouds, enabled: !!enabled, coverage, density, cloud_type };
  world.post = { ...world.post, bloom_intensity, grading: { ...world.post.grading, saturation } };
  world.cloud_layers = layers.map(([coverage, opacity, contrast, altitude, spin], i) => ({
    ...world.cloud_layers[i],
    coverage,
    opacity,
    contrast,
    altitude,
    spin,
  }));
  return true;
}
// Tile snapshots are relative to the authored map, so guests can rejoin mid-game.
// Two URL-safe digits carry every tile ID, including -1 for an empty cell.
const digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
export function mapFrame(cells, original) {
  if (cells.every((v, i) => v === original[i])) return "";
  let data = "";
  for (const v of cells) data += digits[(v + 1) >> 6] + digits[(v + 1) & 63];
  return data;
}

export function readMapFrame(data, map) {
  if (data === "") return [...map.tiles];
  if (typeof data !== "string" || data.length !== 2 * map.tiles.length) return null;
  const cells = [];
  for (let i = 0; i < data.length; i += 2) {
    const hi = digits.indexOf(data[i]),
      lo = digits.indexOf(data[i + 1]);
    const v = hi * 64 + lo - 1;
    if (hi < 0 || lo < 0 || v >= map.sheet_columns * map.sheet_rows) return null;
    cells.push(v);
  }
  return cells;
}
function validPose(pose) {
  return (
    Array.isArray(pose) &&
    pose.length <= 32 &&
    pose.every(
      (sample) =>
        Array.isArray(sample) &&
        sample.length === 3 &&
        Number.isInteger(sample[0]) &&
        number(sample[0], 0, 15) &&
        number(sample[1], 0, 60) &&
        number(sample[2], 0, 1),
    )
  );
}

export function validTransformTail(row, threeD) {
  if (threeD && (row.length === 15 || row.length === 20) && Array.isArray(row.at(-1))) {
    const [blend, pose, links] = row.at(-1);
    if (
      row.at(-1).length !== 3 ||
      !number(blend, 0, 1) ||
      !validPose(pose) ||
      !Array.isArray(links) ||
      links.length < 2 ||
      links.length > 96 ||
      !links.every(
        (t) =>
          Array.isArray(t) &&
          t.length === 7 &&
          t.every((x, i) => (i < 3 ? number(x, -1e6, 1e6) : number(x, -1, 1))) &&
          Math.abs(Math.hypot(...t.slice(3)) - 1) < 0.003,
      )
    )
      return false;
    row = row.slice(0, -1);
  }
  if (threeD && (row.length === 14 || row.length === 19)) {
    if (!validPose(row.at(-1))) return false;
    row = row.slice(0, -1);
  }
  if (
    (threeD ? row.length === 15 || row.length === 20 : row.length === 12) &&
    typeof row.at(-1) === "string"
  ) {
    const cells = row.at(-1);
    if (
      !number(row.at(-2), 0, 1e6) ||
      cells.length > 8192 ||
      cells.length % 2 ||
      !/^[a-zA-Z0-9_-]*$/.test(cells)
    )
      return false;
    row = row.slice(0, -2);
  }
  if (!threeD) {
    const index = (i, max) => Number.isInteger(row[i]) && number(row[i], 0, max);
    if (row.length === 10) return true;
    if (row.length === 11 && Array.isArray(row[10]))
      return (
        row[10].length <= 64 &&
        row[10].every(
          (p) =>
            Array.isArray(p) &&
            p.length === 13 &&
            Number.isInteger(p[0]) &&
            number(p[0], 0, 62) &&
            p.every((v) => number(v, -1e6, 1e6)),
        )
      );
    return (
      index(10, 127) &&
      (row.length === 11 ||
        (index(11, 15) &&
          (row.length === 12 ||
            (row.length === 15 && index(12, 15) && index(13, 127) && number(row[14], 0, 1)))))
    );
  }
  if (![13, 18].includes(row.length) || !row.slice(10, 13).every((n) => number(n, -1e6, 1e6))) return false;
  if (row.length === 13) return true;
  const [view, pitch, fov, intensity, energy] = row.slice(13);
  return (
    Number.isInteger(view) &&
    number(view, 0, 2) &&
    number(pitch, -89, 89) &&
    number(fov, 10, 150) &&
    number(intensity, 0, 1e6) &&
    number(energy, 0, 100)
  );
}
