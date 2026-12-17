import { localReply, validateIntent } from "./chat-intent.js";

export const commands = { id: "commands", label: "Built-in commands · Free" };

export async function chromeProvider() {
  const availability = await globalThis.LanguageModel?.availability?.();
  if (!["available", "downloadable"].includes(availability)) return;
  return {
    id: "chrome",
    label: "Chrome on-device AI",
    availability: "ready",
    reason: availability === "downloadable" ? "Chrome will download its model." : "",
    payer: "Runs on this device without API charges.",
    fields: [],
    async connect(_, signal) {
      const model = await LanguageModel.create({ signal });
      model.destroy();
      return {
        models: ["Chrome built-in model"],
        reply: ({ text, signal }) => localReply(text, signal),
        disconnect() {},
      };
    },
  };
}

const adapters = [
  ["OpenRouter", () => import("./ai-openrouter.js")],
  ["Cloud providers", () => import("./ai-cloud.js")],
  ["Local models", () => import("./ai-local.js")],
  ["Puter", () => import("./ai-puter.js")],
];

export async function loadProviders(sources = adapters) {
  const groups = await Promise.all(
    sources.map(async ([label, load]) => {
      try {
        const { providers } = await load();
        if (Array.isArray(providers)) return providers;
      } catch {
        // Keep the rest of chat available during partial deployments.
      }
      return [
        {
          id: "missing-" + label,
          label,
          availability: "blocked",
          reason: "Could not load this provider. Reload Studio to try again.",
          fields: [],
          payer: "",
        },
      ];
    }),
  );
  return groups.flat();
}

export async function modelReply(session, text, model, signal) {
  let result;
  try {
    result = await session.reply({ text, model, signal });
  } catch {
    // Provider errors may include request details or credentials.
    throw Error("Model request failed. Check your connection, model and quota before retrying.");
  }
  signal.throwIfAborted();
  return validateIntent(result);
}
