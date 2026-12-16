import { start3D } from "../public/scene.js";
import starter from "../src/starter.json" with { type: "json" };

const num = (value) => ({ kind: "Number", value });
const text = (value) => ({ kind: "Text", value });
const op = (op, ...args) => ({ kind: "Op", op, args, saved: num(0) });
const block = (type, fields = {}) => ({ id: crypto.randomUUID(), kind: { type, ...fields } });
const script = (...instructions) => ({ id: crypto.randomUUID(), x: 0, y: 0, instructions });
const say = (text) => block("Say", { text });
const coord = (axis, i) => op("Round", op("Touch" + axis, num(i)));
export function touchProject(threeD = false) {
  const project = structuredClone(starter);
  if (threeD) start3D(project);
  const [player, ground] = project.actors;
  player.components = player.components.filter((c) => c.component !== "Body");
  const show = [op("TouchCount"), coord("X", 1), coord("Y", 1), coord("X", 2)].reduce((a, b) =>
    op("Join", a, op("Join", text("/"), b)),
  );
  player.strands = [script(block("WhenStarted"), block("Forever", { body: [say(show)] }))];
  ground.strands = [
    script(
      block("WhenTouched"),
      say(op("Join", text("Pressed "), op("TouchCount"))),
      block("ChangePosition", { axis: "X", by: num(1) }),
    ),
  ];
  project.scenes[0].actors = project.actors;
  return project;
}
