// The Studio OAuth client holds a single project's credentials in this tab's memory.
const encode = (bytes) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));
const client_id = "loom-studio";
const resource = location.origin + "/mcp";
const redirect_uri = location.origin + "/studio";

async function request(path, options) {
  const response = await fetch(path, { cache: "no-store", redirect: "error", ...options });
  if (response.status === 202) return;
  const data = await response.json();
  if (!response.ok || data.error) {
    if ([401, 403].includes(response.status) || data.error === "invalid_grant")
      throw Error("Chat access ended. Connect again.");
    throw Error(data.error?.message || data.error || "Studio could not complete this request.");
  }
  return data;
}

export async function consent(projectId, csrf, signal) {
  const verifier = random();
  const state = random();
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const query = new URLSearchParams({
    client_id,
    redirect_uri,
    resource,
    state,
    project_id: projectId,
    response_type: "code",
    scope: "project:read project:stage project:preview",
    code_challenge_method: "S256",
    code_challenge: encode(new Uint8Array(hash)),
  });
  const url = "/authorize?" + query;
  const headers = { "X-Loom-CSRF": csrf };
  const { title, revision, proof } = await request(url, { headers, signal });
  return {
    title,
    revision,
    async allow() {
      const body = new URLSearchParams({ decision: "allow", proof });
      const grant = await request(url, { method: "POST", headers, body, signal });
      if (grant.state !== state || !grant.code) throw Error("Connection changed. Try again.");
      let tokens,
        refreshAt = 0;
      const exchange = async (params, signal) => {
        tokens = await request("/token", {
          method: "POST",
          credentials: "omit",
          signal,
          body: new URLSearchParams({ client_id, resource, ...params }),
        });
        refreshAt = Date.now() + (tokens.expires_in - 10) * 1000;
      };
      await exchange(
        { grant_type: "authorization_code", code: grant.code, code_verifier: verifier, redirect_uri },
        signal,
      );
      let sequence = 0;
      async function rpc(method, params, signal) {
        if (Date.now() >= refreshAt)
          await exchange({ grant_type: "refresh_token", refresh_token: tokens.refresh_token }, signal);
        const id = method === "notifications/initialized" ? undefined : ++sequence;
        const response = await request("/mcp", {
          method: "POST",
          credentials: "omit",
          signal,
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + tokens.access_token },
          body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
        });
        if (id === undefined) return;
        if (response?.id !== id || response.jsonrpc !== "2.0") throw Error("Unexpected reply from Loom.");
        return response.result;
      }
      await rpc(
        "initialize",
        {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: "Studio chat", version: "1" },
        },
        signal,
      );
      await rpc("notifications/initialized", {}, signal);
      return {
        grantId: grant.grantId,
        async call(name, args, signal) {
          const reply = await rpc("tools/call", { name, arguments: { ...args, projectId } }, signal);
          return reply.structuredContent;
        },
      };
    },
  };
}
