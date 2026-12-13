/** Service-owned persistence for procurement solicitations and sealed responses. */
import {
  field,
  foreignKey,
  SmrtCollection,
  SmrtObject,
  type SmrtSaveOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import type { ProcurementRfqStatus } from '../procurement-rfq-types.js';

const commandWrites = new WeakSet<SmrtObject>();

function assertCommandWrite(record: SmrtObject, refusal: string): void {
  if (!commandWrites.has(record)) throw new Error(refusal);
}

function rejectDeletion(): never {
  throw new Error('Procurement history cannot be deleted');
}

/** @internal Persist one RFQ record from the owning service. */
export async function writeProcurementRecord<T extends SmrtObject>(
  record: T,
): Promise<T> {
  commandWrites.add(record);
  try {
    return await record.save();
  } finally {
    commandWrites.delete(record);
  }
}

/** Tenant procurement request root and current lifecycle revision pointer. */
@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'procurement_rfqs',
  api: false,
  cli: false,
  mcp: false,
  indexes: [
    {
      name: 'procurement_rfqs_create_request',
      columns: ['tenantId', 'createRequestId'],
      unique: true,
    },
  ],
})
export class ProcurementRfqRecord extends SmrtObject {
  static readonly commandWriteContract = {
    owner: 'createProcurementRfq',
    refusal: 'Procurement RFQ writes require their owning commands',
  } as const;

  @tenantId() tenantId = '';
  @field({ type: 'text' }) createRequestId = '';
  @field({ type: 'integer' }) revision = 1;
  @field({ type: 'text' }) status: ProcurementRfqStatus = 'draft';
  @field({ type: 'text' }) issueJson = '';
  @field({ type: 'text' }) awardJson = '';

  override async save(options?: SmrtSaveOptions): Promise<this> {
    assertCommandWrite(this, ProcurementRfqRecord.commandWriteContract.refusal);
    return super.save(options);
  }

  override async delete(): Promise<void> {
    rejectDeletion();
  }
}

/** Append-only solicitation copy, including the ordered requested line terms. */
@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'procurement_rfq_revisions',
  api: false,
  cli: false,
  mcp: false,
  indexes: [
    {
      name: 'procurement_rfq_revisions_number',
      columns: ['tenantId', 'rfqId', 'revision'],
      unique: true,
    },
    {
      name: 'procurement_rfq_revisions_request',
      columns: ['tenantId', 'rfqId', 'requestId'],
      unique: true,
    },
  ],
})
export class ProcurementRfqRevisionRecord extends SmrtObject {
  static readonly commandWriteContract = {
    owner: 'updateProcurementRfq',
    refusal: 'Procurement RFQ revision writes require their owning commands',
  } as const;

  @tenantId() tenantId = '';
  @foreignKey(ProcurementRfqRecord, { onDelete: 'RESTRICT' }) rfqId = '';
  @field({ type: 'integer' }) revision = 1;
  @field({ type: 'text' }) requestId = '';
  @field({ type: 'text' }) author = '';
  @field({ type: 'text' }) draftJson = '';

  override async save(options?: SmrtSaveOptions): Promise<this> {
    assertCommandWrite(
      this,
      ProcurementRfqRevisionRecord.commandWriteContract.refusal,
    );
    return super.save(options);
  }

  override async delete(): Promise<void> {
    rejectDeletion();
  }
}

/** One addressed invitation, its revocation, and its single sealed SupplierQuote. */
@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'procurement_rfq_invitations',
  api: false,
  cli: false,
  mcp: false,
  indexes: [
    {
      name: 'procurement_rfq_invitations_vendor',
      columns: ['tenantId', 'revisionId', 'vendorId'],
      unique: true,
    },
    {
      name: 'procurement_rfq_invitations_quote',
      columns: ['tenantId', 'supplierQuoteId'],
      unique: true,
    },
  ],
})
export class ProcurementRfqInvitationRecord extends SmrtObject {
  static readonly commandWriteContract = {
    owner: 'issueProcurementRfq',
    refusal: 'Procurement RFQ invitation writes require their owning commands',
  } as const;

  @tenantId() tenantId = '';
  @foreignKey(ProcurementRfqRevisionRecord, { onDelete: 'RESTRICT' })
  revisionId = '';
  @foreignKey('Vendor', { onDelete: 'RESTRICT' }) vendorId = '';
  @foreignKey('SupplierQuote', {
    nullable: true,
    validateSubtype: true,
    onDelete: 'RESTRICT',
  })
  supplierQuoteId: string | null = null;
  @field({ type: 'text' }) submissionJson = '';
  @field({ type: 'datetime', nullable: true }) expiresAt: Date | null = null;
  @field({ type: 'datetime', nullable: true }) revokedAt: Date | null = null;
  @field({ type: 'text' }) revokedBy = '';

  override async save(options?: SmrtSaveOptions): Promise<this> {
    assertCommandWrite(
      this,
      ProcurementRfqInvitationRecord.commandWriteContract.refusal,
    );
    return super.save(options);
  }

  override async delete(): Promise<void> {
    rejectDeletion();
  }
}

export class ProcurementRfqCollection extends SmrtCollection<ProcurementRfqRecord> {
  static readonly _itemClass = ProcurementRfqRecord;

  async insert(
    input: Parameters<SmrtCollection<ProcurementRfqRecord>['create']>[0],
  ) {
    return writeProcurementRecord(await this.createUnsaved(input));
  }
}

export class ProcurementRfqRevisionCollection extends SmrtCollection<ProcurementRfqRevisionRecord> {
  static readonly _itemClass = ProcurementRfqRevisionRecord;

  async insert(
    input: Parameters<
      SmrtCollection<ProcurementRfqRevisionRecord>['create']
    >[0],
  ) {
    return writeProcurementRecord(await this.createUnsaved(input));
  }
}

export class ProcurementRfqInvitationCollection extends SmrtCollection<ProcurementRfqInvitationRecord> {
  static readonly _itemClass = ProcurementRfqInvitationRecord;

  async insert(
    input: Parameters<
      SmrtCollection<ProcurementRfqInvitationRecord>['create']
    >[0],
  ) {
    return writeProcurementRecord(await this.createUnsaved(input));
  }
}
