/**
 * FactCollection - Collection manager for Fact objects
 *
 * Provides query methods for facts by status, type, domain, and tenant.
 * Implements reconcile(), branch(), evolution tree, and confidence methods.
 */

import {
  classifyDatabaseError,
  isPostgresDatabase,
  SmrtCollection,
  type SmrtCreateInput,
} from '@happyvertical/smrt-core';
import {
  type PromptConfigOverrideInput,
  promptMessageOptions,
  type ResolvedPromptAI,
  resolvePrompt,
} from '@happyvertical/smrt-prompts';
import {
  assertTenantReadAllowed,
  getCurrentTenant,
  isSuperAdminBypass,
  isSystemContext,
  isTenancyEnabled,
  queryGlobal,
  queryWithGlobals,
  withTenantGlobalRead,
} from '@happyvertical/smrt-tenancy';
import { encodeCatalogSearch } from './catalog-search';
import { Fact } from './fact';
import { FactSourceCollection } from './fact-sources';
import { FactSubjectCollection } from './fact-subjects';
import {
  type FactSupersessionInput,
  type FactSupersessionReceipt,
  supersedeFactWithProvenance,
} from './nomination';
import {
  smrtFactsAssessClaimSupportPrompt,
  smrtFactsExtractArticleClaimsPrompt,
  smrtFactsExtractCandidatesPrompt,
  smrtFactsReconcilePrompt,
} from './prompts';
import type {
  EntityBriefing,
  EvolutionType,
  FactClaimSupportAssessment,
  FactClaimSupportCandidate,
  FactClaimSupportOptions,
  FactClaimSupportStatus,
  FactContentRelationship,
  FactCreateArguments,
  FactExtractionCandidate,
  FactExtractionOptions,
  FactOptions,
  FactStatus,
  FactType,
  ReconcileOptions,
  ReconcileResult,
} from './types';
import { calculateConfidence, normalizeText } from './utils';

const DEFAULT_EXTRACTION_FACT_TYPES: FactType[] = [
  'assertion',
  'event',
  'relationship',
  'measurement',
  'definition',
  'observation',
];

function normalizeWhitespace(value: string | null | undefined): string {
  return value?.trim().replace(/\s+/g, ' ') || '';
}

function extractJSONPayload(raw: string): string {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const source = fenced?.[1] || raw;
  const candidates = [
    { start: source.indexOf('{'), end: source.lastIndexOf('}') },
    { start: source.indexOf('['), end: source.lastIndexOf(']') },
  ].filter(
    (candidate) => candidate.start !== -1 && candidate.end > candidate.start,
  );

  candidates.sort((left, right) => left.start - right.start);
  if (candidates[0]) {
    return source.slice(candidates[0].start, candidates[0].end + 1);
  }

  throw new Error('AI fact extraction response did not contain JSON');
}

function normalizeFactType(value: unknown): FactType {
  const allowed: FactType[] = [
    'assertion',
    'observation',
    'measurement',
    'definition',
    'relationship',
    'event',
    'opinion',
    'prediction',
  ];
  return allowed.includes(value as FactType)
    ? (value as FactType)
    : 'assertion';
}

function normalizeConfidence(value: unknown): number | undefined {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return undefined;
  }

  return Math.max(0, Math.min(1, value));
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function parseFactExtractionResponse(raw: string): FactExtractionCandidate[] {
  const parsed: unknown = JSON.parse(extractJSONPayload(raw));
  const entries: unknown[] = Array.isArray(parsed)
    ? parsed
    : isPlainRecord(parsed) && Array.isArray(parsed.facts)
      ? parsed.facts
      : isPlainRecord(parsed) && parsed.statement
        ? [parsed]
        : [];

  return entries
    .map((entry: unknown): FactExtractionCandidate | null => {
      const record = isPlainRecord(entry) ? entry : {};
      const statement = normalizeWhitespace(asOptionalString(record.statement));
      if (!statement) {
        return null;
      }

      const metadata = record.metadata;
      return {
        statement,
        type: normalizeFactType(record.type),
        sourceExcerpt:
          normalizeWhitespace(asOptionalString(record.sourceExcerpt)) ||
          undefined,
        confidence: normalizeConfidence(record.confidence),
        metadata: isPlainRecord(metadata) ? metadata : undefined,
      };
    })
    .filter(
      (
        entry: FactExtractionCandidate | null,
      ): entry is FactExtractionCandidate => entry !== null,
    );
}

function normalizeSupportStatus(value: unknown): FactClaimSupportStatus {
  const allowed: FactClaimSupportStatus[] = [
    'supported',
    'unsupported',
    'contradicted',
    'needs_review',
  ];
  return allowed.includes(value as FactClaimSupportStatus)
    ? (value as FactClaimSupportStatus)
    : 'needs_review';
}

function parseClaimSupportResponse(raw: string): FactClaimSupportAssessment {
  const parsed = JSON.parse(extractJSONPayload(raw));
  const matchedFactIds = Array.isArray(parsed?.matchedFactIds)
    ? parsed.matchedFactIds.filter(
        (id: unknown): id is string => typeof id === 'string' && id.length > 0,
      )
    : [];
  const matchedEvidenceIds = Array.isArray(parsed?.matchedEvidenceIds)
    ? parsed.matchedEvidenceIds.filter(
        (id: unknown): id is string => typeof id === 'string' && id.length > 0,
      )
    : [];

  return {
    status: normalizeSupportStatus(parsed?.status),
    matchedFactIds,
    matchedEvidenceIds,
    rationale: normalizeWhitespace(parsed?.rationale) || '',
    confidence: normalizeConfidence(parsed?.confidence),
  };
}

/**
 * Minimal structural shape of an AI client that can answer text prompts.
 */
interface MessageCapableAi {
  message: (
    prompt: string,
    options?: Record<string, unknown>,
  ) => Promise<string>;
}

/**
 * Narrow an opaque options-supplied AI client to one exposing `message()`.
 * Returns null when the client does not provide a callable `message`.
 */
function asMessageCapableAi(ai: unknown): MessageCapableAi | null {
  return ai && typeof (ai as Partial<MessageCapableAi>).message === 'function'
    ? (ai as MessageCapableAi)
    : null;
}

