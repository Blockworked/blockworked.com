import assert from "node:assert/strict";
import { resolveObjectURL } from "node:buffer";
import test from "node:test";
import { decode, encode } from "fast-png";
import { downloadArt, readArtSource } from "../public/art-file.js";
import { unpack } from "../public/model-data.js";
import { bakeModel } from "../src/model-builder-scene.js";
import { importGeometry } from "../src/model-import.js";
import { triangleGLB } from "./model-fixture.js";

async function download(item, canvas) {
  const original = globalThis.document;
  let file;
  globalThis.document = {
    createElement: (tag) => ({
      click() {
        assert.equal(tag, "a");
        const blob = resolveObjectURL(this.href);
        file = new File([blob], this.download, { type: blob.type });
      },
    }),
  };
  try {
    await downloadArt(item, canvas);
    return file;
  } finally {
    if (original === undefined) delete globalThis.document;
    else globalThis.document = original;
  }
}

test("PNG export preserves RGBA pixels and editable shapes across the file boundary", async () => {
  const pixels = new Uint8Array([255, 0, 0, 255, 20, 40, 120, 127]);
  const source = { width: 2, height: 1 };
  const png = encode({ ...source, data: pixels });
  const canvas = { ...source, toBlob: (send) => send(new Blob([png], { type: "image/png" })) };
  const drawing = {
    ...source,
    version: 1,
    background: "data:image/png;base64," + Buffer.from(png).toString("base64"),
    shapes: [{ kind: "brush", points: [[0, 0]], stroke: "#FF0000", fill: null, width: 1, opacity: 1 }],
  };
  const file = await download({ name: "Flag", drawing }, canvas);
  assert.equal(file.type, "image/png");
  assert.equal(file.name, "Flag.png");
  const bytes = new Uint8Array(await file.arrayBuffer());
  assert.deepEqual(decode(bytes, { checkCrc: true }).data, pixels);
  assert.deepEqual(await readArtSource(file, source), { drawing });
  assert.deepEqual(await readArtSource(file, { ...source, width: 1 }), {});
  assert.deepEqual(await readArtSource(new File([png], file.name), source), {});
  assert.deepEqual(await readArtSource(new File([bytes.slice(0, -12)], file.name), source), {});
  bytes[bytes.length - 17] ^= 1;
  assert.deepEqual(await readArtSource(new File([bytes], file.name), source), {});
  assert.deepEqual(await readArtSource(new File([bytes.subarray(0, 20)], file.name), source), {});
});

test("GLB export carries the builder and restores world dimensions, normals and linear colors", async () => {
  const builder = {
    version: 1,
    parts: [
      { kind: "box", color: "#ef7662", size: [3, 2, 1], position: [0, 0, 0], rotation: [0, 0, 30] },
      { kind: "sphere", color: "#4c97ff", size: [1, 1, 1], position: [0, 2, 0], rotation: [0, 0, 0] },
    ],
  };
  const baked = bakeModel(builder);
  const file = await download({ name: "Toy.glb", builder, ...baked });
  assert.equal(file.type, "model/gltf-binary");
  assert.equal(file.name, "Toy.glb");
  const bytes = await file.arrayBuffer();
  const imported = await importGeometry(file.name, bytes);
  assert.deepEqual(await readArtSource(file, imported), { builder });
  assert.deepEqual(imported.model.positions, baked.model.positions);
  assert.deepEqual(imported.model.indices, baked.model.indices);
  assert.deepEqual(imported.model.colors, baked.model.colors);
  imported.scale.forEach((n, i) => assert.ok(Math.abs(n - baked.scale[i]) < 1e-6));
  const normals = unpack(imported.model.normals, Int8Array);
  assert.ok(Math.abs(normals[0] / 127 - Math.cos(Math.PI / 6)) < 0.01);
  assert.ok(Math.abs(normals[1] / 127 - Math.sin(Math.PI / 6)) < 0.01);
  assert.equal(normals[2], 0);
  assert.deepEqual(await readArtSource(new File([bytes.slice(0, -1)], file.name), imported), {});
  assert.deepEqual(await readArtSource(new File([triangleGLB()], file.name), imported), {});
});

test("Ignore unrelated, invalid and unsupported model sources", async () => {
  const builder = {
    version: 1,
    parts: [{ kind: "box", color: "#112233", size: [2, 2, 2], position: [0, 0, 0], rotation: [0, 0, 0] }],
  };
  for (const change of [
    (doc) => (doc.asset.generator = "Other editor"),
    (doc) => (doc.extras.blockloomModel.version = 2),
    (doc) => (doc.extras.blockloomModel.parts[0].size[2] = -1),
    (doc) => (doc.extras.blockloomModel.parts[0].path = "/file"),
    (doc) => (doc.extras.blockloomModel.parts = []),
  ]) {
    const bytes = triangleGLB((doc) => {
      doc.asset.generator = "Blockloom model builder";
      doc.extras = { blockloomModel: structuredClone(builder) };
      change(doc);
    });
    const file = new File([bytes], "Tree.glb");
    assert.deepEqual(await readArtSource(file, { scale: [1, 1, 1] }), {});
  }
});

test("A full set of parts fits the same loader limits as the desktop format", async () => {
  const kinds = ["sphere", "cylinder", "box", "cone"];
  const builder = {
    version: 1,
    parts: Array.from({ length: 32 }, (_, i) => ({
      kind: kinds[i % kinds.length],
      color: "#ff7700",
      size: [1, 1.5, 2],
      position: [i - 16, 0, 0],
      rotation: [0, 90 * (i % 4), i],
    })),
  };
  const baked = bakeModel(builder);
  const file = await download({ name: "All parts", builder, ...baked });
  assert.ok(file.size > 65536);
  const imported = await importGeometry(file.name, await file.arrayBuffer());
  assert.deepEqual(await readArtSource(file, imported), { builder });
  assert.deepEqual(imported.model.indices, baked.model.indices);
  assert.deepEqual(imported.model.colors, baked.model.colors);
});
