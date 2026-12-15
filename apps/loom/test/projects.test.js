import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import * as sql from "../src/projects.js";

test("only the owner can save or submit the current revision", t => {
  const db = setup(t);
  assert.equal(db.prepare(sql.open).get("draft", "other"), undefined);
  for (const [user, revision] of [["other", 1], ["owner", 0]]) {
    assert.equal(db.prepare(sql.save).run("other-key", 2, "draft", user, revision).changes, 0);
    assert.equal(db.prepare(sql.submit).run("release", "Game", "game", 2, "draft", user, revision).changes, 0);
  }
  assert.equal(db.prepare(sql.open).get("draft", "owner").object_key, "key-1");
  assert.deepEqual(db.prepare(sql.discover).all(), []);
});

test("an approved share never exposes later drafts or the private object key", t => {
  const db = setup(t);
  const submit = db.prepare(sql.submit);
  const approve = db.prepare("UPDATE submissions SET state='approved', reviewer_id='mod', reviewed_at=5 WHERE id=?");
  submit.run("one", "First", "app", 2, "draft", "owner", 1);
  assert.equal(db.prepare(sql.shared).get("one"), undefined);
  db.prepare(sql.save).run("private-2", 3, "draft", "owner", 1);
  assert.equal(db.prepare("SELECT object_key FROM submissions").get().object_key, "key-1");
  assert.throws(() => db.exec("UPDATE submissions SET object_key='private-2'"), /new revision/);
  approve.run("one");
  submit.run("two", "Second", "app", 4, "draft", "owner", 2);
  const browse = () => db.prepare(sql.discover).all();
  assert.deepEqual(browse().map(p => p.title), ["First"]);
  assert.equal("object_key" in browse()[0], false);
  approve.run("two");
  assert.deepEqual(browse().map(p => p.title), ["Second"]);
  assert.equal(db.prepare(sql.shared).get("one").title, "First");
  assert.equal(db.prepare(sql.withdraw).run("one", "other").changes, 0);
  assert.equal(db.prepare(sql.withdraw).run("one", "owner").changes, 1);
  assert.equal(db.prepare(sql.shared).get("one"), undefined);
});

function setup(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(readFileSync(new URL("../migrations/0001_projects.sql", import.meta.url), "utf8"));
  db.prepare(sql.create).run("draft", "owner", "key-1", 1);
  return db;
}
