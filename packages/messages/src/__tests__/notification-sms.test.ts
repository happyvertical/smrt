import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import { withTenant } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  Account,
  messagingPrincipalFromPermissions,
  NotificationOptOutService,
  type NotificationOutboxOptions,
  NotificationOutboxService,
  type NotificationSmsInput,
  type NotificationSmsTransportOutcome,
  type NotificationSmsTransportRequest,
  SEND_MESSAGES_PERMISSION,
} from '../index.js';

const TEXT =
  'Quote request: https://fixture.example.test/respond/bearer-fixture';
const DESTINATION = '+14165550123';
const POLICY = 'fixture.sms';
const SCOPE = 'project:fixture';

describe('protected SMS outbox', () => {
  let db: DatabaseInterface;
  let tenantId: string;
  let otherTenant: string;
  let recipientUserId: string;
  let sender: Account;
  let otherSender: Account;
  let time: number;
  let address: string;
  let allowed: boolean;
  const send =
    vi.fn<
      (
        request: NotificationSmsTransportRequest,
      ) => Promise<NotificationSmsTransportOutcome>
    >();
  const materialize = vi.fn<() => string | Promise<string>>();
  const accepted = {
    status: 'accepted',
    providerMessageId: 'fixture-message-1',
  } as const;
  const optOut = () => new NotificationOptOutService({ db });

  async function createAccount(tenantId: string, ownerUserId?: string) {
    return withTenant({ tenantId }, async () => {
      const account = new Account({
        db,
        tenantId,
        ownerUserId,
        name: 'Capture fixture',
        channelType: 'sms',
        providerType: 'capture-fixture',
      });
      await account.initialize();
      await account.save();
      return account;
    });
  }

  function service(overrides: Partial<NotificationOutboxOptions> = {}) {
    return new NotificationOutboxService({
      db,
      linkBaseUrl: 'https://fixture.example.test',
      resolveRecipient: (request) =>
        request.tenantId === tenantId &&
        request.recipientUserId === recipientUserId &&
        request.channel === 'sms'
          ? { address }
          : null,
      resolveSenderAccountId: () => null,
      leaseMs: 1_000,
      retryDelayMs: () => 100,
      maxAttempts: 2,
      now: () => new Date(time),
      sms: {
        resolveSenderAccountId: () => sender.id ?? null,
        dispatchPolicies: {
          [POLICY]: { authorize: () => allowed, materialize },
        },
        transport: { send },
      },
      ...overrides,
    });
  }

  function input(
    overrides: Partial<NotificationSmsInput> = {},
  ): NotificationSmsInput {
    return {
      tenantId,
      recipientUserId,
      sourceRef: 'rfq:fixture:approved',
      requiredDispatchPolicy: POLICY,
      authorizationRef: 'rfq:v1:approval',
      optOutScope: SCOPE,
      ...overrides,
    };
  }

  function receipt(status: 'accepted' | 'delivered' | 'failed' = 'delivered') {
    return {
      tenantId,
      accountId: sender.id as string,
      providerMessageId: accepted.providerMessageId,
      status,
    };
  }

  const preference = () => ({
    tenantId,
    recipientUserId,
    channel: 'sms' as const,
    scope: SCOPE,
  });

  beforeEach(async () => {
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    tenantId = crypto.randomUUID();
    otherTenant = crypto.randomUUID();
    recipientUserId = crypto.randomUUID();
    sender = await createAccount(tenantId);
    otherSender = await createAccount(tenantId);
    time = Date.parse('2026-12-19T12:00:00Z');
    address = DESTINATION;
    allowed = true;
    send.mockReset().mockResolvedValue(accepted);
    materialize.mockReset().mockReturnValue(TEXT);
  });

  afterEach(async () => {
    await db.close?.();
  });

  it('deduplicates concurrent protected intents and rejects changed approval, scope or destination', async () => {
    const outbox = service();
    const enqueued = await Promise.all([
      outbox.enqueueSms(input()),
      outbox.enqueueSms(input()),
    ]);
    expect(enqueued.map((result) => result.created).sort()).toEqual([
      false,
      true,
    ]);
    expect(enqueued[0]?.delivery.id).toBe(enqueued[1]?.delivery.id);
    for (const drift of [
      { authorizationRef: 'rfq:v2:approval' },
      { optOutScope: '*' },
    ])
      await expect(outbox.enqueueSms(input(drift))).rejects.toThrow(
        'different intent',
      );
    address = '+14165550124';
    await expect(outbox.enqueueSms(input())).rejects.toThrow(
      'different intent',
    );
    expect(materialize).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('requires a current host authorization and an exact tenant/sender grant', async () => {
    const ownerUserId = crypto.randomUUID();
    sender = await createAccount(tenantId, ownerUserId);
    const principal = (userId: string, activeTenant = tenantId) =>
      messagingPrincipalFromPermissions([SEND_MESSAGES_PERMISSION], {
        userId,
        tenantId: activeTenant,
      });
    await expect(
      service({ principal: principal(recipientUserId) }).enqueueSms(input()),
    ).rejects.toMatchObject({ reason: 'permission' });
    await expect(
      service({ principal: principal(ownerUserId, otherTenant) }).enqueueSms(
        input(),
      ),
    ).rejects.toMatchObject({ reason: 'permission' });
    const owned = service({ principal: principal(ownerUserId) });
    const { delivery } = await owned.enqueueSms(input());
    expect(
      await service({ principal: principal(recipientUserId) }).dispatchDue(),
    ).toMatchObject({
      leased: 0,
      outcomes: [{ outcome: 'blocked' }],
    });
    allowed = false;
    expect(await owned.dispatchDue()).toMatchObject({
      leased: 1,
      outcomes: [{ deliveryId: delivery.id, outcome: 'cancelled' }],
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('rechecks the sending Account and destination after rendering', async () => {
    const ownerUserId = crypto.randomUUID();
    sender = await createAccount(tenantId, ownerUserId);
    const outbox = service({
      principal: messagingPrincipalFromPermissions([SEND_MESSAGES_PERMISSION], {
        userId: ownerUserId,
        tenantId,
      }),
    });
    await outbox.enqueueSms(input());
    materialize.mockImplementationOnce(async () => {
      await db.update(
        'accounts',
        { id: sender.id },
        { owner_user_id: crypto.randomUUID() },
      );
      return TEXT;
    });
    expect(await outbox.dispatchDue()).toMatchObject({
      outcomes: [{ outcome: 'cancelled' }],
    });

    sender = otherSender;
    await outbox.enqueueSms(input({ sourceRef: 'changed-destination' }));
    materialize.mockImplementationOnce(() => {
      address = '+14165550124';
      return TEXT;
    });
    expect(await outbox.dispatchDue()).toMatchObject({
      outcomes: [{ outcome: 'cancelled' }],
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('checks the public SMS opt-out ledger at enqueue, handoff and replay', async () => {
    const outbox = service();
    await optOut().optOut({ ...preference(), channel: 'email' });
    const { delivery } = await outbox.enqueueSms(input());
    expect(delivery.status).toBe('pending');
    await optOut().optOut({ ...preference(), scope: '*' });
    expect(await outbox.dispatchDue()).toMatchObject({
      outcomes: [{ outcome: 'cancelled' }],
    });
    expect(
      (await outbox.enqueueSms(input({ sourceRef: 'already-suppressed' })))
        .delivery.status,
    ).toBe('cancelled');
    expect(send).not.toHaveBeenCalled();

    await optOut().optIn({ ...preference(), scope: '*' });
    await outbox.enqueueSms(input({ sourceRef: 'suppressed-during-handoff' }));
    send.mockImplementationOnce(async () => {
      await optOut().optOut(preference());
      return { status: 'unknown', replayUntil: time + 500 };
    });
    expect(await outbox.dispatchDue()).toMatchObject({
      outcomes: [{ outcome: 'uncertain' }],
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('replays identical bytes and key once within the live lease and then records acceptance separately', async () => {
    const outbox = service();
    const { delivery } = await outbox.enqueueSms(input());
    send.mockResolvedValueOnce({ status: 'unknown', replayUntil: time + 500 });
    const reports = await Promise.all([
      outbox.dispatchDue(),
      outbox.dispatchDue(),
    ]);
    expect(reports.reduce((count, report) => count + report.leased, 0)).toBe(1);
    expect(reports.flatMap((report) => report.outcomes)).toMatchObject([
      { outcome: 'accepted' },
    ]);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0]?.[0]).toBe(send.mock.calls[1]?.[0]);
    expect(send.mock.calls[0]?.[0]).toMatchObject({
      to: DESTINATION,
      text: TEXT,
    });
    const acceptedRow = await db.get('notification_deliveries', {
      id: delivery.id,
    });
    expect(acceptedRow).toMatchObject({
      status: 'accepted',
      delivered_at: null,
      sms_accepted_at: expect.anything(),
      sms_provider_message_id: accepted.providerMessageId,
      message_id: null,
      text_body: '',
      href: '',
      subject: '',
    });
    expect(JSON.stringify(acceptedRow)).not.toContain('bearer-fixture');
    expect((await db.query('SELECT id FROM messages')).rows).toHaveLength(0);

    expect(
      await outbox.applySmsReceipt({
        ...receipt(),
        accountId: otherSender.id as string,
      }),
    ).toBe(false);
    expect(
      await outbox.applySmsReceipt({ ...receipt(), tenantId: otherTenant }),
    ).toBe(false);
    expect(
      await outbox.applySmsReceipt({
        ...receipt(),
        providerMessageId: 'another',
      }),
    ).toBe(false);
    expect(await outbox.applySmsReceipt(receipt('accepted'))).toBe(false);
    time += 10;
    expect(await outbox.applySmsReceipt(receipt())).toBe(true);
    expect(await outbox.applySmsReceipt(receipt())).toBe(false);
    expect(await outbox.applySmsReceipt(receipt('failed'))).toBe(false);
    expect(await outbox.applySmsReceipt(receipt('accepted'))).toBe(false);
    expect(
      await db.get('notification_deliveries', { id: delivery.id }),
    ).toMatchObject({
      status: 'delivered',
      delivered_at: expect.anything(),
      sms_accepted_at: acceptedRow?.sms_accepted_at,
    });
  });

  it('uses authenticated exact-attempt correlation for receipts before acknowledgment', async () => {
    const outbox = service();
    const { delivery } = await outbox.enqueueSms(input());
    send.mockImplementationOnce(async ({ correlationId }) => {
      expect(await outbox.applySmsReceipt(receipt())).toBe(false);
      expect(
        await outbox.applySmsReceipt({
          ...receipt(),
          correlationId,
          accountId: otherSender.id as string,
        }),
      ).toBe(false);
      expect(
        await outbox.applySmsReceipt({
          ...receipt(),
          correlationId,
          tenantId: otherTenant,
        }),
      ).toBe(false);
      expect(
        await outbox.applySmsReceipt({ ...receipt('failed'), correlationId }),
      ).toBe(true);
      return accepted;
    });
    await outbox.dispatchDue();
    expect(
      await db.get('notification_deliveries', { id: delivery.id }),
    ).toMatchObject({
      status: 'failed',
      sms_provider_message_id: accepted.providerMessageId,
      sms_accepted_at: expect.anything(),
      delivered_at: null,
    });
    expect(await outbox.applySmsReceipt(receipt())).toBe(false);
  });

  it('never resends after lost acknowledgment across an expired lease', async () => {
    const worker = service();
    const { delivery } = await worker.enqueueSms(input());
    const began = Promise.withResolvers<NotificationSmsTransportRequest>();
    const stopped = Promise.withResolvers<NotificationSmsTransportOutcome>();
    send.mockImplementationOnce(async (request) => {
      began.resolve(request);
      return stopped.promise;
    });
    const running = worker.dispatchDue();
    const { correlationId } = await began.promise;
    time += 1_100;
    const restarted = service();
    try {
      expect(await restarted.dispatchDue()).toMatchObject({
        outcomes: [{ outcome: 'uncertain' }],
      });
      expect(await restarted.dispatchDue()).toMatchObject({ leased: 0 });
      expect(
        await restarted.reconcile({
          tenantId,
          deliveryId: delivery.id as string,
          outcome: 'retry',
        }),
      ).toBe(false);
      expect(await restarted.applySmsReceipt(receipt())).toBe(false);
      expect(
        await restarted.applySmsReceipt({ ...receipt(), correlationId }),
      ).toBe(true);
    } finally {
      stopped.resolve(accepted);
      await running;
    }
    expect(send).toHaveBeenCalledTimes(1);
    expect(
      await db.get('notification_deliveries', { id: delivery.id }),
    ).toMatchObject({
      status: 'delivered',
      sms_provider_message_id: accepted.providerMessageId,
    });
  });

  it.each([
    'elapsed',
    'tight-lease',
    'different-text',
    'revoked-approval',
  ] as const)('leaves an ambiguous send uncertain when in-lease replay is unsafe (%s)', async (condition) => {
    const outbox = service();
    await outbox.enqueueSms(input());
    send.mockImplementationOnce(async () => {
      const replayUntil = time + 2_000;
      if (condition === 'elapsed') time = replayUntil + 1;
      if (condition === 'tight-lease') time += 1_001;
      if (condition === 'different-text')
        materialize.mockReturnValue('different response link');
      if (condition === 'revoked-approval') allowed = false;
      return { status: 'unknown', replayUntil };
    });
    expect(await outbox.dispatchDue()).toMatchObject({
      outcomes: [{ outcome: 'uncertain' }],
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('leaves an uncertain first handoff unresolved when the same-key replay is rejected', async () => {
    const outbox = service();
    await outbox.enqueueSms(input());
    send.mockResolvedValueOnce({ status: 'unknown', replayUntil: time + 500 });
    send.mockResolvedValueOnce({ status: 'rejected', retryable: true });
    expect(await outbox.dispatchDue()).toMatchObject({
      outcomes: [{ outcome: 'uncertain' }],
    });
    time += 120_000;
    expect(await outbox.dispatchDue()).toMatchObject({ leased: 0 });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('retries definitive throttling with a new attempt and ignores stale correlation', async () => {
    const outbox = service();
    const { delivery } = await outbox.enqueueSms(input());
    send.mockResolvedValueOnce({ status: 'rejected', retryable: true });
    expect(await outbox.dispatchDue()).toMatchObject({
      outcomes: [{ outcome: 'retry-scheduled' }],
    });
    const staleCorrelation = send.mock.calls[0]?.[0].correlationId;
    expect(staleCorrelation).toBeTruthy();
    time += 100;
    send.mockImplementationOnce(async ({ correlationId }) => {
      expect(correlationId).not.toBe(staleCorrelation);
      expect(
        await outbox.applySmsReceipt({
          ...receipt(),
          correlationId: staleCorrelation,
        }),
      ).toBe(false);
      return { status: 'rejected', retryable: false };
    });
    expect(await outbox.dispatchDue()).toMatchObject({
      outcomes: [{ outcome: 'failed' }],
    });
    expect(
      await db.get('notification_deliveries', { id: delivery.id }),
    ).toMatchObject({
      status: 'failed',
      attempts: 2,
      sms_provider_message_id: null,
    });
  });

  it('parks a thrown provider result using a safe diagnostic and denies principal receipt injection', async () => {
    const outbox = service();
    const { delivery } = await outbox.enqueueSms(input());
    send.mockRejectedValueOnce(new Error(TEXT));
    expect(await outbox.dispatchDue()).toMatchObject({
      outcomes: [{ outcome: 'uncertain' }],
    });
    const stored = await db.get('notification_deliveries', { id: delivery.id });
    expect(stored).toMatchObject({
      last_error: 'The SMS provider did not confirm the outcome.',
    });
    expect(JSON.stringify(stored)).not.toContain('bearer-fixture');
    await expect(
      service({
        principal: messagingPrincipalFromPermissions(
          [SEND_MESSAGES_PERMISSION],
          {
            userId: recipientUserId,
            tenantId,
          },
        ),
      }).applySmsReceipt(receipt()),
    ).rejects.toMatchObject({ reason: 'permission' });
    await expect(
      withTenant({ tenantId }, () =>
        delivery.transition({ status: 'delivered' }),
      ),
    ).rejects.toThrow('require the notification outbox');
  });
});
