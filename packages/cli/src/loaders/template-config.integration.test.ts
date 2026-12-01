import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadLocalTemplate } from './local-loader.js';

const directories: string[] = [];
async function fixture(source?: string) {
  const directory = await mkdtemp(join(tmpdir(), 'smrt-template-config-'));
  directories.push(directory);
  await writeFile(join(directory, 'package.json'), '{"type":"module"}');
  if (source !== undefined) {
    await writeFile(join(directory, 'template.config.js'), source);
  }
  return directory;
}

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe('real generation configuration loading', () => {
  it('loads a valid Kit 3 generation configuration', async () => {
    const directory = await fixture(
      "export default { name: 'kit3', description: 'Kit 3', dependencies: {}, devDependencies: { '@sveltejs/kit': '^3.4.1' } };",
    );
    const config = await loadLocalTemplate(directory);
    expect(config.devDependencies?.['@sveltejs/kit']).toBe('^3.4.1');
  });

  it('rejects a missing generation configuration before copying files', async () => {
    await expect(loadLocalTemplate(await fixture())).rejects.toThrow(
      'No template.config.js or template.config.ts',
    );
  });

  it.each([
    [
      "export default { name: 'kit3' };",
      "missing required field 'description'",
    ],
    [
      "export default { name: 'kit3', description: 'Kit 3', dependencies: 'invalid' };",
      "'dependencies' must be an object",
    ],
    ['export default {', 'Failed to load template config'],
  ])('rejects malformed configuration %s', async (source, message) => {
    await expect(loadLocalTemplate(await fixture(source))).rejects.toThrow(
      message,
    );
  });
});
