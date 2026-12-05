import { EventEmitter } from 'node:events';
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
import { Readable } from 'node:stream';
import { create, extract } from 'tar';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('node:https', () => ({ default: { get } }));
vi.mock('tar', async (original) => {
  const actual = await original<typeof import('tar')>();
  return { ...actual, extract: vi.fn(actual.extract) };
});

import {
  cleanupGitTemplate,
  getGitTemplateDir,
  loadGitTemplate,
} from './git-loader.js';

let work: string;
let response: Readable;
beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'smrt-real-tar-'));
  vi.mocked(extract).mockClear();
  get.mockReset();
});
afterEach(() => {
  response?.destroy();
  rmSync(work, { recursive: true, force: true });
});
function serve(body: Readable) {
  response = body;
  get.mockImplementation(
    (_url: string, callback: (value: Readable) => void) => {
      const request = new EventEmitter() as EventEmitter & {
        setTimeout: ReturnType<typeof vi.fn>;
        destroy: ReturnType<typeof vi.fn>;
      };
      request.setTimeout = vi.fn();
      request.destroy = vi.fn((error?: Error) => response.destroy(error));
      Object.assign(response, { statusCode: 200, headers: {} });
      setImmediate(() => callback(response));
      return request;
    },
  );
}
it('extracts a real tar8 gzip archive through a bounded Node input iterable and strips the repository prefix', async () => {
  const repo = join(work, 'repo');
  mkdirSync(repo);
  writeFileSync(join(repo, 'package.json'), '{"type":"module"}');
  writeFileSync(
    join(repo, 'template.config.js'),
    "export default {name:'Real archive',description:'tar8',dependencies:{example:'1.0.0'}};",
  );
  writeFileSync(join(repo, 'marker.txt'), 'real bytes');
  const archive = join(work, 'fixture.tgz');
  await create({ cwd: work, file: archive, gzip: true }, ['repo']);
  const bytes = readFileSync(archive);
  serve(Readable.from([bytes.subarray(0, 19), bytes.subarray(19)]));
  const config = await loadGitTemplate('github:archive-fixture/success');
  try {
    expect(config.name).toBe('Real archive');
    expect(
      readFileSync(join(getGitTemplateDir(config), 'marker.txt'), 'utf8'),
    ).toBe('real bytes');
    expect(existsSync(join(getGitTemplateDir(config), 'repo'))).toBe(false);
    expect(vi.mocked(extract).mock.calls[0][0]?.input).toBeDefined();
  } finally {
    await cleanupGitTemplate(config);
  }
});
it('rejects a malformed real archive and destroys the response and temporary extraction directory', async () => {
  serve(Readable.from([Buffer.from('not a tar archive')]));
  await expect(
    loadGitTemplate('github:archive-fixture/malformed'),
  ).rejects.toThrow();
  expect(response.destroyed).toBe(true);
  const cwd = vi.mocked(extract).mock.calls[0][0]?.cwd;
  if (typeof cwd !== 'string')
    throw new Error('extractor cwd was not recorded');
  expect(existsSync(cwd)).toBe(false);
});
it('propagates an input stream failure and cleans the real extractor directory', async () => {
  serve(
    Readable.from(
      (async function* () {
        yield Buffer.from('partial archive header');
        throw new Error('archive response interrupted');
      })(),
    ),
  );
  await expect(
    loadGitTemplate('github:archive-fixture/interrupted'),
  ).rejects.toThrow('archive response interrupted');
  expect(response.destroyed).toBe(true);
  const cwd = vi.mocked(extract).mock.calls[0][0]?.cwd;
  if (typeof cwd !== 'string')
    throw new Error('extractor cwd was not recorded');
  expect(existsSync(cwd)).toBe(false);
});
