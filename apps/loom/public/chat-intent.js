import { filterAnswer, screenMessage } from "./chat-filter.js";

// Common commands work without a model. Only the host constructs project edits.
export function intent(text) {
  const input = text.trim().replace(/[.!?]+$/, "");
  if (/^(help|what can you do|hi|hello)$/i.test(input)) return { type: "help" };
  if (
    /^(?:list|show|what are|what's in)(?: me)?(?: the| my)? (?:actors|project|scene)(?: in (?:this|my) (?:project|scene))?$/i.test(
      input,
    )
  )
    return { type: "actors" };
  const match =
    /^(?:please )?(?:add|make|create|place|spawn) (?:a |one )?(?:collectible )?coin(?: (?:worth|for|that gives) (\d{1,3}) points?)?(?: at \(?(-?\d{1,4})\s*,\s*(-?\d{1,4})\)?)?$/i.exec(
      input,
    );
  if (!match) return null;
  return {
    type: "coin",
    points: Number(match[1] ?? 1),
    ...(match[2] ? { x: Number(match[2]), y: Number(match[3]) } : {}),
  };
}

export function collectible(project, task) {
  const players = project.actors.filter((a) => a.name === "Player");
  const pos = players[0]?.components.find((c) => c.component === "Place")?.placement?.position;
  if (players.length !== 1 || !pos || project.world.mode !== "TwoD" || project.scenes.length !== 1)
    throw Error("Choose a single 2D scene with one actor named Player.");
  const x = task.x ?? Math.round(pos[0]) + (pos[0] > 385 ? -65 : 65);
  const y = task.y ?? Math.round(pos[1]);
  const points = task.points;
  if (
    ![points, x, y].every(Number.isSafeInteger) ||
    points < 1 ||
    points > 99 ||
    Math.abs(x) > 450 ||
    Math.abs(y) > 240
  )
    throw Error("Use whole numbers, 1 to 99 points, x from -450 to 450 and y from -240 to 240.");
  return { player: "Player", name: "Chat Coin", counter: "Chat Score", points, x, y };
}

export async function localReply(text, signal) {
  // The on-device model may talk to children. Screen the message before the
  // model sees it and every free-text answer before Studio shows it.
  const refusal = screenMessage(text);
  if (refusal) return { type: "answer", answer: refusal };
  const model = await LanguageModel.create({ signal });
  try {
    const response = await model.prompt(
      [
        {
          role: "user",
          content:
            "Help a Blockloom game creator, who may be a child. Return JSON. For a request to add one coin use type coin and points (default 1). For a list of actors use actors. For questions give a short, kind, age-appropriate plain-text answer about making games in Loom, under 400 characters. Never include links, contact details, questions about the creator or their personal information, or anything violent outside a game, sexual, hateful, about drugs or alcohol or about self-harm; decline those with a short answer. Decline other edits. Never claim you changed anything. You cannot see the project. User request: " +
            text,
        },
      ],
      {
        signal,
        responseConstraint: {
          type: "object",
          additionalProperties: false,
          required: ["type", "points", "answer"],
          properties: {
            type: { type: "string", enum: ["coin", "actors", "answer"] },
            points: { type: "integer" },
            answer: { type: "string" },
          },
        },
      },
    );
    // Chrome requires both placeholder fields in its constrained response.
    const result = JSON.parse(response);
    if (
      Object.keys(result).length !== 3 ||
      !Number.isSafeInteger(result.points) ||
      typeof result.answer !== "string"
    )
      throw Error("Invalid on-device reply. Try rephrasing your message.");
    if (result.type === "answer") return { type: "answer", answer: filterAnswer(result.answer) };
    if (result.type === "actors") return { type: "actors" };
    return { type: result.type, points: result.points };
  } finally {
    model.destroy();
  }
}

// Reject extra fields, inherited values and coercions at the model boundary.
export function validateIntent(value) {
  const invalid = () => {
    throw Error("Invalid model reply. Try rephrasing your message.");
  };
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) invalid();
  const keys = Reflect.ownKeys(value);
  if (!keys.includes("type") || keys.some((key) => !("value" in Object.getOwnPropertyDescriptor(value, key))))
    invalid();
  switch (value.type) {
    case "answer":
      if (
        keys.length !== 2 ||
        !keys.includes("answer") ||
        typeof value.answer !== "string" ||
        !value.answer.trim()
      )
        invalid();
      return { type: "answer", answer: value.answer.slice(0, 2000) };
    case "actors":
      if (keys.length !== 1) invalid();
      return { type: "actors" };
    case "coin":
      if (
        !keys.includes("points") ||
        keys.some((key) => !["type", "points", "x", "y"].includes(key)) ||
        keys.some((key) => key !== "type" && !Number.isSafeInteger(value[key])) ||
        value.points < 1 ||
        value.points > 99 ||
        (keys.includes("x") && Math.abs(value.x) > 450) ||
        (keys.includes("y") && Math.abs(value.y) > 240)
      )
        invalid();
      return { ...value };
    default:
      invalid();
  }
}