// biome-ignore lint/suspicious/noUnsafeDeclarationMerging: Refines the inherited create method without changing dispatch.
export class FactCollection extends SmrtCollection<Fact> {
  static readonly _itemClass = Fact;

  /**
   * The message client and call options for a resolved prompt. A message-only
   * client injected as `options.ai` is used as is: a tier cannot rebind it, so
   * the tier keys are dropped. Otherwise `prepareAiOperation()` binds the
   * prompt's tier and tags the usage row (#4755).
   */
  private async preparePromptCall(
    promptAi: ResolvedPromptAI,
  ): Promise<{ ai: MessageCapableAi; aiOptions: Record<string, unknown> }> {
    const directAi = asMessageCapableAi(this.options.ai);
    // Core adopts an injected client with `embed` and no `provider` as the
    // instance client (SmrtClass runtime init), and that one binds tiers like
    // any other. Only a client core does not adopt is used as is.
    const adoptedByCore =
      typeof (directAi as { embed?: unknown } | null)?.embed === 'function' &&
      !(directAi as { provider?: unknown }).provider;
    if (directAi && !adoptedByCore) {
      return {
        ai: directAi,
        aiOptions: promptMessageOptions(promptAi, { routeTier: false }),
      };
    }
    const prepared = await this.prepareAiOperation(
      promptMessageOptions(promptAi),
    );
    return {
      ai: prepared.ai as unknown as MessageCapableAi,
      aiOptions: prepared.aiOptions,
    };
  }

  private readonly reconciliationQueues = new Map<string, Promise<void>>();

  /**
   * Fetch one catalog page in SQL. The recursive branch walk may inspect more
   * rows inside the database, but the outer query only materializes the page.
   */
  private async listCatalogPage(
    tenantId: string | null | undefined,
    includeSuperseded: boolean,
    latestOnly: boolean,
    limit: number,
    offset: number,
    candidateLimit: number,
    readScope: { sql: string; values: unknown[] },
    textQuery?: string,
    rankedCandidateIds?: string[],
  ): Promise<Fact[]> {
    let scopeSql = '1 = 1';
    let scopeParams: unknown[] = [];

    if (tenantId !== undefined && tenantId !== null) {
      assertTenantReadAllowed(tenantId, 'Fact.browseCatalog');
      scopeSql = '(tenant_id = ? OR tenant_id IS NULL)';
      scopeParams = [tenantId];
    } else if (
      isTenancyEnabled() &&
      !isSystemContext() &&
      !isSuperAdminBypass()
    ) {
      const tenant = getCurrentTenant();
      if (tenant) {
        scopeSql = 'tenant_id = ?';
        scopeParams = [tenant.tenantId];
      }
    }

    const metaType = this.getStiChildMetaType();
    if (metaType) {
      scopeSql += ' AND _meta_type = ?';
      scopeParams.push(metaType);
    }

    scopeSql = `(${scopeSql}) AND (${readScope.sql})`;
    scopeParams.push(...readScope.values);

    const statusSql = includeSuperseded
      ? ''
      : tenantId === undefined || tenantId === null
        ? ' AND status = ?'
        : ' AND status != ?';
    const statusParams = includeSuperseded
      ? []
      : [tenantId === undefined || tenantId === null ? 'active' : 'superseded'];
    if (textQuery !== undefined) {
      const { rows } = await this.db
        .query(
          `SELECT COUNT(*) AS pending FROM ${this.tableName}
          WHERE ${scopeSql} AND catalog_search IS NULL`,
          ...scopeParams,
        )
        .catch((cause: unknown) => {
          const diagnostic = classifyDatabaseError(cause);
          const missingStorage = diagnostic.sqlstate
            ? ['42703', '42P01'].includes(diagnostic.sqlstate)
            : ['unknown', 'undefined_object'].includes(diagnostic.kind) &&
              diagnostic.driverMessages.some((message) =>
                /no such (?:table|column):|Catalog Error: Table with name .+ does not exist|Binder Error: Referenced column .+ not found/i.test(
                  message,
                ),
              );
          if (!missingStorage) throw cause;
          throw new Error(
            'Fact catalog search storage is unavailable: run db:migrate and backfillCatalogSearch() before text searches.',
            { cause },
          );
        });
      if (Number(rows[0]?.pending) > 0) {
        throw new Error(
          'Fact catalog search is not ready: run db:migrate and backfillCatalogSearch() before text searches.',
        );
      }
    }
    const textSql =
      textQuery !== undefined
        ? isPostgresDatabase(this.db)
          ? ' AND strpos(catalog_search, ?) > 0'
          : ' AND instr(catalog_search, ?) > 0'
        : '';
    const textParams =
      textQuery !== undefined ? [encodeCatalogSearch(textQuery)] : [];
    const rankedCandidates = rankedCandidateIds?.filter(Boolean);

    if (rankedCandidates && rankedCandidates.length === 0) {
      return [];
    }

    const candidateSql = rankedCandidates
      ? `SELECT facts.id, semantic_candidates.candidate_order
          FROM (SELECT * FROM ${this.tableName}
            WHERE ${scopeSql}${statusSql}) AS facts
          INNER JOIN semantic_candidates ON semantic_candidates.id = facts.id`
      : `SELECT id, ROW_NUMBER() OVER (ORDER BY updated_at DESC) AS candidate_order
          FROM ${this.tableName}
          WHERE ${scopeSql}${statusSql}${textSql}
          ORDER BY updated_at DESC
          LIMIT ?`;
    const candidateParams = rankedCandidates
      ? [
          ...rankedCandidates.flatMap((id, index) => [id, index + 1]),
          ...scopeParams,
          ...statusParams,
        ]
      : [...scopeParams, ...statusParams, ...textParams, candidateLimit];
    const semanticCandidatesSql = rankedCandidates
      ? `semantic_candidates(id, candidate_order) AS (VALUES ${rankedCandidates
          .map(() =>
            isPostgresDatabase(this.db)
              ? '(CAST(? AS UUID), CAST(? AS INTEGER))'
              : '(?, ?)',
          )
          .join(', ')})`
      : '';
    const semanticCandidatesPrefix = semanticCandidatesSql
      ? `${semanticCandidatesSql},`
      : '';

    if (!latestOnly) {
      return await this.query(
        `WITH ${semanticCandidatesPrefix}
          catalog_candidates AS (
            ${candidateSql}
          )
          SELECT facts.*
          FROM ${this.tableName} AS facts
          INNER JOIN catalog_candidates
            ON catalog_candidates.id = facts.id
          ORDER BY catalog_candidates.candidate_order
          LIMIT ? OFFSET ?`,
        [...candidateParams, limit, offset],
        { allowRawOnTenantScoped: true },
      );
    }

    return await this.query(
      `WITH RECURSIVE
        ${semanticCandidatesPrefix}
        catalog_candidates AS (
          ${candidateSql}
        ),
        successor_choices AS (
          SELECT id, previous_fact_id,
            ROW_NUMBER() OVER (
              PARTITION BY previous_fact_id
              ORDER BY confidence DESC${tenantId === undefined || tenantId === null ? ', updated_at DESC' : ''}
            ) AS successor_rank
          FROM ${this.tableName}
          WHERE ${scopeSql}
        ),
        resolved(source_id, candidate_order, current_id, visited, cycle) AS (
          SELECT id, candidate_order, id, ',' || CAST(id AS TEXT) || ',', 0
          FROM catalog_candidates
          UNION ALL
          SELECT resolved.source_id,
            resolved.candidate_order,
            successor_choices.id,
            resolved.visited || CAST(successor_choices.id AS TEXT) || ',',
            CASE
              WHEN resolved.visited LIKE '%,' || CAST(successor_choices.id AS TEXT) || ',%'
              THEN 1
              ELSE 0
            END
          FROM resolved
          INNER JOIN successor_choices
            ON successor_choices.previous_fact_id = resolved.current_id
            AND successor_choices.successor_rank = 1
          WHERE resolved.cycle = 0
        ),
        terminal_latest AS (
          SELECT resolved.current_id AS latest_id, resolved.candidate_order
          FROM resolved
          LEFT JOIN successor_choices
            ON successor_choices.previous_fact_id = resolved.current_id
            AND successor_choices.successor_rank = 1
          WHERE successor_choices.id IS NULL OR resolved.cycle = 1
        ),
        distinct_latest AS (
          SELECT latest_id, candidate_order,
            ROW_NUMBER() OVER (
              PARTITION BY latest_id
              ORDER BY candidate_order
            ) AS duplicate_rank
          FROM terminal_latest
        )
        SELECT facts.*
        FROM ${this.tableName} AS facts
        INNER JOIN distinct_latest
          ON distinct_latest.latest_id = facts.id
        WHERE distinct_latest.duplicate_rank = 1
        ORDER BY distinct_latest.candidate_order
        LIMIT ? OFFSET ?`,
      [...candidateParams, ...scopeParams, limit, offset],
      { allowRawOnTenantScoped: true },
    );
  }

