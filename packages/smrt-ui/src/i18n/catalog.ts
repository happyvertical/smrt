/** Pure-data i18n contract. Safe to import in Node without a Svelte loader. */
export interface ApplicationMessage {
  /** Owning package, retained when catalogs are composed. */
  packageName?: string;
  /** Stable namespaced key, e.g. `ui.modal.close`. */
  key: string;
  /** Canonical BCP-47 locale. */
  locale: string;
  /** Plain text with named `{placeholders}`; never executable HTML or ICU. */
  template: string;
}

/** An explicit inventory of shipped defaults, independent of component imports. */
export interface ApplicationMessageCatalog {
  packageName: string;
  messages: readonly ApplicationMessage[];
}

/** Named placeholders supported by the shared plain-text renderer. */
export function getMessagePlaceholders(template: string): string[] {
  return [
    ...new Set(
      [...template.matchAll(/\{([^{}]+)\}/g)].map((match) => match[1].trim()),
    ),
  ].sort();
}

/** A translation must preserve every named placeholder and introduce none. */
export function validateMessagePlaceholders(
  source: string,
  translation: string,
): boolean {
  return (
    JSON.stringify(getMessagePlaceholders(source)) ===
    JSON.stringify(getMessagePlaceholders(translation))
  );
}

/**
 * Assemble all packages and app/lazy-route catalogs explicitly. No registration,
 * imports, DB writes or AI jobs occur. Identical duplicates are idempotent;
 * conflicting definitions fail regardless of import order. Inputs are not mutated.
 */
export function assembleApplicationCatalog(
  catalogs: readonly ApplicationMessageCatalog[],
  packageName = 'app',
): ApplicationMessageCatalog {
  const entries = new Map<string, ApplicationMessage>();
  for (const catalog of catalogs) {
    if (!catalog.packageName?.trim())
      throw new Error('Catalog requires a packageName');
    for (const message of catalog.messages) {
      if (!message.key?.trim() || typeof message.template !== 'string') {
        throw new Error('Catalog messages require a key and string template');
      }
      const locale = Intl.getCanonicalLocales(message.locale)[0];
      if (!locale) throw new Error(`Message ${message.key} requires a locale`);
      const identity = JSON.stringify([message.key, locale]);
      const existing = entries.get(identity);
      if (existing && existing.template !== message.template) {
        throw new Error(`Conflicting message ${message.key} (${locale})`);
      }
      const owner = message.packageName ?? catalog.packageName;
      const packageName =
        existing?.packageName && existing.packageName < owner
          ? existing.packageName
          : owner;
      entries.set(identity, { ...message, locale, packageName });
    }
  }
  const messages = [...entries.values()].sort((a, b) =>
    a.key < b.key
      ? -1
      : a.key > b.key
        ? 1
        : a.locale < b.locale
          ? -1
          : a.locale > b.locale
            ? 1
            : 0,
  );
  const sources = new Map(
    messages
      .filter((message) => message.locale === 'en')
      .map((message) => [message.key, message.template]),
  );
  for (const message of messages) {
    const source = sources.get(message.key);
    if (
      source !== undefined &&
      !validateMessagePlaceholders(source, message.template)
    ) {
      throw new Error(
        `Placeholder mismatch for ${message.key} (${message.locale})`,
      );
    }
  }
  return { packageName, messages };
}

/** Select a complete plural message key; catalogs must always define `_other`. */
export function pluralMessageKey(
  key: string,
  count: number,
  locale: string,
): string {
  return `${key}_${new Intl.PluralRules(locale).select(count)}`;
}

/** Select a complete message from an explicit allowlist; unknown values use other. */
export function selectMessageKey(
  key: string,
  value: string,
  choices: readonly string[],
): string {
  return `${key}_${choices.includes(value) ? value : 'other'}`;
}

import { spanishMessages } from './catalog.es.js';
import { messageCatalog as englishCatalog } from './catalog.generated.js';
import { playgroundSpanishMessages } from './catalog.playground.es.js';

/** Complete shipped English and Spanish defaults for primitives and lazy previews. */
export const messageCatalog = /*#__PURE__*/ assembleApplicationCatalog(
  [
    englishCatalog,
    {
      packageName: englishCatalog.packageName,
      messages: [...spanishMessages, ...playgroundSpanishMessages],
    },
  ],
  englishCatalog.packageName,
);
