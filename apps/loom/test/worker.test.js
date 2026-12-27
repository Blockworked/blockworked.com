import { strict as assert } from "node:assert";
import test from "node:test";
import { decode } from "fast-png";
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
    assert.ok([expected].flat().includes(res.status), path + " " + res.status + " " + text.slice(0, 170));
    assert.match(res.headers.get("cache-control"), /no-store/);
    return JSON.parse(text);
  }
  for (const user in sessions) {
    const auth = await request("session", user);
    assert.equal(auth.user.name, user);
    tokens[user] = auth.csrf;
  }
  return { request, db, mf, users, tokens, origin, sessions };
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
  assert.equal((await request("games/" + id)).id, first.id);
  assert.equal((await request("discover"))[0].gameId, id);
  assert.equal((await request("discover?kind=game"))[0].id, first.id);
  assert.deepEqual(await request("review", "reviewer"), []);
  await request("review/" + first.id, "reviewer", "POST", { state: "approved" }, 404);
  assert.equal(
    (await db.prepare("SELECT reviewer_id FROM submissions").first()).reviewer_id,
    "system:game-publish",
  );
  assert.deepEqual(await request(publish, owner, "POST", consent), first);
  await request(path, owner, "PUT", { ...game, title: "Private", revision: 1 });
  await request(publish, owner, "POST", consent, 409);
  assert.equal((await request("shared/" + first.id)).project.name, "Jump");
  const second = await request(publish, owner, "POST", { ...consent, revision: 2 }, 201);
  assert.deepEqual(
    (await request("discover")).map((s) => s.id),
    [second.id],
  );
  assert.equal((await request("games/" + id)).id, second.id);
  assert.equal((await request("shared/" + first.id)).project.name, "Jump");
  const remove = "submissions/" + second.id + "/remove";
  await request(remove, owner, "POST", {}, 404);
  await request(remove, "other", "POST", {}, 404);
  await request(remove, "reviewer", "POST", { note: 5 }, 422);
  const art = "Uses someone else's art.";
  assert.equal((await request(remove, "reviewer", "POST", { note: "  " + art + "\n" })).removed, 2);
  const notes = (await request("projects", owner)).find((d) => d.id === id).releases.map((r) => r.review_note);
  assert.deepEqual(notes, [art, art]);
  assert.deepEqual(await request("discover"), []);
  for (const release of [first, second]) await request("shared/" + release.id, null, "GET", undefined, 404);
  await request("games/" + id, null, "GET", undefined, 404);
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
  await request(path, owner, "PUT", { ...game, revision: 4 });
  const replacement = await request(publish, owner, "POST", { ...consent, revision: 5 }, 201);
  assert.equal(replacement.gameUrl, first.gameUrl);
  assert.equal((await request("games/" + id)).id, replacement.id);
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

