import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { AppHost, MemoryVersionStore } from '../../engine/index.ts';
import { hostOwner } from '../../test/engine-principal.ts';
import type { TemplateEntry } from './catalog.ts';
import { templateCommands } from './commands.ts';

const dir = mkdtempSync(join(tmpdir(), 'tpl-cycle-'));
let host: AppHost;
beforeAll(async () => {
  host = await AppHost.open(dir, { store: new MemoryVersionStore() });
});
afterAll(async () => {
  await host.close();
  rmSync(dir, { recursive: true, force: true });
});

const cycle = (
  models: TemplateEntry['template']['definition']['models'],
): TemplateEntry => ({
  id: 'loop',
  name: 'Loop',
  description: 'x',
  icon: 'list',
  template: {
    format: 1,
    definition: { format: 1, name: 'loop', recipes: [], models },
  },
});

it('adds a template whose titleField is a reference in a cycle, keeping the titleField', async () => {
  const commands = templateCommands(
    cycle({
      A: {
        titleField: 'b',
        fields: { b: { type: 'reference', ref: 'B' } },
      },
      B: { fields: { a: { type: 'reference', ref: 'A' } } },
    }),
  );
  for (const command of commands)
    await host.execute(hostOwner(host), command, {
      author: 't',
      approved: true,
    });
  const exported = (await host.execute(
    hostOwner(host),
    { type: 'exportTemplate' },
    { author: 't', approved: true },
  )) as unknown as {
    result?: { definition: { models: Record<string, never> } };
    definition?: { models: Record<string, never> };
  };
  const definition = (exported.result ?? exported).definition!.models as Record<
    string,
    { titleField?: string; fields: Record<string, unknown> }
  >;
  expect(definition.A.titleField).toBe('b');
  expect(Object.keys(definition.B.fields)).toContain('a');
});
