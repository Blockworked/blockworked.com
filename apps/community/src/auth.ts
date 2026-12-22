// Provider sign-in and host-only sessions backed by D1.

import type { Env } from "./index.ts";

export interface User {
  id: string;
  name: string;
  avatar: string;
  banned: number;
  auth_strength?: string;
  created_at?: number;
  auth_version?: number;
}

export const SESSION = '__Host-session';
export const SERVICE = '__Host-service';
export const STAFF_WINDOW = 60 * 60_000;
export const PROVIDERS = { github: "GitHub", google: "Google" } as const;
export type Provider = keyof typeof PROVIDERS;

export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function hash(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function cookie(req: Request, name: string): string | null {
  return cookies(req, name)[0] ?? null;
}

/** Collect all values so ambiguous sessions can be rejected. */
export function cookies(req: Request, name: string): string[] {
  const found: string[] = [];
  for (const part of (req.headers.get("Cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) found.push(v.join("="));
  }
  return found;
}

function setCookie(name: string, value: string, maxAge: number, path = "/", domain = ""): string {
  return `${name}=${value}; Path=${path}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax${domain ? `; Domain=${domain}` : ""}`;
}

export function sessionCookies(_env: Env, token: string, maxAge: number): string[] {
  return [setCookie(SESSION, token, maxAge)];
}

export function retireSharedCookie(req: Request, env: Env, headers: Headers): void {
  if (!env.COOKIE_DOMAIN || !cookie(req, 'session')) return;
  for (const name of ['sd', 'session']) headers.append('Set-Cookie', setCookie(name, '', 0, '/', env.COOKIE_DOMAIN));
  headers.append('Set-Cookie', setCookie('session', '', 0));
}

export function adminRole(env: Env, user: Pick<User, 'id'> | null): boolean {
  return !!user && env.ADMINS.split(',').map(s => s.trim()).includes(user.id);
}

export function recentMfa(user: User | null): boolean {
  return !!user && !user.banned && ['strong','totp'].includes(user.auth_strength ?? '') &&
    (user.created_at ?? 0) > Date.now() - STAFF_WINDOW;
}

export function isAdmin(env: Env, user: User | null): boolean {
  return adminRole(env, user) && recentMfa(user);
}

/**
 * Names only the Blockworked team account may use. Compared after folding case, accents,
 * spaces and punctuation, and 0/1 lookalikes, so "Block-Work" and "BL0CKWORKED" count too.
 */
const RESERVED_NAMES = ["blockwork", "blockworked"];

export function isReservedName(name: string): boolean {
  const folded = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/0/g, "o")
    .replace(/1/g, "l")
    .replace(/[^a-z]/g, "");
  return RESERVED_NAMES.includes(folded);
}

export async function currentUser(req: Request, env: Env): Promise<User | null> {
  const origin = new URL(req.url).origin;
  const service = origin !== new URL(env.SITE_URL).origin;
  const values = cookies(req, service ? SERVICE : SESSION);
  if (values.length !== 1 || !values[0]) return null;
  const now = Date.now(), digest = await hash(values[0]);
  const user = await env.DB.prepare(`SELECT u.id,u.name,u.avatar,u.banned,u.auth_version,s.auth_strength,s.created_at
    FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.kind='web' AND s.expires_at>? AND u.deactivated_at=0 AND u.deleted_at=0 AND u.banned=0
    AND s.token_hash=${service ? '(SELECT parent FROM service_sessions WHERE token_hash=? AND audience=? AND expires_at>?)' : '?'}`)
    .bind(now, digest, ...(service ? [origin,now] : [])).first<User>();
  return user && (!isReservedName(user.name) || adminRole(env,user)) ? user : null;
}

/** Only configured origins can receive a Loom sign-in. Allow HTTP on local development hosts. */
export function loomOrigin(target?: string): string | undefined {
  if (!target) return;
  try {
    const url = new URL(target);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return;
    if (url.href === url.origin + "/") return url.origin;
  } catch {}
}

/** Only same-site paths or configured Blockworked services, so a login link can't bounce someone to another site. */
export function safeNext(next: string | null, env?: Pick<Env, "SUPPORT_URL" | "TRANSLATE_URL" | "LOOM_URL">): string {
  if (next && /[\u0000-\u0020\u007f\\]/.test(next)) return "/";
  if (next?.startsWith("/")) {
    try {
      const parsed = new URL(next, "https://redirect.invalid");
      if (parsed.origin === "https://redirect.invalid" && !parsed.pathname.startsWith("//")) return parsed.pathname + parsed.search + parsed.hash;
    } catch {}
    return "/";
  }
  if (next) {
    for (const target of [env?.SUPPORT_URL, env?.TRANSLATE_URL, loomOrigin(env?.LOOM_URL)]) {
      if (!target) continue;
      try {
        const service = new URL(target), url = new URL(next);
        const base = service.pathname.replace(/\/$/, "");
        if (url.origin === service.origin && !url.username && !url.password && (url.pathname === base || url.pathname.startsWith(base + "/"))) return url.toString();
      } catch {}
    }
  }
  return "/";
}

export async function logout(req: Request, env: Env, to = "/"): Promise<Response> {
  const origin = new URL(req.url).origin;
  const service = origin !== new URL(env.SITE_URL).origin;
  const name = service ? SERVICE : SESSION;
  const digest = await hash(cookie(req,name) ?? '');
  if (service) {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash IN (SELECT parent FROM service_sessions WHERE token_hash=? AND audience=? AND expires_at>?)')
      .bind(digest,origin,Date.now()).run();
  } else {
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash=? AND kind='web'").bind(digest).run();
  }
  const headers = new Headers({ Location: to, 'Cache-Control':'no-store' });
  headers.append('Set-Cookie', setCookie(name, '', 0));
  return new Response(null, { status: 303, headers });
}
