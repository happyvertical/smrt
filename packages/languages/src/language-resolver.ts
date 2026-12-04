import { getPackageConfig } from '@happyvertical/smrt-config';
import { getTenantId } from '@happyvertical/smrt-tenancy';
import {
  getCachedLanguage,
  getLanguageCacheGeneration,
  invalidateLanguageCache,
  setCachedLanguage,
} from './cache.js';
import { LanguageOverrideCollection } from './collections/LanguageOverrideCollection.js';
import { LanguageRegistry } from './language-registry.js';
import type {
  LanguageCacheValue,
  LanguagesPackageConfig,
  ResolvedLanguageString,
  ResolveLanguageStringOptions,
  ResolveLanguageStringsOptions,
} from './types.js';
import {
  buildLocaleFallbackChain,
  normalizeLocale,
  renderTemplate,
} from './utils.js';

const DEFAULT_LOCALE = 'en';

function getLanguagesConfig(): LanguagesPackageConfig {
  return getPackageConfig<LanguagesPackageConfig>('languages', {
    defaultLocale: DEFAULT_LOCALE,
    overrides: {},
  });
}

interface ResolutionAttempt {
  template: string | null;
  source: ResolvedLanguageString['source'];
  resolvedFromLocale: string;
}

async function resolveBaseForLocale(
  key: string,
  locale: string,
  options: ResolveLanguageStringOptions,
  config: LanguagesPackageConfig,
): Promise<ResolutionAttempt> {
  const tenantId =
    options.tenantId !== undefined ? options.tenantId : (getTenantId() ?? null);

  let collection: LanguageOverrideCollection | null = null;
  if (options.db) {
    collection = await LanguageOverrideCollection.create({
      db: options.db,
    });
  }

  const cacheDb = options.codeDefaults ?? collection?.db ?? options.db;
  const cached = options.codeDefaults
    ? undefined
    : getCachedLanguage(key, locale, tenantId, cacheDb);
  if (cached) {
    return {
      template: cached.template,
      source: cached.source,
      resolvedFromLocale: cached.resolvedFromLocale,
    };
  }

  // Capture the invalidation generation before the asynchronous layer loads. A
  // write that lands while they are in flight bumps it, and the cache write in
  // `finalize` is then refused rather than repopulating the entry the write
  // just invalidated with the pre-write value.
  const loadedAtGeneration = getLanguageCacheGeneration(key, locale, cacheDb);

  // 1. Tenant override (highest precedence among stored layers).
  if (collection && tenantId) {
    const tenantOverride = await collection.getTenantOverride(
      key,
      locale,
      tenantId,
    );
    if (tenantOverride) {
      return finalize({
        key,
        locale,
        tenantId,
        db: cacheDb,
        loadedAtGeneration,
        attempt: {
          template: tenantOverride.template,
          source: 'tenant',
          resolvedFromLocale: locale,
        },
      });
    }
  }

  // 2. App-level override (incl. AI auto-translations).
  if (collection) {
    const appOverride = await collection.getAppOverride(key, locale);
    if (appOverride) {
      return finalize({
        key,
        locale,
        tenantId,
        db: cacheDb,
        loadedAtGeneration,
        attempt: {
          template: appOverride.template,
          source: 'app',
          resolvedFromLocale: locale,
        },
      });
    }
  }

  // 3. File-config override. Locale keys in user-authored config files
  // commonly come in mixed case (`fr-ca`, `Fr-CA`, etc.); normalize lookup so
  // config matches the same way the DB and code-default layers do.
  const configForKey = config.overrides?.[key];
  const configTemplate = lookupNormalizedLocale(configForKey, locale);
  if (typeof configTemplate === 'string') {
    return finalize({
      key,
      locale,
      tenantId,
      db: cacheDb,
      loadedAtGeneration,
      attempt: {
        template: configTemplate,
        source: 'config',
        resolvedFromLocale: locale,
      },
    });
  }

  // 4. Code default.
  const definition = options.codeDefaults
    ? options.codeDefaults.find(
        (entry) =>
          entry.key === key && normalizeLocale(entry.locale) === locale,
      )
    : LanguageRegistry.get(key, locale);
  if (definition) {
    return finalize({
      key,
      locale,
      tenantId,
      db: cacheDb,
      loadedAtGeneration,
      attempt: {
        template: definition.template,
        source: 'code',
        resolvedFromLocale: locale,
      },
    });
  }

  return {
    template: null,
    source: 'missing',
    resolvedFromLocale: locale,
  };
}

