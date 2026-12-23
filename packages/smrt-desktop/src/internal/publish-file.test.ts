import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { publishFile } from './publish-file.js';

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'smrt-publish-'));
  await writeFile(join(directory, 'new'), 'new');
});
afterEach(() => rm(directory, { recursive: true, force: true }));

describe.each([
  process.platform,
  'android',
] as const)('publishFile on %s', (platform) => {
  const publish = () =>
    publishFile(join(directory, 'new'), join(directory, 'file'), platform);

  it('publishes the file', async () => {
    await publish();
    expect(await readFile(join(directory, 'file'), 'utf8')).toBe('new');
  });

  it('lets one of two concurrent calls win', async () => {
    await writeFile(join(directory, 'other'), 'other');
    const results = await Promise.allSettled([
      publish(),
      publishFile(join(directory, 'other'), join(directory, 'file'), platform),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
  });

  it('never replaces a file', async () => {
    await writeFile(join(directory, 'file'), 'old');
    await expect(publish()).rejects.toMatchObject({ code: 'EEXIST' });
    expect(await readFile(join(directory, 'file'), 'utf8')).toBe('old');
  });

  it.skipIf(process.platform === 'win32')(
    'never replaces a dangling link',
    async () => {
      await symlink(join(directory, 'gone'), join(directory, 'file'));
      await expect(publish()).rejects.toMatchObject({ code: 'EEXIST' });
    },
  );
});
