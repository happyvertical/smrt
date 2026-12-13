import { getPackageConfig } from '@happyvertical/smrt-config';
import {
  type SmrtClassOptions,
  SmrtCollection,
} from '@happyvertical/smrt-core';
import { validateMessagePlaceholders } from '@happyvertical/smrt-ui/i18n/catalog';
import { LanguageOverrideCollection } from './collections/LanguageOverrideCollection.js';
import { LanguageSettingsAuthorizationError } from './language-authorization.js';
import { withLanguageMutation } from './language-mutations.js';
import type { LanguageOverride } from './models/LanguageOverride.js';
import { LanguagePreferences } from './models/LanguagePreferences.js';
import type {
  LanguageCatalog,
  LanguageChoice,
  LanguagePreferencesValue,
  LanguageScope,
  LanguageSettingsAuthorizer,
  LanguageSettingsInventory,
  LanguageSettingsOperation,
  LanguageSettingsRow,
} from './settings-types.js';
import type { LanguagesPackageConfig } from './types.js';
import { buildLocaleFallbackChain, normalizeLocale } from './utils.js';

export { LanguageSettingsAuthorizationError } from './language-authorization.js';

function locale(value: string): string {
  if (typeof value !== 'string' || !value || value !== value.trim())
    throw new Error('Invalid locale');
  return Intl.getCanonicalLocales(value)[0];
}
function preferences(
  value: LanguagePreferencesValue,
): LanguagePreferencesValue {
  if (
    !value ||
    !Array.isArray(value.enabledLocales) ||
    !value.enabledLocales.length
  )
    throw new Error('Enable at least one locale');
  const enabledLocales = [...new Set(value.enabledLocales.map(locale))];
  const defaultLocale = locale(value.defaultLocale);
  if (!enabledLocales.includes(defaultLocale))
    throw new Error('Default locale must be enabled');
  return { defaultLocale, enabledLocales };
}
/** Reuse the catalog/renderer exact-name-set contract, allowing repetition. */
export function validateLanguagePlaceholders(
  source: string,
  template: string,
): void {
  if (
    typeof template !== 'string' ||
    !validateMessagePlaceholders(source, template)
  )
    throw new Error('Translation placeholders must match the source');
}
export interface LanguageSettingsServiceOptions {
  /** Trusted server context, never taken directly from a form body. Immutable per request. */
  scope: LanguageScope;
  catalogs: readonly LanguageCatalog[];
  authorize: LanguageSettingsAuthorizer;
  defaults?: LanguagePreferencesValue;
  configOverrides?: Record<string, Record<string, string>>;
}

/** All management reads and mutations fail closed. No resolution/enqueue side effects. */
export class LanguageSettingsService {
  private constructor(
    private readonly overrides: LanguageOverrideCollection,
    private readonly storedPreferences: SmrtCollection<LanguagePreferences>,
    private readonly options: LanguageSettingsServiceOptions,
  ) {}

  static async create(
    dbOptions: SmrtClassOptions,
    options: LanguageSettingsServiceOptions,
  ): Promise<LanguageSettingsService> {
    const scope = options.scope;
    if (
      !scope ||
      (scope.type !== 'app' && scope.type !== 'tenant') ||
      (scope.type === 'tenant' &&
        (!scope.tenantId ||
          scope.tenantId !== scope.tenantId.trim() ||
          scope.tenantId === '__app__'))
    )
      throw new Error('Invalid language settings scope');
    const config = {
      ...dbOptions,
      defaultListLimit: undefined,
      maxListLimit: undefined,
    };
    const overrides = await LanguageOverrideCollection.create(config);
    class PreferencesCollection extends SmrtCollection<LanguagePreferences> {
      static readonly _itemClass = LanguagePreferences;
    }
    const storedPreferences = await PreferencesCollection.create(config);
    // Copy caller-owned mutable context and catalogs so later request mutation cannot broaden access.
    return new LanguageSettingsService(overrides, storedPreferences, {
      ...options,
      scope: { ...scope },
      catalogs: options.catalogs.map((catalog) => ({
        packageName: catalog.packageName,
        messages: catalog.messages.map((message) => ({ ...message })),
      })),
      configOverrides: structuredClone(
        options.configOverrides ??
          getPackageConfig<LanguagesPackageConfig>('languages', {}).overrides ??
          {},
      ),
      defaults: preferences(
        options.defaults ?? {
          defaultLocale: 'en',
          enabledLocales: ['en', 'es'],
        },
      ),
    });
  }