function lookupNormalizedLocale(
  bag: Record<string, string> | undefined,
  locale: string,
): string | undefined {
  if (!bag) return undefined;
  // Fast path: exact match (most file configs use the canonical form).
  if (typeof bag[locale] === 'string') return bag[locale];
  for (const [candidate, template] of Object.entries(bag)) {
    if (normalizeLocale(candidate) === locale) {
      return template;
    }
  }
  return undefined;
}

function finalize(args: {
  key: string;
  locale: string;
  tenantId: string | null;
  db: unknown;
  attempt: ResolutionAttempt;
  loadedAtGeneration: number;
}): ResolutionAttempt {
  if (args.attempt.template !== null) {
    const value: LanguageCacheValue = {
      key: args.key,
      locale: args.locale,
      template: args.attempt.template,
      source: args.attempt.source,
      resolvedFromLocale: args.attempt.resolvedFromLocale,
    };
    setCachedLanguage(
      args.key,
      args.locale,
      args.tenantId,
      args.db,
      value,
      args.loadedAtGeneration,
    );
  }
  return args.attempt;
}

export async function resolveLanguageString(
  key: string,
  options: ResolveLanguageStringOptions = {},
): Promise<ResolvedLanguageString> {
  if (!key || key.trim() === '') {
    throw new Error('resolveLanguageString requires a non-empty key');
  }

  const config = getLanguagesConfig();
  const defaultLocale = normalizeLocale(
    options.defaultLocale ?? config.defaultLocale ?? DEFAULT_LOCALE,
  );
  const requested = normalizeLocale(options.locale ?? defaultLocale);

  // Runtime override always wins, regardless of locale chain.
  if (typeof options.overrides?.template === 'string') {
    return {
      key,
      locale: requested,
      template: options.overrides.template,
      text: renderTemplate(options.overrides.template, options.vars),
      resolvedFromLocale: requested,
      source: 'runtime',
    };
  }

  const chain = buildLocaleFallbackChain(requested, defaultLocale);

  let firstHit: ResolutionAttempt | null = null;
  let firstLocale = requested;
  for (const locale of chain) {
    const attempt = await resolveBaseForLocale(key, locale, options, config);
    if (attempt.template !== null) {
      firstHit = attempt;
      firstLocale = locale;
      break;
    }
  }

  if (!firstHit) {
    if (options.strict) {
      throw new Error(
        `Language string "${key}" has no resolution for locale "${requested}"`,
      );
    }
    // Soft-miss: enqueue translation if the requested locale differs from the
    // default and a default-locale source exists. Failure of the enqueue path
    // must never break resolution — we still return the key as the rendered
    // text so the UI degrades gracefully.
    await tryEnqueueTranslation({
      key,
      requestedLocale: requested,
      defaultLocale,
      options,
    });
    return {
      key,
      locale: requested,
      template: key,
      text: key,
      resolvedFromLocale: requested,
      source: 'missing',
    };
  }

  // Hit at a fallback locale that isn't the requested one — fire-and-forget a
  // translation job for the requested target.
  if (firstLocale !== requested) {
    await tryEnqueueTranslation({
      key,
      requestedLocale: requested,
      defaultLocale,
      options,
    });
    return {
      key,
      locale: requested,
      template: firstHit.template ?? key,
      text: renderTemplate(firstHit.template ?? key, options.vars),
      resolvedFromLocale: firstLocale,
      source: 'fallback',
    };
  }

  return {
    key,
    locale: requested,
    template: firstHit.template ?? key,
    text: renderTemplate(firstHit.template ?? key, options.vars),
    resolvedFromLocale: firstLocale,
    source: firstHit.source,
  };
}

/**
 * Best-effort enqueue of an AI translation job. Wrapped so resolution never
 * fails because of an enqueue error, missing optional dependency, etc.
 *
 * The actual job machinery lives in `./jobs/translation-job.ts` and is loaded
 * lazily so the resolver does not pull `@happyvertical/ai` into the import
 * graph for synchronous resolves that never miss.
 */
async function tryEnqueueTranslation(args: {
  key: string;
  requestedLocale: string;
  defaultLocale: string;
  options: ResolveLanguageStringOptions;
}): Promise<void> {
  if (
    args.options.suppressAutoTranslate ||
    args.options.codeDefaults ||
    !args.options.db
  ) {
    // Without a DB we cannot persist a job; skip silently — resolver still
    // returns a fallback to the caller.
    return;
  }
  if (normalizeLocale(args.requestedLocale) === args.defaultLocale) {
    return;
  }

  const ambientTenant = getTenantId();
  const tenantId =
    args.options.tenantId !== undefined
      ? args.options.tenantId
      : (ambientTenant ?? null);
  // The resolver can still show an app fallback for this malformed scope.
  if (tenantId === '') return;

  // An app lookup does not authorize leaving the active tenant for enqueue.
  // Superadmin bypass retains that tenant and the job insert can still stamp
  // it on the row. Stop before preparing revisions for an app-scoped job.
  if (tenantId === null && ambientTenant) return;

  try {
    const { enqueueTranslationJob } = await import('./jobs/translation-job.js');
    await enqueueTranslationJob({
      key: args.key,
      targetLocale: args.requestedLocale,
      sourceLocale: args.defaultLocale,
      tenantId,
      db: args.options.db,
    });
  } catch {
    // Enqueueing must never break resolution.
  }
}

