import { describe, expect, it } from 'vitest';
import {
  type AttentionScope,
  type AttentionSource,
  type AttentionSourceItem,
  applyAttentionRecipientStates,
  listAttentionItems,
} from '../index.js';

const human: AttentionScope = {
  tenantId: 'north',
  recipient: { type: 'human', id: 'shared-id' },
};
const agent: AttentionScope = {
  tenantId: 'north',
  recipient: { type: 'agent', id: 'shared-id' },
};
const otherTenant: AttentionScope = { ...human, tenantId: 'south' };
const otherRecipient: AttentionScope = {
  ...human,
  recipient: { type: 'human', id: 'somebody-else' },
};

function row(
  scope = human,
  id = 'question-7',
): AttentionSourceItem<{ prompt: string }> {
  return {
    ...scope,
    id,
    title: 'Confirm the due date',
    status: 'pending',
    data: { prompt: 'Which day works?' },
  };
}

function source<T>(id: string, ...rows: AttentionSourceItem<T>[]) {
  return { id, list: async () => rows } satisfies AttentionSource<T>;
}

describe('listAttentionItems', () => {
  it.each([
    human,
    agent,
    otherTenant,
  ])('projects an authorized record for $tenantId/$recipient.type', async (scope) => {
    const item = row(scope);
    await expect(
      listAttentionItems(scope, [source('work', item)]),
    ).resolves.toEqual([
      { ...item, sourceId: 'work', key: expect.any(String) },
    ]);
  });

  it.each([
    agent,
    otherTenant,
    otherRecipient,
  ])('rejects a record outside the exact scope $tenantId/$recipient.type/$recipient.id', async (otherScope) => {
    await expect(
      listAttentionItems(human, [source('work', row(), row(otherScope))]),
    ).rejects.toThrow('does not match the requested scope');
  });

  it.each([
    { ...human, tenantId: ' ' },
    { ...human, recipient: { ...human.recipient, id: '' } },
    { ...human, recipient: { ...human.recipient, type: 'service' } },
  ])('rejects an invalid scope before calling the source', async (scope) => {
    const fail = {
      id: 'work',
      list: async () => {
        throw new Error('unexpected call');
      },
    };
    await expect(
      listAttentionItems(scope as AttentionScope, [fail]),
    ).rejects.toThrow('Invalid attention scope');
  });

  it('uses item permissions at the source even when tenant and recipient match', async () => {
    const records = [
      { scope: human, id: 'human-visible', readers: [human.recipient] },
      { scope: human, id: 'human-denied', readers: [] },
      { scope: agent, id: 'agent-visible', readers: [agent.recipient] },
      { scope: otherTenant, id: 'tenant-denied', readers: [human.recipient] },
    ];
    const authorized: AttentionSource<{ prompt: string }> = {
      id: 'work',
      async list(scope) {
        return records
          .filter(
            (record) =>
              record.scope.tenantId === scope.tenantId &&
              record.scope.recipient.type === scope.recipient.type &&
              record.scope.recipient.id === scope.recipient.id &&
              record.readers.some(
                (reader) =>
                  reader.type === scope.recipient.type &&
                  reader.id === scope.recipient.id,
              ),
          )
          .map((record) => row(record.scope, record.id));
      },
    };

    expect(
      (await listAttentionItems(human, [authorized])).map(({ id }) => id),
    ).toEqual(['human-visible']);
    expect(
      (await listAttentionItems(agent, [authorized])).map(({ id }) => id),
    ).toEqual(['agent-visible']);
    await expect(
      listAttentionItems(otherRecipient, [authorized]),
    ).resolves.toEqual([]);
  });

  it('snapshots and freezes the authenticated scope for providers', async () => {
    const scope = { ...human, recipient: { ...human.recipient } };
    const observer: AttentionSource<{ prompt: string }> = {
      id: 'work',
      async list(trusted) {
        expect(trusted).toEqual(human);
        expect(Object.isFrozen(trusted)).toBe(true);
        expect(Object.isFrozen(trusted.recipient)).toBe(true);
        scope.recipient.id = 'changed';
        return [row()];
      },
    };
    const [item] = await listAttentionItems(scope, [observer]);
    expect(item.recipient.id).toBe(human.recipient.id);
    expect(scope.recipient.id).toBe('changed');
  });

  it('preserves source and item order with stable, collision-free keys', async () => {
    const sources = [
      source('b', row(human, 'a:b'), row(human, 'a')),
      source('b:a', row(human, 'b')),
      source('c', row(human, 'a')),
    ];
    const items = await listAttentionItems(human, sources);
    expect(items.map(({ sourceId, id }) => [sourceId, id])).toEqual([
      ['b', 'a:b'],
      ['b', 'a'],
      ['b:a', 'b'],
      ['c', 'a'],
    ]);
    expect(new Set(items.map(({ key }) => key)).size).toBe(4);
    expect(await listAttentionItems(human, sources)).toEqual(items);
    const [agentItem] = await listAttentionItems(agent, [
      source('b', row(agent, 'a:b')),
    ]);
    expect(agentItem.key).not.toBe(items[0].key);
    await expect(listAttentionItems(human, [])).resolves.toEqual([]);
  });

  it('rejects duplicate records, duplicate sources and malformed registrations', async () => {
    await expect(
      listAttentionItems(human, [source('work', row(), row())]),
    ).rejects.toThrow('Duplicate attention source item ID');
    await expect(
      listAttentionItems(human, [source('work'), source('work')]),
    ).rejects.toThrow('Duplicate attention source ID');
    await expect(listAttentionItems(human, [source('')])).rejects.toThrow(
      'Invalid attention source',
    );
  });

  it('rejects a failed source with its cause and returns no partial result', async () => {
    const cause = new Error('service unavailable');
    const broken = {
      id: 'broken',
      list: async () => {
        throw cause;
      },
    };
    await expect(
      listAttentionItems(human, [source('work', row()), broken]),
    ).rejects.toMatchObject({
      message: 'An attention source failed',
      cause,
    });
  });

  it('rejects a non-array source response', async () => {
    const broken = {
      id: 'work',
      list: async () => null,
    } as unknown as AttentionSource;
    await expect(listAttentionItems(human, [broken])).rejects.toThrow(
      'Invalid attention source response',
    );
  });

  it.each([
    null,
    [],
    { ...row(), id: '' },
    { ...row(), status: 'archived' },
    { ...row(), recipient: { id: 'shared-id', type: 'service' } },
    { ...row(), title: ' ' },
    { id: row().id, ...human, title: row().title, status: 'pending' },
  ])('rejects a malformed record at the read boundary', async (bad) => {
    const broken = { id: 'work', list: async () => [bad] } as AttentionSource;
    await expect(listAttentionItems(human, [broken])).rejects.toThrow(
      'Invalid attention source item',
    );
  });

  it('projects only declared fields and preserves both source states and source-owned data', async () => {
    const pending = { ...row(), internalAudit: 'secret' };
    const resolved = {
      ...row(human, 'done'),
      status: 'resolved' as const,
      data: undefined,
    };
    const someSource: AttentionSource<{ prompt: string } | undefined> = {
      id: 'work',
      list: async () => [pending, resolved],
    };
    const [first, second] = await listAttentionItems(human, [someSource]);
    expect(first.status).toBe('pending');
    expect(first).not.toHaveProperty('internalAudit');
    expect(first).not.toHaveProperty('href');
    expect(first.data).toEqual({ prompt: 'Which day works?' });
    expect(second.status).toBe('resolved');
    expect(second).toHaveProperty('data', undefined);
  });

  it.each([
    '/',
    '/questions/7?next=%2F#answer',
  ])('accepts a root-relative href %s', async (href) => {
    const [item] = await listAttentionItems(human, [
      source('work', { ...row(), href }),
    ]);
    expect(item.href).toBe(href);
  });

  it.each([
    'https://example.com/',
    '//example.com/',
    '/\\example.com/',
    '/\texample.com/',
    '/\n/example.com',
    '\u0000//example.com/',
    '/%2fexample.com/',
    '/%5Cexample.com/',
    'javascript:alert(1)',
    'questions/7',
    '',
  ])('rejects an unsafe href %j', async (href) => {
    await expect(
      listAttentionItems(human, [source('work', { ...row(), href })]),
    ).rejects.toThrow('Invalid attention source item');
  });
});

