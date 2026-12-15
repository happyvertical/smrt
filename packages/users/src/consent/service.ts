/**
 * ConsentRecordService: versioned legal acceptance and revocable feature
 * consent on a caller-owned executor (#6006).
 * @packageDocumentation
 */
import { getTenantId, withTenant } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import {
  CONSENT_VALUES_BY_SUBJECT_KIND,
  type ConsentRecord,
  ConsentRecordCollection,
  type ConsentSubjectKind,
  type ConsentValue,
  consentSubjectKey,
} from './models.js';

/** Stable failure codes for consent writes and reads. */
export type ConsentRecordErrorCode =
  | 'CONSENT_INVALID'
  | 'CONSENT_TENANT_MISMATCH';

/** A consent request was malformed or crossed tenants. */
export class ConsentRecordError extends Error {
  constructor(
    readonly code: ConsentRecordErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ConsentRecordError';
  }
}

/** Options for {@link ConsentRecordService.create}. */
export interface ConsentRecordServiceOptions {
  /**
   * The caller's executor: the transaction that creates or joins the account
   * for an append that must commit with it, or the root database for reads.
   * The service never opens, commits or nests a transaction.
   */
  db: DatabaseInterface;
  /** Must be `'caller'`: the host owns the transaction boundary. */
  transaction: 'caller';
}

/** A user's answer to a versioned document. */
export interface DocumentConsentInput {
  /** Trusted tenant id; never taken from a browser. */
  tenantId: string;
  /** Trusted signed-in user id; never taken from a browser. */
  userId: string;
  /** Host-defined document id, for example `terms`. */
  documentId: string;
  /** Server-chosen version of the document shown. */
  version: string;
  /** `accepted` (default), `declined` or `revoked`. */
  value?: Extract<ConsentValue, 'accepted' | 'declined' | 'revoked'>;
  /** Where it was captured, for example `invitation` or `settings`. */
  source: string;
  /** Optional hash of the exact text shown. */
  textHash?: string | null;
}

/** A tenant-level feature choice made by a user. */
export interface FeatureConsentInput {
  tenantId: string;
  /** The user who made the choice for the tenant. */
  userId: string;
  /** Host-defined feature id, for example `ai-marking`. */
  featureId: string;
  /** Server-chosen version of the consent wording shown. */
  version: string;
  /** `granted`, `declined` or `revoked`. */
  value: Extract<ConsentValue, 'granted' | 'declined' | 'revoked'>;
  source: string;
  textHash?: string | null;
}

/** Whether a document answer is current for a given version. */
export interface DocumentAcceptanceStatus {
  /** The latest row for the user and document, or `null` when never answered. */
  latest: ConsentRecord | null;
  /** True only when the latest row is `accepted` for exactly the asked version. */
  accepted: boolean;
}

function chain(cause: unknown): { code?: unknown; message?: unknown }[] {
  const links: { code?: unknown; message?: unknown }[] = [];
  for (
    let next = cause;
    next && typeof next === 'object' && links.length < 5;
    next = (next as { cause?: unknown }).cause
  )
    links.push(next as { code?: unknown; message?: unknown });
  return links;
}

const UNIQUE_CODES = new Set([
  '23505',
  'SQLITE_CONSTRAINT_UNIQUE',
  'SQLITE_CONSTRAINT_PRIMARYKEY',
]);

/** Whether an error is the unique-index refusal of a concurrent sequence append. */
export function isConsentSequenceConflict(cause: unknown): boolean {
  return chain(cause).some(
    (link) =>
      UNIQUE_CODES.has(String(link.code)) ||
      /unique constraint|duplicate key/i.test(String(link.message ?? '')),
  );
}

/**
 * Run a whole host transaction again when two writers appended the same
 * sequence to one subject and the unique index refused the second. Wrap the
 * transaction itself, not the append: the failed transaction rolled back, so
 * each attempt must reopen it and re-read the history (on PostgreSQL a failed
 * statement poisons the transaction, so retrying inside it cannot work).
 * Rethrows anything that is not a sequence conflict, and the last conflict
 * once `attempts` (default 3) are spent.
 */
export async function retryConsentSequenceConflict<T>(
  work: () => Promise<T>,
  attempts = 3,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (cause) {
      if (attempt >= attempts || !isConsentSequenceConflict(cause)) throw cause;
    }
  }
}

function invalid(message: string): never {
  throw new ConsentRecordError('CONSENT_INVALID', message);
}

function required(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim())
    invalid(`${name} is required.`);
  return value.trim();
}

/**
 * Trusted writer and reader of {@link ConsentRecord} rows. Hosts authorize the
 * actor and derive tenant, user, version and source on the server before
 * calling; no argument is read from a request by this service.
 *
 * Appends run on the executor given to {@link ConsentRecordService.create},
 * so they commit or roll back with the host's transaction (for example the one
 * that creates or joins the account). Concurrent appends to one
 * `(tenant, subject)` are serialised by a unique index on the sequence; wrap
 * the host transaction in {@link retryConsentSequenceConflict}.
 */
export class ConsentRecordService {
  private constructor(private readonly db: DatabaseInterface) {}

  /** Bind a caller-owned executor; the service never nests a transaction. */
  static create(options: ConsentRecordServiceOptions): ConsentRecordService {
    if (!options?.db || options.transaction !== 'caller')
      throw new Error('Consent records require a caller-owned executor');
    return new ConsentRecordService(options.db);
  }

  private scope<T>(tenantId: string, run: () => Promise<T>): Promise<T> {
    const active = getTenantId();
    if (active && active !== tenantId)
      throw new ConsentRecordError(
        'CONSENT_TENANT_MISMATCH',
        'Tenant differs from the active tenant.',
      );
    return withTenant({ tenantId }, run);
  }

