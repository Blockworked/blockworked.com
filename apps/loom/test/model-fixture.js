// Minimal rigged GLB with one skinned triangle and a translation clip.
export function triangleGLB(edit = () => {}, png) {
  const doc = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    nodes: [{ mesh: 0, skin: 0 }, { name: "Joint" }],
    skins: [{ joints: [1] }],
    meshes: [
      { primitives: [{ attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2, NORMAL: 3 }, material: 0 }] },
    ],
    materials: [
      {
        pbrMetallicRoughness: {
          baseColorFactor: [1, 0.25, 0.5, 1],
          metallicFactor: 0.3,
          roughnessFactor: 0.65,
        },
      },
    ],
    animations: [
      {
        name: "Slide",
        channels: [{ sampler: 0, target: { node: 1, path: "translation" } }],
        samplers: [{ input: 4, output: 5 }],
      },
    ],
    buffers: [{ byteLength: 0 }],
    bufferViews: [],
    accessors: [],
  };
  const chunks = [];
  function add(data, type, count) {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const bufferView = chunks.length;
    doc.bufferViews.push({ buffer: 0, byteOffset: doc.buffers[0].byteLength, byteLength: bytes.length });
    doc.buffers[0].byteLength += Math.ceil(bytes.length / 4) * 4;
    chunks.push(bytes);
    if (type)
      doc.accessors.push({
        bufferView,
        type,
        count,
        componentType: data instanceof Float32Array ? 5126 : 5123,
      });
  }
  add(new Float32Array([-1, 0, 0, 1, 0, 0, 0, 2, 0]), "VEC3", 3);
  Object.assign(doc.accessors[0], { min: [-1, 0, 0], max: [1, 2, 0] });
  add(new Uint16Array(12), "VEC4", 3);
  add(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), "VEC4", 3);
  add(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), "VEC3", 3);
  add(new Float32Array([0, 1]), "SCALAR", 2);
  add(new Float32Array([0, 0, 0, 1, 0, 0]), "VEC3", 2);
  if (png) {
    doc.meshes[0].primitives[0].attributes.TEXCOORD_0 = 6;
    add(new Float32Array([0, 0, 1, 0, 0.5, 1]), "VEC2", 3);
    doc.images = [{ bufferView: 7, mimeType: "image/png" }];
    doc.textures = [{ source: 0 }];
    doc.materials[0].pbrMetallicRoughness.baseColorTexture = { index: 0 };
    add(png);
  }
  edit(doc);
  const json = new TextEncoder().encode(JSON.stringify(doc));
  const end = 20 + Math.ceil(json.length / 4) * 4;
  const data = new Uint8Array(end + 8 + doc.buffers[0].byteLength);
  const view = new DataView(data.buffer);
  const write = (i, n) => view.setUint32(i, n, true);
  write(0, 0x46546c67);
  write(4, 2);
  write(8, data.length);
  write(12, end - 20);
  write(16, 0x4e4f534a);
  data.fill(32, 20, end);
  data.set(json, 20);
  write(end, doc.buffers[0].byteLength);
  write(end + 4, 0x004e4942);
  chunks.forEach((c, i) => data.set(c, end + 8 + doc.bufferViews[i].byteOffset));
  return data.buffer;
}
