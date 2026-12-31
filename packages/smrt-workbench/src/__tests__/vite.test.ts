import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { expect, it } from 'vitest';
import {
  smrtWorkbenchVitePlugin,
  VIRTUAL_WORKBENCH_PROJECT_MODULE_ID,
} from '../vite.js';

it('loads a consumer project and its local modules through the virtual Vite entry', async () => {
  const projectRoot = await mkdtemp(
    join(await realpath(tmpdir()), 'smrt-workbench-vite-'),
  );
  try {
    await mkdir(join(projectRoot, 'src'));
    await writeFile(
      join(projectRoot, 'package.json'),
      JSON.stringify({ name: 'consumer-app', type: 'module' }),
    );
    await writeFile(
      join(projectRoot, 'src/workbench.ts'),
      'export default [{ packageName: "consumer-app" }];',
    );
    await writeFile(
      join(projectRoot, 'src/playground.ts'),
      'export default { entries: [] };',
    );

    const server = await createServer({
      configFile: false,
      root: projectRoot,
      plugins: [smrtWorkbenchVitePlugin({ cwd: projectRoot, projectRoot })],
      server: { middlewareMode: true, ws: false },
    });
    try {
      const loaded = await server.ssrLoadModule(
        VIRTUAL_WORKBENCH_PROJECT_MODULE_ID,
      );
      expect(loaded.workbenchProject.scope).toMatchObject({
        mode: 'consumer',
        projectRoot,
      });
      expect(loaded.workbenchModules).toEqual([
        { packageName: 'consumer-app' },
      ]);
      expect(loaded.playgroundModules).toEqual([{ entries: [] }]);
    } finally {
      await server.close();
    }
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

it('shares installed preview discovery while retaining workbench package scope', async () => {
  const workspaceRoot = await mkdtemp(
    join(await realpath(tmpdir()), 'smrt-workbench-previews-'),
  );
  const projectRoot = join(workspaceRoot, 'app');
  const scopedPackage = '@happyvertical/smrt-optional-preview';
  const workspaceDependencies = join(workspaceRoot, 'node_modules');

  async function writePackage(
    name: string,
    playground: string | Record<string, string>,
    dependenciesRoot = workspaceDependencies,
  ) {
    const directory = join(dependenciesRoot, name);
    await mkdir(directory, { recursive: true });
    await writeFile(
      join(directory, 'package.json'),
      JSON.stringify({
        name,
        type: 'module',
        exports: { './playground': playground },
      }),
    );
    await writeFile(
      join(directory, 'preview.js'),
      `export default { packageName: ${JSON.stringify(name)}, entries: [] };`,
    );
  }

  try {
    await mkdir(join(projectRoot, 'src'), { recursive: true });
    await writeFile(
      join(projectRoot, 'package.json'),
      JSON.stringify({
        name: 'consumer-app',
        type: 'module',
        dependencies: {
          '@happyvertical/smrt-direct-preview': '1',
          '@happyvertical/smrt-types-only': '1',
          'external-preview': '1',
        },
        optionalDependencies: {
          [scopedPackage]: '1',
          '@happyvertical/smrt-missing-optional-preview': '1',
        },
      }),
    );
    await Promise.all([
      writePackage(
        '@happyvertical/smrt-direct-preview',
        './preview.js',
        join(projectRoot, 'node_modules'),
      ),
      writePackage(scopedPackage, { import: './preview.js' }),
      writePackage('@happyvertical/smrt-types-only', {
        types: './preview.d.ts',
      }),
      writePackage('external-preview', './preview.js'),
      writeFile(
        join(projectRoot, 'src/playground.ts'),
        'export default { packageName: "consumer-app", entries: [] };',
      ),
    ]);

    for (const packageName of [undefined, scopedPackage]) {
      const server = await createServer({
        configFile: false,
        root: projectRoot,
        plugins: [
          smrtWorkbenchVitePlugin({
            cwd: projectRoot,
            projectRoot,
            packageName,
          }),
        ],
        server: { middlewareMode: true, ws: false },
      });
      try {
        const loaded = await server.ssrLoadModule(
          VIRTUAL_WORKBENCH_PROJECT_MODULE_ID,
        );
        expect(
          loaded.playgroundModules.map(
            ({ packageName }: { packageName: string }) => packageName,
          ),
        ).toEqual(
          packageName
            ? [scopedPackage]
            : [
                '@happyvertical/smrt-direct-preview',
                scopedPackage,
                'consumer-app',
              ],
        );
      } finally {
        await server.close();
      }
    }
  } finally {
    await rm(workspaceRoot, { recursive: true, force: true });
  }
});
