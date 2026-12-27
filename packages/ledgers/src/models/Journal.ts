/**
 * Journal model - Financial event container
 *
 * Represents a single, discrete financial event.
 * Contains one or more JournalEntry records that must balance (debits = credits).
 */

import { field, foreignKey, SmrtObject, smrt } from '@happyvertical/smrt-core';
import { resolvePrompt } from '@happyvertical/smrt-prompts';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import {
  promptMessageOptions,
  smrtLedgersJournalSummarizePrompt,
} from '../prompts';
import {
  BALANCE_EPSILON,
  type JournalEntryData,
  type JournalOptions,
  type JournalStatus,
} from '../types';
import { Ledger } from './Ledger';

@TenantScoped({ mode: 'optional' })
@smrt({
  api: { include: ['list', 'get', 'create'] }, // No update/delete - immutable after posting
  mcp: { include: ['list', 'get', 'create'] },
  cli: { skipApiCheck: true },
  indexes: [
    {
      name: 'journals_ledger_idempotency_key',
      columns: ['tenantId', 'ledgerId', 'idempotencyKey'],
      unique: true,
    },
  ],
})
export class Journal extends SmrtObject {
  /**
   * Tenant ID for multi-tenancy support (nullable for global journals)
   */
  @tenantId({ nullable: true })
  tenantId: string | null = null;

  /**
   * Journal number (auto-generated sequence, e.g., "JNL-0001")
   */
  @field({ description: "The journal's reference number." })
  number: string = '';

  /**
   * Transaction date
   */
  @field({ description: 'The date of the transaction.' })
  date: Date = new Date();

  /**
   * Description of the financial event
   */
  @field({ description: 'What the transaction was.' })
  description: string = '';

  /**
   * Source module that created this journal (e.g., "smrt-commerce", "manual")
   */
  sourceModule: string = '';

  /**
   * External reference (e.g., order ID, invoice number)
   */
  sourceRef: string | null = null;

  /** Optional durable accounting scope; null preserves legacy tolerant journals. */
  @field({
    description: 'The ledger policy that governs this journal.',
    nullable: true,
  })
  @foreignKey(Ledger)
  ledgerId: string | null = null;

  @field({ nullable: true, ui: { hidden: true } })
  idempotencyKey: string | null = null;

  @field({ ui: { hidden: true } })
  requestDigest: string | null = null;

  /**
   * Journal status: draft, posted, voided
   */
  @field({
    description: 'draft until final, then posted, or voided.',
  })
  status: JournalStatus = 'draft';

  /**
   * When the journal was posted (finalized)
   */
  @field({ description: 'When it was posted.' })
  postedAt: Date | null = null;

  /**
   * When the journal was voided
   */
  voidedAt: Date | null = null;

  /**
   * Reason for voiding (if voided)
   */
  voidReason: string | null = null;

  /**
   * Extensible metadata
   */
  metadata: Record<string, unknown> = {};

