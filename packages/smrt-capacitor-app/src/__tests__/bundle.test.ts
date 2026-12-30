import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { bundleWebApp } from '../bundle.js';

const temps: string[] = [];
async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(async () => {
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe('bundleWebApp (#6569, slice U1)', () => {
  it('copies a built static web app cleanly and replaces stale target files', async () => {
    const source = await makeTempDir('smrt-cap-src-');
    const target = await makeTempDir('smrt-cap-www-');
    await mkdir(join(source, 'assets'), { recursive: true });
    await writeFile(
      join(source, 'index.html'),
      '<html><head></head><body>ok</body></html>',
    );
    await writeFile(join(source, 'assets', 'app.js'), 'console.log("ok");');
    await writeFile(join(target, 'stale.js'), 'old');

    const result = await bundleWebApp({ sourceDir: source, targetDir: target });
    expect(result.fileCount).toBe(2);
    expect(await readFile(join(target, 'assets', 'app.js'), 'utf8')).toBe(
      'console.log("ok");',
    );
    await expect(readFile(join(target, 'stale.js'), 'utf8')).rejects.toThrow();
  });

  it('supports basePath sub-directory bundling with a root html5mode redirect guard', async () => {
    const source = await makeTempDir('smrt-cap-src-');
    const target = await makeTempDir('smrt-cap-www-');
    await writeFile(
      join(source, 'index.html'),
      '<html><head><title>App</title></head><body>hi</body></html>',
    );

    const result = await bundleWebApp({
      sourceDir: source,
      targetDir: target,
      basePath: '/field/',
    });
    expect(result.basePath).toBe('/field');
    expect(result.appDir).toBe(join(target, 'field'));
    const rootHtml = await readFile(join(target, 'index.html'), 'utf8');
    expect(rootHtml).toContain(
      'if (!location.pathname.startsWith("/field")) location.replace("/field/");',
    );
    expect(
      await readFile(join(target, 'field', 'index.html'), 'utf8'),
    ).not.toContain('location.replace');
  });

  it('fails when index.html is missing, targetDir is inside sourceDir, or a symlink escapes sourceDir', async () => {
    const empty = await makeTempDir('smrt-cap-empty-');
    const target = await makeTempDir('smrt-cap-www-');
    await expect(
      bundleWebApp({ sourceDir: empty, targetDir: target }),
    ).rejects.toThrow(/index\.html/iu);

    const source = await makeTempDir('smrt-cap-src-');
    await writeFile(join(source, 'index.html'), '<html><head></head></html>');
    await expect(
      bundleWebApp({ sourceDir: source, targetDir: join(source, 'nested') }),
    ).rejects.toThrow(/inside, or enclose/iu);

    // Enclosing targetDir (parent containing sourceDir) must also be rejected without deleting source.
    const parentTarget = await makeTempDir('smrt-cap-parent-');
    const nestedSource = join(parentTarget, 'web', 'build');
    await mkdir(nestedSource, { recursive: true });
    await writeFile(
      join(nestedSource, 'index.html'),
      '<html><head></head></html>',
    );
    await expect(
      bundleWebApp({ sourceDir: nestedSource, targetDir: parentTarget }),
    ).rejects.toThrow(/enclose sourceDir/iu);
    expect(await readFile(join(nestedSource, 'index.html'), 'utf8')).toContain(
      '<html>',
    );

    const outside = await makeTempDir('smrt-cap-out-');
    const secretFile = join(outside, 'secret.txt');
    await writeFile(secretFile, 'nope');
    await symlink(secretFile, join(source, 'escape.txt'));
    await expect(
      bundleWebApp({ sourceDir: source, targetDir: target }),
    ).rejects.toThrow(/symlink escaping/iu);
  });

  it('rejects path traversal in basePath', async () => {
    const source = await makeTempDir('smrt-cap-src-');
    const target = await makeTempDir('smrt-cap-www-');
    await writeFile(join(source, 'index.html'), '<html><head></head></html>');
    await expect(
      bundleWebApp({
        sourceDir: source,
        targetDir: target,
        basePath: '../evil',
      }),
    ).rejects.toThrow(TypeError);
  });
});
