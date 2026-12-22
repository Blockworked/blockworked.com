// Upload only the selected Worker version. Leave the existing domains and schedules alone.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { checkRevision, targetFor } from './community-data.mjs';

export function publish(stage, recorded, execute = execFileSync) {
  const target = targetFor(stage);
  checkRevision(target, recorded);
  const wrangler = resolve('node_modules/.bin/wrangler');
  const dir = mkdtempSync(join(tmpdir(), 'community-version-'));
  try {
    const output = join(dir, 'upload.jsonl');
    execute(wrangler, ['versions', 'upload', '--env', target.env], {
      stdio: 'inherit', env: { ...process.env, WRANGLER_OUTPUT_FILE_PATH: output },
    });
    const uploads = readFileSync(output, 'utf8').trim().split('\n').map(line => JSON.parse(line))
      .filter(row => row.type === 'version-upload');
    const id = uploads[0]?.version_id;
    if (uploads.length !== 1 || uploads[0].worker_name !== target.name ||
        typeof id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))
      throw new Error('Unrecognized upload receipt: check the Worker and version before deploying.');
    execute(wrangler, ['versions', 'deploy', id + '@100%', '--env', target.env, '--yes'], { stdio: 'inherit' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  publish(process.argv[2], process.env.COMMUNITY_DATA_REVISION);
}
