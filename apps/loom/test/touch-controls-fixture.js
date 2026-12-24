import { library } from "../public/model-data.js";
import starter from "../src/starter.json" with { type: "json" };

const text = (value) => ({ kind: "Text", value });
const op = (op, ...args) => ({ kind: "Op", op, args, saved: { kind: "Number", value: 0 } });
const block = (type, fields = {}) => ({ id: crypto.randomUUID(), kind: { type, ...fields } });
const script = (...instructions) => ({ id: crypto.randomUUID(), x: 0, y: 0, instructions });

export const hopPicture = "image-" + "e".repeat(32);
export const jumpPicture = "image-" + "d".repeat(32);

// Says which of Jump, Right arrow and Q are held, and counts Q's presses. Its
// Jump button wears a green picture, and `own` adds the game's own red one.
export function touchControlsProject({ own = false } = {}) {
  const project = structuredClone(starter);
  const [player, ground] = project.actors;
  player.components = player.components.filter((c) => c.component !== "Body");
  const reads = [
    op("ActionDown", text("Jump")),
    op("KeyDown", text("left arrow")),
    op("KeyDown", text("right arrow")),
    op("KeyDown", text("q")),
  ].reduce((a, b) => op("Join", a, op("Join", text("/"), b)));
  player.strands = [
    script(block("WhenStarted"), block("Forever", { body: [block("Say", { text: reads })] })),
    script(block("WhenKeyPressed", { key: "q" }), block("ChangePosition", { axis: "X", by: { kind: "Number", value: 1 } })),
  ];
  ground.strands = [];
  project.scenes[0].actors = project.actors;
  const pixels = (color) => [color.repeat(16)];
  const saved = library(project, true);
  saved[jumpPicture] = { name: "jump.png", width: 4, height: 4, pixels: pixels("00ff00ff") };
  saved[hopPicture] = { name: "hop.png", width: 4, height: 4, pixels: pixels("ff0000ff") };
  project.settings.input.actions = [
    { name: "Jump", bindings: [{ binding: "Key", key: "space" }], touch_image: jumpPicture, touch_label: "Hop" },
  ];
  if (own)
    project.world.interface = {
      nodes: [
        {
          name: "hop",
          widget: { kind: "Image", image: hopPicture },
          place: {
            mode: { Anchored: { anchor_min: [0.5, 0], anchor_max: [0.5, 0], pivot: [0.5, 0], position: [0, 20] } },
            size: [80, 80],
          },
          touch: { control: "Hold", action: "Jump" },
        },
      ],
    };
  project.scenes[0].world = project.world;
  return project;
}
