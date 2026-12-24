import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { readProductHelp } from '../host/help.js';

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'smrt-help-'));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

it('reads one chapter from each file, in order', async () => {
  await writeFile(join(directory, '02-approvals.md'), '# Approving changes\n\nOpen Attention.\n');
  await writeFile(join(directory, '01-start.md'), 'No heading here.\n');
  await writeFile(join(directory, 'notes.txt'), '# Not Help\n');
  await symlink(join(directory, 'notes.txt'), join(directory, '03-link.md'));
  const help = readProductHelp(directory);
  expect(help?.chapters).toEqual([
    { id: 'start', title: 'start', url: '/help/start' },
    { id: 'approvals', title: 'Approving changes', url: '/help/approvals' },
  ]);
  expect(await help?.search('attention')).toMatchObject([
    { chapterId: 'approvals', text: expect.stringContaining('Open Attention') },
  ]);
});

it('has no Help without files, and still starts', () => {
  expect(readProductHelp('')).toBeNull();
  expect(readProductHelp(directory)).toBeNull();
  expect(readProductHelp(join(directory, 'missing'))).toBeNull();
});
