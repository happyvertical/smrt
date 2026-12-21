import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { hostOwner } from '../test/engine-principal.ts';
import { AppHost, MemoryVersionStore } from './index.ts';

it('searches exact declared whitespace and long choices while bounding other queries', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'choice-record-search-'));
  const host = await AppHost.open(dir, { store: new MemoryVersionStore() });
  try {
    const choices = ['   ', 'x'.repeat(401), 'Other', '\n', '\r'];
    await host.execute(
      hostOwner(host),
      {
        type: 'defineModel',
        name: 'Note',
        fields: {
          title: { type: 'text' },
          category: { type: 'choice', choices },
        },
      },
      { author: 'test', approved: true },
    );
    const owner = hostOwner(host);
    for (const category of choices) {
      const row = await host.create(owner, 'Note', { title: 'Item', category });
      expect(
        await host.searchRecords(owner, 'Note', {
          field: 'category',
          query: category,
          page: 1,
        }),
      ).toMatchObject({
        total: 1,
        rows: [row],
      });
    }
    for (const [field, query] of [
      ['category', ''],
      ['category', ' '.repeat(4)],
      ['category', 'x'.repeat(402)],
      ['title', ' '.repeat(3)],
      ['title', 'x'.repeat(401)],
    ]) {
      await expect(
        host.searchRecords(owner, 'Note', { field, query, page: 1 }),
      ).rejects.toThrow();
    }
  } finally {
    await host.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
