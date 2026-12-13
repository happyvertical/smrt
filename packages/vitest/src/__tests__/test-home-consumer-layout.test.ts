import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const inside = (parent: string, child: string) => {
  const path = relative(parent, child);
  return path === '' || (!path.startsWith('..') && !isAbsolute(path));
};

describe('test home in a consumer install (#6020)', () => {
  it.skipIf(process.platform === 'win32')(
    'is created outside the application that installed the package',
    () => {
      const app = realpathSync(mkdtempSync(join(tmpdir(), 'smrt-consumer-')));
      // A stand-in account home, so the fixture never writes into the real one.
      const account = realpathSync(
        mkdtempSync(join(tmpdir(), 'smrt-account-')),
      );
      try {
        const dist = join(
          app,
          'node_modules/.pnpm/smrt-vitest/node_modules/@happyvertical/smrt-vitest/dist',
        );
        mkdirSync(dist, { recursive: true });
        const module = join(dist, 'test-home.mjs');
        writeFileSync(
          module,
          ts.transpileModule(
            readFileSync(new URL('../test-home.ts', import.meta.url), 'utf8'),
            {
              compilerOptions: {
                module: ts.ModuleKind.ESNext,
                target: ts.ScriptTarget.ES2022,
              },
            },
          ).outputText,
        );
        const result = JSON.parse(
          execFileSync(
            process.execPath,
            [
              '--input-type=module',
              '-e',
              `
              import { existsSync } from 'node:fs';
              import os from 'node:os';
              import { syncBuiltinESMExports } from 'node:module';
              const real = os.userInfo();
              os.userInfo = () => ({ ...real, homedir: ${JSON.stringify(account)} });
              syncBuiltinESMExports();
              const { installTestHome } = await import(${JSON.stringify(pathToFileURL(module).href)});
              const dispose = installTestHome();
              const home = process.env.HOME;
              const created = existsSync(home);
              dispose();
              console.log(JSON.stringify({ home, created, removed: !existsSync(home) }));
              `,
            ],
            { cwd: app, encoding: 'utf8' },
          ),
        );
        expect(result).toMatchObject({ created: true, removed: true });
        expect(inside(app, result.home)).toBe(false);
        expect(inside(result.home, app)).toBe(false);
        expect(
          inside(join(account, '.cache', 'smrt', 'test-homes'), result.home),
        ).toBe(true);
      } finally {
        rmSync(app, { recursive: true, force: true });
        rmSync(account, { recursive: true, force: true });
      }
    },
  );
});
