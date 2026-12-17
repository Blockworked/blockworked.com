// The plugins Loom's player links into itself (Blockloom's blockloom-gpui/web/src/hosted.rs).
// A game carries only their records, blocks and the files their records read;
// their code is the player's own.
const voxel = {
  blocks: {
    statement:
      "set_voxel shape_voxel fill_voxels voxel_sphere generate_terrain break_voxel place_voxel save_voxels load_voxels clear_save_voxels fracture_voxels edit_voxel_fragment shape_voxel_fragment sculpt_voxel_fragment stream_voxels set_render set_distant add_items take_items set_block_data set_daylight",
    reporter: "voxel_at ground_height voxel_distance cast_voxel_fragment collision_ready item_count block_data last_broken_items",
    hat: "when_entity_broken",
  },
  components: "voxel_world viewer invoker",
  resources: {
    world:
      "preset surface seed size voxel_size origin solid palette_colors palette_emission edits world_file block_set worldgen_file persistent save_slot streamed stream_radius vertical_radius max_resident_bytes max_pages pages_per_tick chunk_workers lighting texture_arrays daylight ticks random_tick_speed tick_budget render_distance distant_chunks pregen_distant stream_center visual_lod lod_distance lod_split_pixels lod_merge_pixels gpu_meshing max_fragments max_fragment_cells anchor_y palette_density blocks noise biomes features",
  },
  files: "world_file block_set worldgen_file",
};
export const linkedPlugins = { "com.blockworked.voxel": voxel };

const words = (s) => s.split(" ");
const unsupported = "Unsupported plugin: Loom's player runs only the voxel plugin's blocks and settings";
function check(ok, message = unsupported) {
  if (!ok) throw new Error(message);
}
const plain = (v) => !!v && Object.getPrototypeOf(v) === Object.prototype;

export function pluginBlock(plugin, block, kind) {
  const linked = Object.hasOwn(linkedPlugins, plugin) ? linkedPlugins[plugin] : null;
  check(typeof block === "string" && linked && words(linked.blocks[kind]).includes(block));
}

export function pluginComponent(part) {
  check(plain(part) && Object.keys(part).sort().join(" ") === "component record");
  const r = part.record;
  check(plain(r) && Object.keys(r).sort().join(" ") === "payload plugin schema_version type_id");
  const linked = Object.hasOwn(linkedPlugins, r.plugin) ? linkedPlugins[r.plugin] : null;
  check(linked && words(linked.components).includes(r.type_id));
  check(Number.isInteger(r.schema_version) && r.schema_version >= 0 && r.schema_version <= 65535);
  check(plain(r.payload) && Object.keys(r.payload).length === 0);
}

// The plugin records after Loom's own: one of each linked resource, whose
// file settings name asset items in the Library.
export function pluginRecord(record, library) {
  check(plain(record) && Object.keys(record).sort().join(" ") === "payload plugin schema_version type_id");
  const linked = Object.hasOwn(linkedPlugins, record.plugin) ? linkedPlugins[record.plugin] : null;
  const fields = linked && Object.hasOwn(linked.resources, record.type_id) && words(linked.resources[record.type_id]);
  check(fields && Number.isInteger(record.schema_version) && record.schema_version >= 0 && record.schema_version <= 65535);
  check(plain(record.payload) && Object.keys(record.payload).every((k) => fields.includes(k)));
  for (const key of words(linked.files)) {
    const file = record.payload[key];
    if (file === undefined || file === "") continue;
    check(typeof file === "string" && /^asset-[a-f0-9]{32}$/.test(file) && Object.hasOwn(library, file));
  }
  check(record.payload.gpu_meshing !== true, "Loom builds voxel meshes on the CPU: turn off GPU meshing");
}

// The mesh changes a linked plugin made, from the player's JSON, as typed
// arrays the 3D renderer draws. Fills `buffers` for a worker to transfer.
export function meshOps(json, buffers = []) {
  if (!json) return [];
  const typed = (Kind, values) => {
    const array = Kind.from(values);
    buffers.push(array.buffer);
    return array;
  };
  return JSON.parse(json).map((op) => {
    const key = op.plugin + "/" + (op.mesh?.name ?? op.name);
    if (op.op === "put") {
      const m = op.mesh;
      return {
        op: "put",
        key,
        positions: typed(Float32Array, m.positions),
        normals: typed(Float32Array, m.normals),
        colors: typed(Float32Array, m.colors),
        indices: typed(Uint32Array, m.indices),
        origin: m.origin,
        emission: m.emission,
        roughness: m.roughness,
      };
    }
    if (op.op === "visibility") return { op: "visibility", key, visible: op.visible };
    return op.op === "remove" ? { op: "remove", key } : { op: "clear" };
  });
}
