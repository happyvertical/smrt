import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('loads settings matchers in native Node and rejects unknown sections', () => {
  // Kit 3 imports params.ts natively during a build, outside Vite's Svelte
  // transform. A browser-barrel import here would crash on a .svelte file.
  const matcher = new URL('../template/src/params.ts', import.meta.url).href;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    const { params } = await import(${JSON.stringify(matcher)});
    const validate = params.settingsSection['~standard'].validate;
    const accepted = ['appearance', 'account', 'layout', 'shortcuts'].map(value => validate(value));
    const rejected = ['', 'unknown', 'appearance/extra'].map(value => validate(value));
    console.log(JSON.stringify({ accepted, rejected }));
  `], {
    encoding: 'utf8',
    cwd: fileURLToPath(new URL('..', import.meta.url)),
  });
  expect(result.status, result.stderr).toBe(0);
  const { accepted, rejected } = JSON.parse(result.stdout);
  expect(accepted).toEqual(
    ['appearance', 'account', 'layout', 'shortcuts'].map((value) => ({ value })),
  );
  for (const result of rejected) expect(result.issues).toHaveLength(1);
});