  // =========================================================================
  // Simple Query Methods
  // =========================================================================

  /**
   * Get all active facts
   */
  async getActive(): Promise<Fact[]> {
    return this.list({ where: { status: 'active' } });
  }

  /**
   * Get all pending facts
   */
  async getPending(): Promise<Fact[]> {
    return this.list({ where: { status: 'pending' } });
  }

  /**
   * Get facts by type
   */
  async getByType(type: FactType): Promise<Fact[]> {
    return this.list({ where: { type } });
  }

  /**
   * Get facts by domain
   */
  async getByDomain(domain: string): Promise<Fact[]> {
    return this.list({ where: { domain } });
  }

  /**
   * Get facts by status
   */
  async getByStatus(status: FactStatus): Promise<Fact[]> {
    return this.list({ where: { status } });
  }

  /**
   * Get successor facts for a given predecessor (facts that evolved
   * directly from `previousFactId`).
   */
  async getSuccessors(previousFactId: string): Promise<Fact[]> {
    return this.list({ where: { previousFactId } });
  }

  // =========================================================================
  // Tenant Helper Methods
  // =========================================================================

  /**
   * Find all facts belonging to a specific tenant
   */
  async findByTenant(tenantId: string): Promise<Fact[]> {
    return this.list({ where: { tenantId } });
  }

  /**
   * Find all global (tenant-less) facts.
   *
   * Routes through the shared tenant-global helper so it does not throw under
   * an active tenant context (an explicit `tenant_id IS NULL` filter would be
   * flagged as an isolation violation). (#1600)
   */
  async findGlobal(): Promise<Fact[]> {
    return queryGlobal<Fact>(this);
  }

  /**
   * Find facts for a tenant including global facts.
   *
   * Fails closed if an active tenant context requests a different tenant's
   * rows; the admin/system path keeps the cross-tenant capability. (#1600)
   */
  async findWithGlobals(tenantId: string): Promise<Fact[]> {
    return queryWithGlobals<Fact>(this, tenantId, 'Fact.findWithGlobals');
  }

