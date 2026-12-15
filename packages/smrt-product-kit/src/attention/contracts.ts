import type { OAuthSigningKey } from '@happyvertical/auth/server';
import type {
  DURABLE_ATTENTION_SCOPE,
  DurableAttentionItem,
} from '@happyvertical/smrt-attention';
import type {
  SmrtOAuthAuthorizationServiceOptions,
  SmrtOAuthDurableConsentPolicy,
} from '@happyvertical/smrt-users';

export const DURABLE_ATTENTION_DISCOVERY_PATH = '/.well-known/attention';

export interface DurableAttentionActor {
  readonly sessionId: string;
  readonly subject: string;
  readonly tenantId: string;
}

export interface DurableAttentionSourceScope {
  readonly tenantId: string;
  readonly subject: string;
  readonly permissions: readonly string[];
}

export interface DurableAttentionSourceRow
  extends Omit<DurableAttentionItem, 'sourceId' | 'href'> {
  readonly tenantId: string;
  readonly subject: string;
}

export interface DurableAttentionSource {
  readonly id: string;
  /** Read pending rows through the product's ACL. Null signals native authorization denial. */
  list(
    scope: DurableAttentionSourceScope,
  ):
    | readonly DurableAttentionSourceRow[]
    | null
    | Promise<readonly DurableAttentionSourceRow[] | null>;
}

export interface DurableAttentionProducerOptions {
  readonly db: NonNullable<SmrtOAuthAuthorizationServiceOptions['db']>;
  readonly origin: string;
  readonly callbackUrl: string;
  readonly clientId: string;
  readonly clientName: string;
  readonly signingKey: OAuthSigningKey;
  /** Stable across app instances. Supply at least 32 bytes of random secret material. */
  readonly consentSecret: string | Uint8Array;
  readonly lifetimeSeconds: number;
  readonly resolveAuthorityVersion: SmrtOAuthDurableConsentPolicy['resolveAuthorityVersion'];
  readonly scopePermissions: Readonly<
    Record<typeof DURABLE_ATTENTION_SCOPE, readonly string[]>
  >;
  readonly sources: readonly DurableAttentionSource[];
  /** Resolve the actor from a verified interactive browser session. */
  authenticate(
    request: Request,
  ): DurableAttentionActor | null | Promise<DurableAttentionActor | null>;
  companyName(tenantId: string): string | null | Promise<string | null>;
  readonly actionPathPrefix?: string;
  /** Enable projectless items and optional metadata after upgrading the consumer and action routes. */
  readonly emitExtendedFeed?: boolean;
}

export interface DurableAttentionConsentView {
  readonly clientName: string;
  readonly companyName: string;
  readonly scope: typeof DURABLE_ATTENTION_SCOPE;
  readonly expiresInSeconds: number;
  readonly ticket: string;
}

export interface DurableAttentionConnection {
  readonly id: string;
  readonly companyId: string;
  readonly companyName: string | null;
  readonly createdAt: string | null;
  readonly expiresAt: string;
  readonly revokedAt: string | null;
}

export interface DurableAttentionConnectionsView {
  readonly connections: readonly DurableAttentionConnection[];
}

export interface DurableAttentionDiscovery {
  readonly version: 2;
  readonly issuer: string;
  readonly clientId: string;
  readonly clientName: string;
  readonly redirectUri: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly revocationEndpoint: string;
  readonly resource: string;
  readonly scope: typeof DURABLE_ATTENTION_SCOPE;
  readonly actionPathPrefix: string;
  readonly codeChallengeMethod: 'S256';
}

export interface DurableAttentionProducer {
  discovery(): DurableAttentionDiscovery;
  feed(request: Request): Promise<Response>;
  /** Return null for requests belonging to the host's ordinary OAuth routes. */
  protocol(request: Request): Promise<Response | null>;
  prepareConsent(request: Request): Promise<Response>;
  submitConsent(request: Request): Promise<Response>;
  listConnections(request: Request): Promise<Response>;
  revokeConnection(request: Request): Promise<Response>;
}
