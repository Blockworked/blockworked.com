import { addGpuiDefaults } from "./gpui-defaults.js";
import { start3D } from "../public/scene.js";
import { strict as assert } from "node:assert";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { MAX_PROJECT_BYTES, validateProject } from "../src/validate.js";
import starter from "../src/starter.json" with { type: "json" };

// Actual GPUI download with WHEN STARTED and Move 42.
const exported = JSON.parse(readFileSync(new URL("fixtures/starter.blockloom", import.meta.url)));
const publish = { publish: true };

test("web multiplayer only accepts an explicit opt-in with a supported player limit and no LAN discovery", () => {
  const project = structuredClone(starter);
  const defaults = { enabled: true, max_guests: 8, port: 7777, announce: false };
  project.multiplayer = defaults;
  validateProject(project, publish);
  for (const change of [
    { enabled: "yes" },
    { max_guests: 0 },
    { max_guests: 1.5 },
    { max_guests: 9 },
    { max_guests: 99 },
    { port: 4444 },
    { announce: true },
    { url: "local" },
  ]) {
    project.multiplayer = { ...defaults, ...change };
    assert.throws(() => validateProject(project), /network settings/);
  }
});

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
    draft((p) => p.world.interface.nodes.push({ name: "a", script: "unsupported" })),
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
    a.comments = Array.from({ length: 300 }, (_, i) => ({
      id: "note" + i,
      x: 0,
      y: 0,
      text: "界".repeat(5000),
      collapsed: false,
      attached_to: null,
    }));
  });
  assert.ok(JSON.stringify(large).length < MAX_PROJECT_BYTES);
  assert.throws(() => validateProject(large), /8 MiB/);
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

// A screen as Blockloom's designer writes it: a tree of named nodes, each
// with only the fields its kind uses.
function node(name, widget, extra = {}) {
  return { name, widget, place: { mode: "Flow", size: [0, 0] }, ...extra };
}
function interfaceDraft(change = () => {}) {
  return draft((p, a) => {
    a.components[0].placement.stretch = [0.5, -2, 1];
    const doc = p.world.interface;
    doc.theme = "HighContrast";
    doc.scale = "ScaleWithSize";
    const button = node(
      "play",
      { kind: "Button", caption: "Next level" },
      {
        place: {
          mode: { Anchored: { anchor_min: [1, 1], anchor_max: [1, 1], pivot: [1, 1], position: [-14.5, -12] } },
          size: [180, 40],
        },
        tooltip: "Continue",
        actions: [{ on: "Click", run: { Broadcast: { message: "Next" } } }],
      },
    );
    const panel = node("options", { kind: "Panel", title: "Options", modal: true }, {
      children: [node("label1", { kind: "Label", text: "Volume" }), button],
    });
    doc.nodes.push(panel);
    p.world.screens = [{ screen: "pause.blockui", open: false }];
    change(doc, button, panel, p);
  });
}
test("Interface screens in the tree format survive saving and sharing", () => {
  for (const project of [
    interfaceDraft(),
    interfaceDraft((doc) => (doc.stylesheets = ["theme.blockstyle"])),
    interfaceDraft((doc, b, panel, p) => {
      p.settings.style = "game.blockstyle";
      p.settings.screens = [{ screen: "hud.blockui", open: true, inputs: { lives: 3 } }];
      doc.theme = "Light";
    }),
    interfaceDraft((doc, b, panel) => {
      b.access = { label: "Next level", role: "Button" };
      panel.access = { role: "Group" };
    }),
  ]) {
    const before = JSON.stringify(project);
    validateProject(project);
    validateProject(JSON.parse(before), publish);
    assert.equal(JSON.stringify(project), before);
  }
});

const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
test(
  "the browser's Rust Project decoder accepts Interface and Inspector edits",
  {
    skip: !existsSync(bundle) && "Build the browser editor to test the Rust decoder",
  },
  async () => {
    const project = interfaceDraft();
    validateProject(project, publish);
    const { default: init, Preview } = await import("../public/blockloom_web.js");
    globalThis.document = { getElementById: () => null };
    try {
      await init({ module_or_path: gunzipSync(readFileSync(bundle)) });
      const vm = new Preview(JSON.stringify(project));
      try {
        const actors = JSON.parse(vm.step(1 / 60, "[]"));
        assert.deepEqual(actors[0].components[0].placement.stretch, [0.5, -2, 1]);
      } finally {
        vm.free();
      }
    } finally {
      delete globalThis.document;
    }
  },
);

