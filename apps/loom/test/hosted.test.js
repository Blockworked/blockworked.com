import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { decode } from "fast-png";
import { local } from "../scripts/local.js";

test("build ownership, registered engines, immutable releases and withdrawal", async (t) => {
  const { origin, mf, sessions, close } = await local();
  t.after(close);
  const bucket = await mf.getR2Bucket("PROJECTS", "loom");
  async function client(who) {
    const cookie = "session=" + sessions[who];
    const { csrf } = await (await fetch(origin + "/api/session", { headers: { cookie } })).json();
    return async (path, status = 200, body, method = body ? "POST" : "GET") => {
      const binary = Buffer.isBuffer(body);
      const res = await fetch(origin + "/api/" + path, {
        method,
        headers: {
          cookie,
          origin,
          "x-loom-csrf": csrf,
          "content-type": binary ? "application/octet-stream" : "application/json",
        },
        body: binary ? body : JSON.stringify(body),
      });
      const text = await res.text();
      assert.equal(res.status, status, path + " " + text.slice(0, 110));
      return res.headers.get("content-type").includes("json") ? JSON.parse(text) : text;
    };
  }
  const owner = await client("creator"),
    other = await client("other");
  const part = (type, text) => ({
    file: type + "-" + createHash("sha256").update(text).digest("hex") + ".pack",
    bytes: text.length,
  });
  const player = part("player", "engine"),
    opening = part("opening", "game");
  const scene = { name: "Forest", part: part("scene", "tree"), files: { "assets/tree.png": 4 } };
  const build = { version: 1, boot: "start", opening, player, scenes: { forest: scene } };
  await owner("builds/check", 422, { player });
  await bucket.put("engines/" + player.file, "engine");
  await bucket.put("engines/" + player.file + ".html", "frame");
  await owner("builds/check", 200, { player });
  await owner("engines/current", 503);
  await bucket.put("engines/current.json", JSON.stringify(player));
  assert.deepEqual(await (await fetch(origin + "/api/engines/current")).json(), player);
  for (const bad of [
    { ...build, version: 2 },
    { ...build, boot: "forest" },
    { ...build, opening: player },
    { ...build, scenes: { forest: { ...scene, files: { "assets/../bad": 3 } } } },
  ])
    await owner("builds", 422, bad);
  const { upload } = await owner("builds", 201, build);
  const prefix = "builds/" + upload + "/";
  await other(prefix + opening.file, 404, Buffer.from("game"), "PUT");
  await owner(prefix + player.file, 422, Buffer.from("engine"), "PUT");
  await owner(prefix + opening.file, 422, Buffer.from("fake"), "PUT");
  const save = {
    title: "Hosted game",
    kind: "game",
    description: "An example",
    requestId: randomUUID(),
    upload,
    build,
  };
  await owner("projects", 422, save);
  await owner(prefix + opening.file, 200, Buffer.from("game"), "PUT");
  await owner(prefix + scene.part.file, 200, Buffer.from("tree"), "PUT");
  const { id } = await owner("projects", 201, save);
  assert.equal((await owner("projects", 200, save)).id, id);
  const path = "projects/" + id;
  const thumbnail = { revision: 1, pixels: Buffer.alloc(640 * 360 * 3, 123).toString("base64") };
  const artwork = path + "/cover";
  await other(artwork, 404);
  await other(artwork, 404, thumbnail, "PUT");
  await owner(artwork, 409, { ...thumbnail, revision: 9 }, "PUT");
  await owner(artwork, 422, { ...thumbnail, pixels: "bad" }, "PUT");
  await owner(artwork, 200, thumbnail, "PUT");
  const image = async (source, status = 200) => {
    const response = await fetch(origin + "/preview/" + source + ".png");
    assert.equal(response.status, status);
    if (status !== 200) return;
    assert.match(response.headers.get("cache-control"), /no-store/);
    return decode(new Uint8Array(await response.arrayBuffer())).data[0];
  };
  await image("game/" + id, 404);
  const partPath = "/" + opening.file + "?revision=1";
  const validate = (url, who) =>
    fetch(origin + "/api/" + url + partPath, {
      headers: { cookie: "session=" + sessions[who], "If-None-Match": '"' + opening.file + '"' },
    });
  assert.equal(await owner(path + partPath), "game");
  assert.equal((await validate(path, "creator")).status, 304);
  assert.equal((await validate(path, "other")).status, 404);
  await other(path + partPath, 404);
  await other("games/" + id, 404);
  await owner(path + "/publish", 422, { revision: 1, shareSource: true });
  const first = await owner(path + "/publish", 201, { revision: 1, shareBuild: true });
  assert.equal(await image("share/" + first.id), 123);
  assert.equal(await image("game/" + id), 123);
  assert.equal((await other("discover"))[0].hosted, 1);
  assert.equal((await other("games/" + id)).rayPlayer, null);
  const upgrade = part("player", "tracing player");
  await bucket.put("engines/" + player.file + "." + opening.file + ".rays.json", JSON.stringify(upgrade));
  assert.deepEqual((await other("games/" + id)).rayPlayer, upgrade);
  const fixed = "shared/" + first.id;
  assert.equal(await other(fixed + partPath), "game");
  assert.deepEqual((await other("games/" + id)).build, build);
  const next = { ...build, scenes: {}, opening: part("opening", "next") };
  const updated = await owner("builds", 201, next);
  await owner("builds/" + updated.upload + "/" + next.opening.file, 200, Buffer.from("next"), "PUT");
  const update = { ...save, requestId: undefined, build: next, upload: updated.upload, revision: 1 };
  await owner(path, 409, { ...update, revision: 2 }, "PUT");
  await owner(path, 200, update, "PUT");
  await owner(path + partPath, 404);
  assert.equal((await validate(path, "creator")).status, 404);
  assert.equal((await validate(fixed, "other")).status, 304);
  assert.equal((await other("games/" + id)).revision, 1);
  await owner(path + "/publish", 409, { revision: 1, shareBuild: true });
  const second = await owner(path + "/publish", 201, { revision: 2, shareBuild: true });
  assert.equal((await other("games/" + id)).revision, 2);
  assert.equal((await other("games/" + id)).rayPlayer, null);
  assert.equal(await image("game/" + id), 123);
  await owner(artwork, 409, thumbnail, "PUT");
  await owner(
    artwork,
    200,
    { revision: 2, pixels: Buffer.alloc(640 * 360 * 3, 87).toString("base64") },
    "PUT",
  );
  assert.equal(await image("game/" + id), 87);
  assert.equal(await image("share/" + first.id), 123);
  assert.equal(await other(fixed + partPath), "game");
  await owner("submissions/" + second.id + "/withdraw", 200, {});
  assert.equal((await other("games/" + id)).revision, 1);
  await image("share/" + second.id, 404);
  assert.equal(await image("game/" + id), 123);
  await owner("submissions/" + first.id + "/withdraw", 200, {});
  await other(fixed + partPath, 404);
  assert.equal((await validate(fixed, "other")).status, 404);
  await other("games/" + id, 404);
});
