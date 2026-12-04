<script lang="ts">
  import type { PageData } from './$types';
  import { useI18n } from '@happyvertical/smrt-ui/i18n';
  import { formatLocalizedDate } from '@happyvertical/smrt-ui/i18n/format';
  import { Pagination } from '@happyvertical/smrt-ui';

  let { data }: { data: PageData } = $props();
  const i18n = useI18n();
  const { t } = i18n;
  let { articles, pagination, siteConfig } = $derived(data);

  function formatDate(dateString: string): string {
    return formatLocalizedDate(dateString, {
      locale: i18n.locale,
      timeZone: data.timeZone,
      options: { year: 'numeric', month: 'long', day: 'numeric' },
    });
  }
</script>

<svelte:head>
  <title>{t('static_site.home.title', { siteName: siteConfig.name })}</title>
  <meta name="description" content={siteConfig.description} />
</svelte:head>

<div class="home">
  <section class="articles">
    <h1>{t('static_site.home.latest')}</h1>

    {#if articles.length === 0}
      <div class="empty-state">
        <p>{t('static_site.home.empty')}</p>
      </div>
    {:else}
      <div class="article-list">
        {#each articles as article}
          <article class="article-card">
            <a href="/{article.category}/{article.slug}/">
              <h2>{article.title}</h2>
              <p class="description">{article.description}</p>
              <time datetime={article.publish_date}>{formatDate(article.publish_date)}</time>
            </a>
          </article>
        {/each}
      </div>

      {#if pagination.totalPages > 1}
        <Pagination
          currentPage={pagination.currentPage}
          totalPages={pagination.totalPages}
          baseUrl="/page"
        />
      {/if}
    {/if}
  </section>
</div>

<style>
  .home {
    max-width: 800px;
  }

  h1 {
    font-size: var(--font-size-2xl);
    margin-bottom: var(--spacing-lg);
    color: var(--color-neutral-gray900);
  }

  .empty-state {
    padding: var(--spacing-xl);
    background: var(--color-neutral-gray100);
    border-radius: var(--radius-md);
    text-align: center;
  }

  .article-list {
    display: flex;
    flex-direction: column;
    gap: var(--spacing-lg);
  }

  .article-card {
    border-bottom: 1px solid var(--color-neutral-gray200);
    padding-bottom: var(--spacing-lg);
  }

  .article-card:last-child {
    border-bottom: none;
  }

  .article-card a {
    text-decoration: none;
    color: inherit;
  }

  .article-card h2 {
    font-size: var(--font-size-xl);
    margin-bottom: var(--spacing-sm);
    color: var(--color-primary);
  }

  .article-card:hover h2 {
    text-decoration: underline;
  }

  .description {
    color: var(--color-neutral-gray700);
    margin-bottom: var(--spacing-sm);
  }

  time {
    font-size: var(--font-size-sm);
    color: var(--color-neutral-gray500);
  }
</style>
