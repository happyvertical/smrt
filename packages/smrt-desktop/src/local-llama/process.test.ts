import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { verifyRuntimeFiles } from './process.js';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});

async function fixture() {
  const source = await mkdtemp(join(tmpdir(), 'llama-release-'));
  const destination = await mkdtemp(join(tmpdir(), 'llama-stage-'));
  roots.push(source, destination);
  const name = 'llama-server';
  const bytes = Buffer.alloc(20 * 1024 ** 2, 0x41);
  const digest = createHash('sha256').update(bytes).digest('hex');
  await writeFile(join(source, name), bytes);
  const pin = {
    executable: name,
    files: { [name]: digest },
    maxFileBytes: bytes.length,
  };
  return { source, destination, name, bytes, pin };
}

it('streams a large pinned library and verifies the exact staged bytes without overwriting a prior file', async () => {
  const { source, destination, name, bytes, pin } = await fixture();
  const signal = AbortSignal.timeout(10_000);
  await verifyRuntimeFiles(source, pin, signal, destination);
  const staged = join(destination, name);
  expect((await stat(staged)).size).toBe(bytes.length);
  await verifyRuntimeFiles(destination, pin, signal);
  await expect(
    verifyRuntimeFiles(source, pin, signal, destination),
  ).rejects.toMatchObject({ code: 'EEXIST' });
  await verifyRuntimeFiles(destination, pin, signal);
});

it('rejects size and digest mismatches without retaining the unverified staged file', async () => {
  const { source, destination, name, pin } = await fixture();
  const signal = AbortSignal.timeout(10_000);
  const staged = join(destination, name);
  await expect(
    verifyRuntimeFiles(
      source,
      { ...pin, maxFileBytes: 1 },
      signal,
      destination,
    ),
  ).rejects.toThrow('Invalid local inference runtime files.');
  await expect(stat(staged)).rejects.toMatchObject({ code: 'ENOENT' });
  await writeFile(join(source, name), 'wrong bytes');
  await expect(
    verifyRuntimeFiles(source, pin, signal, destination),
  ).rejects.toThrow('Invalid local inference runtime files.');
  await expect(stat(staged)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await readFile(join(source, name), 'utf8')).toBe('wrong bytes');
});

it('rejects cancellation before staging any executable', async () => {
  const { source, destination, name, pin } = await fixture();
  await expect(
    verifyRuntimeFiles(source, pin, AbortSignal.abort(), destination),
  ).rejects.toMatchObject({ name: 'AbortError' });
  await expect(stat(join(destination, name))).rejects.toMatchObject({
    code: 'ENOENT',
  });
});
