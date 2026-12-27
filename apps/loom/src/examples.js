import art from "./starter-sprites.json" with { type: "json" };
import { library } from "../public/model-data.js";
import { colliderGeometry, convertBody } from "../public/body-data.js";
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
      "Get the rabbit across both streets. Tap the arrow keys to move one tile. L switches day and night. R restarts.",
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
      "Click an end ball or press Left or Right to set it swinging. Adapted from Desk Toy by dook (CC BY 3.0, poly.pizza/m/EIxCyw3bcz).",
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
      "Find three eggs in the chicken run. Move with WASD or the arrows. Hold Space to jump onto a nest. R starts over.",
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
      "Press Space when either end of the spinning hand touches the green star. A green flash means you locked on. Try several in a row!",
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
  const images = library(project, true);
  const paths = new Map();
  function sprite(name, source, x, y, w, h, layer, body, angle = 0) {
    if (!paths.has(source)) {
      const path = "image-" + uid();
      images[path] = { name: source, ...structuredClone(art[source]) };
      paths.set(source, path);
    }
    return shape(name, x, y, layer, { shape: "Image", path: paths.get(source), size: [w, h] }, angle, body);
  }
  const scene = { project, rect, circle, sprite, player, ground };
  if (id === "platformer") platformer(scene);
  if (id === "penalty-kicks") penalties(scene);
  if (id === "pixel-art") pixelArt(scene);

  if (id === "sunset-hop") {
    project.world.background = "#945478";
    const ball = sprite("Jumper", "ball_red_small", -345, -95, 48, 48, 8, player);
    convertBody(ball, false);
    const body = ball.components.find((c) => c.collider).collider;
    body.geometry = colliderGeometry({ radius: 24 }, false, "Circle");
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
    sprite("Mountains", "Dusk", 0, 0, 960, 540, 0);
    for (const [i, x] of [-345, -115, 115, 345].entries()) {
      const y = -129 + i * 63;
      const ledge = sprite("Ledge " + (i + 1), "Cloud", x, y - 10, 162, 40, 4, ground);
      convertBody(ledge, false);
      const collider = ledge.components.find((c) => c.collider).collider;
      collider.geometry = colliderGeometry({ size: [162, 20] }, false, "Rect");
      collider.center[1] = 10;
    }
    sprite("Star 0", "star", 345, 141, 64, 64, 7);
  }

  if (id === "orbit-dial") {
    project.world.background = "#392E40";
    const hand = rect("Hand", 0, 0, 346, 10, "#FFE6B8", 7, 36);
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
    sprite("Space", "Space", 0, 0, 960, 540, 0);
    sprite("Dial", "Saucer", 0, 0, 470, 470, 1);
    sprite("Target", "Target", 0, 179, 76, 76, 5);
    const ships = sprite("Ships", "Ships", 0, 0, 388, 58, 8, undefined, 36);
    script(ships, 36, ...everyFrame(turn(2)));
  }

  if (id === "bloom-keys") {
    project.world.background = "#DFF6F5";
    for (const [i, k] of ["a", "s", "d", "f"].entries()) {
      const name = k.toUpperCase();
      const x = -303 + i * 202,
        y = [62, 126, 36, 100][i];
      const red = i % 2 === 0;
      const petal = sprite(name + " petal 0", red ? "Red" : "Blue", x, y, 152, 152, 4);
      script(
        petal,
        36,
        key(k),
        scale(1.29),
        block("Repeat", { count: num(12), body: [turn(10)] }),
        scale(1),
      );
      const idle = red ? "#FFCC00" : "#FFFFFF";
      const center = circle(name + " heart", x, y, 27, idle, 5);
      script(center, 36, key(k), tint("#452C43"), wait(0.21), tint(idle));
      sprite(name + " stem", "Stem", x, (y - 270) / 2, 24, y + 270, 1);
      sprite(name + " leaf", "Leaves", x, -123 + i * 10, 164, 67, 2);
    }
    sprite("Meadow", "Meadow", 0, -208, 960, 124, 3);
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

function platformer({ project, sprite, player, ground }) {
  project.world.background = "#DFF6F5";
  project.globals.push({ name: "coins", value: num(0) });
  const runner = sprite("Player", "Pilot", -395, -82, 42, 44, 10, player);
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
  sprite("Sky", "Sky", 0, 0, 960, 540, 0);
  const roofs = [
    [-395, -104, 170],
    [-195, -26, 126],
    [5, -60, 130],
    [205, 32, 106],
    [402, 99, 156],
  ];
  for (const [i, [x, top, width]] of roofs.entries()) {
    const n = i + 1;
    const tiles = [5, 4, 4, 3, 5][i];
    sprite("Roof " + n, "Grass" + tiles, x, top - 8, width, 16, 5, ground);
    const height = top + 270 - 16;
    sprite("Cliff " + n, "Cliff" + n, x, top - 16 - height / 2, width, height, 4);
    if (i === 0 || i === roofs.length - 1) continue;
    const coin = sprite("Coin " + i, "Coin", x, top + 44, 30, 30, 7);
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
  sprite("Flagpole", "Staff", 384, 142, 14, 86, 6);
  sprite("Flag", "Cloth", 406, 166, 32, 39, 7);
}

function penalties({ project, sprite, circle }) {
  project.world.background = "#2ECC71";
  project.multiplayer = { enabled: true, max_guests: 1, port: 7777, announce: false };
  const globals = { shots: 0, goals: 0, kicking: 0, saved: 0, shooter: 1, "space held": 0, target: 0, sweep: 4 };
  for (const [name, value] of Object.entries(globals)) project.globals.push({ name, value: num(value) });
  const online = () => op("PlayerConnected", num(2));
  const shooter = () => variable("shooter");
  const keeperPlayer = () => op("Sub", num(3), shooter());
  const pressed = (player, name) => op("PlayerKeyDown", player, text(name));
  const announce = () => sayValue(op("Join", op("Join", text("Player "), shooter()), text(" shoots")));
  const ball = sprite("Ball", "Football", 0, -130, 40, 40, 12);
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
  const aim = sprite("Aim", "Ring", -125, 155, 50, 50, 10);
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
  const center = sprite("Aim center", "Cross", -125, 155, 18, 18, 11);
  follow(center, "Aim", 0, 0);
  script(center, 260, ...everyFrame(either(online(), [visible(false)], [visible(true)])));
  const keeper = sprite("Keeper", "Keeper", 30, 119, 78, 53, 7);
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
    const angle = sign < 0 ? 180 : 0;
    const glove = sprite(side + " glove", "Glove", 30 + sign * 44, 119, 28, 20, 6, undefined, angle);
    follow(glove, "Keeper", sign * 44, 0);
  }
  sprite("Pitch", "Pitch", 0, 0, 960, 540, 0);
  sprite("Goal", "Goal", 0, 175, 400, 104, 3);
  sprite("Scoreboard", "Score", 0, -220, 236, 62, 3);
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

function pixelArt({ project, rect, sprite }) {
  project.world.background = "#606070";
  const palette = ["#5DDE87", "#3CA370", "#FFFFEB", "#222323", "#6476E8", "#EB564B"];
  project.globals.push({ name: "ink", value: text(palette[0]) });
  const cursor = rect("Cursor", -230, 175, 54, 54, "#FFE478", 2);
  for (const [i, [k, axis, by, edge]] of [
    ["left arrow", "X", -50, -230],
    ["right arrow", "X", 50, 120],
    ["up arrow", "Y", 50, 175],
    ["down arrow", "Y", -50, -175],
  ].entries()) {
    script(cursor, 36 + i * 250, key(k), when(op("Neq", position(axis), num(edge)), move(axis, by)));
  }
  rect("Paint box", 227, 0, 82, 418, "#7E7E8F", 0);
  const marker = rect("Selected color", 227, 165, 68, 64, "#FFE478", 1);
  for (const [i, color] of palette.entries()) {
    const y = 165 - i * 66;
    rect("Color " + (i + 1), 227, y, 54, 50, color, 2);
    sprite("Key " + (i + 1), "Digit" + (i + 1), 297, y, 25, 32, 2);
    script(marker, 36 + i * 200, key(String(i + 1)), set("ink", text(color)), go(num(227), num(y)));
  }
  rect("Drawing board", -55, 0, 418, 418, "#7E7E8F", 0);
  for (let j = 0; j < 8; j++) {
    for (let i = 0; i < 8; i++) {
      const cell = rect(
        "Pixel " + (i + 1) + ", " + (j + 1),
        -230 + i * 50,
        175 - j * 50,
        46,
        46,
        art.snake[j * 8 + i],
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
