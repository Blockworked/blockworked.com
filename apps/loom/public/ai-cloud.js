import { validateIntent } from "./chat-intent.js";

const instruction = [
  "Help a Blockloom creator. Return one JSON object only.",
  'For a request to list actors return {"type":"actors"}.',
  'For a request to add one coin return {"type":"coin","points":1}.',
  "Use whole points 1 to 99, default 1. Include integer x (-450 to 450) and y (-240 to 240) only if requested.",
  'Otherwise return {"type":"answer","answer":"short plain text"}.',
  "Decline other edits. You cannot see the project. Never claim you changed anything.",
].join(" ");

const claude = {
  model: "claude-haiku-4-5",
  url: "https://api.anthropic.com/v1/messages",
  headers: (key) => ({
    "x-api-key": key,
    "anthropic-version": "2023-06-01",
    "anthropic-dangerous-direct-browser-access": "true",
  }),
  body: (model, text) => ({
    model,
    max_tokens: 512,
    system: instruction,
    messages: [{ role: "user", content: text }],
  }),
  read: ({ content, stop_reason }) =>
    stop_reason === "end_turn" &&
    content.length === 1 &&
    content[0].type === "text" &&
    content[0].text,
};

const gemini = {
  model: "gemini-4-carbon",
  url: "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-carbon:generateContent",
  headers: (key) => ({ "x-goog-api-key": key }),
  body: (_, text) => ({
    systemInstruction: { parts: [{ text: instruction }] },
    contents: [{ role: "user", parts: [{ text }] }],
    generationConfig: {
      maxOutputTokens: 512,
      responseMimeType: "application/json",
    },
  }),
  read({ candidates }) {
    const [candidate] = candidates;
    const { parts } = candidate.content;
    return (
      candidates.length === 1 &&
      candidate.finishReason === "STOP" &&
      parts.length === 1 &&
      !parts[0].thought &&
      parts[0].text
    );
  },
};

function openCode(url) {
  return {
    model: "kimi-k3",
    url,
    headers: (key) => ({ Authorization: "Bearer " + key }),
    body: (model, text) => ({
      model,
      max_tokens: 512,
      messages: [
        { role: "system", content: instruction },
        { role: "user", content: text },
      ],
    }),
    read: ({ choices }) =>
      choices.length === 1 &&
      choices[0].finish_reason === "stop" &&
      choices[0].message.content,
  };
}

function session(api, key, signal) {
  const lifetime = new AbortController();
  function disconnect() {
    key = "";
    lifetime.abort();
    signal?.removeEventListener("abort", disconnect);
    globalThis.removeEventListener?.("pagehide", disconnect);
  }
  signal?.addEventListener("abort", disconnect, { once: true });
  globalThis.addEventListener?.("pagehide", disconnect, { once: true });
  return {
    models: [api.model],
    disconnect,
    async reply({ text, model, signal }) {
      if (
        !key ||
        model !== api.model ||
        typeof text !== "string" ||
        !text.trim()
      )
        throw Error(
          "Reconnect and choose the listed model before sending a message.",
        );
      const stop = AbortSignal.any([
        lifetime.signal,
        AbortSignal.timeout(30000),
        ...(signal ? [signal] : []),
      ]);
      stop.throwIfAborted();
      try {
        const response = await fetch(api.url, {
          method: "POST",
          credentials: "omit",
          referrerPolicy: "no-referrer",
          redirect: "error",
          cache: "no-store",
          signal: stop,
          headers: { "Content-Type": "application/json", ...api.headers(key) },
          body: JSON.stringify(api.body(model, text)),
        });
        if (response.status === 401 || response.status === 403) disconnect();
        if (!response.ok) throw Error();
        const content = api.read(await response.json());
        stop.throwIfAborted();
        if (typeof content !== "string") throw Error();
        return validateIntent(JSON.parse(content));
      } catch {
        if (!key)
          throw Error("Disconnected. Check your API access and reconnect.");
        throw Error(
          "No usable reply. Check the model, quota and browser connection before retrying.",
        );
      }
    },
  };
}

// Source-only gate. Neither form values nor runtime settings can enable a provider.
const approved = new Set(["claude"]);

function provider(id, label, payer, reason, api) {
  const enabled = Boolean(api && approved.has(id));
  return {
    id,
    label,
    payer,
    availability: enabled ? "experimental" : "blocked",
    reason: enabled
      ? "Messages go directly to Anthropic. Use a dedicated key with a spending limit. Scripts in this tab can access it. Close chat to clear it."
      : reason,
    fields: enabled
      ? [
          { key: "key", label: "Your Anthropic API key", type: "password" },
          {
            key: "consent",
            label:
              "I am 18 or older and agree to send each current message to " +
              label +
              " and its model provider at my expense.",
            type: "checkbox",
          },
        ]
      : [],
    async connect(values, signal) {
      if (!enabled) throw Error(reason);
      signal?.throwIfAborted();
      if (values?.consent !== true)
        throw Error("Review the costs and agree before connecting.");
      const key = values.key;
      if (typeof key !== "string" || !/^[!-~]+$/.test(key))
        throw Error("Enter your own API key.");
      if (id === "claude" && !key.startsWith("sk-ant-api")) throw Error("Use a Claude Console API key.");
      return session(api, key, signal);
    },
  };
}

const useLocal = " Use local commands or open the provider separately.";
const openCodeGate =
  "Studio needs confirmation of hosted use, age eligibility and browser access. Free models are restricted to OpenCode." +
  useLocal;

export const providers = [
  provider(
    "claude",
    "Claude API",
    "Anthropic charges your API account separately from Claude.ai.",
    "Studio needs an age and browser key review. Claude.ai sign-in cannot authorize Studio." +
      useLocal,
    claude,
  ),
  provider(
    "gemini",
    "Gemini API",
    "Your Google Cloud project pays for API usage.",
    "Google excludes apps likely to reach under-18s. Studio needs audience, regional and browser key review." +
      useLocal,
    gemini,
  ),
  provider(
    "opencode-go",
    "OpenCode Go",
    "Your OpenCode Go subscription.",
    openCodeGate,
    openCode("https://opencode.ai/inference/go/openai/v1/chat/completions"),
  ),
  provider(
    "opencode-zen",
    "OpenCode Zen",
    "Your paid OpenCode Console credits.",
    openCodeGate,
    openCode("https://opencode.ai/inference/openai/v1/chat/completions"),
  ),
  provider(
    "chatgpt",
    "ChatGPT / Codex",
    "Eligible ChatGPT plans or credits require partner approval here.",
    "Studio lacks hosted plan approval. Local Codex sign-in cannot authorize this website." +
      useLocal,
  ),
];
