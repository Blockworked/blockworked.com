import { library } from "./model-data.js";

export async function readRig(file, name, wasm) {
  if (file.size > 512 * 1024) throw Error("Use a smaller skeleton. The limit is 512 KiB.");
  const source = JSON.parse(await file.text());
  // Discard export metadata including the local artwork and audio directories.
  const rig = source.armature
    ? { frameRate: source.frameRate ?? 24, armature: [source.armature[0]] }
    : {
        skeleton: { spine: source.skeleton?.spine ?? "" },
        bones: source.bones,
        slots: source.slots,
        skins: source.skins,
        animations: source.animations ?? {},
        ik: source.ik ?? [],
      };
  const { Skeleton } = await wasm();
  const native = new Skeleton(JSON.stringify(rig));
  try {
    const { images, clips, skins, setup } = JSON.parse(native.info());
    if (!setup.length) throw Error("Give the skeleton at least one visible region in the default skin.");
    const item = {
      name,
      rig,
      images: Object.fromEntries(images.map((file) => [file, ""])),
      clips,
      skins,
      setup,
    };
    validateRig(item, {});
    return item;
  } finally {
    native.free();
  }
}

const title = (s) => typeof s === "string" && s.trim() && s.length <= 80 && !/[\x00-\x1f\\/]/.test(s);
function bounded(value, depth = 0) {
  if (depth > 24) return false;
  if (Array.isArray(value)) return value.length <= 2048 && value.every((v) => bounded(v, depth + 1));
  if (value && typeof value === "object") {
    const keys = Object.keys(value);
    return (
      keys.length <= 256 &&
      keys.every(
        (k) =>
          !["__proto__", "prototype", "constructor", "vertices"].includes(k) &&
          k.length <= 80 &&
          bounded(value[k], depth + 1),
      )
    );
  }
  if (typeof value === "number") return Number.isFinite(value) && Math.abs(value) <= 1e6;
  return typeof value !== "string" || value.length <= 256;
}

export function validateRig({ rig, skins, clips, images, setup }, entries) {
  const invalid = () => {
    throw Error(
      "Unsupported skeleton. Use a Spine or DragonBones region rig with up to 128 bones, 64 slots and 16 animations.",
    );
  };
  if (!rig || !bounded(rig) || new TextEncoder().encode(JSON.stringify(rig)).length > 262144) invalid();
  const bones = rig.armature?.[0]?.bone ?? rig.bones;
  const slots = rig.armature?.[0]?.slot ?? rig.slots;
  if (
    !Array.isArray(bones) ||
    !bones.length ||
    bones.length > 128 ||
    !Array.isArray(slots) ||
    !slots.length ||
    slots.length > 64
  )
    invalid();
  if (!Array.isArray(skins) || skins.length > 16 || !skins.every((s) => s === "" || title(s))) invalid();
  if (
    !Array.isArray(clips) ||
    clips.length > 16 ||
    !clips.every(
      (c) =>
        title(c?.name) &&
        Object.keys(c).length === 2 &&
        Number.isFinite(c.seconds) &&
        c.seconds >= 0.016 &&
        c.seconds <= 60,
    )
  )
    invalid();
  if (new Set(clips.map((c) => c.name.toLowerCase())).size !== clips.length) invalid();
  if (!images || Object.getPrototypeOf(images) !== Object.prototype) invalid();
  const paths = Object.keys(images);
  if (
    !paths.length ||
    paths.length > 63 ||
    !paths.every(
      (path) =>
        title(path) &&
        /\.(png|jpe?g|webp)$/i.test(path) &&
        (images[path] === "" || (typeof images[path] === "string" && entries[images[path]]?.pixels)),
    )
  )
    invalid();
  if (
    !Array.isArray(setup) ||
    !setup.length ||
    setup.length > 64 ||
    !setup.every(
      (row) =>
        Array.isArray(row) &&
        row.length === 13 &&
        row.every((n) => Number.isFinite(n) && Math.abs(n) <= 1e6) &&
        Number.isInteger(row[0]) &&
        row[0] >= 0 &&
        row[0] < paths.length,
    )
  )
    invalid();
}

// Link once, by asset identity, so renaming or moving artwork preserves a rig.
export function linkRigs(project) {
  const entries = Object.entries(library(project));
  for (const [, item] of entries) {
    if (!item.rig) continue;
    for (const [path, id] of Object.entries(item.images)) {
      if (id) continue;
      const name = path.replace(/\.[^.]+$/, "").toLowerCase();
      const matches = entries.filter(([, asset]) => asset.pixels && asset.name.toLowerCase() === name);
      const local = matches.filter(([, asset]) => item.folder === asset.folder);
      const set = local.length ? local : matches;
      if (set.length === 1) item.images[path] = set[0][0];
    }
  }
}

export function applyRig({ project }, actor, entry) {
  const visual = actor.components.find((c) => c.component === "Look");
  if (visual.visual.tilemap) throw Error("Choose an actor without a tilemap.");
  const images = Object.keys(entry.images).sort();
  const missing = images.filter((path) => !entry.images[path]);
  if (missing.length)
    throw Error("Import these images into the skeleton’s folder first: " + missing.join(", "));
  const path = entry.images[images[entry.setup[0][0]]];
  const { width, height } = rigFrame(entry, library(project));
  const size = visual.visual.size?.[1] ?? visual.visual.radius * 2;
  visual.visual = {
    shape: "Image",
    path,
    size: [Math.max(0.001, Math.min(1e5, (size * width) / height)), size],
  };
  const clips = (entry.clips.length ? entry.clips : [{ name: "Setup", seconds: 1 }]).map(
    ({ name, seconds }) => ({
      name,
      rig_animation: name,
      sheet: { image: path, columns: 1, rows: 1, first: 0, count: 1 },
      frames: [],
      fps: 30,
      loop_mode: "Loop",
      seconds: 0,
      durations: [seconds],
      markers: [],
      motion: [0, 0],
    }),
  );
  actor.components = actor.components.filter((c) => c.component !== "Animation");
  actor.components.push({
    component: "Animation",
    animation: { clips, states: [], initial: "", crossfade: 0.15, rig: entry.id, skin: "", slot_tints: [] },
  });
}

// Keep every pose in one frame, measured once from the setup attachments.
export function rigFrame(entry, library) {
  const ids = Object.keys(entry.images)
    .sort()
    .map((path) => entry.images[path]);
  let left = Infinity,
    right = -Infinity,
    bottom = Infinity,
    top = -Infinity;
  for (const [index, x, y, a, b, c, d, w, h] of entry.setup) {
    const image = library[ids[index]];
    const dx = (Math.abs(a * (w || image.width)) + Math.abs(c * (h || image.height))) / 2;
    const dy = (Math.abs(b * (w || image.width)) + Math.abs(d * (h || image.height))) / 2;
    left = Math.min(left, x - dx);
    right = Math.max(right, x + dx);
    bottom = Math.min(bottom, y - dy);
    top = Math.max(top, y + dy);
  }
  return {
    ids,
    x: (left + right) / 2,
    y: (bottom + top) / 2,
    width: Math.max(1, right - left),
    height: Math.max(1, top - bottom),
  };
}
