const instruction = `Help a Blockloom game creator. You cannot see or edit the project.
Return one JSON object with no extra keys or markdown. For an explicit request to add
one coin return {"type":"coin","points":1}, using the requested integer points (1-99)
and optional integer x (-450 to 450), y (-240 to 240). For a request to list actors
return {"type":"actors"}. Otherwise return {"type":"answer","answer":"short plain text"}.
Decline unsupported edits. Never claim you made changes.`;

export function listen(host, { studio, bridge, reviewed }, signIn) {
  const nonce = host.location.hash.slice(1);
  const opener = host.opener;
  if (
    reviewed !== true ||
    !opener ||
    host.top !== host ||
    studio === bridge ||
    host.location.origin !== bridge ||
    !bridge.startsWith("https://") ||
    !studio.startsWith("https://") ||
    new URL(studio).origin !== studio ||
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(nonce)
  )
    return;
  host.history.replaceState(null, "", "/");
  host.addEventListener("message", accept);
  opener.postMessage(nonce, studio);

  async function accept({ origin, source, data, ports }) {
    if (origin !== studio || source !== opener || data !== nonce || ports.length !== 1) return;
    host.removeEventListener("message", accept);
    // Only the first-party bootstrap sees the opener. The SDK gets no WindowProxy.
    host.opener = null;
    if (host.opener !== null) return;
    const [port] = ports;
    let id = 0,
      busy = false;
    try {
      const puter = await signIn();
      port.onmessage = async ({ data }) => {
        if (
          busy ||
          data?.nonce !== nonce ||
          data.id !== id + 1 ||
          Object.keys(data).length !== 3 ||
          typeof data.text !== "string" ||
          !data.text.trim() ||
          data.text.length > 4000
        )
          return;
        busy = true;
        id++;
        try {
          if (!puter.auth.isSignedIn()) throw Error();
          const result = await puter.ai.chat(
            [
              { role: "system", content: instruction },
              { role: "user", content: data.text },
            ],
            { model: "gpt-4o-mini", max_tokens: 512, stream: false },
          );
          const intent = result?.message?.content;
          if (typeof intent !== "string" || intent.length > 4096) throw Error();
          port.postMessage({ nonce, id, intent });
        } catch {
          port.postMessage({ nonce, id, failed: true });
        } finally {
          busy = false;
        }
      };
      port.postMessage({ nonce, id, ready: true });
    } catch {
      port.postMessage({ nonce, id, failed: true });
    }
  }
}
