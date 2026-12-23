import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import '@happyvertical/smrt-secrets';
import { withTenant } from '@happyvertical/smrt-tenancy';
import { ConsentRecordService } from '@happyvertical/smrt-users';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getMessagingProvider,
  MANAGE_MESSAGE_CREDENTIALS_PERMISSION,
  MessagingSettingsService,
  messagingPrincipalFromPermissions,
  NotificationOutboxService,
  VerifiedSmsEndpointService,
} from '../index.js';
import { readTelnyxSmsReceipt } from '../providers/telnyx.js';
import { seedVerifiedSmsIdentity } from './helpers/verified-sms-identity.js';

const sender = '+14165550123';
const destination = '+14165550124';
const api = 'https://api.telnyx.com/v2/messages';
const syntheticKey = 'synthetic-telnyx-integration-key';
const evidence = 'synthetic-possession-fixture';
const bearer = 'bearer-integrated-fixture';
const text = `RFQ https://fixture.example.test/respond/${bearer}`;
const version = '2026-12-19';
const sourceRef = 'rfq:integrated-fixture:issued';
const policy = 'integrated-rfq-sms';
const authorizationRef = 'rfq:integrated-fixture:approval-v1';
const scope = 'project:integrated-fixture';
const providerMessageId = 'c1f200bf-6f27-4dbe-8b40-ab8c97a9be3b';

function providerMessage(status: 'sent' | 'delivered', id = providerMessageId) {
  return Response.json({
    data: {
      id,
      direction: 'outbound',
      type: 'SMS',
      from: { phone_number: sender },
      to: [{ phone_number: destination, status }],
      // Deliberately echo sensitive text to verify it is discarded on read.
      text,
      errors: [{ code: 'fixture', detail: text }],
    },
  });
}

