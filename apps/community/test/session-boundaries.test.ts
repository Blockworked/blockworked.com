import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fixture, cookieOf } from './helpers/accounts.ts';
import { hash, currentUser, isAdmin, logout, randomToken, SERVICE, STAFF_WINDOW } from '../src/auth.ts';
import { issueSession, makeFlow } from '../src/account-security.ts';
import { serviceLogin, destination } from '../src/service-login.ts';
import { isStaff, openTicket, supportRoute } from '../src/support.ts';
import { api, appLoginConfirm, bearerUser, challengeOf } from '../src/api.ts';
import { ipHash, passedTurnstile } from '../src/moderation.ts';

const support = 'https://support.example.com';
const translate = 'https://translate.example.com';
const id = 'local:owner';
const get = (url: string, cookie = '') => new Request(url, {headers: {Cookie: cookie}});
async function setup() {
  const f = fixture();
  Object.assign(f.env, {SUPPORT_URL: support, TRANSLATE_URL: translate, ADMINS: id});
  f.sql.exec("INSERT INTO users(id,name,created_at,public_id) VALUES('local:owner','Owner',1,'public')");
  const login = await issueSession(f.env, id, 0, 'strong');
  const session = cookieOf(login);
  const user = (await currentUser(get(f.env.SITE_URL, session), f.env))!;
  return {...f, session, user, login};
}

test('host-only service login is browser-bound, single-use, audience-specific and linked to logout', async () => {
  const {env, session, login} = await setup();
  assert.doesNotMatch(login.headers.get('Set-Cookie')!, /Domain=/i);
  assert.equal(await currentUser(get(support, session), env), null);
  const next = support + '/queue';
  const start = await serviceLogin(get(destination(env, next)), env);
  const intent = cookieOf(start,'__Host-service-intent');
  const approval = await serviceLogin(get(start.headers.get('Location')!, session), env);
  const accept = approval.headers.get('Location')!;
  assert.equal((await serviceLogin(get(accept), env)).status, 403);
  assert.equal((await serviceLogin(get(accept.replace(support,translate), intent), env)).status, 403);
  const result = await serviceLogin(get(accept, intent), env);
  assert.equal(result.headers.get('Location'), next);
  assert.equal((await serviceLogin(get(accept, intent), env)).status, 403);
  const service = cookieOf(result, SERVICE);
  assert.equal((await currentUser(get(support, service), env))?.id, id);
  assert.equal(await currentUser(get(translate, service), env), null);
  assert.equal(await currentUser(get(env.SITE_URL, service), env), null);
  await logout(get(support, service), env);
  assert.equal(await currentUser(get(env.SITE_URL, session), env), null);
  assert.equal(await currentUser(get(support, service), env), null);
  env.COOKIE_DOMAIN = 'canary.blockworked.com';
  assert.equal((await serviceLogin(get(start.headers.get('Location')!,session),env)).status,403);
  assert.equal((await serviceLogin(get(support+'/auth/service/start?next='+encodeURIComponent(next)),env)).status,403);
});

test('staff privileges need recent MFA and recovery can only restore access', async () => {
  const {env, user, request} = await setup();
  for (const check of [isAdmin, isStaff]) {
    assert.ok(check(env,user));
    for (const auth_strength of ['primary','legacy','recovery',undefined])
      assert.ok(!check(env,{...user,auth_strength}));
    assert.ok(!check(env,{...user,created_at:Date.now()-STAFF_WINDOW}));
  }
  const recovery = cookieOf(await issueSession(env,id,0,'recovery'));
  for (const path of ['/account/password','/account/backup','/account/email','/account/profile'])
    assert.equal((await request(path,{},recovery)).status,403);
  assert.equal((await request('/account/revoke',{},recovery)).status,303);
});

test('app refresh rotates both credentials, keeps the original deadline and supports device revocation', async () => {
  const {sql, env, session, user, request} = await setup();
  const verifier = randomToken();
  const params = new URLSearchParams({port:'49152',state:'abcdefghijklmnop',challenge:await challengeOf(verifier),label:'Laptop'});
  const consent = () => appLoginConfirm(new Request(env.SITE_URL+'/app/login',{method:'POST',body:params,headers:{Cookie:session}}),env,user);
  const code = new URL((await consent()).headers.get('Location')!).searchParams.get('code');
  const post = (action:string, data:object) => {
    const path = '/api/v1/app/'+action;
    return api(new Request(env.SITE_URL+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}),env,path);
  };
  const identity = (token:string) => bearerUser(new Request(env.SITE_URL,{headers:{Authorization:'Bearer '+token}}),env);
  const grant = await (await post('token',{code,verifier,rotate:true})).json();
  assert.equal(grant.expires_in,900);
  assert.ok(!isAdmin(env,await identity(grant.token)));
  const device = () => sql.prepare("SELECT device_id,refresh_until FROM sessions WHERE kind='app'").get()!;
  const first = device();
  const rotated = await (await post('refresh',{refresh_token:grant.refresh_token})).json();
  assert.deepEqual(device(),first);
  assert.equal((await post('refresh',{refresh_token:grant.refresh_token})).status,401);
  assert.equal(await identity(grant.token),null);
  assert.equal((await identity(rotated.token))?.id,id);
  assert.equal((await request('/account/device/revoke',{device:first.device_id},session)).status,303);
  assert.equal((await post('refresh',{refresh_token:rotated.refresh_token})).status,401);
  assert.equal(await identity(rotated.token),null);
  sql.exec('UPDATE sessions SET created_at=1');
  assert.equal((await consent()).headers.get('Location'),'/login');
});

