/** Native lane acquisition precedes a host's executor/semantic scope (#5797). */
import {
  isEmbeddedDatabase,
  withEmbeddedWriteTransaction,
} from '@happyvertical/smrt-core';
import { describe, expect, it, vi } from 'vitest';
import { runWithMailAccess, runWithMailSystemAccess } from '../access.js';
import { EmailAccountCollection } from '../collections/EmailAccountCollection.js';
import { inLane } from '../mail-sync.js';
import type { MailTriageResult } from '../mail-triage.js';
import { Email } from '../models/Email.js';
import { EmailAccount } from '../models/EmailAccount.js';
import { FakeMailServer } from './helpers/fake-mail-server.js';
import { useMailDraftScopeFixture } from './helpers/mail-draft-scope-fixture.js';

describe('direct triage host executor scope (#5797)', () => {
  const f = useMailDraftScopeFixture();
  const seed = () =>
    f.as(f.principal(f.owner), () =>
      runWithMailSystemAccess(async () => {
        const accounts = await EmailAccountCollection.create(f.options);
        const account = (await accounts.get({ id: f.ownedId })) as EmailAccount;
        const email = new Email({
          ...f.options,
          tenantId: f.tenantId,
          accountId: f.ownedId,
          providerMessageId: 'm1',
          messageId: '<m1@example.com>',
          subject: 'triage fixture',
        });
        await email.initialize();
        await email.save();
        return { account, email };
      }),
    );

  it('reconstructs account, ACL, provider and local projections on B and stamps the fresh actor', async () => {
    const { account, email } = await seed();
    await f.grant(f.drafter.id, 'triage');
    const server = new FakeMailServer().add('m1');
    let actualExecutor: unknown;
    const client = vi
      .spyOn(EmailAccount.prototype, 'createClient')
      .mockImplementation(async function (this: EmailAccount) {
        expect(this.db).toBe(actualExecutor);
        return server.client as never;
      });
    const initial = f.principal(f.owner);
    const fresh = f.principal(f.drafter, { kind: 'agent' });
    const poolQueries: string[] = [];
    const outcome = await f.as(initial, () =>
      runWithMailAccess(
        {
          options: f.options,
          resolvePrincipal: () => initial,
          aroundTriage: async ({ accountId }, operation) => {
            expect(accountId).toBe(f.ownedId);
            return withEmbeddedWriteTransaction(
              f.db,
              isEmbeddedDatabase(f.db),
              async (tx) => {
                actualExecutor = tx;
                const guard = vi
                  .spyOn(f.db, 'query')
                  .mockImplementation(async (sql) => {
                    poolQueries.push(sql);
                    throw new Error('Triage reached startup pool.');
                  });
                try {
                  return await runWithMailAccess(
                    { options: { db: tx }, resolvePrincipal: () => fresh },
                    operation,
                  );
                } finally {
                  guard.mockRestore();
                }
              },
            );
          },
        },
        () => account.triage({ kind: 'markRead' }, [String(email.id)]),
      ),
    );
    expect(poolQueries).toEqual([]);
    expect(outcome.updated).toEqual([email.id]);
    expect(client).toHaveBeenCalledTimes(1);
    const stored = await f.load(String(email.id));
    expect(stored.isRead).toBe(true);
    expect(stored.handledById).toBe(f.drafter.id);
    expect(stored.handledByKind).toBe('agent');
    expect(server.calls).toHaveLength(1);
  });

  it('runs the fresh host gate only after a queued native lane, with zero provider/write on denial', async () => {
    const { account, email } = await seed();
    const server = new FakeMailServer().add('m1');
    const client = vi
      .spyOn(EmailAccount.prototype, 'createClient')
      .mockResolvedValue(server.client as never);
    let unlock!: () => void, entered!: () => void, reachedChecks!: () => void;
    const locked = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let laneFinished = false,
      allowed = true,
      hookCalls = 0,
      checks = 0;
    const checked = new Promise<void>((resolve) => {
      reachedChecks = resolve;
    });
    const holder = inLane(f.ownedId, async () => {
      entered();
      await new Promise<void>((resolve) => {
        unlock = resolve;
      });
      laneFinished = true;
    });
    await locked;
    const principal = f.principal(f.owner);
    const pending = f.as(principal, () =>
      runWithMailAccess(
        {
          options: f.options,
          resolvePrincipal: () => {
            if (++checks >= 2) reachedChecks();
            return principal;
          },
          aroundTriage: async (_context, operation) => {
            hookCalls++;
            expect(laneFinished).toBe(true);
            if (!allowed) throw new Error('fresh host authority denied');
            return operation();
          },
        },
        () => account.triage({ kind: 'markRead' }, [String(email.id)]),
      ),
    );
    const rejection = expect(pending).rejects.toThrow(
      'fresh host authority denied',
    );
    await checked;
    expect(hookCalls).toBe(0);
    allowed = false;
    unlock();
    await holder;
    await rejection;
    expect(hookCalls).toBe(1);
    expect(client).not.toHaveBeenCalled();
    expect(server.calls).toEqual([]);
    expect((await f.load(String(email.id))).isRead).toBe(false);
  });

  it('rejects omitted, duplicate and late continuations without reacquiring or poisoning the native lane', async () => {
    const { account } = await seed();
    const server = new FakeMailServer();
    const client = vi
      .spyOn(EmailAccount.prototype, 'createClient')
      .mockResolvedValue(server.client as never);
    const principal = f.principal(f.owner);
    let late!: () => Promise<unknown>;
    await f.as(principal, async () => {
      await expect(
        runWithMailAccess(
          {
            options: f.options,
            resolvePrincipal: () => principal,
            aroundTriage: async (_context, operation) => {
              late = operation;
              return undefined as never;
            },
          },
          () => account.triage({ kind: 'markRead' }, ['missing-fixture-id']),
        ),
      ).rejects.toThrow('did not invoke');
      await expect(late()).rejects.toThrow('no longer available');
      expect(client).not.toHaveBeenCalled();
      await expect(
        runWithMailAccess(
          {
            options: f.options,
            resolvePrincipal: () => principal,
            aroundTriage: async (_context, operation) => {
              const first = operation();
              await expect(operation()).rejects.toThrow('no longer available');
              return first;
            },
          },
          () => account.triage({ kind: 'markRead' }, ['missing-fixture-id']),
        ),
      ).rejects.toThrow('exactly once');
      expect(client).toHaveBeenCalledTimes(1);
      const result: MailTriageResult = await account.triage(
        { kind: 'markRead' },
        ['missing-fixture-id'],
      );
      expect(result.updated).toEqual([]);
      expect(client).toHaveBeenCalledTimes(2);
    });
    expect(server.calls).toEqual([]);
  });

  it('detects an unawaited body but keeps the native lane until that body settles', async () => {
    const { account, email } = await seed();
    const server = new FakeMailServer().add('m1');
    let entered!: () => void, unblock!: () => void;
    const reached = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const blocked = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    vi.spyOn(EmailAccount.prototype, 'createClient').mockImplementation(
      async () => {
        entered();
        await blocked;
        return server.client as never;
      },
    );
    const principal = f.principal(f.owner);
    const pending = f.as(principal, () =>
      runWithMailAccess(
        {
          options: f.options,
          resolvePrincipal: () => principal,
          aroundTriage: async (_context, operation) => {
            void operation();
            return undefined as never;
          },
        },
        () => account.triage({ kind: 'markRead' }, [String(email.id)]),
      ),
    );
    const rejected = expect(pending).rejects.toThrow('must await');
    await reached;
    let probeRan = false;
    const probe = inLane(f.ownedId, async () => {
      probeRan = true;
    });
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
    expect(probeRan).toBe(false);
    unblock();
    await rejected;
    await probe;
    expect(probeRan).toBe(true);
    // Misuse is detectable; the already-started external effect is not undone.
    expect(server.calls).toHaveLength(1);
  });
});
