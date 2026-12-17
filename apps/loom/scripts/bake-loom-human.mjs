// Bake the shipped third-person sample with the same bounded mesh codec as Studio.
// Run from apps/loom after replacing the desktop template's human.glb.
import { build } from "esbuild";
import { chromium } from "playwright";
import { readFile, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
const base = "../../../Blockloom/res/models/human";
const bundle = await build({
  entryPoints: ["src/model-import.js"],
  bundle: true,
  format: "iife",
  globalName: "codec",
  write: false,
});
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || "/usr/bin/chromium" });
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const baked = await page.evaluate(
    async (data) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      // The bind pose faces +X, the clips face +Z, and the controller faces -Z.
      const { model, scale } = await codec.importGeometry("human.glb", bytes.buffer, {
        poseBudget: 320000,
        yaw: Math.PI / 2,
        animationYaw: Math.PI / 2,
      });
      return JSON.stringify({ model, scale });
    },
    (await readFile(base + ".glb")).toString("base64"),
  );
  // Releases saved before skins were supported contain only the baked vertices.
  const {model}=JSON.parse(baked);
  if(!model.skeleton) throw Error("Missing character skin");
  await writeFile("src/human-skin.json",JSON.stringify(model.skeleton)+"\n");
  await writeFile(base + ".loom.gz", gzipSync(baked, { level: 9 }));
  console.log(JSON.parse(baked).model.clips.map((c) => [c.name, c.duration, c.frames.length]));
} finally {
  await browser.close();
}

// Keep only the head's skin influences for the runtime look-at constraint.
const glb = await readFile(base + ".glb");
const end = 20 + glb.readUInt32LE(12);
const doc = JSON.parse(glb.subarray(20, end));
const attrs = doc.meshes[0].primitives[0].attributes;
const joints = doc.accessors[attrs.JOINTS_0],
  weights = doc.accessors[attrs.WEIGHTS_0];
if (joints.componentType !== 5121 || weights.componentType !== 5126) throw Error("Check skin format");
const offset = (a) => end + 8 + (doc.bufferViews[a.bufferView].byteOffset || 0) + (a.byteOffset || 0);
const mask = [];
for (let i = 0; i < joints.count; i++) {
  let w = 0;
  for (let j = i * 4; j < i * 4 + 4; j++) {
    const name = doc.nodes[doc.skins[0].joints[glb[offset(joints) + j]]].name;
    if (name === "Head" || name === "HeadTop_End") w += glb.readFloatLE(offset(weights) + 4 * j);
  }
  if (w > 0.001) mask.push(i, Math.round(255 * w));
}
await writeFile("src/human-head.json", JSON.stringify(mask) + "\n");