  /**
   * Browse active facts for editorial association.
   * Uses semantic search when a query is provided and falls back to text filtering
   * if embeddings are unavailable.
   */
  async browseCatalog(
    query = '',
    options: {
      tenantId?: string | null;
      limit?: number;
      offset?: number;
      minSimilarity?: number;
      includeSuperseded?: boolean;
      latestOnly?: boolean;
    } = {},
  ): Promise<Fact[]> {
    const {
      tenantId,
      limit = 25,
      offset = 0,
      minSimilarity = 0.55,
      includeSuperseded = false,
      latestOnly = true,
    } = options;
    const safeLimit = Number.isFinite(limit)
      ? Math.max(1, Math.floor(limit))
      : 25;
    const safeOffset = Number.isFinite(offset)
      ? Math.max(0, Math.floor(offset))
      : 0;
    const pageEnd = safeOffset + safeLimit;
    const latestResolutionLimit = pageEnd + safeLimit;
    const explicitTenant = tenantId !== undefined && tenantId !== null;
    if (explicitTenant) assertTenantReadAllowed(tenantId, 'Fact.browseCatalog');
    // Resolve authorization before embedding work and outside its fallback catch.
    // The narrow tenant/global capability preserves the original actor for all
    // custom policies. Predicates apply to candidates AND every successor.
    const readScope = explicitTenant
      ? await withTenantGlobalRead(tenantId, () =>
          this.resolveListReadPredicate([[{ tenantId }], [{ tenantId: null }]]),
        )
      : await this.resolveListReadPredicate();

    if (!query.trim()) {
      const page = await this.listCatalogPage(
        tenantId,
        includeSuperseded,
        latestOnly,
        safeLimit,
        safeOffset,
        latestResolutionLimit,
        readScope,
      );
      return await readScope.finish(page);
    }

    const searchOptions = { limit: safeOffset + safeLimit, minSimilarity };
    const result = explicitTenant
      ? await withTenantGlobalRead(tenantId, () =>
          this.semanticSearchIdsWithAvailability(query, {
            ...searchOptions,
            where: [
              [
                {
                  tenantId,
                  ...(includeSuperseded ? {} : { 'status !=': 'superseded' }),
                },
              ],
              [
                {
                  tenantId: null,
                  ...(includeSuperseded ? {} : { 'status !=': 'superseded' }),
                },
              ],
            ],
          }),
        )
      : await this.semanticSearchIdsWithAvailability(query, {
          ...searchOptions,
          where: includeSuperseded ? undefined : { status: 'active' },
        });
    const matches = result.available ? result.matches : undefined;

    const page = await this.listCatalogPage(
      tenantId,
      includeSuperseded,
      latestOnly,
      safeLimit,
      safeOffset,
      latestResolutionLimit,
      readScope,
      matches === undefined ? query : undefined,
      matches?.map((match) => match.id).filter((id) => typeof id === 'string'),
    );
    if (matches && !latestOnly) {
      const similarityById = new Map(
        matches.map((match) => [match.id, match.similarity]),
      );
      for (const fact of page) {
        const similarity = similarityById.get(fact.id as string);
        if (similarity !== undefined) {
          (fact as Fact & { _similarity: number })._similarity = similarity;
        }
      }
    }
    // Hooks see final annotations and the original actor/context. Filtering may
    // shorten a page; never refill it or catch policy rejection as provider loss.
    return await readScope.finish(page);
  }

