import { deflateSync, inflateBlock } from "./image-deflate.js";

// rgba1 stores a u32 decoded length and 64 KiB blocks. Each starts with
// little-endian stored length and Adler-32 of the original RGBA bytes.
const blockBytes = 65536;
const chunkBytes = 6144;
const maxText = 88 * 1024 * 1024;
const maxBytes = 4096 * 4096 * 4;

function check(ok) {
  if (!ok) throw Error("Invalid image data. Reimport the original image.");
}
function imageSize(width, height) {
  check(
    [width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 8192) && width * height * 4 <= maxBytes,
  );
  return width * height * 4;
}
function checksum(bytes) {
  let a = 1,
    b = 0;
  for (let i = 0; i < bytes.length;) {
    const end = Math.min(i + 5552, bytes.length);
    while (i < end) {
      a += bytes[i++];
      b += a;
    }
    a %= 65521;
    b %= 65521;
  }
  return ((b << 16) | a) >>> 0;
}
function encode(bytes) {
  const text = bytes.toBase64 ? bytes.toBase64() : btoa(String.fromCharCode(...bytes));
  return text.replaceAll("/", ".");
}
function decode(chunk, last) {
  check(typeof chunk === "string" && chunk.length > 0 && chunk.length <= 8192 && !(chunk.length % 4));
  check(
    last ? /^[a-zA-Z0-9+.]+={0,2}$/.test(chunk) : chunk.length === 8192 && /^[a-zA-Z0-9+.]+$/.test(chunk),
  );
  const text = chunk.replaceAll(".", "/");
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(text, { lastChunkHandling: "strict" });
  const raw = atob(text);
  check(btoa(raw) === text);
  const data = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i);
  return data;
}

export function packImage(bytes, width, height) {
  check(
    (bytes instanceof Uint8Array || bytes instanceof Uint8ClampedArray) &&
      bytes.length === imageSize(width, height),
  );
  const pixels = ["rgba1"];
  const chunk = new Uint8Array(chunkBytes);
  const header = new DataView(new ArrayBuffer(8));
  const delta = new Uint8Array(blockBytes);
  let used = 0;
  function write(data) {
    for (let at = 0; at < data.length;) {
      const n = Math.min(chunkBytes - used, data.length - at);
      chunk.set(data.subarray(at, at + n), used);
      used += n;
      at += n;
      if (used === chunkBytes) {
        if (pixels.length * 8192 > maxText) throw Error("Invalid compressed image size.");
        pixels.push(encode(chunk));
        used = 0;
      }
    }
  }
  header.setUint32(0, bytes.length, true);
  write(new Uint8Array(header.buffer, 0, 4));
  for (let start = 0; start < bytes.length; start += blockBytes) {
    const raw = bytes.subarray(start, start + blockBytes);
    delta.set(raw.subarray(0, 4));
    for (let i = 4; i < raw.length; i++) delta[i] = raw[i] - raw[i - 4];
    const compressed = deflateSync(delta.subarray(0, raw.length), { level: 5 });
    const stored = compressed.length < raw.length ? compressed : raw;
    header.setUint32(0, stored.length, true);
    header.setUint32(4, checksum(raw), true);
    write(new Uint8Array(header.buffer));
    write(stored);
  }
  if (used) {
    if (pixels.length * 8192 > maxText) throw Error("Invalid compressed image size.");
    pixels.push(encode(chunk.subarray(0, used)));
  }
  return pixels;
}

export function imageBytes(pixels) {
  check(
    Array.isArray(pixels) &&
      pixels[0] === "rgba1" &&
      pixels.length > 1 &&
      pixels.length <= 1 + maxText / 8192 &&
      typeof pixels[1] === "string" &&
      pixels[1].length >= 16,
  );
  const prefix = decode(pixels[1].slice(0, 8), true);
  const count = new DataView(prefix.buffer, prefix.byteOffset, prefix.length).getUint32(0, true);
  check(count > 0 && count <= maxBytes && !(count % 4));
  return count;
}

// Each view borrows the same scratch buffer until the next iteration.
// Only cover rendering may skip blocks, after the full image has passed validation.
export function* imageBlocks(pixels, expectedBytes, needed) {
  check(expectedBytes === imageBytes(pixels));
  const decoder = streamImage(pixels.length, expectedBytes, needed);
  let index = 0;
  for (let step = decoder.next(); !step.done;) {
    if (step.value === null) step = decoder.next(pixels[index++]);
    else {
      yield step.value;
      step = decoder.next();
    }
  }
}

// A null yield requests the next encoded string. The Worker can refill the
// decoder across storage parts without assembling the entire image in memory.
export function* streamImage(count, expectedBytes, needed) {
  check((yield null) === "rgba1" && count >= 2 && count <= 1 + maxText / 8192);
  let index = 1,
    chunk = new Uint8Array(),
    offset = 0;
  function* read(out) {
    for (let at = 0; at < out.length;) {
      if (offset === chunk.length) {
        check(index < count);
        chunk = decode(yield null, index === count - 1);
        index++;
        offset = 0;
      }
      const n = Math.min(chunk.length - offset, out.length - at);
      out.set(chunk.subarray(offset, offset + n), at);
      offset += n;
      at += n;
    }
  }
  const header = new Uint8Array(8);
  const view = new DataView(header.buffer);
  yield* read(header.subarray(0, 4));
  check(view.getUint32(0, true) === expectedBytes);
  const scratch = new Uint8Array(Math.min(blockBytes, expectedBytes));
  const compressed = new Uint8Array(scratch.length);
  for (let at = 0; at < expectedBytes; at += blockBytes) {
    yield* read(header);
    const size = view.getUint32(0, true);
    const raw = scratch.subarray(0, expectedBytes - at);
    check(size > 0 && size <= raw.length);
    if (needed && !needed(at, raw.length)) {
      yield* read(compressed.subarray(0, size));
      continue;
    }
    if (size === raw.length) yield* read(raw);
    else {
      const data = compressed.subarray(0, size);
      yield* read(data);
      try {
        inflateBlock(data, raw);
      } catch {
        check(false);
      }
      for (let i = 4; i < raw.length; i++) raw[i] += raw[i - 4];
    }
    check(checksum(raw) === view.getUint32(4, true));
    yield raw;
  }
  check(index === count && offset === chunk.length);
}

export function validateImage(pixels, width, height) {
  for (const _ of imageBlocks(pixels, imageSize(width, height))) {
    // Validate without retaining decoded pixels on the Worker.
  }
}
export function decodeImage(pixels, expectedBytes = imageBytes(pixels)) {
  let bytes,
    offset = 0;
  for (const block of imageBlocks(pixels, expectedBytes)) {
    bytes ??= new Uint8Array(expectedBytes);
    bytes.set(block, offset);
    offset += block.length;
  }
  return bytes;
}
