<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import type { Snippet } from 'svelte';
import { M } from './messages.js';

const i18n = useI18n();
const { t } = i18n;

import type {
  LanguagePreferencesValue,
  LanguageSettingsInventory,
  LanguageSettingsSelection,
} from '../settings-types.js';

let {
  inventory,
  locale,
  onlocalechange,
  onsave,
  onreset,
  onreview,
  onpreferences,
  children,
}: {
  inventory: LanguageSettingsInventory;
  locale: string;
  onlocalechange: (locale: string) => void;
  onsave: (
    key: string,
    locale: string,
    template: string,
  ) => void | Promise<void>;
  onreset: (key: string, locale: string) => void | Promise<void>;
  onreview: (key: string, locale: string) => void | Promise<void>;
  onpreferences: (value: LanguagePreferencesValue) => void | Promise<void>;
  children?: Snippet<[LanguageSettingsSelection]>;
} = $props();
let search = $state('');
let packageName = $state('');
let drafts = $state<Record<string, string>>({});
let preview = $state<string | null>(null);
let error = $state(false);
let busy = $state(false);
let defaultLocale = $state('');
let enabledLocales = $state('');
$effect(() => {
  defaultLocale = inventory.preferences.defaultLocale;
  enabledLocales = inventory.preferences.enabledLocales.join(', ');
  drafts = {};
});
const packages = $derived([
  ...new Set(inventory.rows.map((row) => row.packageName)),
]);
const rows = $derived(
  inventory.rows.filter(
    (row) =>
      (!packageName || packageName === row.packageName) &&
      [
        row.key,
        row.packageName,
        row.shippedTemplate,
        row.effectiveTemplate,
      ].some((text) => text?.toLowerCase().includes(search.toLowerCase())),
  ),
);
function formatCount(value: number): string {
  return new Intl.NumberFormat(i18n.locale).format(value);
}
function canonicalLocale(value: string): string {
  try {
    return Intl.getCanonicalLocales(value)[0] ?? '';
  } catch {
    return '';
  }
}
function isSelectedLocale(rowLocale: string): boolean {
  return canonicalLocale(rowLocale) === canonicalLocale(locale);
}
const inventoryIsCurrent = $derived(
  inventory.rows.every((row) => isSelectedLocale(row.locale)),
);
async function run(action: () => void | Promise<void>) {
  busy = true;
  error = false;
  try {
    await action();
  } catch {
    error = true;
  } finally {
    busy = false;
  }
}
</script>

<section aria-label={t(M['languages.settings.title'])} class="smrt-language-settings-panel__root" data-smrt-component="LanguageSettingsPanel">
  <h2>{t(M['languages.settings.title'])}</h2>
  <form onsubmit={(event) => { event.preventDefault(); run(() => onpreferences({ defaultLocale, enabledLocales: enabledLocales.split(',').map(value => value.trim()).filter(Boolean) })); }}>
    <label>{t(M['languages.settings.default'])} <input bind:value={defaultLocale} required /></label>
    <label>{t(M['languages.settings.enabled'])} <input bind:value={enabledLocales} required /></label>
    <p>{t(M['languages.settings.preserved'])}</p>
    <button type="submit" disabled={busy}>{t(M['languages.settings.save_preferences'])}</button>
  </form>
  <label>{t(M['languages.settings.locale'])} <input value={locale} onchange={event => onlocalechange(event.currentTarget.value)} /></label>
  <label>{t(M['languages.settings.search'])} <input type="search" bind:value={search} /></label>
  <label>{t(M['languages.settings.package'])} <select bind:value={packageName}><option value="">{t(M['languages.settings.all_packages'])}</option>{#each packages as name}<option value={name}>{name}</option>{/each}</select></label>
  <p aria-live="polite">{t(M['languages.settings.coverage'], { exact: formatCount(inventory.coverage.exact), total: formatCount(inventory.coverage.total), missing: formatCount(inventory.coverage.missing), pendingReview: formatCount(inventory.coverage.pendingReview) })}</p>
  {#if error}<p role="alert">{t(M['languages.settings.error'])}</p>{/if}
  {#if children && inventoryIsCurrent}{@render children({keys: rows.map(row => row.key), search, packageName})}{/if}
  {#each rows as row (`${row.key}:${row.locale}`)}
    {@const identity = `${row.key}:${row.locale}`}
    <article>
      <h3>{row.key}</h3>
      <p>{row.packageName} · {t(M[`languages.settings.source_${row.source}`])} · {row.resolvedFromLocale ?? t(M['languages.settings.missing'])}{#if !row.exact} · {t(M['languages.settings.fallback'])}{/if}</p>
      <dl><dt>{t(M['languages.settings.shipped'])}</dt><dd>{row.shippedTemplate ?? t(M['languages.settings.no_shipped'])}</dd><dt>{t(M['languages.settings.effective'])}</dt><dd>{row.effectiveTemplate ?? t(M['languages.settings.missing'])}</dd><dt>{t(M['languages.settings.after_reset'])}</dt><dd>{row.inheritedTemplate ?? t(M['languages.settings.missing'])}</dd></dl>
      <label>{t(M['languages.settings.override'], {key:row.key})}<textarea disabled={busy || !isSelectedLocale(row.locale)} value={drafts[identity] ?? row.overrideTemplate ?? row.effectiveTemplate ?? ''} oninput={event => drafts[identity] = event.currentTarget.value}></textarea></label>
      <button disabled={busy || !isSelectedLocale(row.locale)} onclick={() => preview = preview === identity ? null : identity}>{t(M['languages.settings.preview'])}</button>
      {#if preview === identity}<p>{drafts[identity] ?? row.overrideTemplate ?? row.effectiveTemplate}</p>{/if}
      <button disabled={busy || !isSelectedLocale(row.locale)} onclick={() => run(() => onsave(row.key, row.locale, drafts[identity] ?? row.overrideTemplate ?? row.effectiveTemplate ?? ''))}>{t(M['languages.settings.save'])}</button>
      <button disabled={busy || !isSelectedLocale(row.locale) || row.overrideTemplate === null} onclick={() => run(() => onreset(row.key, row.locale))}>{t(M['languages.settings.reset'])}</button>
      {#if row.pendingReview && row.overrideTemplate !== null && row.exact}<button disabled={busy || !isSelectedLocale(row.locale)} onclick={() => run(() => onreview(row.key, row.locale))}>{t(M['languages.settings.approve'])}</button>{/if}
    </article>
  {:else}<p>{t(M['languages.settings.empty'])}</p>{/each}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-language-settings-panel__root { display: grid; gap: 1rem; }
  label { display: grid; gap: .3rem; margin-block: .5rem; }
  article { padding: 1rem; }
  textarea { min-height: 5rem; width: 100%; box-sizing: border-box; }
  button { margin-inline-end: .5rem; margin-block: .3rem; }
  dd { margin-inline-start: 0; margin-block-end: .6rem; }
}
@layer smrt.theme {
  article { border: var(--smrt-hairline); border-color: currentColor; border-radius: .4rem; }
}
</style>