describe('verified external supplier consent through protected SMS', () => {
  const fetchFixture = vi.fn<typeof fetch>();
  let db: DatabaseInterface;
  const spies = () => [
    vi.spyOn(console, 'log').mockImplementation(() => {}),
    vi.spyOn(console, 'info').mockImplementation(() => {}),
    vi.spyOn(console, 'warn').mockImplementation(() => {}),
    vi.spyOn(console, 'error').mockImplementation(() => {}),
    vi.spyOn(console, 'debug').mockImplementation(() => {}),
  ];
  let logs: ReturnType<typeof spies>;

  beforeEach(async () => {
    vi.stubEnv('SMRT_SECRET_MASTER_KEY', '07'.repeat(32));
    fetchFixture.mockReset();
    fetchFixture.mockRejectedValue(new Error('Unexpected synthetic HTTP call'));
    vi.stubGlobal('fetch', fetchFixture);
    logs = spies();
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
  });

  afterEach(async () => {
    try {
      await db.close?.();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  async function fixture() {
    const supplier = await seedVerifiedSmsIdentity(db, 'integrated-supplier');
    const buyerTenantId = supplier.buyerTenantId;
    const buyer = await seedVerifiedSmsIdentity(
      db,
      'integrated-buyer',
      buyerTenantId,
    );
    const asSupplier = <T>(run: () => Promise<T>) =>
      withTenant(
        {
          tenantId: supplier.tenantId,
          userId: supplier.userId,
        },
        run,
      );
    const asBuyer = <T>(run: () => Promise<T>) =>
      withTenant(
        {
          tenantId: buyerTenantId,
          userId: buyer.userId,
        },
        run,
      );
    let liveShare = true;

    const endpoints = new VerifiedSmsEndpointService<string>({
      db,
      verify: ({ attempt, evidence: received }) =>
        attempt.tenantId === supplier.tenantId &&
        attempt.userId === supplier.userId &&
        attempt.profileId === supplier.profileId &&
        attempt.channel === 'sms' &&
        attempt.destination === destination &&
        received === `${evidence}:${attempt.revision}`,
      authorizeResolution: (request) =>
        liveShare &&
        request.deliveryTenantId === buyerTenantId &&
        request.tenantId === supplier.tenantId &&
        request.userId === supplier.userId &&
        request.profileId === supplier.profileId,
    });
    const attempt = await asSupplier(() => endpoints.begin({ destination }));
    const verified = await asSupplier(() =>
      endpoints.confirm({
        revision: attempt.revision,
        evidence: `${evidence}:${attempt.revision}`,
      }),
    );

    // The document subject includes the buyer/purpose and exact verified revision.
    // The supplier tenant is the authority tenant for both records.
    const documentId = `buyer:${buyerTenantId}:rfq-sms:${verified.revision}`;
    const consentInput = {
      tenantId: supplier.tenantId,
      userId: supplier.userId,
      documentId,
      version,
      source: 'integration-fixture',
    };
    const record = (value: 'accepted' | 'revoked') =>
      asSupplier(async () => {
        if (!db.transaction)
          throw new Error('Expected caller transaction support.');
        return db.transaction((tx) =>
          ConsentRecordService.create({
            db: tx,
            transaction: 'caller',
          }).recordDocument({
            ...consentInput,
            value,
          }),
        );
      });
    const approvedConsent = await record('accepted');
    if (!approvedConsent.id)
      throw new Error('Missing stored consent identity.');

    const account = await new MessagingSettingsService({
      db,
      tenantId: buyerTenantId,
      principal: messagingPrincipalFromPermissions(
        [MANAGE_MESSAGE_CREDENTIALS_PERMISSION],
        {
          tenantId: buyerTenantId,
          userId: buyer.userId,
        },
      ),
      resolvePersonaTenantId: async () => null,
    }).saveAccount({
      name: 'Integrated buyer dispatch',
      providerId: 'telnyx',
      configuration: { from: sender },
      credentials: { apiKey: syntheticKey },
      ownerUserId: buyer.userId,
    });
    const accountId = account.id;
    const transport = getMessagingProvider('telnyx')?.createSmsTransport?.();
    if (!transport) throw new Error('Missing explicit Telnyx transport.');

    const approvedDestination = () =>
      endpoints.resolve({
        ...supplier.subject,
        deliveryTenantId: buyerTenantId,
        revision: verified.revision,
      });
    const getConsent = () =>
      withTenant({ tenantId: supplier.tenantId }, () =>
        ConsentRecordService.create({
          db,
          transaction: 'caller',
        }).documentAcceptance(consentInput),
      );
    const materialize = vi.fn(async () => text);
    const outbox = new NotificationOutboxService({
      db,
      linkBaseUrl: 'https://fixture.example.test',
      resolveSenderAccountId: () => null,
      resolveRecipient: async (request) => {
        if (
          request.tenantId !== buyerTenantId ||
          request.recipientUserId !== supplier.userId ||
          request.channel !== 'sms'
        )
          return null;
        const endpoint = await approvedDestination();
        return endpoint ? { address: endpoint.destination } : null;
      },
      sms: {
        resolveSenderAccountId: ({ tenantId }) =>
          tenantId === buyerTenantId ? accountId : null,
        dispatchPolicies: {
          [policy]: {
            authorize: async (intent) => {
              if (
                intent.tenantId !== buyerTenantId ||
                intent.recipientUserId !== supplier.userId ||
                intent.accountId !== accountId ||
                intent.sourceRef !== sourceRef ||
                intent.authorizationRef !== authorizationRef ||
                intent.optOutScope !== scope
              )
                return false;
              const resolved = await approvedDestination();
              if (!resolved || resolved.destination !== intent.recipientAddress)
                return false;
              const consent = await getConsent();
              // A later regrant of the same wording must get a fresh approval.
              return (
                consent.accepted && consent.latest?.id === approvedConsent.id
              );
            },
            materialize,
          },
        },
        transport,
      },
    });

    const enqueue = () =>
      asBuyer(() =>
        outbox.enqueueSms({
          tenantId: buyerTenantId,
          recipientUserId: supplier.userId,
          sourceRef,
          requiredDispatchPolicy: policy,
          authorizationRef,
          optOutScope: scope,
        }),
      );
    const dispatch = () => outbox.dispatchDue({ tenantIds: [buyerTenantId] });
    const read = (deliveryId: string) =>
      asBuyer(() =>
        readTelnyxSmsReceipt({ db, tenantId: buyerTenantId, deliveryId }),
      );

    async function assertPrivacy() {
      const persistence = [];
      for (const table of [
        'verified_sms_endpoints',
        'notification_deliveries',
        'messages',
        'users_consent_records',
        '_smrt_changes',
      ]) {
        persistence.push((await db.query(`SELECT * FROM ${table}`)).rows);
      }
      const observed = JSON.stringify([
        persistence,
        logs.map((log) => log.mock.calls),
      ]);
      expect(observed).not.toContain(evidence);
      expect(observed).not.toContain(bearer);
      expect(observed).not.toContain(syntheticKey);
      const supplierInBuyer = await db.query(
        'SELECT id FROM memberships WHERE tenant_id = ? AND user_id = ?',
        buyerTenantId,
        supplier.userId,
      );
      expect(supplierInBuyer.rows).toEqual([]);
    }

    return {
      accountId,
      asSupplier,
      assertPrivacy,
      buyerTenantId,
      dispatch,
      endpoints,
      enqueue,
      materialize,
      outbox,
      read,
      record,
      supplier,
      revokeShare: () => {
        liveShare = false;
      },
    };
  }

  it('uses the verified supplier endpoint and exact consent, then correlates terminal readback', async () => {
    const f = await fixture();
    const { delivery } = await f.enqueue();
    const deliveryId = delivery.id as string;
    expect(delivery).toMatchObject({
      tenantId: f.buyerTenantId,
      accountId: f.accountId,
      recipientUserId: f.supplier.userId,
      recipientAddress: destination,
    });
    expect(fetchFixture).not.toHaveBeenCalled();
    expect(f.materialize).not.toHaveBeenCalled();

    fetchFixture.mockResolvedValueOnce(providerMessage('sent'));
    expect(await f.dispatch()).toMatchObject({
      outcomes: [{ outcome: 'accepted' }],
    });
    const [target, init] = fetchFixture.mock.calls[0] ?? [];
    expect([target, init?.method]).toEqual([api, 'POST']);
    expect(JSON.parse(String(init?.body))).toEqual({
      from: sender,
      to: destination,
      text,
      type: 'SMS',
    });
    expect(new Headers(init?.headers).get('authorization')).toBe(
      `Bearer ${syntheticKey}`,
    );
    expect(new Headers(init?.headers).get('idempotency-key')).toMatch(
      /^[a-f0-9-]{36}$/,
    );
    expect(f.materialize).toHaveBeenCalledTimes(1);

    fetchFixture.mockResolvedValueOnce(
      providerMessage('delivered', crypto.randomUUID()),
    );
    expect(await f.read(deliveryId)).toBeNull();
    expect(
      (await db.get('notification_deliveries', { id: deliveryId }))?.status,
    ).toBe('accepted');

    fetchFixture.mockResolvedValueOnce(providerMessage('delivered'));
    const receipt = await f.read(deliveryId);
    expect(fetchFixture.mock.lastCall?.[0]).toBe(`${api}/${providerMessageId}`);
    expect(receipt).toEqual({
      tenantId: f.buyerTenantId,
      accountId: f.accountId,
      providerMessageId,
      status: 'delivered',
    });
    if (!receipt) throw new Error('Expected a verified receipt.');
    expect(await f.outbox.applySmsReceipt(receipt)).toBe(true);
    expect(await f.outbox.applySmsReceipt(receipt)).toBe(false);
    expect(
      await db.get('notification_deliveries', { id: deliveryId }),
    ).toMatchObject({
      status: 'delivered',
      sms_provider_message_id: providerMessageId,
      delivered_at: expect.anything(),
    });
    await f.assertPrivacy();
  });

  it.each([
    'endpoint revoked',
    'supplier authority lost',
    'share revoked',
  ] as const)('refuses handoff after %s', async (drift) => {
    const f = await fixture();
    const { delivery } = await f.enqueue();
    if (drift === 'endpoint revoked') {
      await f.asSupplier(() => f.endpoints.revoke());
    } else if (drift === 'supplier authority lost') {
      await db.update(
        'memberships',
        {
          user_id: f.supplier.userId,
          tenant_id: f.supplier.tenantId,
        },
        { status: 'inactive' },
      );
    } else {
      f.revokeShare();
    }

    expect(await f.dispatch()).toMatchObject({
      outcomes: [{ outcome: 'cancelled' }],
    });
    expect(fetchFixture).not.toHaveBeenCalled();
    expect(f.materialize).not.toHaveBeenCalled();
    expect(
      (await db.get('notification_deliveries', { id: delivery.id }))?.status,
    ).toBe('cancelled');
    await f.assertPrivacy();
  });

  it('requires fresh approval if consent is revoked or renewed during materialization', async () => {
    const f = await fixture();
    const { delivery } = await f.enqueue();
    f.materialize.mockImplementationOnce(async () => {
      await f.record('revoked');
      await f.record('accepted');
      return text;
    });
    expect(await f.dispatch()).toMatchObject({
      outcomes: [{ outcome: 'cancelled' }],
    });
    expect(f.materialize).toHaveBeenCalledTimes(1);
    expect(fetchFixture).not.toHaveBeenCalled();
    expect(
      (await db.get('notification_deliveries', { id: delivery.id }))?.status,
    ).toBe('cancelled');
    await f.assertPrivacy();
  });
});
