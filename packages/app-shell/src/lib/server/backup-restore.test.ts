// Which snapshots the app shell opens. The restore itself is tested where it
// lives: `packages/cli/src/local-services/backup.test.ts`.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { shellCandidates } from './backup-restore.ts';

it('refuses the data of a cookbook app, and opens its own without a user app', async () => {
  const root = mkdtempSync(join(tmpdir(), 'shell-candidate-'));
  const database = new DatabaseSync(':memory:');
  try {
    await shellCandidates.verify(root, database);
    database.exec('CREATE TABLE _smrt_cookbook_host (tenant_id TEXT)');
    await expect(shellCandidates.verify(root, database)).rejects.toMatchObject({
      problem: 'other_kind',
    });
  } finally {
    database.close();
    rmSync(root, { recursive: true, force: true });
  }
});
