#!/usr/bin/env node
// Fails when a separator dot (U+00B7 or a lookalike) is in any tracked file.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const DOT = /[\u00b7\u2022\u2027\u2219\u22c5]|&(?:middot|centerdot|bull|sdot);|&#0*(?:183|8226|8231|8729|8901);|&#x0*(?:b7|2022|2027|2219|22c5);|\\u\{?0*(?:b7|2022|2027|2219|22c5)\b|\\xb7|\\0*b7\b|%C2%B7/i;
// Catalan spells words with the dot, so translations are exempt; so is this file.
const EXEMPT = /\.(?:po|png|jpe?g|webp|gif|ico|woff2?|ttf|otf|wasm|zip|gz|mp4|webm|onnx|glb|pdf|blockpack|macro)$|(?:^|\/)package-lock\.json$|(?:^|\/)pnpm-lock\.yaml$|^scripts\/check-separator-dots\.mjs$/;

const root = new URL("..", import.meta.url).pathname;
const files = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 26 }).split("\0").filter(Boolean);
const found = [];
for (const file of files) {
  if (EXEMPT.test(file)) continue;
  let text;
  try {
    text = readFileSync(root + file, "utf8");
  } catch {
    continue; // Deleted in the working tree, or a link to a folder.
  }
  if (text.includes("\0")) continue;
  text.split("\n").forEach((line, i) => {
    // Tests may name the dot to assert it is absent.
    if (DOT.test(line) && !line.includes("doesNotMatch")) found.push(`${file}:${i + 1}: ${line.trim().slice(0, 160)}`);
  });
}
if (found.length) {
  console.error(`${found.join("\n")}\n\nSeparator dots are banned: put each fact in its own <span> inside a .meta row, or use a comma, brackets or a new line.`);
  process.exit(1);
}
console.log(`No separator dots in ${files.length} files.`);
