import { validateIntent } from "./chat-intent.js";

// Keep the model and the service receiving the message paired.
const routes = new Map([
  ["openai/gpt-4o-mini", ["openai", "GPT-4o mini · OpenAI"]],
  ["anthropic/claude-haiku-4.5", ["anthropic", "Claude Haiku 4.5 · Anthropic"]],
  ["google/gemini-3-flash-preview", ["google-vertex/global", "Gemini 3 Flash Preview · Google Vertex"]],
  ["deepseek/deepseek-v4.1-flash-1214", ["deepseek", "DeepSeek V4.1 Flash 1214 · DeepSeek"]],
]);
const instructions = [
  "Help a Blockloom creator. You cannot see or change their project.",
  'Return only one JSON object. Use {"type":"actors"} to list actors.',
  'Only for an explicit request to add one collectible coin use {"type":"coin","points":1}.',
  "Use the requested integer points (1–99, default 1). Include integer x (-450 to 450) and y (-240 to 240) only when both specified.",
  'For questions, negations, ambiguous or invalid requests and other edits use {"type":"answer","answer":"short plain text"}.',
  "Decline unsupported edits. Never claim to have made changes. No additional fields.",
].join(" ");

function parseIntent(content) {
  const invalid = Error("OpenRouter returned an invalid reply.");
  if (typeof content !== "string" || content.length > 4096) throw invalid;
  let task;
  try {
    task = JSON.parse(content);
  } catch {
    throw invalid;
  }
  return validateIntent(task);
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

async function authorize(signal) {
  const callback = location.origin + "/openrouter-callback";
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const deadline = Date.now() + 300_000;
  const popup = window.open("about:blank", "_blank", "popup,width=620,height=760");
  if (!popup) throw Error("Allow popups to connect OpenRouter.");
  try {
    // Only Studio retains a handle. The provider cannot navigate its opener.
    popup.opener = null;
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    signal.throwIfAborted();
    const params = new URLSearchParams({
      callback_url: callback,
      state,
      code_challenge: base64url(new Uint8Array(hash)),
      code_challenge_method: "S256",
      key_label: "Loom Studio",
      limit: "5",
      expiration: "1-hour",
    });
    popup.location.replace("https://openrouter.ai/auth?" + params);
    for (;;) {
      signal.throwIfAborted();
      if (Date.now() >= deadline) throw Error("OpenRouter sign-in timed out.");
      if (popup.closed) throw Error("OpenRouter sign-in closed.");
      let result;
      try {
        if (popup.location.href === callback) result = popup.openRouterResult;
      } catch (error) {
        // The authorization page is cross-origin until it returns to Loom.
        if (error.name !== "SecurityError") throw error;
      }
      if (typeof result === "string") {
        const query = new URLSearchParams(result);
        const code = query.get("code");
        if (query.size !== 2 || query.get("state") !== state || !code?.trim())
          throw Error("OpenRouter sign-in denied or invalid.");
        return { code, code_verifier: verifier, code_challenge_method: "S256" };
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  } finally {
    popup.close();
  }
}

async function request(path, key, body, signal, disconnect) {
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
  const headers = {};
  if (key) headers.Authorization = "Bearer " + key;
  if (body) headers["Content-Type"] = "application/json";
  const response = await fetch("https://openrouter.ai/api/v1/" + path, {
    method: body ? "POST" : "GET",
    headers,
    body: JSON.stringify(body),
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    redirect: "error",
    signal: timeout,
  }).catch(() => {
    timeout.throwIfAborted();
    throw Error("Could not reach OpenRouter.");
  });
  if (response.status === 401 || response.status === 403) disconnect();
  if (!response.ok) throw Error("OpenRouter request failed (" + response.status + ").");
  const data = await response.json().catch(() => {
    throw Error("Invalid OpenRouter response.");
  });
  timeout.throwIfAborted();
  return data;
}

async function connect(values, signal) {
  if (values?.adult !== true) throw Error("Adult consent is required for OpenRouter.");
  if (
    !document.querySelector('meta[name="loom-browser-ai"][content="1"]') ||
    window.top !== window ||
    location.pathname !== "/studio" ||
    (location.origin !== "https://loom.canary.blockworked.com" &&
      !(location.protocol === "http:" && location.hostname === "127.0.0.1" && location.port))
  )
    throw Error("OpenRouter is only available in enabled Studio sessions.");
  signal?.throwIfAborted();
  const session = new AbortController();
  const connecting = signal ? AbortSignal.any([session.signal, signal]) : session.signal;
  let key;
  let timer;
  function disconnect() {
    clearTimeout(timer);
    key = undefined;
    session.abort();
    window.removeEventListener("pagehide", disconnect);
  }
  window.addEventListener("pagehide", disconnect);
  try {
    key = (await request("auth/keys", null, await authorize(connecting), connecting, disconnect))?.key;
    if (typeof key !== "string" || !/^\S+$/.test(key)) throw Error("OpenRouter did not issue a valid key.");
    // Authorization form values are editable. Verify the actual key before inference.
    const { data } = await request("key", key, undefined, connecting, disconnect);
    const expires = Date.parse(data?.expires_at);
    const remaining = expires - Date.now();
    if (
      typeof data?.limit !== "number" ||
      !(data.limit > 0 && data.limit <= 5) ||
      data.limit_reset != null ||
      !(remaining > 0 && remaining <= 3_600_000)
    )
      throw Error("Revoke the key in OpenRouter settings and reconnect with a $5 cap and one-hour expiry.");
    timer = setTimeout(disconnect, remaining);
    return {
      models: [...routes.keys()],
      modelLabel: (id) => routes.get(id)?.[1],
      disconnect,
      async reply({ text, model, signal }) {
        if (Date.now() >= expires) disconnect();
        if (!key) throw Error("Reconnect OpenRouter.");
        if (!routes.has(model) || typeof text !== "string" || !text.trim())
          throw Error("Choose the OpenRouter model and enter a message.");
        const active = signal ? AbortSignal.any([session.signal, signal]) : session.signal;
        active.throwIfAborted();
        const response = await request(
          "chat/completions",
          key,
          {
            model,
            provider: { only: [routes.get(model)[0]], allow_fallbacks: false },
            temperature: 0,
            max_tokens: 256,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: instructions },
              { role: "user", content: text },
            ],
          },
          active,
          disconnect,
        );
        const choice = response?.choices?.[0];
        if (choice?.finish_reason !== "stop") throw Error("OpenRouter returned an incomplete reply.");
        return parseIntent(choice.message?.content);
      },
    };
  } catch (error) {
    disconnect();
    throw error;
  }
}

export const providers = [
  {
    id: "openrouter",
    label: "OpenRouter",
    availability: "experimental",
    payer: "You pay from your OpenRouter credits. Keep the $5 limit and one-hour expiry.",
    reason:
      "Choose GPT, Claude, Gemini or DeepSeek after connecting. Only your current message goes to OpenRouter and the selected service. Prices vary by model.",
    fields: [
      {
        key: "adult",
        type: "checkbox",
        label:
          "I’m 18 or older and agree to share messages with the selected service and spend my OpenRouter credits.",
      },
    ],
    connect,
  },
];
