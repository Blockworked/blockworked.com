import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers/accounts.ts";
import { acceptCrashReport, crashList, crashPage, expireCrashReports, MAX_BYTES, readReport, signature } from "../src/crash-reports.ts";

const report = (over: Record<string, unknown> = {}) => ({
  app: "editor", version: "0.1.0", os: "linux", arch: "x86_64", kind: "panic",
  message: "index out of bounds: the len is 3 but the index is 7", location: "blockloom-app/src/commands.rs:120",
  thread: "main", backtrace: "0: main", log: ["error Ball: no image"], at: 1_800_000_000, ...over,
});
const post = (body: unknown, ip = "203.0.113.9", type = "application/json") =>
  new Request("https://community.example.com/api/v1/crash-reports", { method: "POST", headers: { "Content-Type": type, "CF-Connecting-IP": ip }, body: typeof body === "string" ? body : JSON.stringify(body) });

test("a report is stored without its sender and grouped by signature", async () => {
  const { sql, env } = fixture();
  const first = await acceptCrashReport(post(report()), env);
  assert.equal(first.status, 201);
  const { id } = await first.json() as { id: number };
  // The same crash with other numbers in it is the same crash.
  assert.equal((await acceptCrashReport(post(report({ message: "index out of bounds: the len is 4 but the index is 9", version: "0.1.1" })), env)).status, 201);
  const rows = sql.prepare("SELECT * FROM crash_reports").all() as Record<string, unknown>[];
  assert.equal(rows.length, 2);
  assert.equal(rows[0].signature, rows[1].signature);
  assert.ok(!JSON.stringify(rows).includes("203.0.113.9"), "no address is kept");
  const list = await crashList(env, "https://support.example.com");
  assert.match(list.body, /2 reports/);
  const one = await crashPage(env, "https://support.example.com", id);
  assert.match(one!.body, /commands\.rs:120/);
  assert.match(one!.body, /versions 0\.1\.0,0\.1\.1|versions 0\.1\.1,0\.1\.0/);
  assert.equal(await crashPage(env, "https://support.example.com", 999), null);
});

test("what isn't a Blockloom report is refused with the fix", async () => {
  const { env } = fixture();
  for (const [body, status] of [
    ["not json", 400], [report({ app: "virus" }), 400], [report({ message: 5 }), 400], [report({ log: "x" }), 400], [report({ version: "" }), 400],
  ] as const) {
    const res = await acceptCrashReport(post(body), env);
    assert.equal(res.status, status, JSON.stringify(body));
    assert.match((await res.json() as { error: string }).error, /:/);
  }
  assert.equal((await acceptCrashReport(post(report(), "203.0.113.9", "text/plain"), env)).status, 415);
  assert.equal((await acceptCrashReport(post(report({ backtrace: "x".repeat(MAX_BYTES) })), env)).status, 413);
});

test("one network can't flood the reports", async () => {
  const { env } = fixture();
  let last = 0;
  for (let i = 0; i < 21; i++) last = (await acceptCrashReport(post(report(), "198.51.100.1"), env)).status;
  assert.equal(last, 429);
  assert.equal((await acceptCrashReport(post(report(), "198.51.100.2"), env)).status, 201);
});

test("fields are capped and reports expire", async () => {
  const r = readReport(report({ log: Array.from({ length: 300 }, (_, i) => `line ${i}`), message: "m".repeat(5000) }));
  assert.ok(typeof r !== "string");
  assert.equal(r.log.length, 200);
  assert.equal(r.message.length, 4000);
  assert.equal(await signature(r), await signature({ ...r, version: "9.9.9", os: "windows" }));
  const { sql, env } = fixture();
  await acceptCrashReport(post(report()), env);
  await expireCrashReports(env, Date.now() + 91 * 86400_000).run();
  assert.equal((sql.prepare("SELECT COUNT(*) AS n FROM crash_reports").get() as { n: number }).n, 0);
});
