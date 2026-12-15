import { strict as assert } from "node:assert";
import test from "node:test";
import { local } from "../scripts/local.js";

test("Community sessions protect D1 drafts and immutable reviewed R2 releases", async (t) => {
  const { origin, mf, users, db, sessions, close } = await local();
  t.after(close);
  const tokens = {};
  async function request(path, who, method = "GET", data, expected = 200, headers = {}) {
    const res = await mf.dispatchFetch(origin + "/api/" + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        Cookie: who ? "session=" + sessions[who] : "",
        "x-loom-csrf": tokens[who] || "",
        ...headers,
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    const text = await res.text();
    assert.equal(res.status, expected, path + " " + text.slice(0, 170));
    assert.match(res.headers.get("cache-control"), /no-store/);
    return JSON.parse(text);
  }
  for (const user in sessions) {
    const auth = await request("session", user);
    assert.equal(auth.user.name, user);
    tokens[user] = auth.csrf;
  }
  await request("projects", null, "GET", undefined, 401);
  const project = await request("starter");
  const data = { project, title: "First", kind: "game", description: "A rectangle" };
  const owner = "creator";
  await request("projects", owner, "POST", data, 403, { Origin: "https://other.example" });
  await request("projects", owner, "POST", data, 403, { "x-loom-csrf": tokens.other });
  await request("projects", owner, "POST", { ...data, project: {} }, 422);
  const { id } = await request("projects", owner, "POST", data, 201);
  const path = "projects/" + id;
  const draft = await request(path, owner);
  assert.equal(draft.project.name, "First");
  assert.equal(draft.object_key, undefined);
  assert.equal((await request("projects", "other")).length, 0);
  await request(path, "other", "GET", undefined, 404);
  await request(path, "other", "PUT", { ...data, revision: 1 }, 404);
  await request(path + "/submit", owner, "POST", { revision: 1 }, 422);
  const release = await request(path + "/submit", owner, "POST", { revision: 1, shareSource: true }, 201);
  await request("shared/" + release.id, null, "GET", undefined, 404);
  assert.deepEqual(await request("discover"), []);
  const edit = { ...data, title: "Private update", revision: 1 };
  await request(path, owner, "PUT", edit);
  await request(path, owner, "PUT", edit, 409);
  assert.equal((await request("review", "reviewer"))[0].id, release.id);
  await request("review/" + release.id, owner, "POST", { state: "approved" }, 404);
  await request("review/" + release.id, "reviewer", "POST", { state: "approved" });
  const shared = await request("shared/" + release.id);
  assert.equal(shared.project.name, "First");
  assert.equal(shared.object_key, undefined);
  assert.equal(shared.owner_id, undefined);
  assert.equal((await request("discover?kind=game&q=rect")).length, 1);
  assert.equal((await request("discover?kind=app")).length, 0);
  await request(path, owner, "DELETE", { revision: 2 }, 409);
  await request("submissions/" + release.id + "/withdraw", "other", "POST", {}, 404);
  await request("submissions/" + release.id + "/withdraw", owner, "POST", {});
  await request("shared/" + release.id, null, "GET", undefined, 404);
  await request(path, owner, "DELETE", { revision: 2 });
  await db.prepare("UPDATE objects SET created_at=0").run();
  const worker = await mf.getWorker("loom");
  await worker.scheduled();
  assert.equal((await db.prepare("SELECT count(*) AS n FROM objects").first()).n, 0);
  await users.prepare("UPDATE users SET banned=1 WHERE id='local:creator'").run();
  await request("projects", owner, "GET", undefined, 401);
});
