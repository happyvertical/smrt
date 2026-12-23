import { type GetAIOptions, getAI } from '@happyvertical/ai';
import { getPackageConfig } from '@happyvertical/smrt-config';
import {
  resolveInferenceTarget,
  type SmrtClassOptions,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import { FeatureResolver } from '@happyvertical/smrt-features';
import {
  getActiveJobExecutionContext,
  isRunnerExecutionContext,
  type JobExecutionContext,
  SmrtJobCollection,
} from '@happyvertical/smrt-jobs';
import { definePrompt, resolvePrompt } from '@happyvertical/smrt-prompts';
import { validateMessagePlaceholders } from '@happyvertical/smrt-ui/i18n/catalog';
import { invalidateLanguageCache } from '../cache.js';
import { LanguageOverrideCollection } from '../collections/LanguageOverrideCollection.js';
import { buildTenantGlossary } from '../glossary.js';
import {
  areLanguageRevisionsCurrent,
  captureLanguageRevision,
  capturePristineLanguageRevision,
  commitGeneratedLanguage,
  type LanguageMutationScope,
} from '../language-mutations.js';
import { LanguageRegistry } from '../language-registry.js';
import type {
  LanguagesPackageConfig,
  TranslationJobPayload,
} from '../types.js';
import {
  buildTranslationJobId,
  computeSourceHash,
  normalizeLocale,
} from '../utils.js';

/** Feature flag key honored as the kill-switch for AI auto-translation. */
export const AUTO_TRANSLATE_FEATURE_KEY = 'smrt-languages.auto_translate';

/**
 * Prompt key registered with `smrt-prompts` so ops can tune the AI translation
 * style without redeploying. The prompt itself is referenced by the job
 * handler when calling `@happyvertical/ai`.
 */
export const TRANSLATION_PROMPT_KEY = 'smrt-languages.translation';

/**
 * Brace-containing example values that must reach the model verbatim. The
 * prompt renderer treats every `{...}` as a variable, so anything we want the
 * model to literally see (the placeholder syntax we're asking it to preserve,
 * the JSON shape we're asking it to return) is injected via a variable rather
 * than being baked into the static template.
 */
const PLACEHOLDER_EXAMPLE = '"{name}"';
const RESPONSE_SHAPE_EXAMPLE = '{"translation": "Hola, {name}"}';

definePrompt({
  key: TRANSLATION_PROMPT_KEY,
  template:
    'You translate user-facing application strings from {sourceLocale} to {targetLocale}.\n' +
    'Preserve any placeholders such as {placeholderExample} exactly as they appear, including the braces. Do not add markup or commentary.\n' +
    'Match the organization glossary where applicable:\n{glossary}\n' +
    'String to translate: "{template}"\n' +
    'Reply with a JSON object shaped like {responseShapeExample} where the translation field is your translated string.',
  ai: { profile: 'good', latency: 'background' },
  editable: {
    template: true,
    profile: true,
    model: true,
    params: true,
  },
});

/**
 * SmrtObject that owns the translation job's `execute` method. The TaskRunner
 * resolves jobs by `objectType` so the registered class name needs to match
 * what `enqueueTranslationJob` writes.
 */
@smrt({
  api: { include: [] },
  cli: { include: [] },
  mcp: { include: [] },
})
export class LanguageTranslationTask extends SmrtObject {
  /** The only method a persisted job row may invoke. */
  static backgroundEligibleMethods: ReadonlyArray<string> = ['execute'];

  /**
   * Job-runner entrypoint. Reads the translation payload, calls
   * `@happyvertical/ai`, and upserts a `LanguageOverride` row.
   */
  async execute(args: TranslationJobPayload): Promise<{
    skipped?: 'feature_disabled' | 'not_supported' | 'budget' | 'stale';
    template?: string;
  }> {
    if (
      !args ||
      [
        'key',
        'targetLocale',
        'sourceLocale',
        'sourceTemplate',
        'sourceHash',
      ].some(
        (field) =>
          typeof args[field] !== 'string' || !(args[field] as string).trim(),
      )
    ) {
      throw new Error(
        'LanguageTranslationTask.execute requires a translation payload',
      );
    }

    for (const field of [
      'expectedRevision',
      'expectedAppRevision',
      'glossarySnapshot',
      'glossaryHash',
      'model',
    ] as const) {
      if (args[field] !== undefined && typeof args[field] !== 'string')
        throw new TypeError(`Invalid translation ${field}`);
    }
    if (args.expectedRevision === '' || args.expectedAppRevision === '')
      throw new TypeError('Invalid translation revision');
    const { scope, nativeScoped } = await translationScope(args, this.options);
    const config = getLanguagesConfig();
    const targetLocale = normalizeLocale(args.targetLocale);
    const sourceLocale = normalizeLocale(args.sourceLocale);
    try {
      Intl.getCanonicalLocales(args.targetLocale);
      Intl.getCanonicalLocales(args.sourceLocale);
    } catch {
      throw new TypeError('Invalid translation locale');
    }

    // Locale allowlist (cheap pre-check before any AI / DB work).
    if (
      Array.isArray(config.supportedLocales) &&
      config.supportedLocales.length > 0 &&
      !config.supportedLocales.map(normalizeLocale).includes(targetLocale)
    ) {
      return { skipped: 'not_supported' };
    }

    // Feature flag kill switch (best-effort — never blocks if unavailable).
    if (await isAutoTranslateDisabled(args.tenantId ?? null, this.options)) {
      return { skipped: 'feature_disabled' };
    }

    const overrides = await LanguageOverrideCollection.create(this.options);

    // Fill only exact gaps. Existing human or generated wording remains reviewable.
    const existing =
      scope.type === 'tenant'
        ? await overrides.getTenantOverride(
            args.key,
            targetLocale,
            scope.tenantId,
          )
        : await overrides.getAppOverride(args.key, targetLocale);
    if (existing) {
      return { skipped: 'stale', template: existing.template };
    }
    const capture =
      args._dedupId === buildTranslationJobId(args.key, targetLocale)
        ? capturePristineLanguageRevision
        : captureLanguageRevision;
    const expectedRevision =
      typeof args.expectedRevision === 'string'
        ? args.expectedRevision
        : await capture(this.options, scope, args.key, targetLocale);
    const expectedAppRevision =
      scope.type === 'tenant'
        ? typeof args.expectedAppRevision === 'string'
          ? args.expectedAppRevision
          : await capture(this.options, { type: 'app' }, args.key, targetLocale)
        : undefined;
    if (expectedRevision === null || expectedAppRevision === null) {
      return { skipped: 'stale' };
    }

    if (args.sourceHash !== computeSourceHash(args.sourceTemplate))
      throw new TypeError('Translation source fingerprint mismatch');

    // Skip stale persisted work before provider use. Writeback still uses
    // the transactional fence because a reset can race this read.
    if (
      nativeScoped &&
      !(await areLanguageRevisionsCurrent(this.options, scope, {
        key: args.key,
        locale: targetLocale,
        expectedRevision,
        expectedAppRevision,
      }))
    ) {
      return { skipped: 'stale' };
    }

    // Per-tenant daily budget.
    if (
      args.tenantId &&
      typeof config.translationBudgetPerTenantPerDay === 'number'
    ) {
      const used = await countTodayTenantTranslations(
        this.options,
        args.tenantId,
      );
      if (used >= config.translationBudgetPerTenantPerDay) {
        return { skipped: 'budget' };
      }
    }

    // Build glossary from tenant overrides (no-op when no tenant context).
    let glossary = '';
    if (typeof args.glossarySnapshot === 'string') {
      if (computeSourceHash(args.glossarySnapshot) !== args.glossaryHash)
        throw new Error('Translation glossary snapshot integrity mismatch');
      glossary = args.glossarySnapshot;
    } else if (args.tenantId) {
      const tenantOverrides = await overrides.listTenantOverrides(
        args.tenantId,
      );
      glossary = buildTenantGlossary(tenantOverrides, {
        sourceLocale,
        targetLocale,
        max: 25,
      });
    }
    if (!glossary) {
      glossary = '(no organization glossary)';
    }

    // Pass the task's DB into resolvePrompt so any app/tenant-level prompt
    // overrides stored in `_smrt_prompt_overrides` are honored — that's the
    // whole reason we register the translation prompt with smrt-prompts in
    // the first place.
    const prompt = await resolvePrompt(TRANSLATION_PROMPT_KEY, {
      db: this.options.db,
      tenantId: args.tenantId ?? null,
      variables: {
        sourceLocale,
        targetLocale,
        template: args.sourceTemplate,
        glossary,
        placeholderExample: PLACEHOLDER_EXAMPLE,
        responseShapeExample: RESPONSE_SHAPE_EXAMPLE,
      },
    });

    // Single merged AI config: per-job model override (`args.model`) wins
    // over the prompt's `ai.model`, and the same merge feeds both `getAI()`
    // (client construction) and `ai.message()` (request options) so the
    // override actually takes effect end-to-end. A bound target's model wins
    // in both places.
    const promptAi = (prompt.ai ?? {}) as Record<string, unknown>;
    // A per-call getAI() client cannot pick an inference tier (#4750), so the
    // tier routing keys never reach the provider; usageTags still forward.
    const {
      tier: _tier,
      promptKey: _promptKey,
      latency: _latency,
      ...routedAi
    } = promptAi;
    const mergedAiConfig: Record<string, unknown> = { ...routedAi };
    if (args.model) mergedAiConfig.model = args.model;

    // A stored tenant binding (#4756, the registered inference resolver)
    // replaces the provider; app tier bindings never replace the prompt's
    // own model. The job runs without a principal, so no user layer applies.
    const target = await resolveInferenceTarget({
      base: mergedAiConfig,
      tenantId: args.tenantId ?? null,
      className: 'LanguageTranslationTask',
      promptKey: TRANSLATION_PROMPT_KEY,
      appBindings: false,
    });
    const clientConfig = target.options ?? mergedAiConfig;
    // Usage lands in `_smrt_ai_usage` through this task's pipeline (#3077),
    // attributed to the requesting tenant with the binding's tags.
    // Transcripts (#4780), while the app enables them, follow the same
    // tenant as the usage row.
    const ai = this.transcriptClient(
      await getAI(
        this.withAiUsage(clientConfig, {
          tenantId: args.tenantId ?? null,
          tags: target.usageTags,
        }) as unknown as GetAIOptions,
      ),
      undefined,
      {
        tenantId: () => args.tenantId ?? null,
        // The bound key (a tenant or user binding's) is masked exactly.
        secrets: () =>
          typeof clientConfig.apiKey === 'string' ? [clientConfig.apiKey] : [],
      },
    );

    const { onUsage: _onUsage, ...callConfig } = target.bound
      ? { ...mergedAiConfig, model: clientConfig.model }
      : mergedAiConfig;
    const message = await ai.message(prompt.text, {
      ...callConfig,
      responseFormat: { type: 'json_object' },
    });

    const translated = parseTranslationResponse(message);
    if (!translated) {
      throw new Error(
        `LanguageTranslationTask: AI returned no usable translation for "${args.key}" → ${targetLocale}`,
      );
    }

    if (!validateMessagePlaceholders(args.sourceTemplate, translated)) {
      throw new Error('Translation placeholders do not match the source');
    }

    if (containsObviousMarkupLeak(translated)) {
      throw new Error(
        `LanguageTranslationTask: refusing to persist suspicious translation for "${args.key}"`,
      );
    }

    // Persist the model that actually produced the translation, not just the
    // prompt's default — `args.model` overrides the prompt's `ai.model`.
    const aiModel =
      (clientConfig.model as string | undefined) ??
      (promptAi.model as string | undefined) ??
      null;
    const sourceHash =
      args.sourceHash || computeSourceHash(args.sourceTemplate);

    const written = await commitGeneratedLanguage(this.options, scope, {
      key: args.key,
      locale: targetLocale,
      template: translated,
      expectedRevision,
      expectedAppRevision,
      sourceHash,
      aiModel,
    });
    if (!written) return { skipped: 'stale' };
    invalidateLanguageCache(
      args.key,
      targetLocale,
      args.tenantId ?? null,
      this.db,
    );
    return { template: translated };
  }
}

export interface EnqueueTranslationOptions {
  key: string;
  targetLocale: string;
  sourceLocale?: string;
  tenantId?: string | null;
  db: SmrtClassOptions['db'];
  /** Trusted admin source snapshot; never accept templates from a request body. */
  sourceTemplate?: string;
  /**
   * Trusted in-process persistence boundary supplied only after authorization.
   * Not a JSON option or bypass flag; never included in job identity or args.
   * Preparation (feature flags, revisions and glossary) remains in caller context.
   */
  runJobPersistence?: <T>(persist: () => Promise<T>) => Promise<T>;
  /** @deprecated Completed/failed attempts can always retry; active jobs always deduplicate. */
  force?: boolean;
}

/**
 * Enqueue a translation job for `(key, targetLocale)`, deduplicated against
 * any already-pending job for the same target. Returns the (possibly existing)
 * job's database ID, suitable for scoped progress queries.
 */
export async function enqueueTranslationJob(
  options: EnqueueTranslationOptions,
): Promise<{ id: string; status: 'enqueued' | 'duplicate' | 'skipped' }> {
  if (options.tenantId === '')
    throw new TypeError('Invalid translation tenant');

  const targetLocale = normalizeLocale(options.targetLocale);
  const sourceLocale = normalizeLocale(options.sourceLocale ?? 'en');
  const scope: LanguageMutationScope = options.tenantId
    ? { type: 'tenant', tenantId: options.tenantId }
    : { type: 'app' };
  const dedupId = scopedTranslationJobId(options.key, targetLocale, scope);

  const definition =
    options.sourceTemplate !== undefined
      ? {
          template: options.sourceTemplate,
          sourceHash: computeSourceHash(options.sourceTemplate),
        }
      : LanguageRegistry.get(options.key, sourceLocale);
  if (!definition) {
    return { id: dedupId, status: 'skipped' };
  }

  const config = getLanguagesConfig();
  if (
    Array.isArray(config.supportedLocales) &&
    config.supportedLocales.length > 0 &&
    !config.supportedLocales.map(normalizeLocale).includes(targetLocale)
  ) {
    return { id: dedupId, status: 'skipped' };
  }

  if (
    await isAutoTranslateDisabled(options.tenantId ?? null, { db: options.db })
  ) {
    return { id: dedupId, status: 'skipped' };
  }
  const expectedRevision = await captureLanguageRevision(
    { db: options.db },
    scope,
    options.key,
    targetLocale,
  );

  const expectedAppRevision =
    scope.type === 'tenant'
      ? await captureLanguageRevision(
          { db: options.db },
          { type: 'app' },
          options.key,
          targetLocale,
        )
      : undefined;
  const overrides = await LanguageOverrideCollection.create({ db: options.db });
  const glossarySnapshot =
    scope.type === 'tenant'
      ? buildTenantGlossary(
          await overrides.listTenantOverrides(scope.tenantId),
          { sourceLocale, targetLocale, max: 25 },
        )
      : '';
  const enqueueToken = crypto.randomUUID();
  const payload: TranslationJobPayload = {
    enqueueToken,
    expectedAppRevision,
    glossarySnapshot,
    glossaryHash: computeSourceHash(glossarySnapshot),
    key: options.key,
    sourceLocale,
    sourceTemplate: definition.template,
    sourceHash: definition.sourceHash,
    targetLocale,
    tenantId: options.tenantId ?? null,
    scope,
    expectedRevision,
  };

  // Stamp tenantId on the SmrtJob row so the per-tenant daily budget query
  // (which filters by `tenantId`) actually counts this job. SmrtJob.save()
  // will fall back to `getTenantId()` from AsyncLocalStorage when undefined,
  // but we may be enqueueing from outside a tenant context (e.g. resolver
  // miss with an explicit tenantId option), so set it explicitly here.
  const persist = async () => {
    const jobs = await SmrtJobCollection.create({ db: options.db });
    return jobs.enqueueJob({
      dedupeKey: dedupId,
      queue: 'languages',
      objectType: 'LanguageTranslationTask',
      objectId: null,
      method: 'execute',
      tenantId: options.tenantId ?? null,
      args: { ...payload, _dedupId: dedupId },
      runAt: new Date(),
      priority: 25,
    });
  };
  const job = options.runJobPersistence
    ? await options.runJobPersistence(persist)
    : await persist();
  const duplicate = job.args?.enqueueToken !== enqueueToken;
  return { id: String(job.id), status: duplicate ? 'duplicate' : 'enqueued' };
}

async function countTodayTenantTranslations(
  options: SmrtClassOptions,
  tenantId: string,
): Promise<number> {
  // SmrtCollection.list() encodes operators into the where-clause key (e.g.
  // `'createdAt >='`), not as `{ op, value }` objects — using the wrong shape
  // either throws or matches nothing, and a swallowed failure here silently
  // disables the budget. Let the call propagate so configuration mistakes
  // surface immediately rather than as a missed throttle in production.
  const jobs = await SmrtJobCollection.create({ db: options.db });
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);
  const rows = await jobs.list({
    where: {
      objectType: 'LanguageTranslationTask',
      method: 'execute',
      tenantId,
      'createdAt >=': since.toISOString(),
    },
  });
  return rows.length;
}

