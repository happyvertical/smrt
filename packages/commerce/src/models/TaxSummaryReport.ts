/** Materialized tax-summary rows compiled from immutable commerce snapshots. */

import { field, smrt } from '@happyvertical/smrt-core';
import { groupBy, report, SmrtReport } from '@happyvertical/smrt-reports';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import { DocumentTax } from './DocumentTax.js';

export type TaxSummaryReportRowKind =
  | 'component'
  | 'kind'
  | 'reconciliation'
  | 'warning';

@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'tax_summary_reports',
  conflictColumns: [
    'tenant_id',
    'period_from',
    'period_to',
    'currency',
    'row_kind',
    'dimension_key',
  ],
  api: { include: ['list', 'get'] },
  mcp: { include: ['list', 'get'] },
  cli: { include: ['list', 'get'] },
})
@report({ source: DocumentTax, refresh: { manual: true, mode: 'rebuild' } })
export class TaxSummaryReport extends SmrtReport {
  @tenantId()
  tenantId = '';

  /** Inclusive report window, stored as an RFC3339 instant. */
  @field({
    type: 'datetime',
    description: 'The inclusive start of this report period.',
    descriptionKey: 'commerce.fields.taxsummaryreport.periodfrom.description',
  })
  @groupBy('issueDate')
  periodFrom: Date = new Date(0);

  /** Inclusive report window, stored as an RFC3339 instant. */
  @field({
    type: 'datetime',
    description: 'The inclusive end of this report period.',
    descriptionKey: 'commerce.fields.taxsummaryreport.periodto.description',
  })
  @groupBy('issueDate')
  periodTo: Date = new Date(0);

  @field({
    description: 'The currency group; report rows never mix currencies.',
    descriptionKey: 'commerce.fields.taxsummaryreport.currency.description',
  })
  @groupBy('currency')
  currency = '';

  @field({
    description: 'The materialized tax-summary row category.',
    descriptionKey: 'commerce.fields.taxsummaryreport.rowkind.description',
  })
  @groupBy('kind')
  rowKind: TaxSummaryReportRowKind = 'component';

  /** Stable key for replacement and a source drilldown dimension. */
  @field({
    description: 'The stable dimension identity inside this report row.',
    descriptionKey: 'commerce.fields.taxsummaryreport.dimensionkey.description',
  })
  @groupBy('taxCodeId')
  dimensionKey = '';

  @field({
    description: 'Sales, purchase, expense or reconciliation direction.',
    descriptionKey: 'commerce.fields.taxsummaryreport.direction.description',
  })
  @groupBy('documentType')
  direction = '';

  @field({
    nullable: true,
    description: 'Tenant tax component snapshot identity.',
    descriptionKey:
      'commerce.fields.taxsummaryreport.taxcomponentid.description',
  })
  @groupBy('taxComponentId')
  taxComponentId: string | null = null;

  @field({
    nullable: true,
    description: 'Stored tax-code kind snapshot.',
    descriptionKey: 'commerce.fields.taxsummaryreport.taxcodekind.description',
  })
  @groupBy('kind')
  taxCodeKind: string | null = null;

  @field({
    nullable: true,
    description: 'Liability account used for reconciliation.',
    descriptionKey:
      'commerce.fields.taxsummaryreport.liabilityaccountid.description',
  })
  @groupBy('liabilityAccountId')
  liabilityAccountId: string | null = null;

  @field({
    description: 'Stored taxable base in integer minor units.',
    descriptionKey: 'commerce.fields.taxsummaryreport.taxableminor.description',
  })
  @groupBy('taxableMinor')
  taxableMinor = 0;

  @field({
    description:
      'Collected tax or reconciliation tax amount in integer minor units.',
    descriptionKey: 'commerce.fields.taxsummaryreport.taxminor.description',
  })
  @groupBy('taxMinor')
  taxMinor = 0;

  @field({
    type: 'integer',
    nullable: true,
    description:
      'Recoverable tax in integer minor units, or null when incomplete.',
    descriptionKey:
      'commerce.fields.taxsummaryreport.recoverableminor.description',
  })
  @groupBy('recoverableMinor')
  recoverableMinor: number | null = null;

  @field({
    type: 'integer',
    nullable: true,
    description: 'Posted ledger movement in raw commerce minor units.',
    descriptionKey:
      'commerce.fields.taxsummaryreport.ledgermovementminor.description',
  })
  @groupBy('ledgerMovementMinor')
  ledgerMovementMinor: number | null = null;

  @field({
    type: 'integer',
    nullable: true,
    description: 'Collected less recoverable tax in integer minor units.',
    descriptionKey: 'commerce.fields.taxsummaryreport.nettaxminor.description',
  })
  @groupBy('taxMinor')
  netTaxMinor: number | null = null;

  @field({
    type: 'integer',
    nullable: true,
    description: 'Ledger movement minus collected tax.',
    descriptionKey:
      'commerce.fields.taxsummaryreport.differenceminor.description',
  })
  @groupBy('differenceMinor')
  differenceMinor: number | null = null;

  @field({
    description: 'Distinct stored document count.',
    descriptionKey:
      'commerce.fields.taxsummaryreport.documentcount.description',
  })
  @groupBy('documentCount')
  documentCount = 0;

  /** Canonical source classes present when this row was materialized. */
  @field({
    description:
      'Comma-separated source classes used to reproduce this row drilldown.',
    descriptionKey: 'commerce.fields.taxsummaryreport.sourcescopes.description',
  })
  @groupBy('sourceScopes')
  sourceScopes = '';

  @field({
    description: 'Whether this row belongs to a complete tax-summary result.',
    descriptionKey: 'commerce.fields.taxsummaryreport.complete.description',
  })
  @groupBy('complete')
  complete = true;

  @field({
    nullable: true,
    description: 'Incomplete-source warning code.',
    descriptionKey: 'commerce.fields.taxsummaryreport.warningcode.description',
  })
  @groupBy('taxCodeCode')
  warningCode: string | null = null;

  /** Stable source category for an incomplete-source warning drilldown. */
  @field({
    nullable: true,
    description: 'Warning source category.',
    descriptionKey:
      'commerce.fields.taxsummaryreport.warningsourcetype.description',
  })
  @groupBy('warningSourceType')
  warningSourceType: string | null = null;

  /** Stable source identity for an incomplete-source warning drilldown. */
  @field({
    nullable: true,
    description: 'Warning source identity.',
    descriptionKey:
      'commerce.fields.taxsummaryreport.warningsourceid.description',
  })
  @groupBy('warningSourceId')
  warningSourceId: string | null = null;

  @field({
    nullable: true,
    description: 'Operator-facing incomplete-source warning.',
    descriptionKey:
      'commerce.fields.taxsummaryreport.warningmessage.description',
  })
  @groupBy('taxComponentName')
  warningMessage: string | null = null;
}