  getScope(): LanguageScope {
    return { ...this.options.scope };
  }
  getDbOptions(): SmrtClassOptions {
    return { db: this.overrides.db };
  }

  /** Reuse at AI preview/enqueue boundary; throws before any scoped data is read. */
  async authorizeOperation(
    operation: LanguageSettingsOperation,
  ): Promise<void> {
    let allowed = false;
    try {
      allowed =
        (await this.options.authorize?.({
          operation,
          scope: { ...this.options.scope },
        })) === true;
    } catch {
      /* fail closed */
    }
    if (!allowed) throw new LanguageSettingsAuthorizationError();
  }
  private get tenantId(): string | null {
    return this.options.scope.type === 'tenant'
      ? this.options.scope.tenantId
      : null;
  }
  private get context(): string {
    return this.tenantId ?? '__app__';
  }

  private async readPreferences(): Promise<LanguagePreferencesValue> {
    return (await this.readPolicy()).preferences;
  }
  private async readPolicy(): Promise<
    Pick<LanguageChoice, 'preferences' | 'preferencesSource'>
  > {
    const own = await this.storedPreferences.list({
      where: { context: this.context },
    });
    if (own[0])
      return {
        preferences: own[0].getValue(),
        preferencesSource: this.tenantId ? 'tenant' : 'app',
      };
    if (this.tenantId) {
      const app = await this.storedPreferences.list({
        where: { context: '__app__' },
      });
      if (app[0])
        return { preferences: app[0].getValue(), preferencesSource: 'app' };
    }
    return {
      preferences: preferences(
        this.options.defaults as LanguagePreferencesValue,
      ),
      preferencesSource: 'default',
    };
  }
  /**
   * One user's row of the preferences table, keyed by tenant and user. The
   * user id is trusted server identity, never request input.
   */
  private userContext(userId: string): string {
    const tenantId = this.tenantId;
    if (!tenantId) throw new Error('A user language needs a tenant scope');
    if (
      typeof userId !== 'string' ||
      !userId ||
      userId !== userId.trim() ||
      userId.includes('/') ||
      tenantId.includes('/')
    )
      throw new Error('Invalid user identity');
    return `${tenantId}/user/${userId}`;
  }
  /** The locale this user sees. A disabled stored choice is ignored. */
  async getChoice(userId: string | null): Promise<LanguageChoice> {
    await this.authorizeOperation('read');
    const policy = await this.readPolicy();
    let userLocale: string | null = null;
    if (userId !== null && this.tenantId) {
      const rows = await this.storedPreferences.list({
        where: { context: this.userContext(userId) },
      });
      userLocale = rows[0]?.getValue().defaultLocale ?? null;
    }
    const chosen =
      userLocale !== null &&
      policy.preferences.enabledLocales.includes(userLocale)
        ? userLocale
        : null;
    return {
      ...policy,
      userLocale,
      locale: chosen ?? policy.preferences.defaultLocale,
      source: chosen ? 'user' : policy.preferencesSource,
    };
  }
  /** Store this user's language, or `null` to follow the tenant default. */
  async setUserLocale(userId: string, value: string | null): Promise<void> {
    await this.authorizeOperation('personalize');
    const context = this.userContext(userId);
    const rows = await this.storedPreferences.list({ where: { context } });
    if (value === null) {
      if (rows[0]) await rows[0].delete();
      return;
    }
    const chosen = locale(value);
    if (!(await this.readPreferences()).enabledLocales.includes(chosen))
      throw new Error('Locale is not enabled');
    const next = { defaultLocale: chosen, enabledLocales: [chosen] };
    if (!rows[0]) {
      await this.storedPreferences.create({
        context,
        value: JSON.stringify(next),
      });
      return;
    }
    rows[0].setValue(next);
    await rows[0].save();
  }
  async getPreferences(): Promise<LanguagePreferencesValue> {
    await this.authorizeOperation('read');
    return this.readPreferences();
  }
  async setPreferences(value: LanguagePreferencesValue): Promise<void> {
    await this.authorizeOperation('preferences');
    const valid = preferences(value);
    const rows = await this.storedPreferences.list({
      where: { context: this.context },
    });
    if (!rows[0]) {
      await this.storedPreferences.create({
        context: this.context,
        value: JSON.stringify(valid),
      });
      return;
    }
    const row = rows[0];
    row.setValue(valid);
    // One upsert atomically replaces both settings. No translation rows are removed.
    await row.save();
  }
  async resetPreferences(): Promise<void> {
    await this.authorizeOperation('preferences');
    const rows = await this.storedPreferences.list({
      where: { context: this.context },
    });
    if (rows[0]) await rows[0].delete();
  }

