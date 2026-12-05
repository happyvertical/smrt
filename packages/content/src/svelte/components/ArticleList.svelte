<script lang="ts">
import { L } from '../i18n.remaining.js';
import { useI18n as useUIText } from '../i18n-context.js';

const { t: uiText } = useUIText();

/**
 * ArticleList - Displays a grid of article cards
 *
 * Renders articles in a responsive grid layout with configurable columns.
 */

import { Grid } from '@happyvertical/smrt-ui/layout';
import { M } from '../i18n.contribution.js';
import { useI18n } from '../i18n-context.js';
import type { Article } from '../types.js';
import ArticleCard from './ArticleCard.svelte';

const { t } = useI18n();

export interface Props {
  /** Array of articles to display */
  articles: Article[];
  /** Number of columns in grid (or 'auto') */
  columns?: number | 'auto';
  /** Show article excerpts */
  showExcerpt?: boolean;
  /** Show publication dates */
  showDate?: boolean;
  /** Show author names */
  showAuthor?: boolean;
  /** Show tags */
  showTags?: boolean;
  /** Message when no articles */
  emptyMessage?: string;
}

// biome-ignore lint/correctness/noUnusedVariables: Variables used in Svelte template
const {
  articles,
  columns = 'auto',
  showExcerpt = true,
  showDate = true,
  showAuthor = true,
  showTags = false,
  emptyMessage: emptyMessageProp,
}: Props = $props();

const emptyMessage = $derived(
  emptyMessageProp ?? uiText(L['content.article_list.dynamic_1']),
);
</script>

{#if articles.length === 0}
  <div class="smrt-article-list__root" role="status" aria-live="polite" data-smrt-component="ArticleList">
    <p>{emptyMessage}</p>
  </div>
{:else}
  <Grid {columns} role="list" aria-label={t(M['content.article_list.aria_label'])}>
    {#each articles as article (article.id)}
      <div role="listitem">
        <ArticleCard
          {article}
          {showExcerpt}
          {showDate}
          {showAuthor}
          {showTags}
        />
      </div>
    {/each}
  </Grid>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-article-list__root {
    padding: var(--smrt-spacing-3xl, 3rem);
  }
}

@layer smrt.theme {
  .smrt-article-list__root {
    text-align: center;
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-article-list__root p {
    font: var(--smrt-typography-body-large-font, 1.125rem / 1.5 sans-serif);
  }
}

</style>
