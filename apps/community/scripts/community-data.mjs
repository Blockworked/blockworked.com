// Only a local operator can apply data changes. CI checks the recorded revision.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { experimental_readRawConfig } from 'wrangler';

const repo = 'Blockworked/blockworked.com';
const variable = 'COMMUNITY_DATA_REVISION';
const targets = {
  canary: { name: 'blockwork-library-canary', database: '8ddb1f13-e306-45fe-9150-9804a487f4bb', env: 'canary' },
  production: { name: 'blockwork-library', database: 'd99e2800-5159-4d2f-949a-a92508b6f2ec', env: '' },
};

export function targetFor(stage) {
  if (!Object.hasOwn(targets, stage)) throw new Error('Unknown target: choose canary or production.');
  const target = targets[stage];
  const { rawConfig, redirected } = experimental_readRawConfig({ config: 'wrangler.toml' });
  const worker = target.env ? rawConfig.env[target.env] : rawConfig;
  const db = worker.d1_databases;
  const buckets = worker.r2_buckets;
  if (redirected || worker.name !== target.name || db.length !== 1 || db[0].binding !== 'DB' ||
      db[0].database_id !== target.database || db[0].database_name !== target.name ||
      (db[0].migrations_dir ?? 'migrations') !== 'migrations' || buckets.length !== 1 ||
      buckets[0].binding !== 'PACKS' || buckets[0].bucket_name !== target.name)
    throw new Error('Unexpected Worker or storage binding: check wrangler.toml before releasing.');
  const staff = [worker.vars.ADMINS, worker.vars.SUPPORT_STAFF].join(',').split(',').map(s => s.trim()).filter(Boolean);
  if (!staff.length || staff.some(id => !/^[a-zA-Z0-9:_-]+$/.test(id)))
    throw new Error('Invalid staff configuration: check the release account IDs.');
  return { ...target, stage, environment: 'community-' + stage, staff };
}

const migrations = () => readdirSync('migrations').filter(f => f.endsWith('.sql')).sort();

export function dataRevision(target) {
  const files = [
    ...migrations().map(f => 'migrations/' + f),
    ...readdirSync('packs').filter(f => f.endsWith('.json')).sort().map(f => 'packs/' + f),
    'scripts/seed.js', 'src/packs.ts', 'src/capabilities.json',
  ];
  const digest = createHash('sha256').update(JSON.stringify(target));
  for (const file of files) {
    digest.update(file).update('\0').update(createHash('sha256').update(readFileSync(file)).digest());
  }
  return digest.digest('hex');
}

export function checkRevision(target, recorded) {
  if (dataRevision(target) !== recorded)
    throw new Error(`Community data is not ready: run npm run data:${target.stage} locally after the rollout checks, then dispatch a new deployment.`);
}

function run(command, args, capture = false) {
  return execFileSync(command, args, { encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit' });
}

export function checkStaff(target, query, invalidatesSessions) {
  const [staff] = query(`SELECT count(*) AS active,
    sum(factors = 0) AS missing, sum(factors = 1 AND NOT has_codes) AS no_backup
    FROM (
      SELECT (SELECT count(*) FROM passkeys WHERE user_id=u.id)
        + EXISTS(SELECT 1 FROM totp_credentials WHERE user_id=u.id) AS factors,
        EXISTS(SELECT 1 FROM backup_codes WHERE user_id=u.id) AS has_codes
      FROM users u WHERE banned=0 AND deactivated_at=0 AND deleted_at=0 AND id IN ('${target.staff.join("','")}')
    )`);
  if (!staff?.active || staff.missing !== 0)
    throw new Error('Staff MFA is incomplete: enroll a passkey or authenticator on the target site before migrating.');
  if (invalidatesSessions && staff.no_backup !== 0)
    throw new Error('Missing staff recovery method: add another factor or save backup codes before migration 0024.');
}

export function prepare(target, execute = run, env = process.env) {
  if (env.GITHUB_ACTIONS || env.CI)
    throw new Error('Remote data preparation is local only: use your own Wrangler login.');
  if (execute('git', ['status', '--porcelain', '--', '.'], true).trim())
    throw new Error('Uncommitted Community changes: prepare data from a clean release checkout.');
  const before = dataRevision(target);
  const record = value => execute('gh', ['variable', 'set', variable, '--repo', repo, '--env', target.environment, '--body', value]);
  const wrangler = resolve('node_modules/.bin/wrangler');
  const args = ['DB', '--remote', '--env', target.env];
  const query = sql => {
    const [result] = JSON.parse(execute(wrangler, ['d1', 'execute', ...args, '--json', '--command', sql], true));
    if (!result?.success || !Array.isArray(result.results)) throw new Error('D1 check failed: verify the selected database.');
    return result.results;
  };
  const history = () => query('SELECT name FROM d1_migrations ORDER BY name').map(row => row.name);
  const applied = history();
  if (JSON.stringify(applied) !== JSON.stringify(migrations().slice(0, applied.length)))
    throw new Error('Unexpected migration history: reconcile the database and checkout before continuing.');
  checkStaff(target, query, !applied.includes('0024_session_boundaries.sql'));
  execute(process.execPath, ['scripts/i18n.mjs', 'compile']);
  execute(wrangler, ['d1', 'migrations', 'list', ...args]);
  // Invalidate the old receipt before any writes, including a partial seed.
  record('pending');
  execute(wrangler, ['d1', 'migrations', 'apply', ...args]);
  if (JSON.stringify(history()) !== JSON.stringify(migrations()))
    throw new Error('Migration history differs: reconcile D1 and the release checkout before seeding.');
  execute(process.execPath, ['scripts/seed.js', '--remote', ...(target.env ? ['--env', target.env] : [])]);
  checkRevision(targetFor(target.stage), before);
  record(before);
  console.log('Community data ready for ' + target.environment + '.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , action, stage] = process.argv;
  const target = targetFor(stage);
  if (action === 'check') checkRevision(target, process.env[variable]);
  else if (action === 'prepare') prepare(target);
  else throw new Error('Unknown operation: choose check or prepare.');
}
