<script lang="ts">
import type { Snippet } from 'svelte';
import type {
  LanguagePreferencesValue,
  LanguageSettingsInventory,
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
  children?: Snippet;
} = $props();
let search = $state('');
let packageName = $state('');
let drafts = $state<Record<string, string>>({});
let preview = $state<string | null>(null);
let error = $state('');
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
      [row.key, row.shippedTemplate, row.effectiveTemplate].some((text) =>
        text?.toLowerCase().includes(search.toLowerCase()),
      ),
  ),
);
async function run(action: () => void | Promise<void>) {
  busy = true;
  error = '';
  try {
    await action();
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy = false;
  }
}
</script>

<section aria-label="Languages" class="languages" data-smrt-component="LanguageSettingsPanel">
  <h2>Languages</h2>
  <form onsubmit={(event) => { event.preventDefault(); run(() => onpreferences({ defaultLocale, enabledLocales: enabledLocales.split(',').map(value => value.trim()).filter(Boolean) })); }}>
    <label>Default language <input bind:value={defaultLocale} required /></label>
    <label>Enabled languages (comma separated) <input bind:value={enabledLocales} required /></label>
    <p>Disabling a language preserves its translations.</p>
    <button type="submit" disabled={busy}>Save language settings</button>
  </form>
  <label>Translation language <input value={locale} onchange={event => onlocalechange(event.currentTarget.value)} /></label>
  <label>Search strings <input type="search" bind:value={search} /></label>
  <label>Package <select bind:value={packageName}><option value="">All packages</option>{#each packages as name}<option value={name}>{name}</option>{/each}</select></label>
  <p aria-live="polite">{inventory.coverage.exact} of {inventory.coverage.total} exact translations; {inventory.coverage.missing} missing; {inventory.coverage.pendingReview} pending review.</p>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if children}{@render children()}{/if}
  {#each rows as row (`${row.key}:${row.locale}`)}
    <article>
      <h3>{row.key}</h3>
      <p>{row.packageName} · {row.source} · {row.resolvedFromLocale ?? 'missing'}{row.exact ? '' : ' (fallback / missing exact translation)'}</p>
      <dl><dt>Shipped text</dt><dd>{row.shippedTemplate ?? 'No exact shipped translation'}</dd><dt>Effective text</dt><dd>{row.effectiveTemplate ?? 'Missing'}</dd><dt>After reset</dt><dd>{row.inheritedTemplate ?? 'Missing'}</dd></dl>
      <label>Override {row.key}<textarea value={drafts[row.key] ?? row.overrideTemplate ?? row.effectiveTemplate ?? ''} oninput={event => drafts[row.key] = event.currentTarget.value}></textarea></label>
      <button disabled={busy} onclick={() => preview = preview === row.key ? null : row.key}>Preview</button>
      {#if preview === row.key}<p>{drafts[row.key] ?? row.overrideTemplate ?? row.effectiveTemplate}</p>{/if}
      <button disabled={busy} onclick={() => run(() => onsave(row.key, locale, drafts[row.key] ?? row.overrideTemplate ?? row.effectiveTemplate ?? ''))}>Save override</button>
      <button disabled={busy || row.overrideTemplate === null} onclick={() => run(() => onreset(row.key, locale))}>Reset override</button>
      {#if row.pendingReview && row.overrideTemplate !== null && row.exact}<button disabled={busy} onclick={() => run(() => onreview(row.key, locale))}>Approve translation</button>{/if}
    </article>
  {:else}<p>No matching strings.</p>{/each}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .languages { display: grid; gap: 1rem; }
  label { display: grid; gap: .3rem; margin-block: .5rem; }
  article { border: 1px solid currentColor; border-radius: .4rem; padding: 1rem; }
  textarea { min-height: 5rem; width: 100%; box-sizing: border-box; }
  button { margin-inline-end: .5rem; margin-block: .3rem; }
  dd { margin-inline-start: 0; margin-block-end: .6rem; }
}
</style>
