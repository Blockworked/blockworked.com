import { build } from "esbuild";
import { readFile } from "node:fs/promises";

const license = await readFile("node_modules/three/LICENSE", "utf8");
await build({
  entryPoints: ["src/renderer3d.js"],
  outfile: "public/renderer3d.js",
  bundle: true,
  format: "esm",
  target: "es2022",
  minify: true,
  banner: { js: "/*! Three.js\n" + license + "*/" },
});
