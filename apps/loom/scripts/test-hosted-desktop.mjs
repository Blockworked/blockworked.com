// Exercise the Rust publisher against disposable local identity, D1 and R2 bindings.
import { local } from "./local.js";
import { engineFiles } from "./stage-engine.mjs";
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const folder = resolve(process.argv[2]);
const data = mkdtempSync(join(tmpdir(), "publish-test-"));
const { origin, sessions, mf, close } = await local(0, { desktopPublish: true });
try {
  const bucket = await mf.getR2Bucket("PROJECTS", "loom");
  for (const [key, value] of engineFiles(folder)) await bucket.put(key, value);
  const headers = { cookie: "session=" + sessions.creator, origin };
  const code_verifier = randomBytes(32).toString("base64url");
  const client = {
    client_id: "loom-desktop",
    resource: origin + "/api",
    redirect_uri: "http://127.0.0.1:42345/callback",
  };
  const url =
    origin +
    "/authorize?" +
    new URLSearchParams({
      ...client,
      label: "Local desktop",
      response_type: "code",
      scope: "loom:drafts loom:submissions",
      state: randomBytes(32).toString("base64url"),
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(code_verifier).digest("base64url"),
    });
  const consent = await fetch(url, { headers, redirect: "manual" });
  const proof = (await consent.text()).match(/name="proof" value="([^"]+)"/)[1];
  const response = await fetch(url, {
    headers,
    method: "POST",
    redirect: "manual",
    body: new URLSearchParams({ decision: "allow", proof }),
  });
  const code = new URL(response.headers.get("location")).searchParams.get("code");
  const token = await fetch(origin + "/token", {
    method: "POST",
    body: new URLSearchParams({ ...client, grant_type: "authorization_code", code_verifier, code }),
  });
  assert.equal(token.status, 200);
  const { refresh_token } = await token.json();
  const child = spawn(
    "cargo",
    ["test", "--locked", "-j3", "-p", "blockloom", "--lib", "local_hosted_release", "--", "--ignored"],
    {
      cwd: new URL("../../../../Blockloom/", import.meta.url),
      stdio: "inherit",
      env: {
        ...process.env,
        BLOCKLOOM_DATA_DIR: data,
        LOOM_TEST_REFRESH: refresh_token,
        LOOM_TEST_PORT: new URL(origin).port,
        LOOM_TEST_BUILD: folder,
      },
    },
  );
  assert.equal((await once(child, "exit"))[0], 0);
  const listing = await (await fetch(origin + "/api/discover")).json();
  assert.equal(listing.length, 1);
  assert.equal(listing[0].title, "Update");
  const { csrf } = await (await fetch(origin + "/api/session", { headers })).json();
  const withdraw = await fetch(origin + "/api/submissions/" + listing[0].id + "/withdraw", {
    method: "POST",
    headers: { ...headers, "x-loom-csrf": csrf },
  });
  assert.equal(withdraw.status, 200);
  const fallback = await (await fetch(origin + "/api/games/" + listing[0].gameId)).json();
  assert.equal(fallback.revision, 1);
  console.log("Desktop publication and browser withdrawal passed");
} finally {
  await close();
  rmSync(data, { recursive: true, force: true });
}