  constructor(options: JournalOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.number !== undefined) this.number = options.number;
    if (options.date !== undefined) this.date = options.date;
    if (options.description !== undefined)
      this.description = options.description;
    if (options.sourceModule !== undefined)
      this.sourceModule = options.sourceModule;
    if (options.sourceRef !== undefined) this.sourceRef = options.sourceRef;
    if (options.ledgerId !== undefined) this.ledgerId = options.ledgerId;
    if (options.idempotencyKey !== undefined)
      this.idempotencyKey = options.idempotencyKey;
    if (options.requestDigest !== undefined)
      this.requestDigest = options.requestDigest;
    if (options.status !== undefined) this.status = options.status;
    if (options.postedAt !== undefined) this.postedAt = options.postedAt;
    if (options.voidedAt !== undefined) this.voidedAt = options.voidedAt;
    if (options.voidReason !== undefined) this.voidReason = options.voidReason;
    if (options.metadata !== undefined) this.metadata = options.metadata;
  }

  /**
   * Check if journal is in draft status
   */
  isDraft(): boolean {
    return this.status === 'draft';
  }

  /**
   * Check if journal has been posted
   */
  isPosted(): boolean {
    return this.status === 'posted';
  }

  /**
   * Check if journal has been voided
   */
  isVoided(): boolean {
    return this.status === 'voided';
  }

  /**
   * Check if journal can be modified
   */
  isEditable(): boolean {
    return this.status === 'draft';
  }

  /**
   * Get all entries for this journal
   */
  async getEntries(): Promise<import('./JournalEntry').JournalEntry[]> {
    if (!this.id) return [];
    const { JournalEntryCollection } = await import(
      '../collections/JournalEntries'
    );
    const collection = await JournalEntryCollection.create(this.options);
    return await collection.findByJournal(this.id);
  }

  /**
   * Calculate total debits
   */
  async getTotalDebits(): Promise<number> {
    const entries = await this.getEntries();
    return entries.reduce((sum, entry) => sum + entry.debit, 0);
  }

  /**
   * Calculate total credits
   */
  async getTotalCredits(): Promise<number> {
    const entries = await this.getEntries();
    return entries.reduce((sum, entry) => sum + entry.credit, 0);
  }

  /**
   * Check if journal entries are balanced (debits = credits)
   */
  async isBalanced(): Promise<boolean> {
    const debits = await this.getTotalDebits();
    const credits = await this.getTotalCredits();
    const ledger = await this.getLedger();
    if (!ledger || ledger.balanceMode === 'tolerant')
      return Math.abs(debits - credits) < BALANCE_EPSILON;
    const entries = await this.getEntries();
    return (
      Number.isSafeInteger(debits) &&
      Number.isSafeInteger(credits) &&
      entries.every(
        (entry) =>
          Number.isSafeInteger(entry.debit) &&
          Number.isSafeInteger(entry.credit),
      ) &&
      debits === credits
    );
  }

  async getLedger(): Promise<import('./Ledger').Ledger | null> {
    if (!this.ledgerId) return null;
    const { LedgerCollection } = await import('../collections/Ledgers');
    return (await LedgerCollection.create(this.options)).get({
      id: this.ledgerId,
    });
  }

  /**
   * Add an entry to this journal (only if draft)
   */
  async addEntry(data: JournalEntryData): Promise<void> {
    if (!this.id) {
      throw new Error('Journal must be saved before adding entries');
    }
    if (!this.isEditable()) {
      throw new Error('Cannot add entries to a posted or voided journal');
    }

    const { JournalEntryCollection } = await import(
      '../collections/JournalEntries'
    );
    const collection = await JournalEntryCollection.create(this.options);
    const entry = await collection.create({
      journalId: this.id,
      tenantId: this.tenantId,
      accountId: data.accountId,
      counterpartyKind: data.counterpartyKind ?? null,
      counterpartyId: data.counterpartyId ?? null,
      dueDate: data.dueDate ?? null,
      settlesSourceRef: data.settlesSourceRef ?? null,
      debit: data.debit || 0,
      credit: data.credit || 0,
      currency: data.currency || 'USD',
      exchangeRate: data.exchangeRate || 1.0,
      memo: data.memo || '',
    });
    await entry.save();
    if (this.ledgerId) {
      const parent = await entry.getJournal();
      this.updated_at = parent?.updated_at ?? this.updated_at;
    }
  }

  /**
   * Post the journal (finalize and make immutable)
   */
  async post(): Promise<void> {
    if (!this.isDraft()) {
      throw new Error('Only draft journals can be posted');
    }

    await this.validatePosting();

    this.status = 'posted';
    this.postedAt = new Date();
    await this.save();
  }

  /**
   * Void the journal (mark as cancelled with reason)
   */
  async void(reason: string): Promise<void> {
    if (this.isVoided()) {
      throw new Error('Journal is already voided');
    }

    this.status = 'voided';
    this.voidedAt = new Date();
    this.voidReason = reason;
    await this.save();
  }

  private async validatePosting(): Promise<void> {
    const balanced = await this.isBalanced();
    if (!balanced) {
      const debits = await this.getTotalDebits();
      const credits = await this.getTotalCredits();
      throw new Error(
        `Journal is not balanced. Debits: ${debits}, Credits: ${credits}`,
      );
    }

    const entries = await this.getEntries();
    if (entries.length === 0) {
      throw new Error('Journal must have at least one entry');
    }
    const ledger = await this.getLedger();
    if (this.ledgerId && !ledger)
      throw new Error(`Ledger not found: ${this.ledgerId}`);
    if (ledger) {
      if (ledger.tenantId !== this.tenantId)
        throw new Error('Journal and ledger must belong to the same tenant');
      if (entries.some((entry) => entry.currency !== ledger.currency))
        throw new Error(
          `Journal entries must use ledger currency ${ledger.currency}`,
        );
    }
    const { AccountCollection } = await import('../collections/Accounts');
    const accounts = await AccountCollection.create(this.options);
    for (const entry of entries) {
      const account = await accounts.get({ id: entry.accountId });
      if (
        (this.ledgerId || account?.ledgerId) &&
        (!account ||
          !account.active ||
          account.tenantId !== this.tenantId ||
          entry.tenantId !== this.tenantId ||
          account.ledgerId !== this.ledgerId)
      )
        throw new Error(
          'Journal entries must use active accounts owned by the journal ledger',
        );
    }
  }

  override async save(
    options: Parameters<SmrtObject['save']>[0] = {},
  ): Promise<this> {
    return this.withTransaction(async () => {
      if (this.isPersisted && this.updated_at) {
        await this.claimRevision(options.expectedUpdatedAt ?? this.updated_at);
        if (options.expectedUpdatedAt !== undefined)
          options = { ...options, expectedUpdatedAt: this.updated_at };
      }
      return super.save(options);
    });
  }

  protected async validateBeforeSave(): Promise<void> {
    await super.validateBeforeSave();
    // A fresh accounting identity must never adopt another row by natural key.
    // Core enforces this with INSERT uniqueness, including concurrent callers.
    this.requireInsertOnSave({ preserveDerivedSlug: true });
    if (this.id) {
      const stored = await this.db.get(this.tableName, { id: this.id });
      if (stored && stored.ledger_id !== this.ledgerId)
        throw new Error('Journal ledger scope is immutable after creation');
      if (stored?.ledger_id && stored.status !== 'draft')
        throw new Error(
          'Ledger journals are immutable after posting; use a compensating journal',
        );
    }
    if (this.status === 'posted') {
      if (this.ledgerId) await this.validatePosting();
      else {
        for (const entry of await this.getEntries()) {
          if ((await entry.getAccount())?.ledgerId)
            throw new Error('Scoped accounts require their journal ledger');
        }
      }
    }
  }

  async delete(
    options: Parameters<SmrtObject['delete']>[0] = {},
  ): Promise<void> {
    await this.withTransaction(async () => {
      if (this.isPersisted && this.updated_at) {
        await this.claimRevision(options.expectedUpdatedAt ?? this.updated_at);
        if (options.expectedUpdatedAt !== undefined)
          options = { ...options, expectedUpdatedAt: this.updated_at };
      }
      const stored = this.id
        ? await this.db.get(this.tableName, { id: this.id })
        : null;
      if (stored?.ledger_id && stored.status !== 'draft')
        throw new Error('Ledger journals are immutable after posting');
      await super.delete(options);
    });
  }

  /**
   * AI-powered: Generate a summary of this journal.
   *
   * Uses the `smrtLedgers.journal.summarize` prompt registered via
   * `@happyvertical/smrt-prompts`, allowing tenant- or instance-level
   * overrides of the template, model, and parameters at runtime.
   *
   * Only non-PII journal fields (number, date, description, status, balanced
   * flag) plus aggregate totals and entry count are sent to the AI provider.
   * Internal foreign-key fields (tenantId, sourceRef, individual entry
   * account IDs) and the extensible `metadata` blob are intentionally
   * excluded.
   *
   * @returns Generated summary text
   */
  async summarize(): Promise<string> {
    const entries = await this.getEntries();
    const debits = await this.getTotalDebits();
    const balanced = await this.isBalanced();

    // Resolve `db` from either the canonical `db` option or its `persistence`
    // alias. SmrtClass maps `persistence → db` lazily during `initialize()`,
    // so on a freshly-constructed Journal that has not yet been initialized,
    // `this.options.db` may be undefined while `this.options.persistence` is
    // set. Falling back here ensures stored app- and tenant-level prompt
    // overrides in `_smrt_prompt_overrides` are honored on the first call —
    // before `getAiClient()` triggers full initialization further below.
    const db = this.options.db ?? this.options.persistence;

    const resolvedPrompt = await resolvePrompt(
      smrtLedgersJournalSummarizePrompt.key,
      {
        db,
        tenantId: this.tenantId,
        variables: {
          journalNumber: this.number || '',
          journalDate: this.date.toISOString().split('T')[0],
          journalDescription: this.description || '',
          journalStatus: this.status || '',
          // Currency prefix folded into the value rather than the template
          // — see the `smrtLedgersJournalSummarizePrompt` comment block.
          journalTotal: `$${debits.toFixed(2)}`,
          entryCount: String(entries.length),
          journalBalanced: balanced ? 'Yes' : 'No',
        },
      },
    );

    // A tier profile (#4750) picks the tier client; tier keys are stripped.
    const { ai, aiOptions } = await this.prepareAiOperation(
      promptMessageOptions(resolvedPrompt.ai),
    );
    const response = await ai.message(resolvedPrompt.text, aiOptions);

    return response.trim();
  }
}
