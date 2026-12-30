import type { MobileSessionBootstrap } from '@happyvertical/smrt-mobile-contract';
import type { SecureTokenStore } from './storage.js';

export const MOBILE_CONNECTION_PATH = '/api/mobile/connection';
export const CLOUD_CONNECTION_ID = 'cloud';

/** Public, credential-free document returned by MOBILE_CONNECTION_PATH. */
export interface MobileConnectionDocument {
  serverId: string;
  product: string;
  apiVersion: number;
  capabilities: readonly string[];
}

export interface SavedAppConnection {
  id: string;
  kind: 'cloud' | 'self-hosted' | 'desktop';
  origin?: string;
  serverId?: string;
  desktopPin?: string;
}

/** Private material supplied by the installed platform's paired transport. */
export interface DesktopConnectionPairing {
  pairingId: string;
  /** The desktop public key pin authenticated during successful redemption. */
  pin: string;
}

export interface ConnectedDesktopTransport {
  pair(
    ticket: string,
    deviceName: string,
    signal: AbortSignal,
  ): Promise<DesktopConnectionPairing>;
  /** Use pinned TLS and the paired phone credential. Never follow redirects. */
  request(
    pairing: DesktopConnectionPairing,
    path: string,
    init: RequestInit,
  ): Promise<Response>;
  forget(pairing: DesktopConnectionPairing): Promise<void>;
}

export interface ConnectedOperation {
  path: string;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  capability?: string;
  /** The host enforces Idempotency-Key atomically with the app mutation. */
  idempotent?: true;
}

export interface ConnectedAppOptions {
  product: string;
  apiVersion: number;
  requiredCapabilities?: readonly string[];
  cloud?: { origin: string; serverId?: string };
  store: SecureTokenStore;
  operations: Readonly<Record<string, ConnectedOperation>>;
  /** The host's registered credential exchange for the mobile bearer contract. */
  signInPath?: string;
  desktop?: ConnectedDesktopTransport;
  fetchFn?: typeof fetch;
  /** Use memory-only credentials for development and executable tests. */
  allowTestStorage?: boolean;
  requestTimeoutMs?: number;
}

export type ConnectedAppStatus =
  | 'disconnected'
  | 'checking'
  | 'incompatible'
  | 'offline'
  | 'signed-out'
  | 'connected'
  | 'revoked';

/** Scope private files, view data and explicitly retained pending work to all fields. */
export interface ConnectedActorScope {
  connectionId: string;
  serverId: string;
  userId: string;
  tenantId: string | null;
}

export interface ConnectedAppSnapshot {
  connections: readonly SavedAppConnection[];
  selectedId: string | null;
  status: ConnectedAppStatus;
  scope: ConnectedActorScope | null;
  session: MobileSessionBootstrap | null;
}

/** Serializable retry descriptor. Keep it in app-private, actor-scoped storage. */
export interface PendingConnectedOperation {
  readonly operation: string;
  readonly scope: ConnectedActorScope;
  readonly idempotencyKey: string;
  readonly path: string;
  readonly method: NonNullable<ConnectedOperation['method']>;
  readonly jsonBody?: string;
}

export type ConnectedAppErrorCode =
  | 'offline'
  | 'incompatible'
  | 'revoked'
  | 'signed-out'
  | 'superseded'
  | 'forbidden'
  | 'invalid-response'
  | 'operation-failed';

export class ConnectedAppError extends Error {
  constructor(
    readonly code: ConnectedAppErrorCode,
    readonly status?: number,
  ) {
    super(status === undefined ? code : `${code} (HTTP ${status})`);
    this.name = 'ConnectedAppError';
  }
}

export interface ConnectedRequestOptions {
  query?: URLSearchParams;
  body?: Blob | string;
  contentType?: string;
  scope?: ConnectedActorScope;
  /** A replay key requires the original actor scope and a registered idempotent operation. */
  idempotencyKey?: string;
}

export interface ConnectedAppRuntime {
  snapshot(): ConnectedAppSnapshot;
  subscribe(listener: (snapshot: ConnectedAppSnapshot) => void): () => void;
  probeHost(origin: string): Promise<MobileConnectionDocument>;
  addHost(
    origin: string,
    expectedServerId?: string,
  ): Promise<SavedAppConnection>;
  addDesktop(ticket: string, deviceName: string): Promise<SavedAppConnection>;
  select(id: string): Promise<void>;
  reconnect(): Promise<void>;
  disconnect(): Promise<void>;
  forget(id: string): Promise<void>;
  signIn(body: unknown): Promise<void>;
  signOut(): Promise<void>;
  request(
    operation: string,
    options?: ConnectedRequestOptions,
  ): Promise<Response>;
  invoke<T = unknown>(operation: string, body?: unknown): Promise<T>;
  prepare(operation: string, body?: unknown): PendingConnectedOperation;
  retry<T = unknown>(pending: PendingConnectedOperation): Promise<T>;
}
