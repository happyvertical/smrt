import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { wipeDurableStore } from './durable-store.js';
import {
  listDurableNamespaces,
  pruneDurableNamespace,
} from './durable-store-sweep.js';
import {
  createShellOutbox,
  type ShellOutbox,
  type ShellOutboxOptions,
  type ShellOutboxScope,
} from './shell-outbox.js';

const draft = { payload: { notes: 'unpublished' }, attachments: ['file-1'] };
const opened: ShellOutbox[] = [];
afterEach(async () => {
  await Promise.all(opened.splice(0).map((outbox) => outbox.dispose()));
  vi.unstubAllGlobals();
});

function scope(): ShellOutboxScope {
  return {
    app: crypto.randomUUID(),
    id: 'customer',
    target: 'cloud',
    installation: 'organization',
    principal: 'alice',
    tenant: 'north',
    contract: 'photo.v1',
    destination: 'camera',
  };
}

function mount(
  identity: ShellOutboxScope,
  overrides: Partial<ShellOutboxOptions> = {},
) {
  const box = createShellOutbox({
    scope: identity,
    authorize: async () => identity,
    transport: async ({ idempotencyKey }) => ({
      status: 'applied',
      idempotencyKey,
    }),
    ...overrides,
  });
  opened.push(box);
  return box;
}