function getLanguagesConfig(): LanguagesPackageConfig {
  return getPackageConfig<LanguagesPackageConfig>('languages', {
    defaultLocale: 'en',
    overrides: {},
  });
}

async function isAutoTranslateDisabled(
  tenantId: string | null,
  options: SmrtClassOptions,
): Promise<boolean> {
  try {
    const resolver = new FeatureResolver(options);
    const enabled = await resolver.isEnabled(AUTO_TRANSLATE_FEATURE_KEY, {
      tenantId: tenantId ?? undefined,
    });
    return enabled === false;
  } catch {
    // If features package can't resolve (no definition synced, etc.), default
    // to enabled — operators opt out by registering the flag.
    return false;
  }
}

function parseTranslationResponse(
  message: string | null | undefined,
): string | null {
  if (!message) return null;

  // We requested `responseFormat: json_object` so the model is supposed to
  // return a JSON object with a `translation` string. If parsing succeeds but
  // the shape is wrong (e.g. `{"text":"Hola"}`), we MUST NOT fall through to
  // the bare-string path — that would persist the whole JSON blob as the
  // translation. Only the parse-failed branch may try to use the raw message
  // as a literal string (some providers occasionally return prose despite
  // the format hint).
  let parseFailed = false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(message);
  } catch {
    parseFailed = true;
  }

  if (!parseFailed) {
    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      typeof (parsed as { translation?: unknown }).translation === 'string'
    ) {
      const cleaned = (parsed as { translation: string }).translation.trim();
      return cleaned.length > 0 ? cleaned : null;
    }
    if (typeof parsed === 'string') {
      const cleaned = parsed.trim();
      return cleaned.length > 0 ? cleaned : null;
    }
    return null;
  }

  const trimmed = String(message).trim();
  return trimmed.length > 0 ? trimmed : null;
}

