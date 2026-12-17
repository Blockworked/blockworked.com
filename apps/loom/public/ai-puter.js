import { validateIntent } from "./chat-intent.js";

// Build-time policy only. Never take origins or approval from form values.
const policy = { studio: "", bridge: "", reviewed: false };
const blocked =
  "Puter requires isolated hosting, age and privacy review, and explicit configuration.";
const model = "gpt-4o-mini";

function httpsOrigin(value) {
  try {
    return new URL(value).origin === value && value.startsWith("https://");
  } catch {
    return false;
  }
}

function parseIntent(raw) {
  if (typeof raw !== "string" || raw.length > 4096) throw Error();
  return validateIntent(JSON.parse(raw));
}

export function puterProvider({ studio, bridge, reviewed }, host = globalThis) {
  const enabled =
    reviewed === true &&
    httpsOrigin(studio) &&
    httpsOrigin(bridge) &&
    studio !== bridge &&
    host.location?.origin === studio;
  return {
    id: "puter",
    label: "Puter.js",
    availability: enabled ? "experimental" : "blocked",
    reason: enabled ? "Sign in to Puter in a separate window." : blocked,
    payer: "You pay through your Puter account. Usage may cost credits.",
    fields: [
      {
        key: "consent",
        type: "checkbox",
        label:
          "I agree to send each current prompt to Puter and its model providers at my expense.",
      },
    ],
    async connect(values, signal) {
      if (!enabled) throw Error(blocked);
      if (values?.consent !== true) throw Error("Confirm Puter prompt sharing and costs.");
      signal?.throwIfAborted();
      const nonce = crypto.randomUUID();
      const popup = host.open(bridge + "/#" + nonce, "_blank", "popup,width=480,height=520");
      if (!popup) throw Error("Allow the Puter sign-in popup.");
      let port,
        pending,
        closed = false,
        sequence = 0;
      const watch = host.setInterval(() => {
        if (popup.closed) disconnect();
      }, 500);

      function disconnect(error) {
        if (closed) return;
        closed = true;
        host.clearInterval(watch);
        host.removeEventListener("message", handshake);
        host.removeEventListener("pagehide", disconnect);
        port?.close();
        popup.close();
        pending?.reject(error instanceof Error ? error : Error("Puter disconnected."));
      }

      function wait(signal, timeout) {
        return new Promise((resolve, reject) => {
          const abort = () => disconnect(new DOMException("Puter cancelled.", "AbortError"));
          const timer = host.setTimeout(() => disconnect(Error("Puter timed out.")), timeout);
          function finish(callback, value) {
            host.clearTimeout(timer);
            signal?.removeEventListener("abort", abort);
            pending = null;
            callback(value);
          }
          pending = {
            resolve: (value) => finish(resolve, value),
            reject: (error) => finish(reject, error),
          };
          signal?.addEventListener("abort", abort, { once: true });
        });
      }

      function handshake({ origin, source, data }) {
        if (origin !== bridge || source !== popup || data !== nonce || port) return;
        host.removeEventListener("message", handshake);
        const channel = new MessageChannel();
        port = channel.port1;
        port.onmessage = ({ data }) => {
          if (!pending || data?.nonce !== nonce || data.id !== sequence) return;
          try {
            if (Object.keys(data).length !== 3) throw Error();
            if (!sequence && data.ready === true) pending.resolve();
            else if (sequence) pending.resolve(parseIntent(data.intent));
            else throw Error();
          } catch {
            disconnect(Error("Puter sign-in or response failed."));
          }
        };
        try {
          popup.postMessage(nonce, bridge, [channel.port2]);
        } catch {
          disconnect();
        }
      }

      host.addEventListener("pagehide", disconnect);
      host.addEventListener("message", handshake);
      await wait(signal, 120000);
      return {
        models: [model],
        disconnect,
        async reply({ text, model: selected, signal }) {
          if (closed || popup.closed) throw Error("Puter disconnected.");
          if (pending) throw Error("Puter is busy.");
          if (selected !== model || typeof text !== "string" || !text.trim() || text.length > 4000)
            throw Error("Choose a supported model and enter up to 4000 characters.");
          signal?.throwIfAborted();
          const result = wait(signal, 45000);
          try {
            port.postMessage({ nonce, id: ++sequence, text });
          } catch {
            disconnect();
          }
          return result;
        },
      };
    },
  };
}

export const providers = [puterProvider(policy)];
