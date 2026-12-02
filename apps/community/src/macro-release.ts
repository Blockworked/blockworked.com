export const MAX_MACRO_BYTES = 256 * 1024;
const FORMAT_VERSION = 7;
const ID = /^[a-zA-Z0-9_-]{1,64}$/;

type JsonObject = Record<string, unknown>;
type PreviewBlock =
  | { kind: "when_ran" }
  | { kind: "wait"; milliseconds: number }
  | { kind: "log"; message: string };

export interface MacroMetadata {
  name: string;
  description: string;
  format_version: number;
  triggers: string[];
  preview: PreviewBlock[][];
  permissions: string[];
  dependencies: string[];
}

function object(value: unknown): JsonObject | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : null;
}

function only(value: JsonObject, keys: string[]): boolean {
  return Object.keys(value).every(key => keys.includes(key));
}

function optionalID(value: unknown): boolean {
  return value === undefined || (typeof value === "string" && ID.test(value));
}

function empty(value: unknown): boolean {
  return value === undefined || (Array.isArray(value) && value.length === 0);
}

function coordinate(value: unknown): boolean {
  return value === undefined || (typeof value === "number" && Number.isInteger(value) && Math.abs(value) <= 1_000_000);
}

function safeText(value: unknown, limit: number): value is string {
  if (typeof value !== "string" || value.length > limit || /[\x00-\x1f\x7f\uD800-\uDFFF]/u.test(value)) return false;
  const sensitive = /(?:\b(?:bearer|authorization|password|api[_ -]?key|access[_ -]?token)\s*[:=]|\b(?:gh[pousr]_|github_pat_|sk-(?:proj-|live-)?)[a-z0-9_-]{12,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i;
  const localPath = /(?:\bfile:|(?:^|\s)(?:~[/\\]|[a-z]:[/\\]|\\\\|\/(?:home|users|etc|var|tmp|mnt|media|private|opt|run|proc)\/))/i;
  return !sensitive.test(value) && !localPath.test(value);
}

const settings: JsonObject = {
  always_listen: false, catch_up_missed: false, max_run_secs: 0, max_loop_iterations: 0,
  only_in_window: "", power: "Any", active_hours: null, active_days: 0, folder: "",
};

function defaultSettings(value: unknown): boolean {
  if (value === undefined) return true;
  const opts = object(value);
  return !!opts && Object.entries(opts).every(([key, v]) => {
    if (key === "block_packs" || key === "pack_exports") return empty(v);
    return Object.hasOwn(settings, key) && v === settings[key];
  });
}

function previewBlock(value: unknown): PreviewBlock | null {
  const entry = object(value);
  if (!entry || !only(entry, ["id", "kind"]) || typeof entry.id !== "string" || !ID.test(entry.id)) return null;
  if (entry.kind === "WhenRan") return { kind: "when_ran" };
  const kind = object(entry.kind);
  if (!kind || Object.keys(kind).length !== 1) return null;
  const wait = object(kind.Wait);
  if (wait && only(wait, ["kind", "value"]) && wait.kind === "Number"
      && typeof wait.value === "number" && Number.isFinite(wait.value) && wait.value >= 0 && wait.value <= 60_000) {
    return { kind: "wait", milliseconds: wait.value };
  }
  const log = object(kind.Log);
  if (log && only(log, ["kind", "value"]) && log.kind === "Text" && safeText(log.value, 300)) {
    return { kind: "log", message: log.value };
  }
  return null;
}

/** The initial publishing profile accepts manual, standalone macros with literal inputs. */
export function inspectMacro(bytes: Uint8Array): MacroMetadata | null {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch {
    return null;
  }
  const doc = object(value);
  const collections = ["signals", "floating_values", "comments", "variables", "lists", "dicts", "block_defs"];
  if (!doc || doc.format_version !== FORMAT_VERSION
      || !only(doc, ["id", "name", "description", "format_version", "strands", "settings", "recording_target", "speed_multiplier", ...collections])
      || !optionalID(doc.id) || !safeText(doc.name, 100) || !doc.name.trim() || !safeText(doc.description, 500)
      || !collections.every(key => empty(doc[key])) || !defaultSettings(doc.settings)
      || (doc.speed_multiplier !== undefined && doc.speed_multiplier !== 1)
      || (doc.recording_target !== undefined && doc.recording_target !== null)
      || !Array.isArray(doc.strands) || doc.strands.length < 1 || doc.strands.length > 8) return null;

  const preview: PreviewBlock[][] = [];
  const ids = new Set<string>();
  for (const value of doc.strands) {
    const strand = object(value);
    if (!strand || !only(strand, ["id", "x", "y", "instructions"]) || !optionalID(strand.id) || strand.id === "root"
        || !coordinate(strand.x) || !coordinate(strand.y)
        || !Array.isArray(strand.instructions) || strand.instructions.length < 2 || strand.instructions.length > 32) return null;
    const blocks: PreviewBlock[] = [];
    for (const [index, instruction] of strand.instructions.entries()) {
      const block = previewBlock(instruction);
      if (!block || (block.kind === "when_ran") !== (index === 0)) return null;
      blocks.push(block);
    }
    for (const id of [strand.id, ...strand.instructions.map(entry => entry.id)]) {
      if (typeof id !== "string") continue;
      if (ids.has(id)) return null;
      ids.add(id);
    }
    preview.push(blocks);
  }
  return {
    name: doc.name, description: doc.description, format_version: FORMAT_VERSION,
    triggers: ["manual"], preview, permissions: [], dependencies: [],
  };
}
