import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { OAuthAuthorizationRequest } from '@happyvertical/auth/server';
import type { SmrtOAuthDurableConsentPreview } from '@happyvertical/smrt-users';
import type { DurableAttentionActor } from './contracts.js';
import { accessDenied } from './http.js';

const LIFETIME_MS = 5 * 60 * 1000;
const TICKET_PATTERN = /^([a-f0-9-]{36})\.(\d{13})\.([A-Za-z0-9_-]{43})$/u;

export function createConsentTickets(secret: Buffer, issuer: string) {
  const signature = (
    id: string,
    expiresAt: number,
    request: OAuthAuthorizationRequest,
    actor: DurableAttentionActor,
    approval: SmrtOAuthDurableConsentPreview,
  ) =>
    createHmac('sha256', secret)
      .update(
        JSON.stringify([
          'smrt-durable-attention-consent-v1',
          issuer,
          id,
          expiresAt,
          request.clientId,
          request.redirectUri,
          request.responseType,
          request.scopes,
          request.resource,
          request.state,
          request.codeChallengeMethod,
          request.codeChallenge,
          actor.sessionId,
          actor.subject,
          actor.tenantId,
          approval.subject,
          approval.tenantId,
          approval.membershipId,
          approval.authorityVersion,
          approval.lifetimeSeconds,
        ]),
      )
      .digest('base64url');

  return {
    issue(
      request: OAuthAuthorizationRequest,
      actor: DurableAttentionActor,
      approval: SmrtOAuthDurableConsentPreview,
    ): string {
      const id = randomUUID();
      const expiresAt = Date.now() + LIFETIME_MS;
      return `${id}.${expiresAt}.${signature(id, expiresAt, request, actor, approval)}`;
    },
    verify(
      ticket: string,
      request: OAuthAuthorizationRequest,
      actor: DurableAttentionActor,
      approval: SmrtOAuthDurableConsentPreview,
    ): string {
      const match = TICKET_PATTERN.exec(ticket);
      if (!match) throw accessDenied();
      const [, id, timestamp, mac] = match;
      const expiresAt = Number(timestamp);
      const now = Date.now();
      if (
        expiresAt <= now ||
        expiresAt > now + LIFETIME_MS ||
        !timingSafeEqual(
          Buffer.from(mac),
          Buffer.from(signature(id, expiresAt, request, actor, approval)),
        )
      )
        throw accessDenied();
      return id;
    },
  };
}
