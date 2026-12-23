import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import '@happyvertical/smrt-secrets';
import { withTenant } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AccountCollection,
  getMessagingProvider,
  MANAGE_MESSAGE_CREDENTIALS_PERMISSION,
  MessagingSettingsService,
  messagingPrincipalFromPermissions,
  NotificationOutboxService,
} from '../index.js';
import { readTelnyxSmsReceipt } from '../providers/telnyx.js';

const sender = '+14165550123';
const recipient = '+14165550124';
const providerMessageId = 'c1f200bf-6f27-4dbe-8b40-ab8c97a9be3b';
const apiKey = 'synthetic-telnyx-fixture';
const text = 'RFQ https://fixture.example.test/reply/bearer-fixture';
const endpoint = 'https://api.telnyx.com/v2/messages';

function providerMessage(overrides: Record<string, unknown> = {}) {
  return Response.json({
    data: {
      id: providerMessageId,
      direction: 'outbound',
      type: 'SMS',
      from: { phone_number: sender },
      to: [{ phone_number: recipient, status: 'delivered' }],
      text,
      errors: [{ code: '40000', detail: text }],
      correlationId: 'untrusted echo',
      ...overrides,
    },
  });
}

describe('Telnyx explicit SMS provider on the installed Messages SDK', () => {
  const fetchFixture = vi.fn<typeof fetch>();
  let tenantId: string;
  let userId: string;
  let db: DatabaseInterface;
  let accountId: string;
  let clock: number;
  const settings = (
    activeTenant = tenantId,
    actingUser = userId,
    canManage = true,
  ) =>
    new MessagingSettingsService({
      db,
      tenantId: activeTenant,
      principal: messagingPrincipalFromPermissions(
        canManage ? [MANAGE_MESSAGE_CREDENTIALS_PERMISSION] : [],
        { tenantId: activeTenant, userId: actingUser },
      ),
      resolvePersonaTenantId: async () => null,
    });
  const accountInput = () => ({
    name: 'Dispatch sender',
    providerId: 'telnyx',
    configuration: { from: sender },
    credentials: { apiKey },
  });
  const outbox = (account = accountId) => {
    const transport = getMessagingProvider('telnyx')?.createSmsTransport?.();
    if (!transport) throw new Error('Telnyx did not register its transport.');
    return new NotificationOutboxService({
      db,
      now: () => new Date(clock),
      retryDelayMs: () => 100,
      linkBaseUrl: 'https://fixture.example.test',
      resolveSenderAccountId: () => null,
      resolveRecipient: () => ({ address: recipient }),
      sms: {
        resolveSenderAccountId: () => account,
        dispatchPolicies: {
          fixture: { authorize: () => true, materialize: () => text },
        },
        transport,
      },
    });
  };
  const input = (sourceRef = 'rfq:fixture:issued') => ({
    tenantId,
    recipientUserId: userId,
    sourceRef,
    requiredDispatchPolicy: 'fixture',
    authorizationRef: 'approval:v1',
  });

  beforeEach(async () => {
    tenantId = crypto.randomUUID();
    userId = crypto.randomUUID();
    clock = Date.now();
    vi.stubEnv('SMRT_SECRET_MASTER_KEY', '07'.repeat(32));
    fetchFixture.mockReset();
    vi.stubGlobal('fetch', fetchFixture);
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    accountId = (
      await settings().saveAccount({ ...accountInput(), ownerUserId: userId })
    ).id;
  });

  afterEach(async () => {
    await db.close?.();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('registers protected SMS without a canonical sender and keeps credentials tenant-bound', async () => {
    const provider = getMessagingProvider('telnyx');
    expect(provider).toMatchObject({ channel: 'sms', available: true });
    expect(provider?.createSender).toBeUndefined();
    expect(provider?.createSmsTransport).toBeTypeOf('function');
    const view = settings()
      .getProviderDefinitions()
      .find(({ id }) => id === 'telnyx');
    expect(view).toMatchObject({
      configurationFields: [{ id: 'from' }],
      credentialFields: [{ id: 'apiKey', type: 'password' }],
    });
    expect(view).not.toHaveProperty('createSmsTransport');
    const row = await db.get('accounts', { id: accountId });
    expect(row).toMatchObject({
      credential_secret_id: `sms-account-${accountId}`,
    });
    expect(JSON.stringify(row)).not.toContain(apiKey);
    await expect(
      settings(tenantId, crypto.randomUUID()).saveAccount({
        ...accountInput(),
        id: accountId,
      }),
    ).rejects.toThrow();
    await expect(
      settings(crypto.randomUUID(), userId).saveAccount({
        ...accountInput(),
        id: accountId,
      }),
    ).rejects.toThrow();
    await expect(
      settings(tenantId, userId, false).saveAccount(accountInput()),
    ).rejects.toThrow();
    await expect(
      outbox(crypto.randomUUID()).enqueueSms(input()),
    ).rejects.toMatchObject({ reason: 'sender' });
    expect(fetchFixture).not.toHaveBeenCalled();
  });

  it('projects accepted and verified terminal readback without trusting returned echo or body', async () => {
    const service = outbox();
    const { delivery } = await service.enqueueSms(input());
    fetchFixture.mockResolvedValueOnce(providerMessage());
    expect(await service.dispatchDue()).toMatchObject({
      outcomes: [{ outcome: 'accepted' }],
    });
    const [sendUrl, init] = fetchFixture.mock.calls[0] ?? [];
    expect(sendUrl).toBe(endpoint);
    expect(JSON.parse(String(init?.body))).toEqual({
      from: sender,
      to: recipient,
      text,
      type: 'SMS',
    });
    expect(new Headers(init?.headers).get('authorization')).toBe(
      `Bearer ${apiKey}`,
    );
    expect(new Headers(init?.headers).get('idempotency-key')).toMatch(
      /^[a-f0-9-]{36}$/,
    );
    const deliveryId = delivery.id as string;
    const read = () =>
      withTenant({ tenantId }, () =>
        readTelnyxSmsReceipt({ db, tenantId, deliveryId }),
      );
    expect(await readTelnyxSmsReceipt({ db, tenantId, deliveryId })).toBeNull();
    expect(
      await withTenant({ tenantId: crypto.randomUUID() }, () =>
        readTelnyxSmsReceipt({ db, tenantId, deliveryId }),
      ),
    ).toBeNull();
    expect(fetchFixture).toHaveBeenCalledTimes(1);
    for (const response of [
      providerMessage({ id: crypto.randomUUID() }),
      providerMessage({ from: { phone_number: recipient } }),
      providerMessage({ to: [{ phone_number: sender, status: 'delivered' }] }),
      providerMessage({
        to: [{ phone_number: recipient, status: 'delivery_unconfirmed' }],
      }),
    ]) {
      fetchFixture.mockResolvedValueOnce(response);
      expect(await read()).toBeNull();
    }
    fetchFixture.mockResolvedValueOnce(
      providerMessage({ to: [{ phone_number: recipient, status: 'sent' }] }),
    );
    expect(await read()).toEqual({
      tenantId,
      accountId,
      providerMessageId,
      status: 'accepted',
    });
    fetchFixture.mockResolvedValueOnce(providerMessage());
    const receipt = await read();
    expect(receipt).toEqual({
      tenantId,
      accountId,
      providerMessageId,
      status: 'delivered',
    });
    expect(fetchFixture.mock.lastCall?.[0]).toBe(
      `${endpoint}/${providerMessageId}`,
    );
    if (!receipt) throw new Error('Expected verified receipt.');
    expect(await service.applySmsReceipt(receipt)).toBe(true);
    const stored = await db.get('notification_deliveries', { id: deliveryId });
    expect(stored).toMatchObject({
      status: 'delivered',
      sms_provider_message_id: providerMessageId,
      delivered_at: expect.anything(),
    });
    expect(JSON.stringify(stored)).not.toContain('bearer-fixture');
  });

  it('maps provider blocking and honours Retry-After without persisting provider diagnostics', async () => {
    const service = outbox();
    const blocked = await service.enqueueSms(input('blocked'));
    fetchFixture.mockResolvedValueOnce(
      Response.json(
        { errors: [{ code: '40300', detail: text }] },
        { status: 403 },
      ),
    );
    expect(await service.dispatchDue()).toMatchObject({
      outcomes: [{ outcome: 'failed' }],
    });
    const stored = await db.get('notification_deliveries', {
      id: blocked.delivery.id,
    });
    expect(stored).toMatchObject({
      last_error: 'The SMS provider blocked the recipient.',
    });
    expect(JSON.stringify(stored)).not.toContain('bearer-fixture');

    await service.enqueueSms(input('throttled'));
    fetchFixture.mockResolvedValueOnce(
      Response.json({}, { status: 429, headers: { 'Retry-After': '60' } }),
    );
    expect(await service.dispatchDue()).toMatchObject({
      outcomes: [{ outcome: 'retry-scheduled' }],
    });
    clock += 59_000;
    expect(await service.dispatchDue()).toMatchObject({ leased: 0 });
    clock += 1_000;
    fetchFixture.mockResolvedValueOnce(providerMessage());
    expect(await service.dispatchDue()).toMatchObject({
      outcomes: [{ outcome: 'accepted' }],
    });
    expect(fetchFixture).toHaveBeenCalledTimes(3);
  });

  it('replays the same bytes and key after a lost acknowledgement with the same credential', async () => {
    const service = outbox();
    await service.enqueueSms(input());
    fetchFixture
      .mockRejectedValueOnce(new Error(text))
      .mockResolvedValueOnce(providerMessage());
    expect(await service.dispatchDue()).toMatchObject({
      outcomes: [{ outcome: 'accepted' }],
    });
    expect(fetchFixture).toHaveBeenCalledTimes(2);
    expect(fetchFixture.mock.calls[0]?.[1]).toMatchObject({
      body: fetchFixture.mock.calls[1]?.[1]?.body,
    });
    for (const header of ['idempotency-key', 'authorization']) {
      expect(
        new Headers(fetchFixture.mock.calls[0]?.[1]?.headers).get(header),
      ).toBe(new Headers(fetchFixture.mock.calls[1]?.[1]?.headers).get(header));
    }
  });

  it('parks a lost acknowledgement when the account credential changes before replay', async () => {
    const service = outbox();
    const { delivery } = await service.enqueueSms(input());
    fetchFixture.mockImplementationOnce(async () => {
      await settings().saveAccount({
        ...accountInput(),
        id: accountId,
        credentials: { apiKey: 'synthetic-rotated' },
      });
      throw new Error(text);
    });
    expect(await service.dispatchDue()).toMatchObject({
      outcomes: [{ outcome: 'uncertain' }],
    });
    expect(fetchFixture).toHaveBeenCalledTimes(1);
    expect(
      await withTenant({ tenantId }, () =>
        readTelnyxSmsReceipt({
          db,
          tenantId,
          deliveryId: delivery.id as string,
        }),
      ),
    ).toBeNull();
  });

  it('checks the live lease after credential retrieval before starting the SDK request', async () => {
    const service = outbox();
    await service.enqueueSms(input());
    const account = await withTenant({ tenantId }, async () =>
      (await AccountCollection.create({ db })).get(accountId),
    );
    if (!account) throw new Error('Fixture account is missing.');
    const getCredentials = account.constructor.prototype
      .getCredentials as typeof account.getCredentials;
    const credentials = vi
      .spyOn(account.constructor.prototype, 'getCredentials')
      .mockImplementationOnce(async function () {
        clock += 301_000;
        return getCredentials.call(this);
      });
    try {
      await service.dispatchDue();
      expect(fetchFixture).not.toHaveBeenCalled();
    } finally {
      credentials.mockRestore();
    }
  });
});
