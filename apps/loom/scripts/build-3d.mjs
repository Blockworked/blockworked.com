import { build } from "esbuild";
import { readFile } from "node:fs/promises";

const codecLicense = await readFile("node_modules/fflate/LICENSE", "utf8");
await build({
  stdin: {
    contents: 'export { deflateSync, inflateBlock } from "fflate/browser";',
    resolveDir: process.cwd(),
  },
  outfile: "public/image-deflate.js",
  bundle: true,
  format: "esm",
  target: "es2022",
  minify: true,
  banner: { js: "/*! fflate\n" + codecLicense + "*/" },
  plugins: [
    {
      name: "bounded-rgba",
      setup(builder) {
        // The public inflateSync truncates to the supplied view and ignores
        // trailing data. Keep fflate pinned and check its actual end cursors.
        builder.onLoad({ filter: /fflate[\\/]esm[\\/]browser\.js$/ }, async ({ path }) => {
          let contents = await readFile(path, "utf8");
          function guard(after, condition) {
            if (!contents.includes(after))
              throw Error("Review the bounded image inflater before upgrading fflate.");
            contents = contents.replace(
              after,
              after + " if (" + condition + ') throw Error("Invalid image stream");',
            );
          }
          // The encoder emits fewer than ten DEFLATE blocks per 64 KiB.
          guard("final = bits(dat, pos, 1);", "++st.blocks > 16");
          guard("t = s + l;", "bt + l > buf.length || (l ^ (dat[s-2] | dat[s-1] << 8)) !== 65535");
          guard("var end = bt + add;", "sym > 285 || dsym > 29 || end > buf.length");
          contents += `
          export function inflateBlock(bytes, out) {
            const state = {i:2,blocks:0};
            inflt(bytes, state, out);
            if (!state.f || state.l || state.b !== out.length ||
                Math.ceil(state.p / 8) !== bytes.length ||
                ((state.p & 7) && (bytes.at(-1) >>> (state.p & 7))))
              throw Error("Invalid image stream");
          }
        `;
          return { contents };
        });
      },
    },
  ],
});

// File opening uses the same validation as account saves, entirely in the browser.
await build({
  entryPoints: ["src/project-reader.js"],
  outfile: "public/project-reader.js",
  bundle: true,
  format: "esm",
  target: "es2022",
  minify: true,
});

if (!process.argv.includes("--image-only")) {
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
}

const pngLicenses = await Promise.all(
  ["fast-png", "fflate", "iobuffer"].map((name) => readFile("node_modules/" + name + "/LICENSE", "utf8")),
);
// Registered players load standalone image files from the opening pack.
await build({
  stdin: { contents: 'export { encode } from "fast-png";', resolveDir: process.cwd() },
  outfile: "public/image-png.js",
  banner: { js: "/*! " + pngLicenses.join("\n") + "*/" },
  bundle: true,
  format: "esm",
  target: "es2022",
  minify: true,
});