  async list(options: {
    locale: string;
    search?: string;
    packageName?: string;
  }): Promise<LanguageSettingsInventory> {
    await this.authorizeOperation('read');
    return this.inventory(options);
  }
  private definitions(): Map<
    string,
    { packageName: string; messages: Map<string, string> }
  > {
    const definitions = new Map<
      string,
      { packageName: string; messages: Map<string, string> }
    >();
    for (const catalog of this.options.catalogs)
      for (const message of catalog.messages) {
        let entry = definitions.get(message.key);
        if (!entry) {
          entry = {
            packageName: message.packageName ?? catalog.packageName,
            messages: new Map(),
          };
          definitions.set(message.key, entry);
        }
        const lang = normalizeLocale(locale(message.locale));
        if (
          entry.messages.has(lang) &&
          entry.messages.get(lang) !== message.template
        )
          throw new Error(`Conflicting language catalog: ${message.key}`);
        entry.messages.set(lang, message.template);
      }
    return definitions;
  }
  private async inventory(options: {
    locale: string;
    search?: string;
    packageName?: string;
  }): Promise<LanguageSettingsInventory> {
    const target = normalizeLocale(locale(options.locale));
    const settings = await this.readPreferences();
    const rows: LanguageSettingsRow[] = [];
    const app = await this.overrides.list({ where: { tenantId: null } });
    const tenant = this.tenantId
      ? await this.overrides.listTenantOverrides(this.tenantId)
      : [];
    const find = (items: LanguageOverride[], key: string, lang: string) =>
      items.find((item) => item.key === key && item.locale === lang);
    for (const [key, definition] of this.definitions()) {
      if (options.packageName && options.packageName !== definition.packageName)
        continue;
      let effective: string | null = null;
      let inherited: string | null = null;
      let supplied: LanguageOverride | undefined;
      let source: LanguageSettingsRow['source'] = 'missing';
      let resolved: string | null = null;
      for (const lang of buildLocaleFallbackChain(
        target,
        settings.defaultLocale,
      )) {
        const appRow = find(app, key, lang);
        const tenantRow = find(tenant, key, lang);
        const shipped = definition.messages.get(lang) ?? null;
        const configured =
          Object.entries(this.options.configOverrides?.[key] ?? {}).find(
            ([candidate]) => normalizeLocale(candidate) === lang,
          )?.[1] ?? null;
        const base = configured ?? shipped;
        // Reset removes only this scope's target locale, preserving regional
        // fallback overrides in that same scope.
        const inheritedAtLocale = this.tenantId
          ? ((lang === target ? null : tenantRow?.template) ??
            appRow?.template ??
            base)
          : ((lang === target ? null : appRow?.template) ?? base);
        inherited ??= inheritedAtLocale;
        if (effective === null) {
          supplied = tenantRow ?? appRow;
          effective = supplied?.template ?? base;
          if (effective !== null) {
            source = tenantRow
              ? 'tenant'
              : appRow
                ? 'app'
                : configured !== null
                  ? 'config'
                  : 'code';
            resolved = lang;
          }
        }
      }
      const row: LanguageSettingsRow = {
        key,
        packageName: definition.packageName,
        locale: target,
        shippedTemplate: definition.messages.get(target) ?? null,
        effectiveTemplate: effective,
        inheritedTemplate: inherited,
        overrideTemplate:
          find(this.tenantId ? tenant : app, key, target)?.template ?? null,
        source,
        resolvedFromLocale: resolved,
        exact: resolved === target,
        autoGenerated: supplied?.auto_generated ?? false,
        pendingReview: !!supplied?.auto_generated && !supplied.reviewed_at,
      };
      if (
        !options.search ||
        [key, definition.packageName, row.shippedTemplate, effective].some(
          (text) =>
            text?.toLowerCase().includes(options.search?.toLowerCase() ?? ''),
        )
      )
        rows.push(row);
    }
    rows.sort((a, b) => a.key.localeCompare(b.key));
    return {
      preferences: settings,
      rows,
      coverage: {
        total: rows.length,
        exact: rows.filter((row) => row.exact).length,
        missing: rows.filter((row) => !row.exact).length,
        pendingReview: rows.filter((row) => row.pendingReview).length,
      },
    };
  }
  private source(key: string): string {
    const entry = this.definitions().get(key);
    if (!entry) throw new Error(`Unknown language key: ${key}`);
    return (
      entry.messages.get(
        normalizeLocale(this.options.defaults?.defaultLocale ?? 'en'),
      ) ??
      entry.messages.values().next().value ??
      ''
    );
  }
  async preview(
    key: string,
    targetLocale: string,
    template: string,
  ): Promise<{ template: string }> {
    await this.authorizeOperation('preview');
    locale(targetLocale);
    validateLanguagePlaceholders(this.source(key), template);
    return { template };
  }
  async saveOverride(
    key: string,
    targetLocale: string,
    template: string,
  ): Promise<void> {
    await this.authorizeOperation('save');
    const lang = normalizeLocale(locale(targetLocale));
    validateLanguagePlaceholders(this.source(key), template);
    await withLanguageMutation(
      this.getDbOptions(),
      this.getScope(),
      key,
      lang,
      async (db) => {
        const scoped = await LanguageSettingsService.create(
          { db },
          this.options,
        );
        const existing = await scoped.selected(key, lang);
        if (!existing) {
          await scoped.overrides.create({
            key,
            locale: lang,
            tenantId: this.tenantId,
            template,
          });
          return;
        }
        const row = existing;
        row.template = template;
        row.auto_generated = false;
        row.source_hash = null;
        row.ai_model = null;
        row.reviewed_at = null;
        row.reviewed_by = null;
        await row.save();
      },
    );
  }
  async resetOverride(key: string, targetLocale: string): Promise<void> {
    await this.authorizeOperation('reset');
    this.source(key);
    const lang = normalizeLocale(locale(targetLocale));
    await withLanguageMutation(
      this.getDbOptions(),
      this.getScope(),
      key,
      lang,
      async (db) => {
        const scoped = await LanguageSettingsService.create(
          { db },
          this.options,
        );
        const row = await scoped.selected(key, lang);
        if (row) await row.delete();
      },
    );
  }
  async reviewOverride(
    key: string,
    targetLocale: string,
    reviewerId: string,
  ): Promise<void> {
    await this.authorizeOperation('review');
    this.source(key);
    if (!reviewerId?.trim()) throw new Error('Reviewer identity required');
    const lang = normalizeLocale(locale(targetLocale));
    await withLanguageMutation(
      this.getDbOptions(),
      this.getScope(),
      key,
      lang,
      async (db) => {
        const scoped = await LanguageSettingsService.create(
          { db },
          this.options,
        );
        const row = await scoped.selected(key, lang);
        if (!row || !row.auto_generated)
          throw new Error('No generated override in selected scope');
        validateLanguagePlaceholders(this.source(key), row.template);
        await row.approve(reviewerId);
      },
    );
  }
  private selected(
    key: string,
    lang: string,
  ): Promise<LanguageOverride | null> {
    return this.tenantId
      ? this.overrides.getTenantOverride(key, lang, this.tenantId)
      : this.overrides.getAppOverride(key, lang);
  }
}
