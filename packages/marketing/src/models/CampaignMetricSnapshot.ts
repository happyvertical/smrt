/** Immutable period performance evidence for a campaign or campaign channel. */

import {
  field,
  foreignKey,
  SmrtObject,
  type SmrtSaveOptions,
  smrt,
} from '@happyvertical/smrt-core';
import {
  getCurrentTenant,
  TenantIsolationError,
  TenantScoped,
  tenantId,
} from '@happyvertical/smrt-tenancy';
import type { CampaignMetricSnapshotOptions } from '../types.js';
import { Campaign } from './Campaign.js';
import { CampaignChannel } from './CampaignChannel.js';

const persistedSnapshotState = new WeakMap<CampaignMetricSnapshot, string>();

@TenantScoped({ mode: 'optional' })
@smrt({
  tableName: 'campaign_metric_snapshots',
  // The ingest API takes an opaque caller key, so it is unique per tenant
  // (#3305 M2): two tenants may file the same key; global (NULL-tenant)
  // evidence stays unique through the null-aware upsert, and in the database
  // through NULLS NOT DISTINCT on PostgreSQL 15+.
  conflictColumns: ['tenant_id', 'dedupe_key'],
  api: { include: ['list', 'get', 'create'] },
  mcp: { include: ['list', 'get', 'create'] },
  cli: { include: ['list', 'get', 'create'] },
})
export class CampaignMetricSnapshot extends SmrtObject {
  @tenantId({ nullable: true })
  tenantId: string | null = null;

  @field({
    description: 'The campaign these results belong to.',
    descriptionKey:
      'marketing.fields.campaignmetricsnapshot.campaignid.description',
  })
  @foreignKey(Campaign, { required: true, requiredFor: 'identity' })
  campaignId: string = '';

  /** Null for campaign rollups; set for channel-scoped evidence. */
  @field({
    description:
      'The channel these results came from. Empty when they cover the whole campaign.',
    descriptionKey:
      'marketing.fields.campaignmetricsnapshot.campaignchannelid.description',
  })
  @foreignKey(CampaignChannel, { nullable: true })
  campaignChannelId: string | null = null;

  @field({
    required: true,
    description: 'The first day of the period these results cover.',
    descriptionKey:
      'marketing.fields.campaignmetricsnapshot.periodstart.description',
  })
  periodStart: Date = new Date();

  @field({
    required: true,
    description: 'The last day of the period these results cover.',
    descriptionKey:
      'marketing.fields.campaignmetricsnapshot.periodend.description',
  })
  periodEnd: Date = new Date();

  @field({
    description: 'What was spent in the period, in cents.',
    descriptionKey:
      'marketing.fields.campaignmetricsnapshot.spendcents.description',
  })
  spendCents: number = 0;

  @field({
    description: 'How many times the campaign was shown.',
    descriptionKey:
      'marketing.fields.campaignmetricsnapshot.impressions.description',
  })
  impressions: number = 0;

  @field({
    description: 'How many times someone clicked through.',
    descriptionKey:
      'marketing.fields.campaignmetricsnapshot.clicks.description',
  })
  clicks: number = 0;

  @field({
    description: 'How many people did what the campaign asked, such as buying.',
    descriptionKey:
      'marketing.fields.campaignmetricsnapshot.conversions.description',
  })
  conversions: number = 0;

  @field({
    description: 'How many new leads came in.',
    descriptionKey: 'marketing.fields.campaignmetricsnapshot.leads.description',
  })
  leads: number = 0;

  @field({
    type: 'integer',
    nullable: true,
    description: 'The sales brought in during the period, in cents, if known.',
    descriptionKey:
      'marketing.fields.campaignmetricsnapshot.revenuecents.description',
  })
  revenueCents: number | null = null;

  /** Ingestion source such as `google_ads`, `meta`, or `rollup_job`. */
  @field({
    required: false,
    description: 'Where these results were reported from.',
    descriptionKey:
      'marketing.fields.campaignmetricsnapshot.source.description',
  })
  source: string = '';