describe('trusted packaged UI submissions (#6776)', () => {
  it('holds drafts, outlives disposable reads, explicitly publishes and surfaces only scoped counts', async () => {
    const identity = scope();
    const transport = vi.fn<ShellOutboxOptions['transport']>(
      async ({ idempotencyKey }) => ({ status: 'applied', idempotencyKey }),
    );
    const box = mount(identity, { transport });
    const change = vi.fn();
    const unsubscribe = box.subscribe(change);
    const mutable = structuredClone(draft);
    const capture = box.save(mutable);
    mutable.payload.notes = 'changed';
    const id = await capture;
    expect(change).toHaveBeenCalledTimes(2);
    unsubscribe();
    await box.retry(id);
    await box.resume();
    expect(await box.summary()).toEqual({
      draft: 1,
      pending: 0,
      conflict: 0,
      failed: 0,
      uploading: 0,
      requiresAuth: false,
    });
    expect(transport).not.toHaveBeenCalled();
    const database = (await indexedDB.databases()).find((entry) =>
      entry.name?.includes(identity.app),
    )?.name;
    if (!database) throw new Error('Missing durable drafts');
    expect(await listDurableNamespaces()).not.toContain(database);
    await wipeDurableStore(database);
    await expect(
      pruneDurableNamespace(database, { olderThan: Date.now() + 1 }),
    ).rejects.toThrow();
    await box.dispose();

    const reopened = mount(identity, { transport });
    expect(await reopened.snapshot()).toEqual([
      { ...draft, itemId: id, state: 'draft', attempts: 0 },
    ]);
    const attempts = await Promise.allSettled([
      reopened.publish(id),
      reopened.publish(id),
    ]);
    expect(
      attempts.filter(({ status }) => status === 'fulfilled'),
    ).toHaveLength(1);
    await vi.waitFor(async () => expect(await reopened.snapshot()).toEqual([]));
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledWith(
      { ...draft, idempotencyKey: id, attempt: 1 },
      identity,
      expect.any(AbortSignal),
    );
  });

  it.each([
    { app: 'other' },
    { id: 'other' },
    { target: 'local' },
    { target: 'paired' },
    { installation: 'other' },
    { principal: 'other' },
    { tenant: 'other' },
    { learner: 'other' },
    { contract: 'photo.v2' },
    { destination: 'other' },
  ] as Partial<ShellOutboxScope>[])('isolates work on switch or upgrade %j, and restores the exact original identity', async (difference) => {
    const identity = scope();
    let current: ShellOutboxScope | undefined = identity;
    const authorize = async () => current;
    const box = mount(identity, { authorize });
    const id = await box.save(draft);
    current = { ...identity, ...difference };
    await expect(box.snapshot()).rejects.toThrow();
    await expect(box.save(draft)).rejects.toThrow();
    await expect(box.discard(id)).rejects.toThrow();
    await expect(box.publish(id)).rejects.toThrow();
    const next = mount(current);
    expect(await next.snapshot()).toEqual([]);
    await expect(next.publish(id)).rejects.toThrow();
    await box.dispose();
    const restored = mount(identity);
    expect(await restored.snapshot()).toEqual([
      expect.objectContaining({ ...draft, itemId: id }),
    ]);
  });

  it('preserves a pending submission through sign-out and requires a fresh grant before retry', async () => {
    const identity = scope();
    const transport = vi.fn<ShellOutboxOptions['transport']>(
      async ({ idempotencyKey }) => ({ status: 'applied', idempotencyKey }),
    );
    const box = mount(identity, {
      transport,
      authorize: async (_, action) =>
        action === 'local' ? identity : undefined,
    });
    const id = await box.save(draft);
    await box.publish(id);
    await vi.waitFor(async () =>
      expect((await box.summary()).requiresAuth).toBe(true),
    );
    await expect(box.discard(id)).rejects.toThrow();
    await box.dispose();

    let allowed = false;
    const newSession = mount(identity, {
      transport,
      authorize: async (_, action) =>
        action === 'local' || allowed
          ? identity
          : { ...identity, tenant: 'wrong' },
    });
    await vi.waitFor(async () =>
      expect((await newSession.summary()).requiresAuth).toBe(true),
    );
    expect(transport).not.toHaveBeenCalled();
    allowed = true;
    await newSession.resume();
    await vi.waitFor(async () =>
      expect(await newSession.snapshot()).toEqual([]),
    );
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('sends a durable capture once after an offline restart, a lost receipt and an unrelated receipt', async () => {
    const identity = scope();
    vi.stubGlobal('navigator', { onLine: false });
    const server = new Set<string>();
    const transport = vi.fn<ShellOutboxOptions['transport']>(
      async ({ idempotencyKey, attempt }) => {
        server.add(idempotencyKey);
        if (attempt === 1) throw new Error('response lost');
        if (attempt === 2)
          return { status: 'applied', idempotencyKey: 'wrong' };
        return { status: 'applied', idempotencyKey };
      },
    );
    const box = mount(identity, { transport });
    const id = await box.save(draft);
    await box.publish(id);
    expect(await box.snapshot()).toEqual([
      expect.objectContaining({ itemId: id, state: 'pending' }),
    ]);
    expect(transport).not.toHaveBeenCalled();
    await box.dispose();
    vi.stubGlobal('navigator', { onLine: true });
    const restored = mount(identity, { transport });
    for (const attempts of [1, 2]) {
      await vi.waitFor(async () =>
        expect(await restored.snapshot()).toEqual([
          expect.objectContaining({
            ...draft,
            itemId: id,
            state: 'pending',
            attempts,
          }),
        ]),
      );
      await restored.retry(id);
    }
    await vi.waitFor(async () => expect(await restored.snapshot()).toEqual([]));
    expect(server).toEqual(new Set([id]));
    expect(transport).toHaveBeenCalledTimes(3);
  });

  it.each([
    'failed',
    'conflict',
  ])('retains %s submissions for review until explicitly discarded', async (state) => {
    const identity = scope();
    const box = mount(identity, {
      transport: async () =>
        state === 'failed'
          ? { status: 'rejected', reason: 'invalid_payload' }
          : { status: 'conflict' },
    });
    const id = await box.save(draft);
    await box.publish(id);
    await vi.waitFor(async () =>
      expect(await box.summary()).toMatchObject({ [state]: 1 }),
    );
    await box.dispose();
    const reopened = mount(identity);
    await reopened.resume();
    await reopened.retry(id);
    expect(await reopened.snapshot()).toEqual([
      expect.objectContaining({ ...draft, itemId: id, state }),
    ]);
    await reopened.discard(id);
    expect(await reopened.snapshot()).toEqual([]);
  });

  it.each([
    'send',
    'grant',
  ])('does not strand a switch on a stale %s, and ignores late completion', async (step) => {
    const identity = scope();
    const entered = Promise.withResolvers<void>();
    const late = Promise.withResolvers<void>();
    const transport = vi.fn<ShellOutboxOptions['transport']>(
      async ({ idempotencyKey }) => {
        entered.resolve();
        await late.promise;
        return { status: 'applied', idempotencyKey };
      },
    );
    const box = mount(identity, {
      transport,
      authorize: async (_, action) => {
        if (step === 'grant' && action === 'send') {
          entered.resolve();
          await late.promise;
        }
        return identity;
      },
    });
    const id = await box.save(draft);
    await box.publish(id);
    await entered.promise;
    box.subscribe(() => {
      if (transport.mock.calls[0]?.[2].aborted) void box.dispose();
    });
    await box.dispose();
    if (step === 'send') expect(transport.mock.calls[0][2].aborted).toBe(true);
    vi.stubGlobal('navigator', { onLine: false });
    const fresh = mount(identity);
    late.resolve();
    expect(await fresh.snapshot()).toEqual([
      expect.objectContaining({ ...draft, itemId: id, state: 'pending' }),
    ]);
    if (step === 'grant') expect(transport).not.toHaveBeenCalled();
    await expect(box.summary()).rejects.toThrow();
  });

  it('keeps a draft after a failed publish transaction and a denied stale discard', async () => {
    const identity = scope();
    const box = mount(identity);
    const id = await box.save(draft);
    // Abort the actual IDB transaction after the put, before commit.
    const put = IDBObjectStore.prototype.put;
    const failure = vi
      .spyOn(IDBObjectStore.prototype, 'put')
      .mockImplementationOnce(function (this: IDBObjectStore, value) {
        const request = put.call(this, value);
        request.addEventListener('success', () => this.transaction.abort());
        return request;
      });
    try {
      await expect(box.publish(id)).rejects.toThrow();
    } finally {
      failure.mockRestore();
    }
    await box.dispose();
    const fresh = mount(identity, {
      authorize: async (_, action) =>
        action === 'local' ? identity : undefined,
    });
    expect(await fresh.snapshot()).toEqual([
      expect.objectContaining({ ...draft, itemId: id, state: 'draft' }),
    ]);
    await fresh.publish(id);
    await expect(fresh.discard(id)).rejects.toThrow();
    expect(await fresh.snapshot()).toEqual([
      expect.objectContaining({ ...draft, itemId: id, state: 'pending' }),
    ]);
  });

  it('never replays on a hosted return even if a prior send grant remains', async () => {
    const identity = scope();
    const box = mount(identity, {
      authorize: async (_, action) =>
        action === 'local' ? identity : undefined,
    });
    const id = await box.save(draft);
    await box.publish(id);
    await box.dispose();
    const checked = Promise.withResolvers<void>();
    const transport = vi.fn<ShellOutboxOptions['transport']>(
      async ({ idempotencyKey }) => ({ status: 'applied', idempotencyKey }),
    );
    const resumed = mount(identity, {
      authorize: async (_, action) => {
        checked.resolve();
        return action === 'local' ? undefined : identity;
      },
      transport,
    });
    await checked.promise;
    await expect(resumed.snapshot()).rejects.toThrow();
    await resumed.dispose();
    expect(transport).not.toHaveBeenCalled();
    expect(
      await mount(identity, {
        authorize: async (_, action) =>
          action === 'local' ? identity : undefined,
      }).snapshot(),
    ).toEqual([expect.objectContaining({ itemId: id, state: 'pending' })]);
  });

  it('rejects malformed scopes, device paths, binary data and missing storage without acknowledging a draft', async () => {
    const identity = scope();
    expect(() => mount({ ...identity, tenant: '' })).toThrow();
    expect(() =>
      mount({ ...identity, target: 'external' as 'local' }),
    ).toThrow();
    const box = mount(identity);
    expect(() => mount(identity)).toThrow();
    await expect(
      box.save({ ...draft, attachments: ['file:///private/x'] }),
    ).rejects.toThrow();
    await expect(
      box.save({ payload: { photo: new Uint8Array([1]) } }),
    ).rejects.toThrow();
    expect(await box.snapshot()).toEqual([]);
    await box.dispose();
    vi.stubGlobal('indexedDB', undefined);
    await expect(mount(identity).save(draft)).rejects.toThrow(
      /storage unavailable/i,
    );
  });
});
