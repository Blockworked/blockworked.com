import assert from "node:assert/strict";
import test from "node:test";
import { deflateRawSync } from "node:zlib";
import { decodeImage, imageBlocks, imageBytes, packImage, validateImage } from "../public/image-codec.js";

const raw = (pixels) => Buffer.from(pixels.slice(1).join("").replaceAll(".", "/"), "base64");
const wire = (bytes) => [
  "rgba1",
  ...bytes
    .toString("base64")
    .replaceAll("/", ".")
    .match(/.{1,8192}/g),
];
function noise(count) {
  let n = 137;
  return Uint8Array.from({ length: count }, () => {
    n = Math.imul(n, 1664525) + 1013904223;
    return n >>> 24;
  });
}

test("rgba1 stores flat, noisy and partial RGBA blocks in bounded publication-safe strings", () => {
  const width = 601,
    height = 219;
  const original = new Uint8ClampedArray(width * height * 4);
  original.set(noise(65536), 65536);
  original.set([0, 255, 122, 56], original.length - 4);
  const encoded = packImage(original, width, height);
  assert.equal(encoded[0], "rgba1");
  assert.ok(encoded.length > 10);
  for (const s of encoded.slice(1)) {
    assert.ok(s.length <= 8192);
    assert.match(s, /^[a-z0-9+.]+={0,2}$/i);
  }
  assert.equal(imageBytes(encoded), original.length);
  validateImage(encoded, width, height);
  assert.deepEqual(decodeImage(encoded), new Uint8Array(original));
  let at = 0;
  for (const block of imageBlocks(encoded, original.length)) {
    assert.equal(block.length, Math.min(65536, original.length - at));
    assert.deepEqual(block, new Uint8Array(original.buffer, at, block.length));
    at += block.length;
  }
  assert.equal(at, original.length);
});

test("large strips compress losslessly and share a bounded validation buffer", () => {
  const src = new Uint8Array(8192 * 128 * 4);
  for (let i = 0; i < src.length; i += 4) {
    src[i] = (i >> 2) & 255;
    src[i + 1] = i >> 15;
    src[i + 2] = 255;
    src[i + 3] = i % 8 ? 255 : 0;
  }
  const pixels = packImage(src, 8192, 128);
  assert.ok(JSON.stringify(pixels).length < 64000);
  const blocks = imageBlocks(pixels, src.length);
  const first = blocks.next().value.buffer;
  for (const block of blocks) assert.equal(block.buffer, first);
  assert.deepEqual(decodeImage(pixels, src.length), src);
  assert.throws(() => decodeImage(pixels, src.length - 4));
  assert.throws(() => validateImage(pixels, 8193, 128));
  assert.throws(() => validateImage(pixels, 4096, 4097));
  assert.throws(() => packImage(src, 8192, 1));
});

test("invalid counts, padding, checksums, chunk boundaries and trailing data fail closed", () => {
  const pixels = packImage(noise(128 * 128 * 4), 128, 128);
  for (const edit of [
    (p) => (p[0] = "rgba2"),
    (p) => (p[1] = p[1].slice(4)),
    (p) => (p[1] = "/" + p[1].slice(1)),
    (p) => (p[1] += "AAAA"),
    (p) => p.push("AAAA"),
    (p) => p.pop(),
    (p) => (p[1] = p[1].slice(0, 10) + " " + p[1].slice(11)),
    (p) => (p[1] = p[1].slice(0, 10) + "=" + p[1].slice(11)),
  ]) {
    const copy = [...pixels];
    edit(copy);
    assert.throws(() => decodeImage(copy));
  }
  for (const index of [0, 3, 4, 7, 8, 11, 12, 65547]) {
    const data = raw(pixels);
    data[index] ^= 128;
    assert.throws(() => decodeImage(wire(data)));
  }
  const invalid = raw(pixels);
  invalid.writeUInt32LE(0xffffffff);
  assert.throws(() => imageBytes(wire(invalid)));
  assert.throws(() => decodeImage(wire(invalid)));
});

test("DEFLATE must terminate exactly at both declared cursors even for matching pixel prefixes", () => {
  const pixels = packImage(new Uint8Array(65536), 128, 128);
  const original = raw(pixels).subarray(12);
  for (const data of [
    original.subarray(0, original.length - 1),
    Buffer.concat([original, Buffer.from([0])]),
    Buffer.concat([original, original]),
    Buffer.concat([Buffer.from([0, 0, 0, 0, 0]), original]),
    Buffer.concat([...Array(17).fill(Buffer.from([0, 0, 0, 255, 255])), original]),
    deflateRawSync(new Uint8Array(65535)),
    deflateRawSync(new Uint8Array(65537)),
    deflateRawSync(new Uint8Array(4 * 1024 * 1024)),
  ]) {
    const header = raw(pixels).subarray(0, 12);
    header.writeUInt32LE(data.length, 4);
    const bad = wire(Buffer.concat([header, data]));
    assert.throws(() => validateImage(bad, 128, 128));
    assert.throws(() => decodeImage(bad));
  }
});

test("a partial incompressible region can share a DEFLATE stream with a flat region", () => {
  const src = new Uint8Array(65536);
  src.set(noise(32768));
  const pixels = packImage(src, 128, 128);
  assert.ok(raw(pixels).length < src.length);
  assert.deepEqual(decodeImage(pixels), src);
});
