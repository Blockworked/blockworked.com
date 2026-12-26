import { henhouse } from "./starter-henhouse.js";
import { hockey } from "./starter-hockey.js";
import { cradle } from "./starter-cradle.js";
import { doorways } from "./starter-doorways.js";
import { marble } from "./starter-marble.js";
import { workshop } from "./starter-workshop.js";
import { bodyComponent } from "../public/scene.js";
import { defaults } from "../public/surface-defaults.js";
import { crossing } from "./starter-crossing.js";

// Each cover is the opening scene. The same actors and editable blocks run in Game View.
export const examples = [
  {
    id: "platformer",
    title: "Platformer",
    kind: "game",
    description:
      "Collect three coins on the way to the flag. Move with the arrow keys, jump with Space and restart with R.",
  },
  {
    id: "penalty-kicks",
    title: "Penalty kicks",
    kind: "game",
    description:
      "Aim with Left and Right and press Space to kick. Online, hold Left or Right as you kick to pick a corner, or move the keeper to save. Swap after five shots.",
  },
  {
    id: "pixel-art",
    title: "Pixel editor",
    kind: "app",
    description: "Choose a color with keys 1 to 6. Use the arrows to move, Space to paint and C to clear.",
  },
  {
    id: "crossing",
    title: "Crossing",
    kind: "game",
    dimension: "3D",
    description:
      "Get the turtle across both streets. Tap the arrow keys to move one tile. L switches day and night. R restarts.",
  },
  {
    id: "marble-run",
    title: "Marble run",
    kind: "game",
    dimension: "3D",
    description:
      "Press Space to launch. Steer left, right and left again through the three gates. Space resets the marble.",
  },
  {
    id: "doorways",
    title: "Doorways",
    kind: "game",
    dimension: "3D",
    description:
      "Press 2 or 3 to look through the doorway and 1 for the overview. D sends the crate through and A pulls the paddle back. S returns the crate and W resets the other paddle.",
  },
  {
    id: "workshop",
    title: "Desk fan",
    kind: "app",
    dimension: "3D",
    description:
      "Try speeds 1, 2 and 3. Space stops the blades. L switches the lamp. You can also tap the buttons and lampshade.",
  },
  {
    id: "air-hockey",
    title: "Air hockey",
    kind: "game",
    dimension: "3D",
    description:
      "Move the blue paddle with Up and Down. Space serves. Hit the puck off-center to bank a shot. First to three wins.",
  },
  {
    id: "cradle",
    title: "Newton’s cradle",
    kind: "app",
    dimension: "3D",
    description:
      "Click an end ball or press Left or Right to set it swinging.",
    // Match Studio's linear output and ambient light in the player's exposure units.
    player_world: {
      post: { tonemapping: "None", exposure_ev: 11 },
      lighting: { ambient_brightness: 720 },
    },
  },
  {
    id: "henhouse",
    title: "Henhouse",
    kind: "game",
    dimension: "3D",
    description:
      "Find three eggs in a voxel chicken run. Move with WASD or the arrows. Hold Space to jump onto a nest. R starts over.",
  },
];

