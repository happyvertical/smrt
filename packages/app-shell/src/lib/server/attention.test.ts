import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attentionSources, loadAttention, ownerScope } from './attention.ts';
import { flushChecks } from './changes.ts';
import { callTool } from './policy.ts';
import {
  applyWaiting,
  openShell,
  runAs,
  type ShellHarness,
} from './test-support.ts';

let h: ShellHarness;
beforeAll(async () => {
  h = await openShell();
});
afterAll(async () => {
  await h.close();
});

describe('needs your attention', () => {
  it('is empty for a successful read with nothing waiting', async () => {
    expect(await loadAttention(h.owner)).toEqual([]);
  });

  it('lists approvals waiting for a decision and changes waiting to apply, in the owner scope', async () => {
    await runAs(h.owner, () =>
      callTool(h.owner, 'app_definemodel', {
        name: 'Chore',
        fields: { title: { type: 'text' } },
      }),
    );
    await flushChecks();
    const waiting = await loadAttention(h.owner);
    expect(waiting.map((i) => [i.sourceId, i.data.kind, i.href])).toEqual([
      ['changes', 'change', '/changes'],
    ]);
    await applyWaiting(h.owner);
    expect(await loadAttention(h.owner)).toEqual([]);

    await runAs(h.owner, async () => {
      const created = await callTool(h.owner, 'chore_create', { title: 'mop' });
      const id = JSON.parse((created.content as { text: string }[])[0].text)
        .id as string;
      await callTool(h.owner, 'chore_delete', { id });
    });
    const items = await loadAttention(h.owner);
    expect(items.map((i) => [i.sourceId, i.data.kind, i.href])).toEqual([
      ['approvals', 'approval', '/approvals'],
    ]);
    for (const item of items) {
      expect(item.tenantId).toBe(h.owner.tenantId);
      expect(item.recipient).toEqual({ type: 'human', id: h.owner.id });
      expect(item.status).toBe('pending');
    }
  });

  it('refuses a non-owner: no source returns a row (never an empty queue)', async () => {
    await expect(loadAttention(h.member)).rejects.toThrow();
    await expect(loadAttention(h.stranger)).rejects.toThrow();
  });

  it('rejects a scope that is not the verified owner in this tenant', async () => {
    for (const source of attentionSources) {
      await runAs(h.owner, async () => {
        await expect(
          source.list({ ...ownerScope(h.owner), tenantId: 'another-tenant' }),
        ).rejects.toThrow(/does not match/);
        await expect(
          source.list({
            tenantId: h.owner.tenantId,
            recipient: { type: 'human', id: h.member.id },
          }),
        ).rejects.toThrow(/does not match/);
        await expect(
          source.list({
            tenantId: h.owner.tenantId,
            recipient: { type: 'agent', id: h.owner.id },
          }),
        ).rejects.toThrow(/does not match/);
      });
    }
  });
});