  @field({
    required: true,
    requiredFor: 'idempotency',
    description:
      'The reference this result is filed under, so the same report is never counted twice.',
    descriptionKey:
      'marketing.fields.campaignmetricsnapshot.dedupekey.description',
  })
  dedupeKey: string = '';

  constructor(options: CampaignMetricSnapshotOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.campaignId !== undefined) this.campaignId = options.campaignId;
    if (options.campaignChannelId !== undefined)
      this.campaignChannelId = options.campaignChannelId;
    if (options.periodStart !== undefined)
      this.periodStart =
        CampaignMetricSnapshot.coerceDate(options.periodStart) ??
        new Date(Number.NaN);
    if (options.periodEnd !== undefined)
      this.periodEnd =
        CampaignMetricSnapshot.coerceDate(options.periodEnd) ??
        new Date(Number.NaN);
    if (options.spendCents !== undefined) this.spendCents = options.spendCents;
    if (options.impressions !== undefined)
      this.impressions = options.impressions;
    if (options.clicks !== undefined) this.clicks = options.clicks;
    if (options.conversions !== undefined)
      this.conversions = options.conversions;
    if (options.leads !== undefined) this.leads = options.leads;
    if (options.revenueCents !== undefined)
      this.revenueCents = options.revenueCents;
    if (options.source !== undefined) this.source = options.source;
    if (options.dedupeKey !== undefined) this.dedupeKey = options.dedupeKey;
  }

  override async initialize(): Promise<this> {
    await super.initialize();
    this.periodStart =
      CampaignMetricSnapshot.coerceDate(this.periodStart) ??
      new Date(Number.NaN);
    this.periodEnd =
      CampaignMetricSnapshot.coerceDate(this.periodEnd) ?? new Date(Number.NaN);
    if (this.isPersisted) {
      persistedSnapshotState.set(this, this.serializeState());
    }
    return this;
  }

  override async save(options?: SmrtSaveOptions): Promise<this> {
    this.assertMetrics();
    this.assertOwnerInContext();
    await this.assertChannelMatchesCampaign();
    const captured = persistedSnapshotState.get(this);
    if (captured !== undefined) {
      if (captured !== this.serializeState()) {
        throw new Error(
          `CampaignMetricSnapshot ${this.id ?? '<new>'}: metric snapshots ` +
            'are immutable evidence; ingest a correcting snapshot instead.',
        );
      }
    } else if (this.id && (await this.isSaved())) {
      throw new Error(
        `CampaignMetricSnapshot ${this.id}: refusing to overwrite an existing ` +
          'snapshot from a non-hydrated instance; snapshots are immutable evidence.',
      );
    } else {
      await this.assertCampaignOwnedByOwner();
    }
    if (captured === undefined && this.dedupeKey) {
      try {
        // The key is tenant-local: guard the owner's key, which is this
        // row's tenant or, before the interceptor fills it in, the context's.
        // A system context with no tenant guards the global key.
        const row = await this.db.get(this.tableName, {
          tenant_id: this.ownerTenantId(),
          dedupe_key: this.dedupeKey,
        });
        if (row && row.id !== this.id) {
          throw new Error(
            `CampaignMetricSnapshot (dedupeKey '${this.dedupeKey}'): a ` +
              'snapshot with this dedupe key already exists; use ' +
              'MetricIngestionService for idempotent ingestion.',
          );
        }
      } catch (error) {
        if (
          error instanceof Error &&
          error.message.includes('idempotent ingestion')
        ) {
          throw error;
        }
        // DB not ready / table absent; there is no persisted row to protect.
      }
    }

    const result = (await super.save(options)) as this;
    persistedSnapshotState.set(this, this.serializeState());
    return result;
  }

  override async delete(): Promise<void> {
    throw new Error(
      `CampaignMetricSnapshot ${this.id ?? '<new>'}: metric snapshots are ` +
        'immutable evidence and cannot be deleted.',
    );
  }

  /** This row's owner: its tenant, else (before auto-populate) the context's. */
  private ownerTenantId(): string | null {
    return this.tenantId || getCurrentTenant()?.tenantId || null;
  }

  /**
   * A tenant context may only write its own evidence (#3305 M2). Checked
   * before any raw lookup so the dedupe guard cannot reveal whether another
   * tenant filed a key. The class does not opt into super-admin bypass.
   */
  private assertOwnerInContext(): void {
    const context = getCurrentTenant()?.tenantId;
    if (
      context &&
      this.tenantId &&
      this.tenantId.toLowerCase() !== context.toLowerCase()
    ) {
      throw new TenantIsolationError(
        `Tenant isolation violation in CampaignMetricSnapshot: context tenant '${context}' cannot file evidence for tenant '${this.tenantId}'.`,
        { tenantId: context, attemptedTenantId: this.tenantId },
      );
    }
  }

  /**
   * New evidence belongs to its campaign's owner (#3305 M2): a snapshot is
   * never filed globally, or for another tenant, against a tenant's campaign,
   * so an unnamed administrative ingest cannot fork a tenant's evidence.
   */
  private async assertCampaignOwnedByOwner(): Promise<void> {
    if (!this.campaignId) return;
    const campaign = (await this.db.get('campaigns', {
      id: this.campaignId,
    })) as { tenant_id?: string | null } | null;
    const campaignOwner = campaign?.tenant_id
      ? String(campaign.tenant_id).toLowerCase()
      : null;
    const owner = this.ownerTenantId()?.toLowerCase() ?? null;
    if (!campaign || campaignOwner !== owner) {
      throw new Error(
        `CampaignMetricSnapshot campaignId '${this.campaignId}' is not a ` +
          "campaign of this snapshot's owner.",
      );
    }
  }

  private assertMetrics(): void {
    if (
      Number.isNaN(this.periodStart.getTime()) ||
      Number.isNaN(this.periodEnd.getTime())
    ) {
      throw new Error(
        'CampaignMetricSnapshot periodStart and periodEnd must be valid dates.',
      );
    }
    if (this.periodEnd.getTime() < this.periodStart.getTime()) {
      throw new Error(
        'CampaignMetricSnapshot periodEnd must be on or after periodStart.',
      );
    }
    const integerMetrics: Array<[string, number]> = [
      ['spendCents', this.spendCents],
      ['impressions', this.impressions],
      ['clicks', this.clicks],
      ['conversions', this.conversions],
      ['leads', this.leads],
    ];
    for (const [name, value] of integerMetrics) {
      if (!Number.isInteger(value) || value < 0) {
        throw new Error(`${name} must be a non-negative integer.`);
      }
    }
    if (
      this.revenueCents !== null &&
      (!Number.isInteger(this.revenueCents) || this.revenueCents < 0)
    ) {
      throw new Error('revenueCents must be null or a non-negative integer.');
    }
  }

  private async assertChannelMatchesCampaign(): Promise<void> {
    if (!this.campaignChannelId) return;
    const channel = (await this.loadRelated(
      'campaignChannelId',
    )) as CampaignChannel;
    if (channel.campaignId !== this.campaignId) {
      throw new Error(
        `CampaignMetricSnapshot campaignChannelId '${this.campaignChannelId}' ` +
          `does not belong to campaignId '${this.campaignId}'.`,
      );
    }
  }

  private serializeState(): string {
    return JSON.stringify({
      tenantId: this.tenantId,
      campaignId: this.campaignId,
      campaignChannelId: this.campaignChannelId,
      periodStart: this.periodStart.toISOString(),
      periodEnd: this.periodEnd.toISOString(),
      spendCents: this.spendCents,
      impressions: this.impressions,
      clicks: this.clicks,
      conversions: this.conversions,
      leads: this.leads,
      revenueCents: this.revenueCents,
      source: this.source,
      dedupeKey: this.dedupeKey,
    });
  }

  private static coerceDate(value: unknown): Date | null {
    if (value instanceof Date) {
      return Number.isNaN(value.getTime()) ? null : value;
    }
    if (typeof value === 'number' || typeof value === 'string') {
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? null : date;
    }
    return null;
  }
}

export default CampaignMetricSnapshot;