function containsObviousMarkupLeak(value: string): boolean {
  // Cheap defense: refuse responses that look like raw HTML/system tags. We
  // can tighten this in v1.1 once we have telemetry on real failure modes.
  return /<\/?(script|html|body|iframe|system)/i.test(value);
}

/** Scope participates in the durable dedup slot, payload, glossary and writeback. */
export function scopedTranslationJobId(
  key: string,
  locale: string,
  scope: LanguageMutationScope,
): string {
  return `${buildTranslationJobId(key, locale)}:${computeSourceHash(JSON.stringify(scope)).slice(7)}`;
}

async function translationScope(
  args: TranslationJobPayload,
  options: SmrtClassOptions,
): Promise<{ scope: LanguageMutationScope; nativeScoped: boolean }> {
  const tenantId = args.tenantId ?? null;
  if (
    tenantId !== null &&
    (typeof tenantId !== 'string' || !tenantId.trim() || tenantId === '__app__')
  ) {
    throw new TypeError('Invalid translation tenant');
  }
  const context = getActiveJobExecutionContext();
  const native = isRunnerExecutionContext(context)
    ? { ...context.job }
    : undefined;
  if (native && native.tenantId !== tenantId) {
    throw new TypeError(
      'Translation payload scope does not match native job owner',
    );
  }
  const scope: LanguageMutationScope = tenantId
    ? { type: 'tenant', tenantId }
    : { type: 'app' };
  if (
    args.scope !== undefined &&
    JSON.stringify(args.scope) !== JSON.stringify(scope)
  ) {
    throw new TypeError('Translation payload scope does not match job tenant');
  }
  // Persisted jobs need either the scoped producer identity+scope or the
  // exact baseline contract. Missing identity must not bypass compatibility.
  const scopedIdentity =
    args._dedupId ===
      scopedTranslationJobId(args.key, args.targetLocale, scope) &&
    (!native || args.scope !== undefined);
  if (
    (native || args._dedupId !== undefined) &&
    !scopedIdentity &&
    !(await isBaselineTranslation(args, native, options))
  ) {
    throw new TypeError(
      'Translation payload scope does not match job identity',
    );
  }
  // Native scoped jobs must keep their enqueue-time fence. Only verified
  // legacy jobs and trusted direct calls can capture a missing revision.
  const nativeScoped = Boolean(native) && scopedIdentity;
  if (
    nativeScoped &&
    (args.expectedRevision === undefined ||
      (scope.type === 'tenant' && args.expectedAppRevision === undefined))
  ) {
    throw new TypeError(
      'Native translation job is missing an enqueue-time revision',
    );
  }
  return { scope, nativeScoped };
}

