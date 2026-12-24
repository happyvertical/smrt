<script lang="ts">
import {
  ManualChapter,
  ManualNavigation,
} from '@happyvertical/smrt-manual/svelte';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { M } from '../../../lib/i18n/cookbook.js';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
const { t } = useI18n();
</script>

<svelte:head><title>{data.chapter.title} · {t(M['cookbook.help.title'])}</title></svelte:head>

<main class="cookbook-help">
  <div class="cookbook-help__side">
    <form method="GET" action={data.chapter.url} role="search">
      <label for="help-query">{t(M['cookbook.help.search'])}</label>
      <div class="cookbook-help__search">
        <input id="help-query" name="q" type="search" value={data.query} maxlength="300" required />
        <Button type="submit" variant="secondary" size="sm">{t(M['cookbook.help.search_action'])}</Button>
      </div>
    </form>
    <ManualNavigation
      chapters={data.chapters}
      currentChapterId={data.chapter.id}
      label={t(M['cookbook.help.chapters'])}
    />
  </div>
  <div class="cookbook-help__body">
    {#if data.query}
      <section class="cookbook-help__results" aria-labelledby="help-results">
        <h2 id="help-results">{t(M['cookbook.help.results'])}</h2>
        {#if data.results.length}
          <ul>
            {#each data.results as { label, url } (url)}
              <li><a href={url}>{label}</a></li>
            {/each}
          </ul>
        {:else}
          <p role="status">{t(M['cookbook.help.no_results'])}</p>
        {/if}
      </section>
    {/if}
    <ManualChapter chapter={data.chapter} />
  </div>
</main>

<style>
  @layer smrt.reset, smrt.structure, smrt.theme;

  @layer smrt.structure {
    .cookbook-help {
      display: grid;
      grid-template-columns: minmax(12rem, 16rem) minmax(0, 1fr);
      gap: var(--smrt-spacing-xl, 2rem);
      align-items: start;
      max-inline-size: 64rem;
      padding: var(--smrt-spacing-lg, 1.5rem);
    }
    .cookbook-help__side {
      display: grid;
      gap: var(--smrt-spacing-md, 1rem);
    }
    .cookbook-help label {
      display: block;
      margin-block-end: var(--smrt-spacing-xs, 0.25rem);
    }
    .cookbook-help__search {
      display: flex;
      gap: var(--smrt-spacing-xs, 0.25rem);
    }
    .cookbook-help input {
      flex: 1 1 6rem;
      min-inline-size: 0;
      min-block-size: 2.25rem;
      padding-inline: var(--smrt-spacing-sm, 0.5rem);
    }
    .cookbook-help :global(nav ul) {
      display: grid;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .cookbook-help :global(nav a) {
      display: block;
      padding: var(--smrt-spacing-sm, 0.5rem);
    }
    .cookbook-help :global(article) {
      max-inline-size: 42rem;
      line-height: 1.6;
      overflow-wrap: anywhere;
    }
    .cookbook-help :global(article h1) {
      margin-block-start: 0;
    }
    .cookbook-help__results {
      margin-block-end: var(--smrt-spacing-lg, 1.5rem);
      padding: var(--smrt-spacing-md, 1rem);
    }
    .cookbook-help__results h2 {
      margin-block: 0 var(--smrt-spacing-xs, 0.25rem);
    }
    @media (max-width: 48rem) {
      .cookbook-help {
        grid-template-columns: minmax(0, 1fr);
        padding: var(--smrt-spacing-md, 1rem);
      }
    }
  }

  @layer smrt.theme {
    .cookbook-help input {
      border: var(--smrt-hairline);
      border-radius: var(--smrt-radius-sm, 0.375rem);
      background: var(--smrt-color-surface);
      color: var(--smrt-color-on-surface);
      font: inherit;
    }
    .cookbook-help :global(nav a) {
      border-radius: var(--smrt-radius-sm, 0.375rem);
      color: inherit;
      text-decoration: none;
    }
    .cookbook-help :global(nav a[aria-current='page']) {
      background: var(--smrt-color-surface-container-high);
      font-weight: 600;
    }
    .cookbook-help__results {
      border-radius: var(--smrt-radius-md, 0.5rem);
      background: var(--smrt-color-surface-container);
    }
    .cookbook-help__results h2 {
      font-size: var(--smrt-typography-title-small-size, 1rem);
    }
  }
</style>
