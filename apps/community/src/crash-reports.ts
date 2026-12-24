// Crash reports Blockloom sends when its user opted in (Blockloom's
// blockloom-core/src/crash.rs). No account and no address is stored: the
// network only keys a rate limit. Staff read them on the helpdesk.

import type { Env } from "./index.ts";
import { hash } from "./auth.ts";
import { limit } from "./account-security.ts";
import { clientIp, ipHash } from "./moderation.ts";
import { esc } from "./pages.ts";
import { notify } from "./notifications.ts";

/** What one report may weigh, as Blockloom caps its fields well under it. */
export const MAX_BYTES = 256 * 1024;
/** Reports from one network an hour. */
const PER_HOUR = 20;
export const KEEP_DAYS = 90;

export interface CrashReport {
  app: string;
  version: string;
  os: string;
  arch: string;
  kind: string;
  message: string;
  location: string;
  thread: string;
  backtrace: string;
  log: string[];
  at: number;
}

interface Row {
  id: number;
  app: string;
  version: string;
  os: string;
  arch: string;
  kind: string;
  signature: string;
  message: string;
  location: string;
  thread: string;
  backtrace: string;
  log: string;
  crashed_at: number;
  created_at: number;
}

function fail(error: string, status: number): Response {
  return new Response(JSON.stringify({ error }), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
}

const text = (value: unknown, max: number, fallback = ""): string | null =>
  value === undefined ? fallback : typeof value === "string" ? value.slice(0, max) : null;

/** A report as Blockloom writes it, or why it isn't one. */
export function readReport(value: unknown): CrashReport | string {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "A crash report is a JSON object: send the file Blockloom saved";
  const v = value as Record<string, unknown>;
  const app = text(v.app, 20);
  if (app !== "editor" && app !== "runtime") return "app must be editor or runtime: send a report Blockloom made";
  const fields = {
    version: text(v.version, 40), os: text(v.os, 40), arch: text(v.arch, 40), kind: text(v.kind, 20, "panic"),
    message: text(v.message, 4000), location: text(v.location, 4000, ""), thread: text(v.thread, 200, ""), backtrace: text(v.backtrace, 60000, ""),
  };
  for (const [name, field] of Object.entries(fields)) {
    if (field === null) return `${name} must be text: send a report Blockloom made`;
  }
  if (!fields.version || !fields.os || !fields.arch || !fields.message) return "version, os, arch and message are needed: send a report Blockloom made";
  const log = v.log === undefined ? [] : v.log;
  if (!Array.isArray(log) || log.some((l) => typeof l !== "string")) return "log must be a list of lines: send a report Blockloom made";
  const at = typeof v.at === "number" && Number.isFinite(v.at) ? Math.floor(v.at) : 0;
  return { app, ...(fields as Record<keyof typeof fields, string>), log: (log as string[]).slice(-200).map((l) => l.slice(0, 500)), at };
}

/** Groups one crash across machines and versions: where it happened and what it said, numbers left out. */
export async function signature(report: CrashReport): Promise<string> {
  const message = report.message.replace(/\d+/g, "#").slice(0, 300);
  return (await hash(`${report.app}|${report.location}|${message}`)).slice(0, 16);
}

/** POST /api/v1/crash-reports. */
export async function acceptCrashReport(req: Request, env: Env): Promise<Response> {
  if ((req.headers.get("Content-Type") ?? "").split(";")[0] !== "application/json") return fail("Send the report as application/json", 415);
  const network = (await ipHash(env, clientIp(req))) ?? "unknown";
  if (!(await limit(env, "crash", network, PER_HOUR, 3600))) return fail("Too many crash reports from this network: try again in an hour", 429);
  const raw = await req.arrayBuffer();
  if (raw.byteLength > MAX_BYTES) return fail(`A crash report is at most ${MAX_BYTES / 1024} KB: send the file Blockloom saved`, 413);
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return fail("That isn't JSON: send the file Blockloom saved", 400);
  }
  const report = readReport(value);
  if (typeof report === "string") return fail(report, 400);
  const sig = await signature(report);
  const seen = await env.DB.prepare("SELECT 1 FROM crash_reports WHERE signature = ? LIMIT 1").bind(sig).first();
  const row = await env.DB.prepare(`INSERT INTO crash_reports (app, version, os, arch, kind, signature, message, location, thread, backtrace, log, crashed_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`)
    .bind(report.app, report.version, report.os, report.arch, report.kind, sig, report.message, report.location, report.thread, report.backtrace, JSON.stringify(report.log), report.at * 1000, Date.now())
    .first<{ id: number }>();
  // Staff hear about a crash the first time it is seen, not every copy.
  if (!seen) {
    await notify(env, { title: `New Blockloom crash (${report.app} ${report.version})`, text: `${report.message.slice(0, 500)}\n${report.location}\n${report.os} ${report.arch}`, url: `${(env.SUPPORT_URL || "https://support.blockworked.com").replace(/\/$/, "")}/crashes/${row!.id}` });
  }
  return new Response(JSON.stringify({ id: row!.id }), { status: 201, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
}

function when(ms: number): string {
  return new Date(ms).toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

/** The helpdesk's /crashes page: one row per signature, newest first. */
export async function crashList(env: Env, base: string): Promise<{ title: string; body: string }> {
  const { results } = await env.DB.prepare(`SELECT g.signature, g.n, g.last, c.id, c.message, c.version, c.app
    FROM (SELECT signature, COUNT(*) AS n, MAX(created_at) AS last, MAX(id) AS newest FROM crash_reports GROUP BY signature) g
    JOIN crash_reports c ON c.id = g.newest ORDER BY g.last DESC LIMIT 200`)
    .all<{ signature: string; n: number; last: number; id: number; message: string; version: string; app: string }>();
  const rows = results.map((r) => `<li><a href="${esc(`${base}/crashes/${r.id}`)}">${esc(r.message.slice(0, 160))}</a>
    <span class="muted meta"><span>${esc(r.app)} ${esc(r.version)}</span><span>${r.n} ${r.n === 1 ? "report" : "reports"}</span><span>last ${esc(when(r.last))}</span></span></li>`).join("");
  return {
    title: "Crash reports",
    body: `<h1>Crash reports</h1><p class="muted">Sent by Blockloom when its user opts in. Kept ${KEEP_DAYS} days.</p>${rows ? `<ul class="ticket-list">${rows}</ul>` : `<p class="muted">None yet.</p>`}`,
  };
}

/** One report, with how many share its signature. */
export async function crashPage(env: Env, base: string, id: number): Promise<{ title: string; body: string } | null> {
  const r = await env.DB.prepare("SELECT * FROM crash_reports WHERE id = ?").bind(id).first<Row>();
  if (!r) return null;
  const same = await env.DB.prepare("SELECT COUNT(*) AS n, GROUP_CONCAT(DISTINCT version) AS versions FROM crash_reports WHERE signature = ?").bind(r.signature).first<{ n: number; versions: string }>();
  const log = (JSON.parse(r.log) as string[]).join("\n");
  return {
    title: `Crash ${r.id}`,
    body: `<p><a href="${esc(`${base}/crashes`)}">All crash reports</a></p><h1>${esc(r.message.slice(0, 200))}</h1>
<p class="muted meta"><span>${esc(r.app)} ${esc(r.version)} on ${esc(r.os)} ${esc(r.arch)}</span><span>${esc(r.kind)} on thread ${esc(r.thread)}</span><span>crashed ${esc(when(r.crashed_at))}</span><span>${same?.n ?? 1} with this signature (versions ${esc(same?.versions ?? r.version)})</span></p>
<h2>Where</h2><pre>${esc(r.location)}</pre><h2>Message</h2><pre>${esc(r.message)}</pre><h2>Backtrace</h2><pre>${esc(r.backtrace)}</pre><h2>Recent problems</h2><pre>${esc(log)}</pre>`,
  };
}

/** Run hourly: reports older than KEEP_DAYS go. */
export function expireCrashReports(env: Env, now = Date.now()) {
  return env.DB.prepare("DELETE FROM crash_reports WHERE created_at <= ?").bind(now - KEEP_DAYS * 86400_000);
}
