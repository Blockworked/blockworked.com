import { validateIntent } from "./chat-intent.js";

const ollama = "http://127.0.0.1:11434";
const studio = "http://127.0.0.1:1234";

// Custom builds only. Map the deployment origin to exact HTTPS API bases.
const extraBases = new Map();
const site = globalThis.location?.origin;
const hosted = /^https?:\/\/(?:[^/]+\.)?blockworked\.com(?::\d+)?$/.test(site);
const bases = [
  studio + "/v1",
  ...(hosted ? [] : (extraBases.get(site) ?? [])).filter((base) => {
    const url = new URL(base);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      !base.endsWith("/") &&
      url.href === base
    );
  }),
];

const instruction = [
  "Help a Blockloom game creator. Return one JSON object only.",
  'For a list of actors return {"type":"actors"}.',
  'For a request to add one coin return {"type":"coin","points":1}.',
  "Use integer points from 1 to 99, default 1. Include integer x and y only if requested,",
  "with x from -450 to 450 and y from -240 to 240.",
  'Otherwise return {"type":"answer","answer":"short plain text"}.',
  "Decline other edits. You cannot see the project. Never claim to have changed it.",
].join(" ");

function parseIntent(content) {
  const invalid = Error("Invalid model reply: choose a model that returns JSON and retry.");
  let value;
  try {
    value = JSON.parse(content);
  } catch {
    throw invalid;
  }
  return validateIntent(value);
}

async function request(url, key, signal, body) {
  signal.throwIfAborted();
  const headers = {};
  if (key) headers.Authorization = "Bearer " + key;
  if (body) headers["Content-Type"] = "application/json";
  let response;
  try {
    response = await fetch(url, {
      method: body ? "POST" : "GET",
      headers,
      body: body && JSON.stringify(body),
      signal,
      mode: "cors",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      cache: "no-store",
    });
  } catch {
    signal.throwIfAborted();
    throw Error(
      `Cannot reach ${new URL(url).origin}: check the server, browser local network access, Studio CSP and CORS for ${site ?? "this Studio origin"} (GET, POST, Content-Type and Authorization). Use a direct URL without redirects.`,
    );
  }
  signal.throwIfAborted();
  if (!response.ok)
    throw Error(`Endpoint returned HTTP ${response.status}: check the API URL, key and model access.`);
  try {
    const result = await response.json();
    signal.throwIfAborted();
    return result;
  } catch {
    signal.throwIfAborted();
    throw Error("Invalid endpoint response: check that the API returns JSON.");
  }
}

async function connect(id, values, signal) {
  if (values?.consent !== true) throw Error("Connection requires permission: check the consent box first.");
  const native = id === "ollama";
  const base = native ? ollama : id === "lm-studio" ? studio + "/v1" : values.url?.trim();
  if (!native && !bases.includes(base))
    throw Error("Endpoint is not allowed: use one of " + bases.join(", ") + ".");
  let key = native ? "" : values.key?.trim();
  const lifetime = new AbortController();
  const combined = (caller) => (caller ? AbortSignal.any([caller, lifetime.signal]) : lifetime.signal);
  const data = await request(base + (native ? "/api/tags" : "/models"), key, combined(signal));
  const list = native ? data?.models : data?.data;
  const names = Array.isArray(list) ? list.map((item) => (native ? item?.name : item?.id)) : [];
  const models = new Set(names.filter((name) => typeof name === "string" && name.trim()));
  if (!models.size) throw Error("No models found: load a chat model and reconnect.");
  return {
    models: [...models],
    async reply({ text, model, signal }) {
      const active = combined(signal);
      active.throwIfAborted();
      if (!models.has(model)) throw Error("Unknown model: select a listed model.");
      if (typeof text !== "string" || !text.trim()) throw Error("Empty message: enter a request.");
      const result = await request(base + (native ? "/api/chat" : "/chat/completions"), key, active, {
        model,
        stream: false,
        ...(native && { format: "json" }),
        messages: [
          { role: "system", content: instruction },
          { role: "user", content: text },
        ],
      });
      active.throwIfAborted();
      return parseIntent(native ? result?.message?.content : result?.choices?.[0]?.message?.content);
    },
    disconnect() {
      key = "";
      lifetime.abort();
    },
  };
}

function provider(id, label, destination, fields) {
  return {
    id,
    label,
    availability: "experimental",
    reason: "Requires browser access and CORS for " + destination + ".",
    payer: "You provide the server and pay any provider charges.",
    fields: [
      ...fields,
      {
        key: "consent",
        type: "checkbox",
        label:
          "Allow Studio to list models and send each submitted message with fixed instructions to " +
          destination +
          (id === "ollama" ? "." : ", including my key if supplied."),
      },
    ],
    connect: (values, signal) => connect(id, values, signal),
  };
}

const keyField = { key: "key", label: "API key (optional)", type: "password" };
export const providers = [
  provider("ollama", "Ollama", ollama, []),
  provider("lm-studio", "LM Studio", studio, [keyField]),
  provider("openai-compatible", "OpenAI-compatible", "the selected endpoint", [
    { key: "url", label: "API base URL", type: "url", placeholder: studio + "/v1" },
    keyField,
  ]),
];
