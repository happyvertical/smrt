/**
 * Append-only, tenant-scoped consent and acceptance records (#6006).
 * @packageDocumentation
 */
import {
  field,
  SmrtCollection,
  SmrtObject,
  type SmrtSaveOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';

/**
 * What a record is about. A `document` record is one user's answer to a legal
 * document (terms, privacy policy, guardian consent). A `feature` record is a
 * tenant-level, revocable choice (for example AI processing of children's
 * work) made by a user on the tenant's behalf.
 */
export const CONSENT_SUBJECT_KINDS = ['document', 'feature'] as const;
export type ConsentSubjectKind = (typeof CONSENT_SUBJECT_KINDS)[number];

/** What the user answered. `accepted` is for documents, `granted` for features. */
export const CONSENT_VALUES = [
  'accepted',
  'granted',
  'declined',
  'revoked',
] as const;
export type ConsentValue = (typeof CONSENT_VALUES)[number];

/** The values each subject kind may carry. */
export const CONSENT_VALUES_BY_SUBJECT_KIND: Readonly<
  Record<ConsentSubjectKind, readonly ConsentValue[]>
> = {
  document: ['accepted', 'declined', 'revoked'],
  feature: ['granted', 'declined', 'revoked'],
};

/** Upper bound for identifiers, versions, sources and hashes. */
export const CONSENT_FIELD_MAX_LENGTH = 256;

/**
 * Closed to generated REST, CLI and MCP: rows are written only by
 * {@link ConsentRecordService} from trusted host code, never from a request
 * that names its own tenant or user.
 */
const closed = { api: false, cli: false, mcp: false } as const;

/**
 * One immutable fact about what a user agreed to, or a tenant feature choice.
 *
 * The value in force for a subject is the row with the highest `sequence`.
 * Changing a choice appends a row; nothing is updated or deleted. `subjectKey`
 * is derived by the service (`document:<id>:<userId>` or `feature:<id>`) and
 * `(tenantId, subjectKey, sequence)` is unique, so two concurrent appends to
 * one subject cannot both succeed.
 */
@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'users_consent_records',
  sensitive: true,
  indexes: [
    {
      name: 'users_consent_records_sequence_uq',
      columns: ['tenantId', 'subjectKey', 'sequence'],
      unique: true,
    },
    {
      name: 'users_consent_records_subject_idx',
      columns: ['tenantId', 'subjectKind', 'subjectId'],
    },
  ],
  ...closed,
})
export class ConsentRecord extends SmrtObject {
  @tenantId() tenantId = '';
  /** One of {@link CONSENT_SUBJECT_KINDS}. */
  @field({ type: 'text' }) subjectKind: ConsentSubjectKind = 'document';
  /** The document id or feature id, chosen by the host application. */
  @field({ type: 'text' }) subjectId = '';
  /** Derived by the service; the unit that `sequence` counts within. */
  @field({ type: 'text' }) subjectKey = '';
  /** The user who answered. For features, who made the tenant's choice. */
  @field({ type: 'text', indexed: true }) userId = '';
  /** Server-chosen version of the document or consent wording. */
  @field({ type: 'text' }) version = '';
  /** Optional hash of the exact text shown, for evidence. */
  @field({ type: 'text', nullable: true }) textHash: string | null = null;
  /** One of {@link CONSENT_VALUES}, constrained by the subject kind. */
  @field({ type: 'text' }) value: ConsentValue = 'accepted';
  /** Where the answer was captured (`invitation`, `settings`, ...); host-defined. */
  @field({ type: 'text' }) source = '';
  @field({ type: 'datetime' }) recordedAt = new Date();
  /** Monotonic from 1 within `(tenantId, subjectKey)`. */
  @field({ type: 'integer' }) sequence = 1;

  /** Rows are facts; correct a choice by appending another row. */
  override async save(options?: SmrtSaveOptions): Promise<this> {
    if (this.id && (await this.db.get(this.tableName, { id: this.id })))
      throw new Error('Consent records are immutable.');
    assertValidConsentRecord(this);
    this.requireInsertOnSave();
    return super.save(options);
  }

  override async delete(): Promise<void> {
    throw new Error('Consent records cannot be deleted.');
  }
}

function boundedText(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    value.trim() === value &&
    value.length > 0 &&
    value.length <= CONSENT_FIELD_MAX_LENGTH
  );
}

/** The canonical `subjectKey` for a record's subject. */
export function consentSubjectKey(subject: {
  subjectKind: ConsentSubjectKind;
  subjectId: string;
  userId: string;
}): string {
  return subject.subjectKind === 'document'
    ? `document:${subject.subjectId}:${subject.userId}`
    : `feature:${subject.subjectId}`;
}

function assertValidConsentRecord(record: ConsentRecord): void {
  const values = CONSENT_VALUES_BY_SUBJECT_KIND[record.subjectKind];
  if (
    !record.tenantId?.trim() ||
    !values?.includes(record.value) ||
    !boundedText(record.subjectId) ||
    !boundedText(record.userId) ||
    !boundedText(record.version) ||
    !boundedText(record.source) ||
    (record.textHash !== null && !boundedText(record.textHash)) ||
    record.subjectKey !== consentSubjectKey(record) ||
    !Number.isSafeInteger(record.sequence) ||
    record.sequence < 1
  )
    throw new Error('Invalid consent record.');
}

/** Raw storage access only; writes belong to {@link ConsentRecordService}. */
@smrt({ ...closed })
export class ConsentRecordCollection extends SmrtCollection<ConsentRecord> {
  static readonly _itemClass = ConsentRecord;
}
