import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AttentionAccessError,
  coarseAttention,
  createCookbookAttention,
  DOCUMENT_ATTENTION_TITLE,
  ownedAttentionSource,
} from '../host/attention.js';
import {
  type AttentionHarness,
  createAttentionHarness,
} from './support/cookbookAttentionHarness.js';

let h: AttentionHarness;
beforeEach(async () => {
  h = await createAttentionHarness();
});
afterEach(async () => {
  await h.dispose();
});

describe('host attention: scaffold with no sources', () => {
  it('lists an empty, available queue for the owner (positive control)', async () => {
    const read = await h.through(h.event('/attention'), (e) =>
      h.host.attention.list(e),
    );
    expect(read).toEqual({ items: [], unavailable: [] });
  });

  it('refuses a signed-in user who is not the owner, even an admin', async () => {
    await expect(
      h.through(h.event('/attention', { actor: 'other' }), (e) =>
        h.host.attention.list(e),
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('refuses an unauthenticated caller', async () => {
    await expect(
      h.through(h.event('/attention', { actor: 'anonymous' }), (e) =>
        h.host.attention.list(e),
      ),
    ).rejects.toBeInstanceOf(AttentionAccessError);
  });

  it('gives the layout a zero count for the owner and nothing for anyone else', async () => {
    const state = (actor: 'owner' | 'other' | 'anonymous') =>
      h.through(h.event('/', { actor }), (e) => h.host.attention.state(e));
    expect(await state('owner')).toEqual({
      ok: true,
      count: 0,
      unavailable: [],
    });
    expect(await state('other')).toBeNull();
    expect(await state('anonymous')).toBeNull();
  });
});

describe('attention service', () => {
  const owner = { tenantId: 't1', userId: 'u1' };
  const isOwner = async (tenantId: string, userId: string) =>
    tenantId === 't1' && userId === 'u1';

  it('hands a source nothing unless the scope is the verified owner', async () => {
    let loaded = 0;
    const source = ownedAttentionSource(isOwner, {
      id: 'probe',
      load: async () => {
        loaded += 1;
        return [];
      },
    });
    await expect(
      source.list({ tenantId: 't1', recipient: { type: 'human', id: 'u2' } }),
    ).rejects.toThrow(/verified owner/);
    await expect(
      source.list({ tenantId: 't2', recipient: { type: 'human', id: 'u1' } }),
    ).rejects.toThrow(/verified owner/);
    await expect(
      source.list({ tenantId: 't1', recipient: { type: 'agent', id: 'u1' } }),
    ).rejects.toThrow(/verified owner/);
    expect(loaded).toBe(0);
    await expect(
      source.list({ tenantId: 't1', recipient: { type: 'human', id: 'u1' } }),
    ).resolves.toEqual([]);
    expect(loaded).toBe(1);
  });

  it('keeps the other sources listing when one fails, and says which is unavailable', async () => {
    const errors: string[] = [];
    const service = createCookbookAttention({
      isOwner,
      onSourceError: (id) => errors.push(id),
      sources: [
        {
          id: 'first',
          load: async () => [
            {
              id: 'a',
              title: 'First thing',
              data: { kind: 'change', proposalId: 'a', filename: 'a.xlsx' },
            },
          ],
        },
        {
          id: 'broken',
          load: async () => {
            throw new Error('database is locked');
          },
        },
        {
          id: 'last',
          load: async () => [
            {
              id: 'b',
              title: 'Last thing',
              href: '/somewhere',
              data: { kind: 'change', proposalId: 'b', filename: 'b.xlsx' },
            },
          ],
        },
      ],
    });
    const read = await service.list(owner);
    expect(read.items.map((item) => item.title)).toEqual([
      'First thing',
      'Last thing',
    ]);
    expect(read.unavailable).toEqual(['broken']);
    expect(errors).toEqual(['broken']);
    expect(await service.state(owner)).toEqual({
      count: 2,
      unavailable: ['broken'],
    });
  });

  it('coarse output carries kinds and counts, never a title or a filename', async () => {
    const service = createCookbookAttention({
      isOwner,
      sources: [
        {
          id: 'changes',
          load: async () => [
            {
              id: 'a',
              title: 'CANARY-title',
              data: {
                kind: 'change',
                proposalId: 'a',
                filename: 'CANARY-name.xlsx',
              },
            },
          ],
        },
      ],
    });
    const read = await service.list(owner);
    expect(JSON.stringify(read)).toContain('CANARY-title');
    const coarse = coarseAttention(read);
    expect(coarse).toEqual({
      count: 1,
      kinds: [{ kind: 'change', count: 1 }],
      unavailable: false,
    });
    expect(JSON.stringify(coarse)).not.toContain('CANARY');
  });

  it('a document row is counted as its own kind in the coarse summary, with no name', async () => {
    const service = createCookbookAttention({
      isOwner,
      sources: [
        {
          id: 'documents',
          load: async () => [
            {
              id: 'document-1',
              title: DOCUMENT_ATTENTION_TITLE,
              href: '/intake/1',
              data: { kind: 'document', itemId: '1', failed: false },
            },
            {
              id: 'document-2',
              title: DOCUMENT_ATTENTION_TITLE,
              href: '/intake/2',
              data: { kind: 'document', itemId: '2', failed: true },
            },
          ],
        },
      ],
    });
    const coarse = coarseAttention(await service.list(owner));
    expect(coarse).toEqual({
      count: 2,
      kinds: [{ kind: 'document', count: 2 }],
      unavailable: false,
    });
  });
});