  private collection(): Promise<ConsentRecordCollection> {
    return ConsentRecordCollection.create({ db: this.db });
  }

  private async rows(tenantId: string, subjectKey: string) {
    return (
      await (await this.collection()).list({ where: { tenantId, subjectKey } })
    ).sort((a, b) => a.sequence - b.sequence);
  }

  private async append(input: {
    tenantId: string;
    userId: string;
    subjectKind: ConsentSubjectKind;
    subjectId: string;
    version: string;
    value: ConsentValue;
    source: string;
    textHash?: string | null;
  }): Promise<ConsentRecord> {
    const tenantId = required(input.tenantId, 'tenantId');
    const userId = required(input.userId, 'userId');
    const subjectId = required(input.subjectId, 'subjectId');
    const version = required(input.version, 'version');
    const source = required(input.source, 'source');
    if (
      !CONSENT_VALUES_BY_SUBJECT_KIND[input.subjectKind]?.includes(input.value)
    )
      invalid(`Value ${String(input.value)} is not valid for this subject.`);
    const textHash =
      input.textHash == null ? null : required(input.textHash, 'textHash');
    const subjectKey = consentSubjectKey({
      subjectKind: input.subjectKind,
      subjectId,
      userId,
    });
    return this.scope(tenantId, async () => {
      const collection = await this.collection();
      const prior = await this.rows(tenantId, subjectKey);
      return collection.create({
        tenantId,
        userId,
        subjectKind: input.subjectKind,
        subjectId,
        subjectKey,
        version,
        textHash,
        value: input.value,
        source,
        recordedAt: new Date(),
        sequence: (prior.at(-1)?.sequence ?? 0) + 1,
      });
    });
  }

  /** Append a user's answer to a versioned document. */
  recordDocument(input: DocumentConsentInput): Promise<ConsentRecord> {
    return this.append({
      ...input,
      subjectKind: 'document',
      subjectId: input.documentId,
      value: input.value ?? 'accepted',
    });
  }

  /** Append a tenant feature grant, decline or revocation. */
  recordFeature(input: FeatureConsentInput): Promise<ConsentRecord> {
    return this.append({
      ...input,
      subjectKind: 'feature',
      subjectId: input.featureId,
    });
  }

  /**
   * Append several document answers in order on the same executor, for the
   * acceptance form that records terms, privacy and guardian consent together.
   */
  async recordDocuments(
    inputs: readonly DocumentConsentInput[],
  ): Promise<ConsentRecord[]> {
    const records: ConsentRecord[] = [];
    for (const input of inputs) records.push(await this.recordDocument(input));
    return records;
  }

  /** The latest row for one user and document, or `null` when never answered. */
  async latestForDocument(input: {
    tenantId: string;
    userId: string;
    documentId: string;
  }): Promise<ConsentRecord | null> {
    const tenantId = required(input.tenantId, 'tenantId');
    const userId = required(input.userId, 'userId');
    const subjectId = required(input.documentId, 'documentId');
    return this.scope(
      tenantId,
      async () =>
        (
          await this.rows(
            tenantId,
            consentSubjectKey({ subjectKind: 'document', subjectId, userId }),
          )
        ).at(-1) ?? null,
    );
  }

  /**
   * Whether the user's current answer to a document is acceptance of
   * `version`. A newer version, a decline or a revocation all read as not
   * accepted, which is the re-acceptance gate.
   */
  async documentAcceptance(input: {
    tenantId: string;
    userId: string;
    documentId: string;
    version: string;
  }): Promise<DocumentAcceptanceStatus> {
    const version = required(input.version, 'version');
    const latest = await this.latestForDocument(input);
    return {
      latest,
      accepted: latest?.value === 'accepted' && latest.version === version,
    };
  }

  /** The tenant's current row for a feature, or `null` when never answered. */
  async latestForFeature(input: {
    tenantId: string;
    featureId: string;
  }): Promise<ConsentRecord | null> {
    const tenantId = required(input.tenantId, 'tenantId');
    const subjectId = required(input.featureId, 'featureId');
    return this.scope(
      tenantId,
      async () =>
        (
          await this.rows(
            tenantId,
            consentSubjectKey({
              subjectKind: 'feature',
              subjectId,
              userId: '',
            }),
          )
        ).at(-1) ?? null,
    );
  }

  /** Whether the tenant's current choice for a feature is `granted`. */
  async isFeatureGranted(input: {
    tenantId: string;
    featureId: string;
  }): Promise<boolean> {
    return (await this.latestForFeature(input))?.value === 'granted';
  }

  /** Every row for a document and user, oldest first. */
  async documentHistory(input: {
    tenantId: string;
    userId: string;
    documentId: string;
  }): Promise<ConsentRecord[]> {
    const tenantId = required(input.tenantId, 'tenantId');
    const userId = required(input.userId, 'userId');
    const subjectId = required(input.documentId, 'documentId');
    return this.scope(tenantId, () =>
      this.rows(
        tenantId,
        consentSubjectKey({ subjectKind: 'document', subjectId, userId }),
      ),
    );
  }

  /** Every row for a tenant feature, oldest first. */
  async featureHistory(input: {
    tenantId: string;
    featureId: string;
  }): Promise<ConsentRecord[]> {
    const tenantId = required(input.tenantId, 'tenantId');
    const subjectId = required(input.featureId, 'featureId');
    return this.scope(tenantId, () =>
      this.rows(
        tenantId,
        consentSubjectKey({ subjectKind: 'feature', subjectId, userId: '' }),
      ),
    );
  }
}
