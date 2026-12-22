// Each sibling gets a separate cookie, bound to its origin and the live Community session.
import type { Env } from './index.ts';
import { cookie, currentUser, hash, loomOrigin, randomToken, safeNext, SERVICE, SESSION } from './auth.ts';
import { flowCookie, makeFlow, readFlow, redirect } from './account-security.ts';

const INTENT = '__Host-service-intent';
export function destination(env: Env, next: string): string {
  const clean = safeNext(next, env);
  const target = new URL(clean, env.SITE_URL);
  if (target.origin === new URL(env.SITE_URL).origin) return clean;
  if (!audience(env, target.origin)) return clean;
  if (target.pathname.startsWith('/auth/service/')) return target.origin + '/';
  return target.origin + '/auth/service/start?next=' + encodeURIComponent(clean);
}

function audience(env: Env, origin: string): boolean {
  if (origin === new URL(env.SITE_URL).origin) return false;
  if (origin === loomOrigin(env.LOOM_URL)) return true;
  // Canary links to production support and translation, but never issues grants there.
  if (env.COOKIE_DOMAIN === 'canary.blockworked.com') return false;
  return [env.SUPPORT_URL,env.TRANSLATE_URL].some(url => url && new URL(url).origin === origin);
}

export async function serviceLogin(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const home = new URL(env.SITE_URL).origin;
  const next = safeNext(url.searchParams.get('next'),env);
  const target = new URL(next,home);
  const invalid = () => new Response('Sign-in expired: return to the service and sign in again.', {status:403});
  if (req.method !== 'GET') return invalid();
  if (url.pathname === '/auth/service/approve' && url.origin === home) {
    const challenge = url.searchParams.get('challenge') ?? '';
    if (!audience(env,target.origin) || !/^[a-f0-9]{64}$/.test(challenge)) return invalid();
    const user = await currentUser(req,env);
    if (!user || user.auth_strength === 'recovery') return invalid();
    const parent = await hash(cookie(req,SESSION)!);
    const code = await makeFlow(env,'service',user.id,{parent,challenge,next},60,user.auth_version);
    return redirect(target.origin + '/auth/service/accept?code=' + code);
  }
  if (!audience(env,url.origin)) return invalid();
  if (url.pathname === '/auth/service/start' && target.origin === url.origin && !target.pathname.startsWith('/auth/service/')) {
    const intent = randomToken();
    const res = redirect(home + '/auth/service/approve?' + new URLSearchParams({next,challenge:await hash(intent)}));
    res.headers.append('Set-Cookie',flowCookie(intent,120,INTENT));
    return res;
  }
  if (url.pathname !== '/auth/service/accept') return invalid();
  const code = url.searchParams.get('code') ?? '';
  const intent = cookie(req,INTENT);
  const flow = intent && await readFlow(env,code,'service');
  if (!flow) return invalid();
  const data = JSON.parse(flow.data);
  if (new URL(data.next).origin !== url.origin || data.challenge !== await hash(intent!)) return invalid();
  if (!await readFlow(env,code,'service',true)) return invalid();
  const token = randomToken();
  const now = Date.now(), age = 86400;
  const result = await env.DB.prepare(`INSERT INTO service_sessions(token_hash,audience,parent,expires_at)
    SELECT ?,?,s.token_hash,min(s.expires_at,?) FROM sessions s JOIN users u ON s.user_id=u.id
    WHERE s.token_hash=? AND s.kind='web' AND s.expires_at>? AND u.id=? AND u.auth_version=?
      AND u.banned=0 AND u.deleted_at=0 AND u.deactivated_at=0 AND s.auth_strength!='recovery'`)
    .bind(await hash(token),url.origin,now+age*1000,data.parent,now,flow.user_id,flow.auth_version).run();
  if (!result.meta.changes) return invalid();
  const res = redirect(data.next);
  res.headers.append('Set-Cookie',flowCookie(token,age,SERVICE).replace('SameSite=Strict','SameSite=Lax'));
  return res;
}