export function invalidateResolvedLanguageCache(
  key: string,
  locale: string,
  tenantId: string | null | undefined,
  db: unknown,
): void {
  invalidateLanguageCache(key, locale, tenantId, db);
}

/**
 * Resolve a complete read-only interface inventory using at most two scoped
 * override reads. Maps live only for this call: no tenant/catalog/global cache
 * is reused, and missing/fallback entries never enqueue translation jobs.
 */
export async function resolveLanguageStrings(
  keys: readonly string[],
  options: ResolveLanguageStringsOptions = {},
): Promise<Record<string, ResolvedLanguageString>> {
  if (keys.some((key) => typeof key !== 'string' || !key.trim())) {
    throw new Error('resolveLanguageStrings requires non-empty keys');
  }
  const targetKeys = [...new Set(keys)];
  if (!targetKeys.length) return {};
  const config = getLanguagesConfig();
  const defaultLocale = normalizeLocale(
    options.defaultLocale ?? config.defaultLocale ?? DEFAULT_LOCALE,
  );
  const requested = normalizeLocale(options.locale ?? defaultLocale);
  const result = (
    key: string,
    template: string,
    source: ResolvedLanguageString['source'],
    resolvedFromLocale: string,
  ): ResolvedLanguageString => ({
    key,
    locale: requested,
    template,
    text: renderTemplate(template, options.vars),
    source,
    resolvedFromLocale,
  });
  if (typeof options.overrides?.template === 'string') {
    const template = options.overrides.template;
    return Object.fromEntries(
      targetKeys.map((key) => [
        key,
        result(key, template, 'runtime', requested),
      ]),
    );
  }
  const chain = buildLocaleFallbackChain(requested, defaultLocale);
  const identity = (key: string, locale: string) =>
    JSON.stringify([key, normalizeLocale(locale)]);
  const useCodeDefaults = options.codeDefaults !== undefined;
  const code = new Map<string, string>();
  for (const definition of options.codeDefaults ?? []) {
    const id = identity(definition.key, definition.locale);
    if (!code.has(id)) code.set(id, definition.template);
  }
  const configured = new Map<string, string>();
  for (const key of targetKeys) {
    for (const locale of chain) {
      const template = lookupNormalizedLocale(config.overrides?.[key], locale);
      if (typeof template === 'string')
        configured.set(identity(key, locale), template);
    }
  }
  const tenantId =
    options.tenantId !== undefined ? options.tenantId : (getTenantId() ?? null);
  const app = new Map<string, string>();
  const tenant = new Map<string, string>();
  if (options.db) {
    const collection = await LanguageOverrideCollection.create({
      db: options.db,
      defaultListLimit: undefined,
      maxListLimit: undefined,
    });
    // Public, scope-filtered reads use the caller's DB/transaction. No query is
    // issued per key, and another tenant's rows are never loaded.
    const appRows = await collection.list({ where: { tenantId: null } });
    for (const row of appRows)
      app.set(identity(row.key, row.locale), row.template);
    if (tenantId) {
      const tenantRows = await collection.listTenantOverrides(tenantId);
      for (const row of tenantRows)
        tenant.set(identity(row.key, row.locale), row.template);
    }
  }
  return Object.fromEntries(
    targetKeys.map((key) => {
      for (const locale of chain) {
        const id = identity(key, locale);
        const layers: [ResolvedLanguageString['source'], string | undefined][] =
          [
            ['tenant', tenant.get(id)],
            ['app', app.get(id)],
            ['config', configured.get(id)],
            [
              'code',
              useCodeDefaults
                ? code.get(id)
                : LanguageRegistry.get(key, locale)?.template,
            ],
          ];
        for (const [source, template] of layers) {
          if (template !== undefined)
            return [
              key,
              result(
                key,
                template,
                locale === requested ? source : 'fallback',
                locale,
              ),
            ];
        }
      }
      if (options.strict)
        throw new Error(
          `Language string "${key}" has no resolution for locale "${requested}"`,
        );
      return [key, result(key, key, 'missing', requested)];
    }),
  );
}
