import test from 'node:test';
import assert from 'node:assert/strict';
import { publish } from '../scripts/publish-worker.mjs';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { checkRevision, checkStaff, dataRevision, prepare, targetFor } from '../scripts/community-data.mjs';

function fixture(stage: string, failure = '') {
  const target = targetFor(stage);
  const names = readdirSync('migrations').filter(name => name.endsWith('.sql')).sort().map(name => ({name}));
  const revisions:string[] = [];
  const writes:string[] = [];
  const execute = (command:string, args:string[]) => {
    if (command === 'git') return failure === 'dirty' ? ' M wrangler.toml' : '';
    if (command === 'gh') {
      assert.equal(args[2], 'COMMUNITY_DATA_REVISION');
      assert.equal(args[args.indexOf('--env')+1], 'community-'+stage);
      revisions.push(args.at(-1)!);
      return '';
    }
    if (command === process.execPath) {
      if (args[0] === 'scripts/i18n.mjs') return '';
      assert.deepEqual(args, ['scripts/seed.js','--remote',...(stage === 'canary' ? ['--env','canary'] : [])]);
      writes.push('seed');
      if (failure === 'seed') throw Error('seed failed');
      return '';
    }
    assert.match(command,/wrangler$/);
    assert.ok(args.includes('--remote'));
    assert.equal(args[args.indexOf('--env')+1], stage === 'canary' ? 'canary' : '');
    if (args[1] === 'execute') {
      const current = writes.length && failure !== 'migration';
      const rows = args.at(-1)!.includes('FROM users') ? [{active:1, missing:failure === 'mfa' ? 1 : 0, no_backup:failure === 'backup' ? 1 : 0}]
        : failure === 'wrong-db' ? [{name:'other.sql'}] : current ? names : names.slice(0,-1);
      return JSON.stringify([{success:true,results:rows}]);
    }
    if (args[2] === 'apply') {
      assert.deepEqual(revisions,['pending']);
      writes.push('migrate');
    }
    return '';
  };
  return {target, revisions, writes, run: () => prepare(target, execute, {})};
}

test('only a successful local migration and seed unlock the matching environment', () => {
  for (const stage of ['canary','production']) {
    const {target,run,revisions,writes} = fixture(stage);
    run();
    assert.deepEqual(writes,['migrate','seed']);
    assert.deepEqual(revisions,['pending',dataRevision(target)]);
    checkRevision(target,revisions[1]);
    const other = targetFor(stage === 'canary' ? 'production' : 'canary');
    for (const invalid of [undefined,'pending','',dataRevision(other)])
      assert.throws(() => checkRevision(target,invalid), /not ready/);
  }
  assert.throws(() => targetFor('prod'), /Unknown target/);
  assert.throws(() => prepare(targetFor('production'),undefined,{GITHUB_ACTIONS:'true'}), /local only/);
});

test('invalid checkout, unready staff and database mismatches stop before any writes', () => {
  for (const error of ['dirty','mfa','backup','wrong-db']) {
    const {run,revisions,writes} = fixture('canary',error);
    assert.throws(run,/Uncommitted|MFA|recovery method|Unexpected migration/);
    assert.deepEqual(revisions,[]);
    assert.deepEqual(writes,[]);
  }
});

test('session cutover checks each active staff account for independent recovery', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const file of readdirSync('migrations').filter(f => f.endsWith('.sql') && f < '0024').sort())
    db.exec(readFileSync('migrations/' + file, 'utf8'));
  const check = (cutover = true) => checkStaff({staff: ['one', 'two']}, (sql: string) => db.prepare(sql).all(), cutover);
  db.exec(`
    INSERT INTO users (id,name,created_at) VALUES ('one','One',1),('two','Two',1);
    INSERT INTO totp_credentials VALUES ('one','fixture',0,1);
    INSERT INTO backup_codes VALUES ('unused','one'),('another','one');
  `);
  assert.throws(() => check(), /Staff MFA/);
  db.exec("INSERT INTO totp_credentials VALUES ('two','fixture',0,1)");
  assert.throws(() => check(), /recovery method/);
  check(false);
  db.exec("INSERT INTO passkeys VALUES ('pk','two','fixture',0,'','device',1)");
  check();
  db.exec("DELETE FROM backup_codes WHERE user_id='one'");
  assert.throws(() => check(), /recovery method/);
  db.exec("UPDATE users SET deactivated_at=1 WHERE id='one'");
  check();
});

test('failed data preparation leaves the deployment gate closed', () => {
  for (const error of ['migration','seed']) {
    const {run,revisions,writes} = fixture('production',error);
    assert.throws(run,/Migration history|seed failed/);
    assert.deepEqual(revisions,['pending']);
    assert.deepEqual(writes,error === 'migration' ? ['migrate'] : ['migrate','seed']);
  }
});

test('publish requires a matching data revision and exactly one version for the intended Worker', () => {
  const id = 'aa5f3774-1e20-4ff6-8ade-ff0d07400000';
  for (const stage of ['canary', 'production']) {
    const target = targetFor(stage);
    const revision = dataRevision(target);
    const receipt = { type: 'version-upload', worker_name: target.name, version_id: id };
    const calls: string[][] = [];
    let output = '';
    let rows = [receipt];
    const execute = (command: string, args: string[], options: {env?: NodeJS.ProcessEnv}) => {
      assert.match(command, /wrangler$/);
      calls.push(args);
      if (args[1] === 'upload') {
        output = options.env!.WRANGLER_OUTPUT_FILE_PATH!;
        writeFileSync(output, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
      }
    };
    assert.throws(() => publish(stage, 'pending', execute), /not ready/);
    assert.equal(calls.length, 0);
    for (rows of [[{ ...receipt, worker_name: 'other' }], [{ ...receipt, version_id: 'bad' }], [receipt, receipt]]) {
      assert.throws(() => publish(stage, revision, execute), /Unrecognized upload/);
      assert.deepEqual(calls.splice(0), [['versions', 'upload', '--env', target.env]]);
      assert.equal(existsSync(output), false);
    }
    rows = [receipt];
    publish(stage, revision, execute);
    assert.deepEqual(calls, [
      ['versions', 'upload', '--env', target.env],
      ['versions', 'deploy', id + '@100%', '--env', target.env, '--yes'],
    ]);
    assert.equal(existsSync(output), false);
  }
});
