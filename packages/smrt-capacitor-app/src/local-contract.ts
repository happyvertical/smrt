import type { DatabaseInterface } from '@happyvertical/sql';
import type { SmrtSqlitePlugin } from './sqlite.js';

/** A single durable owner and active tenant, established by setup or restore. */
export interface LocalProfileIdentity {
  readonly datasetId: string;
  readonly actorUserId: string;
  readonly tenantId: string;
  readonly ownerName: string;
}

export interface LocalPrivateAssets {
  /** Copy bytes into app-private storage and return a stable key. */
  put(bytes: Uint8Array): Promise<string>;
  read(key: string): Promise<Uint8Array | null>;
  remove(key: string): Promise<boolean>;
}

export interface LocalProfileContext {
  readonly identity: LocalProfileIdentity;
  /** Bind every participating collection/service to this transaction executor. */
  readonly executor: DatabaseInterface;
  readonly assets: LocalPrivateAssets;
}

export interface LocalMigration {
  /** Stable ID. Append changes to the ledger with a new ID. */
  readonly id: string;
  apply(executor: DatabaseInterface): Promise<void>;
}

export type LocalPortableValue =
  | null
  | boolean
  | number
  | string
  | readonly LocalPortableValue[]
  | { readonly [key: string]: LocalPortableValue };

export interface LocalPortableScope {
  readonly identity: LocalProfileIdentity;
  readonly schemaVersion: number;
  readonly assetKeys: ReadonlySet<string>;
}

/** The application owns the portable projection, input validation and row writes. */
export interface LocalPortability {
  export(context: LocalProfileContext): Promise<LocalPortableValue>;
  /** Check shape, tenant/actor scope and asset references before destination writes. */
  validate(data: unknown, scope: LocalPortableScope): void | Promise<void>;
  import(context: LocalProfileContext, data: LocalPortableValue): Promise<void>;
}

export interface LocalProfileOptions {
  /** Stable app identifier recorded in the dataset and its recovery artifacts. */
  application: string;
  profileId: string;
  migrations: readonly LocalMigration[];
  portable: LocalPortability;
  /** Bundled, application-owned starter content. Called only during setup. */
  seed?(context: LocalProfileContext): Promise<void>;
  plugin?: SmrtSqlitePlugin;
}

export type LocalProfileErrorCode =
  | 'occupied'
  | 'not-initialized'
  | 'incompatible'
  | 'invalid-recovery'
  | 'limit-exceeded'
  | 'invalid-owner'
  | 'invalid-passphrase'
  | 'protection-failed'
  | 'corrupt-profile';

export class LocalProfileError extends Error {
  constructor(readonly code: LocalProfileErrorCode) {
    super(`Standalone profile operation failed (${code}).`);
    this.name = 'LocalProfileError';
  }
}

export interface LocalProfile {
  getIdentity(): Promise<LocalProfileIdentity | null>;
  setup(
    ownerName: string,
    initialize?: (context: LocalProfileContext) => Promise<void>,
  ): Promise<LocalProfileIdentity>;
  upgrade(): Promise<void>;
  transaction<T>(
    operation: (context: LocalProfileContext) => Promise<T>,
  ): Promise<T>;
  exportBackup(passphrase: string): Promise<Blob>;
  restoreBackup(
    artifact: Blob,
    passphrase: string,
  ): Promise<LocalProfileIdentity>;
  exportTransfer(passphrase: string): Promise<Blob>;
  importTransfer(
    artifact: Blob,
    passphrase: string,
  ): Promise<LocalProfileIdentity>;
  close(): Promise<void>;
}

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

/** Internal shared validation for local keys and profile identities. */
export function isLocalUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

export function validOwnerName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim() === value &&
    value.length > 0 &&
    value.length <= 120
  );
}

/** Internal shared validation for the identity crossing the recovery boundary. */
export function isLocalIdentity(value: unknown): value is LocalProfileIdentity {
  if (!value || typeof value !== 'object') return false;
  const { datasetId, actorUserId, tenantId, ownerName } =
    value as Partial<LocalProfileIdentity>;
  return (
    isLocalUuid(datasetId) &&
    isLocalUuid(actorUserId) &&
    isLocalUuid(tenantId) &&
    new Set([datasetId, actorUserId, tenantId]).size === 3 &&
    validOwnerName(ownerName)
  );
}
