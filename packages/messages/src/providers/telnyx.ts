/** Explicit server entry for Telnyx protected SMS and authenticated delivery readback. */
import type { SmsMessageClient } from '@happyvertical/messages';
import type { SmrtClassOptions } from '@happyvertical/smrt-core';
import { AccountCollection } from '../collections/AccountCollection.js';
import { NotificationDeliveryCollection } from '../collections/NotificationDeliveryCollection.js';
import { getCurrentTenant } from '../host.js';
import type { Account } from '../models/Account.js';
import {
  type NotificationSmsOptions,
  type NotificationSmsReceipt,
  type NotificationSmsTransportOutcome,
  type NotificationSmsTransportRequest,
  SMS_DESTINATION,
} from '../notification-sms.js';
import {
  getMessagingProvider,
  registerMessagingProvider,
} from '../providers.js';

const provider = 'telnyx';
const replayWindowMs = 24 * 60 * 60 * 1000;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;

async function readAccount(
  db: SmrtClassOptions['db'],
  tenantId: string,
  accountId: string,
): Promise<Account | null> {
  if (getCurrentTenant()?.tenantId !== tenantId || !uuid.test(accountId))
    return null;
  const account = await (await AccountCollection.create({ db })).get(
    { id: accountId, tenantId },
    { cache: false },
  );
  return account?.tenantId === tenantId &&
    account.providerType === provider &&
    account.channelType === 'sms' &&
    account.credentialSecretId === `sms-account-${accountId}`
    ? account
    : null;
}

async function apiKeyFor(account: Account): Promise<string | null> {
  const apiKey = (await account.getCredentials())?.apiKey;
  return typeof apiKey === 'string' && apiKey ? apiKey : null;
}

async function clientFor(
  account: Account,
  apiKey: string,
): Promise<SmsMessageClient | null> {
  const from = account.getConfiguration().from;
  if (typeof from !== 'string' || !SMS_DESTINATION.test(from)) return null;
  const { getMessageClient } = await import('@happyvertical/messages');
  return getMessageClient({ type: 'sms', provider, from, apiKey });
}

interface LiveAttempt {
  client: SmsMessageClient;
  apiKey: string;
  replayUntil: number;
}

function sendFailure(
  error: unknown,
  replayUntil: number,
): NotificationSmsTransportOutcome {
  const failure = error as { code?: unknown; retryAfter?: unknown } | null;
  switch (failure?.code) {
    case 'CONNECTION_ERROR':
    case 'INVALID_PROVIDER_RESPONSE':
    case 'IDEMPOTENCY_IN_PROGRESS':
      return { status: 'unknown', replayUntil };
    case 'RATE_LIMIT': {
      const seconds = failure.retryAfter;
      return {
        status: 'rejected',
        retryable: true,
        ...(typeof seconds === 'number' &&
        Number.isSafeInteger(seconds * 1000) &&
        seconds >= 0
          ? { retryAfterMs: seconds * 1000 }
          : {}),
      };
    }
    case 'SMS_BLOCKED':
      return {
        status: 'rejected',
        retryable: false,
        reason: 'provider-blocked',
      };
    case 'AUTHENTICATION_ERROR':
    case 'INVALID_MESSAGE':
    case 'SEND_ERROR':
      return { status: 'rejected', retryable: false };
    default:
      return { status: 'unknown' };
  }
}

/**
 * Transport for a trusted NotificationOutboxService. The SDK client for a
 * replay stays scoped to the same frozen in-memory request and credential.
 */
export function createTelnyxSmsTransport(): NotificationSmsOptions['transport'] {
  const attempts = new WeakMap<
    NotificationSmsTransportRequest,
    LiveAttempt | null
  >();
  return {
    async send(request) {
      const snapshot = request.account;
      const tenantId = snapshot.tenantId;
      const id = snapshot.id;
      if (!tenantId || !id) return { status: 'rejected', retryable: false };
      let attempt = attempts.get(request);
      if (attempt === null) return { status: 'unknown' };
      const isReplay = !!attempt;
      attempts.set(request, null);
      try {
        const current = await readAccount(snapshot.db, tenantId, id);
        if (
          !current?.isActive ||
          current.needsReconnect ||
          current.configuration !== snapshot.configuration ||
          current.credentialSecretId !== snapshot.credentialSecretId
        )
          return { status: 'rejected', retryable: false };
        const apiKey = await apiKeyFor(current);
        if (!apiKey || (attempt && attempt.apiKey !== apiKey))
          return { status: 'rejected', retryable: false };
        if (attempt && Date.now() >= attempt.replayUntil)
          return { status: 'unknown' };
        if (!attempt) {
          const client = await clientFor(current, apiKey);
          if (!client) return { status: 'rejected', retryable: false };
          attempt = {
            client,
            apiKey,
            replayUntil: Date.now() + replayWindowMs,
          };
        }
      } catch {
        return { status: 'rejected', retryable: false };
      }

      if (!(await request.isHandoffCurrent()))
        return { status: 'rejected', retryable: false };
      try {
        const result = await attempt.client.send(
          { from: {}, to: [{ address: request.to }], content: request.text },
          { idempotencyKey: request.idempotencyKey },
        );
        return {
          status: 'accepted',
          providerMessageId: result.messageId.toLowerCase(),
        };
      } catch (error) {
        const outcome = sendFailure(error, attempt.replayUntil);
        if (
          outcome.status === 'unknown' &&
          outcome.replayUntil !== undefined &&
          !isReplay
        )
          attempts.set(request, attempt);
        return outcome;
      }
    },
  };
}

/**
 * Read a known Telnyx UUID for a delivery in the active tenant. The SDK checks
 * the configured outbound sender, and SMRT matches the authorized recipient.
 */
export async function readTelnyxSmsReceipt(input: {
  db: SmrtClassOptions['db'];
  tenantId: string;
  deliveryId: string;
}): Promise<NotificationSmsReceipt | null> {
  const { db, tenantId, deliveryId } = input;
  if (getCurrentTenant()?.tenantId !== tenantId || !uuid.test(deliveryId))
    return null;
  const [delivery] = await (
    await NotificationDeliveryCollection.create({ db })
  ).list({
    where: { tenantId, id: deliveryId, channel: 'sms', status: 'accepted' },
    cache: false,
    limit: 1,
  });
  const providerMessageId = delivery?.smsProviderMessageId;
  if (!delivery || !providerMessageId || !uuid.test(providerMessageId))
    return null;
  const accountId = delivery.accountId;
  try {
    const account = await readAccount(db, tenantId, accountId);
    if (!account) return null;
    const apiKey = await apiKeyFor(account);
    const client = apiKey ? await clientFor(account, apiKey) : null;
    if (!client) return null;
    const message = await client.getMessage(providerMessageId);
    if (message.to?.[0]?.address !== delivery.recipientAddress) return null;
    const status = message.deliveryStatus;
    if (status === 'delivered' || status === 'failed')
      return { tenantId, accountId, providerMessageId, status };
    if (status === 'queued' || status === 'sent')
      return { tenantId, accountId, providerMessageId, status: 'accepted' };
  } catch {
    // An unavailable read cannot establish a delivery result.
  }
  return null;
}

/** Enables the Telnyx settings descriptor and protected SMS factory. */
export function ensureTelnyxMessagingProvider(): void {
  const definition = getMessagingProvider(provider);
  if (definition && !definition.createSmsTransport)
    registerMessagingProvider({
      ...definition,
      available: true,
      createSmsTransport: createTelnyxSmsTransport,
    });
}

ensureTelnyxMessagingProvider();