/**
 * The baseline producer persisted exactly these fields and the unscoped ID.
 * Only authentic dispatch can supply native ownership; JSON callers cannot opt
 * into compatibility. Never downgrade a mixed/new payload or restore app writes
 * for tenant jobs. Revision/source/exact-gap guards still run in execute().
 */
async function isBaselineTranslation(
  args: TranslationJobPayload,
  native: JobExecutionContext['job'] | undefined,
  options: SmrtClassOptions,
): Promise<boolean> {
  const fields = [
    'key',
    'sourceLocale',
    'sourceTemplate',
    'sourceHash',
    'targetLocale',
    'tenantId',
    '_dedupId',
  ];
  if (
    !native?.jobId ||
    native.queue !== 'languages' ||
    native.objectType !== 'LanguageTranslationTask' ||
    native.method !== 'execute' ||
    native.tenantId !== args.tenantId ||
    Object.keys(args).length !== fields.length ||
    !fields.every((field) => Object.hasOwn(args, field)) ||
    args.sourceLocale !== normalizeLocale(args.sourceLocale) ||
    args.targetLocale !== normalizeLocale(args.targetLocale) ||
    args._dedupId !== buildTranslationJobId(args.key, args.targetLocale)
  )
    return false;
  // Dispatch strips internal constructor/schedule markers. Validate the raw
  // persisted payload too, and require the native pre-dedup-slot shape so a
  // new job cannot drop its revision/scope JSON and downgrade into this path.
  const jobs = await SmrtJobCollection.create({ db: options.db });
  const rows = await jobs.list({
    where: {
      id: native.jobId,
      tenantId: native.tenantId,
      queue: 'languages',
      objectType: 'LanguageTranslationTask',
      method: 'execute',
      objectId: null,
      dedupeKey: null,
      status: 'running',
      attempts: native.attempt,
    },
    limit: 1,
    cache: false, // Native dispatch proof must bypass model read-through caches.
  });
  const raw = rows[0]?.args;
  return (
    rows.length === 1 &&
    !!raw &&
    Object.keys(raw).length === fields.length &&
    fields.every(
      (field) => Object.hasOwn(raw, field) && raw[field] === args[field],
    )
  );
}
