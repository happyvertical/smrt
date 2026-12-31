<script lang="ts">
import { Icon } from '@happyvertical/smrt-ui/display';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { EmptyState, PageHeader } from '@happyvertical/smrt-ui/layout';
import { Button, Card } from '@happyvertical/smrt-ui/ui';
import { M } from '../../lib/i18n/cookbook.js';
import type { PageProps } from './$types';

const { t } = useI18n();

let { data }: PageProps = $props();
const choices = $derived([
  ...data.commands,
  ...(data.reports
    ? [
        {
          title: t(M['cookbook.native.open_reports']),
          consequence: t(M['cookbook.native.reports_line']),
          href: '/reports',
        },
      ]
    : []),
]);
</script>

<svelte:head><title>{t(M['cookbook.native.operations'])}</title></svelte:head>

<main class="operations">
  <PageHeader
    title={t(M['cookbook.native.operations'])}
    subtitle={choices.length ? t(M['cookbook.native.operations_intro']) : undefined}
  >
    {#snippet actions()}
      {#if data.canReview}
        {#if data.workbook}<Button href="/workbook" variant="secondary">{t(M['cookbook.workbook.title'])}</Button>{/if}
        {#if data.commands.length}
          <Button href="/operations/review" variant="secondary">{t(M['cookbook.native.recording_settings'])}</Button>
        {/if}
      {/if}
    {/snippet}
  </PageHeader>

  {#if !data.commands.length}
    <Card padding="none">
      <EmptyState
        size="sm"
        icon="document"
        title={t(M['cookbook.native.no_operations'])}
        description={data.canReview
          ? t(M['cookbook.native.operations_off_owner'])
          : t(M['cookbook.native.operations_off_member'])}
        actionLabel={data.canReview ? t(M['cookbook.native.review']) : undefined}
        actionHref={data.canReview ? '/operations/review' : undefined}
      />
    </Card>
  {/if}

  {#if choices.length}
    <ul class="choices" aria-label={t(M['cookbook.native.operations_list'])}>
      {#each choices as choice (choice.href)}
        <li>
          <a href={choice.href}>
            <Card padding="sm" hoverable>
              <span class="choice">
                <span class="words">
                  <span class="title">{choice.title}</span>
                  <span class="consequence">{choice.consequence}</span>
                </span>
                <Icon name="chevron-right" size={20} />
              </span>
            </Card>
          </a>
        </li>
      {/each}
    </ul>
  {/if}
</main>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .operations { display: grid; align-content: start; grid-template-columns: minmax(0, 1fr); gap: var(--smrt-spacing-4); max-inline-size: 60rem; padding: var(--smrt-spacing-6); }
  .choices {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 20rem), 1fr));
    gap: var(--smrt-spacing-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .operations > :global([data-smrt-component='PageHeader']) { margin-block-end: 0; }
  .choices a { display: block; }
  .choice { display: flex; align-items: center; justify-content: space-between; gap: var(--smrt-spacing-3); }
  .words { display: grid; gap: var(--smrt-spacing-1); min-inline-size: 0; }
  @media (max-width: 30rem) {
    .operations { padding: var(--smrt-spacing-4); }
  }
}

@layer smrt.theme {
  .choices a { border-radius: var(--smrt-radius-medium); color: var(--smrt-color-on-surface); text-decoration: none; }
  .choices a:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  .title { font: var(--smrt-typography-title-medium-font); }
  .consequence { color: var(--smrt-color-on-surface-variant); font: var(--smrt-typography-body-medium-font); }
}
</style>
