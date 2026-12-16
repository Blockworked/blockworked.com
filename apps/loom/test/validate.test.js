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

// UiEdit::Create writes UiWidget::default alongside the populated UiElement.
// Canvas children acquire a layout, other containers use flow placement.
function widget(id, kind, parent = "") {
  const paint = {
    background: null,
    text_color: null,
    text_size: null,
    border_color: null,
    border_width: null,
    radius: null,
    shadow: null,
    fonts: [],
    image_fit: null,
  };
  const style = Object.fromEntries(
    ["normal", "hover", "pressed", "disabled", "focused"].map((k) => [k, structuredClone(paint)]),
  );
  return {
    element: {
      id,
      kind,
      parent,
      anchor: "TopLeft",
      content: "",
      offset: [20, 20],
      size: [180, 40],
      modal: false,
      range: [0, 100],
      value: { kind: "Text", value: "" },
    },
    layout: null,
    style,
    class: "",
    bindings: [],
    items: [],
    tooltip: "",
    world_actor: "",
    scroll_target: "",
    tab_index: null,
    transition: 0,
  };
}
function interfaceDraft(change = () => {}) {
  return draft((p, a) => {
    a.components[0].placement.stretch = [0.5, -2, 1];
    const doc = p.world.interface;
    doc.theme = "HighContrast";
    doc.scale = "ScaleWithSize";
    const canvas = widget("canvas1-copy", "Canvas");
    const button = widget("canvas1-copy.button1", "Button", canvas.element.id);
    button.element.anchor = "BottomRight";
    button.element.offset = [-14.5, -12];
    button.element.content = "Next level";
    button.tooltip = "Continue";
    button.layout = {
      width: { Px: 180 },
      height: { Px: 40 },
      min_size: [0, 0],
      max_size: [0, 0],
      margin: [0, 0, 0, 0],
      padding: [0, 0, 0, 0],
      gap: 8,
      columns: 2,
      grow: 0,
      align: "Stretch",
      absolute: true,
      row_height: 32,
    };
    Object.assign(button.style.normal, {
      background: "#33445580",
      text_color: "#eeeeee",
      text_size: 15,
      radius: 4,
    });
    button.actions = [
      { on: "Click", run: { Broadcast: { message: "Next" } } },
      { on: "Change", run: { Broadcast: { message: "Updated" } } },
    ];
    const panel = widget("Options panel", "Panel");
    panel.element.modal = true;
    const options = widget("select1", "Select", panel.element.id);
    options.items = ["Game", "App"];
    const slider = widget("slider1", "Slider", panel.element.id);
    slider.element.range = [-25, 75];
    doc.widgets.push(button, canvas, panel, options, slider, widget("image1", "Image"));
    change(doc, button, canvas);
  });
}
test("GPUI Interface creation, flow, canvas sizing, duplication, styling and broadcasts survive sharing", () => {
  for (const project of [
    interfaceDraft(),
    interfaceDraft((doc, button) => {
      button.layout.width = button.layout.height = "Auto";
    }),
    interfaceDraft((doc, button) => {
      button.element.parent = "";
      button.layout.absolute = false;
      button.layout.width = { Percent: 25 };
      button.fx = { opacity: 1, offset: [5, 0], rotation: 0 };
      doc.theme = "Light";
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
    const project = interfaceDraft((doc, button) => {
      button.layout.width = { Percent: 25 };
      button.fx = { offset: [5, -10], rotation: 45, opacity: 0.75 };
      const kinds =
        "Label RichText Progress RadialProgress Tooltip Toggle Input Tabs Scrollbar List ListView VerticalBox HorizontalBox Grid WrapBox SizeBox Spacer";
      for (const kind of kinds.split(" ")) doc.widgets.push(widget(kind.toLowerCase() + "1", kind));
    });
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

test("widget hierarchy, asset paths, scripts and unknown styles stay out of browser drafts", () => {
  for (const change of [
    (doc) => doc.stylesheets.push("theme.blockstyle"),
    (doc) => (doc.widgets.at(-1).element.content = "image.png"),
    (doc, b) => b.style.normal.fonts.push("font.ttf"),
    (doc, b) => (b.style.normal.background = "url(image.png)"),
    (doc, b) => (b.style.normal.radius = -1),
    (doc, b) => (b.style.hover.custom = true),
    (doc, b) => b.bindings.push({ source: "plugin" }),
    (doc, b) => (b.actions[0].run = { Script: { path: "script.wasm" } }),
    (doc, b) => (b.actions[0].run.Broadcast.payload = "binary"),
    (doc, b) => (b.actions[0] = null),
    (doc, b) => (b.actions[0].on = "Change"),
    (doc, b) => (b.element.value = { kind: "Structured", value: {} }),
    (doc, b) => (b.layout.height = { Px: 0 }),
    (doc, b) => (b.layout.height = { Percent: 101 }),
    (doc, b) => (b.layout.height = { Percent: 25, Px: 40 }),
    (doc, b) => (b.fx = { opacity: 2, rotation: 0, offset: [0, 0] }),
    (doc, b) => (b.fx = { opacity: 1, rotation: "90deg", offset: [0, 0] }),
    (doc, b) => (b.fx = { opacity: 1, rotation: 0, offset: [0, 0], scale: 2 }),
    (doc, b) => (b.element.kind = "WebView"),
    (doc, b) => (b.element.id = "__tooltip"),
    (doc, b) => (b.element.parent = "missing"),
    (doc, b, c) => (c.element.parent = c.element.id),
    (doc, b, c) => (c.element.id = b.element.id),
    (doc, b, c) => (c.element.parent = b.element.id),
    (doc) => (doc.widgets[4].element.range = [1, 0]),
    (doc) =>
      (doc.widgets = Array.from({ length: 34 }, (_, i) => widget("p" + i, "Panel", i ? "p" + (i - 1) : ""))),
  ])
    assert.throws(() => validateProject(interfaceDraft(change)), /Unsupported|Image|Interface/);
  const mismatch = interfaceDraft();
  mismatch.scenes[0].world.interface.widgets[0].tooltip = "different";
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
