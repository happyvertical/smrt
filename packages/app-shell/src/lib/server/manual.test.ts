import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { composeSystemPrompt } from './assistant/guidance.ts';
import { listCatalog } from './catalog.ts';
import {
  manualFromDirectory,
  manualInstruction,
  productManual,
  resetProductManual,
} from './manual.ts';
import { callTool, toolsFor } from './policy.ts';
import { openShell, type ShellHarness } from './test-support.ts';

let h: ShellHarness;
let dir: string;
beforeAll(async () => {
  h = await openShell();
  dir = mkdtempSync(join(tmpdir(), 'manual-test-'));
  writeFileSync(
    join(dir, '01-getting-started.md'),
    '# Getting started\n\n## Open the app\n\nUse the sidebar to open Chores.\n',
  );
  writeFileSync(
    join(dir, '02-approvals.md'),
    '# Approving changes\n\n## Apply\n\nSelect Apply on the Changes page.\n',
  );
  writeFileSync(join(dir, 'notes.txt'), 'not a chapter');
  writeFileSync(join(dir, 'Bad Name!.md'), '# Skipped\n');
});
afterAll(async () => {
  await h.close();
  rmSync(dir, { recursive: true, force: true });
});
afterEach(() => {
  delete process.env.SMRT_APP_SHELL_MANUAL_DIR;
  resetProductManual();
});

describe('product manual from config', () => {
  it('loads Markdown chapters in file order, ids without the ordering prefix', () => {
    const manual = manualFromDirectory(dir);
    expect(manual?.chapters).toEqual([
      {
        id: 'getting-started',
        title: 'Getting started',
        url: '/help/getting-started',
      },
      { id: 'approvals', title: 'Approving changes', url: '/help/approvals' },
    ]);
  });

  it('has no Help without a directory, with an empty one, or a missing one', () => {
    expect(productManual({})).toBeNull();
    const empty = mkdtempSync(join(tmpdir(), 'manual-empty-'));
    expect(manualFromDirectory(empty)).toBeNull();
    rmSync(empty, { recursive: true });
    expect(manualFromDirectory(join(dir, 'missing'))).toBeNull();
  });

  it('does not follow a link out of the directory', () => {
    const d = mkdtempSync(join(tmpdir(), 'manual-link-'));
    mkdirSync(join(d, 'inner'));
    writeFileSync(join(dir, 'secret-target.txt'), 'secret');
    symlinkSync(join(dir, 'secret-target.txt'), join(d, 'linked.md'));
    expect(manualFromDirectory(d)).toBeNull();
    rmSync(d, { recursive: true });
  });
});

describe('manual_search registration', () => {
  it('registers the tool and the instruction only when the product ships a manual', async () => {
    expect((await toolsFor(h.owner)).map((t) => t.name)).not.toContain(
      'manual_search',
    );
    expect(manualInstruction()).toBe('');
    expect(composeSystemPrompt('base')).not.toContain('manual_search');

    process.env.SMRT_APP_SHELL_MANUAL_DIR = dir;
    resetProductManual();
    const names = (await toolsFor(h.owner)).map((t) => t.name);
    expect(names).toContain('manual_search');
    expect(composeSystemPrompt('base')).toContain('manual_search');
  });

  it('searches the chapters for the owner and never lists it to a non-owner', async () => {
    process.env.SMRT_APP_SHELL_MANUAL_DIR = dir;
    resetProductManual();
    const out = await callTool(h.owner, 'manual_search', {
      query: 'apply changes',
    });
    const results = (out.structuredContent as { results: { url: string }[] })
      .results;
    expect(results[0].url).toMatch(/^\/help\/approvals/);
    expect(await toolsFor(h.member)).toEqual([]);
    await expect(
      callTool(h.member, 'manual_search', { query: 'apply' }),
    ).rejects.toThrow();
    // a stranger principal is not the owner: the catalog (and so the tool) is closed
    await expect(
      callTool(h.stranger, 'manual_search', { query: 'apply' }),
    ).rejects.toThrow();
    expect(
      (
        await listCatalog({
          id: h.owner.id,
          tenantId: h.owner.tenantId,
          kind: 'human',
          scopes: [],
        })
      ).some((t) => t.name === 'manual_search'),
    ).toBe(true);
  });
});
