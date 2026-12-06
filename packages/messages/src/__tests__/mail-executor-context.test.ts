/** Request-held mail work must never fall back to a startup pool (#5797). */
import {
  ApprovalService,
  approvalPrincipalFromPermissions,
  createApprovalMailSendGate,
} from '@happyvertical/smrt-approvals';
import {
  isEmbeddedDatabase,
  withEmbeddedWriteTransaction,
} from '@happyvertical/smrt-core';
import { describe, expect, it, vi } from 'vitest';
import type { MailAccessConfig } from '../access.js';
import * as mailAccess from '../access.js';
import { MailDraftService } from '../mail-drafts.js';
import { EmailAccount } from '../models/EmailAccount.js';
import { Message } from '../models/Message.js';
import {
  effectiveAgentSendPolicy,
  runWithMailSendApprovals,
} from '../send-approval.js';
import { useMailDraftScopeFixture } from './helpers/mail-draft-scope-fixture.js';

describe('request-held executor provenance (#5797)', () => {
  const f = useMailDraftScopeFixture();

  it('uses the actual caller executor for draft ACL reads instead of the startup pool', async () => {
    const principal = f.principal(f.drafter, { kind: 'agent' });
    const poolQueries: string[] = [];
    let operationError: unknown;
    await f.as(principal, () =>
      withEmbeddedWriteTransaction(
        f.db,
        isEmbeddedDatabase(f.db),
        async (tx) => {
          expect(tx).not.toBe(f.db);
          // Instrument only the original physical pool handle, never the bound
          // executor. Stop wrong-handle I/O before it waits on its own open tx.
          const guard = vi
            .spyOn(f.db, 'query')
            .mockImplementation(async (sql) => {
              poolQueries.push(sql);
              throw new Error('Regression: mail ACL reached the startup pool.');
            });
          try {
            const save = () =>
              new MailDraftService({ db: tx }).save({
                accountId: f.ownedId,
                subject: 'request executor draft',
                textBody: 'synthetic fixture body',
                toAddresses: [{ address: 'fixture@example.com' }],
              });
            // Base 0.74.3 has no scoped API: invoke its actual constructor so
            // the regression is a real wrong-executor trace, not missing-export
            // evidence. Once the API exists this same test uses its contract.
            const scoped = (
              mailAccess as typeof mailAccess & {
                runWithMailAccess?: <T>(
                  config: MailAccessConfig,
                  run: () => T,
                ) => T;
              }
            ).runWithMailAccess;
            if (scoped)
              await scoped(
                { options: { db: tx }, resolvePrincipal: () => principal },
                save,
              );
            else await save();
          } catch (error) {
            operationError = error;
          } finally {
            guard.mockRestore();
          }
        },
      ),
    );
    expect(
      poolQueries,
      'ACL must stay on the caller transaction handle',
    ).toEqual([]);
    expect(operationError).toBeUndefined();
    expect(await f.countBySubject('request executor draft')).toBe(1);
  });

  it('keeps the canonical held-approval request inside an existing framework transaction', async () => {
    const principal = approvalPrincipalFromPermissions([], {
      id: f.drafter.id,
      tenantId: f.tenantId,
      type: 'agent',
    });
    await f.as(f.principal(f.drafter, { kind: 'agent' }), () =>
      withEmbeddedWriteTransaction(
        f.db,
        isEmbeddedDatabase(f.db),
        async (tx) => {
          const service = new ApprovalService({ db: tx });
          const result = await service.requestApproval(principal, {
            kind: 'messages.mail.send',
            subjectId: f.ownedId,
            subjectRevisionHash: 'synthetic-held-revision',
            requestKey: 'request-held-fixture',
          });
          expect(result.outcome).toBe('transitioned');
          expect(result.request?.requestedBy).toBe(f.drafter.id);
        },
      ),
    );
  });

  it('rolls back a scoped agent draft and held approval together without provider calls or pool I/O', async () => {
    await f.grant(f.drafter.id, 'send');
    const principal = f.principal(f.drafter, { kind: 'agent' });
    let approvalId = '';
    const poolQueries: string[] = [];
    await expect(
      f.as(principal, () =>
        withEmbeddedWriteTransaction(
          f.db,
          isEmbeddedDatabase(f.db),
          async (tx) => {
            const guard = vi
              .spyOn(f.db, 'query')
              .mockImplementation(async (sql) => {
                poolQueries.push(sql);
                throw new Error('A scoped held submit reached the pool.');
              });
            try {
              return await mailAccess.runWithMailAccess(
                { options: { db: tx }, resolvePrincipal: () => principal },
                () =>
                  runWithMailSendApprovals(
                    {
                      gate: createApprovalMailSendGate({
                        service: new ApprovalService({ db: tx }),
                      }),
                    },
                    async () => {
                      const service = new MailDraftService({ db: tx });
                      const draft = await service.save({
                        accountId: f.ownedId,
                        subject: 'rollback scoped held draft',
                        textBody: 'synthetic fixture',
                        toAddresses: [{ address: 'fixture@example.com' }],
                      });
                      const held = await service.submit(String(draft.id));
                      expect(held.success).toBe(false);
                      expect(held.pendingApproval?.approvalId).toBeTruthy();
                      approvalId = held.pendingApproval!.approvalId;
                      expect(f.providerSend).not.toHaveBeenCalled();
                      throw new Error('fixture rollback');
                    },
                  ),
              );
            } finally {
              guard.mockRestore();
            }
          },
        ),
      ),
    ).rejects.toThrow('fixture rollback');
    expect(poolQueries).toEqual([]);
    expect(await f.countBySubject('rollback scoped held draft')).toBe(0);
    const reader = approvalPrincipalFromPermissions([], {
      id: f.drafter.id,
      tenantId: f.tenantId,
      type: 'agent',
    });
    const approvals = new ApprovalService({ db: f.db });
    expect(await approvals.getRequest(reader, approvalId)).toBeNull();
    expect(await approvals.listEvents(reader, approvalId)).toEqual([]);
    expect(f.providerSend).not.toHaveBeenCalled();
  });

  it('isolates concurrent and nested principals/policies and restores startup configuration after rejection', async () => {
    const owner = f.principal(f.owner);
    const agent = f.principal(f.drafter, { kind: 'agent' });
    f.setCurrent(owner);
    const account = new EmailAccount({ agentSendPolicy: null });
    const message = new Message();
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    let arrived = 0;
    const run = (
      principal: typeof owner,
      policy: 'auto_send' | 'require_approval',
    ) =>
      mailAccess.runWithMailAccess(
        { options: f.options, resolvePrincipal: () => principal },
        () =>
          runWithMailSendApprovals(
            { resolveAgentSendPolicy: () => policy },
            async () => {
              if (++arrived === 2) release();
              await barrier;
              expect(await mailAccess.resolveMailPrincipal()).toEqual(
                principal,
              );
              expect(
                await effectiveAgentSendPolicy(account, message, principal),
              ).toBe(policy);
              await expect(
                mailAccess.runWithMailAccess({ options: f.options }, () =>
                  runWithMailSendApprovals({}, async () => {
                    expect(await mailAccess.resolveMailPrincipal()).toBeNull();
                    expect(
                      (
                        await mailAccess.decideMailAccess(
                          {
                            id: f.ownedId,
                            tenantId: f.tenantId,
                            ownerUserId: f.owner.id,
                          },
                          'read',
                        )
                      ).allowed,
                    ).toBe(false);
                    expect(
                      await effectiveAgentSendPolicy(account, message, null),
                    ).toBe('require_approval');
                    throw new Error('nested rejection');
                  }),
                ),
              ).rejects.toThrow('nested rejection');
              expect(await mailAccess.resolveMailPrincipal()).toEqual(
                principal,
              );
              expect(
                await effectiveAgentSendPolicy(account, message, principal),
              ).toBe(policy);
            },
          ),
      );
    await Promise.all([
      run(owner, 'auto_send'),
      run(agent, 'require_approval'),
    ]);
    expect(await mailAccess.resolveMailPrincipal()).toEqual(owner);
    expect(await effectiveAgentSendPolicy(account, message, owner)).toBe(
      'require_approval',
    );
    expect(() =>
      mailAccess.runWithMailAccess({ options: f.options }, () => {
        throw new Error('sync rejection');
      }),
    ).toThrow('sync rejection');
    expect(await mailAccess.resolveMailPrincipal()).toEqual(owner);
  });

  it('does not retain scoped databases as global learned policy and fails closed on a closed scoped executor', async () => {
    mailAccess.resetMailAccess();
    await mailAccess.runWithMailAccess({ options: f.options }, async () => {
      mailAccess.learnMailAccessOptions(f.options);
      expect(mailAccess.getEffectiveMailAccessConfig()?.options.db).toBe(f.db);
      await f.db.close?.();
      await expect(mailAccess.deniedMailAccountIds('read')).rejects.toThrow();
    });
    expect(mailAccess.getEffectiveMailAccessConfigs()).toEqual([]);
    expect(await mailAccess.resolveMailPrincipal()).toBeNull();
  });

  for (const denial of ['no grant', 'account ceiling', 'foreign tenant']) {
    it(`refuses a scoped draft with ${denial} and writes no row`, async () => {
      const principal =
        denial === 'no grant'
          ? f.principal(f.stranger, { kind: 'agent' })
          : f.principal(f.drafter, {
              kind: 'agent',
              ...(denial === 'account ceiling'
                ? { accountIds: [] }
                : { tenantId: '10000000-0000-4000-8000-000000000001' }),
            });
      const attempt = f.as(principal, () =>
        withEmbeddedWriteTransaction(f.db, isEmbeddedDatabase(f.db), (tx) =>
          mailAccess.runWithMailAccess(
            { options: { db: tx }, resolvePrincipal: () => principal },
            () =>
              new MailDraftService({ db: tx }).save({
                accountId: f.ownedId,
                subject: `denied ${denial}`,
              }),
          ),
        ),
      );
      await expect(attempt).rejects.toBeInstanceOf(mailAccess.MailAccessError);
      expect(await f.countBySubject(`denied ${denial}`)).toBe(0);
    });
  }
});
