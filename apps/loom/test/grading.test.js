import assert from "node:assert/strict";
import test from "node:test";
import { start3D } from "../public/scene.js";
import { gradingActive, whiteBalance } from "../src/grading.js";
import { validateProject } from "../src/validate.js";
import starter from "../src/starter.json" with { type: "json" };

function sample() {
  const project = start3D(structuredClone(starter));
  project.scenes[0].actors = project.actors;
  return project;
}
const validate = (p) => validateProject(p, { publish: true });

test("White balance matches the desktop's and is the identity when neutral", () => {
  assert.deepEqual(
    whiteBalance({ temperature: 0, tint: 0 }),
    [1, 0, 0, 0, 1, 0, 0, 0, 1],
  );
  const m = whiteBalance({ temperature: 0.5, tint: 0 });
  const white = [0, 1, 2].map((r) => m[r] + m[3 + r] + m[6 + r]);
  // blockloom-runtime post::white_balance for the same grade.
  for (const [got, want] of white.map((v, i) => [
    v,
    [1.355868, 0.92723, 0.898403][i],
  ]))
    assert.ok(Math.abs(got - want) < 1e-5, `${white}`);
});

test("The full color grade and tone shape validate and turn the post chain on", () => {
  const p = sample();
  const { post } = p.world;
  assert.equal(gradingActive(post), false);
  Object.assign(post.grading, {
    temperature: 0.3,
    tint: -0.2,
    lift: [0.05, 0, -0.05],
    gamma: [1.1, 1, 0.9],
    gain: [1.2, 1, 1],
  });
  post.tone.toe = 0.4;
  post.tone.shoulder = 0.6;
  assert.equal(gradingActive(post), true);
  validate(p);
  post.grading.gamma[2] = 0;
  assert.throws(() => validate(p), /Gamma blue/);
  post.grading.gamma[2] = 1;
  post.tone.shoulder = 2;
  assert.throws(() => validate(p), /Shoulder/);
});
