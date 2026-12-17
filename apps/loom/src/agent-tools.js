const object = (properties) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const id = { type: "string", pattern: "^[a-f0-9-]{36}$" };
const name = {
  type: "string",
  pattern: "^[A-Za-z]([A-Za-z0-9 ]{0,22}[A-Za-z0-9])?$",
};
const integer = (minimum, maximum) => ({ type: "integer", minimum, maximum });
export const tools = [
  {
    name: "get_project",
    description: "Read saved actor and global names and revision.",
    inputSchema: object({ projectId: id }),
  },
  {
    name: "stage_candidate",
    description: "Propose one collectible for private creator review.",
    inputSchema: object({
      version: { const: 1 },
      projectId: id,
      baseRevision: integer(0, Number.MAX_SAFE_INTEGER),
      recipe: { const: "add-collectible" },
      args: object({
        player: { const: "Player" },
        name,
        counter: name,
        points: integer(1, 99),
        x: integer(-450, 450),
        y: integer(-240, 240),
      }),
    }),
  },
  {
    name: "preview_candidate",
    description: "Get a private Studio link for the creator.",
    inputSchema: object({ projectId: id, candidateId: id }),
  },
];

export function matches(schema, value) {
  if ("const" in schema) return value === schema.const;
  if (schema.type === "integer")
    return Number.isSafeInteger(value) && value >= schema.minimum && value <= schema.maximum;
  if (schema.type === "string") return typeof value === "string" && new RegExp(schema.pattern).test(value);
  return (
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === schema.required.length &&
    schema.required.every((key) => Object.hasOwn(value, key) && matches(schema.properties[key], value[key]))
  );
}

export function checkScene(project, { player, name, counter }, { fail }) {
  const scene = project.scenes?.find((s) => s.id === project.active_scene);
  const players = project.actors.filter((a) => a.name.toLowerCase() === player.toLowerCase());
  const ids = new Set(project.actors.map((a) => a.id));
  if (
    project.scenes.length !== 1 ||
    !scene?.id ||
    scene.id !== project.default_scene ||
    ids.size !== project.actors.length ||
    ids.has(player) ||
    project.actors.some((a) => !a.id) ||
    project.world?.mode !== "TwoD" ||
    scene.world?.mode !== "TwoD" ||
    players.length !== 1 ||
    players[0].name !== player ||
    players[0].components.filter((c) => c.component === "Place").length !== 1
  )
    fail(422, "Choose a saved 2D scene with one Player.");
  const occupied = new Set(
    [
      ...project.actors,
      ...project.globals,
      ...project.global_lists,
      ...project.global_dicts,
      ...project.actors.flatMap((a) => [...a.variables, ...a.lists, ...a.dicts]),
    ].map((item) => item.name.toLowerCase()),
  );
  for (const id of ids) occupied.add(id.toLowerCase());
  for (const key of [name, counter, counter + " display", "picked up"]) {
    if (occupied.has(key.toLowerCase())) fail(409, "Choose unused collectible and counter names.");
    occupied.add(key.toLowerCase());
  }
}
