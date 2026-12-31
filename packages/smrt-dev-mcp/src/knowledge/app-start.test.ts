import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { buildArchitectureContext } from './index.js';

it('recommends app-owned routes for UI work and keeps routine edits local', async () => {
  const rootDir = mkdtempSync(join(tmpdir(), 'smrt-app-start-'));
  try {
    writeFileSync(join(rootDir, 'package.json'), '{"name":"existing-app"}');
    for (const idea of [
      'Plan a new dashboard for a SMRT app',
      "Rebuild this app's UI",
    ]) {
      const result = await buildArchitectureContext({ rootDir, idea });
      expect(result.intentMatches).toContainEqual(
        expect.objectContaining({
          intentPage: '/intents/app-start.md',
          entryPoint: expect.stringContaining('app-owned routes and SDKs'),
        }),
      );
      expect(result.promptBundle.contextMarkdown).toContain(
        'agents/start-app.md',
      );
      expect(result.promptBundle.contextMarkdown).toContain(
        'one app per platform shell',
      );
      const start = result.intentMatches.find(
        (match) => match.intentPage === '/intents/app-start.md',
      );
      expect(start?.homePackages.map(({ name }) => name)).not.toContain(
        '@happyvertical/smrt-app-shell',
      );
    }
    const routine = await buildArchitectureContext({
      rootDir,
      idea: 'Change the date formatter on this workflow settings page',
    });
    expect(
      routine.intentMatches.map(({ intentPage }) => intentPage),
    ).not.toContain('/intents/app-start.md');
  } finally {
    rmSync(rootDir, { force: true, recursive: true });
  }
});