test('email-only tickets exchange a hashed link once and revocation clears access', async t => {
  const {env,sql,user} = await setup();
  const sent:string[] = [];
  t.mock.method(globalThis,'fetch',async (_url:unknown, options:RequestInit) => {
    sent.push(JSON.parse(String(options.body)).text_body);
    return Response.json({data:{succeeded:1,failed:0}});
  });
  const mail = {subject:'Test', body:'Private text', name:'Requester', email:'person@example.com',emailId:null,receipt:true};
  const {ticket} = await openTicket(env,{...mail,userId:null});
  const token = sent[0].match(/open#([\w-]+)/)![1];
  assert.equal(ticket.access_key,await hash(token));
  const path = '/tickets/'+ticket.id;
  const send = (action:string, cookie='') => supportRoute(new Request(support+path+action,{
    method:'POST',headers:{Cookie:cookie,Origin:support},body:new URLSearchParams({token})
  }),env,path+action,null);
  const scan = await supportRoute(get(support+path+'/open'),env,path+'/open',null);
  assert.doesNotMatch(await scan.text(),/Private text/);
  const result = await send('/open');
  assert.equal(result.headers.get('Location'),support+path);
  const cookie = cookieOf(result,'__Host-ticket-'+ticket.id);
  assert.ok(cookie);
  assert.equal((await send('/open')).status,404);
  const read = () => supportRoute(get(support+path,cookie),env,path,null);
  assert.match(await (await read()).text(),/Private text/);
  await send('/revoke',cookie);
  assert.equal((await read()).status,404);
  const owned = (await openTicket(env,{...mail,userId:id})).ticket;
  assert.equal(owned.access_key,'');
  assert.doesNotMatch(sent[1],/open#/);
  const page = '/tickets/'+owned.id;
  assert.equal((await supportRoute(get(support+page,cookie),env,page,null)).status,303);
  assert.equal((await supportRoute(get(support+page),env,page,user)).status,200);
  sql.exec("UPDATE tickets SET status='closed'");
  assert.equal(sql.prepare("SELECT count(*) n FROM ticket_sessions").get()!.n,0);
});

test('a ban and undo or offline restore cannot revive old sessions or account proofs', async () => {
  for (const restore of [false,true]) {
    const {env,sql} = await setup();
    await makeFlow(env,'reset',id,{});
    sql.exec("INSERT INTO app_codes(code_hash,user_id,challenge,label,expires_at) VALUES('digest','local:owner','value','app',1)");
    if (restore) sql.exec(readFileSync('ops/backups/invalidate-restored-access.sql','utf8'));
    else sql.exec('UPDATE users SET banned=1; UPDATE users SET banned=0;');
    for (const table of ['app_codes','auth_flows','sessions'])
      assert.equal(sql.prepare('SELECT count(*) n FROM '+table).get()!.n,0);
    assert.equal(sql.prepare('SELECT auth_version FROM users').get()!.auth_version,1);
  }
});

test('required challenge fails closed and checks the current hostname', async t => {
  const {env,sql} = await setup();
  env.REQUIRE_TURNSTILE = 'true';
  const req = get(env.SITE_URL);
  assert.equal(await passedTurnstile(env,req,'test'),false);
  env.TURNSTILE_SITE_KEY = env.TURNSTILE_SECRET = 'fixture';
  sql.exec("INSERT OR REPLACE INTO moderation_settings(key,value,updated_at) VALUES('turnstile','off',1)");
  t.mock.method(globalThis,'fetch',async () => Response.json({success:true,hostname:'community.example.com'}));
  assert.equal(await passedTurnstile(env,get(support),'test'),false);
  assert.equal(await passedTurnstile(env,req,'test'),true);
  delete env.IP_HASH_KEY;
  await assert.rejects(ipHash(env,'192.0.2.1'),/IP_HASH_KEY/);
});