describe('typed subject reference', () => {
  const list = (r: Record<string, unknown>) =>
    listAttentionItems(human, [source('s', { ...row(), ...r } as never)]);

  it('copies kind, projectId and subjectId, including colons', async () => {
    const [item] = await list({
      kind: 'planning-interview',
      projectId: 'proj 1',
      subjectId: 'planning:0b9c',
    });
    expect(item).toMatchObject({
      kind: 'planning-interview',
      projectId: 'proj 1',
      subjectId: 'planning:0b9c',
    });
  });

  it('omits the fields when absent', async () => {
    const [item] = await list({});
    expect(item).not.toHaveProperty('kind');
    expect(item).not.toHaveProperty('subjectId');
  });

  it.each([
    { kind: 'Bad Kind' },
    { kind: '' },
    { kind: 'work-item', projectId: ' ' },
    { kind: 'work-item', subjectId: '  ' },
    { subjectId: 'x' },
  ])('rejects %j', async (extra) => {
    await expect(list(extra)).rejects.toThrow('Invalid attention source item');
  });
});

describe('applyAttentionRecipientStates', () => {
  it('marks matching items and leaves the rest and the input alone', async () => {
    const items = await listAttentionItems(human, [
      source('a', row(human, 'q1'), row(human, 'q2')),
      source('b', row(human, 'q1')),
    ]);
    const out = applyAttentionRecipientStates(items, [
      { sourceId: 'a', itemId: 'q1', state: 'skipped' },
      { sourceId: 'zzz', itemId: 'q2', state: 'skipped' },
    ]);
    expect(out.map((i) => i.recipientState)).toEqual([
      'skipped',
      undefined,
      undefined,
    ]);
    expect(items[0]).not.toHaveProperty('recipientState');
    expect(out[0].status).toBe('pending');
  });
});