  /**
   * Explicit data migration after db:migrate adds catalog_search. Run under
   * withSystemContext with old writers stopped. Repeating a batch is safe;
   * concurrent source changes are protected by compare-and-set predicates.
   * A subtype collection backfills only its STI discriminator.
   */
  async backfillCatalogSearch(batchSize = 100): Promise<{ remaining: number }> {
    if (!isSystemContext()) {
      throw new Error('backfillCatalogSearch requires withSystemContext');
    }
    if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 1000) {
      throw new Error('batchSize must be an integer between 1 and 1000');
    }
    const metaType = this.getStiChildMetaType();
    const scope = metaType ? ' AND _meta_type = ?' : '';
    const params = metaType ? [metaType] : [];
    const { rows } = await this.db.query(
      `SELECT CAST(id AS TEXT) AS id, text_refined, text_raw FROM ${this.tableName}
        WHERE catalog_search IS NULL${scope} ORDER BY id LIMIT ?`,
      ...params,
      batchSize,
    );
    for (const row of rows) {
      await this.query(
        `UPDATE ${this.tableName} SET catalog_search = ?
          WHERE id = ? AND catalog_search IS NULL${scope}
            AND (text_refined = ? OR (text_refined IS NULL AND CAST(? AS TEXT) IS NULL))
            AND (text_raw = ? OR (text_raw IS NULL AND CAST(? AS TEXT) IS NULL))`,
        [
          encodeCatalogSearch(`${row.text_refined} ${row.text_raw}`),
          row.id,
          ...params,
          row.text_refined,
          row.text_refined,
          row.text_raw,
          row.text_raw,
        ],
        { allowRawOnTenantScoped: true },
      );
    }
    const { rows: counts } = await this.db.query(
      `SELECT COUNT(*) AS remaining FROM ${this.tableName}
        WHERE catalog_search IS NULL${scope}`,
      ...params,
    );
    return { remaining: Number(counts[0]?.remaining ?? 0) };
  }

  /**
   * Get all facts linked to a content item.
   */
  async getForContent(
    contentId: string,
    options: {
      relationship?: FactContentRelationship;
      includeSuperseded?: boolean;
      latestOnly?: boolean;
    } = {},
  ): Promise<Fact[]> {
    const {
      relationship,
      includeSuperseded = false,
      latestOnly = true,
    } = options;

    const { FactContentCollection } = await import('./fact-contents');
    const links = await FactContentCollection.create(this.options);
    const relatedLinks = relationship
      ? await links.byRight(contentId, { relationship })
      : await links.byRight(contentId);

    const uniqueFactIds = [...new Set(relatedLinks.map((link) => link.factId))];
    const loadedFacts = await Promise.all(
      uniqueFactIds.map((factId) => this.get({ id: factId })),
    );

    const filtered = loadedFacts.filter((fact): fact is Fact => {
      if (!fact) return false;
      if (includeSuperseded) return true;
      return fact.status !== 'superseded';
    });

    if (!latestOnly) {
      return filtered;
    }

    const latestFacts = await Promise.all(
      filtered.map((fact) => this.getLatestInChain(fact.id as string)),
    );

    return [
      ...new Map(latestFacts.map((fact) => [fact.id as string, fact])).values(),
    ];
  }

  // =========================================================================
  // Reconcile & Evolution (Phase 1b)
  // =========================================================================

  private resolveReconciliationTenant(tenantId: string | null | undefined) {
    return tenantId !== undefined
      ? tenantId
      : (getCurrentTenant()?.tenantId ?? null);
  }

  private async findExactReconciliationMatch(
    options: ReconcileOptions,
  ): Promise<Fact | null> {
    const normalizedStatement = normalizeText(options.rawInput);
    const tenantId = this.resolveReconciliationTenant(options.tenantId);
    const candidates = await this.list({
      where: {
        tenantId,
        accessScope: options.accessScope ?? null,
        domain: options.domain ?? '',
        type: options.type ?? 'assertion',
        status: 'active',
      },
      orderBy: 'created_at ASC',
    });

    return (
      candidates.find(
        (candidate) =>
          normalizeText(candidate.textRefined) === normalizedStatement,
      ) ?? null
    );
  }

  private matchesSemanticReconciliationScope(
    fact: Fact,
    options: ReconcileOptions,
  ): boolean {
    return (
      (fact.tenantId ?? null) ===
        this.resolveReconciliationTenant(options.tenantId) &&
      (fact.accessScope ?? null) === (options.accessScope ?? null)
    );
  }

  private reconciliationIdentity(options: ReconcileOptions): string {
    return [
      this.resolveReconciliationTenant(options.tenantId) ?? '__global__',
      options.accessScope ?? '__legacy__',
      options.domain ?? '',
      options.type ?? 'assertion',
      normalizeText(options.rawInput),
    ].join('\u001f');
  }

  private async withReconciliationQueue<T>(
    options: ReconcileOptions,
    operation: () => Promise<T>,
  ): Promise<T> {
    const identity = this.reconciliationIdentity(options);
    const previous =
      this.reconciliationQueues.get(identity) ?? Promise.resolve();
    let release: () => void = () => undefined;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.reconciliationQueues.set(identity, current);
    await previous;
    try {
      return await operation();
    } finally {
      release();
      if (this.reconciliationQueues.get(identity) === current) {
        this.reconciliationQueues.delete(identity);
      }
    }
  }

  private async withExactReconciliationLock<T>(
    options: ReconcileOptions,
    operation: (collection: FactCollection) => Promise<T>,
  ): Promise<T> {
    const database = this.db;
    const lockKey = this.reconciliationIdentity(options);

    const run = async (collection: FactCollection) => {
      if (isPostgresDatabase(collection.db)) {
        await collection.db.query(
          'SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))',
          'smrt-facts.reconcile',
          lockKey,
        );
      }
      return operation(collection);
    };

    if (!isPostgresDatabase(database) || !database.transaction) {
      return run(this);
    }

    return database.transaction(async (transaction) => {
      const transactionCollection = await FactCollection.create({
        ...this.options,
        db: transaction,
      });
      return run(transactionCollection);
    });
  }

  /**
   * Reconcile raw input against existing facts using semantic search + AI.
   * Determines whether to create, merge, or branch.
   *
   * Algorithm:
   * 1. semanticSearch(rawInput) against existing facts
   * 2. Decision:
   *    - No match above conflictThreshold (0.60) -> CREATE new fact
   *    - Top match >= similarityThreshold (0.85) -> MERGE (add source, bump sourceCount)
   *    - Ambiguous zone (0.60-0.85) -> optional typed decision, otherwise AI
   *      text disambiguation. A typed merge must meet its separate confidence
   *      probability threshold; uncertainty and failures branch conservatively.
   * 3. Record FactSource if source metadata provided
   * 4. Return { action, fact, source?, similarity?, matchedFact? }
   */
  async reconcile(options: ReconcileOptions): Promise<ReconcileResult> {
    if (
      options.accessScope != null &&
      (typeof options.accessScope !== 'string' ||
        !options.accessScope.trim() ||
        options.accessScope.length > 256 ||
        /[\uD800-\uDFFF]/u.test(options.accessScope) ||
        [...options.accessScope].some(
          (character) =>
            character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
        ))
    ) {
      throw new Error(
        'accessScope must be a nonempty string of at most 256 characters without control characters or unpaired surrogates',
      );
    }
    return this.withReconciliationQueue(options, () =>
      this.withExactReconciliationLock(options, (collection) =>
        collection.reconcileLocked(options),
      ),
    );
  }

  private async reconcileLocked(
    options: ReconcileOptions,
  ): Promise<ReconcileResult> {
    const {
      rawInput,
      similarityThreshold = 0.85,
      conflictThreshold = 0.6,
      type = 'assertion',
      domain = '',
      source,
    } = options;
    const decisionMergeProbabilityThreshold =
      options.decisionMergeProbabilityThreshold ?? 0.75;
    if (
      !Number.isFinite(decisionMergeProbabilityThreshold) ||
      decisionMergeProbabilityThreshold < 0 ||
      decisionMergeProbabilityThreshold > 1
    ) {
      throw new Error(
        'Decision merge probability threshold must be a finite number in [0, 1].',
      );
    }

    const exactMatch = await this.findExactReconciliationMatch(options);
    if (exactMatch) {
      exactMatch.textRaw = rawInput;
      await exactMatch.save();

      let sourceRecord: import('./fact-source').FactSource | undefined;
      if (source) {
        const sourceCollection = await FactSourceCollection.create(
          this.options,
        );
        sourceRecord = await sourceCollection.create({
          factId: exactMatch.id as string,
          sourceType: source.sourceType || '',
          sourceUrl: source.sourceUrl || '',
          sourceTitle: source.sourceTitle || '',
          credibility: source.credibility ?? 0.5,
          metadata:
            source.metadata === undefined
              ? undefined
              : typeof source.metadata === 'string'
                ? source.metadata
                : JSON.stringify(source.metadata),
          tenantId: this.resolveReconciliationTenant(options.tenantId),
        });
        await this.recalculateConfidence(exactMatch.id as string);
      }

      let fact = exactMatch;
      if (sourceRecord) {
        fact = (await this.get({ id: exactMatch.id })) ?? exactMatch;
      }
      return {
        action: 'merged',
        fact,
        source: sourceRecord,
        similarity: 1,
        matchedFact: exactMatch,
      };
    }

    // Filter IDs before ranking or hydrating candidate text. Provider absence is
    // recoverable; authorization/storage failures must propagate, never create.
    const scope = {
      tenantId: this.resolveReconciliationTenant(options.tenantId),
      accessScope: options.accessScope ?? null,
    };
    const search = await this.semanticSearchIdsWithAvailability(rawInput, {
      limit: 5,
      minSimilarity: conflictThreshold,
      where: scope,
    });
    const matches: Array<Fact & { _similarity: number }> = [];
    if (search.available) {
      for (const match of search.matches) {
        const fact = await this.get({ id: match.id, ...scope });
        if (fact && this.matchesSemanticReconciliationScope(fact, options)) {
          matches.push(Object.assign(fact, { _similarity: match.similarity }));
        }
      }
    }

    let action: 'created' | 'merged' | 'branched';
    let fact: Fact;
    let matchedFact: Fact | undefined;
    let similarity: number | undefined;

    if (matches.length === 0 || matches[0]._similarity < conflictThreshold) {
      // No match above conflict threshold -> CREATE new fact
      fact = await this.create({
        textRefined: rawInput,
        textRaw: rawInput,
        type,
        domain,
        accessScope: options.accessScope ?? null,
        tenantId: this.resolveReconciliationTenant(options.tenantId),
        status: 'active',
        sourceCount: source ? 1 : 0,
        confidence: calculateConfidence({
          sourceCount: source ? 1 : 0,
          avgSourceCredibility: source?.credibility ?? 0.5,
        }),
        _skipAutoEmbeddings: true,
      });

      // Generate embeddings for the new fact
      try {
        await fact.generateEmbeddings();
      } catch {
        // Embedding generation may fail if no provider is configured
      }

      action = 'created';
      // TODO: emit 'fact.discovered' via DispatchBus
    } else {
      const topMatch = matches[0];
      similarity = topMatch._similarity;
      matchedFact = topMatch;

      if (similarity >= similarityThreshold) {
        // High similarity -> MERGE (add source, bump sourceCount)
        topMatch.sourceCount += 1;
        topMatch.textRaw = rawInput;
        await topMatch.save();
        fact = topMatch;
        action = 'merged';
        // TODO: emit 'fact.discovered' via DispatchBus
      } else {
        // Ambiguous zone -> AI disambiguation
        const aiDecision = await this._disambiguateWithAI(
          rawInput,
          topMatch,
          options.promptOverride,
          options.tenantId ?? undefined,
          decisionMergeProbabilityThreshold,
        );

        if (aiDecision === 'merge') {
          topMatch.sourceCount += 1;
          topMatch.textRaw = rawInput;
          await topMatch.save();
          fact = topMatch;
          action = 'merged';
          // TODO: emit 'fact.discovered' via DispatchBus
        } else {
          // Branch: create child fact, mark parent as superseded
          fact = await this.branch(
            topMatch.id as string,
            {
              textRefined: rawInput,
              textRaw: rawInput,
              type,
              domain,
              accessScope: options.accessScope ?? null,
              tenantId: this.resolveReconciliationTenant(options.tenantId),
              status: 'active',
              sourceCount: source ? 1 : 0,
            },
            'correction',
          );
          action = 'branched';
          // TODO: emit 'fact.discovered' via DispatchBus
        }
      }
    }

    // 3. Record FactSource if source metadata provided
    let sourceRecord: import('./fact-source').FactSource | undefined;
    if (source) {
      const sourceCollection = await FactSourceCollection.create(this.options);
      sourceRecord = await sourceCollection.create({
        factId: fact.id as string,
        sourceType: source.sourceType || '',
        sourceUrl: source.sourceUrl || '',
        sourceTitle: source.sourceTitle || '',
        credibility: source.credibility ?? 0.5,
        metadata:
          source.metadata === undefined
            ? undefined
            : typeof source.metadata === 'string'
              ? source.metadata
              : JSON.stringify(source.metadata),
        tenantId: this.resolveReconciliationTenant(options.tenantId),
      });
    }

    // Recalculate confidence after source recording
    if (action === 'merged' && sourceRecord) {
      try {
        await this.recalculateConfidence(fact.id as string);
        // Reload to get updated confidence
        const updated = await this.get({ id: fact.id });
        if (updated) fact = updated;
      } catch {
        // Non-fatal: confidence stays at previous value
      }
    }

    return {
      action,
      fact,
      source: sourceRecord,
      similarity,
      matchedFact,
    };
  }

  /**
   * Extract atomic factual statements from unstructured source text using AI.
   *
   * This method is intentionally non-persistent: callers can review, reconcile,
   * link, or discard the returned candidates according to their app workflow.
   */
  async extractCandidatesFromText(
    text: string,
    options: FactExtractionOptions = {},
  ): Promise<FactExtractionCandidate[]> {
    const sourceText = normalizeWhitespace(text);
    if (!sourceText) {
      return [];
    }

    const {
      domain = '',
      sourceType = 'source',
      context = '',
      maxFacts = 12,
      allowedTypes = DEFAULT_EXTRACTION_FACT_TYPES,
    } = options;

    const resolvedPrompt = await resolvePrompt(
      smrtFactsExtractCandidatesPrompt.key,
      {
        db: this.options.db,
        tenantId: options.tenantId,
        override: options.promptOverride,
        variables: {
          allowedTypes: allowedTypes.join(', '),
          context: context || 'No additional context.',
          domain: domain || 'general',
          maxFacts,
          sourceText,
          sourceType,
        },
      },
    );

    const { ai, aiOptions } = await this.preparePromptCall(resolvedPrompt.ai);
    if (typeof ai.message !== 'function') {
      throw new Error(
        'AI fact extraction requires an AI client with a message() method',
      );
    }

    const response = await ai.message(resolvedPrompt.text, aiOptions);
    return parseFactExtractionResponse(response).slice(0, maxFacts);
  }

  /**
   * Extract material factual claims made by an article.
   *
   * This is intentionally separate from source extraction: source extraction
   * finds evidence-backed facts, while claim extraction finds statements the
   * draft itself needs to justify.
   */
  async extractArticleClaims(
    text: string,
    options: FactExtractionOptions = {},
  ): Promise<FactExtractionCandidate[]> {
    const sourceText = normalizeWhitespace(text);
    if (!sourceText) {
      return [];
    }

    const {
      domain = '',
      context = '',
      maxFacts = 24,
      allowedTypes = DEFAULT_EXTRACTION_FACT_TYPES,
    } = options;

    const resolvedPrompt = await resolvePrompt(
      smrtFactsExtractArticleClaimsPrompt.key,
      {
        db: this.options.db,
        tenantId: options.tenantId,
        override: options.promptOverride,
        variables: {
          allowedTypes: allowedTypes.join(', '),
          context: context || 'No additional context.',
          domain: domain || 'general',
          maxFacts,
          sourceText,
          sourceType: options.sourceType || 'article',
        },
      },
    );

    const { ai, aiOptions } = await this.preparePromptCall(resolvedPrompt.ai);
    if (typeof ai.message !== 'function') {
      throw new Error(
        'AI article claim extraction requires an AI client with a message() method',
      );
    }

    const response = await ai.message(resolvedPrompt.text, aiOptions);
    return parseFactExtractionResponse(response).slice(0, maxFacts);
  }

  /**
   * Classify whether a claim is supported by candidate facts/evidence.
   */
  async assessClaimSupport(
    claim: string,
    candidateFacts: FactClaimSupportCandidate[],
    options: FactClaimSupportOptions = {},
  ): Promise<FactClaimSupportAssessment> {
    const normalizedClaim = normalizeWhitespace(claim);
    if (!normalizedClaim) {
      return {
        status: 'needs_review',
        matchedFactIds: [],
        matchedEvidenceIds: [],
        rationale: 'No claim text was provided.',
      };
    }

    if (candidateFacts.length === 0) {
      return {
        status: 'unsupported',
        matchedFactIds: [],
        matchedEvidenceIds: [],
        rationale: 'No candidate facts were available for comparison.',
        confidence: 1,
      };
    }

    const resolvedPrompt = await resolvePrompt(
      smrtFactsAssessClaimSupportPrompt.key,
      {
        db: this.options.db,
        tenantId: options.tenantId,
        override: options.promptOverride,
        variables: {
          claim: normalizedClaim,
          candidateFacts: JSON.stringify(candidateFacts, null, 2),
        },
      },
    );

    const { ai, aiOptions } = await this.preparePromptCall(resolvedPrompt.ai);
    if (typeof ai.message !== 'function') {
      throw new Error(
        'AI claim support assessment requires an AI client with a message() method',
      );
    }

    const response = await ai.message(resolvedPrompt.text, aiOptions);
    return parseClaimSupportResponse(response);
  }

  /**
   * Use AI to determine whether new input should be merged with
   * or branched from an existing fact.
   */
  private async _disambiguateWithAI(
    newInput: string,
    existingFact: Fact,
    promptOverride?: PromptConfigOverrideInput,
    tenantId?: string,
    decisionMergeProbabilityThreshold = 0.75,
  ): Promise<'merge' | 'branch'> {
    try {
      const resolvedPrompt = await resolvePrompt(smrtFactsReconcilePrompt.key, {
        db: this.options.db,
        tenantId,
        override: promptOverride,
        variables: {
          existingFact: existingFact.textRefined,
          newInput,
        },
      });
      const decision = await this.attemptDecision({
        state: {
          existingFact: existingFact.textRefined,
          newInput,
        },
        questions: {
          reconciliation: {
            type: 'choice',
            instructions: resolvedPrompt.text,
            criteria: { merge: null, branch: null },
          },
        },
      });

      if (decision) {
        const answer = decision.answers.reconciliation;
        if (answer?.type === 'choice') {
          const mergeProbability = answer.probabilities.merge;
          const branchProbability = answer.probabilities.branch;
          if (
            answer.choice === 'merge' &&
            typeof mergeProbability === 'number' &&
            typeof branchProbability === 'number' &&
            mergeProbability >= decisionMergeProbabilityThreshold &&
            mergeProbability > branchProbability
          ) {
            return 'merge';
          }
        }
        return 'branch';
      }

      // No typed-decision client is the explicit legacy route. Keep its
      // successful-text parsing behavior: only a response containing
      // "branch" branches; every other successful response merges.
      // A tier profile (#4750) selects the tier client and tags the usage row.
      const { ai, aiOptions } = await this.prepareAiOperation(
        promptMessageOptions(resolvedPrompt.ai),
      );
      const response = await ai.message(resolvedPrompt.text, aiOptions);
      const normalized = response.trim().toLowerCase();
      if (normalized.includes('branch')) {
        return 'branch';
      }
      return 'merge';
    } catch {
      // Provider, prompt, and malformed-decision failures default to branch.
      return 'branch';
    }
  }

  /**
   * Create a branched fact from an existing predecessor.
   *
   * For 'correction' and 'contradiction' evolution types, the
   * predecessor is marked as superseded.
   *
   * @param previousFactId ID of the predecessor fact this branches from.
   * @param data Partial fact options for the new successor.
   * @param evolutionType How the successor relates to the predecessor.
   */
  async branch(
    previousFactId: string,
    data: Partial<FactOptions>,
    evolutionType: EvolutionType = 'extension',
  ): Promise<Fact> {
    // Load predecessor fact
    const predecessor = await this.get({ id: previousFactId });
    if (!predecessor) {
      throw new Error(`Predecessor fact not found: ${previousFactId}`);
    }

    if (
      data.accessScope !== undefined &&
      data.accessScope !== predecessor.accessScope
    ) {
      throw new Error('A fact branch must retain its predecessor accessScope');
    }

    // Pre-process metadata if it's an object: the persisted column is a
    // serialized string, so normalize object metadata before create.
    const { metadata, ...rest } = data;
    const createData: SmrtCreateInput<Fact> = { ...rest };
    if (metadata !== undefined) {
      createData.metadata =
        typeof metadata === 'string' ? metadata : JSON.stringify(metadata);
    }

    // Create successor fact with previousFactId and evolutionType
    const successor = await this.create({
      ...createData,
      accessScope: predecessor.accessScope,
      previousFactId,
      evolutionType,
      status: data.status || 'active',
      _skipAutoEmbeddings: true,
    });

    // Generate embeddings for the successor fact
    try {
      await successor.generateEmbeddings();
    } catch {
      // Embedding generation may fail if no provider is configured
    }

    // Mark predecessor as superseded if correction or contradiction
    if (evolutionType === 'correction' || evolutionType === 'contradiction') {
      predecessor.status = 'superseded';
      await predecessor.save();
    }

    return successor;
  }

  /**
   * Supersede an existing fact with revision/idempotency guards and provenance
   * references, creating a `correction` successor and notifying optional
   * post-commit nomination sinks (#6562).
   */
  async supersedeFactWithProvenance(
    input: FactSupersessionInput,
  ): Promise<FactSupersessionReceipt> {
    return supersedeFactWithProvenance(this, input);
  }

  /**
   * Walk up the evolution chain via previousFactId, returning the
   * predecessors followed by the current fact in order.
   *
   * @returns Array ordered from root (original) → current fact.
   */
  async getEvolutionChain(factId: string): Promise<Fact[]> {
    const chain: Fact[] = [];
    const visited = new Set<string>();
    let currentId: string = factId;

    // Walk up the chain via previousFactId
    while (currentId) {
      if (visited.has(currentId)) break;
      visited.add(currentId);
      const fact = await this.get({ id: currentId });
      if (!fact) {
        break;
      }
      chain.unshift(fact); // prepend to get root->current order
      currentId = fact.previousFactId;
    }

    return chain;
  }

  /**
   * Walk down successors to find the latest (highest confidence) leaf.
   * At each level, picks the successor with the highest confidence score.
   */
  async getLatestInChain(factId: string): Promise<Fact> {
    let current = await this.get({ id: factId });
    if (!current) {
      throw new Error(`Fact not found: ${factId}`);
    }

    const visited = new Set<string>();
    while (true) {
      const currentId = current.id as string;
      if (visited.has(currentId)) break;
      visited.add(currentId);

      const successors = await this.getSuccessors(currentId);
      if (successors.length === 0) {
        break;
      }

      // Pick successor with highest confidence
      let best = successors[0];
      for (let i = 1; i < successors.length; i++) {
        if (successors[i].confidence > best.confidence) {
          best = successors[i];
        }
      }
      current = best;
    }

    return current;
  }

  /**
   * Find the root of the chain via `getEvolutionChain`, then collect every
   * successor iteratively via BFS (queue-based, with a `visited` set for
   * cycle protection). Returns the full tree as a flat array in BFS
   * order — root first, then each level of successors.
   */
  async getEvolutionTree(factId: string): Promise<Fact[]> {
    // Find root
    const chain = await this.getEvolutionChain(factId);
    if (chain.length === 0) {
      return [];
    }

    const root = chain[0];
    const tree: Fact[] = [];

    // BFS to collect all descendants with cycle protection
    const visited = new Set<string>();
    const queue: Fact[] = [root];
    while (queue.length > 0) {
      const node = queue.shift();
      if (!node) {
        continue;
      }
      const nodeId = node.id as string;
      if (visited.has(nodeId)) continue;
      visited.add(nodeId);
      tree.push(node);
      const successors = await this.getSuccessors(nodeId);
      queue.push(...successors);
    }

    return tree;
  }

  // =========================================================================
  // Confidence Scoring (Phase 1d)
  // =========================================================================

  /**
   * Recalculate confidence score for a fact based on its sources.
   * Uses calculateConfidence from utils.ts with data from FactSourceCollection.
   */
  async recalculateConfidence(factId: string): Promise<number> {
    const fact = await this.get({ id: factId });
    if (!fact) {
      throw new Error(`Fact not found: ${factId}`);
    }

    const sourceCollection = await FactSourceCollection.create(this.options);
    const sources = await sourceCollection.getForFact(factId);

    const sourceCount = sources.length;
    const avgCredibility =
      sourceCount > 0
        ? sources.reduce((sum, s) => sum + s.credibility, 0) / sourceCount
        : 0.5;

    // Calculate days since most recent source
    let daysSinceLastSource = 0;
    if (sourceCount > 0) {
      const now = new Date();
      const toDate = (val: unknown): Date => {
        if (val instanceof Date) return val;
        if (val) return new Date(val as string);
        return new Date();
      };
      const latestSource = sources.reduce((latest, s) => {
        return toDate(s.extractedAt) > toDate(latest.extractedAt) ? s : latest;
      }, sources[0]);
      const latestDate = toDate(latestSource.extractedAt);
      daysSinceLastSource =
        (now.getTime() - latestDate.getTime()) / (1000 * 60 * 60 * 24);
    }

    // Get corroboration score from metadata if available
    const metadata = fact.getMetadata();
    const corroborationScore = metadata.corroborationScore ?? 0;

    const confidence = calculateConfidence({
      sourceCount,
      avgSourceCredibility: avgCredibility,
      daysSinceLastSource,
      corroborationScore,
    });

    // Update fact confidence and source count
    fact.confidence = confidence;
    fact.sourceCount = sourceCount;
    await fact.save();

    return confidence;
  }

  // =========================================================================
  // Entity Briefing
  // =========================================================================

  /**
   * Get a briefing of all facts related to a given entity.
   * Finds all FactSubject links for the entity, loads corresponding facts,
   * and returns summary statistics.
   */
  async getEntityBriefing(
    entityType: string,
    entityId: string,
  ): Promise<EntityBriefing> {
    const subjectCollection = await FactSubjectCollection.create(this.options);
    const subjects = await subjectCollection.getForEntity(entityType, entityId);

    const facts: Fact[] = [];
    const byType: Record<string, number> = {};
    const byStatus: Record<string, number> = {};

    const factIds = [...new Set(subjects.map((s) => s.factId))];
    const loaded = await Promise.all(factIds.map((id) => this.get({ id })));
    for (const fact of loaded) {
      if (fact) {
        facts.push(fact);
        byType[fact.type] = (byType[fact.type] || 0) + 1;
        byStatus[fact.status] = (byStatus[fact.status] || 0) + 1;
      }
    }

    return {
      entityType,
      entityId,
      facts,
      totalCount: facts.length,
      byType,
      byStatus,
    };
  }
}

export interface FactCollection {
  create(...args: FactCreateArguments<Fact>): Promise<Fact>;
}
