// Each cover is the opening scene. The same actors and editable blocks run in Game View.
export const examples = [
  {
    id: "sunset-hop",
    title: "Sunset Hop",
    kind: "game",
    description:
      "Reach the golden star. Hold Left or Right to roll and press Space to jump between floating islands. Press R to start over.",
  },
  {
    id: "orbit-dial",
    title: "Orbit Dial",
    kind: "game",
    description:
      "Press Space when either end of the spinning hand touches the mint target. A green flash means you locked on. Try several in a row!",
  },
  {
    id: "bloom-keys",
    title: "Bloom Keys",
    kind: "app",
    description:
      "Play the garden with A, S, D and F, from left to right. Tap a rhythm or press several keys together to spin the flowers.",
  },
];

const uid = () => crypto.randomUUID().replaceAll("-", "");
const num = (value) => ({ kind: "Number", value });
const text = (value) => ({ kind: "Text", value });
const op = (op, ...args) => ({ kind: "Op", op, args, saved: num(0) });
const block = (type, fields = {}) => ({ id: uid(), kind: { type, ...fields } });
const key = (key) => block("WhenKeyPressed", { key });
const wait = (seconds) => block("Wait", { duration: num(seconds) });
const say = (words) => block("Say", { text: text(words) });
const turn = (degrees) => block("Turn", { axis: "Z", degrees: num(degrees) });
const tint = (hex) => block("SetColor", { color: text(hex) });
const scale = (factor) => block("SetScale", { factor: num(factor) });
const everyFrame = (...body) => [block("WhenStarted"), block("Forever", { body })];
const when = (condition, ...body) => block("If", { condition, body });
const point = (x, y) => ({ x: num(x), y: num(y), z: num(0) });
function script(actor, y, ...instructions) {
  actor.strands.push({ id: uid(), x: 48, y, instructions });
}

