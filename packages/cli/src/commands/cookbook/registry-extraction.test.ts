import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { create, Header } from 'tar';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { extractTarball } from './registry.js';

let work: string;
beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'smrt-registry-tar8-'));
});
afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});
function arrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return Uint8Array.from(bytes).buffer;
}
it('extracts actual async-file tar8 create output from bytes and preserves package filtering', async () => {
  const source = join(work, 'source');
  const destination = join(work, 'out');
  mkdirSync(join(source, 'package'), { recursive: true });
  mkdirSync(destination);
  writeFileSync(join(source, 'package', 'keep.json'), '{"ok":true}');
  writeFileSync(join(source, 'package', 'omit.txt'), 'excluded');
  const file = join(work, 'package.tgz');
  await create({ cwd: source, file, gzip: true }, ['package']);
  await extractTarball(arrayBuffer(readFileSync(file)), destination, (path) =>
    path.endsWith('keep.json'),
  );
  expect(readFileSync(join(destination, 'package', 'keep.json'), 'utf8')).toBe(
    '{"ok":true}',
  );
  expect(existsSync(join(destination, 'package', 'omit.txt'))).toBe(false);
});
it('rejects malformed archive bytes through the public promise API', async () => {
  const destination = join(work, 'out');
  mkdirSync(destination);
  await expect(
    extractTarball(arrayBuffer(Buffer.from('invalid archive')), destination),
  ).rejects.toThrow();
});
it('does not extract a traversal entry outside its destination', async () => {
  const destination = join(work, 'out');
  mkdirSync(destination);
  const header = new Uint8Array(512);
  new Header({
    path: '../escape.txt',
    type: 'File',
    mode: 0o644,
    size: 4,
  }).encode(header, 0);
  const archive = Buffer.concat([
    header,
    Buffer.from('evil'),
    Buffer.alloc(508),
    Buffer.alloc(1024),
  ]);
  await extractTarball(arrayBuffer(archive), destination);
  expect(existsSync(join(work, 'escape.txt'))).toBe(false);
});
