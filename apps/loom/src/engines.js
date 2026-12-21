// This prefix is populated only by the release operator.
export async function engine(env, name, frame, missing) {
  const object = await env.PROJECTS.get("engines/" + name + (frame ? ".html" : ""));
  if (!object) missing();
  if (!frame)
    return new Response(object.body, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  const nonce = crypto.randomUUID().replaceAll("-", "");
  return new Response((await object.text()).replace("LOOM_NONCE", nonce), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy":
        "default-src 'none'; script-src 'nonce-" +
        nonce +
        "' blob: 'wasm-unsafe-eval'; worker-src blob:; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-scripts allow-pointer-lock",
    },
  });
}

export const built = (key) => key.startsWith("builds/");

export async function gamePart(env, row, file, revision, missing, request) {
  if (
    !row ||
    !built(row.object_key) ||
    String(row.revision) !== revision ||
    !/^(opening|scene)-[a-f0-9]{64}\.pack$/.test(file)
  )
    missing();
  const key = row.object_key + "/" + file;
  const etag = '"' + file + '"';
  // Recheck the current release or owner and the exact part before allowing reuse.
  if (request.headers.get("If-None-Match") === etag) {
    if (!(await env.PROJECTS.head(key))) missing();
    return new Response(null, { status: 304, headers: { ETag: etag, "Cache-Control": "private, no-store" } });
  }
  const object = await env.PROJECTS.get(key);
  if (!object) missing();
  return new Response(object.body, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Cache-Control": "private, no-store",
      ETag: etag,
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
    },
  });
}
