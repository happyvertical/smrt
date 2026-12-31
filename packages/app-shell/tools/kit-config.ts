import adapter from '@sveltejs/adapter-node';
import type { Config } from '@sveltejs/kit/vite';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { DOCUMENT_BODY_MAX_BYTES } from '../src/lib/document-limits.ts';
import { IMPORT_MAX_BYTES } from '../src/lib/import-limits.ts';

const nodeAdapter = adapter();



export const shellKitConfig: Pick<Config, 'adapter'> = {
    adapter: {
      ...nodeAdapter,
      async adapt(builder) {
        await nodeAdapter.adapt(builder);
        // Both `node build` and the desktop sidecar enter at build/index.js,
        // which raises BODY_SIZE_LIMIT before handler imports capture
        // adapter-node's default 512 KiB, owns the shutdown (tools/start-entry.js)
        // and starts adapter-node's listener (kept as server-start.js).
        // build/embed.js is the same handler without a listener, plus the
        // drain, for a host that owns both (tools/embed-entry.js, #5546).
        // build/operator.js runs one operator command and exits
        // (tools/operator-entry.js, #5193). build/migrate.js migrates the
        // schema and exits, without the startup gate (tools/migrate-entry.js,
        // #5767).
        await rename('build/index.js', 'build/server-start.js');
        // The largest body any route takes: a workbook, or a document where
        // the product turned document intake on. Each route checks its own.
        const limit = String(
          Math.max(IMPORT_MAX_BYTES, DOCUMENT_BODY_MAX_BYTES),
        );
        for (const [from, to] of [
          ['tools/start-entry.js', 'build/index.js'],
          ['tools/embed-entry.js', 'build/embed.js'],
          ['tools/operator-entry.js', 'build/operator.js'],
          ['tools/migrate-entry.js', 'build/migrate.js'],
        ]) {
          // Beside this config, whatever the build's working directory is.
          const text = await readFile(
            fileURLToPath(new URL(`../${from}`, import.meta.url)),
            'utf8',
          );
          await writeFile(to, text.replaceAll('__IMPORT_MAX_BYTES__', limit));
        }
      },
    },
};
