<script lang="ts">
const { t } = useI18n();

import { useI18n as useUIText } from '../i18n-context.js';

const localeStore = useUIText();

import { L } from '../i18n.remaining.js';

const { t: uiText } = useUIText();

import ContentBodyRenderer from '../components/ContentBodyRenderer.svelte';
import ContentTransparencyReport from '../components/ContentTransparencyReport.svelte';
import { M } from '../i18n.routes.js';
import { useI18n } from '../i18n-context.js';
import {
  CONTENT_ROUTE_IDS,
  getContentRouteDefaultPath,
  type PublishedContentArticleRouteData,
} from './shared.js';

interface PublishedArticleRouteProps {
  /** Published article data including content and metadata. */
  data: PublishedContentArticleRouteData;
  /** URL to navigate to when the user clicks the back link. */
  backHref?: string;
  /** Text shown on the back navigation link. */
  backLabel?: string;
}

let {
  data,
  backHref = getContentRouteDefaultPath(CONTENT_ROUTE_IDS.workspace),
  backLabel: backLabelProp,
}: PublishedArticleRouteProps = $props();

const backLabel = $derived(
  backLabelProp ?? uiText(L['content.published_article_route.dynamic_1']),
);

function formatTimestamp(value: string | null | undefined) {
  if (!value) {
    return uiText(L['content.published_article_route.dynamic_2']);
  }

  return localeStore.date(value, {
    timeZone: 'UTC',
  });
}
</script>

<div class="smrt-published-article-route__root" data-smrt-component="PublishedArticleRoute">
  <header class="smrt-published-article-route__hero" data-smrt-part="header">
    <div class="smrt-published-article-route__hero-inner" data-smrt-part="body">
      <a href={backHref} class="smrt-published-article-route__back-link" data-smrt-part="action">{backLabel}</a>
      <div class="smrt-published-article-route__eyebrow" data-smrt-part="label">{t(M['content.published_article.eyebrow'])}</div>
      <h1>{data.content.title || t(M['content.published_article.untitled'])}</h1>
      {#if data.content.description}
        <p class="smrt-published-article-route__dek" data-smrt-part="description">{data.content.description}</p>
      {/if}

      <div class="smrt-published-article-route__meta" data-smrt-part="meta">
        <span>{data.content.author || t(M['content.published_article.unknown_author'])}</span>
        <span>{formatTimestamp(data.content.publish_date)}</span>
        {#if data.content.slug}
          <span>/{data.content.slug}</span>
        {/if}
      </div>
    </div>
  </header>

  <main class="smrt-published-article-route__layout" data-smrt-part="group">
    <article class="smrt-published-article-route__body" data-smrt-part="body">
      <ContentBodyRenderer
        content={data.content.body || ''}
        format={data.content.bodyFormat}
      />
    </article>

    <aside class="smrt-published-article-route__sidebar" data-smrt-part="panel">
      <ContentTransparencyReport
        transparency={data.transparency}
        title={t(M['content.published_article.transparency_title'])}
        emptyCopy={t(M['content.published_article.empty_copy'])}
      />
    </aside>
  </main>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  :global(body) {
    margin: 0;
    min-height: 100vh;
  }
  .smrt-published-article-route__root {
    min-height: 100vh;
    padding: 2rem 1.25rem 3rem;
  }
  .smrt-published-article-route__hero,
  .smrt-published-article-route__layout {
    max-width: 1280px;
    margin: 0 auto;
  }
  .smrt-published-article-route__hero {
    margin-bottom: 2rem;
  }
  .smrt-published-article-route__hero-inner {
    padding: 1.5rem;
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
  .smrt-published-article-route__back-link {
    width: fit-content;
  }
  .smrt-published-article-route__hero h1 {
    margin: 0;
  }
  .smrt-published-article-route__dek {
    margin: 0;
    max-width: 55rem;
  }
  .smrt-published-article-route__meta {
    display: flex;
    flex-wrap: wrap;
    gap: 0.85rem;
  }
  .smrt-published-article-route__layout {
    display: grid;
    gap: 1.5rem;
  }
  .smrt-published-article-route__body,
  .smrt-published-article-route__sidebar {
    padding: 1.5rem;
  }
  .smrt-published-article-route__body {
    min-width: 0;
  }
  @media (min-width: 1080px) {
    .smrt-published-article-route__layout {
      grid-template-columns: minmax(0, 2fr) minmax(320px, 1fr);
      align-items: start;
    }
    .smrt-published-article-route__sidebar {
      position: sticky;
      top: 1.5rem;
    }
  }
}

@layer smrt.theme {
  :global(body) {
    font-family:
      var(--smrt-font-family, 'Inter', -apple-system, BlinkMacSystemFont,
      'Segoe UI', Roboto, sans-serif);
    background:
      radial-gradient(
        circle at top,
        color-mix(in srgb, var(--smrt-color-primary) 10%, transparent),
        transparent 34%
      ),
      var(--smrt-color-background);
    color: var(--smrt-color-on-background);
  }
  .smrt-published-article-route__hero-inner {
    border: var(--smrt-hairline);
    background: color-mix(
      in srgb,
      var(--smrt-color-surface) 92%,
      transparent
    );
    box-shadow: var(--smrt-elevation-2, 0 12px 40px rgba(15, 23, 42, 0.08));
    border-radius: 1.25rem;
  }
  .smrt-published-article-route__back-link {
    color: var(--smrt-color-primary);
    text-decoration: none;
    font-weight: var(--smrt-typography-weight-semibold, 600);
  }
  .smrt-published-article-route__back-link:hover {
    text-decoration: underline;
  }
  .smrt-published-article-route__eyebrow {
    color: var(--smrt-color-on-surface-variant);
    text-transform: uppercase;
    letter-spacing: var(--smrt-typography-label-medium-tracking, 0.08em);
    font-size: var(--smrt-typography-label-medium-size, 0.8rem);
    font-weight: var(--smrt-typography-weight-bold, 700);
  }
  .smrt-published-article-route__hero h1 {
    font-size: clamp(2.2rem, 5vw, 4rem);
    line-height: 1.05;
    color: var(--smrt-color-on-surface);
  }
  .smrt-published-article-route__dek {
    font-size: var(--smrt-typography-body-large-size, 1.15rem);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-published-article-route__meta {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-medium-size, 0.92rem);
  }
  .smrt-published-article-route__body,
  .smrt-published-article-route__sidebar {
    border: var(--smrt-hairline);
    background: color-mix(
      in srgb,
      var(--smrt-color-surface) 95%,
      transparent
    );
    border-radius: 1.25rem;
    box-shadow: var(--smrt-elevation-1, 0 8px 24px rgba(15, 23, 42, 0.05));
  }
}

</style>