export function buildExample(id, blankProject) {
  const example = examples.find((ex) => ex.id === id);
  if (!example) return null;
  const project = structuredClone(blankProject);
  const [player, ground] = project.actors;
  project.name = example.title;
  project.actors = [];
  project.scenes[0].actors = project.actors;
  project.scenes[0].world = project.world;

  function shape(name, x, y, layer, visual, angle = 0, body) {
    const actor = structuredClone(player);
    actor.id = uid();
    actor.name = name;
    actor.components = [
      { component: "Place", placement: { position: [x, y, 0], rotation: [0, 0, angle], scale: 1 } },
      { component: "Look", visual },
      { component: "Render", visible: true, layer },
    ];
    if (body) actor.components.push(structuredClone(body.components.find((c) => c.component === "Body")));
    project.actors.push(actor);
    return actor;
  }
  const circle = (name, x, y, radius, color, layer, body) =>
    shape(name, x, y, layer, { shape: "Circle", radius, color }, 0, body);
  const rect = (name, x, y, w, h, color, layer, angle = 0, body) =>
    shape(name, x, y, layer, { shape: "Rect", size: [w, h], color }, angle, body);

  if (id === "sunset-hop") {
    project.world.background = "#F59C85";
    const ball = circle("Jumper", -345, -95, 24, "#FFFCDF", 8, player);
    const position = (axis) => op("MyPosition", text(axis));
    const reset = () => [block("GoTo", point(-345, -95)), block("SetVelocity", point(0, 0)), say("")];
    script(ball, 36, key("space"), when(op("IsGrounded", text("")), block("SetVelocity", point(0, 515))));
    script(
      ball,
      215,
      ...everyFrame(
        ...["left arrow", "right arrow"].map((k, i) =>
          when(op("KeyDown", text(k)), block("ChangePosition", { axis: "X", by: num(i ? 4.5 : -4.5) })),
        ),
        when(op("Lt", position("Y"), num(-275)), ...reset()),
        when(
          op("And", op("Gt", position("X"), num(335)), op("Gt", position("Y"), num(86))),
          say("You made it!"),
          wait(1.4),
          ...reset(),
        ),
      ),
    );
    script(ball, 960, key("r"), ...reset());
    circle("Sun glow", -162, 88, 125, "#FFB57F", 0);
    circle("Sun", -162, 88, 100, "#FFE498", 1);
    for (const [i, x] of [-375, 45].entries()) {
      rect("Cloud " + (i + 1), x, 153 + i * 40, 118, 11, "#FFD4AD", 2);
      rect("Wisp " + (i + 1), x + 42, 132 + i * 40, 65, 7, "#FFD4AD", 2);
    }
    for (const [i, x] of [-369, -61, 237, 411].entries()) {
      rect("Peak " + (i + 1), x, [-111, -157, -124, -136][i], 220, 220, "#D57580", 2, 45);
    }
    for (const [i, x] of [-345, -115, 115, 345].entries()) {
      const y = -129 + i * 63;
      rect("Island " + (i + 1), x, y - 70, 108, 108, "#503358", 3, 45);
      rect("Ledge " + (i + 1), x, y, 162, 20, "#452F52", 4, 0, ground);
      rect("Grass " + (i + 1), x, y + 6, 162, 8, "#78E8BA", 5);
    }
    for (const [i, x] of [-230, 0, 230].entries()) {
      rect("Spark " + (i + 1), x, 20 + i * 63, 15, 15, "#FFFAC0", 6, 45);
    }
    circle("Star halo", 345, 141, 41, "#E97157", 6);
    for (const angle of [0, 45]) rect("Star " + angle, 345, 141, 42, 42, "#FFF383", 7, angle);
  }

  if (id === "orbit-dial") {
    project.world.background = "#12132F";
    const hand = rect("Hand", 0, 0, 366, 14, "#FFE6B8", 7, 36);
    const angle = () => op("Mod", op("MyRotation", text("Z")), num(180));
    script(hand, 36, ...everyFrame(turn(2)));
    script(
      hand,
      210,
      key("space"),
      block("IfElse", {
        condition: op("And", op("Gt", angle(), num(77)), op("Lt", angle(), num(103))),
        then_body: [tint("#57F9CB"), say("Locked!")],
        else_body: [tint("#FF5478"), say("Try again!")],
      }),
      wait(0.6),
      tint("#FFE6B8"),
      say(""),
    );
    circle("Outer ring", 0, 0, 227, "#5556AB", 0);
    circle("Dial", 0, 0, 220, "#242451", 1);
    circle("Inner ring", 0, 0, 136, "#393879", 2);
    circle("Center", 0, 0, 131, "#1B1D46", 3);
    for (let i = 0; i < 12; i++) {
      const theta = (i * Math.PI) / 6;
      rect("Tick " + (i + 1), 192 * Math.cos(theta), 192 * Math.sin(theta), 20, 6, "#9C9DE2", 4, i * 30);
    }
    circle("Target", 0, 179, 34, "#57F9CB", 5);
    circle("Bullseye", 0, 179, 17, "#203866", 6);
    circle("Pivot", 0, 0, 25, "#FF806B", 8);
    circle("Pin", 0, 0, 11, "#FFF0D7", 9);
    for (const side of [-1, 1]) {
      for (const [i, y] of [134, -86, 4, -176].entries()) {
        const size = [17, 8, 10, 21][i];
        rect(
          "Starlight " + side + " " + i,
          side * [309, 380, 337, 293][i],
          y * side,
          size,
          size,
          i % 2 ? "#FF977B" : "#A3AEFF",
          0,
          45,
        );
      }
    }
  }

  if (id === "bloom-keys") {
    project.world.background = "#F9EDCD";
    for (const [i, k] of ["a", "s", "d", "f"].entries()) {
      const name = k.toUpperCase();
      const x = -303 + i * 202,
        y = [62, 126, 36, 100][i];
      const color = ["#EF584E", "#FFAE19", "#8563DB", "#EC7197"][i];
      for (const tilt of [0, 45, 90, 135]) {
        const petal = rect(name + " petal " + tilt, x, y, 148, 47, color, 4, tilt + 12);
        script(
          petal,
          36,
          key(k),
          scale(1.29),
          block("Repeat", { count: num(12), body: [turn(10)] }),
          scale(1),
        );
      }
      const center = circle(name + " heart", x, y, 32, "#452C43", 5);
      script(center, 36, key(k), tint("#FFEB84"), wait(0.21), tint("#452C43"));
      rect(name + " stem", x, (y - 270) / 2, 12, y + 270, "#1F7462", 1);
      rect(name + " leaf", x + (i % 2 ? 33 : -33), -123 + i * 10, 70, 70, "#57AA6A", 2, 45);
    }
    rect("Meadow", 0, -237, 960, 68, "#1F7462", 3);
  }
  return project;
}