test("chat previews show only public listings and their PNGs, without cookies or JavaScript", async (t) => {
  const { request, mf, origin, sessions } = await setup(t);
  const owner = "creator";
  const project = await request("starter");
  const game = { title: 'Jump "high" & <win>', description: 'Try <b>up</b> "now"', kind: "game", project };
  const { id } = await request("projects", owner, "POST", game, 201);
  const get = (path, headers = {}) => mf.dispatchFetch(origin + path, { headers });
  const page = async (path, headers) => {
    const response = await get(path, headers);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control"), /no-store/);
    return response.text();
  };
  const png = async (path) => {
    const response = await get(path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/png");
    const image = decode(new Uint8Array(await response.arrayBuffer()), { checkCrc: true });
    assert.deepEqual([image.width, image.height], [960, 540]);
    assert.ok(new Set(image.data).size >= 3);
    return image;
  };
  const privateHtml = await page("/?draft=" + id, { Cookie: "session=" + sessions.creator });
  assert.ok(privateHtml.includes('property="og:title" content="Blockloom Community"'));
  assert.doesNotMatch(privateHtml, /Jump|Try |creator/);
  assert.equal((await get("/preview/share/" + id + ".png")).status, 404);
  assert.equal((await get("/preview/draft/" + id + ".png")).status, 404);

  const release = await request(
    "projects/" + id + "/publish",
    owner,
    "POST",
    { revision: 1, shareSource: true },
    201,
  );
  await request("projects/" + id, owner, "PUT", { ...game, revision: 1, title: "Unpublished" });
  const path = "/?share=" + release.id;
  const imagePath = "/preview/share/" + release.id + ".png";
  const html = await page(path);
  assert.ok(html.includes('property="og:title" content="Jump &quot;high&quot; &amp; &lt;win&gt;"'));
  assert.ok(
    html.includes(
      'property="og:description" content="By creator. Try &lt;b&gt;up&lt;/b&gt; &quot;now&quot;"',
    ),
  );
  assert.ok(html.includes('property="og:url" content="' + origin + path + '"'));
  assert.ok(html.includes('property="og:image" content="' + origin + imagePath + '"'));
  assert.doesNotMatch(html, /Unpublished|<win>|<b>up|object_key|strands/);
  await png(imagePath);
  await request("submissions/" + release.id + "/withdraw", owner, "POST", {});
  assert.doesNotMatch(await page(path), /Jump|Try |creator/);
  assert.equal((await get(imagePath)).status, 404);
  const catalog = await request("examples");
  assert.deepEqual(
    catalog.map((item) => item.id),
    [
      "platformer",
      "penalty-kicks",
      "pixel-art",
      "crossing",
      "marble-run",
      "doorways",
      "workshop",
      "air-hockey",
      "cradle",
      "henhouse",
    ],
  );
  for (const item of catalog) {
    const project = await request("examples/" + item.id);
    assert.equal(item.tracing, ["air-hockey", "cradle"].includes(item.id));
    const cover = JSON.parse(item.cover);
    if (item.dimension === "3D") assert.ok(cover.polygons.length > 0);
    else assert.ok(cover.shapes.length > project.actors.length && cover.shapes.length <= 4096);
    const uploaded = await request("projects", owner, "POST", { ...item, project }, 201);
    assert.equal((await request("projects/" + uploaded.id, owner)).cover, item.cover);
    assert.ok(
      (await page("/?example=" + item.id)).includes('property="og:title" content="' + item.title + '"'),
    );
    await png("/preview/example/" + item.id + ".png");
  }
  assert.equal((await request("examples?id=sunset-hop"))[0].title, "Sunset Hop");
  const starter = await page("/?example=sunset-hop&play=1");
  assert.ok(starter.includes('property="og:url" content="' + origin + '/?example=sunset-hop"'));
  assert.ok(starter.includes('property="og:title" content="Sunset Hop"'));
  const sunset = await png("/preview/example/sunset-hop.png");
  const ball = 365 * 960 + 135;
  const pixel = sunset.palette
    ? sunset.palette[sunset.data[ball]]
    : Array.from(sunset.data.slice(ball * 3, ball * 3 + 3));
  assert.deepEqual(pixel, [255, 76, 97]);
});

test("private matches require an authenticated same-origin handshake and limit room creation", async (t) => {
  const { request, tokens, users } = await setup(t);
  const host = "creator";
  const rooms = "rooms?example=penalty-kicks";
  await request(rooms, null, "POST", {}, 401);
  await request(rooms, host, "POST", {}, 403, { Origin: "https://elsewhere.example" });
  await request(rooms, host, "POST", {}, 403, { "x-loom-csrf": tokens.other });
  await request(rooms, host, "GET", undefined, 404);
  await request("rooms", host, "POST", {}, 404);
  const { room } = await request(rooms, host, "POST", {}, 201);
  const path = "rooms/" + room + "/socket?example=penalty-kicks";
  const handshake = {
    Upgrade: "websocket",
    "Sec-WebSocket-Protocol": "loom.v1, csrf." + tokens[host],
  };
  await request(path, null, "GET", undefined, 401, handshake);
  await request(path, host, "GET", undefined, 426);
  await request(path, host, "GET", undefined, 403, { Upgrade: "websocket" });
  await request(path, host, "GET", undefined, 403, { ...handshake, Origin: "https://elsewhere.example" });
  await request(path, "other", "GET", undefined, 403, handshake);
  await request("rooms/" + room + "/create", host, "POST", {}, 404);
  for (let i = 0; i < 10; i++) await request(rooms, host, "POST", {}, 201);
  await request(rooms, host, "POST", {}, 429);
  await request(rooms, "other", "POST", {}, 201);
  await users.prepare("UPDATE users SET banned=1 WHERE id='local:creator'").run();
  await request(path, host, "GET", undefined, 401, handshake);
});

test("Media uploads are owner-only, atomic, immutable and collected with withdrawn revisions", async (t) => {
  const { request, db, mf } = await setup(t);
  const { library, pack } = await import("../public/model-data.js");
  const { measure, parts, joinMedia } = await import("../public/media.js");
  const owner = "creator";
  const project = await request("starter");
  const data = { title: project.name, kind: "game", project };
  const { id } = await request("projects", owner, "POST", data, 201);
  const path = "projects/" + id;
  const clip = pack(new Int16Array(220500).fill(12));
  const entries = library(project, true);
  for (let i = 0; i < 10; i++) entries["audio-" + String(i).repeat(32)] = { name: "Tone " + i, audio: clip };
  const batch = measure(project);
  const pages = [...parts(batch.media)];
  assert.equal(pages.length, 3);
  await request("uploads", null, "POST", {}, 401);
  const { upload } = await request("uploads", owner, "POST", {}, 201);
  const part = "uploads/" + upload + "/";
  const save = { ...data, revision: 1, project: batch.manifest, parts: pages.length, upload };
  await request(part + 0, "other", "PUT", { chunks: pages[0] }, 404);
  await request(part + 0, owner, "PUT", { chunks: pages[0] });
  await request(part + 0, owner, "PUT", { chunks: pages[0] }, 409);
  await request(path, owner, "PUT", save, 422);
  assert.equal((await request(path, owner)).revision, 1);
  await request(part + 2, owner, "PUT", { chunks: pages[2] });
  const status = await request("uploads/" + upload, owner);
  assert.deepEqual(status.parts, [0, 2]);
  assert.ok(status.expiresAt > Date.now());
  const { createHash } = await import("node:crypto");
  assert.deepEqual(status.details[1], {
    index: 2,
    size: JSON.stringify(pages[2]).length,
    sha256: createHash("sha256").update(JSON.stringify(pages[2])).digest("hex"),
  });
  await request(part + 1, owner, "PUT", { chunks: pages[1] });
  await request(path, owner, "PUT", { ...save, parts: 2 }, 422);
  await request(path, owner, "PUT", save);
  await request(part + 3, owner, "PUT", { chunks: ["aaaa"] }, 404);
  await request("uploads/" + upload, owner, "GET", undefined, 404);
  await request("uploads/" + upload, owner, "DELETE", undefined, 404);
  await request(path, "other", "GET", undefined, 404);
  const { id: release } = await request(
    path + "/publish",
    owner,
    "POST",
    { revision: 2, shareSource: true },
    201,
  );
  const shared = await request("shared/" + release);
  assert.deepEqual(joinMedia(shared.project, shared.media), project);
  const worker = await mf.getWorker("loom");
  const bucket = await mf.getR2Bucket("PROJECTS", "loom");
  await db.prepare("UPDATE objects SET created_at=0").run();
  await worker.scheduled();
  assert.equal((await bucket.list()).objects.length, 4);
  const update = { title: "Still private", kind: "game", reuse: true, project: batch.manifest, revision: 2 };
  await request(path, "other", "PUT", update, 404);
  await request(path, owner, "PUT", update);
  await request(path, owner, "PUT", update, 409);
  assert.equal((await request("shared/" + release)).project.name, project.name);
  assert.equal((await bucket.list()).objects.length, 5);
  await request("submissions/" + release + "/withdraw", owner, "POST", {});
  await worker.scheduled();
  assert.equal((await bucket.list()).objects.length, 4);
  const copy = await request(path, owner);
  assert.deepEqual(joinMedia(copy.project, copy.media), { ...project, name: update.title });
  await request(path, owner, "DELETE", { revision: 3 });
  await db.prepare("UPDATE objects SET created_at=0").run();
  await worker.scheduled();
  assert.equal((await bucket.list()).objects.length, 0);
});

test("create receipts survive concurrent retries, edits and deletion without crossing owners", async (t) => {
  const { request, db } = await setup(t);
  const data = {
    title: "Start",
    project: await request("starter"),
    kind: "game",
    requestId: crypto.randomUUID(),
  };
  const create = () => request("projects", "creator", "POST", data, [200, 201]);
  await request("projects", "creator", "POST", { ...data, requestId: "abc" }, 400);
  const [first, second] = await Promise.all([create(), create()]);
  assert.deepEqual(first, second);
  assert.equal((await request("projects", "creator")).length, 1);
  assert.notEqual((await request("projects", "other", "POST", data, 201)).id, first.id);
  await request("projects", "creator", "POST", { ...data, title: "Changed" }, 409);
  const path = "projects/" + first.id;
  const edits = await Promise.all(
    ["A", "B"].map((title) => request(path, "creator", "PUT", { ...data, title, revision: 1 }, [200, 409])),
  );
  assert.equal(edits.filter((r) => r.revision === 2).length, 1);
  assert.equal((await request(path, "creator")).project.name, edits[0].revision ? "A" : "B");
  assert.deepEqual(await request("projects", "creator", "POST", data), first);
  assert.equal((await db.prepare("SELECT count(*) n FROM drafts").first()).n, 2);
  await request(path, "creator", "DELETE", { revision: 2 });
  await request("projects", "creator", "POST", data, 409);
});

test("stable app links and previews follow approval and fall back on withdrawal", async (t) => {
  const { request, origin, mf } = await setup(t);
  const data = { title: "Original", kind: "app", project: await request("starter") };
  const { id } = await request("projects", "creator", "POST", data, 201);
  const path = "projects/" + id;
  const submit = (revision, status) =>
    request(path + "/submit", "creator", "POST", { revision, shareSource: true }, status);
  const review = (release, state) => request("review/" + release.id, "reviewer", "POST", { state });
  const withdraw = (release) => request("submissions/" + release.id + "/withdraw", "creator", "POST", {});
  const url = origin + "/?game=" + id;
  const image = origin + "/preview/game/" + id + ".png";
  const unavailable = async () => {
    await request("games/" + id, null, "GET", undefined, 404);
    for (const link of [url, image]) {
      const response = await mf.dispatchFetch(link);
      assert.equal(response.status, 404);
      assert.match(response.headers.get("cache-control"), /no-store/);
      assert.doesNotMatch(await response.text(), /Original|Hidden edit/);
    }
  };
  const first = await submit(1, 201);
  assert.equal(first.gameUrl, url);
  assert.deepEqual(await submit(1, 200), first);
  await unavailable();
  await review(first, "approved");
  assert.deepEqual(await submit(1, 200), { ...first, state: "approved" });
  await request(path, "creator", "PUT", { ...data, revision: 1, title: "Hidden edit" });
  const second = await submit(2, 201);
  assert.equal((await request("games/" + id)).id, first.id);
  const html = await (await mf.dispatchFetch(url)).text();
  for (const value of [url, image, "Original"]) assert.ok(html.includes(value));
  assert.doesNotMatch(html, /Hidden edit/);
  assert.equal((await mf.dispatchFetch(image)).status, 200);
  await review(second, "approved");
  assert.equal((await request("games/" + id)).project.name, "Hidden edit");
  assert.equal((await request("shared/" + first.id)).project.name, "Original");
  await withdraw(second);
  await submit(2, 409);
  assert.equal((await request("games/" + id)).id, first.id);
  await request(path, "creator", "PUT", { ...data, revision: 2 });
  const third = await submit(3, 201);
  await request(path, "creator", "PUT", { ...data, revision: 3 });
  await submit(4, 409);
  const reject = (note, status) =>
    request("review/" + third.id, "reviewer", "POST", { state: "rejected", note }, status);
  await reject("x".repeat(501), 422);
  await reject("Hidden\u0007bell", 422);
  await reject("The menu button does nothing.\nTry it on a phone.");
  const releases = (await request("projects", "creator")).find((d) => d.id === id).releases;
  assert.deepEqual(
    releases.map((r) => [r.revision, r.state, r.review_note]),
    [
      [3, "rejected", "The menu button does nothing.\nTry it on a phone."],
      [2, "withdrawn", null],
      [1, "approved", null],
    ],
  );
  assert.doesNotMatch(JSON.stringify(await request("discover")), /menu button/);
  await withdraw(await submit(4, 201));
  assert.equal((await request("games/" + id)).id, first.id);
  await withdraw(first);
  await unavailable();
});

test("upload cancellation frees a slot and respects ownership and expiry", async (t) => {
  const { request, db, mf } = await setup(t);
  const begin = async () => (await request("uploads", "creator", "POST", {}, 201)).upload;
  const path = "uploads/" + (await begin());
  await request(path + "/0", "creator", "PUT", { chunks: ["aaaa"] });
  for (const method of ["GET", "DELETE"]) await request(path, "other", method, undefined, 404);
  for (let i = 0; i < 4; i++) await begin();
  await request("uploads", "creator", "POST", {}, 429);
  assert.deepEqual(await request(path, "creator", "DELETE"), { cancelled: true });
  await request(path, "creator", "GET", undefined, 404);
  const bucket = await mf.getR2Bucket("PROJECTS", "loom");
  assert.equal((await bucket.list()).objects.length, 0);
  const expired = "uploads/" + (await begin());
  await db.prepare("UPDATE objects SET created_at=0").run();
  for (const method of ["GET", "DELETE"]) await request(expired, "creator", method, undefined, 404);
});

test("packed creates replay after sealing and damaged replacement media never advances a release", async (t) => {
  const { request, mf } = await setup(t);
  const { library, pack } = await import("../public/model-data.js");
  const { measure, parts } = await import("../public/media.js");
  const project = await request("starter");
  library(project, true)["audio-" + "0".repeat(32)] = {
    name: "Tone",
    audio: pack(new Int16Array(2048).fill(12)),
  };
  const batch = measure(project);
  const [chunks] = parts(batch.media);
  async function send() {
    const { upload } = await request("uploads", "creator", "POST", {}, 201);
    await request("uploads/" + upload + "/0", "creator", "PUT", { chunks });
    return upload;
  }
  const data = {
    title: "Packed",
    kind: "game",
    project: batch.manifest,
    parts: 1,
    upload: await send(),
    requestId: crypto.randomUUID(),
  };
  const saved = await request("projects", "creator", "POST", data, 201);
  assert.deepEqual(await request("projects", "creator", "POST", data), saved);
  const path = "projects/" + saved.id;
  const consent = { revision: 1, shareSource: true };
  await request(path + "/publish", "creator", "POST", consent, 201);
  const before = await request("games/" + saved.id);
  const upload = await send();
  const bucket = await mf.getR2Bucket("PROJECTS", "loom");
  const part = (await bucket.list()).objects.find((o) => o.key.endsWith(upload + "/0"));
  const { customMetadata } = await bucket.head(part.key);
  assert.ok(customMetadata.sha256);
  const damaged = JSON.stringify(chunks).replace(/[a-zA-Z]/, (c) => (c === "A" ? "B" : "A"));
  await bucket.put(part.key, damaged, { customMetadata });
  await request(path, "creator", "PUT", { ...data, upload, revision: 1 }, 422);
  assert.equal((await request(path, "creator")).revision, 1);
  assert.deepEqual(await request("games/" + saved.id), before);
});

test("collection caps each run and preserves pending, approved and private objects", async (t) => {
  const { request, db, mf } = await setup(t);
  const data = { title: "One", kind: "app", project: await request("starter") };
  const { id } = await request("projects", "creator", "POST", data, 201);
  const path = "projects/" + id;
  const submit = (revision) =>
    request(path + "/submit", "creator", "POST", { revision, shareSource: true }, 201);
  const approved = await submit(1);
  await request("review/" + approved.id, "reviewer", "POST", { state: "approved" });
  await request(path, "creator", "PUT", { ...data, revision: 1, title: "Two" });
  const pending = await submit(2);
  await request(path, "creator", "PUT", { ...data, revision: 2, title: "Three" });
  await db.prepare("UPDATE objects SET created_at=0").run();
  await db
    .prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<101)
    INSERT INTO objects SELECT 'projects/stale-'||i,'unused',1 FROM n`,
    )
    .run();
  const worker = await mf.getWorker("loom");
  await worker.scheduled();
  assert.equal((await db.prepare("SELECT count(*) n FROM objects").first()).n, 4);
  assert.equal((await request("games/" + id)).project.name, "One");
  assert.equal((await request("review/" + pending.id, "reviewer")).project.name, "Two");
  assert.equal((await request(path, "creator")).project.name, "Three");
});
