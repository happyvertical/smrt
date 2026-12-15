<script lang="ts">
import {
  ManualChapter,
  ManualNavigation,
} from '@happyvertical/smrt-manual/svelte';
import { Button } from '@happyvertical/smrt-ui';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import AskHelp from '#lib/components/AskHelp.svelte';
import { MAX_HELP_QUESTION } from '#lib/help.js';
import { M as ShellM } from '../../../i18n/messages.js';
import type { PageProps } from './$types';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;

let { data }: PageProps = $props();
</script>

<svelte:head><title>{data.chapter.title} · {shellT(ShellM['app_shell.help.title'])}</title></svelte:head>

<div class="smrt-app-shell__page smrt-app-shell-help__root" data-smrt-component="AppShellHelp">
  <ManualNavigation
    chapters={data.chapters}
    currentChapterId={data.chapter.id}
    label={shellT(ShellM['app_shell.help.chapters'])}
  />
  <div>
    {#if data.askHelp}
      <AskHelp selectTarget={data.selectHelpTarget} />
    {/if}
    <form method="GET" action={data.chapter.url} role="search">
      <label for="manual-query">{shellT(ShellM['app_shell.help.context.search'])}</label>
      <input id="manual-query" name="q" type="search" value={data.query ?? ''} maxlength={MAX_HELP_QUESTION} required />
      <Button type="submit">{shellT(ShellM['app_shell.help.context.search_action'])}</Button>
    </form>
    {#if data.query}
      {#if data.results.length}
        <ul aria-label={shellT(ShellM['app_shell.help.context.results'])}>
          {#each data.results as { chapterTitle, heading, url }}
            <li><a href={url}>{chapterTitle}{heading === chapterTitle ? '' : ` · ${heading}`}</a></li>
          {/each}
        </ul>
      {:else}
        <p role="status">{shellT(ShellM['app_shell.help.context.no_results'])}</p>
      {/if}
    {/if}
    <ManualChapter chapter={data.chapter} />
  </div>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-app-shell-help__root {
    display: grid;
    grid-template-columns: minmax(10rem, 14rem) minmax(0, 1fr);
    gap: var(--smrt-spacing-xl, 1.5rem);
    align-items: start;
  }
  .smrt-app-shell-help__root :global(nav ul) {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .smrt-app-shell-help__root :global(nav a) {
    display: block;
    padding: var(--smrt-spacing-xs, 0.25rem) var(--smrt-spacing-sm, 0.5rem);
  }
  form[role='search'] {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-xs);
    margin-block-end: var(--smrt-spacing-md);
  }
  form label { flex-basis: 100%; }
  form input { flex: 1 1 10rem; min-inline-size: 0; }
  .smrt-app-shell-help__root :global(article h1) {
    margin-block-start: 0;
  }
  @media (max-width: 40rem) {
    .smrt-app-shell-help__root {
      grid-template-columns: minmax(0, 1fr);
    }
  }
}

@layer smrt.theme {
  form input {
    padding-inline: var(--smrt-spacing-sm);
    border: var(--smrt-hairline) solid var(--smrt-color-outline);
    border-radius: var(--smrt-radius-sm);
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface);
    font: inherit;
  }
  .smrt-app-shell-help__root :global(nav a) {
    border-radius: var(--smrt-radius-sm, 0.25rem);
    text-decoration: none;
  }
  /* The current chapter is the accent's selected item: container fill and its text. */
  .smrt-app-shell-help__root :global(nav a[aria-current='page']) {
    background: var(--smrt-app-shell-accent-container);
    color: var(--smrt-app-shell-on-accent-container);
    font-weight: var(--smrt-typography-weight-semibold);
  }
}
</style>
