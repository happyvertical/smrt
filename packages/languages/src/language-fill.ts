import type { SmrtClassOptions } from '@happyvertical/smrt-core';
import { SmrtJobCollection } from '@happyvertical/smrt-jobs';
import { getTenantId, withSystemContext } from '@happyvertical/smrt-tenancy';
import { enqueueTranslationJob } from './jobs/translation-job.js';
import { LanguageSettingsAuthorizationError } from './language-authorization.js';
import type { LanguageMutationScope } from './language-mutations.js';
import { normalizeLocale } from './utils.js';

export interface LanguageFillSelection {
  locale: string;
  keys?: string[];
  search?: string;
  packageName?: string;
}

/** Structural contract keeps the management service off the worker import graph. */
export interface FillSettings {
  getScope(): LanguageMutationScope;
  authorizeOperation(operation: 'fill'): Promise<void>;
  list(options: {
    locale: string;
    search?: string;
    packageName?: string;
  }): Promise<{
    rows: {
      key: string;
      exact: boolean;
    }[];
  }>;
}

export interface LanguageFillProgress {
  id: string;
  key: string;
  locale: string;
  status: string;
  attempts: number;
  error: string | null;
}

/** Bind once on the server from authenticated settings context, never request scope. */
export class LanguageFillCoordinator {
  private readonly scope: LanguageMutationScope;
  private readonly sources: ReadonlyMap<
    string,
    { locale: string; template: string }
  >;

  constructor(
    private readonly settings: FillSettings,
    private readonly options: SmrtClassOptions,
    scope: LanguageMutationScope,
    sources: Iterable<{ key: string; locale: string; template: string }>,
  ) {
    if (
      scope.type !== 'app' &&
      (scope.type !== 'tenant' ||
        !scope.tenantId ||
        scope.tenantId === '__app__')
    ) {
      throw new TypeError('Invalid language fill scope');
    }
    const authenticatedScope = settings.getScope();
    if (
      authenticatedScope.type !== scope.type ||
      (scope.type === 'tenant' &&
        (authenticatedScope.type !== 'tenant' ||
          authenticatedScope.tenantId !== scope.tenantId))
    )
      throw new Error('Fill scope must match authenticated settings scope');
    this.scope = Object.freeze(
      scope.type === 'tenant'
        ? { type: 'tenant', tenantId: scope.tenantId }
        : { type: 'app' },
    );
    this.sources = new Map(
      [...sources].map(({ key, locale, template }) => [
        key,
        { locale, template },
      ]),
    );
  }

  /** Only already-authorized APP job persistence may leave the active tenant. */
  private runJobPersistence<T>(persist: () => Promise<T>): Promise<T> {
    return this.scope.type === 'app' && getTenantId()
      ? withSystemContext(persist)
      : persist();
  }

  private selection(input: LanguageFillSelection): LanguageFillSelection {
    if (!input || typeof input.locale !== 'string' || !input.locale.trim())
      throw new TypeError('A target locale is required');
    try {
      Intl.getCanonicalLocales(input.locale);
    } catch {
      throw new TypeError('Invalid target locale');
    }
    if (
      input.keys !== undefined &&
      (!Array.isArray(input.keys) ||
        input.keys.some((key) => typeof key !== 'string' || !key.trim()))
    )
      throw new TypeError('Invalid selected keys');
    for (const field of ['search', 'packageName'] as const) {
      if (input[field] !== undefined && typeof input[field] !== 'string')
        throw new TypeError(`Invalid ${field}`);
    }
    // Refuse scope smuggling instead of silently ignoring it.
    if (
      Object.keys(input).some(
        (key) => !['locale', 'keys', 'search', 'packageName'].includes(key),
      )
    )
      throw new TypeError('Unknown language fill option');
    return {
      ...input,
      locale: normalizeLocale(input.locale),
      keys: input.keys ? [...new Set(input.keys)] : undefined,
    };
  }

  async preview(input: LanguageFillSelection): Promise<{
    scope: LanguageMutationScope;
    locale: string;
    keys: string[];
    eligibleCount: number;
  }> {
    await this.settings.authorizeOperation('fill');
    const selection = this.selection(input);
    const { rows } = await this.settings.list(selection);
    if (selection.keys?.some((key) => !rows.some((row) => row.key === key)))
      throw new Error('Selected key is outside the current catalog filter');
    const keys = rows
      .filter(
        (row) =>
          !row.exact &&
          this.sources.has(row.key) &&
          (!selection.keys || selection.keys.includes(row.key)),
      )
      .map((row) => row.key);
    return {
      scope: { ...this.scope },
      locale: selection.locale,
      keys,
      eligibleCount: keys.length,
    };
  }

  async enqueue(input: LanguageFillSelection): Promise<{
    jobs: {
      key: string;
      id: string;
      status: 'enqueued' | 'duplicate' | 'skipped';
    }[];
    errors: { key: string; error: string }[];
  }> {
    const preview = await this.preview(input); // recheck authorization and current eligibility
    const jobs: {
      key: string;
      id: string;
      status: 'enqueued' | 'duplicate' | 'skipped';
    }[] = [];
    const errors: { key: string; error: string }[] = [];
    for (const key of preview.keys) {
      const source = this.sources.get(key);
      if (!source) continue;
      try {
        const result = await enqueueTranslationJob({
          db: this.options.db,
          runJobPersistence:
            this.scope.type === 'app'
              ? (persist) => this.runJobPersistence(persist)
              : undefined,
          key,
          targetLocale: preview.locale,
          sourceLocale: source.locale,
          sourceTemplate: source.template,
          tenantId: this.scope.type === 'tenant' ? this.scope.tenantId : null,
        });
        jobs.push({ key, ...result });
      } catch {
        // Provider/SQL diagnostics can contain confidential inputs; details stay server-side.
        errors.push({
          key,
          error: 'Unable to enqueue translation. Retry this entry.',
        });
      }
    }
    return { jobs, errors };
  }

  /** Retry runs the same eligibility/dedup checks; completed work never overwrites edits. */
  async retry(input: LanguageFillSelection) {
    return this.enqueue(input);
  }

  async progress(ids: string[]): Promise<LanguageFillProgress[]> {
    await this.settings.authorizeOperation('fill');
    if (
      !Array.isArray(ids) ||
      ids.length > 1000 ||
      ids.some((id) => typeof id !== 'string' || !id.trim())
    )
      throw new TypeError('Invalid translation job IDs');
    if (!ids.length) return [];
    const rows = await this.runJobPersistence(async () => {
      const jobs = await SmrtJobCollection.create(this.options);
      // Scope belongs in SQL, before any model/payload can reach this response.
      return jobs.list({
        where: {
          id: [...new Set(ids)],
          tenantId: this.scope.type === 'tenant' ? this.scope.tenantId : null,
          queue: 'languages',
          objectType: 'LanguageTranslationTask',
          method: 'execute',
        },
        limit: 1000,
      });
    });
    if (
      rows.length !== new Set(ids).size ||
      rows.some(
        (job) => JSON.stringify(job.args?.scope) !== JSON.stringify(this.scope),
      )
    ) {
      throw new LanguageSettingsAuthorizationError();
    }
    return rows
      .filter(
        (job) => JSON.stringify(job.args?.scope) === JSON.stringify(this.scope),
      )
      .map((job) => ({
        id: String(job.id),
        key: String(job.args?.key ?? ''),
        locale: String(job.args?.targetLocale ?? ''),
        status: job.status,
        attempts: job.attempts,
        error: job.lastError ? 'Translation failed. Retry this entry.' : null,
      }));
  }
}
