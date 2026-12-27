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
