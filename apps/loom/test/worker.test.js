import { strict as assert } from "node:assert";
import test from "node:test";
import { local } from "../scripts/local.js";

async function setup(t) {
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
  return { request, db, mf, users, tokens };
}

test("Community sessions protect D1 drafts and immutable reviewed app releases", async (t) => {
  const { request, db, mf, users, tokens } = await setup(t);
  await request("projects", null, "GET", undefined, 401);
  const project = await request("starter");
  const data = { project, title: "First", kind: "app", description: "A rectangle" };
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
  await request(path + "/publish", owner, "POST", { revision: 1, shareSource: true, kind: "game" }, 409);
  const release = await request(path + "/submit", owner, "POST", { revision: 1, shareSource: true }, 201);
  assert.equal(release.state, "pending");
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
  assert.equal((await request("discover?kind=app&q=rect")).length, 1);
  assert.equal((await request("discover?kind=game")).length, 0);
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

test("only a creator's explicit publish releases a validated game without review", async (t) => {
  const { request, db } = await setup(t);
  const game = { project: await request("starter"), title: "Jump", kind: "game" };
  const owner = "creator";
  const { id } = await request("projects", owner, "POST", game, 201);
  const path = "projects/" + id;
  const publish = path + "/publish";
  const consent = { revision: 1, shareSource: true };
  await request(publish, "other", "POST", consent, 404);
  await request(publish, owner, "POST", { revision: 1 }, 422);
  await request(path + "/submit", owner, "POST", consent, 409);
  assert.deepEqual(await request("discover"), []);
  const first = await request(publish, owner, "POST", consent, 201);
  assert.equal(first.state, "approved");
  assert.equal((await request("discover?kind=game"))[0].id, first.id);
  assert.deepEqual(await request("review", "reviewer"), []);
  await request("review/" + first.id, "reviewer", "POST", { state: "approved" }, 404);
  assert.equal(
    (await db.prepare("SELECT reviewer_id FROM submissions").first()).reviewer_id,
    "system:game-publish",
  );
  await request(publish, owner, "POST", consent, 409);
  await request(path, owner, "PUT", { ...game, title: "Private", revision: 1 });
  await request(publish, owner, "POST", consent, 409);
  assert.equal((await request("shared/" + first.id)).project.name, "Jump");
  const second = await request(publish, owner, "POST", { ...consent, revision: 2 }, 201);
  assert.deepEqual(
    (await request("discover")).map((s) => s.id),
    [second.id],
  );
  const remove = "submissions/" + second.id + "/remove";
  await request(remove, owner, "POST", {}, 404);
  await request(remove, "other", "POST", {}, 404);
  assert.equal((await request(remove, "reviewer", "POST", {})).removed, 2);
  assert.deepEqual(await request("discover"), []);
  for (const release of [first, second]) await request("shared/" + release.id, null, "GET", undefined, 404);
  assert.equal((await request(path, owner)).project.name, "Private");
  await request(publish, owner, "POST", { ...consent, revision: 2 }, 409);
  for (const [revision, field] of [
    [2, "description"],
    [3, "title"],
  ]) {
    await request(path, owner, "PUT", { ...game, revision, [field]: "password: example" });
    await request(publish, owner, "POST", { ...consent, revision: revision + 1 }, 422);
  }
  assert.deepEqual(await request("discover"), []);
});

test("a pending game needs fresh publication consent and keeps its original snapshot", async (t) => {
  const { request, db } = await setup(t);
  const game = { project: await request("starter"), title: "Old game", kind: "game" };
  const { id } = await request("projects", "creator", "POST", game, 201);
  const release = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO submissions(id,author,submitted_at,draft_id,revision,object_key,title,kind,description,cover)
    SELECT ?,'creator',1,id,revision,object_key,title,kind,description,cover FROM drafts WHERE id=?`,
    )
    .bind(release, id)
    .run();
  assert.deepEqual(await request("discover"), []);
  const path = "projects/" + id + "/publish";
  const consent = { revision: 1, shareSource: true };
  assert.equal((await request(path, "creator", "POST", consent, 201)).id, release);
  assert.equal((await request("shared/" + release)).title, game.title);
  await request("submissions/" + release + "/withdraw", "creator", "POST", {});
  await request(path, "creator", "POST", consent, 409);
  assert.deepEqual(await request("discover"), []);
});
