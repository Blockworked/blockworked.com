import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import test from "node:test";
import { MAX_PROJECT_BYTES, validateProject } from "../src/validate.js";
import starter from "../src/starter.json" with { type: "json" };

// Actual GPUI download with WHEN STARTED and Move 42.
const exported = JSON.parse(readFileSync(new URL("fixtures/starter.blockloom", import.meta.url)));
const publish = { publish: true };

function draft(change) {
  const p = structuredClone(exported);
  change(p, p.actors[0], p.actors[0].strands[0].instructions);
  p.scenes[0].actors = structuredClone(p.actors);
  p.scenes[0].world = structuredClone(p.world);
  return p;
}

test("blank, exported and edited 2D projects can be saved and shared", () => {
  const edited = draft((p, a) => {
    p.name = "My first game";
    p.id = crypto.randomUUID();
    p.world.gravity = [0, -20, 0];
    p.world.background = "#112233";
    a.name = "Ball";
    a.components[0].placement.position = [16, 24, 0];
    a.components[1].visual = { shape: "Circle", radius: 36, color: "#aabbff" };
    a.components[2].visible = false;
    const copy = structuredClone(a);
    copy.id = crypto.randomUUID();
    copy.strands = [];
    p.actors.push(copy);
  });
  for (const value of [starter, exported, edited]) {
    const before = structuredClone(value);
    assert.equal(validateProject(value), undefined);
    assert.equal(validateProject(value, publish), undefined);
    assert.deepEqual(value, before);
  }
});

test("custom definitions, inputs, calls and branch bodies survive validation", () => {
  const p = draft((project, a, stack) => {
    a.block_defs.push({
      id: "definition",
      identifier: "",
      description: "",
      icon: "move",
      color: "#4C97FF",
      shape: "Normal",
      pieces: [
        { id: "label", kind: "Label", text: "Slide" },
        { id: "input", kind: "Input", name: "speed", value_type: "Any" },
        { id: "branch", kind: "Branch", name: "body" },
      ],
    });
    a.strands.push({
      id: "header",
      x: 40,
      y: 220,
      instructions: [{ id: "head", kind: { type: "BlockHeader", block_id: "definition" } }],
    });
    stack.push({
      id: "call",
      kind: {
        type: "BranchCallBlock",
        block_id: "definition",
        args: [{ kind: "Number", value: 10 }],
        branches: [[{ id: "nested", kind: { type: "Move", steps: { kind: "Param", name: "speed" } } }]],
      },
    });
  });
  validateProject(p, publish);
});

test("rejects unknown payloads even in nested values or the duplicate scene", () => {
  for (const value of [
    null,
    {},
    { ...exported, actors: [] },
    { ...exported, active_scene: "missing" },
    { ...exported, plugin_resources: [{}] },
    { ...exported, android: { ...exported.android, keystore: "/private" } },
    { ...exported, scenes: [{ ...exported.scenes[0], path: "../other.blockscene" }] },
    draft((p) => p.actors.push(p.actors[0])),
    draft((p) => p.world.interface.widgets.push({ script: "unsupported" })),
    draft((p, a) => a.components.push({ component: "Script" })),
    draft((p, a) => (a.components[1].visual = { shape: "Image", path: "../secret.png", size: [32, 32] })),
    draft((p, a, s) => (s[0].kind = { type: "PluginBlock", plugin: "example" })),
    draft((p, a, s) => (s[1].kind.steps.secret = "unexpected")),
    draft((p, a, s) => (s[1].kind.steps.value = NaN)),
    draft((p, a, s) => (s[1].kind.steps.value = "42")),
    draft((p, a, s) => (s[1].kind.steps = JSON.parse('{"kind":"Number","value":42,"__proto__":{}}'))),
  ]) {
    assert.throws(() => validateProject(value), /Unsupported|Inconsistent/);
  }
});

test("limits nested structures and UTF-8 bytes before storage", () => {
  const deep = draft((p, a, s) => {
    for (let i = 0; i < 50; i++) s[1].kind = { type: "Forever", body: [{ id: "nested", kind: s[1].kind }] };
  });
  assert.throws(() => validateProject(deep), /complex/);
  const large = draft((p, a) => {
    a.comments = Array.from({ length: 80 }, (_, i) => ({
      id: "note" + i,
      x: 0,
      y: 0,
      text: "界".repeat(5000),
      collapsed: false,
      attached_to: null,
    }));
  });
  assert.ok(JSON.stringify(large).length < MAX_PROJECT_BYTES);
  assert.throws(() => validateProject(large), /2 MiB/);
});

test("private free text with links and credential markers cannot be shared", () => {
  for (const text of [
    "token=example",
    "/home/user",
    "../file",
    "https://example.org",
    "C:\\private",
    "assets/images/cat.png",
  ]) {
    const p = draft(
      (project, a, stack) => (stack[1].kind = { type: "Say", text: { kind: "Text", value: text } }),
    );
    validateProject(p);
    assert.throws(() => validateProject(p, publish), /Private or external/);
  }
});
