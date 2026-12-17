// Meshes the player's linked plugins hand the page, such as voxel terrain.
// The worker sends them as typed arrays; they stay until the plugin
// replaces or removes them, or the scene changes.
import { BufferAttribute, BufferGeometry, Color, Mesh, MeshStandardNodeMaterial } from "three/webgpu";

export function pluginMeshes(scene) {
  const meshes = new Map();
  function remove(key) {
    const mesh = meshes.get(key);
    if (!mesh) return;
    scene.remove(mesh);
    mesh.geometry.dispose();
    mesh.material.dispose();
    meshes.delete(key);
  }
  function put(op) {
    remove(op.key);
    const geo = new BufferGeometry();
    geo.setAttribute("position", new BufferAttribute(op.positions, 3));
    if (op.normals.length === op.positions.length) geo.setAttribute("normal", new BufferAttribute(op.normals, 3));
    else geo.computeVertexNormals();
    const colored = op.colors.length === (op.positions.length / 3) * 4;
    if (colored) geo.setAttribute("color", new BufferAttribute(op.colors, 4));
    geo.setIndex(new BufferAttribute(op.indices, 1));
    const material = new MeshStandardNodeMaterial({ vertexColors: colored, roughness: op.roughness });
    if (op.emission) material.emissive = new Color(...op.emission);
    const mesh = new Mesh(geo, material);
    mesh.position.fromArray(op.origin);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.name = "plugin:" + op.key;
    mesh.updateMatrixWorld();
    scene.add(mesh);
    meshes.set(op.key, mesh);
  }
  return {
    // Applies the ops in order. Returns whether anything that casts a shadow changed.
    apply(ops) {
      for (const op of ops) {
        if (op.op === "put") put(op);
        else if (op.op === "remove") remove(op.key);
        else if (op.op === "visibility") {
          const mesh = meshes.get(op.key);
          if (mesh) mesh.visible = op.visible;
        } else if (op.op === "clear") for (const key of [...meshes.keys()]) remove(key);
      }
      return ops.length > 0;
    },
    dispose() {
      for (const key of [...meshes.keys()]) remove(key);
    },
  };
}
