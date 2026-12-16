import assert from "node:assert/strict";
import test from "node:test";
import { checkSource, destination, matches, replaceMatches } from "../public/script-draft.js";

test("Script search uses literal, non-overlapping UTF-16 selections and one-based Unicode columns", () => {
  assert.deepEqual(matches("🌱.φ x .φ", ".φ"), [2, 7]);
  assert.deepEqual(matches("aaaaa", "aa"), [0, 2]);
  assert.deepEqual(matches("abc", ""), []);
  assert.equal(destination("🚀ab\nxyz\n", "1:2"), 2);
  assert.equal(destination("🚀ab\nxyz\n", "2:100"), 8);
  assert.equal(destination("🚀ab\nxyz\n", " 3 "), 9);
  for (const invalid of ["0", "2:0", "1:", "1:4:2", "abc", "4"])
    assert.throws(() => destination("1\n2\n", invalid));
});

test("Script replacement treats dollar patterns as text and checks desktop file limits before expansion", () => {
  assert.equal(replaceMatches("🚀aaa\r\naa", "aa", "$&"), "🚀$&a\r\n$&");
  assert.equal(replaceMatches("a", "a", ""), "");
  assert.throws(() => replaceMatches("a".repeat(2000), "a", "b".repeat(2000)), /256 KiB/);
  assert.throws(() => checkSource("a\n".repeat(2501)), /2,500/);
  assert.throws(() => checkSource("🚀".repeat(65537)), /256 KiB/);
  assert.throws(() => checkSource("abc\0xyz"), /UTF-8/);
});
