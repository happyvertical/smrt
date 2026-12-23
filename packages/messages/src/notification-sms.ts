import type { Account } from './models/Account.js';
import { isValidNotificationOptOutScope } from './models/NotificationOptOut.js';

/** A host-approved SMS intent. The host supplies the current destination via resolveRecipient. */
export interface NotificationSmsInput {
  tenantId: string;
  recipientUserId: string;
  sourceRef: string;
  requiredDispatchPolicy: string;
  /** A durable, opaque reference to the approved resource and revision. */
  authorizationRef: string;
  /** Host opt-out scope. Defaults to the all-SMS scope. */
  optOutScope?: string;
  notBefore?: Date;
}

/** Exact intent the trusted host must authorize, including its resolved destination. */
export interface NotificationSmsAuthorization {
  readonly tenantId: string;
  readonly recipientUserId: string;
  readonly sourceRef: string;
  readonly accountId: string;
  readonly recipientAddress: string;
  readonly authorizationRef: string;
  readonly optOutScope: string;
}

export interface NotificationSmsPolicy {
  /** Check current approval, recipient relationship and consent. Checked again before send and replay. */
  authorize(request: NotificationSmsAuthorization): boolean | Promise<boolean>;
  /** Render the sensitive text inside the live lease, after checking authorization. */
  materialize(request: NotificationSmsAuthorization): string | Promise<string>;
}

export interface NotificationSmsTransportRequest {
  readonly account: Account;
  readonly to: string;
  readonly text: string;
  /** A fresh UUID per handoff attempt, reused for an authorized in-lease replay. */
  readonly idempotencyKey: string;
  /** Only forward when the provider can echo it through an authenticated receipt. */
  readonly correlationId: string;
  /** Check the live lease and current consent after transport preparation, before sending. */
  readonly isHandoffCurrent: () => Promise<boolean>;
}

export type NotificationSmsTransportOutcome =
  | { status: 'accepted'; providerMessageId: string }
  | {
      status: 'rejected';
      retryable: boolean;
      /** Minimum retry delay requested by the provider. */
      retryAfterMs?: number;
      /** A definitive provider block, such as a provider-level opt-out. */
      reason?: 'provider-blocked';
    }
  | {
      status: 'unknown';
      /**
       * UTC millisecond deadline through which this exact request and key are
       * guaranteed to replay safely. Omit without a proven upstream guarantee.
       */
      replayUntil?: number;
    };

export interface NotificationSmsOptions {
  /** Resolve an explicit deployment-owned SMS sender Account in this tenant. */
  resolveSenderAccountId(request: {
    tenantId: string;
  }): string | null | Promise<string | null>;
  dispatchPolicies: Readonly<Record<string, NotificationSmsPolicy>>;
  transport: {
    send(
      request: NotificationSmsTransportRequest,
    ): Promise<NotificationSmsTransportOutcome>;
  };
}

/** Verified provider evidence plus its mapped, trusted SMRT tenant and Account context. */
export interface NotificationSmsReceipt {
  tenantId: string;
  accountId: string;
  providerMessageId: string;
  correlationId?: string;
  status: 'accepted' | 'delivered' | 'failed';
}

/** Service-only model transition option. This symbol is outside the public entry points. */
export const smsTransition = Symbol('NotificationOutboxService SMS transition');

export const SMS_DESTINATION = /^\+[1-9]\d{1,14}$/u;
export const SMS_OPAQUE_REF = /^[a-zA-Z0-9._:-]{1,200}$/u;

export function readNotificationSmsBinding(value: unknown) {
  let binding: unknown = value;
  if (typeof value === 'string') {
    try {
      binding = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (
    !binding ||
    typeof binding !== 'object' ||
    Object.keys(binding).length !== 2
  )
    return null;
  const { authorizationRef, optOutScope } = binding as Record<string, unknown>;
  if (
    typeof authorizationRef !== 'string' ||
    !SMS_OPAQUE_REF.test(authorizationRef) ||
    !isValidNotificationOptOutScope(optOutScope)
  )
    return null;
  return { authorizationRef, optOutScope };
}