// Keep previously shared URLs and browser drafts reachable outside Discover.
const previous = [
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

export const findExample = (id) => examples.find((ex) => ex.id === id) ?? previous.find((ex) => ex.id === id);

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
  const example = findExample(id);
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

  if (example.dimension === "3D") {
    project.world.mode = "ThreeD";
    project.world.gravity = [0, -9.81, 0];
    function make(name, pos, visual, body, rotation = [0, 0, 0]) {
      const actor = shape(name, 0, 0, 0, visual);
      Object.assign(actor.components[0].placement, { position: pos, rotation });
      if (body) actor.components.push(bodyComponent(body));
      return actor;
    }
    const box = (name, pos, size, color, body, rotation) =>
      make(name, pos, { shape: "Cuboid", size, color }, body, rotation);
    const sphere = (name, pos, radius, color, body) =>
      make(name, pos, { shape: "Sphere", radius, color }, body);
    function surface(actor, overrides) {
      const part = structuredClone(defaults.Material);
      Object.assign(part.material, overrides);
      actor.components.push(part);
      return part.material;
    }
    const vec = (x, y, z) => ({ x: num(x), y: num(y), z: num(z) });
    const build = { crossing, "marble-run": marble, doorways, workshop, "air-hockey": hockey, cradle, henhouse }[id];
    build(project, { box, sphere, script, key, say, num, text, op, block, when, everyFrame, vec, surface });
    return project;
  }
  const scene = { project, rect, circle, player, ground };
  if (id === "platformer") platformer(scene);
  if (id === "penalty-kicks") penalties(scene);
  if (id === "pixel-art") pixelArt(scene);

  if (id === "sunset-hop") {
    project.world.background = "#F59C85";
    const ball = circle("Jumper", -345, -95, 24, "#FFFCDF", 8, player);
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
  // Put the actors with editable scripts above the scenery in Studio.
  if (examples.includes(example))
    project.actors.sort((a, b) => Number(!a.strands.length) - Number(!b.strands.length));
  return project;
}

const variable = (name) => ({ kind: "Var", name });
const set = (name, value) => block("SetVariable", { name, value });
const add = (name, amount) => block("ChangeVariable", { name, value: num(amount) });
const held = (name) => op("KeyDown", text(name));
const position = (axis) => op("MyPosition", text(axis));
const other = (name, axis) => op("ActorPosition", text(name), text(axis));
const move = (axis, amount) => block("ChangePosition", { axis, by: num(amount) });
const either = (condition, then_body, else_body) => block("IfElse", { condition, then_body, else_body });
const go = (x, y) => block("GoTo", { x, y, z: num(0) });
const visible = (visible) => block("SetVisible", { visible });
const broadcast = (name) => block("Broadcast", { name });
const receive = (name) => block("WhenMessage", { name });
const distance = (name) => op("DistanceTo", text(name));
const equals = (name, n) => op("Eq", variable(name), num(n));
const sayValue = (value) => block("Say", { text: value });

function follow(actor, target, dx, dy) {
  script(
    actor,
    36,
    ...everyFrame(go(op("Add", other(target, "X"), num(dx)), op("Add", other(target, "Y"), num(dy)))),
  );
}

function platformer({ project, rect, circle, player, ground }) {
  project.world.background = "#182443";
  project.globals.push({ name: "coins", value: num(0) });
  const runner = rect("Player", -395, -82, 42, 44, "#F6FAEF", 10, 0, player);
  script(runner, 36, key("space"), when(op("IsGrounded", text("")), block("SetVelocity", point(0, 510))));
  script(
    runner,
    286,
    ...everyFrame(
      when(held("left arrow"), move("X", -4)),
      when(held("right arrow"), move("X", 4)),
      when(op("Lt", position("Y"), num(-260)), broadcast("Restart")),
      when(
        op("Lt", distance("Flagpole"), num(44)),
        sayValue(op("Join", variable("coins"), text(" of 3 coins"))),
        wait(1.6),
        broadcast("Restart"),
      ),
    ),
  );
  script(runner, 1060, key("r"), broadcast("Restart"));
  script(
    runner,
    1210,
    receive("Restart"),
    block("GoTo", point(-395, -82)),
    block("SetVelocity", point(0, 0)),
    set("coins", num(0)),
    say(""),
  );
  for (const dx of [-3, 10]) {
    follow(rect(dx < 0 ? "Left eye" : "Right eye", -395 + dx, -79, 6, 11, "#192042", 11), "Player", dx, 3);
  }

  circle("Moon", -235, 147, 55, "#FFF1BA", 0);
  circle("Moon shadow", -211, 164, 50, project.world.background, 1);
  for (const [i, [x, y]] of [
    [-422, 126],
    [-336, 205],
    [-124, 96],
    [-75, 181],
    [28, 121],
    [122, 200],
    [303, 217],
    [258, 138],
    [64, 53],
  ].entries()) {
    rect("Star " + (i + 1), x, y, i % 3 ? 4 : 7, i % 3 ? 4 : 7, "#97B8DC", 0);
  }
  const skyline = [-28, -60, -105, -60, -110, -35, 27, -51, 22, 58, 10, -55, 28, 51, -65];
  for (const [i, top] of skyline.entries()) {
    const x = -448 + i * 64;
    rect("Distant building " + (i + 1), x, (top - 270) / 2, 64, 270 + top, "#2D4062", 2);
    if (i % 3 === 0) rect("Antenna " + (i + 1), x, top + 24, 5, 48, "#2D4062", 2);
  }
  const roofs = [
    [-395, -104, 170],
    [-195, -26, 126],
    [5, -60, 130],
    [205, 32, 106],
    [402, 99, 156],
  ];
  for (const [i, [x, top, width]] of roofs.entries()) {
    const n = i + 1;
    rect("Roof " + n, x, top - 8, width, 16, "#92B7CC", 5, 0, ground);
    rect("Building " + n, x, (top - 270) / 2, width - 16, top + 270, "#0E142B", 4);
    for (let row = 0; row < 4; row++) {
      const y = top - 49 - row * 52;
      if (y < -250) break;
      for (const col of [-1, 1]) {
        const lit = (n * 3 + row * 7 + col) % 5 < 2;
        rect(
          "Window " + n + "." + row + (col < 0 ? "L" : "R"),
          x + col * 22,
          y,
          22,
          30,
          lit ? "#FFBA62" : "#293854",
          5,
        );
      }
    }
    if (i === 0 || i === roofs.length - 1) continue;
    const coin = circle("Coin " + i, x, top + 44, 15, "#FFD84A", 7);
    coin.variables.push({ name: "collected", value: num(0) });
    script(
      coin,
      36,
      ...everyFrame(
        when(
          op("And", equals("collected", 0), op("Lt", distance("Player"), num(39))),
          visible(false),
          set("collected", num(1)),
          add("coins", 1),
        ),
      ),
    );
    script(coin, 460, receive("Restart"), set("collected", num(0)), visible(true));
  }
  rect("Flagpole", 384, 142, 6, 86, "#E4EAF1", 6);
  rect("Flag", 411, 171, 48, 30, "#FF5157", 7);
  rect("Flag fold", 442, 164, 14, 30, "#CF334A", 6);
}

function penalties({ project, rect, circle }) {
  const turf = "#28895E",
    chalk = "#FCFFF0",
    navy = "#142440";
  project.world.background = turf;
  project.multiplayer = { enabled: true, max_guests: 1, port: 7777, announce: false };
  const globals = { shots: 0, goals: 0, kicking: 0, saved: 0, shooter: 1, "space held": 0, target: 0, sweep: 4 };
  for (const [name, value] of Object.entries(globals)) project.globals.push({ name, value: num(value) });
  const online = () => op("PlayerConnected", num(2));
  const shooter = () => variable("shooter");
  const keeperPlayer = () => op("Sub", num(3), shooter());
  const pressed = (player, name) => op("PlayerKeyDown", player, text(name));
  const announce = () => sayValue(op("Join", op("Join", text("Player "), shooter()), text(" shoots")));
  const ball = circle("Ball", 0, -130, 20, chalk, 12);
  const glide = (x, y, seconds) =>
    block("Glide", { x, y: num(y), z: num(0), seconds: num(seconds), easing: "Linear" });
  const newRound = () => [set("shots", num(0)), set("goals", num(0)), broadcast("Clear score")];
  script(
    ball,
    36,
    ...everyFrame(
      either(
        pressed(shooter(), "space"),
        [
          when(
            op("And", equals("space held", 0), equals("kicking", 0)),
            set("kicking", num(1)),
            broadcast("Kick"),
          ),
          set("space held", num(1)),
        ],
        [set("space held", num(0))],
      ),
    ),
  );
  script(
    ball,
    420,
    receive("Kick"),
    when(equals("shots", 5), ...newRound()),
    say(""),
    // Both players see one screen, so an online shot has no marker and flies slower.
    either(
      online(),
      [
        set("target", num(0)),
        when(pressed(shooter(), "left arrow"), set("target", num(-125))),
        when(pressed(shooter(), "right arrow"), set("target", num(125))),
        glide(variable("target"), 121, 0.55),
      ],
      [glide(other("Aim", "X"), 121, 0.42)],
    ),
    add("shots", 1),
    either(
      op("Lt", distance("Keeper"), num(74)),
      [set("saved", num(1)), say("Saved"), glide(position("X"), 22, 0.16)],
      [set("saved", num(0)), add("goals", 1), glide(position("X"), 193, 0.12)],
    ),
    broadcast("Mark shot"),
    wait(0.55),
    say(""),
    go(num(0), num(-130)),
    when(
      equals("shots", 5),
      sayValue(op("Join", variable("goals"), text(" out of 5"))),
      when(
        online(),
        set("shooter", keeperPlayer()),
        sayValue(
          op(
            "Join",
            op("Join", variable("goals"), text(" out of 5. Player ")),
            op("Join", shooter(), text(" shoots next")),
          ),
        ),
      ),
    ),
    set("kicking", num(0)),
  );
  script(
    ball,
    1500,
    block("WhenPlayerJoins", { player: "2" }),
    when(equals("kicking", 0), ...newRound(), announce()),
  );
  script(ball, 1760, block("WhenPlayerLeaves", { player: "2" }), set("shooter", num(1)), say(""));
  follow(circle("Ball shadow", 5, -136, 21, "#1B633F", 10), "Ball", 5, -6);
  follow(circle("Ball patch", 0, -130, 7, navy, 13), "Ball", 0, 0);
  const aim = circle("Aim", -125, 155, 21, "#FFCF28", 8);
  script(
    aim,
    36,
    ...everyFrame(
      either(
        online(),
        [visible(false)],
        [
          visible(true),
          when(
            equals("kicking", 0),
            when(op("And", held("left arrow"), op("Gt", position("X"), num(-160))), move("X", -5)),
            when(op("And", held("right arrow"), op("Lt", position("X"), num(160))), move("X", 5)),
          ),
        ],
      ),
    ),
  );
  const center = circle("Aim center", -125, 155, 13, "#184F43", 9);
  follow(center, "Aim", 0, 0);
  script(center, 260, ...everyFrame(either(online(), [visible(false)], [visible(true)])));
  const keeper = rect("Keeper", 30, 119, 112, 24, "#F57517", 7);
  script(
    keeper,
    36,
    ...everyFrame(
      either(
        online(),
        [
          when(op("And", pressed(keeperPlayer(), "left arrow"), op("Gt", position("X"), num(-146))), move("X", -4)),
          when(op("And", pressed(keeperPlayer(), "right arrow"), op("Lt", position("X"), num(146))), move("X", 4)),
        ],
        [
          block("ChangePosition", { axis: "X", by: variable("sweep") }),
          when(op("Gt", position("X"), num(144)), set("sweep", num(-4))),
          when(op("Lt", position("X"), num(-144)), set("sweep", num(4))),
        ],
      ),
    ),
  );
  for (const sign of [-1, 1]) {
    const side = sign < 0 ? "Left" : "Right";
    follow(rect(side + " glove", 30 + sign * 56, 116, 21, 32, chalk, 8), "Keeper", sign * 56, -3);
    follow(rect(side + " cuff", 30 + sign * 43, 119, 7, 24, navy, 8), "Keeper", sign * 43, 0);
    follow(rect(side + " boot", 30 + sign * 17, 142, 16, 30, navy, 6), "Keeper", sign * 17, 23);
  }
  follow(rect("Keeper shadow", 36, 110, 130, 30, "#1B633F", 5), "Keeper", 6, -9);
  follow(circle("Head", 30, 116, 21, "#C97948", 9), "Keeper", 0, -3);
  follow(circle("Hair", 30, 122, 20, navy, 10), "Keeper", 0, 3);
  follow(rect("Shirt", 30, 112, 52, 49, "#FFB829", 8), "Keeper", 0, -7);

  for (let i = 0; i < 6; i++) rect("Mown strip " + (i + 1), -440 + i * 160, 0, 80, 540, "#2F9667", 0);
  rect("Goal line", 0, 125, 960, 6, chalk, 1);
  for (const sign of [-1, 1]) rect(sign < 0 ? "Left line" : "Right line", sign * 320, 30, 6, 190, chalk, 1);
  rect("Goal area", 0, -66, 646, 6, chalk, 1);
  rect("Post shadow", 9, 175, 400, 110, "#1B633F", 1);
  rect("Net shadow", 0, 177, 388, 102, "#174E43", 2);
  for (let x = -180; x <= 180; x += 20) rect("Net column " + (x / 20 + 10), x, 177, 2, 100, "#468573", 3);
  for (let i = 1; i < 5; i++) rect("Net row " + i, 0, 125 + i * 20, 380, 2, "#468573", 3);
  rect("Crossbar", 0, 228, 400, 12, chalk, 4);
  for (const sign of [-1, 1]) rect(sign < 0 ? "Left post" : "Right post", sign * 194, 175, 12, 108, chalk, 4);
  rect("Penalty mark", 0, -130, 42, 7, chalk, 1);
  rect("Scoreboard", 0, -220, 234, 46, navy, 3);
  for (let i = 1; i <= 5; i++) {
    const light = circle("Shot " + i, (i - 3) * 42, -220, 12, "#52657A", 4);
    script(
      light,
      36,
      receive("Mark shot"),
      when(
        equals("shots", i),
        block("IfElse", {
          condition: equals("saved", 1),
          then_body: [tint("#FF6659")],
          else_body: [tint("#73F8A0")],
        }),
      ),
    );
    script(light, 510, receive("Clear score"), tint("#52657A"));
  }
}

function pixelArt({ project, rect }) {
  project.world.background = "#E1DDD2";
  const palette = ["#FFCB32", "#F47229", "#302E33", "#FFFBEE", "#4088CF", "#5D9D5A"];
  const duck = [
    "...YYY..",
    "..YYYK..",
    "..YYYYOO",
    "Y..YY...",
    "YYYYYY..",
    ".YOOYY..",
    "..YYY...",
    "..O.O...",
  ];
  const colors = { Y: palette[0], O: palette[1], K: palette[2], ".": palette[3] };
  project.globals.push({ name: "ink", value: text(palette[0]) });
  const cursor = rect("Cursor", -230, 175, 54, 54, "#C94350", 2);
  for (const [i, [k, axis, by, edge]] of [
    ["left arrow", "X", -50, -230],
    ["right arrow", "X", 50, 120],
    ["up arrow", "Y", 50, 175],
    ["down arrow", "Y", -50, -175],
  ].entries()) {
    script(cursor, 36 + i * 250, key(k), when(op("Neq", position(axis), num(edge)), move(axis, by)));
  }
  rect("Paint box", 227, 0, 82, 418, "#39393B", 0);
  const marker = rect("Selected color", 227, 165, 68, 64, "#FFFBEE", 1);
  for (const [i, color] of palette.entries()) {
    const y = 165 - i * 66;
    rect("Color " + (i + 1), 227, y, 54, 50, color, 2);
    script(marker, 36 + i * 200, key(String(i + 1)), set("ink", text(color)), go(num(227), num(y)));
  }
  rect("Drawing board", -55, 0, 418, 418, "#39393B", 0);
  for (const [j, row] of duck.entries()) {
    for (const [i, pixel] of [...row].entries()) {
      const cell = rect(
        "Pixel " + (i + 1) + ", " + (j + 1),
        -230 + i * 50,
        175 - j * 50,
        46,
        46,
        colors[pixel],
        3,
      );
      script(
        cell,
        36,
        ...everyFrame(
          when(
            op("And", held("space"), op("Lt", distance("Cursor"), num(1))),
            block("SetColor", { color: variable("ink") }),
          ),
        ),
      );
      script(cell, 380, key("c"), tint(palette[3]));
    }
  }
}