test("bad interface versions, file names, keys and sizes stay out of browser drafts", () => {
  const deep = (n) => (n ? node("n" + n, { kind: "Panel" }, { children: [deep(n - 1)] }) : node("leaf", { kind: "Label" }));
  for (const change of [
    (doc) => (doc.version = 1),
    (doc) => (doc.widgets = []),
    (doc) => (doc.stylesheets = ["../theme.blockstyle"]),
    (doc) => (doc.stylesheets = ["assets/theme.blockstyle"]),
    (doc) => (doc.stylesheets = ["theme.css"]),
    (doc) => (doc.theme = "Neon"),
    (doc, b) => (b.script = "script.wasm"),
    (doc, b) => (b.widget = "Button"),
    (doc, b) => (b.children = [null]),
    (doc) => (doc.nodes = [deep(40)]),
    (doc) => (doc.nodes = Array.from({ length: 2 }, (_, i) => node("p" + i, { kind: "Panel" }, { children: Array.from({ length: 256 }, (_, j) => node("c" + j, { kind: "Label" })) }))),
    (doc, b, panel, p) => (p.world.screens = [{ screen: "C:\\pause.blockui" }]),
    (doc, b, panel, p) => (p.world.screens = [{ screen: "pause.blockui" }, { screen: "pause.blockui" }]),
    (doc, b, panel, p) => (p.world.screens = [{ screen: "pause.blockui", open: "yes" }]),
    (doc, b, panel, p) => (p.world.screens = [{ screen: "pause.blockui", extra: 1 }]),
    (doc, b, panel, p) => (p.world.screens = Array.from({ length: 17 }, (_, i) => ({ screen: i + ".blockui" }))),
    (doc, b, panel, p) => (p.settings.style = ".hidden.blockstyle"),
    (doc, b) => (b.access = { label: "Next\nlevel" }),
    (doc, b) => (b.access = { label: "x".repeat(201) }),
    (doc, b) => (b.access = { role: "Banner" }),
    (doc, b) => (b.access = { label: "Play", speak: true }),
    (doc, b) => (b.access = "Play"),
  ])
    assert.throws(() => validateProject(interfaceDraft(change)), /Unsupported|Invalid interface|Interface|interface screen|complex|Spoken/);
  const mismatch = interfaceDraft();
  mismatch.scenes[0].world.interface.nodes[0].children[0].widget.text = "different";
  assert.throws(() => validateProject(mismatch), /Inconsistent/);
});
test("Interface strings retain publication restrictions and Inspector edits stay bounded", () => {
  const privateText = interfaceDraft((doc, b) => (b.actions[0].run.Broadcast.message = "token=private"));
  validateProject(privateText);
  assert.throws(() => validateProject(privateText, publish), /Private or external/);
  for (const stretch of [null, [1, 1], [1, 1, 1001], ["1", 1, 1]]) {
    assert.throws(
      () => validateProject(draft((p, a) => (a.components[0].placement.stretch = stretch))),
      /Unsupported/,
    );
  }
  assert.throws(
    () => validateProject(draft((p, a) => (a.components[3].physics.extra = "unrecognized"))),
    /Unsupported/,
  );
});

test("GPUI lighting and cloud defaults round-trip without enabling unsupported fields", () => {
  for (const sample of [starter, start3D(structuredClone(starter))]) {
    const game = structuredClone(sample);
    game.scenes[0].actors = game.actors;
    const world = game.scenes.find((s) => s.id === game.active_scene).world;
    addGpuiDefaults(world);
    game.world = world;
    validateProject(game);
    world.clouds.blockiness = 1;
    assert.throws(() => validateProject(game));
    world.clouds.blockiness = 0;
    world.lighting2d.bounce = 5;
    assert.throws(() => validateProject(game));
  }
});
